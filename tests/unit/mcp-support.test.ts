import { expect, it, vi } from "vitest";
import type { AgentChanges } from "../../src/agent-changes.ts";
import { ADMIN_CHANGE_TITLES } from "../../src/mcp-admin-tool-titles.ts";
import { ADMIN_TOOL_NAMES, agentServer } from "../../src/mcp-admin-tools.ts";
import {
  ADMIN_CHANGES_ENDED,
  ADMIN_WRITE_TOOL_NAMES,
  ADMIN_WRITE_TOOL_TITLES,
  type AdminChangeStores,
} from "../../src/mcp-admin-write-tools.ts";
import { confirmations } from "../../src/mcp-confirmations.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import type { SupportStores } from "../../src/mcp-support-tools.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";
import {
  WRITE_TOOL_NAMES,
  type ChangeContext,
} from "../../src/mcp-write-tools.ts";

// #937 MCPSUP-01..06: support requests for a student's key and the support
// desk for an administrator's allowed key, with invented stores.
// tests/integration/mcp-support.test.ts runs them on the real ones.
const token = "d".repeat(64),
  adminToken = "a".repeat(64),
  keyId = "22222222-2222-4222-8222-222222222222",
  requestId = "66666666-6666-4666-8666-666666666666",
  grantId = "77777777-7777-4777-8777-777777777777",
  when = new Date("2026-12-01T15:00:00.000Z"),
  later = new Date("2026-12-02T15:00:00.000Z");

const ready = (value: unknown) =>
  vi.fn(async (..._args: unknown[]) => ({ kind: "ready", value }) as never);
/** As the assignment store answers: good until its session's deadline. */
const live = (value: unknown) => ({
  kind: "ready",
  value,
  observedAt: when,
  deadline: Number.MAX_VALUE,
});
const lasting = (value: unknown) =>
  vi.fn(async (..._args: unknown[]) => live(value) as never);
const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const receipt = (over: Record<string, unknown> = {}) => ({
  requestId,
  receivedAt: when,
  acknowledgedAt: null,
  resolvedAt: null,
  withdrawnAt: null,
  coverageState: "unverified",
  coverageReviewedAt: null,
  ...over,
});
const summary = (over: Record<string, unknown> = {}) => ({
  ...receipt(),
  subject: "Invented: cannot open lesson",
  ...over,
});
const shown = {
  requestId,
  subject: "Invented: cannot open lesson",
  receivedAt: when.toISOString(),
  acknowledgedAt: null,
  resolvedAt: null,
  withdrawnAt: null,
};
const operator = (over: Record<string, unknown> = {}) => ({
  ...summary(),
  grantId,
  operatorContext: {
    observedAt: when,
    elapsedSeconds: 60,
    grantStartsAt: when,
    grantExpiresAt: later,
    allowedActions: ["acknowledge", "note", "reply", "resolve"],
  },
  body: "Invented member request text",
  messages: {
    items: [
      {
        id: "m1",
        kind: "internal-note",
        body: "Invented note",
        createdAt: when,
        attribution: "Support operator",
      },
    ],
    nextCursor: null,
  },
  ...over,
});
const mutation = {
  requestId,
  eventId: "e1",
  occurredAt: later,
  messageId: null,
};
const grant = (over: Record<string, unknown> = {}) => ({
  grantId,
  requestId,
  staffId: "staff-1",
  role: "platform_admin",
  startsAt: when,
  expiresAt: later,
  createdAt: when,
  revokedAt: null,
  state: "current",
  ...over,
});
function stores() {
  return {
    privateIntake: true,
    requests: {
      ownerHistory: ready({ items: [summary()], nextCursor: "next" }),
      memberDetail: ready({
        ...summary(),
        body: "Invented member request text",
        replies: {
          items: [
            {
              id: "r1",
              body: "Invented reply",
              createdAt: later,
              attribution: "Support operator",
            },
          ],
          nextCursor: null,
        },
      }),
      create: gives({ kind: "created", receipt: receipt() }),
      withdraw: gives({ kind: "withdrawn" }),
      operatorWorklist: ready({ items: [operator()], nextCursor: null }),
      operatorDetail: ready(operator()),
      acknowledge: gives({ kind: "applied", receipt: mutation }),
      reply: gives({ kind: "applied", receipt: mutation }),
      note: gives({ kind: "applied", receipt: mutation }),
      resolve: gives({ kind: "applied", receipt: mutation }),
      reviewCoverage: gives({ kind: "applied", receipt: mutation }),
    },
    assignment: {
      admin: lasting(null),
      inbox: lasting({ items: [receipt()], nextCursor: null }),
      history: lasting({
        requestId,
        observedAt: when,
        withdrawn: false,
        items: [grant()],
        nextCursor: null,
      }),
      take: lasting({ requestId, grantId, disposition: "created" }),
      revoke: lasting({ requestId, grantId, disposition: "revoked" }),
    },
  };
}
type Fakes = ReturnType<typeof stores>;
type Mode = "read" | "change" | "admin-read" | "admin-change";
function setup(mode: Mode, fakes: Partial<Fakes> = stores()) {
  const support = fakes as unknown as SupportStores,
    changes = {
      begin: vi.fn(async () => ({ kind: "ready", id: "own" }) as never),
      beginAdministrator: vi.fn(
        async () => ({ kind: "ready", id: "row" }) as never,
      ),
      finish: vi.fn(async () => undefined),
    },
    held = confirmations(),
    own: ChangeContext = {
      keyId,
      log: changes as unknown as AgentChanges,
      confirmations: held,
    },
    context: ChangeContext = {
      keyId,
      log: {
        ...changes,
        begin: changes.beginAdministrator,
      } as unknown as AgentChanges,
      confirmations: held,
      denied: ADMIN_CHANGES_ENDED,
    },
    base = {
      members: { session: vi.fn() },
      memberExport: {},
      support,
      changes: { support },
    } as unknown as McpStores,
    admin = mode.startsWith("admin"),
    server = agentServer(
      base,
      { support } as never,
      token,
      admin ? adminToken : undefined,
      mode === "read" || mode === "admin-read" ? undefined : own,
      mode === "admin-change"
        ? { stores: { support } as unknown as AdminChangeStores, context }
        : undefined,
    );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await server.call(name, args)) as ToolResult | null;
  const twice = async (name: string, args: Record<string, unknown> = {}) => {
    const first = (await call(name, args))!;
    expect(first.isError, text(first)).toBeUndefined();
    expect(body(first)).toMatchObject({ changed: false });
    expect(changes.begin).not.toHaveBeenCalled();
    expect(changes.beginAdministrator).not.toHaveBeenCalled();
    const second = (await call(name, {
      ...args,
      confirmationCode: body(first).confirmationCode,
    }))!;
    expect(second.isError, text(second)).toBeUndefined();
    expect(
      admin ? changes.beginAdministrator : changes.begin,
    ).toHaveBeenLastCalledWith(keyId, name);
    changes.begin.mockClear();
    changes.beginAdministrator.mockClear();
    return {
      preview: body(first).willChange as Record<string, unknown>,
      done: body(second),
    };
  };
  return { fakes: fakes as Fakes, changes, server, call, twice };
}
const text = (result: ToolResult | null) =>
  (result!.content[0] as { text: string }).text;
