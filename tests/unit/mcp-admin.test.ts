import { holderReference } from "../../src/mcp-admin-write-tools.ts";
import type { Server } from "node:http";
import express from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import {
  agentKeyStore,
  type AgentKeyEntry,
  type AgentKeys,
} from "../../src/agent-keys.ts";
import { mountAgentKeys } from "../../src/agent-key-routes.ts";
import { agentKeysPage } from "../../src/agent-key-views.ts";
import { termsPage } from "../../src/demo-terms.ts";
import {
  ADMIN_TOOL_NAMES,
  agentServer,
  type AdminMcpStores,
} from "../../src/mcp-admin-tools.ts";
import { mountMcp, refusalLimiter } from "../../src/mcp-routes.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";
import { cookieHash } from "../../src/member-sessions.ts";
import {
  changeText,
  type ChangeEntry,
} from "../../src/staff-change-history.ts";
import { STAFF_COOKIE } from "../../src/staff-entry-selection.ts";
import { hash } from "../../src/store.ts";
import { closeLoopback, listenLoopback } from "../support/loopback-server.ts";

// #920 MCPADM-01..06: an agent key allowed to use administrator tools.
// Every value is invented.
const member = "a".repeat(64),
  staff = "b".repeat(64),
  adminToken = "d".repeat(64),
  memberId = "11111111-1111-4111-8111-111111111111",
  keyId = "22222222-2222-4222-8222-222222222222",
  staffId = "33333333-3333-4333-8333-333333333333",
  studentId = "44444444-4444-4444-8444-444444444444",
  invoiceId = "55555555-5555-4555-8555-555555555555",
  until = new Date("2026-12-03T20:00:00Z"),
  secret = Buffer.alloc(32, 7),
  origin = "http://127.0.0.1:3000";

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(closeLoopback));
});
const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

type Handler = (sql: string, values?: unknown[]) => unknown;
function fakePool(handler: Handler) {
  const release = vi.fn();
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    const value = await handler(sql, values);
    return value ?? { rows: [] };
  });
  return {
    pool: {
      connect: async () => ({ query, release }),
      query,
    } as unknown as Pool,
    query,
  };
}
const memberRow = (sql: string) =>
  sql.includes("p.kind='member'") || sql.includes("FROM workspaces w")
    ? { rows: [{ id: memberId }] }
    : undefined;
const entry = (over: Partial<AgentKeyEntry> = {}): AgentKeyEntry => ({
  id: keyId,
  name: "Laptop",
  createdAt: new Date("2026-12-01T00:00:00Z"),
  expiresAt: new Date("2026-12-31T00:00:00Z"),
  revokedAt: null,
  lastUsedAt: null,
  current: true,
  administratorUntil: null,
  canChange: false,
  administratorChanges: false,
  ...over,
});

const members: McpStores = {
  members: { session: vi.fn() },
  memberExport: { exportOwned: vi.fn() } as never,
};
const ready = <T>(value: T) => ({ kind: "ready" as const, value });
function adminStores(over: Partial<AdminMcpStores> = {}): AdminMcpStores {
  return {
    administration: {
      console: vi.fn(async () =>
        ready({
          members: [
            {
              id: studentId,
              displayName: "Invented Student",
              background: "explorer",
              goal: "everyday",
              joined: new Date("2026-11-01T00:00:00Z"),
              rateCents: 9000,
              thisMonth: null,
              lastMonth: null,
              coaching: null,
            },
            // A student with no name, rate or saved hours yet.
            {
              id: memberId,
              background: "explorer",
              goal: "everyday",
              joined: new Date("2026-11-02T00:00:00Z"),
            },
          ],
          months: { current: "2026-12", previous: "2026-11" },
          total: 1,
          page: 1,
          pageSize: 25,
          search: "",
          archived: false,
          awaiting: [
            {
              id: studentId,
              displayName: "Invented Student",
              month: "2026-11",
              periodStart: "2026-11-01",
              periodEnd: "2026-11-30",
              minutes: 90,
            },
          ],
          courses: [],
        }),
      ),
    },
    invoices: {
      adminOverview: vi.fn(async () =>
        ready({
          members: [],
          courses: [],
          invoices: [{ id: invoiceId, number: "INV-1" }],
          coachingPending: [
            { ownerId: studentId, month: "2026-11", displayName: null },
          ],
          summary: { all: 1 },
          openPlans: [],
        }),
      ),
      invoice: vi.fn(async () =>
        ready({
          id: invoiceId,
          ownerId: studentId,
          revision: 1,
          delivery: "sent",
          totalCents: 1000,
          paidCents: 0,
          refundedCents: 0,
          voidReason: null,
          overdueDays: null,
          document: {
            number: "INV-1",
            issuedOn: "2026-12-01",
            currency: "CAD",
            sample: true,
          },
          payments: [],
          service: null,
        }),
      ),
      coachingOverview: vi.fn(async () =>
        ready({
          ownerId: studentId,
          displayName: "Invented Student",
          month: "2026-12",
          overrides: [],
          months: [],
        }),
      ),
    } as never,
    coachingTerms: {
      forStudent: vi.fn(async () => ready({ hours: 10 })),
    } as never,
    agreedChanges: { forStudent: vi.fn(async () => ready([])) } as never,
    roles: {
      roles: vi.fn(async () =>
        ready({
          holders: [
            {
              emailHash: "f".repeat(64),
              roles: ["admin"],
              people: [
                { id: memberId, name: "Invented Owner" },
                { id: studentId, name: null },
              ],
              hint: "ow…@example.test",
              grantedAt: "2026-11-01",
              self: true,
            },
          ],
        }),
      ),
      changes: vi.fn(async () => ready({ entries: [], older: null })),
    } as never,
    pdf: vi.fn(async () => Buffer.from("%PDF-invented")),
    ...over,
  };
}
const call = async (
  stores: AdminMcpStores,
  name: string,
  args: Record<string, unknown> = {},
) => (await agentServer(members, stores, member, adminToken).call(name, args))!;

