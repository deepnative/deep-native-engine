import type { Pool, PoolClient } from "pg";
import type { ObjectStorage } from "./evidence.ts";
import { finishMarkedDeletion } from "./deletion-recovery.ts";
import { transaction } from "./member-email-access.ts";

/**
 * #892 (owner, 30 November 2026: "just go ahead"): at the official launch,
 * delete every member account except administrator accounts, and every
 * sample invoice, once, with no count confirmation. Accounts go the way an
 * administrator deletes a student (#881): marked, then finished by the
 * deletion path every member deletion uses, so their sample invoices are
 * erased and real invoices are kept for the six-year billing retention. One
 * staff Change history entry gives the counts.
 */
export interface LaunchCleanupPlan {
  /** Member accounts that will be deleted (everyone but administrators). */
  accountsToDelete: number;
  /** Of those, accounts created while the site ran as the demo site. */
  accountsCreatedOnDemoSite: number;
  /** Of those, accounts a member or administrator already began deleting. */
  accountsAlreadyDeleting: number;
  /** Private files (and derived copies) stored for the accounts to delete. */
  privateFiles: number;
  /** Administrator accounts that are kept, by display name. */
  administratorsKept: { displayName: string; createdOnDemoSite: boolean }[];
  /** Every sample invoice; all of them are deleted. */
  sampleInvoices: number;
  sampleInvoicesOnDeletedAccounts: number;
  sampleInvoicesOnKeptAccounts: number;
  sampleInvoicesWithoutAccount: number;
  /** Payments and refunds recorded on sample invoices; they go with them. */
  samplePaymentRecords: number;
  /** Offered or active sample plans on kept accounts; they are cancelled. */
  samplePlansCancelled: number;
  /** Real invoices of deleted accounts: kept, unlinked, for six years. */
  realInvoicesKeptForRetention: number;
  /** Sample coaching submissions on kept accounts. Not changed; reported. */
  sampleCoachingSubmissionsOnKeptAccounts: number;
}
export type LaunchCleanupResult =
  | {
      kind: "deleted";
      accountsDeleted: number;
      accountsLeftForRecovery: number;
      sampleInvoicesDeleted: number;
      samplePlansCancelled: number;
      sampleInvoicesRemaining: number;
    }
  /** The automatic launch run already happened; nothing is done again. */
  | { kind: "already-done" }
  /** No administrator account would be left, so nothing is deleted. */
  | { kind: "no-administrator" };

const ADMIN = `EXISTS(SELECT 1 FROM member_email_identities e
  JOIN account_roles r ON r.email_hash=e.email_hash AND r.role='admin'
 WHERE e.principal_id=p.id)`;
const ACCOUNTS = `SELECT p.id,w.id AS workspace,w.deleting_at IS NOT NULL AS deleting,
  COALESCE(l.created_on_demo_site,false) AS demo,l.display_name AS name,${ADMIN} AS admin
  FROM principals p JOIN workspaces w ON w.id=p.id AND w.owner_principal_id=p.id
  LEFT JOIN learners l ON l.id=p.id WHERE p.kind='member'`;

interface Account {
  id: string;
  workspace: string;
  deleting: boolean;
  demo: boolean;
  name: string | null;
  admin: boolean;
}