const body = (result: ToolResult | null) =>
  result!.structuredContent as Record<string, unknown>;
const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/);
const scope = { requestId, grantId };
const STUDENT_READS = ["list_support_requests", "get_support_request"],
  STUDENT_WRITES = ["send_support_request", "withdraw_support_request"],
  ADMIN_READS = [
    "admin_list_support_inbox",
    "admin_list_my_support_requests",
    "admin_get_support_request",
    "admin_get_support_assignment_history",
  ],
  ADMIN_WRITES = [
    "admin_take_support_request",
    "admin_acknowledge_support_request",
    "admin_reply_to_support_request",
    "admin_add_support_note",
    "admin_resolve_support_request",
    "admin_mark_support_request_outside_support",
    "admin_revoke_support_assignment",
  ];

it("MCPSUP-01 MCPSUP-06 each support tool is listed only for the key that may use it, with a title and the right annotations", () => {
  expect(MCP_TOOL_NAMES).toEqual(expect.arrayContaining(STUDENT_READS));
  expect(WRITE_TOOL_NAMES).toEqual(expect.arrayContaining(STUDENT_WRITES));
  expect(ADMIN_TOOL_NAMES).toEqual(expect.arrayContaining(ADMIN_READS));
  expect(ADMIN_WRITE_TOOL_NAMES).toEqual(expect.arrayContaining(ADMIN_WRITES));
  expect(ADMIN_CHANGE_TITLES).toEqual(ADMIN_WRITE_TOOL_TITLES);
  const names = (mode: Mode) =>
    setup(mode)
      .server.tools.map((tool) => tool.name)
      .filter((name) => name.includes("support"));
  expect(names("read")).toEqual(STUDENT_READS);
  expect(names("change")).toEqual([...STUDENT_READS, ...STUDENT_WRITES]);
  expect(names("admin-read")).toEqual([...STUDENT_READS, ...ADMIN_READS]);
  expect(names("admin-change")).toEqual([
    ...STUDENT_READS,
    ...STUDENT_WRITES,
    ...ADMIN_READS,
    ...ADMIN_WRITES,
  ]);
  for (const tool of setup("admin-change").server.tools.filter((item) =>
    item.name.includes("support"),
  )) {
    const reads = [...STUDENT_READS, ...ADMIN_READS].includes(tool.name);
    expect(tool.title, tool.name).toBeTruthy();
    expect(tool.annotations?.readOnlyHint, tool.name).toBe(reads);
    if (!reads) expect(tool.description).toContain("Takes two calls");
  }
});

