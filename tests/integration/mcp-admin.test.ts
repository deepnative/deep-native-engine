import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { accountRoleAdmin } from "../../src/account-role-admin.ts";
import { administratorDiagnostics } from "../../src/administrator-diagnostics.ts";
import { administratorEntry } from "../../src/administrator-entry.ts";
import { agreementOutcomesStore } from "../../src/agreement-outcomes.ts";
import { agentKeyStore } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import { billingProfileStore } from "../../src/billing-profile.ts";
import { coachingAgreedChangesStore } from "../../src/coaching-agreed-changes.ts";
import { coachingTermsStore } from "../../src/coaching-terms.ts";
import { invoiceReconciliationStore } from "../../src/invoice-reconciliation.ts";
import { ADMIN_TOOL_NAMES } from "../../src/mcp-admin-tools.ts";
import { MCP_TOOL_NAMES } from "../../src/mcp-tools.ts";
import { cookieHash } from "../../src/member-sessions.ts";
import {
  memberEmailAccess,
  signOutMember,
} from "../../src/member-email-access.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { metricsStore } from "../../src/metrics.ts";
import { programEnrollmentStore } from "../../src/program-enrollments.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import { staffCapacityStore } from "../../src/staff-capacity.ts";
import { STAFF_COOKIE } from "../../src/staff-entry-selection.ts";
import { hash, migrate, store } from "../../src/store.ts";
import { openStartedPeriods } from "../support/billing-periods.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";
import { binaryBody, pdfText } from "../support/pdf-text.ts";

// #920 MCPADM-01..04 on real PostgreSQL through the real stores: an
// administrator allows one of their own agent keys to use the administrator
// read tools, and everything that ends administration ends that. Invented
// people and addresses only.
const pool = testPool(),
  members = store(pool),
  invoices = simpleInvoiceStore(pool, {
    sample: true,
    issuer: "Invented coaching issuer",
    instructions: "Sample only; do not pay.",
  }),
  entry = administratorEntry(pool),
  keys = agentKeyStore(pool, Buffer.alloc(32, 5)),
  reconciliation = invoiceReconciliationStore(pool),
  agreements = agreementOutcomesStore(pool),
  capacity = staffCapacityStore(pool),
  metrics = metricsStore(pool),
  diagnostics = administratorDiagnostics(pool),
  secret = "mcp-admin-integration-test",
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000",
  application = app(members, {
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
    localStaffEntry: true,
    agentKeys: keys,
    invoiceReconciliation: reconciliation,
    agreementOutcomes: agreements,
    staffCapacity: capacity,
    metrics,
    administratorDiagnostics: diagnostics,
  });
let week: string;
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
async function createKey(token: string, name = "Laptop") {
  const created = await form("/account/agent-keys", token, undefined, {
    name,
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
  content: {
    type: string;
    text?: string;
    resource?: { uri: string; mimeType: string; blob: string };
  }[];
  structuredContent?: Record<string, unknown>;
};
const tool = async (
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const answered = await mcp(key, "tools/call", { name, arguments: args });
  expect(answered.status).toBe(200);
  return answered.body as { result?: Answer; error?: { code: number } };
};
const allowed = async (key: string) =>
  (await names(key)).includes("admin_list_students");
const allowances = async (id: string) =>
  (
    await pool.query<{ live: boolean }>(
      "SELECT ended_at IS NULL AS live FROM agent_key_administration WHERE key_id=$1",
      [id],
    )
  ).rows;
const ENDED_OR_GONE =
  "This can't be read. Either administrator tools are no longer allowed for this key, or that student's account is no longer active.";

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
  await openStartedPeriods(pool);
  ({ week } = (
    await pool.query<{ week: string }>(
      "SELECT to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14))-14,'YYYY-MM-DD') AS week",
    )
  ).rows[0]!);
});
afterAll(async () => {
  // Other files compare the whole Change history, so leave none of ours.
  await pool.query("TRUNCATE agent_key_administration_events");
  await pool.end();
});

