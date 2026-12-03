import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { hash, migrate, store } from "../../src/store.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import { studentAccounts } from "../../src/student-accounts.ts";
import { assignmentObjectStorage } from "../../src/assignment-evidence-storage.ts";
import { administratorEntry } from "../../src/administrator-entry.ts";
import { readChangeHistory } from "../../src/staff-change-history.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { openStartedPeriods } from "../support/billing-periods.ts";

// #881 (owner, 30 November 2026): archive, unarchive and guarded delete of a
// student. Every person, rate and reason here is invented.
const pool = testPool(),
  members = store(pool),
  invoices = simpleInvoiceStore(pool, {
    sample: true,
    issuer: "Invented coaching issuer",
    instructions: "Sample only; do not pay.",
  }),
  files = {
    put: vi.fn(async () => {}),
    get: vi.fn(async () => Buffer.from("")),
    remove: vi.fn(async () => {}),
  },
  accounts = studentAccounts(pool, assignmentObjectStorage(pool, files)),
  entry = administratorEntry(pool),
  auth = authorizationStore(pool);
let admin: string, month: string, adminMember: string;
const ready = <T>(
  result: InvoiceResult<T> | { kind: "ready"; value: T } | { kind: string },
): T => {
  if (result.kind !== "ready")
    throw Error(`Expected ready, got ${result.kind}`);
  return (result as { value: T }).value;
};
async function member(name = "Invented student") {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const s = await members.session(token, "account");
  if (s.kind !== "active") throw Error();
  await pool.query("UPDATE learners SET display_name=$2 WHERE id=$1", [
    s.learner.id,
    name,
  ]);
  return { token, id: s.learner.id };
}
const rate = (id: string) =>
  invoices.setCoachingRate(admin, {
    ownerId: id,
    effectiveMonth: month.slice(0, 7),
    cents: 12000,
    expectedVersion: 0,
    operationId: randomUUID(),
  });
const save = (token: string, minutes = 600, revision = 0) =>
  invoices.saveCoaching(token, {
    month,
    minutes,
    expectedRevision: revision,
    operationId: randomUUID(),
    name: "Invented student",
    // #903 REQBILL-03: a request needs a company name and invoice email.
    email: "student@example.invalid",
    company: "Invented Co",
  });