it("MCPSUP-01 a student's key reads their own requests and one request with its replies, as the Support pages give them", async () => {
  const { fakes, call } = setup("read");
  expect(body(await call("list_support_requests"))).toEqual({
    requests: [shown],
    nextCursor: "next",
  });
  expect(fakes.requests.ownerHistory).toHaveBeenCalledWith(token, undefined);
  await call("list_support_requests", { cursor: "next" });
  expect(fakes.requests.ownerHistory).toHaveBeenLastCalledWith(token, "next");
  expect(body(await call("get_support_request", { requestId }))).toEqual({
    request: {
      ...shown,
      body: "Invented member request text",
      replies: [
        {
          body: "Invented reply",
          sentAt: later.toISOString(),
          from: "Support operator",
        },
      ],
      nextCursor: null,
    },
  });
  expect(fakes.requests.memberDetail).toHaveBeenCalledWith(
    token,
    requestId,
    undefined,
  );
  // Refused before anything is read.
  for (const [name, args] of [
    ["list_support_requests", { cursor: 1 }],
    ["list_support_requests", { other: "x" }],
    ["get_support_request", {}],
    ["get_support_request", { requestId: "nope" }],
    ["get_support_request", { requestId, cursor: 1 }],
  ] as const)
    expect((await call(name, args))!.isError, name).toBe(true);
  expect(fakes.requests.memberDetail).toHaveBeenCalledTimes(1);
  // Someone else's request and an ended key get one answer.
  fakes.requests.memberDetail.mockResolvedValue({ kind: "denied" } as never);
  expect(text(await call("get_support_request", { requestId }))).toContain(
    "isn't one of your requests",
  );
  fakes.requests.ownerHistory.mockResolvedValue({
    kind: "unavailable",
  } as never);
  expect((await call("list_support_requests"))!.isError).toBe(true);
  // A read-only key has no tool that sends or withdraws.
  expect(await call("send_support_request", { subject: "a", body: "b" })).toBe(
    null,
  );
  // A site without the support store.
  const bare = setup("read", {});
  expect(text(await bare.call("list_support_requests"))).toContain(
    "isn't set up",
  );
  expect(text(await bare.call("get_support_request", { requestId }))).toContain(
    "isn't set up",
  );
});

it("MCPSUP-02 a student's key that can make changes sends a request in two calls, with the form's limits and its statement", async () => {
  const { fakes, call, twice } = setup("change");
  const sent = await twice("send_support_request", {
    subject: "Invented subject",
    body: "Invented request text",
  });
  expect(sent.preview).toEqual({
    subject: "Invented subject",
    body: "Invented request text",
    statement:
      "This sends a private request to support, without a guaranteed response time.",
  });
  expect(fakes.requests.create).toHaveBeenCalledWith(token, {
    idempotencyKey: uuid,
    subject: "Invented subject",
    body: "Invented request text",
  });
  expect(sent.done).toMatchObject({
    changed: true,
    request: { requestId, receivedAt: when.toISOString() },
  });
  // Where the site takes only invented information, the preview says so.
  const sample = setup("change", { ...stores(), privateIntake: false });
  expect(
    body(await sample.call("send_support_request", { subject: "a", body: "b" }))
      .willChange,
  ).toMatchObject({
    statement: "Use only invented or sample information in this request.",
  });
  for (const args of [
    {},
    { subject: "a" },
    { subject: " ", body: "b" },
    { subject: "s".repeat(121), body: "b" },
    { subject: "a", body: "b".repeat(2001) },
    { subject: "a", body: "bad\0text" },
    { subject: 1, body: "b" },
    { subject: "a", body: "b", extra: "x" },
  ])
    expect(
      (await call("send_support_request", args))!.isError,
      JSON.stringify(args),
    ).toBe(true);
  // What the store refuses is not a change.
  for (const kind of [
    "invalid",
    "denied",
    "withdrawn",
    "conflict",
    "unavailable",
  ]) {
    fakes.requests.create.mockResolvedValueOnce({ kind } as never);
    const first = await call("send_support_request", {
      subject: "a",
      body: kind,
    });
    const second = await call("send_support_request", {
      subject: "a",
      body: kind,
      confirmationCode: body(first).confirmationCode,
    });
    expect(second!.isError, kind).toBe(true);
  }
  const bare = setup("change", {});
  expect(
    text(await bare.call("send_support_request", { subject: "a", body: "b" })),
  ).toContain("isn't set up");
});

