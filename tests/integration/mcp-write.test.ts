import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { agentChangeLog } from "../../src/agent-changes.ts";
import { agentKeyStore } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import { billingProfileStore } from "../../src/billing-profile.ts";
import { catalogStore, seedDraftPack } from "../../src/catalog.ts";
import { foundationImportStore } from "../../src/foundation-import.ts";
import { reviewedFoundation } from "../../src/foundation-pack.ts";
import { PROGRAM_DIGEST } from "../../src/program-values.ts";
import { coachingAgreedChangesStore } from "../../src/coaching-agreed-changes.ts";
import { coachingTermsStore } from "../../src/coaching-terms.ts";
import { MCP_TOOL_NAMES } from "../../src/mcp-tools.ts";
import { WRITE_TOOL_NAMES } from "../../src/mcp-write-tools.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { programEnrollmentStore } from "../../src/program-enrollments.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import { hash, migrate, store } from "../../src/store.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { openStartedPeriods } from "../support/billing-periods.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #929 MCPWRITE-01..06 on real PostgreSQL through the real stores: a
// student's agent key that can make changes, the two-step tools and the
// record of changes. Invented people and addresses only.
const pool = testPool(),
  members = store(pool),
  invoices = simpleInvoiceStore(pool, {
    sample: true,
    issuer: "Invented coaching issuer",
    instructions: "Sample only; do not pay.",
  }),
  billing = billingProfileStore(pool),
  programs = programEnrollmentStore(pool, "test"),
  catalog = catalogStore(pool),
  keys = agentKeyStore(pool, Buffer.alloc(32, 6)),
  changes = agentChangeLog(pool),
  secret = "mcp-write-integration-test",
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000",
  application = app(members, {
    origin,
    secret,
    mode: "test" as const,
    simpleInvoices: invoices,
    billingProfiles: billing,
    coachingTerms: coachingTermsStore(pool),
    agreedChanges: coachingAgreedChangesStore(pool),
    programs,
    memberExport: memberExportStore(pool),
    agentKeys: keys,
    agentChanges: changes,
  }),
  auth = authorizationStore(pool);
let admin: string, week: string, startsOn: string;
const staff = async (role: "platform_admin" | "reviewer" | "editor") => {
  const token = randomBytes(32).toString("hex");
  await auth.provisionStaff(token, role, new Date(Date.now() + 3_600_000));
  return token;
};
const ready = <T>(result: InvoiceResult<T>): T => {
  if (result.kind !== "ready")
    throw Error(`Expected ready, got ${result.kind}`);
  return result.value;
};
async function member(name = "Invented Student Sam") {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const s = await members.session(token, "account");
  if (s.kind !== "active") throw Error("Invented member missing");
  await pool.query("UPDATE learners SET display_name=$2 WHERE id=$1", [
    s.learner.id,
    name,
  ]);
  return { token, id: s.learner.id };
}
const page = (path: string, token: string) =>
  withLoopback(application, (s) =>
    request(s).get(path).set("Host", host).set("Cookie", `${COOKIE}=${token}`),
  );
const form = (path: string, token: string, fields: Record<string, string>) =>
  withLoopback(application, (s) =>
    request(s)
      .post(path)
      .set("Host", host)
      .set("Origin", origin)
      .set("Cookie", `${COOKIE}=${token}`)
      .type("form")
      .send({ csrf: csrf(token, secret), ...fields }),
  );
