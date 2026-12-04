import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { accountRoleAdmin } from "../../src/account-role-admin.ts";
import { administratorEntry } from "../../src/administrator-entry.ts";
import { agentChangeLog } from "../../src/agent-changes.ts";
import { agentKeyStore } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import { assignmentObjectStorage } from "../../src/assignment-evidence-storage.ts";
import { billingProfileStore } from "../../src/billing-profile.ts";
import { catalogStore, seedDraftPack } from "../../src/catalog.ts";
import { coachingAgreedChangesStore } from "../../src/coaching-agreed-changes.ts";
import { coachingTermsStore } from "../../src/coaching-terms.ts";
import { foundationImportStore } from "../../src/foundation-import.ts";
import { reviewedFoundation } from "../../src/foundation-pack.ts";
import { ADMIN_TOOL_NAMES } from "../../src/mcp-admin-tools.ts";
import {
  ADMIN_CHANGES_ENDED,
  ADMIN_WRITE_TOOL_NAMES,
  holderReference,
} from "../../src/mcp-admin-write-tools.ts";
import { MCP_TOOL_NAMES } from "../../src/mcp-tools.ts";
import { WRITE_TOOL_NAMES } from "../../src/mcp-write-tools.ts";
import {
  memberEmailAccess,
  signOutMember,
} from "../../src/member-email-access.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { programEnrollmentStore } from "../../src/program-enrollments.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import { STAFF_COOKIE } from "../../src/staff-entry-selection.ts";
import { hash, migrate, store } from "../../src/store.ts";
import { studentAccounts } from "../../src/student-accounts.ts";
import { supportAssignmentStore } from "../../src/support-assignment.ts";
import { supportRequestStore } from "../../src/support-requests.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { openStartedPeriods } from "../support/billing-periods.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #932 MCPADMW-01..07 on real PostgreSQL through the real stores: an
// administrator's allowed key that may also make administrator changes, the
// two calls each change takes, and the two records of it. Invented people
// and addresses only; the sender below sends nothing anywhere.
const pool = testPool(),
  members = store(pool),
  invoices = simpleInvoiceStore(pool, {
    sample: true,
    issuer: "Invented coaching issuer",
    instructions: "Sample only; do not pay.",
  }),
  entry = administratorEntry(pool),
  keys = agentKeyStore(pool, Buffer.alloc(32, 8)),
  changes = agentChangeLog(pool),
  catalog = catalogStore(pool),
  support = supportRequestStore(pool),
  secret = "mcp-admin-write-integration-test",
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000",
  sent: { to: string; link: string; pdf: string }[] = [];