it("MCPADM-01 without an allowance the server has the student tools only", () => {
  const server = agentServer(members, adminStores(), member, undefined);
  expect(server.tools.map((t) => t.name)).toEqual(MCP_TOOL_NAMES);
  for (const name of ADMIN_TOOL_NAMES) expect(server.call(name, {})).toBeNull();
  expect(server.instructions).not.toContain("administrator");
});

it("MCPADM-02 with an allowance the administrator read tools are listed after the student tools, all read-only", () => {
  const server = agentServer(members, adminStores(), member, adminToken);
  expect(ADMIN_TOOL_NAMES).toEqual([
    "admin_list_students",
    "admin_get_student_coaching",
    "admin_list_billing_periods",
    "admin_list_invoices",
    "admin_get_invoice",
    "admin_get_invoice_pdf",
    "admin_list_roles",
    "admin_get_student_coaches",
    "admin_get_coaching_by_month",
    "admin_list_changes",
    "admin_list_support_inbox",
    "admin_list_my_support_requests",
    "admin_get_support_request",
    "admin_get_support_assignment_history",
    "admin_download_member_records",
    "admin_get_invoice_reconciliation",
    "admin_get_course_agreements",
    "admin_get_staff_capacity",
    "admin_get_delivery_cost",
    "admin_get_metrics",
    "admin_get_diagnostics",
    "admin_look_up_email",
    "admin_end_administrator_tools",
  ]);
  expect(server.tools.map((t) => t.name)).toEqual([
    ...MCP_TOOL_NAMES,
    ...ADMIN_TOOL_NAMES,
  ]);
  expect(
    server.tools
      .filter((t) => t.name !== "admin_end_administrator_tools")
      .every(
        (t) => t.annotations?.readOnlyHint && !t.annotations.destructiveHint,
      ),
  ).toBe(true);
  expect(server.instructions).toContain("administrator");
  expect(server.call("record_payment", {})).toBeNull();
});