it("MCPSUP-02 a student's key withdraws a request in two calls, saying its text will be removed", async () => {
  const { fakes, call, twice } = setup("change");
  const withdrawn = await twice("withdraw_support_request", { requestId });
  expect(withdrawn.preview).toEqual({
    ...shown,
    removes:
      "The request's subject, text and replies are removed and can't be restored. The record that a request was made stays.",
  });
  expect(fakes.requests.withdraw).toHaveBeenCalledWith(token, requestId);
  expect(withdrawn.done).toEqual({ changed: true, requestId });
  for (const args of [{}, { requestId: "nope" }, { requestId, extra: 1 }])
    expect((await call("withdraw_support_request", args))!.isError).toBe(true);
  // Already withdrawn: nothing to do.
  fakes.requests.memberDetail.mockResolvedValueOnce({
    kind: "ready",
    value: { ...summary({ withdrawnAt: later, subject: null }), body: null },
  } as never);
  expect(text(await call("withdraw_support_request", { requestId }))).toContain(
    "already withdrawn",
  );
  // Withdrawn between the two calls is still withdrawn.
  fakes.requests.withdraw.mockResolvedValueOnce({
    kind: "already-withdrawn",
  } as never);
  expect(
    (await twice("withdraw_support_request", { requestId })).done,
  ).toMatchObject({ changed: true });
  for (const kind of ["denied", "unavailable"]) {
    fakes.requests.withdraw.mockResolvedValueOnce({ kind } as never);
    const first = await call("withdraw_support_request", { requestId });
    expect(
      (await call("withdraw_support_request", {
        requestId,
        confirmationCode: body(first).confirmationCode,
      }))!.isError,
    ).toBe(true);
  }
  fakes.requests.memberDetail.mockResolvedValue({ kind: "denied" } as never);
  expect(text(await call("withdraw_support_request", { requestId }))).toContain(
    "isn't one of your requests",
  );
  const bare = setup("change", {});
  expect(
    text(await bare.call("withdraw_support_request", { requestId })),
  ).toContain("isn't set up");
});

it("MCPSUP-03 MCPSUP-06 an administrator's allowed key reads the inbox without subject or text, its granted requests, one request and its assignment history", async () => {
  const { fakes, call } = setup("admin-read");
  expect(body(await call("admin_list_support_inbox"))).toEqual({
    requests: [
      {
        requestId,
        receivedAt: when.toISOString(),
        acknowledgedAt: null,
        resolvedAt: null,
        withdrawnAt: null,
      },
    ],
    nextCursor: null,
  });
  expect(fakes.assignment.inbox).toHaveBeenCalledWith(adminToken, undefined);
  const granted = {
    ...shown,
    grantId,
    grantExpiresAt: later.toISOString(),
    allowedActions: ["acknowledge", "note", "reply", "resolve"],
  };
  expect(body(await call("admin_list_my_support_requests"))).toEqual({
    requests: [granted],
    nextCursor: null,
  });
  expect(fakes.requests.operatorWorklist).toHaveBeenCalledWith(
    adminToken,
    undefined,
  );
  expect(body(await call("admin_get_support_request", scope))).toEqual({
    request: {
      ...granted,
      body: "Invented member request text",
      messages: [
        {
          kind: "internal-note",
          body: "Invented note",
          sentAt: when.toISOString(),
        },
      ],
      nextCursor: null,
    },
  });
  expect(fakes.requests.operatorDetail).toHaveBeenCalledWith(
    adminToken,
    scope,
    undefined,
  );
  expect(
    body(await call("admin_get_support_assignment_history", { requestId })),
  ).toEqual({
    requestId,
    withdrawn: false,
    grants: [
      {
        grantId,
        role: "platform_admin",
        state: "current",
        startsAt: when.toISOString(),
        expiresAt: later.toISOString(),
        revokedAt: null,
      },
    ],
    nextCursor: null,
  });
  expect(fakes.assignment.history).toHaveBeenCalledWith(
    adminToken,
    requestId,
    undefined,
  );
  for (const [name, args] of [
    ["admin_list_support_inbox", { cursor: 1 }],
    ["admin_list_my_support_requests", { x: 1 }],
    ["admin_get_support_request", { requestId }],
    ["admin_get_support_request", { requestId, grantId: "nope" }],
    ["admin_get_support_request", { requestId: "nope", grantId }],
    ["admin_get_support_assignment_history", {}],
    ["admin_get_support_assignment_history", { requestId: "nope" }],
  ] as const)
    expect((await call(name, args))!.isError, name).toBe(true);
  // No current grant, an ended allowance, a withdrawn request.
  fakes.requests.operatorDetail.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  expect(text(await call("admin_get_support_request", scope))).toContain(
    "no current grant",
  );
  fakes.requests.operatorDetail.mockResolvedValueOnce({
    kind: "withdrawn",
  } as never);
  expect(text(await call("admin_get_support_request", scope))).toContain(
    "withdrew",
  );
  for (const [name, fake] of [
    ["admin_list_support_inbox", fakes.assignment.inbox],
    ["admin_list_my_support_requests", fakes.requests.operatorWorklist],
    ["admin_get_support_assignment_history", fakes.assignment.history],
  ] as const)
    for (const kind of ["denied", "invalid", "unavailable"]) {
      fake.mockResolvedValueOnce({ kind } as never);
      expect(
        (await call(name, name.endsWith("history") ? { requestId } : {}))!
          .isError,
        `${name} ${kind}`,
      ).toBe(true);
    }
  // MCPSUP-06: allowed without the box, no change tool exists.
  for (const name of ADMIN_WRITES) expect(await call(name, scope)).toBe(null);
  // Where the browser has no assignment pages, neither has the agent.
  const without = { ...stores(), assignment: undefined };
  const partial = setup("admin-read", without);
  expect(text(await partial.call("admin_list_support_inbox"))).toContain(
    "isn't set up",
  );
  expect(
    text(
      await partial.call("admin_get_support_assignment_history", { requestId }),
    ),
  ).toContain("isn't set up");
  expect(
    (await partial.call("admin_list_my_support_requests"))!.isError,
  ).toBeUndefined();
  const bare = setup("admin-read", {});
  for (const [name, args] of [
    ["admin_list_support_inbox", {}],
    ["admin_list_my_support_requests", {}],
    ["admin_get_support_request", scope],
    ["admin_get_support_assignment_history", { requestId }],
  ] as const)
    expect(text(await bare.call(name, args)), name).toContain("isn't set up");
});