// #955: each payment reminder's address, subject and text, in order.
const reminded: { to: string; subject: string; text: string }[] = [];
let sendFails = false;
let sendRefused = false;
const settings: Parameters<typeof app>[1] = {
  origin,
  secret,
  mode: "test" as const,
  simpleInvoices: invoices,
  billingProfiles: billingProfileStore(pool),
  coachingTerms: coachingTermsStore(pool),
  agreedChanges: coachingAgreedChangesStore(pool),
  programs: programEnrollmentStore(pool, "test"),
  memberExport: memberExportStore(pool),
  administratorEntry: entry,
  roleAdmin: accountRoleAdmin(pool),
  studentAccounts: studentAccounts(
    pool,
    // Archiving and renaming store no files.
    assignmentObjectStorage(pool, {
      put: async () => {},
      get: async () => Buffer.from(""),
      remove: async () => {},
    }),
  ),
  invoiceSender: {
    async send(to, _document, link, pdf, reminder) {
      if (sendFails) throw Error("Invented mail failure");
      // As the email service refusing it: known not to have been sent.
      if (sendRefused)
        throw Object.assign(Error("Invented refusal"), { notSent: true });
      sent.push({ to, link, pdf: pdf.name });
      if (reminder) reminded.push({ to, ...reminder });
    },
  },
  localStaffEntry: true,
  // #937: the Support pages and, as in a local preview, the assignment pages.
  supportRequests: support,
  supportAssignment: supportAssignmentStore(pool, "mcp-support-cursor-secret"),
  localSupportAssignment: true,
  privateSupportIntake: true,
  agentKeys: keys,
  agentChanges: changes,
};
const application = app(members, settings);
let week: string, today: string;
const ready = <T>(result: InvoiceResult<T>): T => {
  if (result.kind !== "ready")
    throw Error(`Expected ready, got ${result.kind}`);
  return result.value;
};
async function member(name: string) {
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
/** A member with a verified invented email that holds the Admin role. */
async function administrator(name: string) {
  const m = await member(name),
    address = `owner-${randomBytes(6).toString("hex")}@example.invalid`;
  let link = "";
  const email = memberEmailAccess(
    pool,
    {
      async send(_address, value) {
        link = value;
      },
    },
    origin,
  );
  expect(await email.requestAttach(m.token, address)).toBe("sent");
  const code = new URL(link).searchParams.get("code")!;
  expect((await email.consume(code, m.token)).kind).toBe("attached");
  await pool.query(
    "INSERT INTO account_roles(email_hash,role) VALUES($1,'admin') ON CONFLICT DO NOTHING",
    [hash(address)],
  );
  return { ...m, emailHash: hash(address) };
}
async function enter(token: string) {
  const entered = await entry.enter(token);
  if (entered.kind !== "ready" || !entered.credential)
    throw Error(`Administration not entered: ${entered.kind}`);
  return entered.credential;
}
const cookies = (token: string, credential?: string) =>
  `${COOKIE}=${token}${credential ? `; ${STAFF_COOKIE}=${credential}` : ""}`;
const page = (path: string, token: string, credential?: string) =>
  withLoopback(application, (s) =>
    request(s)
      .get(path)
      .set("Host", host)
      .set("Cookie", cookies(token, credential)),
  );
const form = (
  path: string,
  token: string,
  credential?: string,
  fields: Record<string, string> = {},
) =>
  withLoopback(application, (s) =>
    request(s)
      .post(path)
      .set("Host", host)
      .set("Origin", origin)
      .set("Cookie", cookies(token, credential))
      .type("form")
      .send({ csrf: csrf(token, secret), ...fields }),
  );
async function createKey(token: string, name: string, canChange: boolean) {
  const created = await form("/account/agent-keys", token, undefined, {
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
const allow = (
  owner: { token: string },
  credential: string,
  id: string,
  box?: string,
) =>
  form(
    `/account/agent-keys/${id}/administrator`,
    owner.token,
    credential,
    box === undefined ? {} : { changes: box },
  );
/** An administrator with administration open and a key allowed with changes. */
async function agent(name: string) {
  const owner = await administrator(name),
    credential = await enter(owner.token),
    made = await createKey(owner.token, "Laptop", true);
  expect((await allow(owner, credential, made.id, "yes")).status).toBe(303);
  return { owner, credential, ...made };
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
  if (!answered.body.result) throw Error(JSON.stringify(answered.body.error));
  return answered.body.result as Answer;
};
/** The preview, then the same call with its code. */
async function twice(
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const preview = await tool(key, name, args);
  expect(preview.isError, preview.content[0]?.text).toBeUndefined();
  expect(preview.structuredContent).toMatchObject({ changed: false });
  const done = await tool(key, name, {
    ...args,
    confirmationCode: preview.structuredContent!.confirmationCode,
  });
  expect(done.isError, done.content[0]?.text).toBeUndefined();
  return {
    preview: preview.structuredContent!.willChange as Record<string, unknown>,
    done: done.structuredContent!,
  };
}
const own = async (keyId: string) =>
  (
    await pool.query<{ tool: string; outcome: string }>(
      "SELECT tool,outcome FROM agent_change_events WHERE key_id=$1 ORDER BY occurred_at,id",
      [keyId],
    )
  ).rows.map((row) => `${row.tool}:${row.outcome}`);
/** Change history's rows for the administrator session `credential` opened. */
const listed = async (credential: string) =>
  (
    await pool.query<{ tool: string; outcome: string }>(
      `SELECT e.tool,e.outcome FROM agent_administrator_change_events e
        JOIN principals s ON s.id=e.actor_id WHERE s.token_hash=$1 ORDER BY e.id`,
      [hash(credential)],
    )
  ).rows.map((row) => `${row.tool}:${row.outcome}`);
const invoiceRow = async (id: string) =>
  (
    await pool.query<{
      paid: number;
      refunded: number;
      voided: boolean;
      delivery: string;
    }>(
      "SELECT paid_cents::integer AS paid,refunded_cents::integer AS refunded,voided_at IS NOT NULL AS voided,delivery FROM simple_invoices WHERE id=$1",
      [id],
    )
  ).rows[0]!;

/** A student with one issued sample coaching invoice for the last period. */
async function invoicedStudent(credential: string, name: string) {
  const m = await member(name);
  const rate = ready(
    await invoices.setCoachingRate(credential, {
      ownerId: m.id,
      effectiveMonth: week.slice(0, 7),
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  const saved = ready(
    await invoices.saveCoaching(m.token, {
      month: week,
      minutes: 210,
      expectedRevision: 0,
      operationId: randomUUID(),
      name: "Invented student",
      email: "student@example.invalid",
      company: "Invented Co",
    }),
  );
  const submitted = ready(
    await invoices.submitCoaching(m.token, {
      month: week,
      rateId: rate.rateId,
      sample: true,
      expectedRevision: saved.revision,
      operationId: randomUUID(),
    }),
  );
  const invoiceId = ready(
    await invoices.issueCoaching(credential, {
      ownerId: m.id,
      month: week,
      expectedRevision: submitted.revision,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  ).invoiceId;
  return { ...m, invoiceId };
}

beforeAll(async () => {
  await migrate(pool);
  // The foundation import must start fresh whichever lane file ran before.
  await pool.query("TRUNCATE principals,cohorts,content_versions CASCADE");
  await seedDraftPack(pool);
  await openStartedPeriods(pool);
  // A proposal names published courses.
  const auth = authorizationStore(pool),
    staff = async (role: "reviewer" | "editor") => {
      const token = randomBytes(32).toString("hex");
      await auth.provisionStaff(token, role, new Date(Date.now() + 3_600_000));
      return token;
    },
    editor = await staff("editor"),
    reviewer = await staff("reviewer");
  expect(await foundationImportStore(pool).import(editor)).toBe("imported");
  for (const item of await reviewedFoundation()) {
    expect(await catalog.submit(editor, item.id, item.version)).toBe(true);
    expect(await catalog.approve(reviewer, item.id, item.version, true)).toBe(
      true,
    );
    expect(await catalog.publish(editor, item.id, item.version)).toBe(true);
  }
  ({ week, today } = (
    await pool.query<{ week: string; today: string }>(
      `SELECT to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14))-14,'YYYY-MM-DD') AS week,
              to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS today`,
    )
  ).rows[0]!);
}, 60_000);
afterAll(async () => {
  // Other files compare the whole Change history, so leave none of ours.
  await pool.query(
    "TRUNCATE agent_key_administration_events,agent_administrator_change_events",
  );
  await pool.end();
});

it("MCPADMW-01 MCPADMW-02 an allowed key makes administrator changes only when its owner ticked the box for a key that can make changes", async () => {
  const owner = await administrator("Invented Owner Ola"),
    credential = await enter(owner.token),
    reader = await createKey(owner.token, "Reader", false),
    laptop = await createKey(owner.token, "Laptop", true),
    reading = [...MCP_TOOL_NAMES, ...WRITE_TOOL_NAMES, ...ADMIN_TOOL_NAMES];
  const setting = async (id: string) =>
    (
      await pool.query<{ changes: boolean }>(
        "SELECT can_change AS changes FROM agent_key_administration WHERE key_id=$1 AND ended_at IS NULL",
        [id],
      )
    ).rows;

  // The page offers the box only on the key that can make changes.
  const offered = (await page("/account/agent-keys", owner.token, credential))
    .text;
  expect(offered.split('name="changes" value="yes"')).toHaveLength(3);
  expect(offered).toContain("Also let this key make administrator changes");

  // A read-only key is never allowed changes, and nothing is stored for it.
  expect((await allow(owner, credential, reader.id, "yes")).status).toBe(400);
  expect(await setting(reader.id)).toEqual([]);
  // Any value but the box's own is refused.
  expect((await allow(owner, credential, laptop.id, "true")).status).toBe(400);
  expect(await setting(laptop.id)).toEqual([]);

  // Allowed without the box: reads only, as before this existed.
  expect((await allow(owner, credential, laptop.id)).status).toBe(303);
  expect(await setting(laptop.id)).toEqual([{ changes: false }]);
  expect(await names(laptop.key)).toEqual(reading);
  for (const name of ADMIN_WRITE_TOOL_NAMES)
    expect((await call(laptop.key, name)).body.error.code).toBe(-32602);
  expect(
    await changes.beginAdministrator(laptop.id, "admin_void_invoice"),
  ).toEqual({ kind: "denied" });

  // Allowed again with the box ticked.
  expect((await allow(owner, credential, laptop.id, "yes")).status).toBe(303);
  expect(await setting(laptop.id)).toEqual([{ changes: true }]);
  expect(await names(laptop.key)).toEqual([
    ...reading,
    ...ADMIN_WRITE_TOOL_NAMES,
  ]);
  expect(
    (await page("/account/agent-keys", owner.token, credential)).text,
  ).toContain("This key can also make administrator changes.");
  const history = (await page("/operator/changes", owner.token, credential))
    .text;
  expect(history).toContain(
    "allowed one of their agent keys to use administrator tools and make administrator changes, until",
  );
  // The key's own student tools still record as the student's own changes.
  expect(await own(laptop.id)).toEqual([]);

  // Allowing once more without the box takes the ability away again.
  expect((await allow(owner, credential, laptop.id)).status).toBe(303);
  expect(await names(laptop.key)).toEqual(reading);

  // Someone else's administration is no use: a student's key that can make
  // changes, posted with the owner's administrator cookie, is refused.
  const student = await member("Invented Student Sam"),
    theirs = await createKey(student.token, "Phone", true);
  expect((await allow(student, credential, theirs.id, "yes")).status).toBe(403);
  expect(await names(theirs.key)).toEqual([
    ...MCP_TOOL_NAMES,
    ...WRITE_TOOL_NAMES,
  ]);
});

it("MCPADMW-03 MCPADMW-06 payments, a refund, a reversal and a void do what the invoice page does, and both records say an agent key was used", async () => {
  const { owner, credential, key, id } = await agent("Invented Owner Pat"),
    student = await invoicedStudent(credential, "Invented Student Tam"),
    { invoiceId } = student;
  const total = ready(
    await invoices.invoice(credential, invoiceId, true),
  ).totalCents;
  expect(total).toBe(42000);

  // First call: nothing changes and nothing is recorded.
  const preview = await tool(key, "admin_record_payment", {
    invoiceId,
    amountCents: 10000,
    receivedOn: today,
    evidence: "Invented transfer 1",
  });
  expect(preview.structuredContent).toMatchObject({
    changed: false,
    willChange: {
      invoiceId,
      totalCents: 42000,
      balanceDueCents: 42000,
      recordPaymentCents: 10000,
      balanceAfterCents: 32000,
      sample: true,
    },
  });
  expect((await invoiceRow(invoiceId)).paid).toBe(0);
  expect(await listed(credential)).toEqual([]);

  // Second call: the payment is recorded as the page records it.
  const paid = await tool(key, "admin_record_payment", {
    invoiceId,
    amountCents: 10000,
    receivedOn: today,
    evidence: "Invented transfer 1",
    confirmationCode: preview.structuredContent!.confirmationCode,
  });
  expect(paid.structuredContent).toEqual({ changed: true, invoiceId });
  expect((await invoiceRow(invoiceId)).paid).toBe(10000);
  await twice(key, "admin_record_payment", {
    invoiceId,
    amountCents: 5000,
    receivedOn: today,
    evidence: "Invented transfer 2",
  });
  expect((await invoiceRow(invoiceId)).paid).toBe(15000);

  // More than the balance is refused before any code is given.
  const over = await tool(key, "admin_record_payment", {
    invoiceId,
    amountCents: 27001,
    receivedOn: today,
    evidence: "Too much",
  });
  expect(over.isError).toBe(true);
  expect(over.content[0]!.text).toContain("27000 cents");

  await twice(key, "admin_record_refund", {
    invoiceId,
    amountCents: 3000,
    refundedOn: today,
    evidence: "Invented refund",
  });
  expect(await invoiceRow(invoiceId)).toMatchObject({
    paid: 15000,
    refunded: 3000,
  });

  // Reverse the second payment, named by the id the read tool gives.
  const read = await tool(key, "admin_get_invoice", { invoiceId });
  const second = (
    read.structuredContent!.payments as {
      id: string;
      kind: string;
      amountCents: number;
    }[]
  ).find((p) => p.kind === "receipt" && p.amountCents === 5000)!;
  const reversed = await twice(key, "admin_reverse_payment", {
    invoiceId,
    paymentId: second.id,
    reason: "Recorded on the wrong invoice",
  });
  expect(reversed.preview).toMatchObject({ balanceAfterCents: 32000 });
  expect((await invoiceRow(invoiceId)).paid).toBe(10000);

  // A paid invoice can't be voided; an unpaid one can.
  const paidVoid = await tool(key, "admin_void_invoice", {
    invoiceId,
    reason: "Wrong",
  });
  expect(paidVoid.content[0]!.text).toContain("payment recorded");
  const other = await invoicedStudent(credential, "Invented Student Uma");
  await twice(key, "admin_void_invoice", {
    invoiceId: other.invoiceId,
    reason: "Issued for the wrong period",
  });
  expect((await invoiceRow(other.invoiceId)).voided).toBe(true);

  // Both records: the owner's own, and Change history's.
  const made = [
    "admin_record_payment:changed",
    "admin_record_payment:changed",
    "admin_record_refund:changed",
    "admin_reverse_payment:changed",
    "admin_void_invoice:changed",
  ];
  expect(await own(id)).toEqual(made);
  expect(await listed(credential)).toEqual(made);
  const history = (await page("/operator/changes", owner.token, credential))
    .text;
  expect(history).toContain(
    "Invented Owner Pat used one of their agent keys: Record a payment. Done.",
  );
  expect(history).toContain("used one of their agent keys: Void an invoice.");
  // The page's own entries are there as for the browser.
  expect(history).toContain("Issued for the wrong period");
  expect(history).not.toContain("Laptop");
  const access = (await page("/account/agent-keys", owner.token, credential))
    .text;
  expect(access).toContain("Record a payment, with key “Laptop”. Done.");
  // The agent can read the same history.
  const read2 = await tool(key, "admin_list_changes");
  expect(JSON.stringify(read2.structuredContent)).toContain("agentchange");
});

it("MCPADMW-04 MCPADMW-05 a code works once for the same call, and ending the allowance stops a change that was already previewed", async () => {
  const { owner, credential, key, id } = await agent("Invented Owner Quin"),
    { invoiceId } = await invoicedStudent(credential, "Invented Student Vik");
  const args = {
    invoiceId,
    amountCents: 1000,
    receivedOn: today,
    evidence: "Invented transfer",
  };
  const preview = async () =>
    (await tool(key, "admin_record_payment", args)).structuredContent!
      .confirmationCode as string;
  const code = await preview();
  // Other arguments or another tool spend nothing; the code then works once.
  for (const [name, other] of [
    ["admin_record_payment", { ...args, amountCents: 2000 }],
    ["admin_void_invoice", { invoiceId, reason: "No" }],
  ] as const)
    expect(
      (await tool(key, name, { ...other, confirmationCode: code })).isError,
    ).toBe(true);
  expect((await invoiceRow(invoiceId)).paid).toBe(0);
  expect(
    (
      await tool(key, "admin_record_payment", {
        ...args,
        confirmationCode: code,
      })
    ).structuredContent,
  ).toMatchObject({ changed: true });
  expect(
    (
      await tool(key, "admin_record_payment", {
        ...args,
        confirmationCode: code,
      })
    ).isError,
  ).toBe(true);
  expect((await invoiceRow(invoiceId)).paid).toBe(1000);

  // End administrator tools between the two calls: the tool is gone.
  const held = await preview();
  expect(
    (
      await form(
        `/account/agent-keys/${id}/administrator/end`,
        owner.token,
        credential,
      )
    ).status,
  ).toBe(303);
  expect(
    (
      await call(key, "admin_record_payment", {
        ...args,
        confirmationCode: held,
      })
    ).body.error.code,
  ).toBe(-32602);
  // And the record itself refuses, whatever the caller held.
  expect(await changes.beginAdministrator(id, "admin_record_payment")).toEqual({
    kind: "denied",
  });
  expect((await invoiceRow(invoiceId)).paid).toBe(1000);

  // #949 MCPEND-01 (AC3): the agent ends its own administrator tools
  // between the two calls. The tool is gone, and after the key is allowed
  // again the code from before no longer works.
  expect((await allow(owner, credential, id, "yes")).status).toBe(303);
  const before = await preview();
  expect(
    (await tool(key, "admin_end_administrator_tools")).structuredContent,
  ).toEqual({ ended: true });
  expect(
    (
      await call(key, "admin_record_payment", {
        ...args,
        confirmationCode: before,
      })
    ).body.error.code,
  ).toBe(-32602);
  expect((await allow(owner, credential, id, "yes")).status).toBe(303);
  expect(
    (
      await tool(key, "admin_record_payment", {
        ...args,
        confirmationCode: before,
      })
    ).isError,
  ).toBe(true);
  expect((await invoiceRow(invoiceId)).paid).toBe(1000);
  expect(
    (
      await form(
        `/account/agent-keys/${id}/administrator/end`,
        owner.token,
        credential,
      )
    ).status,
  ).toBe(303);

  // Allowed again, then administration ends: the record refuses again, and
  // a store reached with the old value refuses too.
  expect((await allow(owner, credential, id, "yes")).status).toBe(303);
  const begun = await changes.beginAdministrator(id, "admin_record_payment");
  if (begun.kind !== "ready") throw Error("Not recorded");
  const opened = await keys.open(key);
  if (opened.kind !== "ready" || !opened.administratorToken)
    throw Error("Not allowed");
  expect(opened.administratorChanges).toBe(true);
  expect((await entry.end(owner.token)).kind).toBe("ready");
  expect(await changes.beginAdministrator(id, "admin_record_payment")).toEqual({
    kind: "denied",
  });
  expect(
    await invoices.pay(opened.administratorToken, {
      invoiceId,
      expectedRevision: 2,
      operationId: randomUUID(),
      amountCents: 1000,
      receivedOn: today,
      evidence: "After the end",
    }),
  ).toEqual({ kind: "denied" });
  expect((await invoiceRow(invoiceId)).paid).toBe(1000);
  expect((await call(key, "admin_record_payment", args)).body.error.code).toBe(
    -32602,
  );

  // The Change history row takes its outcome once and is never removed.
  await changes.finish(begun.id, "refused");
  const row = "FROM agent_administrator_change_events WHERE change_id=$1";
  expect(
    (await pool.query(`SELECT outcome ${row}`, [begun.id])).rows[0],
  ).toEqual({ outcome: "refused" });
  await changes.finish(begun.id, "changed");
  expect(
    (await pool.query(`SELECT outcome ${row}`, [begun.id])).rows[0],
  ).toEqual({ outcome: "refused" });
  await expect(
    pool.query(
      "UPDATE agent_administrator_change_events SET outcome='changed' WHERE change_id=$1",
      [begun.id],
    ),
  ).rejects.toThrow("only take their outcome, once");
  await expect(pool.query(`DELETE ${row}`, [begun.id])).rejects.toThrow(
    "only take their outcome, once",
  );
});

it("MCPADMW-05 the session running out, losing the Admin role, revoking the key and signing out each stop a change that was already previewed", async () => {
  const endings: [
    string,
    (a: Awaited<ReturnType<typeof agent>>) => Promise<unknown>,
    boolean,
  ][] = [
    [
      "Uma",
      (a) =>
        pool.query(
          "UPDATE administrator_sessions SET created_at=clock_timestamp()-INTERVAL '9 hours',expires_at=clock_timestamp()-INTERVAL '1 minute' WHERE member_id=$1 AND revoked_at IS NULL",
          [a.owner.id],
        ),
      true,
    ],
    [
      // The session rows are still live; the store's own check refuses.
      "Val",
      (a) =>
        pool.query(
          "DELETE FROM account_roles WHERE email_hash=$1 AND role='admin'",
          [a.owner.emailHash],
        ),
      false,
    ],
    [
      "Wim",
      (a) => form(`/account/agent-keys/${a.id}/revoke`, a.owner.token),
      true,
    ],
    ["Xia", (a) => signOutMember(pool, a.owner.token, true), true],
  ];
  for (const [name, end, unrecorded] of endings) {
    const a = await agent(`Invented Owner ${name}`),
      student = await member(`Invented Student ${name}`),
      args = { studentReference: student.id, displayName: "Invented Renamed" };
    const preview = await tool(a.key, "admin_rename_student", args);
    expect(preview.structuredContent).toMatchObject({ changed: false });
    await end(a);
    const answered = await call(a.key, "admin_rename_student", {
      ...args,
      confirmationCode: preview.structuredContent!.confirmationCode,
    });
    // Unauthorized, an unknown tool, or a refusal: never a change.
    expect(
      answered.status === 401 ||
        answered.body.error?.code === -32602 ||
        answered.body.result?.isError === true,
      name,
    ).toBe(true);
    expect(
      (
        await pool.query("SELECT display_name FROM learners WHERE id=$1", [
          student.id,
        ])
      ).rows[0].display_name,
    ).toBe(`Invented Student ${name}`);
    if (unrecorded)
      expect(
        await changes.beginAdministrator(a.id, "admin_rename_student"),
      ).toEqual({ kind: "denied" });
  }
});

it("MCPADMW-03 an invoice email is sent once to the billing recipient, sent again only to a named address, and marked as sent when unconfirmed", async () => {
  const { credential, key } = await agent("Invented Owner Rae"),
    first = await invoicedStudent(credential, "Invented Student Wren"),
    again = await invoicedStudent(credential, "Invented Student Xan"),
    marked = await invoicedStudent(credential, "Invented Student Yul");
  sent.length = 0;
  const done = await twice(key, "admin_send_invoice_email", {
    invoiceId: first.invoiceId,
  });
  expect(done.preview).toMatchObject({
    sendTo: "student@example.invalid",
    sendingAgain: false,
    simulatedOnly: true,
  });
  expect(done.done).toMatchObject({ changed: true, delivery: "sent" });
  expect(sent).toEqual([
    {
      to: "student@example.invalid",
      link: `${origin}/account/purchases/invoices/${first.invoiceId}`,
      pdf: expect.stringMatching(/\.pdf$/),
    },
  ]);
  expect((await invoiceRow(first.invoiceId)).delivery).toBe("sent");
  // Already sent: the page offers nothing more, and the tool sends nothing.
  const repeat = await tool(key, "admin_send_invoice_email", {
    invoiceId: first.invoiceId,
  });
  const repeated = await tool(key, "admin_send_invoice_email", {
    invoiceId: first.invoiceId,
    confirmationCode: repeat.structuredContent?.confirmationCode,
  });
  expect(repeated.isError).toBe(true);
  expect(sent).toHaveLength(1);

  // A send that failed is left unconfirmed, never sent again by itself.
  sendFails = true;
  for (const invoice of [again, marked])
    expect(
      (
        await twice(key, "admin_send_invoice_email", {
          invoiceId: invoice.invoiceId,
        })
      ).done,
    ).toMatchObject({ delivery: "unconfirmed" });
  sendFails = false;
  expect((await invoiceRow(again.invoiceId)).delivery).toBe("unconfirmed");
  // Unconfirmed: sending again needs the address, and goes only there.
  const bare = await tool(key, "admin_send_invoice_email", {
    invoiceId: again.invoiceId,
  });
  expect(bare.content[0]!.text).toContain("give `to`");
  const resent = await twice(key, "admin_send_invoice_email", {
    invoiceId: again.invoiceId,
    to: "corrected@example.invalid",
  });
  expect(resent.preview).toMatchObject({
    sendTo: "corrected@example.invalid",
    sendingAgain: true,
  });
  expect(sent.at(-1)!.to).toBe("corrected@example.invalid");
  expect((await invoiceRow(again.invoiceId)).delivery).toBe("sent");

  // Or the administrator records that the student has it.
  await twice(key, "admin_mark_invoice_sent", { invoiceId: marked.invoiceId });
  expect((await invoiceRow(marked.invoiceId)).delivery).toBe("sent");
  expect(sent).toHaveLength(2);
  expect(
    (
      await tool(key, "admin_mark_invoice_sent", {
        invoiceId: marked.invoiceId,
      })
    ).isError,
  ).toBe(true);
});

it("MCPREM-01..04 a payment reminder is refused before the invoice is emailed, sent in two calls, held back 7 days, and an uncertain one is recorded as it is", async () => {
  const { credential, key, id } = await agent("Invented Owner Rem"),
    first = await invoicedStudent(credential, "Invented Student Remi"),
    other = await invoicedStudent(credential, "Invented Student Remo"),
    reminders = async (invoiceId: string) =>
      (
        await pool.query<{ outcome: string | null; email: string }>(
          "SELECT outcome,email FROM simple_invoice_reminders WHERE invoice_id=$1 ORDER BY started_at,id",
          [invoiceId],
        )
      ).rows,
    args = { invoiceId: first.invoiceId };
  sent.length = 0;
  reminded.length = 0;
  // MCPREM-03: not before the invoice was emailed.
  const early = await tool(key, "admin_send_invoice_reminder", args);
  expect(early.isError).toBe(true);
  expect(early.content[0]!.text).toContain("has been emailed");
  await twice(key, "admin_send_invoice_email", args);
  const before = (
    await pool.query<{ revision: number }>(
      "SELECT revision FROM simple_invoices WHERE id=$1",
      [first.invoiceId],
    )
  ).rows[0]!.revision;

  // MCPREM-01: the first call sends nothing and shows what would be sent.
  const preview = await tool(key, "admin_send_invoice_reminder", args);
  expect(preview.structuredContent).toMatchObject({
    changed: false,
    willChange: {
      invoiceId: first.invoiceId,
      sendTo: "student@example.invalid",
      subject: expect.stringMatching(/^Reminder: invoice SAMPLE-/),
      text: expect.stringContaining("has a balance of CAD 420.00."),
      simulatedOnly: true,
    },
  });
  expect(reminded).toEqual([]);
  expect(await reminders(first.invoiceId)).toEqual([]);
  const done = await tool(key, "admin_send_invoice_reminder", {
    ...args,
    confirmationCode: preview.structuredContent!.confirmationCode,
  });
  expect(done.structuredContent).toMatchObject({
    changed: true,
    reminder: "simulated",
    address: "student@example.invalid",
  });
  const willChange = preview.structuredContent!.willChange as {
    subject: string;
    text: string;
  };
  expect(reminded).toEqual([
    {
      to: "student@example.invalid",
      subject: willChange.subject,
      text: willChange.text,
    },
  ]);
  expect(sent.at(-1)).toEqual({
    to: "student@example.invalid",
    link: `${origin}/account/purchases/invoices/${first.invoiceId}`,
    pdf: expect.stringMatching(/\.pdf$/),
  });
  expect(await reminders(first.invoiceId)).toEqual([
    { outcome: "sent", email: "student@example.invalid" },
  ]);
  // The invoice's own delivery and revision are as they were.
  expect((await invoiceRow(first.invoiceId)).delivery).toBe("sent");
  expect(
    (
      await pool.query("SELECT revision FROM simple_invoices WHERE id=$1", [
        first.invoiceId,
      ])
    ).rows[0].revision,
  ).toBe(before);
  // The page's own record of it, and both records of the agent's change.
  expect(
    (
      await pool.query(
        "SELECT action FROM billing_change_events WHERE action LIKE 'invoice_reminder%' ORDER BY id",
      )
    ).rows,
  ).toEqual([{ action: "invoice_reminder_simulated" }]);
  expect((await own(id)).at(-1)).toBe("admin_send_invoice_reminder:changed");
  expect((await listed(credential)).at(-1)).toBe(
    "admin_send_invoice_reminder:changed",
  );
  // The agent reads the reminder and the day the next can be sent.
  const read = (await tool(key, "admin_get_invoice", args))
    .structuredContent as {
    reminders: { outcome: string }[];
    nextReminderOn: string | null;
  };
  expect(read.reminders).toMatchObject([
    { outcome: "sent", email: "student@example.invalid" },
  ]);
  // Seven days after the day it was sent, by the database's Toronto day.
  expect(read.nextReminderOn).toBe(
    (
      await pool.query<{ next: string }>(
        "SELECT to_char(toronto_today()+7,'YYYY-MM-DD') AS next",
      )
    ).rows[0]!.next,
  );

  // MCPREM-02: not again within 7 days; the used code does nothing either.
  const held = await tool(key, "admin_send_invoice_reminder", args);
  expect(held.isError).toBe(true);
  expect(held.content[0]!.text).toContain(
    `The next can be sent from ${read.nextReminderOn}.`,
  );
  expect(
    (
      await tool(key, "admin_send_invoice_reminder", {
        ...args,
        confirmationCode: preview.structuredContent!.confirmationCode,
      })
    ).isError,
  ).toBe(true);
  expect(reminded).toHaveLength(1);

  // MCPREM-04: a send the email service refused is recorded as failed and
  // answered as nothing sent; one that failed otherwise is unconfirmed.
  // Neither holds the next back.
  await twice(key, "admin_send_invoice_email", { invoiceId: other.invoiceId });
  sendRefused = true;
  const asked = await tool(key, "admin_send_invoice_reminder", {
    invoiceId: other.invoiceId,
  });
  const refusedSend = await tool(key, "admin_send_invoice_reminder", {
    invoiceId: other.invoiceId,
    confirmationCode: asked.structuredContent!.confirmationCode,
  });
  sendRefused = false;
  expect(refusedSend.isError).toBe(true);
  expect(refusedSend.content[0]!.text).toContain("refused this reminder");
  expect((await own(id)).at(-1)).toBe("admin_send_invoice_reminder:refused");
  expect(await reminders(other.invoiceId)).toEqual([
    { outcome: "failed", email: "student@example.invalid" },
  ]);
  sendFails = true;
  const failed = await twice(key, "admin_send_invoice_reminder", {
    invoiceId: other.invoiceId,
  });
  sendFails = false;
  expect(failed.done).toMatchObject({ changed: true, reminder: "unconfirmed" });
  const retried = await twice(key, "admin_send_invoice_reminder", {
    invoiceId: other.invoiceId,
  });
  expect(retried.done).toMatchObject({ reminder: "simulated" });
  expect(await reminders(other.invoiceId)).toEqual([
    { outcome: "failed", email: "student@example.invalid" },
    { outcome: "unconfirmed", email: "student@example.invalid" },
    { outcome: "sent", email: "student@example.invalid" },
  ]);
  expect(reminded).toHaveLength(2);
  expect(
    (
      await pool.query(
        "SELECT action FROM billing_change_events WHERE action LIKE 'invoice_reminder%' ORDER BY id",
      )
    ).rows.map((row) => row.action),
  ).toEqual([
    "invoice_reminder_simulated",
    "invoice_reminder_failed",
    "invoice_reminder_unconfirmed",
    "invoice_reminder_simulated",
  ]);
});

it("MCPADMW-03 a course proposal is offered and withdrawn, and due invoices are generated, as the Invoices page does", async () => {
  const { credential, key } = await agent("Invented Owner Sol"),
    student = await member("Invented Student Zed");
  const offered = (
    await tool(key, "admin_list_invoices", { studentReference: student.id })
  ).structuredContent!.proposableCourses as {
    id: string;
    version: number;
    title: string;
  }[];
  expect(offered.length).toBeGreaterThan(0);
  const course = offered[0]!,
    proposal = {
      studentReference: student.id,
      courses: [{ id: course.id, version: course.version, amountCents: 25000 }],
      cadence: "monthly",
      startsOn: today,
      taxCents: 3250,
    };
  // This site takes a typed tax, so leaving it out is refused.
  const untaxed: Record<string, unknown> = { ...proposal };
  delete untaxed.taxCents;
  expect(
    (await tool(key, "admin_propose_course_billing", untaxed)).content[0]!.text,
  ).toContain("give `taxCents`");
  const proposed = await twice(key, "admin_propose_course_billing", proposal);
  expect(proposed.preview).toMatchObject({
    displayName: "Invented Student Zed",
    courses: [{ title: course.title, amountCents: 25000 }],
    subtotalCents: 25000,
    tax: { taxCents: 3250 },
  });
  const proposalId = proposed.done.proposalId as string;
  const plan = async () =>
    (
      await pool.query<{ state: string; owner: string }>(
        "SELECT state,owner_id AS owner FROM simple_invoice_plans WHERE id=$1",
        [proposalId],
      )
    ).rows[0];
  expect(await plan()).toEqual({ state: "offered", owner: student.id });
  // The student sees it on their own page, as if the page had offered it.
  expect(
    ready(await invoices.overview(student.token)).plans.map((p) => p.id),
  ).toEqual([proposalId]);

  const due = await twice(key, "admin_generate_due_invoices");
  expect(due.done).toEqual({ changed: true, invoicesIssued: 0 });

  const ended = await twice(key, "admin_end_course_plan", {
    proposalId,
    reason: "Offered by mistake",
  });
  expect(ended.preview).toMatchObject({
    student: "Invented Student Zed",
    willBe: "withdrawn",
    totalCents: 28250,
  });
  expect(ended.done).toMatchObject({ state: "withdrawn" });
  expect((await plan())!.state).toBe("withdrawn");
  expect(
    (
      await tool(key, "admin_end_course_plan", {
        proposalId,
        reason: "Again",
      })
    ).isError,
  ).toBe(true);
  expect(await listed(credential)).toEqual([
    "admin_propose_course_billing:changed",
    "admin_generate_due_invoices:changed",
    "admin_end_course_plan:changed",
  ]);
});

it("MCPADMW-03 MCPADMW-06 a student is archived, unarchived and renamed, and the Coach role and coaches are set, as their pages do; Admin is out of reach", async () => {
  const { owner, credential, key } = await agent("Invented Owner Tay"),
    student = await member("Invented Student Abe");
  const archived = async () =>
    (
      await pool.query("SELECT 1 FROM student_archives WHERE owner_id=$1", [
        student.id,
      ])
    ).rowCount;
  const reference = { studentReference: student.id };
  const archive = await twice(key, "admin_archive_student", {
    ...reference,
    reason: "Left the course",
  });
  expect(archive.preview).toMatchObject({
    displayName: "Invented Student Abe",
    invoices: 0,
  });
  expect(await archived()).toBe(1);
  expect(
    (await tool(key, "admin_archive_student", { ...reference, reason: "x" }))
      .content[0]!.text,
  ).toContain("already archived");
  await twice(key, "admin_unarchive_student", reference);
  expect(await archived()).toBe(0);
  // The store's own guard: an administrator can't archive themselves.
  const self = await tool(key, "admin_archive_student", {
    studentReference: owner.id,
    reason: "Me",
  });
  const refusedSelf = await tool(key, "admin_archive_student", {
    studentReference: owner.id,
    reason: "Me",
    confirmationCode: self.structuredContent?.confirmationCode,
  });
  expect(refusedSelf.isError).toBe(true);

  const renamed = await twice(key, "admin_rename_student", {
    ...reference,
    displayName: "Invented Student Abel",
  });
  expect(renamed.preview).toMatchObject({
    currentName: "Invented Student Abe",
    newName: "Invented Student Abel",
  });
  expect(
    (
      await pool.query("SELECT display_name FROM learners WHERE id=$1", [
        student.id,
      ])
    ).rows[0].display_name,
  ).toBe("Invented Student Abel");

  // The Coach role, by email, as Give a role does.
  const address = `coach-${randomBytes(6).toString("hex")}@example.invalid`;
  const given = await twice(key, "admin_give_coach_role", { email: address });
  expect(given.preview).toMatchObject({
    giveRole: "Coach",
    email: address,
  });
  const roles = async () =>
    (
      await pool.query<{ role: string }>(
        "SELECT role FROM account_roles WHERE email_hash=$1",
        [hash(address)],
      )
    ).rows.map((row) => row.role);
  expect(await roles()).toEqual(["coach"]);
  const holders = (await tool(key, "admin_list_roles")).structuredContent!
    .holders as {
    holderReference: string;
    roles: string[];
    you: boolean;
  }[];
  // Other coaches may be seeded; ours has the reference made from the
  // fingerprint of the invented address.
  const coach = holders.find(
      (holder) => holder.holderReference === holderReference(hash(address)),
    )!,
    me = holders.find((holder) => holder.you)!;
  expect(coach.roles).toEqual(["coach"]);
  expect(JSON.stringify(holders)).not.toContain(hash(address));

  const coaches = async () =>
    (
      await pool.query<{ coach: string }>(
        "SELECT coach_email_hash AS coach FROM coach_assignments WHERE learner_id=$1",
        [student.id],
      )
    ).rows.map((row) => row.coach);
  const set = await twice(key, "admin_set_student_coaches", {
    ...reference,
    coaches: [coach.holderReference],
  });
  // Replaced with exactly the one named, whoever coached them before.
  expect(set.preview.coachesAfter).toHaveLength(1);
  expect(set.preview.coachesNow).not.toContain(
    (set.preview.coachesAfter as string[])[0],
  );
  expect(await coaches()).toEqual([hash(address)]);
  // An administrator who is not a coach can't be made one this way.
  expect(
    (
      await tool(key, "admin_set_student_coaches", {
        ...reference,
        coaches: [me.holderReference],
      })
    ).content[0]!.text,
  ).toContain("not a holder of the Coach role");

  // Admin stays in the browser: no tool gives it, and the removal tool
  // finds no Coach role on the administrator's own reference.
  expect(
    (await call(key, "admin_give_coach_role", { email: address, admin: "yes" }))
      .body.result.isError,
  ).toBe(true);
  expect(
    (
      await tool(key, "admin_remove_coach_role", {
        holderReference: me.holderReference,
      })
    ).isError,
  ).toBe(true);
  await twice(key, "admin_remove_coach_role", {
    holderReference: coach.holderReference,
  });
  expect(await roles()).toEqual([]);
  expect(await coaches()).toEqual([]);
  expect(
    (
      await pool.query(
        "SELECT role FROM account_roles WHERE email_hash=$1 AND role='admin'",
        [owner.emailHash],
      )
    ).rowCount,
  ).toBe(1);
  // Every one of them is in Change history as made with an agent key.
  expect(await listed(credential)).toEqual([
    "admin_archive_student:changed",
    "admin_unarchive_student:changed",
    "admin_archive_student:refused",
    "admin_rename_student:changed",
    "admin_give_coach_role:changed",
    "admin_set_student_coaches:changed",
    "admin_remove_coach_role:changed",
  ]);
  expect(ADMIN_CHANGES_ENDED).toContain("Agent access");
});

// #935 MCPCOACH-01..06: coaching administration through the same key, on
// the real stores.
const coachingPage = async (credential: string, id: string, period?: string) =>
  ready(await invoices.coachingOverview(credential, period, id));
/** A student with a rate who saved 210 minutes for the last period. */
async function studentWithHours(credential: string, name: string) {
  const m = await member(name);
  const rate = ready(
    await invoices.setCoachingRate(credential, {
      ownerId: m.id,
      effectiveMonth: week.slice(0, 7),
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  const saved = ready(
    await invoices.saveCoaching(m.token, {
      month: week,
      minutes: 210,
      expectedRevision: 0,
      operationId: randomUUID(),
      name: "Invented student",
      email: "student@example.invalid",
      company: "Invented Co",
    }),
  );
  return { ...m, rateId: rate.rateId, revision: saved.revision };
}

it("MCPCOACH-01 MCPCOACH-02 an agent sets a student's rate, billing item and billing details in two calls each; a stale preview changes nothing", async () => {
  const owner = await administrator("Invented Owner Abi"),
    credential = await enter(owner.token),
    made = await createKey(owner.token, "Laptop", true),
    m = await member("Invented Student Bo"),
    student = { studentReference: m.id };
  // Allowed without the box: the periods are read, nothing is changed.
  expect((await allow(owner, credential, made.id)).status).toBe(303);
  expect(
    (await tool(made.key, "admin_list_billing_periods")).structuredContent,
  ).toMatchObject({ periods: expect.any(Array) });
  expect(
    (
      await call(made.key, "admin_set_hourly_rate", {
        ...student,
        rateCents: 12000,
        effectiveMonth: week.slice(0, 7),
      })
    ).body.error.code,
  ).toBe(-32602);
  expect((await allow(owner, credential, made.id, "yes")).status).toBe(303);
  const { key } = made;

  const rate = await twice(key, "admin_set_hourly_rate", {
    ...student,
    rateCents: 12000,
    effectiveMonth: week.slice(0, 7),
  });
  expect(rate.preview).toMatchObject({
    student: "Invented Student Bo",
    currentRateCents: null,
    newRateCents: 12000,
  });
  await twice(key, "admin_set_billing_item", { ...student, item: "Mentoring" });
  await twice(key, "admin_set_student_billing_details", {
    ...student,
    name: "Invented Payer",
    company: "Invented Co",
    email: "payer@example.invalid",
  });
  const now = await coachingPage(credential, m.id, week);
  expect(now.rate?.cents).toBe(12000);
  expect(now.billingItem.item).toBe("Mentoring");
  expect(ready(await invoices.studentBilling(credential, m.id))).toMatchObject({
    name: "Invented Payer",
    company: "Invented Co",
    email: "payer@example.invalid",
  });
  // Out of bounds: refused before anything is read or kept.
  expect(
    (
      await tool(key, "admin_set_billing_item", {
        ...student,
        item: "x".repeat(101),
      })
    ).isError,
  ).toBe(true);
  // The item changes in the browser between the two calls: the store
  // refuses the revision the preview read.
  const stale = await tool(key, "admin_set_billing_item", {
    ...student,
    item: "Coaching hours",
  });
  ready(
    await invoices.setBillingItem(credential, {
      ownerId: m.id,
      item: "Changed in the browser",
      expectedRevision: now.billingItem.revision,
      operationId: randomUUID(),
    }),
  );
  expect(
    (
      await tool(key, "admin_set_billing_item", {
        ...student,
        item: "Coaching hours",
        confirmationCode: stale.structuredContent!.confirmationCode,
      })
    ).isError,
  ).toBe(true);
  expect((await coachingPage(credential, m.id)).billingItem.item).toBe(
    "Changed in the browser",
  );
  expect(await listed(credential)).toEqual([
    "admin_set_hourly_rate:changed",
    "admin_set_billing_item:changed",
    "admin_set_student_billing_details:changed",
    "admin_set_billing_item:refused",
  ]);
  // Change history keeps its usual lines beside the agent-key ones.
  const history = (await page("/operator/changes", owner.token, credential))
    .text;
  expect(history).toContain("used one of their agent keys: Set a student");
});

it("MCPCOACH-03 an agent opens and closes a company-wide period and one of a student's own, only from the listed periods", async () => {
  const { credential, key } = await agent("Invented Owner Cy"),
    m = await member("Invented Student Di");
  const company = async () =>
    (await tool(key, "admin_list_billing_periods")).structuredContent!
      .periods as { start: string; open: boolean; started: boolean }[];
  const coming = (await company()).find((p) => !p.started && !p.open)!;
  const opened = await twice(key, "admin_set_period_open", {
    periodStart: coming.start,
    state: "open",
  });
  expect(opened.preview).toMatchObject({
    companyWide: true,
    currently: "closed",
    change: "open",
  });
  expect((await company()).find((p) => p.start === coming.start)!.open).toBe(
    true,
  );
  await twice(key, "admin_set_period_open", {
    periodStart: coming.start,
    state: "closed",
  });
  expect((await company()).find((p) => p.start === coming.start)!.open).toBe(
    false,
  );
  // A day that starts no period, and a student on the company-wide periods.
  expect(
    (
      await tool(key, "admin_set_period_open", {
        periodStart: "2026-01-06",
        state: "open",
      })
    ).content[0]!.text,
  ).toContain("isn't one of");
  expect(
    (
      await tool(key, "admin_set_period_open", {
        studentReference: m.id,
        periodStart: coming.start,
        state: "open",
      })
    ).content[0]!.text,
  ).toContain("company-wide periods");

  // The student gets their own ten-day periods, starting in two days.
  const startsOn = new Date(Date.now() + 2 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const own = await twice(key, "admin_set_billing_period", {
    studentReference: m.id,
    length: "custom",
    days: 10,
    startsOn,
  });
  expect(own.preview).toMatchObject({ newLength: "custom", days: 10 });
  const periods = (await coachingPage(credential, m.id)).ownPeriods!;
  const first = periods.find((p) => p.start === startsOn)!;
  await twice(key, "admin_set_period_open", {
    studentReference: m.id,
    periodStart: startsOn,
    state: first.open ? "closed" : "open",
  });
  expect(
    (await coachingPage(credential, m.id)).ownPeriods!.find(
      (p) => p.start === startsOn,
    )!.open,
  ).toBe(!first.open);
});

it("MCPCOACH-04 an agent changes hours, returns a request and issues invoices from a request and from a draft, as the student's page does", async () => {
  const { credential, key } = await agent("Invented Owner Eve"),
    drafted = await studentWithHours(credential, "Invented Student Flo"),
    asked = await studentWithHours(credential, "Invented Student Gus");
  // Saved hours are changed with a reason, then invoiced from the draft.
  const changed = await twice(key, "admin_change_hours", {
    studentReference: drafted.id,
    period: week,
    minutes: 180,
    reason: "Agreed by email",
  });
  expect(changed.preview).toMatchObject({
    currentMinutes: 210,
    newMinutes: 180,
  });
  expect(
    (await coachingPage(credential, drafted.id, week)).entry!.minutes,
  ).toBe(180);
  const draft = {
    studentReference: drafted.id,
    period: week,
    reason: "They asked by phone",
  };
  // This site takes a typed tax.
  expect(
    (await tool(key, "admin_issue_invoice_from_draft", draft)).content[0]!.text,
  ).toContain("give `taxCents`");
  const fromDraft = await twice(key, "admin_issue_invoice_from_draft", {
    ...draft,
    taxCents: 500,
    paymentTerms: "net_30",
  });
  expect(fromDraft.preview).toMatchObject({
    minutes: 180,
    rateCents: 12000,
    subtotalCents: 36000,
    taxCents: 500,
    totalCents: 36500,
    paymentTerms: "net_30",
    sample: true,
  });
  const first = ready(
    await invoices.invoice(
      credential,
      fromDraft.done.invoiceId as string,
      true,
    ),
  );
  expect(first.totalCents).toBe(36500);
  expect(first.ownerId).toBe(drafted.id);

  // A request is returned with a reason, requested again, then invoiced.
  const submit = async (revision: number) =>
    ready(
      await invoices.submitCoaching(asked.token, {
        month: week,
        rateId: asked.rateId,
        sample: true,
        expectedRevision: revision,
        operationId: randomUUID(),
      }),
    );
  await submit(asked.revision);
  const request = { studentReference: asked.id, period: week };
  await twice(key, "admin_return_hours", {
    ...request,
    reason: "Please check the dates",
  });
  const returned = (await coachingPage(credential, asked.id, week)).entry!;
  // Back with the student as a draft, with the reason to read.
  expect(returned).toMatchObject({
    state: "draft",
    returnReason: "Please check the dates",
  });
  // Not requested now: the request tool says which tool fits.
  expect(
    (await tool(key, "admin_issue_hours_invoice", { ...request, taxCents: 0 }))
      .isError,
  ).toBe(true);
  const again = ready(
    await invoices.saveCoaching(asked.token, {
      month: week,
      minutes: 210,
      expectedRevision: returned.revision,
      operationId: randomUUID(),
      name: "Invented student",
      email: "student@example.invalid",
      company: "Invented Co",
    }),
  );
  await submit(again.revision);
  const invoiced = await twice(key, "admin_issue_hours_invoice", {
    ...request,
    taxCents: 0,
    item: "Mentoring",
    description: "Sessions as agreed",
  });
  expect(invoiced.preview).toMatchObject({
    minutes: 210,
    subtotalCents: 42000,
    totalCents: 42000,
    line: "Mentoring · Sessions as agreed",
  });
  const second = ready(
    await invoices.invoice(credential, invoiced.done.invoiceId as string, true),
  );
  expect(second.totalCents).toBe(42000);
  expect(JSON.stringify(second.document)).toContain("Sessions as agreed");
  // The refused preview was never a change, so it is not in Change history.
  expect((await listed(credential)).slice(-2)).toEqual([
    "admin_return_hours:changed",
    "admin_issue_hours_invoice:changed",
  ]);
  // PERIOD832-03: the period that holds today has not ended, so the page
  // offers no invoice for it and neither does the tool.
  const current = (
    (await tool(key, "admin_list_billing_periods")).structuredContent as {
      currentPeriod: string;
    }
  ).currentPeriod;
  const early = await member("Invented Student Jo");
  ready(
    await invoices.setCoachingRate(credential, {
      ownerId: early.id,
      effectiveMonth: current.slice(0, 7),
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  ready(
    await invoices.saveCoaching(early.token, {
      month: current,
      minutes: 60,
      expectedRevision: 0,
      operationId: randomUUID(),
      name: "Invented student",
      email: "student@example.invalid",
      company: "Invented Co",
    }),
  );
  expect(
    (
      await tool(key, "admin_issue_invoice_from_draft", {
        studentReference: early.id,
        period: current,
        reason: "Too soon",
        taxCents: 0,
      })
    ).content[0]!.text,
  ).toContain("that period ends on");
  // An archived student's page has no forms; the tools say to unarchive.
  await twice(key, "admin_archive_student", {
    studentReference: early.id,
    reason: "Left the programme",
  });
  expect(
    (
      await tool(key, "admin_change_hours", {
        studentReference: early.id,
        period: current,
        minutes: 30,
        reason: "After archiving",
      })
    ).content[0]!.text,
  ).toContain("that student is archived");
  expect(
    (await coachingPage(credential, early.id, current)).entry!.minutes,
  ).toBe(60);
});

it("MCPCOACH-05 MCPCOACH-06 an agent saves coaching terms, records an agreed change and issues the terms invoice; ending administration stops a previewed one", async () => {
  const { owner, credential, key } = await agent("Invented Owner Hal"),
    m = await member("Invented Student Ida"),
    student = { studentReference: m.id },
    terms = {
      ...student,
      priceCents: 180000,
      startsOn: today,
      endsOn: today,
      renewsOn: today,
      reviewMinutes: 120,
      coachingSessions: 6,
      aiRequests: 200,
    };
  expect(
    (await tool(key, "admin_issue_terms_invoice", { ...student, taxCents: 0 }))
      .content[0]!.text,
  ).toContain("no coaching terms");
  const saved = await twice(key, "admin_save_coaching_terms", terms);
  expect(saved.preview).toMatchObject({ currentVersion: null });
  expect(saved.done).toMatchObject({ version: 1 });
  const store = coachingTermsStore(pool);
  expect(
    ready((await store.forStudent(credential, m.id)) as never),
  ).toMatchObject({ version: 1, priceCents: 180000, sessionMinutes: 60 });
  // Out of bounds, by the package form's own parser.
  expect(
    (
      await tool(key, "admin_save_coaching_terms", {
        ...terms,
        sessionMinutes: 5,
      })
    ).isError,
  ).toBe(true);
  await twice(key, "admin_record_agreed_change", {
    ...student,
    kind: "other",
    agreed: "One extra session in January",
    reason: "A session was cut short",
  });
  expect(
    (
      await pool.query(
        "SELECT kind,agreed FROM coaching_agreed_changes WHERE owner_id=$1",
        [m.id],
      )
    ).rows,
  ).toEqual([{ kind: "other", agreed: "One extra session in January" }]);
  // Nobody to invoice until billing details are saved.
  expect(
    (await tool(key, "admin_issue_terms_invoice", { ...student, taxCents: 0 }))
      .content[0]!.text,
  ).toContain("no billing details");
  await twice(key, "admin_set_student_billing_details", {
    ...student,
    name: "Invented Payer",
    company: "Invented Co",
    email: "payer@example.invalid",
  });
  const invoice = await twice(key, "admin_issue_terms_invoice", {
    ...student,
    taxCents: 0,
  });
  expect(invoice.preview).toMatchObject({
    termsVersion: 1,
    priceCents: 180000,
    totalCents: 180000,
  });
  expect(
    ready(
      await invoices.invoice(
        credential,
        invoice.done.invoiceId as string,
        true,
      ),
    ).totalCents,
  ).toBe(180000);

  // Previewed, then administration ends: the second call changes nothing.
  const next = { ...terms, priceCents: 190000 };
  const held = await tool(key, "admin_save_coaching_terms", next);
  expect((await entry.end(owner.token)).kind).toBe("ready");
  expect(
    (
      await call(key, "admin_save_coaching_terms", {
        ...next,
        confirmationCode: held.structuredContent!.confirmationCode,
      })
    ).body.error.code,
  ).toBe(-32602);
  expect(
    (
      await pool.query(
        "SELECT max(version) AS version FROM coaching_terms WHERE owner_id=$1",
        [m.id],
      )
    ).rows[0].version,
  ).toBe(1);
});

// #937 MCPSUP-01..06: support requests through a student's key and the
// support desk through an administrator's allowed key, on the real stores.
const says = (answer: Answer) => answer.content[0]!.text!;

it("MCPSUP-01 MCPSUP-02 a student's agent reads their support requests, sends one in two calls and withdraws it; another student's key can't read it", async () => {
  const m = await member("Invented Student Kai"),
    other = await member("Invented Student Lea"),
    reader = await createKey(m.token, "Reader", false),
    helper = await createKey(m.token, "Helper", true),
    stranger = await createKey(other.token, "Stranger", true);
  expect(
    (await tool(reader.key, "list_support_requests")).structuredContent,
  ).toEqual({ requests: [], nextCursor: null });
  // A read-only key has no tool that sends.
  expect(
    (
      await call(reader.key, "send_support_request", {
        subject: "Invented subject",
        body: "Invented text",
      })
    ).body.error.code,
  ).toBe(-32602);
  // The form's limits.
  expect(
    (
      await tool(helper.key, "send_support_request", {
        subject: "s".repeat(121),
        body: "Invented text",
      })
    ).isError,
  ).toBe(true);
  const sent = await twice(helper.key, "send_support_request", {
    subject: "Invented: cannot open lesson",
    body: "Invented member request text",
  });
  expect(sent.preview).toMatchObject({
    subject: "Invented: cannot open lesson",
    statement: expect.stringContaining("private request"),
  });
  const requestId = (sent.done.request as { requestId: string }).requestId;
  const history = await support.ownerHistory(m.token);
  if (history.kind !== "ready") throw Error("History unread");
  expect(history.value.items.map((item) => item.requestId)).toEqual([
    requestId,
  ]);
  expect(
    (await tool(reader.key, "list_support_requests")).structuredContent,
  ).toMatchObject({
    requests: [{ requestId, subject: "Invented: cannot open lesson" }],
  });
  expect(
    (await tool(reader.key, "get_support_request", { requestId }))
      .structuredContent,
  ).toMatchObject({
    request: {
      requestId,
      body: "Invented member request text",
      replies: [],
      withdrawnAt: null,
    },
  });
  // Not theirs: no text, by read or by the withdraw preview.
  for (const name of ["get_support_request", "withdraw_support_request"]) {
    const refused = await tool(stranger.key, name, { requestId });
    expect(says(refused)).toContain("isn't one of your requests");
    expect(says(refused)).not.toContain("Invented");
  }
  const withdrawn = await twice(helper.key, "withdraw_support_request", {
    requestId,
  });
  expect(withdrawn.preview).toMatchObject({
    subject: "Invented: cannot open lesson",
    removes: expect.stringContaining("can't be restored"),
  });
  const after = (await tool(reader.key, "get_support_request", { requestId }))
    .structuredContent!.request as Record<string, unknown>;
  expect(after).toMatchObject({ subject: null, body: null });
  expect(after.withdrawnAt).not.toBeNull();
  expect(
    says(await tool(helper.key, "withdraw_support_request", { requestId })),
  ).toContain("already withdrawn");
  // The student's Agent access record names both changes.
  expect(await own(helper.id)).toEqual([
    "send_support_request:changed",
    "withdraw_support_request:changed",
  ]);
});

it("MCPSUP-03 MCPSUP-04 an administrator's agent reads the inbox, takes a request, notes, acknowledges, replies and resolves; the member reads the reply and never the note", async () => {
  const { credential, key } = await agent("Invented Owner Moe"),
    m = await member("Invented Student Nia");
  const created = await support.create(m.token, {
    idempotencyKey: randomUUID(),
    subject: "Invented: cannot open lesson",
    body: "Invented member request text",
  });
  if (!("receipt" in created)) throw Error("Request not created");
  const requestId = created.receipt.requestId;
  // The inbox names the request and nothing of what it says.
  const inbox = await tool(key, "admin_list_support_inbox");
  expect(
    (inbox.structuredContent!.requests as { requestId: string }[]).map(
      (item) => item.requestId,
    ),
  ).toContain(requestId);
  expect(says(inbox)).not.toContain("Invented");
  // Not taken yet: nothing to read, and no grant to guess.
  expect(
    (await tool(key, "admin_list_my_support_requests")).structuredContent,
  ).toEqual({ requests: [], nextCursor: null });
  const guess = await tool(key, "admin_get_support_request", {
    requestId,
    grantId: randomUUID(),
  });
  expect(says(guess)).toContain("no current grant");
  expect(says(guess)).not.toContain("Invented");
  // No such request: no code is given, and nothing is recorded.
  expect(
    says(
      await tool(key, "admin_take_support_request", {
        requestId: randomUUID(),
      }),
    ),
  ).toContain("there is no such support request");
  const taken = await twice(key, "admin_take_support_request", { requestId });
  expect(taken.preview.receivedAt).toBe(
    created.receipt.receivedAt.toISOString(),
  );
  const scope = { requestId, grantId: taken.done.grantId as string };
  const reads = async () =>
    (
      await pool.query(
        "SELECT count(*)::int n FROM support_request_events WHERE request_id=$1 AND action='detail-read'",
        [requestId],
      )
    ).rows[0].n as number;
  expect(await reads()).toBe(0);
  expect(
    (await tool(key, "admin_list_my_support_requests")).structuredContent,
  ).toMatchObject({
    requests: [
      {
        ...scope,
        subject: "Invented: cannot open lesson",
        allowedActions: expect.arrayContaining(["acknowledge", "reply"]),
      },
    ],
  });
  expect(
    (await tool(key, "admin_get_support_request", scope)).structuredContent,
  ).toMatchObject({
    request: { body: "Invented member request text", messages: [] },
  });
  // Opening the request is recorded as a read, as its page is.
  expect(await reads()).toBe(1);
  // The form's limit on a message, before the request is opened again.
  expect(
    (
      await tool(key, "admin_reply_to_support_request", {
        ...scope,
        body: "r".repeat(2001),
      })
    ).isError,
  ).toBe(true);
  expect(await reads()).toBe(1);
  expect(
    (
      await twice(key, "admin_add_support_note", {
        ...scope,
        body: "Invented internal note",
      })
    ).preview,
  ).toMatchObject({
    subject: "Invented: cannot open lesson",
    effect: expect.stringContaining("Only staff"),
  });
  await twice(key, "admin_acknowledge_support_request", scope);
  // Acknowledged once: the page no longer offers it, nor does the tool.
  expect(
    says(await tool(key, "admin_acknowledge_support_request", scope)),
  ).toContain("isn't offered");
  await twice(key, "admin_reply_to_support_request", {
    ...scope,
    body: "Invented reply",
  });
  const seen = await support.memberDetail(m.token, requestId);
  if (seen.kind !== "ready") throw Error("Member detail unread");
  expect(seen.value.acknowledgedAt).not.toBeNull();
  expect(seen.value.replies.items.map((reply) => reply.body)).toEqual([
    "Invented reply",
  ]);
  expect(
    (
      (await tool(key, "admin_get_support_request", scope)).structuredContent!
        .request as { messages: { kind: string }[] }
    ).messages.map((message) => message.kind),
  ).toEqual(expect.arrayContaining(["internal-note", "reply"]));
  // #945 MCPSUP-07/08: marked outside current support once, in two calls.
  const before = await support.memberDetail(m.token, requestId);
  if (before.kind !== "ready") throw Error("Member detail unread");
  expect(before.value.coverageState).not.toBe("outside-current-support");
  const marking = await tool(
    key,
    "admin_mark_support_request_outside_support",
    scope,
  );
  expect(marking.structuredContent).toMatchObject({ changed: false });
  const unmarked = await support.memberDetail(m.token, requestId);
  if (unmarked.kind !== "ready") throw Error("Member detail unread");
  expect(unmarked.value.coverageReviewedAt).toBeNull();
  await tool(key, "admin_mark_support_request_outside_support", {
    ...scope,
    confirmationCode: marking.structuredContent!.confirmationCode,
  });
  const marked = await support.memberDetail(m.token, requestId);
  if (marked.kind !== "ready") throw Error("Member detail unread");
  expect(marked.value.coverageState).toBe("outside-current-support");
  expect(marked.value.coverageReviewedAt).not.toBeNull();
  expect(
    says(await tool(key, "admin_mark_support_request_outside_support", scope)),
  ).toContain("isn't offered");
  await twice(key, "admin_resolve_support_request", scope);
  const resolved = await support.memberDetail(m.token, requestId);
  if (resolved.kind !== "ready") throw Error("Member detail unread");
  expect(resolved.value.resolvedAt).not.toBeNull();
  // Resolved: no more replies.
  expect(
    (
      await tool(key, "admin_reply_to_support_request", {
        ...scope,
        body: "Too late",
      })
    ).isError,
  ).toBe(true);
  expect((await listed(credential)).slice(-6)).toEqual([
    "admin_take_support_request:changed",
    "admin_add_support_note:changed",
    "admin_acknowledge_support_request:changed",
    "admin_reply_to_support_request:changed",
    "admin_mark_support_request_outside_support:changed",
    "admin_resolve_support_request:changed",
  ]);
});

it("MCPSUP-05 MCPSUP-06 a revoked grant, an allowance without changes and an ended allowance each stop the agent", async () => {
  const { owner, credential, key, id } = await agent("Invented Owner Oda"),
    m = await member("Invented Student Pia");
  const created = await support.create(m.token, {
    idempotencyKey: randomUUID(),
    subject: "Invented: second request",
    body: "Invented second text",
  });
  if (!("receipt" in created)) throw Error("Request not created");
  const requestId = created.receipt.requestId;
  const taken = await twice(key, "admin_take_support_request", { requestId });
  const scope = { requestId, grantId: taken.done.grantId as string };
  expect(
    (await tool(key, "admin_get_support_assignment_history", { requestId }))
      .structuredContent,
  ).toMatchObject({
    requestId,
    grants: [{ grantId: scope.grantId, role: "platform_admin" }],
  });
  // A preview made under the grant is useless once the grant is revoked.
  const preview = await tool(key, "admin_reply_to_support_request", {
    ...scope,
    body: "Invented reply",
  });
  const revoked = await twice(key, "admin_revoke_support_assignment", scope);
  expect(revoked.preview).toMatchObject({ state: "current" });
  const late = await tool(key, "admin_reply_to_support_request", {
    ...scope,
    body: "Invented reply",
    confirmationCode: preview.structuredContent!.confirmationCode,
  });
  expect(says(late)).toContain("no current grant");
  expect(says(await tool(key, "admin_get_support_request", scope))).toContain(
    "no current grant",
  );
  const seen = await support.memberDetail(m.token, requestId);
  if (seen.kind !== "ready") throw Error("Member detail unread");
  expect(seen.value.replies.items).toEqual([]);
  expect(
    says(await tool(key, "admin_revoke_support_assignment", scope)),
  ).toContain("already revoked");
  expect(
    says(
      await tool(key, "admin_revoke_support_assignment", {
        requestId: randomUUID(),
        grantId: scope.grantId,
      }),
    ),
  ).toContain("there is no such support request");
  // MCPSUP-06: allowed again without the box, the desk is read and no more.
  expect((await allow(owner, credential, id)).status).toBe(303);
  expect((await tool(key, "admin_list_support_inbox")).isError).toBeUndefined();
  // AC2: where the browser has no assignment pages, the agent has no desk.
  for (const off of [
    { localSupportAssignment: false },
    { localStaffEntry: false },
    { mode: "live" as const },
  ]) {
    const without = app(members, { ...settings, ...off });
    const asked = (name: string) =>
      withLoopback(without, (s) =>
        request(s)
          .post("/mcp")
          .set("Host", host)
          .set("Authorization", `Bearer ${key}`)
          .send({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: {} },
          }),
      );
    expect(
      (await asked("admin_list_support_inbox")).body.result.content[0].text,
      JSON.stringify(off),
    ).toContain("isn't set up");
    expect(
      (await asked("admin_list_my_support_requests")).body.result.content[0]
        .text,
    ).toContain("isn't set up");
  }
  expect(
    (await call(key, "admin_take_support_request", { requestId })).body.error
      .code,
  ).toBe(-32602);
  // Administration ended: no desk tool is left, and nothing was taken.
  expect((await entry.end(owner.token)).kind).toBe("ready");
  expect((await call(key, "admin_list_support_inbox")).body.error.code).toBe(
    -32602,
  );
  expect(
    (
      await pool.query(
        "SELECT count(*)::int n FROM support_request_grants WHERE request_id=$1",
        [requestId],
      )
    ).rows[0].n,
  ).toBe(1);
  // A student's own key still reads their own request.
  const mine = await createKey(m.token, "Reader", false);
  expect(
    (await tool(mine.key, "get_support_request", { requestId }))
      .structuredContent,
  ).toMatchObject({ request: { body: "Invented second text" } });
});