it("MCPADM-02 each administrator tool calls its page's store method as the administrator", async () => {
  const stores = adminStores();
  const students = await call(stores, "admin_list_students", {
    page: 2,
    search: "Inv",
    archived: true,
  });
  expect(stores.administration!.console).toHaveBeenCalledWith(
    adminToken,
    undefined,
    { page: 2, search: "Inv", archived: true },
  );
  // Only the Students table's columns: no starting point or goal.
  expect(
    (students.structuredContent as { students: unknown[] }).students,
  ).toEqual([
    {
      studentReference: studentId,
      displayName: "Invented Student",
      joined: new Date("2026-11-01T00:00:00Z"),
      rateCents: 9000,
      thisMonth: null,
      lastMonth: null,
      earlier: null,
    },
    {
      studentReference: memberId,
      displayName: null,
      joined: new Date("2026-11-02T00:00:00Z"),
      rateCents: null,
      thisMonth: null,
      lastMonth: null,
      earlier: null,
    },
  ]);
  expect(students.structuredContent).toMatchObject({
    total: 1,
    page: 1,
    awaitingReview: [{ studentReference: studentId, minutes: 90 }],
  });

  const coaching = await call(stores, "admin_get_student_coaching", {
    studentReference: studentId,
    period: "2026-12",
  });
  expect(stores.invoices!.coachingOverview).toHaveBeenCalledWith(
    adminToken,
    "2026-12",
    studentId,
    undefined,
  );
  expect(stores.coachingTerms!.forStudent).toHaveBeenCalledWith(
    adminToken,
    studentId,
  );
  expect(coaching.structuredContent).toMatchObject({
    studentReference: studentId,
    displayName: "Invented Student",
    periodKey: "2026-12",
    terms: { hours: 10 },
    agreedChanges: [],
  });

  const invoices = await call(stores, "admin_list_invoices", {
    studentReference: studentId,
    view: "unpaid",
    page: 3,
  });
  expect(stores.invoices!.adminOverview).toHaveBeenCalledWith(
    adminToken,
    studentId,
    "unpaid",
    3,
  );
  expect(invoices.structuredContent).toMatchObject({
    invoices: [{ id: invoiceId }],
    summary: { all: 1 },
    hoursAwaitingReview: [{ studentReference: studentId, month: "2026-11" }],
  });
  await call(stores, "admin_list_invoices");
  expect(stores.invoices!.adminOverview).toHaveBeenLastCalledWith(
    adminToken,
    undefined,
    "all",
    1,
  );

  const invoice = await call(stores, "admin_get_invoice", { invoiceId });
  expect(stores.invoices!.invoice).toHaveBeenCalledWith(
    adminToken,
    invoiceId,
    true,
  );
  expect(invoice.structuredContent).toMatchObject({
    id: invoiceId,
    studentReference: studentId,
    delivery: "sent",
    state: "unpaid",
    // #955: no reminder tried, so nothing holds the next back.
    reminders: [],
    reminderAllowed: true,
    nextReminderOn: null,
  });
  // #955: a reminder sent on 2 Dec holds the next back until the 9th, but
  // only while the invoice is still one a reminder is sent for.
  const reminded = async (over: Record<string, unknown>) => {
    const read = (
      (await stores.invoices!.invoice(adminToken, invoiceId, true)) as {
        value: unknown;
      }
    ).value as Record<string, unknown>;
    vi.mocked(stores.invoices!.invoice).mockResolvedValueOnce({
      kind: "ready",
      value: {
        ...read,
        today: "2026-12-04",
        reminders: [
          { on: "2026-12-02", email: "s@example.invalid", outcome: "sent" },
        ],
        ...over,
      },
    } as never);
    return (await call(stores, "admin_get_invoice", { invoiceId }))
      .structuredContent as Record<string, unknown>;
  };
  expect(await reminded({})).toMatchObject({
    reminderAllowed: true,
    nextReminderOn: "2026-12-09",
    reminders: [{ on: "2026-12-02", outcome: "sent" }],
  });
  for (const over of [
    { paidCents: 1000 },
    { voidReason: "Wrong" },
    { delivery: "unconfirmed" },
    { ownerId: null },
    {
      reminders: [
        { on: "2026-12-02", email: "s@example.invalid", outcome: "sent" },
        { on: "2026-12-04", email: "s@example.invalid", outcome: null },
      ],
    },
  ])
    expect(await reminded(over)).toMatchObject({
      reminderAllowed: false,
      nextReminderOn: null,
    });

  const pdf = await call(stores, "admin_get_invoice_pdf", { invoiceId });
  expect(pdf.content[1]).toMatchObject({
    type: "resource",
    resource: { mimeType: "application/pdf" },
  });

  const roles = await call(stores, "admin_list_roles");
  expect(stores.roles!.roles).toHaveBeenCalledWith(adminToken);
  // Names and the masked hint the Roles page shows; never the email hash.
  expect(roles.structuredContent).toEqual({
    holders: [
      {
        // #932: a reference made from the fingerprint, never the fingerprint.
        holderReference: holderReference("f".repeat(64)),
        roles: ["admin"],
        people: ["Invented Owner", "Name needed"],
        emailHint: "ow…@example.test",
        grantedOn: "2026-11-01",
        you: true,
      },
    ],
  });
  expect(JSON.stringify(roles)).not.toContain("f".repeat(64));

  const changes = await call(stores, "admin_list_changes", { before: "abc" });
  expect(stores.roles!.changes).toHaveBeenCalledWith(adminToken, "abc");
  expect(changes.structuredContent).toEqual({ entries: [], older: null });
});

