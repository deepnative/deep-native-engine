import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { migrate, store } from "../../src/store.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { catalogStore, seedDraftPack } from "../../src/catalog.ts";
import { foundationImportStore } from "../../src/foundation-import.ts";
import { reviewedFoundation } from "../../src/foundation-pack.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import {
  launchCleanup,
  launchCleanupAtStart,
} from "../../src/launch-cleanup.ts";
import { readChangeHistory } from "../../src/staff-change-history.ts";
import type { ObjectStorage } from "../../src/evidence.ts";
import { testPool } from "../support/database.ts";

// #892 (owner, 30 Nov 2026): at launch, delete every account except
// administrators, and every sample invoice, once. Real invoices keep their
// retention. One Change history entry gives the counts.
const pool = testPool(),
  members = store(pool),
  demoMembers = store(pool, { demoSite: true }),
  auth = authorizationStore(pool),
  catalog = catalogStore(pool);
const sampleSettings = {
  sample: true,
  issuer: "Invented invoice issuer",
  instructions: "Sample only; do not pay.",
};
const samples = simpleInvoiceStore(pool, sampleSettings),
  real = simpleInvoiceStore(pool, { ...sampleSettings, sample: false });
const removedObjects: string[] = [];
const objects = {
  put: async () => {},
  get: async () => Buffer.alloc(0),
  remove: async (key: string) => {
    removedObjects.push(key);
  },
} as ObjectStorage;
const cleanup = launchCleanup(pool, objects);
const ready = <T>(r: InvoiceResult<T>): T => {
  if (r.kind !== "ready") throw Error(`Expected invoice result: ${r.kind}`);
  return r.value;
};
let staffAdmin: string, today: string;
const adminHashes: string[] = [];
async function member(name: string, adminEmail?: string, demo = false) {
  const token = randomBytes(32).toString("hex");
  await (demo ? demoMembers : members).create(token, {
    background: "explorer",
    goal: "everyday",
  });
  const session = await members.session(token, "account");
  if (session.kind !== "active") throw Error("Member fixture missing");
  const id = session.learner.id;
  await pool.query("UPDATE learners SET display_name=$2 WHERE id=$1", [
    id,
    name,
  ]);
  if (adminEmail) {
    const hash = createHash("sha256").update(adminEmail).digest("hex");
    adminHashes.push(hash);
    await pool.query(
      "INSERT INTO member_email_identities(email_hash,principal_id) VALUES($1,$2)",
      [hash, id],
    );
    await pool.query(
      "INSERT INTO account_roles(email_hash,role) VALUES($1,'admin') ON CONFLICT DO NOTHING",
      [hash],
    );
  }
  return { token, id };
}
async function invoiceFor(
  m: { token: string; id: string },
  service = samples,
  cadence: "one_time" | "monthly" = "one_time",
) {
  const p = ready(
    await service.propose(staffAdmin, {
      ownerId: m.id,
      operationId: randomUUID(),
      courses: [{ id: "FND-001", version: 2, amountCents: 1000 }],
      cadence,
      startsOn: today,
      taxCents: 0,
    }),
  );
  const accepted = ready(
    await service.accept(m.token, {
      planId: p.planId,
      expectedRevision: 1,
      operationId: randomUUID(),
      name: "Invented student",
      email: "invented-student@example.invalid",
    }),
  );
  return { planId: p.planId, invoiceId: accepted.invoiceId };
}
const count = async (sql: string, values: unknown[] = []) =>
  (await pool.query<{ n: number }>(`SELECT count(*)::int AS n ${sql}`, values))
    .rows[0]!.n;

