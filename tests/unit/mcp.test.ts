import type { Server } from "node:http";
import express from "express";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentKeys } from "../../src/agent-keys.ts";
import {
  answer,
  LEGACY_VERSIONS,
  MODERN_VERSION,
  type McpServer,
} from "../../src/mcp-protocol.ts";
import { callLimiter, mountMcp } from "../../src/mcp-routes.ts";
import {
  MCP_TOOL_NAMES,
  studentServer,
  type McpStores,
} from "../../src/mcp-tools.ts";
import type { StoredInvoice } from "../../src/simple-invoice-store.ts";
import { closeLoopback, listenLoopback } from "../support/loopback-server.ts";

// #916 MCP-01..05, MCP-08: the protocol, the tools and the endpoint, with
// invented stores. tests/integration/mcp.test.ts runs them on the real ones.
const token = "d".repeat(64),
  key = `dne_agent_${"c".repeat(64)}`,
  keyId = "22222222-2222-4222-8222-222222222222",
  invoiceId = "33333333-3333-4333-8333-333333333333",
  origin = "http://127.0.0.1:3000";

const server: McpServer = {
  info: { name: "invented", title: "Invented", version: "1" },
  instructions: "Invented instructions.",
  tools: [],
  call: (name, args) =>
    name === "echo"
      ? Promise.resolve({ content: [{ type: "text", text: String(args.say) }] })
      : name === "broken"
        ? Promise.reject(Error("broken"))
        : null,
};
const meta = (
  version: unknown = MODERN_VERSION,
  capabilities: unknown = {},
) => ({
  _meta: {
    "io.modelcontextprotocol/protocolVersion": version,
    "io.modelcontextprotocol/clientCapabilities": capabilities,
  },
});
const ask = (
  method: unknown,
  params?: unknown,
  headers: Parameters<typeof answer>[1] = {},
  id: unknown = 1,
) =>
  answer(
    { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) },
    headers,
    server,
  );
const code = (reply: Awaited<ReturnType<typeof answer>>) =>
  (reply.body!.error as { code: number }).code;

it("MCP protocol: anything that isn't one well-formed request is refused or only accepted", async () => {
  for (const bad of [
    null,
    "text",
    [],
    [{ jsonrpc: "2.0", id: 1, method: "ping" }],
    { id: 1, method: "ping" },
  ]) {
    const reply = await answer(bad, {}, server);
    expect(reply.status).toBe(400);
    expect(code(reply)).toBe(-32600);
    expect(reply.body!.id).toBeNull();
  }
  // No method: a client's reply is accepted and ignored; anything else isn't.
  expect(
    await answer({ jsonrpc: "2.0", id: 1, result: {} }, {}, server),
  ).toEqual({ status: 202 });
  expect(
    await answer({ jsonrpc: "2.0", id: 1, error: {} }, {}, server),
  ).toEqual({ status: 202 });
  const noMethod = await answer({ jsonrpc: "2.0", id: "a" }, {}, server);
  expect(noMethod.status).toBe(400);
  expect(noMethod.body!.id).toBe("a");
  // A notification gets no reply body.
  expect(
    await answer(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      {},
      server,
    ),
  ).toEqual({ status: 202 });
  expect(code(await ask("ping", undefined, {}, {}))).toBe(-32600);
  expect(code(await ask("ping", []))).toBe(-32602);
  expect(code(await ask("ping", { _meta: "x" }))).toBe(-32602);
});