it("MCPADM-01 MCPADM-04 a key is never an administrator until its owner allows it from a browser with their own administration open", async () => {
  const owner = await administrator("Invented Owner Ola"),
    credential = await enter(owner.token),
    { key, id } = await createKey(owner.token);
  // Admin role held, administration open in the browser, key working: still
  // a student key and nothing more.
  expect(await names(key)).toEqual(MCP_TOOL_NAMES);
  for (const name of ADMIN_TOOL_NAMES)
    expect((await tool(key, name)).error?.code).toBe(-32602);
  const opened = await keys.open(key);
  if (opened.kind !== "ready") throw Error("Key did not open");
  expect(opened.administratorToken).toBeUndefined();
  expect(await invoices.adminOverview(opened.token)).toEqual({
    kind: "denied",
  });
  expect(await entry.console!(opened.token)).toEqual({ kind: "denied" });

  const path = `/account/agent-keys/${id}/administrator`;
  // The page offers it only to a browser with administration open.
  expect((await page("/account/agent-keys", owner.token)).text).not.toContain(
    "Allow administrator tools",
  );
  const offered = await page("/account/agent-keys", owner.token, credential);
  expect(offered.text).toContain("Allow administrator tools for Laptop");
  expect(offered.text).toContain('<a href="/terms">');

  // No administrator cookie; a made-up one; a wrong CSRF token; another
  // site's form: nothing is allowed.
  expect((await form(path, owner.token)).status).toBe(403);
  expect((await form(path, owner.token, "f".repeat(64))).status).toBe(403);
  expect(
    (await form(path, owner.token, credential, { csrf: "wrong" })).status,
  ).not.toBe(303);
  const elsewhere = await withLoopback(application, (s) =>
    request(s)
      .post(path)
      .set("Host", host)
      .set("Origin", "https://elsewhere.example")
      .set("Cookie", cookies(owner.token, credential))
      .type("form")
      .send({ csrf: csrf(owner.token, secret) }),
  );
  expect(elsewhere.status).not.toBe(303);
  // A student with a key can't borrow someone else's administration.
  const student = await member("Invented Student Sam"),
    theirs = await createKey(student.token, "Phone");
  const borrowed = await form(
    `/account/agent-keys/${theirs.id}/administrator`,
    student.token,
    credential,
  );
  expect(borrowed.status).toBe(403);
  expect(borrowed.text).toContain("Enter administration first");
  // Nor can the administrator allow a key that isn't theirs.
  expect(
    (
      await form(
        `/account/agent-keys/${theirs.id}/administrator`,
        owner.token,
        credential,
      )
    ).status,
  ).toBe(400);
  // A second browser of the same administrator, signed in but with no
  // administration of its own, can't use the first browser's credential.
  const second = randomBytes(32).toString("hex");
  await pool.query(
    "INSERT INTO member_sessions(token_hash,principal_id,expires_at) VALUES($1,$2,clock_timestamp()+INTERVAL '1 hour')",
    [cookieHash(second), owner.id],
  );
  const there = await page("/account/agent-keys", second, credential);
  expect(there.status).toBe(200);
  expect(there.text).toContain("Laptop");
  expect(there.text).not.toContain("Allow administrator tools");
  const other = await form(path, second, credential);
  expect(other.status).toBe(403);
  expect(other.text).toContain("Enter administration first");
  expect(await allowances(id)).toEqual([]);
  expect(await allowances(theirs.id)).toEqual([]);
  expect(await allowed(key)).toBe(false);
  expect(await allowed(theirs.key)).toBe(false);
  // No tool allows it: the name is unknown with or without arguments.
  expect(
    (await tool(key, "allow_administrator", { keyId: id })).error?.code,
  ).toBe(-32602);
});