beforeAll(async () => {
  await migrate(pool);
  await pool.query("TRUNCATE principals,cohorts,content_versions CASCADE");
  await pool.query("DELETE FROM simple_invoices WHERE owner_id IS NULL");
  await seedDraftPack(pool);
  const editor = randomBytes(32).toString("hex"),
    reviewer = randomBytes(32).toString("hex");
  staffAdmin = randomBytes(32).toString("hex");
  const until = new Date(Date.now() + 3_600_000);
  await auth.provisionStaff(staffAdmin, "platform_admin", until);
  await auth.provisionStaff(editor, "editor", until);
  await auth.provisionStaff(reviewer, "reviewer", until);
  expect(await foundationImportStore(pool).import(editor)).toBe("imported");
  for (const item of await reviewedFoundation()) {
    expect(await catalog.submit(editor, item.id, item.version)).toBe(true);
    expect(await catalog.approve(reviewer, item.id, item.version, true)).toBe(
      true,
    );
    expect(await catalog.publish(editor, item.id, item.version)).toBe(true);
  }
  today = (
    await pool.query<{ day: string }>(
      "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS day",
    )
  ).rows[0]!.day;
});
// Later files in this lane count the seeded roles, so remove the invented ones.
afterAll(async () => {
  await pool.query("DELETE FROM account_roles WHERE email_hash=ANY($1)", [
    adminHashes,
  ]);
  await pool.end();
});

it("LAUNCH-08/10/14 the plan counts exactly what the run then deletes, and Change history shows it once", async () => {
  const administrator = await member(
    "Invented Administrator",
    "launch-admin@example.invalid",
  );
  const student = await member("Invented Student", undefined, true),
    payer = await member("Invented Payer", undefined, true),
    customer = await member("Invented Real Customer"),
    archived = await member("Invented Archived Student"),
    leaving = await member("Invented Leaving Member");
  // #881: an archived student, and an account whose own deletion began but
  // did not finish. Each is counted once and removed once.
  await pool.query("INSERT INTO student_archives(owner_id) VALUES($1)", [
    archived.id,
  ]);
  await pool.query(
    "UPDATE workspaces SET deleting_at=CURRENT_TIMESTAMP WHERE id=$1",
    [leaving.id],
  );
  // Sample invoices: one on a kept administrator (with a live monthly sample
  // plan), one plain, one with a recorded payment. One real invoice.
  const adminSample = await invoiceFor(administrator, samples, "monthly");
  await invoiceFor(student);
  const paid = await invoiceFor(payer);
  const before = ready(await samples.invoice(staffAdmin, paid.invoiceId, true));
  ready(
    await samples.pay(staffAdmin, {
      invoiceId: paid.invoiceId,
      expectedRevision: before.revision,
      operationId: randomUUID(),
      amountCents: 500,
      receivedOn: today,
      evidence: "Invented reference",
    }),
  );
  const realInvoice = await invoiceFor(customer, real);

  const plan = await cleanup.plan();
  // The staff administrator fixture is itself an administrator account.
  expect(plan.administratorsKept).toHaveLength(2);
  expect(plan.administratorsKept).toContainEqual({
    displayName: "Invented Administrator",
    createdOnDemoSite: false,
  });
  expect({ ...plan, administratorsKept: [] }).toEqual({
    accountsToDelete: 5,
    accountsCreatedOnDemoSite: 2,
    accountsAlreadyDeleting: 1,
    privateFiles: 0,
    administratorsKept: [],
    sampleInvoices: 3,
    sampleInvoicesOnDeletedAccounts: 2,
    sampleInvoicesOnKeptAccounts: 1,
    sampleInvoicesWithoutAccount: 0,
    samplePaymentRecords: 1,
    samplePlansCancelled: 1,
    realInvoicesKeptForRetention: 1,
    sampleCoachingSubmissionsOnKeptAccounts: 0,
  });
  expect(await count("FROM principals WHERE kind='member'")).toBe(7);
  expect(await count("FROM simple_invoices WHERE sample")).toBe(3);

  // Outside the cleanup a sample invoice with an account is still kept.
  await expect(
    pool.query("DELETE FROM simple_invoices WHERE id=$1", [
      adminSample.invoiceId,
    ]),
  ).rejects.toThrow("Issued invoice is retained");

  // LAUNCH-10: the run deletes everything it counted.
  const done = await cleanup.once("test-a");
  expect(done).toEqual({
    kind: "deleted",
    accountsDeleted: 5,
    accountsLeftForRecovery: 0,
    sampleInvoicesDeleted: 3,
    samplePlansCancelled: 1,
    sampleInvoicesRemaining: 0,
  });
  const left = (
    await pool.query<{ id: string }>(
      "SELECT id FROM principals WHERE kind='member'",
    )
  ).rows.map((r) => r.id);
  expect(left).toHaveLength(2);
  expect(left).toContain(administrator.id);
  for (const gone of [student, payer, customer, archived, leaving])
    expect(left).not.toContain(gone.id);
  expect(await count("FROM simple_invoices WHERE sample")).toBe(0);
  expect(await count("FROM simple_invoice_payments")).toBe(0);
  // The real invoice stays for its six-year retention, unlinked.
  expect(
    (
      await pool.query(
        "SELECT owner_id,sample FROM simple_invoices WHERE id=$1",
        [realInvoice.invoiceId],
      )
    ).rows,
  ).toEqual([{ owner_id: null, sample: false }]);
  expect(
    (
      await pool.query("SELECT state FROM simple_invoice_plans WHERE id=$1", [
        adminSample.planId,
      ])
    ).rows,
  ).toEqual([{ state: "cancelled" }]);
  // LAUNCH-14: one Change history entry, counts only.
  const client = await pool.connect();
  try {
    const history = await readChangeHistory(client, undefined);
    expect(history.kind).toBe("ready");
    const launch =
      history.kind === "ready"
        ? history.value.entries.filter((e) => e.source === "launch")
        : [];
    expect(launch).toMatchObject([
      {
        action: "cleanup",
        reason:
          "5 accounts deleted, 3 sample invoices deleted, 1 real invoices kept for retention",
      },
    ]);
  } finally {
    client.release();
  }
  // No per-account entries: the summary is the record.
  expect(
    await count("FROM student_account_events WHERE member_id=ANY($1)", [
      [student.id, payer.id, customer.id, archived.id, leaving.id],
    ]),
  ).toBe(0);
  // The administrator still signs in.
  expect((await members.session(administrator.token, "account")).kind).toBe(
    "active",
  );
  expect((await members.session(student.token, "account")).kind).not.toBe(
    "active",
  );
  // A second dry run finds nothing left to do.
  expect(await cleanup.plan()).toMatchObject({
    accountsToDelete: 0,
    sampleInvoices: 0,
    samplePlansCancelled: 0,
  });
});