it("MCP protocol: earlier clients start with initialize and get plain results", async () => {
  for (const version of LEGACY_VERSIONS)
    expect(
      (await ask("initialize", { protocolVersion: version })).body!.result,
    ).toMatchObject({
      protocolVersion: version,
      capabilities: { tools: {} },
      serverInfo: server.info,
      instructions: server.instructions,
    });
  // An unknown or absent version gets the newest earlier one this server has.
  for (const params of [
    { protocolVersion: "1999-01-01" },
    { protocolVersion: MODERN_VERSION },
    undefined,
  ])
    expect(
      (
        (await ask("initialize", params)).body!.result as {
          protocolVersion: string;
        }
      ).protocolVersion,
    ).toBe(LEGACY_VERSIONS[0]);
  expect((await ask("ping")).body).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: {},
  });
  expect(
    (await ask("tools/list", undefined, { version: LEGACY_VERSIONS[1] })).body!
      .result,
  ).toEqual({ tools: [] });
  const unsupported = await ask("tools/list", undefined, {
    version: "1999-01-01",
  });
  expect(unsupported.status).toBe(400);
  expect(code(unsupported)).toBe(-32600);
  // The stateless revision's header needs the stateless revision's body.
  expect(
    (await ask("tools/list", undefined, { version: MODERN_VERSION })).status,
  ).toBe(400);
  // An unknown method is an ordinary error reply, not "start again".
  const unknown = await ask("resources/list");
  expect(unknown.status).toBe(200);
  expect(code(unknown)).toBe(-32601);
});

it("MCP protocol: the stateless revision carries its version in every request", async () => {
  const discovered = await ask("server/discover", meta());
  expect(discovered.status).toBe(200);
  expect(discovered.body!.result).toMatchObject({
    resultType: "complete",
    supportedVersions: [MODERN_VERSION, ...LEGACY_VERSIONS],
    capabilities: { tools: {} },
    _meta: { "io.modelcontextprotocol/serverInfo": server.info },
    cacheScope: "public",
  });
  expect(
    (
      await ask("tools/list", meta(), {
        version: MODERN_VERSION,
        method: "tools/list",
      })
    ).body!.result,
  ).toEqual({
    resultType: "complete",
    tools: [],
    ttlMs: 300000,
    cacheScope: "public",
  });
  expect((await ask("ping", meta())).body!.result).toEqual({
    resultType: "complete",
  });

  const other = await ask("tools/list", meta("2030-01-01"));
  expect(other.status).toBe(400);
  expect(other.body!.error).toEqual({
    code: -32022,
    message: "Unsupported protocol version",
    data: {
      supported: [MODERN_VERSION, ...LEGACY_VERSIONS],
      requested: "2030-01-01",
    },
  });
  const noCapabilities = await ask("tools/list", meta(MODERN_VERSION, null));
  expect(noCapabilities.status).toBe(400);
  expect(code(noCapabilities)).toBe(-32602);
  // Headers that disagree with the body are refused.
  for (const headers of [
    { version: LEGACY_VERSIONS[0] },
    { method: "tools/call" },
  ])
    expect(code(await ask("tools/list", meta(), headers))).toBe(-32020);
  const call = { name: "echo", arguments: { say: "héllo" }, ...meta() };
  expect(code(await ask("tools/call", call, { name: "other" }))).toBe(-32020);
  for (const name of [
    "echo",
    `=?base64?${Buffer.from("echo").toString("base64")}?=`,
  ])
    expect((await ask("tools/call", call, { name })).body!.result).toEqual({
      resultType: "complete",
      content: [{ type: "text", text: "héllo" }],
    });
  // initialize belongs to the earlier way only.
  for (const method of ["initialize", "resources/list"]) {
    const missing = await ask(method, meta());
    expect(missing.status).toBe(404);
    expect(code(missing)).toBe(-32601);
  }
});

it("MCP protocol: a tool call names a known tool with an object of arguments", async () => {
  expect(
    (await ask("tools/call", { name: "echo", arguments: { say: "hi" } })).body!
      .result,
  ).toEqual({
    content: [{ type: "text", text: "hi" }],
  });
  expect((await ask("tools/call", { name: "echo" })).body!.result).toEqual({
    content: [{ type: "text", text: "undefined" }],
  });
  for (const params of [{ name: 7 }, { name: "echo", arguments: [] }, {}])
    expect(code(await ask("tools/call", params))).toBe(-32602);
  const unknown = await ask("tools/call", { name: "admin_refund" });
  expect(unknown.body!.error).toEqual({
    code: -32602,
    message: "Unknown tool: admin_refund",
  });
  const broken = await ask("tools/call", { name: "broken" });
  expect(broken.status).toBe(500);
  expect(code(broken)).toBe(-32603);
});