it("MCPADM-02 an administrator tool refuses bad arguments, a missing area and a store's refusal in plain words", async () => {
  const stores = adminStores();
  for (const [name, args] of [
    ["admin_list_students", { page: "2" }],
    ["admin_list_students", { ownerId: studentId }],
    ["admin_list_students", { search: "x".repeat(121) }],
    ["admin_get_student_coaching", {}],
    ["admin_get_student_coaching", { studentReference: 7 }],
    ["admin_list_invoices", { view: 7 }],
    ["admin_get_invoice", {}],
    ["admin_get_invoice_pdf", { invoiceId: 7 }],
    ["admin_list_roles", { x: 1 }],
    ["admin_list_changes", { before: 7 }],
  ] as const) {
    const result = await call(stores, name, args);
    expect(result.isError, name).toBe(true);
    expect(result.content[0]).toMatchObject({
      text: "That request isn't valid. Check the arguments and try again.",
    });
  }
  const none: AdminMcpStores = {};
  for (const [name, args] of [
    ["admin_list_students", {}],
    ["admin_get_student_coaching", { studentReference: studentId }],
    ["admin_list_invoices", {}],
    ["admin_get_invoice", { invoiceId }],
    ["admin_get_invoice_pdf", { invoiceId }],
    ["admin_list_roles", {}],
    ["admin_list_changes", {}],
  ] as const)
    expect((await call(none, name, args)).content[0]).toMatchObject({
      text: "This isn't set up on this site.",
    });
  const denied = async () => ({ kind: "denied" as const });
  const refusing = adminStores({
    administration: { console: denied },
    invoices: {
      adminOverview: denied,
      invoice: async () => ({ kind: "not-found" as const }),
      coachingOverview: denied,
    } as never,
    roles: {
      roles: async () => ({ kind: "unavailable" as const }),
      changes: async () => ({ kind: "invalid" as const }),
    } as never,
  });
  const said = async (name: string, args = {}) =>
    (await call(refusing, name, args)).content[0];
  const ended = {
    text: "Administrator tools aren't allowed for this key right now. An administrator can allow them on Agent access while administration is open.",
  };
  expect(await said("admin_list_students")).toMatchObject(ended);
  // With a student named, the stores' one refusal may mean either thing.
  const either = {
    text: "This can't be read. Either administrator tools are no longer allowed for this key, or that student's account is no longer active.",
  };
  expect(
    await said("admin_get_student_coaching", { studentReference: studentId }),
  ).toMatchObject(either);
  expect(await said("admin_list_invoices")).toMatchObject(ended);
  expect(
    await said("admin_list_invoices", { studentReference: studentId }),
  ).toMatchObject(either);
  expect(await said("admin_get_invoice", { invoiceId })).toMatchObject({
    text: "Nothing was found with that reference.",
  });
  expect(await said("admin_get_invoice_pdf", { invoiceId })).toMatchObject({
    text: "Nothing was found with that reference.",
  });
  expect(await said("admin_list_roles")).toMatchObject({
    text: "This can't be read right now. Try again shortly.",
  });
  expect(await said("admin_list_changes")).toMatchObject({
    text: "That request isn't valid. Check the arguments and try again.",
  });
  // An invoice whose student is gone and has no payment record still reads.
  const bare = adminStores({
    invoices: {
      invoice: async () =>
        ready({
          id: invoiceId,
          totalCents: 1000,
          paidCents: 1000,
          voidReason: null,
          document: { number: "INV-2", issuedOn: "2026-12-01" },
        }),
    } as never,
  });
  expect(
    (await call(bare, "admin_get_invoice", { invoiceId })).structuredContent,
  ).toMatchObject({ studentReference: null, payments: [], state: "paid" });
  // A store that throws is unavailable, not a crash.
  const broken = adminStores({
    administration: {
      console: async () => {
        throw Error("down");
      },
    },
  });
  expect((await call(broken, "admin_list_students")).content[0]).toMatchObject({
    text: "This can't be read right now. Try again shortly.",
  });
  // The PDF builder is the invoice page's unless a test replaces it.
  const real = adminStores({ pdf: undefined });
  const built = await call(real, "admin_get_invoice_pdf", { invoiceId });
  // The invented invoice is too bare for a real PDF; either way it answers.
  expect(built.content[0]!.type).toBe("text");
});

it("MCPADM-02 MCPADM-04 allowing needs this browser's own administrator session and one of the member's working keys", async () => {
  let session: { staffId: string; until: Date } | undefined = undefined;
  let key: { name: string } | undefined = { name: "Laptop" };
  const { pool, query } = fakePool((sql) => {
    if (sql.includes("FROM administrator_sessions a"))
      return { rows: session ? [session] : [] };
    if (sql.startsWith('SELECT k.can_change AS "canChange" FROM agent_keys k'))
      return { rows: key ? [key] : [] };
    return memberRow(sql);
  });
  const store = agentKeyStore(pool, secret);
  // Refused before anything is read.
  expect(await store.allowAdministrator(member, staff, "nope")).toEqual({
    kind: "invalid",
  });
  expect(await store.allowAdministrator(member, "nope", keyId)).toEqual({
    kind: "no-administration",
  });
  expect(await store.allowAdministrator("nope", staff, keyId)).toEqual({
    kind: "denied",
  });
  expect(query).not.toHaveBeenCalled();

  // No administration open in this browser: nothing is written.
  expect(await store.allowAdministrator(member, staff, keyId)).toEqual({
    kind: "no-administration",
  });
  expect(
    query.mock.calls.some(([sql]) => sql.includes("INSERT INTO agent_key")),
  ).toBe(false);
  const looked = query.mock.calls.find(([sql]) =>
    sql.includes("FROM administrator_sessions a"),
  )!;
  // The administrator's credential, this member, and this browser's session.
  expect(looked[1]).toEqual([hash(staff), memberId, cookieHash(member)]);
  expect(looked[0]).toContain("authorized_staff_profiles");

  session = { staffId, until };
  key = undefined;
  expect(await store.allowAdministrator(member, staff, keyId)).toEqual({
    kind: "not-found",
  });
  key = { name: "Laptop" };
  query.mockClear();
  expect(await store.allowAdministrator(member, staff, keyId)).toEqual({
    kind: "ready",
  });
  const sqls = query.mock.calls.map(([sql]) => sql as string);
  const allowed = query.mock.calls.find(([sql]) =>
    sql.includes("INSERT INTO agent_key_administration("),
  )!;
  expect(allowed[1]).toEqual([keyId, staffId, false]);
  // AC5: Change history gets the latest end, and never the key's name.
  const logged = query.mock.calls.find(([sql]) =>
    sql.includes("INSERT INTO agent_key_administration_events"),
  )!;
  expect(logged[1]).toEqual([staffId, "allowed", until, false]);
  expect(sqls.at(-1)).toBe("COMMIT");
});