it("MCPSUP-03 an administrator's key takes a request in two calls and is told the grant to use", async () => {
  const { fakes, call, twice } = setup("admin-change");
  const taken = await twice("admin_take_support_request", { requestId });
  expect(taken.preview).toEqual({
    requestId,
    receivedAt: when.toISOString(),
    effect:
      "You will be able to read and answer this request, including the member's private text, until your administrator session ends. It is recorded in the request's assignment history.",
  });
  expect(fakes.assignment.take).toHaveBeenCalledWith(
    adminToken,
    requestId,
    uuid,
  );
  expect(taken.done).toEqual({ changed: true, requestId, grantId });
  for (const args of [{}, { requestId: "nope" }, { requestId, grantId }])
    expect((await call("admin_take_support_request", args))!.isError).toBe(
      true,
    );
  // Withdrawn, resolved, or the member is leaving: the store gives one answer.
  fakes.assignment.take.mockResolvedValueOnce({ kind: "denied" } as never);
  const first = await call("admin_take_support_request", { requestId });
  expect(
    text(
      await call("admin_take_support_request", {
        requestId,
        confirmationCode: body(first).confirmationCode,
      }),
    ),
  ).toContain("can't be taken");
  // Not an administrator session any more.
  fakes.assignment.admin.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(text(await call("admin_take_support_request", { requestId }))).toBe(
    ADMIN_CHANGES_ENDED,
  );
  const without = { ...stores(), assignment: undefined };
  expect(
    text(
      await setup("admin-change", without).call("admin_take_support_request", {
        requestId,
      }),
    ),
  ).toContain("isn't set up");
});

