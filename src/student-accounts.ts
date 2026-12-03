import type { Pool, PoolClient } from "pg";
import {
  ADMINISTRATORS_LOCK,
  otherLiveAdministrator,
} from "./account-role-admin.ts";
import type { ObjectStorage } from "./evidence.ts";
import { finishMarkedDeletion } from "./deletion-recovery.ts";
import { transaction } from "./member-email-access.ts";
import { invoiceText, invoiceUuid } from "./simple-invoice-values.ts";
import { hash } from "./store.ts";
import { displayNameValue } from "./validation.ts";

/**
 * #881 (owner, 30 November 2026): an administrator archives, unarchives or
 * deletes a student. While archived nothing new is created for them; see
 * `archivedStudent`. Deleting is allowed only with no invoice of any kind,
 * and never for oneself or the last administrator (consistent with #870).
 */
export interface StudentAccountStatus {
  archived: boolean;
  /** Every invoice ever issued to the student, void and sample included. */
  invoices: number;
  /** The student is the administrator acting. */
  self: boolean;
  /** The student holds the Admin role and no other live account does. An
   * archived administrator can still act, so they count. */
  lastAdministrator: boolean;
}
export type StudentAccountRefusal = "self" | "last-administrator" | "invoices";
export type StudentAccountResult<T> =
  | { kind: "ready"; value: T }
  | { kind: "refused"; reason: StudentAccountRefusal }
  | { kind: "denied" | "invalid" | "not-found" | "unavailable" };
export interface StudentAccounts {
  status(
    staffToken: string,
    ownerId: string,
  ): Promise<StudentAccountResult<StudentAccountStatus>>;
  archive(
    staffToken: string,
    input: { ownerId: string; reason: string },
  ): Promise<StudentAccountResult<{ changed: boolean }>>;
  unarchive(
    staffToken: string,
    input: { ownerId: string },
  ): Promise<StudentAccountResult<{ changed: boolean }>>;
  remove(
    staffToken: string,
    input: { ownerId: string; reason: string },
  ): Promise<StudentAccountResult<{ deleted: true }>>;
  /** #922: an administrator changes the student's display name. */
  rename(
    staffToken: string,
    input: { ownerId: string; displayName: string },
  ): Promise<
    Exclude<StudentAccountResult<{ changed: boolean }>, { kind: "refused" }>
  >;
}

/** SQL true when the student `column` names is archived. */
export const archivedStudent = (column: string) =>
  `EXISTS(SELECT 1 FROM student_archives sa WHERE sa.owner_id=${column})`;

class Stop extends Error {
  readonly result: StudentAccountResult<never>;
  constructor(result: StudentAccountResult<never>) {
    super(result.kind);
    this.result = result;
  }
}