it("MCPADM-02 an allowed key reads what the administration pages show, and Change history records it", async () => {
  const owner = await administrator("Invented Owner Oki"),
    credential = await enter(owner.token),
    student = await invoicedStudent(credential, "Invented Student Sena"),
    { key, id } = await createKey(owner.token);
  const done = await form(
    `/account/agent-keys/${id}/administrator`,
    owner.token,
    credential,
  );
  expect([done.status, done.headers.location]).toEqual([
    303,
    "/account/agent-keys",
  ]);
  const shown = await page("/account/agent-keys", owner.token, credential);
  expect(shown.text).toContain("Administrator tools are allowed until");
  expect(shown.text).toContain("End administrator tools for Laptop");

  expect(await names(key)).toEqual([...MCP_TOOL_NAMES, ...ADMIN_TOOL_NAMES]);
  // Student tools still answer as the key's owner.
  const who = (await tool(key, "whoami")).result!;
  expect(who.structuredContent).toMatchObject({ studentReference: owner.id });

  const students = (
    await tool(key, "admin_list_students", { search: "Invented Student Sena" })
  ).result!.structuredContent as {
    students: { studentReference: string; rateCents: number }[];
    total: number;
  };
  expect(students.total).toBe(1);
  expect(students.students[0]).toMatchObject({
    studentReference: student.id,
    displayName: "Invented Student Sena",
    rateCents: 12000,
  });

  const coaching = (
    await tool(key, "admin_get_student_coaching", {
      studentReference: student.id,
      period: week,
    })
  ).result!.structuredContent!;
  expect(coaching).toMatchObject({
    studentReference: student.id,
    displayName: "Invented Student Sena",
    periodKey: week,
    entry: { minutes: 210 },
    rate: { cents: 12000 },
  });

  const listed = (
    await tool(key, "admin_list_invoices", { studentReference: student.id })
  ).result!.structuredContent as {
    invoices: { id: string; totalCents: string }[];
    summary: { all: number };
  };
  expect(listed.summary.all).toBe(1);
  expect(listed.invoices).toMatchObject([
    { id: student.invoiceId, totalCents: "42000" },
  ]);

  const one = (
    await tool(key, "admin_get_invoice", { invoiceId: student.invoiceId })
  ).result!.structuredContent!;
  expect(one).toMatchObject({
    id: student.invoiceId,
    studentReference: student.id,
    totalCents: 42000,
    state: "unpaid",
  });
  // The same PDF the invoice's administration page downloads.
  const pdf = (
    await tool(key, "admin_get_invoice_pdf", { invoiceId: student.invoiceId })
  ).result!;
  const direct = await withLoopback(application, (s) =>
    request(s)
      .get(`/operator/invoices/${student.invoiceId}/pdf`)
      .set("Host", host)
      .set("Cookie", cookies(owner.token, credential))
      .buffer(true)
      .parse(binaryBody),
  );
  expect(direct.status).toBe(200);
  expect(
    await pdfText(Buffer.from(pdf.content[1]!.resource!.blob, "base64")),
  ).toBe(await pdfText(direct.body as Buffer));

  const roles = (await tool(key, "admin_list_roles")).result!
    .structuredContent as {
    holders: { you: boolean; people: string[]; roles: string[] }[];
  };
  expect(roles.holders.find((h) => h.you)).toMatchObject({
    people: ["Invented Owner Oki"],
    roles: ["admin"],
  });
  expect(JSON.stringify(roles)).not.toContain(owner.emailHash);
  expect(JSON.stringify(roles)).not.toContain("@example.invalid");

  // #943 MCPREAD-02: the student's coaches, as the Coaches box lists them,
  // by label and reference and never by email hash.
  const direct2 = await accountRoleAdmin(pool).learnerCoaches(
    credential,
    student.id,
  );
  if (direct2.kind !== "ready") throw Error("Coaches unread");
  const coaches = (
    await tool(key, "admin_get_student_coaches", {
      studentReference: student.id,
    })
  ).result!.structuredContent as {
    coaches: { label: string; coachesThisStudent: boolean }[];
  };
  expect(coaches.coaches.map((c) => c.label)).toEqual(
    direct2.value.coaches.map((c) => c.label),
  );
  expect(
    coaches.coaches.filter((c) => c.coachesThisStudent).map((c) => c.label),
  ).toEqual(
    direct2.value.coaches
      .filter((c) => direct2.value.assigned.includes(c.emailHash))
      .map((c) => c.label),
  );
  expect(direct2.value.assigned.length).toBeGreaterThan(0);
  for (const coach of direct2.value.coaches)
    expect(JSON.stringify(coaches)).not.toContain(coach.emailHash);
  expect(
    (
      await tool(key, "admin_get_student_coaches", {
        studentReference: randomUUID(),
      })
    ).result!.content[0]!.text,
  ).toBe("Nothing was found with that reference.");
  // #943 MCPREAD-03: Coaching hours by month, as the page's store gives it.
  const byMonth = (
    await tool(key, "admin_get_coaching_by_month", {
      month: week.slice(0, 7),
    })
  ).result!.structuredContent as {
    month: string;
    summary: Record<string, unknown>;
    students: { studentReference: string; status: string }[];
    renewalsDue: unknown[];
  };
  const dashboard = ready(
    await invoices.coachingDashboard(credential, week.slice(0, 7)),
  );
  expect(byMonth.month).toBe(week.slice(0, 7));
  expect(byMonth.summary).toEqual(dashboard.summary);
  expect(byMonth.students.map((row) => row.studentReference)).toEqual(
    dashboard.contractors.map((row) => row.id),
  );
  expect(byMonth.students.map((row) => row.studentReference)).toContain(
    student.id,
  );
  expect(byMonth.renewalsDue).toEqual([]);
  // #943 MCPREAD-01: the course on offer, to any student's key.
  expect(
    (await tool(key, "get_course_offer")).result!.structuredContent,
  ).toMatchObject({
    course: "Applied AI foundations",
    capacity: 20,
    lessons: expect.arrayContaining([
      expect.objectContaining({ id: expect.any(String) }),
    ]),
  });

  const changes = (await tool(key, "admin_list_changes")).result!
    .structuredContent as {
    entries: { source: string; action: string; reason: string | null }[];
  };
  const mine = changes.entries.find(
    (e) => e.source === "agent" && e.action === "allowed",
  )!;
  expect(mine.reason).toMatch(/^until \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/);
  // The Change history page says the same in words.
  const history = await page("/operator/changes", owner.token, credential);
  expect(history.text).toContain(
    "Invented Owner Oki allowed one of their agent keys to use administrator tools, until",
  );
  // The entry outlives the account, so it never holds the key's name.
  expect(JSON.stringify(changes)).not.toContain("Laptop");
  // Nothing the key can call changes anything.
  expect((await tool(key, "record_payment")).error?.code).toBe(-32602);
});