/** Create a key through the Agent access form and read it off the page. */
async function createKey(token: string, name: string, canChange: boolean) {
  const created = await form("/account/agent-keys", token, {
    name,
    ...(canChange ? { changes: "yes" } : {}),
  });
  expect(created.status).toBe(200);
  const key = /dne_agent_[a-f0-9]{64}/.exec(created.text)?.[0];
  if (!key) throw Error("No key on the page");
  const id = (
    await pool.query<{ id: string }>(
      "SELECT k.id FROM agent_keys k JOIN principals p ON p.id=k.principal_id WHERE k.name=$1 AND p.token_hash=$2",
      [name, hash(token)],
    )
  ).rows[0]!.id;
  return { key, id };
}
const mcp = (key: string, method: string, params: Record<string, unknown>) =>
  withLoopback(application, (s) =>
    request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer ${key}`)
      .send({ jsonrpc: "2.0", id: 1, method, params }),
  );
const names = async (key: string) =>
  (
    (await mcp(key, "tools/list", {})).body.result.tools as { name: string }[]
  ).map((t) => t.name);
type Answer = {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
};
const call = (key: string, name: string, args: Record<string, unknown> = {}) =>
  mcp(key, "tools/call", { name, arguments: args });
const tool = async (
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const answered = await call(key, name, args);
  expect(answered.status).toBe(200);
  return answered.body.result as Answer;
};
/** Preview, then go ahead with the code the preview gave. */
async function confirmed(
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const preview = await tool(key, name, args);
  expect(preview.isError, preview.content[0]?.text).toBeUndefined();
  expect(preview.structuredContent).toMatchObject({ changed: false });
  return {
    preview: preview.structuredContent!,
    done: await tool(key, name, {
      ...args,
      confirmationCode: preview.structuredContent!.confirmationCode,
    }),
  };
}
const recorded = async (id: string) =>
  (
    await pool.query<{ tool: string; outcome: string; name: string }>(
      "SELECT tool,outcome,key_name AS name FROM agent_change_events WHERE key_id=$1 ORDER BY occurred_at,id",
      [id],
    )
  ).rows.map((row) => `${row.tool}:${row.outcome}`);
const hours = async (id: string, month: string) =>
  (
    await pool.query<{ minutes: number; state: string; revision: number }>(
      "SELECT minutes,state,revision FROM coaching_months WHERE owner_id=$1 AND month=$2",
      [id, month],
    )
  ).rows[0];
const rate = async (m: { id: string }) =>
  ready(
    await invoices.setCoachingRate(admin, {
      ownerId: m.id,
      effectiveMonth: week.slice(0, 7),
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
const details = {
  name: "Invented Student Sam",
  email: "sam@example.invalid",
  company: "Invented Co",
};

beforeAll(async () => {
  await migrate(pool);
  // The foundation import must start fresh whichever lane file ran before.
  await pool.query("TRUNCATE principals,cohorts,content_versions CASCADE");
  await unopenedTerm();
  await seedDraftPack(pool);
  await openStartedPeriods(pool);
  admin = await staff("platform_admin");
  // A proposal names published courses, and the course opens once they are.
  const editor = await staff("editor"),
    reviewer = await staff("reviewer");
  expect(await foundationImportStore(pool).import(editor)).toBe("imported");
  for (const item of await reviewedFoundation()) {
    expect(await catalog.submit(editor, item.id, item.version)).toBe(true);
    expect(await catalog.approve(reviewer, item.id, item.version, true)).toBe(
      true,
    );
    expect(await catalog.publish(editor, item.id, item.version)).toBe(true);
  }
  ({ week, startsOn } = (
    await pool.query<{ week: string; startsOn: string }>(
      // The previous two-week period, which has ended in Toronto; and today
      // in UTC, until which a proposal can be accepted (#871).
      `SELECT to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14))-14,'YYYY-MM-DD') AS week,
              to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS "startsOn"`,
    )
  ).rows[0]!);
}, 60_000);
/**
 * The term only moves forward, and this file opens it. Another file in the
 * same lane does too, in either order, so put it back before and after.
 */
async function unopenedTerm() {
  await pool.query(
    "ALTER TABLE local_program_terms DISABLE TRIGGER local_program_term_guard",
  );
  await pool.query(
    "UPDATE local_program_terms SET state='not_open',revision=1 WHERE id='local-foundation-1'",
  );
  await pool.query(
    "ALTER TABLE local_program_terms ENABLE TRIGGER local_program_term_guard",
  );
}
afterAll(async () => {
  await unopenedTerm();
  await pool.end();
});

it("MCPWRITE-01 a key made without the box, like every key made before, has no write tool and changes nothing", async () => {
  const m = await member();
  await rate(m);
  const reading = await createKey(m.token, "Laptop", false);
  expect(await names(reading.key)).toEqual(MCP_TOOL_NAMES);
  for (const name of WRITE_TOOL_NAMES) {
    const answered = await call(reading.key, name, {
      period: week,
      hours: 1,
      ...details,
    });
    expect(answered.body.error?.code, name).toBe(-32602);
  }
  expect(await hours(m.id, week)).toBeUndefined();
  expect(ready(await billing.read(m.token))).toBeNull();
  expect(await recorded(reading.id)).toEqual([]);
  // The record itself refuses a key that can't make changes.
  expect(await changes.begin(reading.id, "save_coaching_hours")).toEqual({
    kind: "denied",
  });
  // Only the form's own value makes a key that can: anything else is refused.
  const odd = await form("/account/agent-keys", m.token, {
    name: "Odd",
    changes: "true",
  });
  expect(odd.status).toBe(400);
  expect(
    (
      await pool.query(
        "SELECT 1 FROM agent_keys WHERE principal_id=$1 AND can_change",
        [m.id],
      )
    ).rowCount,
  ).toBe(0);
  const listed = await page("/account/agent-keys", m.token);
  expect(listed.text).toContain("Read only.");
  expect(listed.text).toContain('name="changes" value="yes"');
});

it("MCPWRITE-02 MCPWRITE-03 an agent saves billing details and draft hours, then requests the invoice in two calls, as the pages would", async () => {
  const m = await member(),
    other = await member("Invented Student Ola");
  const { rateId } = await rate(m);
  const { key, id } = await createKey(m.token, "Desk", true);
  expect(await names(key)).toEqual([...MCP_TOOL_NAMES, ...WRITE_TOOL_NAMES]);

  // As on the page, a draft saves before there are billing details, but an
  // invoice can't be requested until there are.
  const early = await tool(key, "save_coaching_hours", {
    period: week,
    hours: 2,
  });
  expect(early.structuredContent).toMatchObject({ changed: true });
  const needs = await tool(key, "request_invoice", { period: week });
  expect(needs.isError).toBe(true);
  expect(needs.content[0]!.text).toContain("company name and invoice email");
  const saved = await tool(key, "save_billing_details", details);
  expect(saved.structuredContent).toEqual({ changed: true, ...details });
  expect(ready(await billing.read(m.token))).toMatchObject(details);
  // The draft was saved before those details: it is saved again first, so
  // the request can't go to an earlier recipient.
  const stale = await tool(key, "request_invoice", { period: week });
  expect(stale.isError).toBe(true);
  expect(stale.content[0]!.text).toContain("Save the hours again");

  const draft = await tool(key, "save_coaching_hours", {
    period: week,
    hours: 2,
    minutes: 30,
  });
  expect(draft.structuredContent).toEqual({
    changed: true,
    periodKey: week,
    hours: 2,
    minutes: 30,
    state: "draft",
  });
  expect(await hours(m.id, week)).toMatchObject({
    minutes: 150,
    state: "draft",
  });
  // Saving again replaces the draft, at the revision the tool just read.
  await tool(key, "save_coaching_hours", { period: week, hours: 3 });
  expect(await hours(m.id, week)).toMatchObject({ minutes: 180, revision: 3 });
  // The student's own page shows it.
  const shown = await page(`/account/coaching?month=${week}`, m.token);
  expect(shown.status).toBe(200);
  expect(shown.text).toContain('value="3"');

  // The first call requests nothing.
  const preview = await tool(key, "request_invoice", { period: week });
  expect(preview.structuredContent).toMatchObject({
    changed: false,
    willChange: {
      periodKey: week,
      hours: 3,
      minutes: 0,
      ratePerHourCents: 12000,
      subtotalCents: 36000,
      billTo: details,
      sample: true,
    },
    expiresInSeconds: 300,
  });
  expect(await hours(m.id, week)).toMatchObject({ state: "draft" });
  const code = preview.structuredContent!.confirmationCode as string;
  // Someone else's key can't use the code, and nor can other arguments.
  const theirs = await createKey(other.token, "Phone", true);
  for (const [using, args] of [
    [theirs.key, { period: week, confirmationCode: code }],
    [key, { period: "2026-11-01", confirmationCode: code }],
    [key, { period: week, confirmationCode: "0".repeat(32) }],
  ] as const) {
    const refused = await tool(using, "request_invoice", args);
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain("confirmation code");
  }
  expect(await hours(m.id, week)).toMatchObject({ state: "draft" });
  expect(await hours(other.id, week)).toBeUndefined();

  const done = await tool(key, "request_invoice", {
    period: week,
    confirmationCode: code,
  });
  expect(done.structuredContent).toEqual({
    changed: true,
    periodKey: week,
    state: "awaiting review",
  });
  expect(await hours(m.id, week)).toMatchObject({ state: "submitted" });
  expect(
    (
      await pool.query<{ snapshot: { rate: { id: string } } }>(
        "SELECT snapshot FROM coaching_submissions WHERE owner_id=$1 AND month=$2",
        [m.id, week],
      )
    ).rows[0]!.snapshot,
  ).toMatchObject({ minutes: 180, sample: true });
  expect(rateId).toMatch(/^[0-9a-f-]{36}$/);
  // The code is spent.
  const again = await tool(key, "request_invoice", {
    period: week,
    confirmationCode: code,
  });
  expect(again.isError).toBe(true);

  // Recalling is one call and puts the hours back to a draft.
  const recalled = await tool(key, "recall_invoice_request", { period: week });
  expect(recalled.structuredContent).toMatchObject({
    changed: true,
    state: "draft",
  });
  expect(await hours(m.id, week)).toMatchObject({ state: "draft" });

  // Every change that reached a store is on the record, and on the page.
  expect(await recorded(id)).toEqual([
    "save_coaching_hours:changed",
    "save_billing_details:changed",
    "save_coaching_hours:changed",
    "save_coaching_hours:changed",
    "request_invoice:changed",
    "recall_invoice_request:changed",
  ]);
  expect(await recorded(theirs.id)).toEqual([]);
  const access = await page("/account/agent-keys", m.token);
  expect(access.text).toContain("Changes your agents made");
  expect(access.text).toContain("Request my invoice, with key “Desk”. Done.");
  expect(access.text).toContain("Can make changes.");
  expect((await page("/account/agent-keys", other.token)).text).not.toContain(
    "Changes your agents made",
  );
  // The record keeps no argument: its columns are these and no others.
  expect(
    (
      await pool.query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_name='agent_change_events' ORDER BY 1",
      )
    ).rows.map((row) => row.column_name),
  ).toEqual([
    "id",
    "key_id",
    "key_name",
    "occurred_at",
    "outcome",
    "principal_id",
    "tool",
  ]);
});

it("MCPWRITE-04 when the hours change after the preview, the confirmed request is refused by the store and nothing is requested", async () => {
  const m = await member();
  await rate(m);
  const { key, id } = await createKey(m.token, "Desk", true);
  await tool(key, "save_billing_details", details);
  await tool(key, "save_coaching_hours", { period: week, hours: 1 });
  const preview = await tool(key, "request_invoice", { period: week });
  // The student changes the draft in the browser meanwhile.
  ready(
    await invoices.saveCoaching(m.token, {
      month: week,
      minutes: 600,
      expectedRevision: 1,
      operationId: randomUUID(),
      ...details,
    }),
  );
  const done = await tool(key, "request_invoice", {
    period: week,
    confirmationCode: preview.structuredContent!.confirmationCode,
  });
  expect(done.isError).toBe(true);
  expect(done.content[0]!.text).toContain("changed since it was read");
  expect(await hours(m.id, week)).toMatchObject({
    minutes: 600,
    state: "draft",
  });
  expect((await recorded(id)).at(-1)).toBe("request_invoice:refused");
  // A request needs a company name and an invoice email on My account.
  const bare = await member("Invented Student Bo");
  await rate(bare);
  ready(
    await invoices.saveCoaching(bare.token, {
      month: week,
      minutes: 60,
      expectedRevision: 0,
      operationId: randomUUID(),
      name: "Invented Student Bo",
      email: "bo@example.invalid",
    }),
  );
  const theirs = await createKey(bare.token, "Desk", true);
  const needs = await tool(theirs.key, "request_invoice", { period: week });
  expect(needs.isError).toBe(true);
  expect(needs.content[0]!.text).toContain("company name and invoice email");
  expect(await recorded(theirs.id)).toEqual([]);
});

it("MCPWRITE-05 a revoked, expired or signed-out key changes nothing, and a row takes only its outcome, once", async () => {
  const m = await member();
  await rate(m);
  const { key, id } = await createKey(m.token, "Desk", true);
  await tool(key, "save_billing_details", details);
  const begun = await changes.begin(id, "save_coaching_hours");
  if (begun.kind !== "ready") throw Error("Not recorded");
  await changes.finish(begun.id, "changed");
  // The outcome is written once; nothing else about a row can change.
  await changes.finish(begun.id, "refused");
  expect((await recorded(id)).at(-1)).toBe("save_coaching_hours:changed");
  for (const sql of [
    "UPDATE agent_change_events SET outcome='refused' WHERE id=$1",
    "UPDATE agent_change_events SET tool='other' WHERE id=$1",
  ])
    await expect(pool.query(sql, [begun.id])).rejects.toThrow(
      /only take their outcome, once/,
    );
  const open = await changes.begin(id, "save_coaching_hours");
  if (open.kind !== "ready") throw Error("Not recorded");
  await expect(
    pool.query(
      "UPDATE agent_change_events SET outcome='changed',key_name='x' WHERE id=$1",
      [open.id],
    ),
  ).rejects.toThrow(/only take their outcome, once/);

  // Old rows are removed as a new one is written.
  await pool.query(
    "INSERT INTO agent_change_events(id,principal_id,key_id,key_name,tool,outcome,occurred_at) VALUES($1,$2,$3,'Desk','save_coaching_hours','changed',clock_timestamp()-INTERVAL '91 days')",
    [randomUUID(), m.id, id],
  );
  const rows = (await recorded(id)).length;
  expect((await changes.begin(id, "save_coaching_hours")).kind).toBe("ready");
  expect(await recorded(id)).toHaveLength(rows);
  // Expired: the key check and the record both refuse.
  await pool.query(
    "UPDATE agent_keys SET created_at=clock_timestamp()-INTERVAL '2 days',expires_at=clock_timestamp()-INTERVAL '1 day' WHERE id=$1",
    [id],
  );
  expect(await changes.begin(id, "save_coaching_hours")).toEqual({
    kind: "denied",
  });
  expect((await call(key, "save_coaching_hours", { hours: 1 })).status).toBe(
    401,
  );
  await pool.query(
    "UPDATE agent_keys SET expires_at=clock_timestamp()+INTERVAL '1 day' WHERE id=$1",
    [id],
  );
  expect((await changes.begin(id, "save_coaching_hours")).kind).toBe("ready");
  // Revoked from the page: a call already past the key check is still stopped.
  const before = (await recorded(id)).length;
  expect(
    (await form(`/account/agent-keys/${id}/revoke`, m.token, {})).status,
  ).toBe(303);
  expect(await changes.begin(id, "save_coaching_hours")).toEqual({
    kind: "denied",
  });
  expect((await call(key, "save_coaching_hours", { hours: 1 })).status).toBe(
    401,
  );
  expect(await recorded(id)).toHaveLength(before);
  expect(await hours(m.id, week)).toBeUndefined();
  // The record goes with the account, finished rows and unfinished alike.
  const mine = () =>
    pool.query("SELECT 1 FROM agent_change_events WHERE principal_id=$1", [
      m.id,
    ]);
  expect((await mine()).rowCount).toBeGreaterThan(2);
  await members.remove(m.id);
  expect((await mine()).rowCount).toBe(0);
});

it("MCPWRITE-06 an agent accepts a proposal and cancels future billing in two calls each, and courses answer as their pages do", async () => {
  const m = await member();
  const { key, id } = await createKey(m.token, "Desk", true);
  const { planId } = ready(
    await invoices.propose(admin, {
      ownerId: m.id,
      operationId: randomUUID(),
      courses: [{ id: "FND-001", version: 2, amountCents: 3000 }],
      cadence: "monthly",
      startsOn,
      taxCents: 0,
    }),
  );
  const state = async () =>
    (
      await pool.query<{ state: string }>(
        "SELECT state FROM simple_invoice_plans WHERE id=$1",
        [planId],
      )
    ).rows[0]!.state;
  // Not active yet, so there is nothing to cancel; and it needs a recipient.
  expect(
    (await tool(key, "cancel_future_billing", { proposalId: planId })).isError,
  ).toBe(true);
  await tool(key, "save_billing_details", details);
  // Without a code nothing is accepted, however often it is asked.
  await tool(key, "accept_course_proposal", { proposalId: planId });
  expect(await state()).toBe("offered");
  const accepted = await confirmed(key, "accept_course_proposal", {
    proposalId: planId,
  });
  expect(accepted.preview.willChange).toMatchObject({
    proposalId: planId,
    billTo: details,
    terms: { cadence: "monthly" },
  });
  expect(accepted.done.structuredContent).toMatchObject({
    changed: true,
    proposalId: planId,
    invoiceId: expect.stringMatching(/^[0-9a-f-]{36}$/),
  });
  expect(await state()).toBe("active");
  const invoice = ready(
    await invoices.invoice(
      m.token,
      accepted.done.structuredContent!.invoiceId as string,
    ),
  );
  expect(invoice.document.billedTo).toBe(details.name);

  await tool(key, "cancel_future_billing", { proposalId: planId });
  expect(await state()).toBe("active");
  const cancelled = await confirmed(key, "cancel_future_billing", {
    proposalId: planId,
  });
  expect(cancelled.done.structuredContent).toEqual({
    changed: true,
    proposalId: planId,
    cancelled: true,
  });
  expect(await state()).toBe("cancelled");
  // Someone else's proposal is not found.
  const other = await member("Invented Student Ola"),
    theirs = await createKey(other.token, "Phone", true);
  const foreign = await tool(theirs.key, "accept_course_proposal", {
    proposalId: planId,
  });
  expect(foreign.isError).toBe(true);
  expect(foreign.content[0]!.text).toContain("Nothing was found");

  // The course isn't open yet, and the student isn't enrolled: both tools
  // say so and change nothing.
  const closed = await tool(key, "enrol_in_course");
  expect(closed.isError).toBe(true);
  expect(closed.content[0]!.text).toContain("isn't open for enrolment");
  const none = await tool(key, "withdraw_from_course");
  expect(none.isError).toBe(true);
  expect(none.content[0]!.text).toContain("not enrolled");
  expect((await programs.change(admin, "open", 1, PROGRAM_DIGEST)).kind).toBe(
    "ready",
  );
  await tool(key, "enrol_in_course");
  expect(await programs.mine(m.token)).toEqual({ kind: "ready", value: null });
  const enrolled = await confirmed(key, "enrol_in_course");
  expect(enrolled.preview.willChange).toMatchObject({
    course: "Applied AI foundations",
    placesLeft: 20,
  });
  expect(enrolled.done.structuredContent).toMatchObject({
    changed: true,
    enrolment: { withdrawnAt: null },
  });
  expect(await programs.mine(m.token)).toMatchObject({
    kind: "ready",
    value: { withdrawnAt: null },
  });
  expect((await tool(key, "enrol_in_course")).content[0]!.text).toContain(
    "already enrolled",
  );
  const withdrawn = await confirmed(key, "withdraw_from_course");
  expect(withdrawn.done.structuredContent).toMatchObject({
    changed: true,
    enrolment: { withdrawnAt: expect.any(String) },
  });
  expect(await programs.mine(m.token)).toMatchObject({
    kind: "ready",
    value: { withdrawnAt: expect.any(String) },
  });
  // As on the page, a student who withdrew isn't offered enrolment again.
  const again = await tool(key, "enrol_in_course");
  expect(again.isError).toBe(true);
  expect(again.content[0]!.text).toContain("you withdrew from this course");
  expect(again.structuredContent).toBeUndefined();
  expect(await recorded(id)).toEqual([
    "save_billing_details:changed",
    "accept_course_proposal:changed",
    "cancel_future_billing:changed",
    "enrol_in_course:changed",
    "withdraw_from_course:changed",
  ]);
});