async function readPlan(
  tx: PoolClient,
  lock: boolean,
): Promise<{ plan: LaunchCleanupPlan; doomed: Account[] }> {
  const accounts = (
    await tx.query<Account>(
      `${ACCOUNTS} ORDER BY p.id${lock ? " FOR UPDATE OF w" : ""}`,
    )
  ).rows;
  const doomed = accounts.filter((a) => !a.admin),
    kept = accounts.filter((a) => a.admin),
    keptIds = kept.map((a) => a.id);
  const counts = (
    await tx.query<Record<string, number>>(
      `SELECT
        (SELECT count(*)::int FROM evidence_objects WHERE workspace_id=ANY($1::uuid[]))
         + (SELECT count(*)::int FROM evidence_derivatives d JOIN evidence_objects o ON o.id=d.evidence_id
             WHERE o.workspace_id=ANY($1::uuid[])) AS files,
        (SELECT count(*)::int FROM simple_invoices WHERE sample) AS samples,
        (SELECT count(*)::int FROM simple_invoices WHERE sample AND owner_id=ANY($1::uuid[])) AS "onDeleted",
        (SELECT count(*)::int FROM simple_invoices WHERE sample AND owner_id=ANY($2::uuid[])) AS "onKept",
        (SELECT count(*)::int FROM simple_invoices WHERE sample AND owner_id IS NULL) AS orphaned,
        (SELECT count(*)::int FROM simple_invoice_payments pay JOIN simple_invoices i ON i.id=pay.invoice_id WHERE i.sample) AS payments,
        (SELECT count(*)::int FROM simple_invoice_plans WHERE owner_id=ANY($2::uuid[])
            AND state<>'cancelled' AND terms->>'sample'='true') AS plans,
        (SELECT count(*)::int FROM simple_invoices WHERE NOT sample AND owner_id=ANY($1::uuid[])) AS real,
        (SELECT count(*)::int FROM coaching_submissions WHERE owner_id=ANY($2::uuid[])
            AND snapshot->>'sample'='true') AS coaching`,
      [doomed.map((a) => a.workspace), keptIds],
    )
  ).rows[0]!;
  return {
    doomed,
    plan: {
      accountsToDelete: doomed.length,
      accountsCreatedOnDemoSite: doomed.filter((a) => a.demo).length,
      accountsAlreadyDeleting: doomed.filter((a) => a.deleting).length,
      privateFiles: counts.files!,
      administratorsKept: kept.map((a) => ({
        displayName: a.name ?? "(no display name)",
        createdOnDemoSite: a.demo,
      })),
      sampleInvoices: counts.samples!,
      sampleInvoicesOnDeletedAccounts: counts.onDeleted!,
      sampleInvoicesOnKeptAccounts: counts.onKept!,
      sampleInvoicesWithoutAccount: counts.orphaned!,
      samplePaymentRecords: counts.payments!,
      samplePlansCancelled: counts.plans!,
      realInvoicesKeptForRetention: counts.real!,
      sampleCoachingSubmissionsOnKeptAccounts: counts.coaching!,
    },
  };
}