it("MCPSUP-04 acknowledge, note, reply and resolve each take two calls under a current grant, and say who will read the text", async () => {
  const { fakes, call, twice } = setup("admin-change");
  const request = {
    requestId,
    subject: "Invented: cannot open lesson",
    receivedAt: when.toISOString(),
  };
  const acknowledged = await twice("admin_acknowledge_support_request", scope);
  expect(acknowledged.preview).toEqual({
    ...request,
    effect: "The member will see that their request was acknowledged.",
  });
  expect(fakes.requests.acknowledge).toHaveBeenCalledWith(
    adminToken,
    scope,
    uuid,
  );
  expect(acknowledged.done).toEqual({
    changed: true,
    requestId,
    at: later.toISOString(),
  });
  const replied = await twice("admin_reply_to_support_request", {
    ...scope,
    body: "Invented reply",
  });
  expect(replied.preview).toEqual({
    ...request,
    body: "Invented reply",
    effect: "The member will read this reply.",
  });
  expect(fakes.requests.reply).toHaveBeenCalledWith(
    adminToken,
    scope,
    uuid,
    "Invented reply",
  );
  const noted = await twice("admin_add_support_note", {
    ...scope,
    body: "Invented note",
  });
  expect(noted.preview).toEqual({
    ...request,
    body: "Invented note",
    effect: "Only staff granted this request read this note.",
  });
  expect(fakes.requests.note).toHaveBeenCalledWith(
    adminToken,
    scope,
    uuid,
    "Invented note",
  );
  const resolved = await twice("admin_resolve_support_request", scope);
  expect(resolved.preview).toEqual({
    ...request,
    effect:
      "The request is closed as resolved. It can't be reopened, replied to or noted afterwards.",
  });
  expect(fakes.requests.resolve).toHaveBeenCalledWith(adminToken, scope, uuid);
  // The detail page is read once per preview, as a person opens it once.
  expect(fakes.requests.operatorDetail).toHaveBeenCalledTimes(4);
  // #945 MCPSUP-07: the page's fifth form, when the page offers it.
  fakes.requests.operatorDetail.mockResolvedValueOnce({
    kind: "ready",
    value: operator({
      operatorContext: {
        ...operator().operatorContext,
        allowedActions: ["note", "reply", "resolve", "coverage-review"],
      },
    }),
  } as never);
  const outside = await twice(
    "admin_mark_support_request_outside_support",
    scope,
  );
  expect(outside.preview).toEqual({
    ...request,
    effect:
      "The member will see on their receipt that this request is outside current support. It can't be undone.",
  });
  expect(fakes.requests.reviewCoverage).toHaveBeenCalledWith(
    adminToken,
    scope,
    uuid,
  );
  expect(fakes.requests.reviewCoverage).toHaveBeenCalledTimes(1);
  // MCPSUP-08: not offered once marked, and the store isn't asked.
  expect(
    text(await call("admin_mark_support_request_outside_support", scope)),
  ).toContain("isn't offered for that request now");
  expect(fakes.requests.reviewCoverage).toHaveBeenCalledTimes(1);
  for (const [name, args] of [
    ["admin_acknowledge_support_request", { requestId }],
    ["admin_acknowledge_support_request", { ...scope, body: "x" }],
    ["admin_resolve_support_request", { requestId: "nope", grantId }],
    ["admin_reply_to_support_request", scope],
    ["admin_reply_to_support_request", { ...scope, body: " " }],
    ["admin_add_support_note", { ...scope, body: "n".repeat(2001) }],
    ["admin_add_support_note", { ...scope, grantId: "nope", body: "x" }],
  ] as const)
    expect((await call(name, args))!.isError, name).toBe(true);
  expect(fakes.requests.operatorDetail).toHaveBeenCalledTimes(6);
  // The page offers only the actions the request's state allows.
  fakes.requests.operatorDetail.mockResolvedValue({
    kind: "ready",
    value: operator({
      operatorContext: {
        ...operator().operatorContext,
        allowedActions: ["note", "reply", "resolve"],
      },
    }),
  } as never);
  expect(
    text(await call("admin_acknowledge_support_request", scope)),
  ).toContain("isn't offered for that request now");
  // What the store refuses after the preview.
  for (const kind of [
    "denied",
    "withdrawn",
    "conflict",
    "invalid",
    "unavailable",
  ]) {
    fakes.requests.reply.mockResolvedValueOnce({ kind } as never);
    const first = await call("admin_reply_to_support_request", {
      ...scope,
      body: kind,
    });
    const second = await call("admin_reply_to_support_request", {
      ...scope,
      body: kind,
      confirmationCode: body(first).confirmationCode,
    });
    expect(second!.isError, kind).toBe(true);
    if (kind === "denied") expect(text(second)).toContain("no current grant");
    if (kind === "withdrawn") expect(text(second)).toContain("withdrew");
  }
  // No current grant, or withdrawn, at the preview.
  fakes.requests.operatorDetail.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  expect(text(await call("admin_resolve_support_request", scope))).toContain(
    "no current grant",
  );
  fakes.requests.operatorDetail.mockResolvedValueOnce({
    kind: "withdrawn",
  } as never);
  expect(text(await call("admin_resolve_support_request", scope))).toContain(
    "withdrew",
  );
  fakes.requests.operatorDetail.mockResolvedValueOnce({
    kind: "unavailable",
  } as never);
  expect((await call("admin_resolve_support_request", scope))!.isError).toBe(
    true,
  );
  const bare = setup("admin-change", {});
  for (const name of ADMIN_WRITES)
    expect(text(await bare.call(name, { ...scope, body: "x" })), name).toMatch(
      /isn't set up|isn't valid/,
    );
});