it("MCPADM-03 End now, End administration, expiry, losing the Admin role, revoking the key and signing out each end the key's authority", async () => {
  const owner = await administrator("Invented Owner Ode");
  let credential = await enter(owner.token);
  const { key, id } = await createKey(owner.token),
    path = `/account/agent-keys/${id}/administrator`;
  const allow = async () =>
    expect((await form(path, owner.token, credential)).status).toBe(303);

  // End now, from the page; and it works without administration open.
  await allow();
  expect(await allowed(key)).toBe(true);
  expect((await form(`${path}/end`, owner.token)).status).toBe(303);
  expect(await allowed(key)).toBe(false);
  expect(await allowances(id)).toEqual([{ live: false }]);
  await allow();
  expect(await allowed(key)).toBe(true);

  // End administration: the allowance row is still there and gives nothing.
  expect((await entry.end(owner.token)).kind).toBe("ready");
  expect(await allowed(key)).toBe(false);
  expect(await allowances(id)).toEqual([{ live: true }]);
  // Entering again doesn't revive it: it pointed at the ended session.
  credential = await enter(owner.token);
  expect(await allowed(key)).toBe(false);
  await allow();
  expect(await allowed(key)).toBe(true);

  // The Admin role is removed while the session rows are still live. The
  // stores' own check refuses the value the stores were finding the
  // administrator by, and the next key check drops the tools.
  const before = await keys.open(key);
  if (before.kind !== "ready" || !before.administratorToken)
    throw Error("No administrator value");
  expect((await entry.console!(before.administratorToken)).kind).toBe("ready");
  await pool.query(
    "DELETE FROM account_roles WHERE email_hash=$1 AND role='admin'",
    [owner.emailHash],
  );
  expect(await entry.console!(before.administratorToken)).toEqual({
    kind: "denied",
  });
  expect(await invoices.adminOverview(before.administratorToken)).toEqual({
    kind: "denied",
  });
  expect(await allowed(key)).toBe(false);
  for (const name of ADMIN_TOOL_NAMES)
    expect((await tool(key, name)).error?.code).toBe(-32602);
  expect(
    (await page("/account/agent-keys", owner.token, credential)).text,
  ).not.toContain("Administrator tools are allowed until");
  // And it can't be allowed again without the role.
  expect((await form(path, owner.token, credential)).status).toBe(403);
  await pool.query(
    "INSERT INTO account_roles(email_hash,role) VALUES($1,'admin')",
    [owner.emailHash],
  );
  expect(
    (await tool(key, "admin_list_students")).result!.isError,
  ).toBeUndefined();
  // A student reference that isn't a live account says so, not only "ended".
  const gone = (
    await tool(key, "admin_list_invoices", {
      studentReference: randomUUID(),
    })
  ).result!;
  expect(gone.isError).toBe(true);
  expect(gone.content[0]!.text).toBe(ENDED_OR_GONE);

  // The administrator session runs out.
  await pool.query(
    "UPDATE administrator_sessions SET created_at=clock_timestamp()-INTERVAL '9 hours',expires_at=clock_timestamp()-INTERVAL '1 minute' WHERE member_id=$1 AND revoked_at IS NULL",
    [owner.id],
  );
  expect(await allowed(key)).toBe(false);
  expect((await form(path, owner.token, credential)).status).toBe(403);
  credential = await enter(owner.token);
  await allow();
  expect(await allowed(key)).toBe(true);

  // Change history has the endings made from the page.
  const history = await page("/operator/changes", owner.token, credential);
  expect(history.text).toContain(
    "Invented Owner Ode ended administrator tools for one of their agent keys.",
  );

  // Revoking the key ends everything it could do.
  const endedBefore = Number(
    (
      await pool.query(
        "SELECT count(*) AS n FROM agent_key_administration_events WHERE action='ended'",
      )
    ).rows[0].n,
  );
  const spare = await createKey(owner.token, "Spare");
  expect(
    (
      await form(
        `/account/agent-keys/${spare.id}/administrator`,
        owner.token,
        credential,
      )
    ).status,
  ).toBe(303);
  expect(await allowed(spare.key)).toBe(true);
  expect(
    (await form(`/account/agent-keys/${spare.id}/revoke`, owner.token)).status,
  ).toBe(303);
  expect((await mcp(spare.key, "tools/list", {})).status).toBe(401);
  expect(await allowances(spare.id)).toEqual([{ live: false }]);
  const endings = async () =>
    Number(
      (
        await pool.query(
          "SELECT count(*) AS n FROM agent_key_administration_events WHERE action='ended'",
        )
      ).rows[0].n,
    );
  expect(await endings()).toBe(endedBefore + 1);

  // Signing out ends the key, and the administrator session with it.
  expect(await signOutMember(pool, owner.token, true)).toBe("signed_out");
  expect((await mcp(key, "tools/list", {})).status).toBe(401);
  expect(await entry.console!(credential)).toEqual({ kind: "denied" });
});