const invoice = (over: Partial<StoredInvoice> = {}): StoredInvoice => ({
  id: invoiceId,
  document: {
    number: "DNE-2026-0001",
    issuedOn: "2026-12-01",
    dueOn: "2026-12-15",
    issuer: "Invented issuer",
    billedTo: "Invented student",
    lines: [{ description: "Coaching services", amountCents: 42000 }],
    billing: { kind: "one_time" },
    currency: "CAD",
    taxCents: 0,
    paidCents: 0,
    instructions: "Sample only.",
    sample: true,
  },
  totalCents: 42000,
  paidCents: 0,
  revision: 1,
  voidReason: null,
  delivery: "sent",
  ...over,
});
function stores(over: Partial<McpStores> = {}): McpStores {
  return {
    members: {
      session: vi.fn().mockResolvedValue({
        kind: "active",
        expiresAt: new Date(),
        learner: {
          id: "11111111-1111-4111-8111-111111111111",
          displayName: "Invented Student Sam",
          background: "explorer",
          goal: "everyday",
        },
      }),
    },
    billingProfiles: {
      suggest: vi.fn().mockResolvedValue({
        kind: "ready",
        value: { name: "Sam", email: "sam@example.invalid", revision: 0 },
      }),
    },
    invoices: {
      overview: vi.fn().mockResolvedValue({
        kind: "ready",
        value: {
          invoices: [
            invoice(),
            invoice({
              paidCents: 42000,
              refundedCents: 100,
              overdueDays: 3,
              document: { ...invoice().document, dueOn: undefined },
            }),
            invoice({ voidReason: "Issued by mistake" }),
          ],
          plans: [
            {
              id: "p1",
              ownerId: "x",
              terms: { cadence: "one_time" },
              state: "offered",
              revision: 1,
              nextCycle: 0,
            },
            {
              id: "p2",
              ownerId: "x",
              terms: { cadence: "monthly" },
              state: "withdrawn",
              endReason: "Replaced",
              revision: 2,
              nextCycle: 0,
            },
          ],
          today: "2026-12-02",
          unavailable: { p1: ["course-a"] },
        },
      }),
      invoice: vi.fn().mockResolvedValue({
        kind: "ready",
        value: invoice({
          payments: [
            {
              id: "pay-1",
              kind: "receipt",
              amountCents: 100,
              on: "2026-12-02",
              evidence: "staff note",
              verification: "manual_unverified",
              reverseReason: "staff only",
              recordedBy: "Staff account 1234",
              reversedOn: "2026-12-03",
            },
            {
              kind: "refund",
              amountCents: 50,
              on: "2026-12-04",
              evidence: null,
              verification: "manual_unverified",
            },
          ],
        }),
      }),
      coachingOverview: vi.fn().mockResolvedValue({
        kind: "ready",
        value: {
          ownerId: "11111111-1111-4111-8111-111111111111",
          month: "2026-11-15",
          period: {
            key: "2026-11-15",
            start: "2026-11-15",
            end: "2026-11-28",
            days: 14,
          },
          entry: { minutes: 210, state: "draft" },
          rate: {
            id: "r",
            effectiveMonth: "2026-11",
            cents: 12000,
            version: 1,
          },
          rates: [],
          billingItem: "Coaching services",
          archived: false,
          months: [{ month: "2026-11-15", state: "draft", minutes: 210 }],
          overrides: [
            {
              previousMinutes: 200,
              minutes: 210,
              reason: "Agreed by email",
              state: "changed",
              changedAt: new Date("2026-12-01T00:00:00Z"),
              actorName: "Staff Name",
            },
          ],
          adminIssue: null,
          current: null,
          periods: [],
          years: [2026],
          sample: true,
        },
      }),
    },
    coachingTerms: {
      own: vi.fn().mockResolvedValue({
        kind: "ready",
        value: { priceCents: 100, version: 2 },
      }),
    },
    agreedChanges: {
      own: vi.fn().mockResolvedValue({
        kind: "ready",
        value: [{ kind: "refund", agreed: "CAD 10", reason: "Missed session" }],
      }),
    },
    programs: {
      mine: vi.fn().mockResolvedValue({ kind: "ready", value: null }),
    },
    memberExport: {
      exportOwned: vi.fn().mockResolvedValue({
        kind: "ready",
        payload: {
          kind: "ready",
          version: "local-member-records-v55",
          page: { nextCursor: "next" },
        },
      }),
    },
    pdf: vi.fn().mockResolvedValue(Buffer.from("%PDF-invented")),
    ...over,
  } as unknown as McpStores;
}
const run = (s: McpStores, name: string, args: Record<string, unknown> = {}) =>
  studentServer(s, token).call(name, args)!;