export function launchCleanup(pool: Pool, objects: ObjectStorage) {
  return {
    /** Counts only. Changes nothing. */
    async plan(): Promise<LaunchCleanupPlan> {
      return transaction(pool, async (tx) => {
        await tx.query("SET TRANSACTION READ ONLY");
        return (await readPlan(tx, false)).plan;
      });
    },
    /**
     * Runs the cleanup named `name` at most once on this database. Marks the
     * accounts, removes samples and records the run (with its Change history
     * counts) in one transaction, then finishes each deletion.
     */
    async once(name: string): Promise<LaunchCleanupResult> {
      type Marked =
        | { kind: "no-administrator" | "already-done" }
        | {
            kind: "marked";
            doomed: Account[];
            cancelled: number;
            samples: number;
          };
      const marked = await transaction<Marked>(pool, async (tx) => {
        // Several replicas or restarts start together; one runs it.
        await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          `launch-cleanup-${name}`,
        ]);
        const done = await tx.query(
          "SELECT 1 FROM launch_cleanup_runs WHERE name=$1",
          [name],
        );
        if (done.rowCount) return { kind: "already-done" };
        // The same lock as an administrator's student deletion (#881).
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtext('administrators'))",
        );
        const { plan, doomed } = await readPlan(tx, true);
        // Someone must still be able to run the launched site.
        if (!plan.administratorsKept.length)
          return { kind: "no-administrator" };
        // An account already being deleted (by its member or #881) keeps its
        // own marking; it is only finished below.
        for (const account of doomed.filter((a) => !a.deleting)) {
          // The marking of #881's delete: nothing can act for the account
          // from here, and the recovery sweep finishes it if this stops.
          await tx.query(
            "UPDATE workspaces SET deleting_at=CURRENT_TIMESTAMP WHERE id=$1",
            [account.workspace],
          );
          await tx.query(
            "UPDATE evidence_objects SET quarantine_state='deleting' WHERE workspace_id=$1",
            [account.workspace],
          );
        }
        // Samples on kept accounts and samples with no account. Samples on
        // the accounts above are erased when those accounts are deleted.
        await tx.query("SET LOCAL dne.sample_invoice_cleanup='on'");
        await tx.query(
          "DELETE FROM simple_invoices WHERE sample AND (owner_id = ANY($1::uuid[])) IS NOT TRUE",
          [doomed.map((a) => a.id)],
        );
        const cancelled = await tx.query(
          `UPDATE simple_invoice_plans SET state='cancelled',revision=revision+1
            WHERE state<>'cancelled' AND terms->>'sample'='true'
              AND (owner_id = ANY($1::uuid[])) IS NOT TRUE`,
          [doomed.map((a) => a.id)],
        );
        // Written only by the run that commits, so a later start skips it
        // and Change history shows it once. The recovery sweep finishes any
        // account removal left below.
        await tx.query(
          "INSERT INTO launch_cleanup_runs(name,accounts_deleted,sample_invoices_deleted,real_invoices_kept) VALUES($1,$2,$3,$4)",
          [
            name,
            plan.accountsToDelete,
            plan.sampleInvoices,
            plan.realInvoicesKeptForRetention,
          ],
        );
        return {
          kind: "marked",
          doomed,
          cancelled: cancelled.rowCount!,
          samples: plan.sampleInvoices,
        };
      });
      if (marked.kind !== "marked") return { kind: marked.kind };
      // Each account is removed at most once: a finished one is skipped, and
      // one the recovery sweep holds is left to it.
      for (const account of marked.doomed)
        await finishMarkedDeletion(pool, objects, account.id).catch(
          () => false,
        );
      const left = (
        await pool.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM principals WHERE id=ANY($1::uuid[])",
          [marked.doomed.map((a) => a.id)],
        )
      ).rows[0]!.n;
      const remaining = (
        await pool.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM simple_invoices WHERE sample",
        )
      ).rows[0]!.n;
      return {
        kind: "deleted",
        accountsDeleted: marked.doomed.length - left,
        accountsLeftForRecovery: left,
        sampleInvoicesDeleted: marked.samples - remaining,
        samplePlansCancelled: marked.cancelled,
        sampleInvoicesRemaining: remaining,
      };
    },
  };
}

export const LAUNCH_CLEANUP_RUN = "892";
/**
 * Runs the launch cleanup once at start-up, when the launch release asks.
 * Logs numbers only, never names, emails or ids. A failure is logged and the
 * site still starts; the next start tries again.
 */
export async function launchCleanupAtStart(
  pool: Pool,
  objects: ObjectStorage,
  log: (line: string) => void = console.info,
): Promise<void> {
  const cleanup = launchCleanup(pool, objects);
  const event = `launch-cleanup-${LAUNCH_CLEANUP_RUN}`;
  try {
    const before = await cleanup.plan();
    const result = await cleanup.once(LAUNCH_CLEANUP_RUN);
    const counts = {
      ...before,
      administratorsKept: before.administratorsKept.length,
    };
    log(
      JSON.stringify(
        result.kind === "deleted"
          ? {
              event,
              status: "deleted",
              before: counts,
              ...result,
              kind: undefined,
            }
          : { event, status: result.kind, before: counts },
      ),
    );
  } catch {
    log(JSON.stringify({ event, status: "failed" }));
  }
}