it("MCPEND-01 MCPEND-02 an agent ends its own key's administrator tools: the other key and the browser's administration stay", async () => {
  const owner = await administrator("Invented Owner Ena");
  const credential = await enter(owner.token);
  const first = await createKey(owner.token, "Laptop"),
    second = await createKey(owner.token, "Desktop");
  for (const made of [first, second])
    expect(
      (
        await form(
          `/account/agent-keys/${made.id}/administrator`,
          owner.token,
          credential,
        )
      ).status,
    ).toBe(303);
  expect(await allowed(first.key)).toBe(true);
  expect(await allowed(second.key)).toBe(true);
  const ended = await tool(first.key, "admin_end_administrator_tools");
  expect(ended.result!.structuredContent).toEqual({ ended: true });
  // At once: no administrator tool is listed or known for that key.
  expect(await names(first.key)).not.toContain("admin_end_administrator_tools");
  expect(await allowed(first.key)).toBe(false);
  expect(
    (await tool(first.key, "admin_end_administrator_tools")).error?.code,
  ).toBe(-32602);
  expect(await allowances(first.id)).toEqual([{ live: false }]);
  // The other key and the browser's own session are untouched.
  expect(await allowed(second.key)).toBe(true);
  expect(await allowances(second.id)).toEqual([{ live: true }]);
  expect((await entry.console!(credential)).kind).toBe("ready");
  // Recorded as the page's End is.
  expect(
    (
      await pool.query<{ action: string }>(
        "SELECT action FROM agent_key_administration_events ORDER BY id DESC LIMIT 1",
      )
    ).rows[0]!.action,
  ).toBe("ended");
  // Still the owner's student key.
  expect(await names(first.key)).toContain("whoami");
});