const message = async (
  s: McpStores,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const result = await run(s, name, args);
  expect(result.isError).toBe(true);
  return (result.content[0] as { text: string }).text;
};

it("MCP-04 MCP-08 every tool is read-only, takes only its own arguments, and none is for administrators", () => {
  const { tools, call } = studentServer(stores(), token);
  expect(tools.map((t) => t.name)).toEqual(MCP_TOOL_NAMES);
  expect(MCP_TOOL_NAMES).toEqual([
    "whoami",
    "get_billing_details",
    "get_coaching_hours",
    "list_invoices",
    "get_invoice",
    "get_invoice_pdf",
    "list_courses",
    "get_course_offer",
    "export_my_records",
    "list_support_requests",
    "get_support_request",
    "list_notebooks",
    "get_notebook",
    "get_notebook_history",
    "get_sharing",
    "list_staff_access",
    "list_record_download_permissions",
    "list_evidence",
    "export_evidence",
    "get_evidence_file",
    "list_circles",
    "get_circle_sharing_choice",
    "list_circle_questions",
    "get_circle_thread",
    "list_my_circle_posts",
    "list_my_circle_reports",
    "get_my_circle_report",
    "get_my_circle_post_decision",
    "list_my_circle_appeals",
    "list_events",
    "get_event",
    "list_event_registrations",
    "get_event_registration",
    "list_my_contributions",
    "get_my_contribution",
    "list_shared_contributions",
    "get_shared_contribution",
    "list_workflows",
    "get_workflow",
    "list_my_workflow_notes",
    "get_learning_progress",
    "search_library",
    "get_library_item",
    "list_practice_notes",
    "list_practice_sessions",
    "get_practice_session",
    "list_assignment_attempts",
    "get_assignment_attempt",
    "list_assignment_readiness",
    "list_milestones",
    "get_career_plan",
    "list_ai_simulations",
  ]);
  for (const t of tools) {
    expect(t.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(t.inputSchema.additionalProperties).toBe(false);
    expect(t).not.toHaveProperty("run");
  }
  expect(call("record_payment", {})).toBeNull();
});

it("MCP-08 each tool passes the key owner's value to the page's own store method and returns what the student's page shows", async () => {
  const s = stores();
  expect((await run(s, "whoami")).structuredContent).toEqual({
    studentReference: "11111111-1111-4111-8111-111111111111",
    displayName: "Invented Student Sam",
    background: "explorer",
    goal: "everyday",
  });
  expect(s.members.session).toHaveBeenCalledWith(token, "account");

  const billing = await run(s, "get_billing_details");
  expect(billing.structuredContent).toEqual({
    name: "Sam",
    email: "sam@example.invalid",
    company: null,
    saved: false,
  });
  expect(billing.content).toEqual([
    { type: "text", text: JSON.stringify(billing.structuredContent) },
  ]);

  const hours = (await run(s, "get_coaching_hours", { year: 2026 }))
    .structuredContent!;
  expect(s.invoices!.coachingOverview).toHaveBeenCalledWith(
    token,
    undefined,
    undefined,
    2026,
  );
  expect(hours).toMatchObject({
    periodKey: "2026-11-15",
    entry: { minutes: 210 },
    rate: { cents: 12000 },
    terms: { priceCents: 100 },
    agreedChanges: [{ kind: "refund" }],
  });
  // The student reads an administrator's change and reason, never who.
  expect(hours.administratorChanges).toEqual([
    {
      previousMinutes: 200,
      minutes: 210,
      reason: "Agreed by email",
      state: "changed",
      changedAt: new Date("2026-12-01T00:00:00Z"),
    },
  ]);
  expect(JSON.stringify(hours)).not.toContain("Staff Name");
  await run(s, "get_coaching_hours", { period: "2026-11-15" });
  expect(s.invoices!.coachingOverview).toHaveBeenLastCalledWith(
    token,
    "2026-11-15",
    undefined,
    undefined,
  );

  const list = (await run(s, "list_invoices")).structuredContent as {
    invoices: Record<string, unknown>[];
    proposals: Record<string, unknown>[];
  };
  expect(
    list.invoices.map(({ state, overdue, dueOn, refundedCents }) => ({
      state,
      overdue,
      dueOn,
      refundedCents,
    })),
  ).toEqual([
    { state: "unpaid", overdue: false, dueOn: "2026-12-15", refundedCents: 0 },
    { state: "paid", overdue: true, dueOn: null, refundedCents: 100 },
    { state: "void", overdue: false, dueOn: "2026-12-15", refundedCents: 0 },
  ]);
  expect(list.proposals).toEqual([
    {
      id: "p1",
      state: "offered",
      terms: { cadence: "one_time" },
      endReason: null,
      noLongerOffered: ["course-a"],
    },
    {
      id: "p2",
      state: "withdrawn",
      terms: { cadence: "monthly" },
      endReason: "Replaced",
      noLongerOffered: [],
    },
  ]);

  const one = (await run(s, "get_invoice", { invoiceId })).structuredContent!;
  expect(s.invoices!.invoice).toHaveBeenCalledWith(token, invoiceId);
  expect(one).toMatchObject({
    id: invoiceId,
    number: "DNE-2026-0001",
    document: { billedTo: "Invented student" },
  });
  // No staff-only reason, evidence note or staff identity.
  expect(one.payments).toEqual([
    {
      kind: "receipt",
      amountCents: 100,
      on: "2026-12-02",
      reversedOn: "2026-12-03",
      verification: "manual_unverified",
    },
    {
      kind: "refund",
      amountCents: 50,
      on: "2026-12-04",
      reversedOn: null,
      verification: "manual_unverified",
    },
  ]);
  const bare = stores();
  vi.mocked(bare.invoices!.invoice).mockResolvedValue({
    kind: "ready",
    value: invoice(),
  });
  expect(
    (await run(bare, "get_invoice", { invoiceId })).structuredContent!.payments,
  ).toEqual([]);

  const pdf = await run(s, "get_invoice_pdf", { invoiceId });
  expect(pdf.content[1]).toEqual({
    type: "resource",
    resource: {
      uri: expect.stringMatching(
        new RegExp(`^dne://invoices/${invoiceId}/.+\\.pdf$`),
      ),
      mimeType: "application/pdf",
      blob: Buffer.from("%PDF-invented").toString("base64"),
    },
  });
  expect((pdf.content[0] as { text: string }).text).toContain("13 bytes");
  // Without a stand-in, the same PDF the invoice page offers.
  const real = await run(stores({ pdf: undefined }), "get_invoice_pdf", {
    invoiceId,
  });
  expect(
    Buffer.from(
      (real.content[1] as { resource: { blob: string } }).resource.blob,
      "base64",
    )
      .subarray(0, 5)
      .toString(),
  ).toBe("%PDF-");

  expect((await run(s, "list_courses")).structuredContent).toEqual({
    enrolment: null,
  });
  expect(s.programs!.mine).toHaveBeenCalledWith(token);
  const enrolled = stores({
    programs: {
      overview: vi.fn(),
      mine: vi.fn().mockResolvedValue({
        kind: "ready",
        value: {
          id: "e1",
          enrolledAt: "2026-12-01",
          withdrawnAt: null,
          digest: "internal-digest",
          manifest: {
            programId: "foundation",
            programVersion: 1,
            termId: "t",
            termVersion: 1,
            title: "Foundation",
            lessons: [],
          },
          activity: [],
        },
      }),
    },
  });
  const course = (await run(enrolled, "list_courses")).structuredContent as {
    enrolment: { id: string };
  };
  expect(course.enrolment.id).toBe("e1");

  const exported = await run(s, "export_my_records", { cursor: "next" });
  expect(s.memberExport.exportOwned).toHaveBeenCalledWith(token, "next");
  expect(exported.structuredContent).toMatchObject({
    version: "local-member-records-v55",
  });
});

it("MCP-08 a tool refuses unknown arguments, says when a feature isn't set up, and repeats a store's refusal in words", async () => {
  const s = stores();
  for (const [name, args] of [
    ["whoami", { extra: 1 }],
    ["get_billing_details", { extra: 1 }],
    ["get_coaching_hours", { year: "2026" }],
    ["get_coaching_hours", { period: 7 }],
    ["list_invoices", { ownerId: "someone-else" }],
    ["get_invoice", { invoiceId: 7 }],
    ["get_invoice_pdf", { invoiceId, admin: "true" }],
    ["list_courses", { extra: 1 }],
    ["export_my_records", { cursor: 7 }],
  ] as const)
    expect(await message(s, name, args)).toContain("isn't valid");
  for (const mock of [
    s.members.session,
    s.invoices!.invoice,
    s.invoices!.overview,
    s.memberExport.exportOwned,
  ])
    expect(mock).not.toHaveBeenCalled();

  const none = stores({
    billingProfiles: undefined,
    invoices: undefined,
    programs: undefined,
    coachingTerms: undefined,
    agreedChanges: undefined,
  });
  for (const [name, args] of [
    ["get_billing_details", {}],
    ["get_coaching_hours", {}],
    ["list_invoices", {}],
    ["get_invoice", { invoiceId }],
    ["get_invoice_pdf", { invoiceId }],
    ["list_courses", {}],
  ] as const)
    expect(await message(none, name, args)).toBe(
      "This isn't set up on this site.",
    );

  const refusing = stores({
    members: { session: vi.fn().mockResolvedValue({ kind: "expired" }) },
    billingProfiles: {
      suggest: vi.fn().mockResolvedValue({ kind: "unavailable" }),
    },
    invoices: {
      overview: vi.fn().mockResolvedValue({ kind: "denied" }),
      invoice: vi.fn().mockResolvedValue({ kind: "not-found" }),
      coachingOverview: vi.fn().mockResolvedValue({ kind: "invalid" }),
    },
    programs: {
      mine: vi
        .fn()
        .mockResolvedValueOnce({ kind: "denied" })
        .mockResolvedValue({ kind: "closed" }),
    },
    memberExport: { exportOwned: vi.fn().mockResolvedValue({ kind: "limit" }) },
  } as unknown as Partial<McpStores>);
  expect(await message(refusing, "whoami")).toContain(
    "can't read this account",
  );
  expect(await message(refusing, "get_billing_details")).toContain("right now");
  expect(await message(refusing, "get_coaching_hours")).toContain(
    "isn't valid",
  );
  expect(await message(refusing, "list_invoices")).toContain(
    "can't read this account",
  );
  expect(await message(refusing, "get_invoice", { invoiceId })).toBe(
    "Nothing was found with that reference.",
  );
  expect(await message(refusing, "get_invoice_pdf", { invoiceId })).toBe(
    "Nothing was found with that reference.",
  );
  expect(await message(refusing, "list_courses")).toContain(
    "can't read this account",
  );
  expect(await message(refusing, "list_courses")).toContain("right now");
  expect(await message(refusing, "export_my_records")).toContain("cursor");

  // Terms and agreed changes that can't be read leave the hours readable.
  const partial = stores({
    coachingTerms: { own: vi.fn().mockResolvedValue({ kind: "unavailable" }) },
    agreedChanges: { own: vi.fn().mockResolvedValue({ kind: "unavailable" }) },
  } as unknown as Partial<McpStores>);
  expect(
    (await run(partial, "get_coaching_hours")).structuredContent,
  ).toMatchObject({ terms: null, agreedChanges: [] });
  expect(
    (
      await run(
        stores({ coachingTerms: undefined, agreedChanges: undefined }),
        "get_coaching_hours",
      )
    ).structuredContent,
  ).toMatchObject({ terms: null, agreedChanges: [] });
});

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(closeLoopback));
});
async function site(keys: Partial<AgentKeys> = {}, callsPerMinute?: number) {
  const web = express();
  const open = vi.fn<AgentKeys["open"]>(async (presented) =>
    presented === key
      ? { kind: "ready", token, keyId, canChange: false }
      : { kind: "denied" },
  );
  const s = stores();
  mountMcp(web, {
    keys: { open, ...keys } as AgentKeys,
    origin,
    stores: s,
    callsPerMinute,
  });
  // Anything the endpoint lets through would land here.
  web.use((_req, res) => res.status(418).end());
  const app = await listenLoopback(web);
  servers.push(app);
  return { app, open, stores: s };
}
const post = (app: Server, body: unknown, bearer: string | null = key) => {
  const sent = request(app).post("/mcp");
  if (bearer !== null) void sent.set("Authorization", `Bearer ${bearer}`);
  return typeof body === "string"
    ? sent.type("json").send(body)
    : sent.send(body as object);
};