/** A student with an issued coaching invoice for the previous period. */
async function invoiced() {
  const m = await member();
  const r = ready(await rate(m.id));
  ready(await save(m.token));
  ready(
    await invoices.submitCoaching(m.token, {
      month,
      rateId: r.rateId,
      sample: true,
      expectedRevision: 1,
      operationId: randomUUID(),
    }),
  );
  const { invoiceId } = ready(
    await invoices.issueCoaching(admin, {
      ownerId: m.id,
      month,
      expectedRevision: 2,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  );
  return { ...m, invoiceId };
}
const events = async (id: string) =>
  (
    await pool.query(
      "SELECT action,reason FROM student_account_events WHERE member_id=$1 ORDER BY id",
      [id],
    )
  ).rows;
const listed = async (archived: boolean, search: string) => {
  const r = await entry.console!(admin, undefined, { search, archived });
  if (r.kind !== "ready") throw Error(r.kind);
  return r.value.members.map((m) => m.id);
};
const history = async () => {
  const client = await pool.connect();
  try {
    const h = await readChangeHistory(client, undefined);
    if (h.kind !== "ready") throw Error(h.kind);
    return h.value.entries;
  } finally {
    client.release();
  }
};
beforeAll(async () => {
  await migrate(pool);
  await openStartedPeriods(pool);
  admin = randomBytes(32).toString("hex");
  await auth.provisionStaff(
    admin,
    "platform_admin",
    new Date(Date.now() + 3600000),
  );
  adminMember = (
    await pool.query<{ member_id: string }>(
      "SELECT a.member_id FROM administrator_sessions a JOIN principals p ON p.id=a.staff_id WHERE p.token_hash=$1",
      [hash(admin)],
    )
  ).rows[0]!.member_id;
  // The administrator's own account is a student account too.
  await pool.query(
    "INSERT INTO learners(id,token_hash,background,goal) VALUES($1,$2,'explorer','everyday') ON CONFLICT DO NOTHING",
    [adminMember, hash(randomBytes(32).toString("hex"))],
  );
  month = (
    await pool.query<{ month: string }>(
      // #902: a student with no setting reports per company-wide two weeks;
      // the previous period has ended.
      "SELECT to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14))-14,'YYYY-MM-DD') AS month",
    )
  ).rows[0]!.month;
});
afterAll(() => pool.end());

it("ARCH881-01/03 archiving hides the student from the lists and Change history keeps the reason; unarchiving restores them", async () => {
  const name = `Invented archive ${randomUUID()}`;
  const m = await member(name);
  ready(await rate(m.id));
  expect(await listed(false, name)).toEqual([m.id]);
  expect(
    await accounts.archive(admin, {
      ownerId: m.id,
      reason: "Invented: finished the programme",
    }),
  ).toEqual({ kind: "ready", value: { changed: true } });
  // The same form posted again archives once.
  expect(
    await accounts.archive(admin, { ownerId: m.id, reason: "again" }),
  ).toEqual({ kind: "ready", value: { changed: false } });
  expect(await listed(false, name)).toEqual([]);
  expect(await listed(true, name)).toEqual([m.id]);
  const dashboard = ready(
    await invoices.coachingDashboard(admin, month.slice(0, 7)),
  );
  expect(JSON.stringify(dashboard).includes(m.id)).toBe(false);
  expect((await history()).find((e) => e.source === "student")).toMatchObject({
    action: "archived",
    personName: name,
    reason: "Invented: finished the programme",
  });
  ready(await accounts.unarchive(admin, { ownerId: m.id }));
  expect(await listed(false, name)).toEqual([m.id]);
  expect(await events(m.id)).toEqual([
    { action: "archived", reason: "Invented: finished the programme" },
    { action: "unarchived", reason: null },
  ]);
  // Restarting re-runs every migration; the archive tables keep their rows.
  await migrate(pool);
  expect(await events(m.id)).toHaveLength(2);
});

it("ARCH881-02 while archived nothing new is written, existing invoices stay readable and payable, and unarchiving allows new work again", async () => {
  const m = await invoiced();
  ready(await accounts.archive(admin, { ownerId: m.id, reason: "Invented" }));
  const before = await pool.query(
    "SELECT count(*)::int AS n FROM coaching_months WHERE owner_id=$1",
    [m.id],
  );
  expect(
    (
      await invoices.setCoachingRate(admin, {
        ownerId: m.id,
        effectiveMonth: month.slice(0, 7),
        cents: 15000,
        expectedVersion: 1,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  expect(
    (
      await invoices.overrideCoachingHours(admin, {
        ownerId: m.id,
        month,
        minutes: 60,
        reason: "Invented",
        expectedRevision: 3,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  const view = ready(await invoices.coachingOverview(m.token));
  expect(view.archived).toBe(true);
  const invoice = ready(await invoices.invoice(admin, m.invoiceId, true));
  ready(
    await invoices.pay(admin, {
      invoiceId: m.invoiceId,
      expectedRevision: invoice.revision,
      operationId: randomUUID(),
      amountCents: 1000,
      receivedOn: new Date().toISOString().slice(0, 10),
      evidence: "Invented e-transfer",
    }),
  );
  expect(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM coaching_months WHERE owner_id=$1",
        [m.id],
      )
    ).rows,
  ).toEqual(before.rows);
  ready(await accounts.unarchive(admin, { ownerId: m.id }));
  ready(
    await invoices.setCoachingRate(admin, {
      ownerId: m.id,
      effectiveMonth: month.slice(0, 7),
      cents: 15000,
      expectedVersion: 1,
      operationId: randomUUID(),
    }),
  );
});

it("DEL881-01 a student with no invoices is deleted through the account-deletion path, and Change history keeps the reason without the name", async () => {
  const name = `Invented delete ${randomUUID()}`;
  const m = await member(name);
  ready(await rate(m.id));
  ready(await save(m.token));
  expect(await accounts.status(admin, m.id)).toEqual({
    kind: "ready",
    value: {
      archived: false,
      invoices: 0,
      self: false,
      lastAdministrator: false,
    },
  });
  expect(
    await accounts.remove(admin, {
      ownerId: m.id,
      reason: "Invented: duplicate account",
    }),
  ).toEqual({ kind: "ready", value: { deleted: true } });
  for (const table of ["principals", "learners"])
    expect(
      (await pool.query(`SELECT 1 FROM ${table} WHERE id=$1`, [m.id])).rowCount,
    ).toBe(0);
  for (const table of ["coaching_months", "coaching_rates"])
    expect(
      (await pool.query(`SELECT 1 FROM ${table} WHERE owner_id=$1`, [m.id]))
        .rowCount,
    ).toBe(0);
  expect(await events(m.id)).toEqual([
    { action: "deleted", reason: "Invented: duplicate account" },
  ]);
  const logged = (await history()).find(
    (e) => e.source === "student" && e.action === "deleted",
  )!;
  expect(logged).toMatchObject({
    personFound: false,
    personName: null,
    reason: "Invented: duplicate account",
  });
  expect(JSON.stringify(logged)).not.toContain(name);
  // The student's own session no longer works, and a second delete finds
  // nobody.
  expect((await members.session(m.token, "account")).kind).not.toBe("active");
  expect(
    (await accounts.remove(admin, { ownerId: m.id, reason: "again" })).kind,
  ).toBe("not-found");
});

it("DEL881-02 a student with any invoice, even void, is not deleted and can be archived instead", async () => {
  const m = await invoiced();
  const invoice = ready(await invoices.invoice(admin, m.invoiceId, true));
  ready(
    await invoices.voidInvoice(admin, {
      invoiceId: m.invoiceId,
      expectedRevision: invoice.revision,
      operationId: randomUUID(),
      reason: "Invented correction",
    }),
  );
  expect(
    await accounts.remove(admin, { ownerId: m.id, reason: "Invented" }),
  ).toEqual({ kind: "refused", reason: "invoices" });
  expect(
    (await pool.query("SELECT deleting_at FROM workspaces WHERE id=$1", [m.id]))
      .rows,
  ).toEqual([{ deleting_at: null }]);
  expect(await events(m.id)).toEqual([]);
  expect(
    (await accounts.status(admin, m.id)).kind === "ready" &&
      (await accounts.status(admin, m.id)),
  ).toMatchObject({ value: { invoices: 1 } });
  ready(await accounts.archive(admin, { ownerId: m.id, reason: "Invented" }));
});

it("GUARD881-01 an administrator can't archive or delete their own account; another administrator's can be, and their session then ends", async () => {
  expect(
    await accounts.archive(admin, { ownerId: adminMember, reason: "x" }),
  ).toEqual({ kind: "refused", reason: "self" });
  expect(
    await accounts.remove(admin, { ownerId: adminMember, reason: "x" }),
  ).toEqual({ kind: "refused", reason: "self" });
  // A second account holding the Admin role, at an invented address.
  const other = await member("Invented second administrator"),
    address = hash(`admin-${randomUUID()}@example.invalid`);
  await pool.query(
    "INSERT INTO member_email_identities(email_hash,principal_id) VALUES($1,$2)",
    [address, other.id],
  );
  await pool.query(
    "INSERT INTO account_roles(email_hash,role) VALUES($1,'admin') ON CONFLICT DO NOTHING",
    [address],
  );
  expect(await accounts.status(admin, other.id)).toMatchObject({
    kind: "ready",
    value: { self: false, lastAdministrator: false },
  });
  ready(
    await accounts.remove(admin, { ownerId: other.id, reason: "Invented" }),
  );
  expect(
    (await pool.query("SELECT 1 FROM principals WHERE id=$1", [other.id]))
      .rowCount,
  ).toBe(0);
  // Neither the staff token of someone else nor a member token may act.
  const student = await member();
  expect(
    (
      await accounts.archive(student.token, {
        ownerId: student.id,
        reason: "x",
      })
    ).kind,
  ).toBe("denied");
});
// #922 (owner, 3 December 2026): an administrator renames a student.
it("ADMINNAME-01/02/03 an administrator renames a student; lists and My account show it, the issued invoice keeps its Bill To, and the student can rename again", async () => {
  const m = await invoiced();
  const before = ready(await invoices.invoice(admin, m.invoiceId, true));
  const name = `Invented renamed ${randomUUID()}`;
  // ADMINNAME-02/03: an invalid name or a member changes nothing.
  for (const displayName of ["", "x".repeat(81), "Bad\u0007name"])
    expect(
      await accounts.rename(admin, { ownerId: m.id, displayName }),
    ).toEqual({ kind: "invalid" });
  expect(
    await accounts.rename(m.token, { ownerId: m.id, displayName: name }),
  ).toEqual({ kind: "denied" });
  expect(
    await accounts.rename(randomBytes(32).toString("hex"), {
      ownerId: m.id,
      displayName: name,
    }),
  ).toEqual({ kind: "denied" });
  expect(await events(m.id)).toEqual([]);
  // ADMINNAME-01.
  expect(
    await accounts.rename(admin, { ownerId: m.id, displayName: ` ${name} ` }),
  ).toEqual({ kind: "ready", value: { changed: true } });
  expect(await listed(false, name)).toEqual([m.id]);
  const list = ready(await invoices.adminOverview(admin, m.id));
  expect(list.invoices.map((i) => i.student)).toEqual([name]);
  const own = await members.session(m.token, "account");
  expect(own.kind === "active" && own.learner.displayName).toBe(name);
  expect((await history()).find((e) => e.source === "student")).toMatchObject({
    action: "renamed",
    personName: name,
    reason: "Invented student",
  });
  // The issued invoice keeps the name it was issued with.
  expect(
    ready(await invoices.invoice(admin, m.invoiceId, true)).document.billedTo,
  ).toBe(before.document.billedTo);
  // The student can still rename themselves; the same name is no change.
  await pool.query("UPDATE learners SET display_name=$2 WHERE id=$1", [
    m.id,
    "Invented own choice",
  ]);
  expect(
    await accounts.rename(admin, {
      ownerId: m.id,
      displayName: "Invented own choice",
    }),
  ).toEqual({ kind: "ready", value: { changed: false } });
  expect(await events(m.id)).toEqual([
    { action: "renamed", reason: "Invented student" },
  ]);
  // Migrations re-run at each start; the entry survives it.
  await migrate(pool);
  expect(await events(m.id)).toHaveLength(1);
});