it("MCPREP-01 MCPREP-02 MCPREP-03 MCPREP-04 MCPREP-05 an allowed key reads the reports' own snapshots, its metrics read and email lookups are recorded for that administrator, and none of it outlives the allowance", async () => {
  const owner = await administrator("Invented Owner Rae");
  const credential = await enter(owner.token);
  await invoicedStudent(credential, "Invented Reported Student");
  const { key, id } = await createKey(owner.token);
  const REPORTS = ADMIN_TOOL_NAMES.slice(-8, -1);
  expect(REPORTS[0]).toBe("admin_get_invoice_reconciliation");
  expect((await names(key)).filter((n) => REPORTS.includes(n))).toEqual([]);
  expect(
    (
      await form(
        `/account/agent-keys/${id}/administrator`,
        owner.token,
        credential,
      )
    ).status,
  ).toBe(303);
  expect((await names(key)).filter((n) => REPORTS.includes(n))).toEqual(
    REPORTS,
  );
  const read = async (name: string, args: Record<string, unknown> = {}) => {
    const { result } = await tool(key, name, args);
    expect(result!.isError, `${name}: ${result!.content[0]!.text}`).toBe(
      undefined,
    );
    return result!.structuredContent as ReturnType<typeof JSON.parse>;
  };
  const same = (value: unknown) => JSON.parse(JSON.stringify(value));
  const value = <T>(result: { kind: string; value?: T }) => {
    expect(result.kind).toBe("ready");
    return result.value!;
  };

  // MCPREP-01: the same totals the store gives the page for this session.
  const cash = await read("admin_get_invoice_reconciliation"),
    cashPage = value(await reconciliation.snapshot(credential));
  expect(cash.groups).toEqual(same(cashPage.groups));
  expect(cash.manualRecords).toEqual(cashPage.manual);
  expect(cash.flaggedTotal).toBe(cashPage.flaggedTotal);
  const sample = cash.groups.find(
    (g: { group: string }) => g.group === "sample",
  );
  expect(sample.invoices).toBeGreaterThanOrEqual(1);
  // No one is named, and no email or student reference is in the answer.
  expect(JSON.stringify(cash)).not.toMatch(/Invented|@|ownerId/);
  const outcomes = await read("admin_get_course_agreements"),
    outcomesPage = value(await agreements.snapshot(credential));
  expect(outcomes.real).toEqual(same(outcomesPage.real));
  expect(outcomes.test).toEqual(same(outcomesPage.test));

  // MCPREP-02: one snapshot behind both capacity tools, as behind both pages.
  const staffed = await read("admin_get_staff_capacity"),
    cost = await read("admin_get_delivery_cost"),
    capacityPage = value(await capacity.snapshot(credential));
  expect(staffed.groups).toEqual(same(capacityPage.groups));
  expect(staffed.reviewTime).toEqual(capacityPage.reviewTime);
  expect(staffed.supportTime).toEqual(capacityPage.supportTime);
  expect(staffed.aiUsage).toBeUndefined();
  expect(cost.aiUse).toEqual(capacityPage.aiUsage);
  expect(cost.staffTime.staffMinutes).toBe(
    capacityPage.reviewTime.reviewMinutes +
      capacityPage.reviewTime.preparationMinutes +
      capacityPage.supportTime.supportMinutes +
      capacityPage.supportTime.preparationMinutes,
  );

  // MCPREP-03: one export recorded for this administrator's session.
  const staffId = (
    await pool.query<{ id: string }>(
      "SELECT id FROM principals WHERE token_hash=$1 AND kind='staff'",
      [hash(credential)],
    )
  ).rows[0]!.id;
  const exported = async () =>
    (
      await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM staff_export_events WHERE actor_id=$1 AND action='metrics_json'",
        [staffId],
      )
    ).rows[0]!.n;
  expect(await exported()).toBe(0);
  const figures = await read("admin_get_metrics");
  expect(figures.scope).toBe("synthetic-local-preview");
  expect(figures.definitions).toEqual(
    (await metrics.snapshot(credential))!.definitions,
  );
  expect(await exported()).toBe(1);

  // MCPREP-04: the site counts, and each lookup recorded without the address.
  const lookups = async () =>
    (
      await pool.query<{ email_hash: string }>(
        "SELECT email_hash FROM administrator_email_lookups WHERE staff_id=$1 ORDER BY 1",
        [staffId],
      )
    ).rows.map((row) => row.email_hash);
  const site = await read("admin_get_diagnostics");
  expect(site).toMatchObject(same(value(await diagnostics.site(credential))));
  expect(await lookups()).toEqual([]);
  const nobody = `nobody-${randomBytes(6).toString("hex")}@example.invalid`;
  expect(await read("admin_look_up_email", { email: nobody })).toMatchObject({
    address: nobody,
    verified: null,
    unverified: null,
    links: [],
    noAccountNotices: [],
  });
  expect(await lookups()).toHaveLength(1);
  expect((await lookups())[0]).not.toContain("nobody");
  const invalid = await tool(key, "admin_look_up_email", {
    email: "not an address",
  });
  expect(invalid.result!.isError).toBe(true);
  expect(invalid.result!.content[0]!.text).toContain("isn't valid");
  expect(
    (await read("admin_get_diagnostics")).day.lookups,
  ).toBeGreaterThanOrEqual(1);

  // MCPREP-05: the agent ends its own allowance; nothing more is read or
  // recorded, and the browser's own administration is untouched.
  const before = await lookups();
  expect(
    (await tool(key, "admin_end_administrator_tools")).result!
      .structuredContent,
  ).toEqual({ ended: true });
  for (const name of REPORTS)
    expect(
      (
        await tool(
          key,
          name,
          name === "admin_look_up_email" ? { email: nobody } : {},
        )
      ).error?.code,
      name,
    ).toBe(-32602);
  expect(await lookups()).toEqual(before);
  expect(await exported()).toBe(1);
  expect((await reconciliation.snapshot(credential)).kind).toBe("ready");
});