it("MCP-02 MCP-03 the endpoint takes only POST with a key, from no other site, and never reads a cookie", async () => {
  const { app, open, stores: s } = await site();
  for (const method of ["get", "delete", "put", "patch"] as const) {
    const agent = request(app);
    const refused = await agent[method]
      .bind(agent)("/mcp")
      .set("Authorization", `Bearer ${key}`);
    expect(refused.status).toBe(405);
    expect(refused.headers.allow).toBe("POST");
  }
  const otherSite = await post(app, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
  }).set("Origin", "https://elsewhere.example");
  expect(otherSite.status).toBe(403);
  expect(open).not.toHaveBeenCalled();

  for (const header of [
    undefined,
    "Basic abc",
    "Bearer",
    `Bearer ${key} extra`,
    `bearer ${key}`,
    "Bearer wrong",
  ]) {
    const sent = request(app)
      .post("/mcp")
      .set("Cookie", `dne_preview=${"a".repeat(64)}`);
    if (header) void sent.set("Authorization", header);
    const refused = await sent.send({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect(refused.status).toBe(401);
    expect(refused.headers["www-authenticate"]).toBe("Bearer");
    expect(refused.body).toEqual({ error: "unauthorized" });
    expect(refused.headers["cache-control"]).toBe("no-store");
  }
  expect(open.mock.calls.map(([presented]) => presented)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    "wrong",
  ]);
  expect(s.members.session).not.toHaveBeenCalled();

  const listed = await post(app, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
  }).set("Origin", origin);
  expect(listed.status).toBe(200);
  expect(listed.headers["cache-control"]).toBe("no-store");
  expect(listed.body.result.tools).toHaveLength(MCP_TOOL_NAMES.length);
  const who = await post(app, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "whoami", arguments: {}, ...meta() },
  })
    .set("MCP-Protocol-Version", MODERN_VERSION)
    .set("Mcp-Method", "tools/call")
    .set("Mcp-Name", "whoami");
  expect(who.body.result.structuredContent.studentReference).toBe(
    "11111111-1111-4111-8111-111111111111",
  );
  expect(s.members.session).toHaveBeenCalledWith(token, "account");
  expect(
    (
      await post(app, {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "whoami", ...meta() },
      }).set("Mcp-Name", "list_invoices")
    ).status,
  ).toBe(400);

  const notified = await post(app, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  expect(notified.status).toBe(202);
  expect(notified.text).toBe("");
  for (const body of ["{not json", ""]) {
    const unparsed = await post(app, body);
    expect(unparsed.status).toBe(400);
    expect(unparsed.body.error.code).toBe(-32700);
  }
  const large = await post(app, {
    jsonrpc: "2.0",
    id: 1,
    method: "ping",
    params: { pad: "x".repeat(70_000) },
  });
  expect(large.status).toBe(413);
  expect(large.body).toEqual({ error: "too-large" });
  const garbled = await request(app)
    .post("/mcp")
    .set("Authorization", `Bearer ${key}`)
    .set("Content-Encoding", "nonsense")
    .send("{}");
  expect(garbled.status).toBe(400);
  expect(garbled.body).toEqual({ error: "invalid" });

  const down = await site({ open: async () => ({ kind: "unavailable" }) });
  const unavailable = await post(down.app, {
    jsonrpc: "2.0",
    id: 1,
    method: "ping",
  });
  expect(unavailable.status).toBe(503);
  expect(unavailable.headers["www-authenticate"]).toBeUndefined();
});