it("MCPSUP-05 a grant is revoked in two calls from the request's assignment history, and an ended allowance changes nothing", async () => {
  const { fakes, changes, call, twice } = setup("admin-change");
  const revoked = await twice("admin_revoke_support_assignment", scope);
  expect(revoked.preview).toEqual({
    requestId,
    grantId,
    role: "platform_admin",
    state: "current",
    expiresAt: later.toISOString(),
    effect:
      "That staff member can no longer read or answer this request. A revoked grant can't be restored; the request can be taken or assigned again.",
  });
  expect(fakes.assignment.revoke).toHaveBeenCalledWith(
    adminToken,
    requestId,
    grantId,
  );
  expect(revoked.done).toEqual({ changed: true, requestId, grantId });
  for (const args of [{ requestId }, { requestId, grantId: "nope" }, {}])
    expect((await call("admin_revoke_support_assignment", args))!.isError).toBe(
      true,
    );
  // Not a grant of that request, or one already revoked.
  expect(
    text(
      await call("admin_revoke_support_assignment", {
        requestId,
        grantId: "88888888-8888-4888-8888-888888888888",
      }),
    ),
  ).toContain("isn't in that request's assignment history");
  fakes.assignment.history.mockResolvedValueOnce(
    live({
      requestId,
      observedAt: when,
      withdrawn: false,
      items: [grant({ state: "revoked", revokedAt: later })],
      nextCursor: null,
    }) as never,
  );
  expect(text(await call("admin_revoke_support_assignment", scope))).toContain(
    "already revoked",
  );
  // The store gives one answer for an unknown request and an ended session.
  fakes.assignment.history.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(text(await call("admin_revoke_support_assignment", scope))).toContain(
    "there is no such support request",
  );
  for (const kind of ["denied", "conflict", "unavailable"]) {
    fakes.assignment.revoke.mockResolvedValueOnce({ kind } as never);
    const first = await call("admin_revoke_support_assignment", scope);
    expect(
      (await call("admin_revoke_support_assignment", {
        ...scope,
        confirmationCode: body(first).confirmationCode,
      }))!.isError,
      kind,
    ).toBe(true);
  }
  // The allowance ended between the two calls: recorded as refused, and the
  // store is never reached.
  const first = await call("admin_resolve_support_request", scope);
  changes.beginAdministrator.mockResolvedValueOnce({ kind: "denied" } as never);
  fakes.requests.resolve.mockClear();
  expect(
    text(
      await call("admin_resolve_support_request", {
        ...scope,
        confirmationCode: body(first).confirmationCode,
      }),
    ),
  ).toBe(ADMIN_CHANGES_ENDED);
  expect(fakes.requests.resolve).not.toHaveBeenCalled();
  const without = { ...stores(), assignment: undefined };
  expect(
    text(
      await setup("admin-change", without).call(
        "admin_revoke_support_assignment",
        scope,
      ),
    ),
  ).toContain("isn't set up");
});

it("MCPSUP-01 MCPSUP-05 a store that can't answer is reported as unavailable or uncertain, never as done", async () => {
  const student = setup("change"),
    unavailable = { kind: "unavailable" } as never;
  student.fakes.requests.memberDetail.mockResolvedValue(unavailable);
  for (const name of ["get_support_request", "withdraw_support_request"])
    expect(text(await student.call(name, { requestId })), name).toContain(
      "can't be read right now",
    );
  const { fakes, call } = setup("admin-change");
  // A resolved request's page offers nothing.
  fakes.requests.operatorDetail.mockResolvedValueOnce({
    kind: "ready",
    value: operator({
      operatorContext: { ...operator().operatorContext, allowedActions: [] },
    }),
  } as never);
  expect(text(await call("admin_resolve_support_request", scope))).toContain(
    "Its page allows: nothing.",
  );
  fakes.assignment.admin.mockResolvedValueOnce(unavailable);
  expect(
    text(await call("admin_take_support_request", { requestId })),
  ).toContain("can't be read right now");
  for (const kind of ["invalid", "unavailable"]) {
    fakes.assignment.history.mockResolvedValueOnce({ kind } as never);
    expect(
      (await call("admin_revoke_support_assignment", scope))!.isError,
    ).toBe(true);
    fakes.assignment.take.mockResolvedValueOnce({ kind } as never);
    const first = await call("admin_take_support_request", { requestId });
    expect(
      (await call("admin_take_support_request", {
        requestId,
        confirmationCode: body(first).confirmationCode,
      }))!.isError,
      kind,
    ).toBe(true);
  }
});