it("MCPADM-03 End now ends only the member's own allowance, records it, and is forgotten at once", async () => {
  const keyHash = cookieHash(`dne_agent_${"c".repeat(64)}`);
  let live = true;
  const { pool, query } = fakePool((sql) => {
    if (sql.startsWith("UPDATE agent_key_administration g SET ended_at"))
      return {
        rows: live ? [{ staffId, keyHash }] : [],
      };
    if (sql.startsWith("UPDATE agent_keys k SET last_used_at"))
      return {
        rows: [
          { id: keyId, account: "e".repeat(64), administrator: "9".repeat(64) },
        ],
      };
    return memberRow(sql);
  });
  const store = agentKeyStore(pool, secret);
  expect(await store.endAdministrator(member, 7)).toEqual({ kind: "invalid" });
  const opened = await store.open(`dne_agent_${"c".repeat(64)}`);
  if (opened.kind !== "ready" || !opened.administratorToken)
    throw Error("No administrator value");
  expect(hash(opened.administratorToken)).toBe("9".repeat(64));
  expect(await store.endAdministrator(member, keyId)).toEqual({
    kind: "ready",
  });
  const ended = query.mock.calls.find(([sql]) =>
    sql.startsWith("UPDATE agent_key_administration g SET ended_at"),
  )!;
  expect(ended[1]).toEqual([keyId, memberId]);
  expect(
    query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO agent_key_administration_events"),
    )![1],
  ).toEqual([staffId, "ended", null, false]);
  // The stores no longer find the administrator by the key's value.
  expect(hash(opened.administratorToken)).toBe(
    cookieHash(opened.administratorToken),
  );
  // Ending again, or ending someone else's, changes and records nothing.
  live = false;
  query.mockClear();
  expect(await store.endAdministrator(member, keyId)).toEqual({
    kind: "ready",
  });
  expect(query.mock.calls.some(([sql]) => sql.includes("_events"))).toBe(false);
});

it("MCPADM-01 MCPADM-03 a key opens the administrator's session only while its allowance is live", async () => {
  const key = `dne_agent_${"c".repeat(64)}`;
  let administrator: string | null = null;
  const { pool, query } = fakePool((sql) =>
    sql.startsWith("UPDATE agent_keys k SET last_used_at")
      ? { rows: [{ id: keyId, account: "e".repeat(64), administrator }] }
      : memberRow(sql),
  );
  const store = agentKeyStore(pool, secret);
  const plain = await store.open(key);
  if (plain.kind !== "ready") throw Error("Key did not open");
  expect(plain.administratorToken).toBeUndefined();
  // The check is in the one statement that validates the key, every time.
  const sql = query.mock.calls[0]![0] as string;
  expect(sql).toContain("agent_key_administration g");
  expect(sql).toContain("g.ended_at IS NULL");
  expect(sql).toContain("a.revoked_at IS NULL");
  expect(sql).toContain("a.expires_at>clock_timestamp()");
  expect(sql).toContain("a.member_id=p.id");

  administrator = "9".repeat(64);
  const allowed = await store.open(key);
  if (allowed.kind !== "ready" || !allowed.administratorToken)
    throw Error("No administrator value");
  const value = allowed.administratorToken;
  // Not the key, its fingerprint, the student value or the staff credential.
  expect(value).toMatch(/^[a-f0-9]{64}$/);
  expect([key.slice(10), cookieHash(key), allowed.token, staff]).not.toContain(
    value,
  );
  expect(hash(value)).toBe("9".repeat(64));
  expect(hash(allowed.token)).toBe("e".repeat(64));

  // Once the allowance is gone the next call forgets the administrator.
  administrator = null;
  expect((await store.open(key)).kind).toBe("ready");
  expect(hash(value)).toBe(cookieHash(value));
});

it("MCPADM-02 the list says whether this browser has administration open and which keys are allowed", async () => {
  const { pool, query } = fakePool((sql) => {
    if (sql.includes("FROM administrator_sessions a"))
      return { rows: [{ staffId, until }] };
    if (sql.startsWith("SELECT k.id"))
      return { rows: [entry({ administratorUntil: until })] };
    return memberRow(sql);
  });
  const store = agentKeyStore(pool, secret);
  expect(await store.list(member, staff)).toEqual({
    kind: "ready",
    value: [entry({ administratorUntil: until })],
    changes: [],
    administration: until,
  });
  query.mockClear();
  // A student's browser never asks about administration.
  expect(await store.list(member)).toMatchObject({ administration: null });
  expect(await store.list(member, "not-a-credential")).toMatchObject({
    administration: null,
  });
  expect(
    query.mock.calls.some(([sql]) =>
      sql.includes("FROM administrator_sessions a"),
    ),
  ).toBe(false);
});