it("MCP-08 a key is limited to its calls a minute, each key on its own", async () => {
  let now = 1_000_000;
  const admitted = callLimiter(2, () => now);
  expect([admitted("a"), admitted("a"), admitted("b")]).toEqual([0, 0, 0]);
  expect(admitted("a")).toBe(60);
  now += 59_001;
  expect(admitted("a")).toBe(1);
  now += 1_000;
  expect(admitted("a")).toBe(0);
  expect(callLimiter(1)("a")).toBe(0);

  const { app } = await site({}, 1);
  expect(
    (await post(app, { jsonrpc: "2.0", id: 1, method: "ping" })).status,
  ).toBe(200);
  const limited = await post(app, { jsonrpc: "2.0", id: 1, method: "ping" });
  expect(limited.status).toBe(429);
  expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
  expect(limited.body.error).toBe("too-many-requests");
  // A refused key spends nothing from any key's allowance.
  expect(
    (await post(app, { jsonrpc: "2.0", id: 1, method: "ping" }, "wrong"))
      .status,
  ).toBe(401);
});

it("MCP-03 the endpoint compares Origin with the site's address at the time of the request", async () => {
  // Runtime fills in the bound address after the routes are mounted.
  const web = express(),
    late = { origin: "http://127.0.0.1:0" };
  mountMcp(web, {
    keys: {
      open: async () => ({ kind: "ready", token, keyId, canChange: false }),
    } as unknown as AgentKeys,
    get origin() {
      return late.origin;
    },
    stores: stores(),
  });
  const app = await listenLoopback(web);
  servers.push(app);
  late.origin = origin;
  const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
  expect((await post(app, ping).set("Origin", origin)).status).toBe(200);
  expect(
    (await post(app, ping).set("Origin", "http://127.0.0.1:0")).status,
  ).toBe(403);
});