it("MCPSUP-03 MCPSUP-05 take and revoke look where the pages look: a request the inbox no longer offers is not previewed, a grant on a later page is found, and an answer that outlived the session is refused", async () => {
  const { fakes, call, twice } = setup("admin-change");
  const history = (over: Record<string, unknown>) =>
    live({
      requestId,
      observedAt: when,
      withdrawn: false,
      items: [],
      nextCursor: null,
      ...over,
    }) as never;
  const take = () => call("admin_take_support_request", { requestId });
  // Unknown, withdrawn or resolved: no code is given.
  fakes.assignment.history.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(text(await take())).toContain("there is no such support request");
  fakes.assignment.history.mockResolvedValueOnce({
    kind: "unavailable",
  } as never);
  expect(text(await take())).toContain("can't be read right now");
  fakes.assignment.history.mockResolvedValueOnce(history({ withdrawn: true }));
  expect(text(await take())).toContain("can't be taken");
  for (const over of [{ resolvedAt: later }, { withdrawnAt: later }]) {
    fakes.assignment.inbox.mockResolvedValueOnce(
      live({ items: [receipt(over)], nextCursor: null }) as never,
    );
    expect(text(await take())).toContain("can't be taken");
  }
  // On the inbox's second page: found, with its date.
  fakes.assignment.inbox
    .mockResolvedValueOnce(
      live({
        items: [receipt({ requestId: "other" })],
        nextCursor: "page-2",
      }) as never,
    )
    .mockResolvedValueOnce(
      live({ items: [receipt()], nextCursor: null }) as never,
    );
  expect(body(await take()).willChange).toMatchObject({
    receivedAt: when.toISOString(),
  });
  expect(fakes.assignment.inbox).toHaveBeenLastCalledWith(adminToken, "page-2");
  // Past the inbox's pages, or the inbox unread: previewed without a date.
  fakes.assignment.inbox.mockResolvedValueOnce({
    kind: "unavailable",
  } as never);
  expect(body(await take()).willChange).toEqual({
    requestId,
    effect: expect.any(String),
  });
  fakes.assignment.inbox.mockResolvedValue(
    live({ items: [], nextCursor: "more" }) as never,
  );
  fakes.assignment.inbox.mockClear();
  expect(body(await take()).willChange).not.toHaveProperty("receivedAt");
  expect(fakes.assignment.inbox).toHaveBeenCalledTimes(25);
  // A grant on the history's second page is revoked as the page would.
  fakes.assignment.history
    .mockResolvedValueOnce(
      history({ items: [grant({ grantId: "older" })], nextCursor: "next" }),
    )
    .mockResolvedValueOnce(history({ items: [grant()] }));
  await twice("admin_revoke_support_assignment", scope);
  expect(fakes.assignment.history).toHaveBeenLastCalledWith(
    adminToken,
    requestId,
    "next",
  );
  // Never found, however many pages.
  fakes.assignment.history.mockResolvedValue(
    history({ items: [], nextCursor: "more" }),
  );
  fakes.assignment.history.mockClear();
  expect(text(await call("admin_revoke_support_assignment", scope))).toContain(
    "isn't in that request's assignment history",
  );
  expect(fakes.assignment.history).toHaveBeenCalledTimes(25);
  // The store refuses the revoke itself.
  fakes.assignment.history.mockResolvedValue(history({ items: [grant()] }));
  fakes.assignment.revoke.mockResolvedValueOnce({ kind: "denied" } as never);
  const first = await call("admin_revoke_support_assignment", scope);
  expect(
    text(
      await call("admin_revoke_support_assignment", {
        ...scope,
        confirmationCode: body(first).confirmationCode,
      }),
    ),
  ).toContain("there is no such support request");
  // An answer read under a session that has since run out is not returned.
  const expired = {
    ...live({ items: [receipt()], nextCursor: null }),
    deadline: 0,
  };
  fakes.assignment.inbox.mockResolvedValue(expired as never);
  expect(text(await call("admin_list_support_inbox"))).toContain(
    "no longer allowed",
  );
  fakes.assignment.history.mockResolvedValue({
    ...(history({ items: [grant()] }) as object),
    deadline: Number.NaN,
  } as never);
  expect(
    text(await call("admin_get_support_assignment_history", { requestId })),
  ).toContain("there is no such support request");
  // #945: the page's fifth action is a tool too, so it is offered.
  fakes.requests.operatorWorklist.mockResolvedValueOnce({
    kind: "ready",
    value: {
      items: [
        operator({
          operatorContext: {
            ...operator().operatorContext,
            allowedActions: ["coverage-review", "reply"],
          },
        }),
      ],
      nextCursor: null,
    },
  } as never);
  expect(
    body(await call("admin_list_my_support_requests")).requests,
  ).toMatchObject([{ allowedActions: ["coverage-review", "reply"] }]);
  // A request sent, withdrawn and sent again under the same key.
  const student = setup("change");
  student.fakes.requests.create.mockResolvedValueOnce({
    kind: "withdrawn",
  } as never);
  const asked = await student.call("send_support_request", {
    subject: "a",
    body: "b",
  });
  expect(
    text(
      await student.call("send_support_request", {
        subject: "a",
        body: "b",
        confirmationCode: body(asked).confirmationCode,
      }),
    ),
  ).toContain("already sent and then withdrawn");
});