it("MCPADM-02 Agent access offers administrator tools only while administration is open, says when they end and links the terms", () => {
  const closed = text(agentKeysPage([entry()], "csrf", origin));
  expect(closed).not.toContain("dministrator tools");
  const open = agentKeysPage(
    [entry()],
    "csrf",
    origin,
    undefined,
    undefined,
    until,
  );
  expect(text(open)).toContain("Administrator tools");
  expect(text(open)).toContain(
    "An agent using an allowed key can read every student's records",
  );
  expect(open).toContain('<a href="/terms">');
  expect(open).toContain(`action="/account/agent-keys/${keyId}/administrator"`);
  expect(text(open)).toContain("Allow administrator tools for Laptop");
  const allowed = agentKeysPage(
    [entry({ administratorUntil: until })],
    "csrf",
    origin,
    undefined,
    undefined,
    until,
  );
  expect(text(allowed)).toContain("Administrator tools are allowed until");
  expect(allowed).toContain(
    `action="/account/agent-keys/${keyId}/administrator/end"`,
  );
  expect(text(allowed)).toContain("End administrator tools for Laptop");
  // Ending stays possible after administration closed in this browser.
  const later = agentKeysPage(
    [entry({ administratorUntil: until })],
    "csrf",
    origin,
  );
  expect(text(later)).toContain("End administrator tools for Laptop");
  // An ended key offers neither.
  const ended = agentKeysPage(
    [entry({ current: false, revokedAt: until })],
    "csrf",
    origin,
    undefined,
    undefined,
    until,
  );
  expect(text(ended)).not.toContain("Allow administrator tools for");
});

async function site(keys: Partial<AgentKeys>) {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((_req, res, next) => {
    res.locals.token = member;
    res.locals.csrf = "csrf";
    next();
  });
  mountAgentKeys(app, keys as AgentKeys, { origin });
  const server = await listenLoopback(app);
  servers.push(server);
  return request(server);
}

it("MCPADM-02 MCPADM-04 the allow and end forms pass this browser's administrator cookie and say what happened", async () => {
  const kinds: string[] = [];
  const keys = {
    list: vi.fn(async () => ({
      kind: "ready" as const,
      value: [entry()],
      administration: until,
    })),
    allowAdministrator: vi.fn(async () => ({ kind: kinds.shift()! })),
    endAdministrator: vi.fn(async () => ({ kind: kinds.shift()! })),
  } as unknown as AgentKeys;
  const agent = await site(keys);
  const allow = `/account/agent-keys/${keyId}/administrator`;
  const cookie = `${STAFF_COOKIE}=${staff}`;

  // The page reads administration from this browser's cookie.
  const shown = await agent.get("/account/agent-keys").set("Cookie", cookie);
  expect(keys.list).toHaveBeenCalledWith(member, staff);
  expect(text(shown.text)).toContain("Allow administrator tools for Laptop");
  await agent.get("/account/agent-keys");
  expect(keys.list).toHaveBeenLastCalledWith(member, undefined);

  kinds.push("ready");
  const done = await agent
    .post(allow)
    .type("form")
    .set("Cookie", cookie)
    .send({ csrf: "csrf" });
  expect(done.status).toBe(303);
  expect(done.headers.location).toBe("/account/agent-keys");
  expect(keys.allowAdministrator).toHaveBeenCalledWith(
    member,
    staff,
    keyId,
    false,
  );

  // No administrator cookie: the store is asked with nothing, and refuses.
  kinds.push("no-administration");
  const none = await agent.post(allow).type("form").send({ csrf: "csrf" });
  expect(none.status).toBe(403);
  expect(keys.allowAdministrator).toHaveBeenLastCalledWith(
    member,
    "",
    keyId,
    false,
  );
  expect(text(none.text)).toContain("Enter administration first");
  expect(text(none.text)).toContain("Nothing changed");

  kinds.push("not-found", "invalid", "unavailable", "denied");
  expect(
    (await agent.post(allow).type("form").set("Cookie", cookie).send({}))
      .status,
  ).toBe(400);
  expect(
    (await agent.post(allow).type("form").set("Cookie", cookie).send({}))
      .status,
  ).toBe(400);
  expect(
    (await agent.post(allow).type("form").set("Cookie", cookie).send({}))
      .status,
  ).toBe(503);
  const out = await agent
    .post(allow)
    .type("form")
    .set("Cookie", cookie)
    .send({});
  expect([out.status, out.headers.location]).toEqual([303, "/"]);
  // Extra fields or a query are refused before the store.
  const calls = vi.mocked(keys.allowAdministrator).mock.calls.length;
  expect((await agent.post(`${allow}?x=1`).type("form").send({})).status).toBe(
    400,
  );
  expect(
    (await agent.post(allow).type("form").send({ extra: "1" })).status,
  ).toBe(400);
  expect(keys.allowAdministrator).toHaveBeenCalledTimes(calls);

  kinds.push("ready", "denied", "unavailable");
  const end = `${allow}/end`;
  const ended = await agent.post(end).type("form").send({ csrf: "csrf" });
  expect([ended.status, ended.headers.location]).toEqual([
    303,
    "/account/agent-keys",
  ]);
  expect(keys.endAdministrator).toHaveBeenCalledWith(member, keyId);
  expect((await agent.post(end).type("form").send({})).headers.location).toBe(
    "/",
  );
  expect((await agent.post(end).type("form").send({})).status).toBe(503);
  expect((await agent.post(end).type("form").send({ x: "1" })).status).toBe(
    400,
  );
});