export function studentAccounts(
  pool: Pool,
  objects: ObjectStorage,
): StudentAccounts {
  /**
   * The current platform administrator's staff and member ids, then the
   * student's account, locked so no invoice, hours or plan is written for
   * them meanwhile. Administrator counts are serialized by one lock.
   */
  async function run<T>(
    staffToken: string,
    ownerId: string,
    use: (
      tx: PoolClient,
      actor: string,
      status: StudentAccountStatus,
    ) => Promise<StudentAccountResult<T>>,
  ): Promise<StudentAccountResult<T>> {
    if (!/^[a-f0-9]{64}$/.test(staffToken) || !invoiceUuid(ownerId))
      return { kind: "invalid" };
    try {
      return await transaction(pool, async (tx) => {
        const actor = (
          await tx.query<{ id: string; memberId: string }>(
            `SELECT p.id,a.member_id AS "memberId" FROM principals p
               JOIN authorized_staff_profiles s ON s.principal_id=p.id
               JOIN administrator_sessions a ON a.staff_id=p.id
              WHERE p.token_hash=$1 AND p.kind='staff' AND p.revoked_at IS NULL
                AND p.expires_at>clock_timestamp() AND s.role='platform_admin'`,
            [hash(staffToken)],
          )
        ).rows[0];
        if (!actor) throw new Stop({ kind: "denied" });
        await tx.query(ADMINISTRATORS_LOCK);
        const found = await tx.query(
          `SELECT w.id FROM principals p JOIN learners l ON l.id=p.id
             JOIN workspaces w ON w.id=p.id AND w.owner_principal_id=p.id AND w.deleting_at IS NULL
            WHERE p.id=$1 AND p.kind='member' FOR UPDATE OF w`,
          [ownerId],
        );
        if (!found.rowCount) throw new Stop({ kind: "not-found" });
        const status = (
          await tx.query<StudentAccountStatus>(
            `SELECT ${archivedStudent("$1")} AS archived,
               (SELECT count(*)::int FROM simple_invoices WHERE owner_id=$1) AS invoices,
               $1::uuid=$2::uuid AS self,
               EXISTS(SELECT 1 FROM member_email_identities e JOIN account_roles r ON r.email_hash=e.email_hash AND r.role='admin' WHERE e.principal_id=$1)
               AND NOT ${otherLiveAdministrator("e.principal_id<>$1")} AS "lastAdministrator"`,
            [ownerId, actor.memberId],
          )
        ).rows[0]!;
        const result = await use(tx, actor.id, status);
        if (result.kind !== "ready") throw new Stop(result as never);
        return result;
      });
    } catch (error) {
      return error instanceof Stop
        ? (error.result as StudentAccountResult<T>)
        : { kind: "unavailable" };
    }
  }
  const guard = (s: StudentAccountStatus) =>
    s.self
      ? ({ kind: "refused", reason: "self" } as const)
      : s.lastAdministrator
        ? ({ kind: "refused", reason: "last-administrator" } as const)
        : null;
  const record = (
    tx: PoolClient,
    actor: string,
    action: "archived" | "unarchived" | "deleted" | "renamed",
    ownerId: string,
    reason: string | null,
  ) =>
    tx.query(
      "INSERT INTO student_account_events(actor_id,action,member_id,reason) VALUES($1,$2,$3,$4)",
      [actor, action, ownerId, reason],
    );
  return {
    status: (staffToken, ownerId) =>
      run(staffToken, ownerId, async (_tx, _actor, status) => ({
        kind: "ready",
        value: status,
      })),
    async archive(staffToken, input) {
      if (!input || !invoiceText(input.reason, 500)) return { kind: "invalid" };
      return run<{ changed: boolean }>(
        staffToken,
        input.ownerId,
        async (tx, actor, status) => {
          // The same form posted twice archives once.
          if (status.archived)
            return { kind: "ready", value: { changed: false } };
          const refused = guard(status);
          if (refused) return refused;
          await tx.query("INSERT INTO student_archives(owner_id) VALUES($1)", [
            input.ownerId,
          ]);
          await record(
            tx,
            actor,
            "archived",
            input.ownerId,
            input.reason.trim(),
          );
          return { kind: "ready", value: { changed: true } };
        },
      );
    },
    async unarchive(staffToken, input) {
      if (!input) return { kind: "invalid" };
      return run<{ changed: boolean }>(
        staffToken,
        input.ownerId,
        async (tx, actor, status) => {
          if (!status.archived)
            return { kind: "ready", value: { changed: false } };
          await tx.query("DELETE FROM student_archives WHERE owner_id=$1", [
            input.ownerId,
          ]);
          await record(tx, actor, "unarchived", input.ownerId, null);
          return { kind: "ready", value: { changed: true } };
        },
      );
    },
    async remove(staffToken, input) {
      if (!input || !invoiceText(input.reason, 500)) return { kind: "invalid" };
      const marked = await run(
        staffToken,
        input.ownerId,
        async (tx, actor, status) => {
          const refused =
            guard(status) ??
            (status.invoices
              ? ({ kind: "refused", reason: "invoices" } as const)
              : null);
          if (refused) return refused;
          // The same marking as the student's own deletion (`removeWorkspace`):
          // from here nothing can act for the account, and the recovery
          // sweep finishes the removal if this request stops.
          await tx.query(
            "UPDATE workspaces SET deleting_at=COALESCE(deleting_at,CURRENT_TIMESTAMP) WHERE id=$1",
            [input.ownerId],
          );
          await tx.query(
            "UPDATE evidence_objects SET quarantine_state='deleting' WHERE workspace_id=$1",
            [input.ownerId],
          );
          await record(
            tx,
            actor,
            "deleted",
            input.ownerId,
            input.reason.trim(),
          );
          return { kind: "ready", value: { deleted: true } as const };
        },
      );
      if (marked.kind !== "ready") return marked;
      // The account is already unreachable; a failure here is retried by
      // the deletion recovery sweep.
      await finishMarkedDeletion(pool, objects, input.ownerId).catch(
        () => false,
      );
      return marked;
    },
    /**
     * #922 ADMINNAME-01/02: the same rule as the student's own profile form.
     * The entry keeps the previous name; the student can rename themselves
     * afterwards, and issued invoices keep their Bill To.
     */
    async rename(staffToken, input) {
      const name = displayNameValue(input?.displayName);
      if (name === undefined) return { kind: "invalid" };
      // Never refused: a rename has no self or last-administrator guard.
      return (await run<{ changed: boolean }>(
        staffToken,
        input.ownerId,
        async (tx, actor) => {
          const previous = (
            await tx.query<{ name: string | null }>(
              "SELECT display_name AS name FROM learners WHERE id=$1 FOR UPDATE",
              [input.ownerId],
            )
          ).rows[0]!.name;
          if (previous === name)
            return { kind: "ready", value: { changed: false } };
          await tx.query("UPDATE learners SET display_name=$2 WHERE id=$1", [
            input.ownerId,
            name,
          ]);
          await record(tx, actor, "renamed", input.ownerId, previous);
          return { kind: "ready", value: { changed: true } };
        },
      )) as Exclude<
        StudentAccountResult<{ changed: boolean }>,
        { kind: "refused" }
      >;
    },
  };
}