// #892 LAUNCH-12/13 (owner: "just go ahead"): the launch release runs it once
// at start-up. Two replicas starting together still run it once.
it("LAUNCH-12 the launch run deletes once, even when two starts race, and logs numbers only", async () => {
  const administrator = await member(
    "Invented Second Administrator",
    "launch-admin-2@example.invalid",
  );
  const student = await member("Invented Late Student", undefined, true);
  await invoiceFor(student);
  await invoiceFor(administrator);
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  await Promise.all([
    launchCleanupAtStart(pool, objects, log),
    launchCleanupAtStart(pool, objects, log),
  ]);
  const results = lines.map((line) => JSON.parse(line));
  expect(results.map((r) => r.status).sort()).toEqual([
    "already-done",
    "deleted",
  ]);
  const deleted = results.find((r) => r.status === "deleted");
  expect(deleted).toMatchObject({
    event: "launch-cleanup-892",
    accountsDeleted: 1,
    accountsLeftForRecovery: 0,
    sampleInvoicesDeleted: 2,
    sampleInvoicesRemaining: 0,
  });
  for (const line of lines) {
    expect(line).not.toContain("Invented");
    expect(line).not.toContain("example.invalid");
    expect(line).not.toContain(student.id);
  }
  expect(
    (
      await pool.query(
        "SELECT name,accounts_deleted,sample_invoices_deleted FROM launch_cleanup_runs WHERE name='892'",
      )
    ).rows,
  ).toEqual([{ name: "892", accounts_deleted: 1, sample_invoices_deleted: 2 }]);
  // Change history has the run once, whichever start wrote it.
  expect(await count("FROM launch_cleanup_runs WHERE name='892'")).toBe(1);
  expect(await count("FROM principals WHERE id=$1", [student.id])).toBe(0);
  expect(await count("FROM principals WHERE id=$1", [administrator.id])).toBe(
    1,
  );
  // A later start (a restart or the next release) does nothing.
  const later = await member("Invented Later Member");
  await launchCleanupAtStart(pool, objects, log);
  expect(JSON.parse(lines.at(-1)!).status).toBe("already-done");
  expect(await count("FROM principals WHERE id=$1", [later.id])).toBe(1);
});