it("MCPADM-05 unknown keys from one address are answered before the database after 30 refusals in a minute", async () => {
  let now = 0;
  const limiter = refusalLimiter(2, () => now);
  expect(limiter.blocked("a")).toBe(0);
  limiter.refused("a");
  limiter.refused("a");
  expect(limiter.blocked("a")).toBe(60);
  expect(limiter.blocked("b")).toBe(0);
  now = 59_001;
  expect(limiter.blocked("a")).toBe(1);
  now = 60_000;
  expect(limiter.blocked("a")).toBe(0);
  // A key that opened lately is let through a block; an old one isn't.
  expect(limiter.known("k")).toBe(false);
  limiter.opened("k");
  expect(limiter.known("k")).toBe(true);
  now += 10 * 60_000;
  expect(limiter.known("k")).toBe(false);
  // Only so many addresses are remembered; the oldest is let go.
  const many = refusalLimiter(1, () => 0);
  for (let i = 0; i <= 10_000; i++) many.refused(`address-${i}`);
  expect(many.blocked("address-0")).toBe(0);
  expect(many.blocked("address-10000")).toBe(60);
  for (let i = 0; i <= 10_000; i++) many.opened(`key-${i}`);
  expect(many.known("key-0")).toBe(false);
  expect(many.known("key-10000")).toBe(true);

  const open = vi.fn(async (key: unknown) =>
    key === "good"
      ? { kind: "ready" as const, token: member, keyId, canChange: false }
      : { kind: "denied" as const },
  );
  const app = express();
  mountMcp(app, {
    keys: { open } as unknown as AgentKeys,
    origin,
    stores: members,
    refusalsPerMinute: 2,
  });
  const server = await listenLoopback(app);
  servers.push(server);
  const post = (key: string) =>
    request(server)
      .post("/mcp")
      .set("Authorization", `Bearer ${key}`)
      .send({ jsonrpc: "2.0", id: 1, method: "ping" });
  // A value that isn't shaped like a key is refused without counting.
  for (let i = 0; i < 3; i++) expect((await post("bad")).status).toBe(401);
  const bad = `dne_agent_${"0".repeat(64)}`;
  expect((await post(bad)).status).toBe(401);
  expect((await post(bad)).status).toBe(401);
  const slowed = await post(bad);
  expect(slowed.status).toBe(429);
  expect(Number(slowed.headers["retry-after"])).toBeGreaterThan(0);
  expect(open).toHaveBeenCalledTimes(5);
  // A key not seen working lately waits with the address.
  expect((await post("good")).status).toBe(429);
  expect(open).toHaveBeenCalledTimes(5);
});

it("MCPADM-02 the endpoint hands the administrator value to the tools only when the key check returned one", async () => {
  const console = vi.fn(async () => ({ kind: "denied" as const }));
  const endAdministrator = vi.fn(async () => ({ kind: "ready" as const }));
  let administratorToken: string | undefined = undefined;
  const app = express();
  mountMcp(app, {
    keys: {
      open: async () => ({
        kind: "ready" as const,
        token: member,
        keyId,
        administratorToken,
      }),
      endAdministrator,
    } as unknown as AgentKeys,
    origin,
    stores: { ...members, admin: { administration: { console } } },
  });
  const server = await listenLoopback(app);
  servers.push(server);
  const rpc = (method: string, params?: unknown) =>
    request(server)
      .post("/mcp")
      .set("Authorization", "Bearer x")
      .send({ jsonrpc: "2.0", id: 1, method, params });
  const names = async () =>
    ((await rpc("tools/list")).body.result.tools as { name: string }[]).map(
      (t) => t.name,
    );
  expect(await names()).toEqual(MCP_TOOL_NAMES);
  const unknown = await rpc("tools/call", {
    name: "admin_list_students",
    arguments: {},
  });
  expect(unknown.body.error.code).toBe(-32602);
  expect(console).not.toHaveBeenCalled();

  administratorToken = adminToken;
  expect(await names()).toEqual([...MCP_TOOL_NAMES, ...ADMIN_TOOL_NAMES]);
  // #949 MCPEND-01: the end tool ends this key's allowance, as its owner.
  const ended = await rpc("tools/call", {
    name: "admin_end_administrator_tools",
    arguments: {},
  });
  expect(ended.body.result.structuredContent).toEqual({ ended: true });
  expect(endAdministrator).toHaveBeenCalledTimes(1);
  expect(endAdministrator).toHaveBeenCalledWith(member, keyId);
  await rpc("tools/call", { name: "admin_list_students", arguments: {} });
  expect(console).toHaveBeenCalledWith(adminToken, undefined, {
    page: undefined,
    search: undefined,
    archived: undefined,
  });
});

it("MCPADM-05 a key that was working is not locked out by someone else's refused keys from the same address", async () => {
  const working = `dne_agent_${"1".repeat(64)}`;
  const open = vi.fn(async (key: unknown) =>
    key === working
      ? { kind: "ready" as const, token: member, keyId, canChange: false }
      : { kind: "denied" as const },
  );
  const app = express();
  mountMcp(app, {
    keys: { open } as unknown as AgentKeys,
    origin,
    stores: members,
    refusalsPerMinute: 1,
  });
  const server = await listenLoopback(app);
  servers.push(server);
  const post = (key: string) =>
    request(server)
      .post("/mcp")
      .set("Authorization", `Bearer ${key}`)
      .send({ jsonrpc: "2.0", id: 1, method: "ping" });
  expect((await post(working)).status).toBe(200);
  expect((await post(`dne_agent_${"0".repeat(64)}`)).status).toBe(401);
  expect((await post(`dne_agent_${"2".repeat(64)}`)).status).toBe(429);
  expect((await post(working)).status).toBe(200);
});

it("MCPADM-03 revoking a key with administrator tools allowed ends and records that too", async () => {
  const { pool, query } = fakePool((sql) => {
    if (sql.startsWith("UPDATE agent_keys SET revoked_at"))
      return { rows: [{ key_hash: "f".repeat(64) }] };
    if (sql.startsWith("UPDATE agent_key_administration g SET ended_at"))
      return { rows: [{ staffId, keyHash: "f".repeat(64) }] };
    return memberRow(sql);
  });
  expect(await agentKeyStore(pool, secret).revoke(member, keyId)).toEqual({
    kind: "ready",
  });
  expect(
    query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO agent_key_administration_events"),
    )![1],
  ).toEqual([staffId, "ended", null, false]);
});

it("AC5 Change history says when a key was allowed administrator tools and when that was ended", () => {
  const base: ChangeEntry = {
    source: "agent",
    action: "allowed",
    at: until,
    actorFound: true,
    actorName: "Invented Owner",
    personFound: false,
    personName: null,
    holderFound: false,
    holderName: null,
    role: null,
    month: null,
    amountCents: null,
    reason: "until 2026-12-03 20:00 <UTC>",
  };
  expect(changeText(base)).toBe(
    "Invented Owner allowed one of their agent keys to use administrator tools, until 2026-12-03 20:00 &lt;UTC&gt;.",
  );
  expect(changeText({ ...base, action: "ended", reason: null })).toBe(
    "Invented Owner ended administrator tools for one of their agent keys.",
  );
  expect(changeText({ ...base, actorFound: false })).toContain(
    "A former administrator allowed",
  );
});

it("MCPADM-06 the terms say an administrator's agent may send student records to the AI service that administrator uses", () => {
  expect(text(termsPage())).toContain(
    "An administrator may use an AI agent to read student records here. What that agent reads is sent to the AI service the administrator uses.",
  );
});

it("MCPEND-01 MCPEND-03 an allowed key ends its own administrator tools in one call, and the tool exists only under an allowance", async () => {
  const end = vi.fn(async () => ({ kind: "ready" as const }));
  const stores = adminStores({ allowance: { end } });
  const server = agentServer(members, stores, member, adminToken);
  const listed = server.tools.find(
    (t) => t.name === "admin_end_administrator_tools",
  )!;
  expect(listed.title).toBe("End administrator tools for this key");
  // It narrows what the key can do: not read-only, not destructive.
  expect(listed.annotations).toMatchObject({
    readOnlyHint: false,
    destructiveHint: false,
  });
  expect(listed.description).toContain("browser");
  const ended = await call(stores, "admin_end_administrator_tools");
  expect(ended.isError).toBeUndefined();
  expect(ended.structuredContent).toEqual({ ended: true });
  expect(end).toHaveBeenCalledTimes(1);
  expect(end).toHaveBeenCalledWith();
  // Arguments are refused before anything ends.
  expect(
    (await call(stores, "admin_end_administrator_tools", { x: 1 })).isError,
  ).toBe(true);
  expect(end).toHaveBeenCalledTimes(1);
  // A store that can't answer is never reported as ended.
  for (const kind of ["denied", "unavailable", "invalid"] as const) {
    end.mockResolvedValueOnce({ kind } as never);
    const failed = await call(stores, "admin_end_administrator_tools");
    expect(failed.isError, kind).toBe(true);
    expect(failed.structuredContent).toBeUndefined();
  }
  end.mockRejectedValueOnce(new Error("down"));
  expect((await call(stores, "admin_end_administrator_tools")).isError).toBe(
    true,
  );
  expect(
    (await call(adminStores(), "admin_end_administrator_tools")).isError,
  ).toBe(true);
  // MCPEND-03: without an allowance there is no such tool.
  expect(
    agentServer(members, stores, member, undefined).call(
      "admin_end_administrator_tools",
      {},
    ),
  ).toBeNull();
});
