import { expect, it, vi } from "vitest";
import type { AgentChanges } from "../../src/agent-changes.ts";
import { agentServer } from "../../src/mcp-admin-tools.ts";
import {
  CONFIRMATION_MINUTES,
  CONFIRMATIONS_PER_KEY,
  confirmations,
} from "../../src/mcp-confirmations.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";
import {
  WRITE_TOOL_NAMES,
  type ChangeContext,
  type ChangeStores,
} from "../../src/mcp-write-tools.ts";

// #929 MCPWRITE-01..06: what a student's key that can make changes may do,
// with invented stores. tests/integration/mcp-write.test.ts runs the same
// tools on the real ones.
const token = "d".repeat(64),
  keyId = "22222222-2222-4222-8222-222222222222",
  otherKey = "55555555-5555-4555-8555-555555555555",
  rateId = "44444444-4444-4444-8444-444444444444",
  planId = "66666666-6666-4666-8666-666666666666",
  enrolmentId = "77777777-7777-4777-8777-777777777777",
  period = "2026-11-30";

const members = { session: vi.fn() } as unknown as McpStores["members"];
const base = { members, memberExport: {} } as unknown as McpStores;
const profile = {
  name: "Invented Student",
  email: "student@example.invalid",
  company: "Invented Co",
  revision: 2,
};
const draft = {
  month: period,
  minutes: 150,
  name: profile.name,
  email: profile.email,
  company: profile.company,
  state: "draft",
  revision: 3,
};
const overview = (over: Record<string, unknown> = {}) => ({
  kind: "ready" as const,
  value: {
    month: period,
    period: { start: "2026-11-30", end: "2026-12-06" },
    open: true,
    entry: draft,
    rate: { id: rateId, cents: 12000 },
    sample: true,
    ...over,
  },
});
const plan = (state: string) => ({
  id: planId,
  state,
  revision: 4,
  terms: { cadence: "monthly", courses: [], sample: true },
});
const receipt = {
  id: enrolmentId,
  enrolledAt: "2026-12-01T00:00:00.000Z",
  withdrawnAt: null,
  digest: "a".repeat(64),
  manifest: {
    programId: "foundation",
    programVersion: 1,
    termId: "t",
    termVersion: 1,
    title: "Applied AI foundations",
    simulation: true,
    lessons: [{ id: "lesson-1", version: 2, outcome: "Choose a useful task." }],
  },
  activity: [],
};
function stores() {
  const ready = (value: unknown) =>
    vi.fn(async (..._args: unknown[]) => ({ kind: "ready", value }));
  return {
    billingProfiles: {
      read: ready(profile),
      suggest: ready(profile),
      save: ready({ ...profile, revision: 3 }),
    },
    invoices: {
      coachingOverview: vi.fn(async () => overview()),
      overview: vi.fn(async () => ({
        kind: "ready",
        value: { plans: [plan("offered")], unavailable: {} },
      })),
      saveCoaching: ready({ month: period, revision: 4 }),
      submitCoaching: ready({ month: period, revision: 4 }),
      recallCoaching: ready({ month: period, revision: 5 }),
      accept: ready({ invoiceId: "88888888-8888-4888-8888-888888888888" }),
      cancel: ready({ cancelled: true }),
    },
    programs: {
      overview: ready({
        manifest: receipt.manifest,
        digest: receipt.digest,
        revision: 9,
        state: "open",
        availability: "ready",
        remaining: 5,
        lessons: [],
      }),
      mine: ready(null),
      enroll: ready(receipt),
      withdraw: ready({ ...receipt, withdrawnAt: "2026-12-03T00:00:00.000Z" }),
    },
  };
}
type Fakes = ReturnType<typeof stores>;
function log(begin: unknown = { kind: "ready", id: "row" }) {
  return {
    begin: vi.fn(async () => begin),
    finish: vi.fn(async () => undefined),
  };
}
function setup(
  over: {
    fakes?: Fakes;
    changes?: ReturnType<typeof log>;
    now?: () => number;
    key?: string;
    held?: ReturnType<typeof confirmations>;
  } = {},
) {
  const fakes = over.fakes ?? stores(),
    changes = over.changes ?? log(),
    held = over.held ?? confirmations(over.now),
    context: ChangeContext = {
      keyId: over.key ?? keyId,
      log: changes as unknown as AgentChanges,
      confirmations: held,
    },
    server = agentServer(
      { ...base, changes: fakes as unknown as ChangeStores },
      {},
      token,
      undefined,
      context,
    );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await server.call(name, args)) as ToolResult;
  return { fakes, changes, held, server, call };
}
const text = (result: ToolResult) =>
  (result.content[0] as { text: string }).text;
const body = (result: ToolResult) =>
  result.structuredContent as Record<string, unknown>;

it("MCPWRITE-01 a key that can't make changes has the read tools only, and a write tool's name is unknown to it", async () => {
  const fakes = stores();
  const server = agentServer(
    { ...base, changes: fakes as unknown as ChangeStores },
    {},
    token,
    undefined,
  );
  expect(server.tools.map((tool) => tool.name)).toEqual(MCP_TOOL_NAMES);
  expect(server.instructions).toContain("cannot change anything");
  for (const name of WRITE_TOOL_NAMES)
    expect(server.call(name, { period, hours: 1 })).toBeNull();
  expect(fakes.invoices.saveCoaching).not.toHaveBeenCalled();
});

it("MCPWRITE-02 a key that can make changes lists eighty-three write tools after the read tools, none marked read-only", () => {
  const { server } = setup();
  expect(WRITE_TOOL_NAMES).toEqual([
    "save_billing_details",
    "save_coaching_hours",
    "request_invoice",
    "recall_invoice_request",
    "accept_course_proposal",
    "cancel_future_billing",
    "enrol_in_course",
    "withdraw_from_course",
    "send_support_request",
    "withdraw_support_request",
    "create_notebook",
    "save_notebook",
    "record_feedback_decision",
    "delete_notebook",
    "update_profile",
    "allow_record_downloads",
    "stop_record_downloads",
    "join_circle",
    "leave_circle",
    "enable_circle_sharing",
    "withdraw_circle_sharing",
    "post_circle_question",
    "post_circle_reply",
    "withdraw_circle_post",
    "report_circle_post",
    "request_circle_post_review",
    "withdraw_circle_post_review",
    "register_for_event",
    "withdraw_event_registration",
    "save_contribution_draft",
    "edit_contribution_draft",
    "submit_contribution",
    "withdraw_contribution",
    "share_contribution",
    "unshare_contribution",
    "save_workflow_note",
    "withdraw_workflow_note",
    "open_lesson",
    "start_lesson",
    "complete_lesson",
    "save_lesson_usefulness",
    "withdraw_lesson_usefulness",
    "save_practice_note",
    "withdraw_practice_note",
    "start_practice_session",
    "respond_in_practice_session",
    "request_practice_suggestion",
    "withdraw_practice_session",
    "choose_assignment",
    "start_assignment_attempt",
    "save_assignment_draft",
    "submit_assignment_attempt",
    "revise_assignment_attempt",
    "delete_assignment_attempt",
    "save_assignment_reflection",
    "delete_assignment_reflection",
    "create_milestone",
    "update_milestone",
    "delete_milestone",
    "turn_on_career_planning",
    "turn_off_career_planning",
    "add_career_record",
    "update_career_record",
    "delete_career_record",
    "add_career_draft",
    "update_career_draft",
    "approve_career_draft",
    "revoke_career_draft_approval",
    "delete_career_draft",
    "save_starter_exercise",
    "withdraw_starter_exercise",
    "save_evidence_text",
    "revise_evidence",
    "send_evidence_for_review",
    "stop_evidence_review_access",
    "delete_evidence",
    "permit_ai_simulation",
    "withdraw_ai_simulation_permission",
    "queue_ai_simulation",
    "queue_metered_ai_simulation",
    "run_ai_simulation",
    "copy_provided_example",
    "copy_assignment_submission",
  ]);
  expect(server.tools.map((tool) => tool.name)).toEqual([
    ...MCP_TOOL_NAMES,
    ...WRITE_TOOL_NAMES,
  ]);
  expect(server.instructions).not.toContain("cannot change anything");
  const written = server.tools.filter((tool) =>
    WRITE_TOOL_NAMES.includes(tool.name),
  );
  for (const tool of written) {
    expect(tool.annotations).toMatchObject({
      readOnlyHint: false,
      openWorldHint: false,
    });
    expect(tool.inputSchema.additionalProperties).toBe(false);
    // No tool takes a student reference: it is always the key's owner.
    expect(Object.keys(tool.inputSchema.properties)).not.toContain("ownerId");
  }
  const twoStep = written.filter(
    (tool) => "confirmationCode" in tool.inputSchema.properties,
  );
  expect(twoStep.map((tool) => tool.name)).toEqual([
    "request_invoice",
    "accept_course_proposal",
    "cancel_future_billing",
    "enrol_in_course",
    "withdraw_from_course",
    "send_support_request",
    "withdraw_support_request",
    "delete_notebook",
    "allow_record_downloads",
    "leave_circle",
    "enable_circle_sharing",
    "withdraw_circle_sharing",
    "post_circle_question",
    "post_circle_reply",
    "withdraw_circle_post",
    "request_circle_post_review",
    "withdraw_circle_post_review",
    "register_for_event",
    "withdraw_event_registration",
    "submit_contribution",
    "withdraw_contribution",
    "share_contribution",
    "unshare_contribution",
    "withdraw_workflow_note",
    "complete_lesson",
    "withdraw_lesson_usefulness",
    "save_practice_note",
    "withdraw_practice_note",
    "start_practice_session",
    "request_practice_suggestion",
    "withdraw_practice_session",
    "submit_assignment_attempt",
    "revise_assignment_attempt",
    "delete_assignment_attempt",
    "delete_assignment_reflection",
    "delete_milestone",
    "turn_off_career_planning",
    "delete_career_record",
    "delete_career_draft",
    "withdraw_starter_exercise",
    "save_evidence_text",
    "revise_evidence",
    "send_evidence_for_review",
    "stop_evidence_review_access",
    "delete_evidence",
    "permit_ai_simulation",
    "withdraw_ai_simulation_permission",
    "queue_metered_ai_simulation",
    "copy_provided_example",
    "copy_assignment_submission",
  ]);
  for (const tool of twoStep) expect(tool.description).toContain("two calls");
});

it("MCPWRITE-02 saving hours and billing details calls the form's store method as the key's owner and records the change first", async () => {
  const { fakes, changes, call } = setup();
  const order: string[] = [];
  changes.begin.mockImplementation(async () => {
    order.push("begin");
    return { kind: "ready", id: "row" };
  });
  fakes.invoices.saveCoaching.mockImplementation(async () => {
    order.push("store");
    return { kind: "ready", value: { month: period, revision: 4 } };
  });
  changes.finish.mockImplementation(async () => {
    order.push("finish");
  });
  const saved = await call("save_coaching_hours", {
    period,
    hours: 3,
    minutes: 15,
  });
  expect(body(saved)).toEqual({
    changed: true,
    periodKey: period,
    hours: 3,
    minutes: 15,
    state: "draft",
  });
  expect(order).toEqual(["begin", "store", "finish"]);
  expect(changes.begin).toHaveBeenCalledWith(keyId, "save_coaching_hours");
  expect(changes.finish).toHaveBeenCalledWith("row", "changed");
  const [as, input] = fakes.invoices.saveCoaching.mock.calls[0] as unknown as [
    string,
    Record<string, unknown>,
  ];
  expect(as).toBe(token);
  expect(input).toEqual({
    month: period,
    minutes: 195,
    name: profile.name,
    email: profile.email,
    company: profile.company,
    expectedRevision: 3,
    operationId: input.operationId,
  });
  expect(input.operationId).toMatch(/^[0-9a-f-]{36}$/);

  const billing = await call("save_billing_details", {
    name: "New Name",
    email: "new@example.invalid",
    company: "New Co",
  });
  expect(body(billing)).toMatchObject({ changed: true });
  expect(fakes.billingProfiles.save).toHaveBeenCalledWith(token, {
    name: "New Name",
    email: "new@example.invalid",
    company: "New Co",
    revision: 2,
  });
});

it("MCPWRITE-03 requesting an invoice takes two calls: the first changes nothing and states what would be requested", async () => {
  const { fakes, changes, call } = setup();
  const preview = await call("request_invoice", { period });
  expect(preview.isError).toBeUndefined();
  expect(body(preview)).toMatchObject({
    changed: false,
    willChange: {
      periodKey: period,
      hours: 2,
      minutes: 30,
      ratePerHourCents: 12000,
      subtotalCents: 30000,
      sample: true,
    },
    expiresInSeconds: CONFIRMATION_MINUTES * 60,
  });
  expect(fakes.invoices.submitCoaching).not.toHaveBeenCalled();
  expect(changes.begin).not.toHaveBeenCalled();
  const confirmationCode = body(preview).confirmationCode as string;
  expect(confirmationCode).toMatch(/^[a-f0-9]{32}$/);

  const done = await call("request_invoice", { period, confirmationCode });
  expect(body(done)).toMatchObject({ changed: true, periodKey: period });
  const [as, input] = fakes.invoices.submitCoaching.mock
    .calls[0] as unknown as [string, Record<string, unknown>];
  expect(as).toBe(token);
  // What the preview read is what is requested: the same revision and rate.
  expect(input).toMatchObject({
    month: period,
    rateId,
    sample: true,
    expectedRevision: 3,
  });
  expect(changes.begin).toHaveBeenCalledWith(keyId, "request_invoice");
  expect(changes.finish).toHaveBeenCalledWith("row", "changed");
});

it("MCPWRITE-04 a code works once, for its own key, tool and arguments, for five minutes", async () => {
  let at = 1_000_000;
  const held = confirmations(() => at);
  const { fakes, call } = setup({ held });
  const fresh = async () =>
    body(await call("request_invoice", { period })).confirmationCode as string;
  const refusedCode = async (result: Promise<ToolResult>) => {
    const answered = await result;
    expect(answered.isError).toBe(true);
    expect(text(answered)).toContain("code");
    expect(fakes.invoices.submitCoaching).not.toHaveBeenCalled();
  };
  // Unknown, and not a string.
  await refusedCode(
    call("request_invoice", { period, confirmationCode: "0".repeat(32) }),
  );
  await refusedCode(call("request_invoice", { period, confirmationCode: 7 }));
  // Other arguments.
  let code = await fresh();
  await refusedCode(
    call("request_invoice", { period: "2026-12-07", confirmationCode: code }),
  );
  // Another tool.
  await refusedCode(call("withdraw_from_course", { confirmationCode: code }));
  // Another key.
  const other = setup({ held, key: otherKey });
  const fromOther = await other.call("request_invoice", {
    period,
    confirmationCode: code,
  });
  expect(fromOther.isError).toBe(true);
  expect(other.fakes.invoices.submitCoaching).not.toHaveBeenCalled();
  // Too late.
  at += CONFIRMATION_MINUTES * 60_000;
  await refusedCode(
    call("request_invoice", { period, confirmationCode: code }),
  );
  // Used.
  code = await fresh();
  expect(
    body(await call("request_invoice", { period, confirmationCode: code })),
  ).toMatchObject({ changed: true });
  fakes.invoices.submitCoaching.mockClear();
  await refusedCode(
    call("request_invoice", { period, confirmationCode: code }),
  );
});

it("MCPWRITE-04 when the record changed after the preview the store refuses and that is recorded", async () => {
  const { fakes, changes, call } = setup();
  const code = body(await call("request_invoice", { period }))
    .confirmationCode as string;
  fakes.invoices.submitCoaching.mockResolvedValueOnce({
    kind: "conflict",
  } as never);
  const answered = await call("request_invoice", {
    period,
    confirmationCode: code,
  });
  expect(answered.isError).toBe(true);
  expect(text(answered)).toContain("Nothing was changed");
  expect(changes.finish).toHaveBeenCalledWith("row", "refused");
});

it("MCPWRITE-05 when the change can't be recorded, or the key no longer works, the store is not called", async () => {
  for (const [begin, words] of [
    [{ kind: "denied" }, "can't change this account"],
    [{ kind: "unavailable" }, "could not be recorded"],
  ] as const) {
    const changes = log(begin);
    const { fakes, call } = setup({ changes });
    const answered = await call("save_coaching_hours", { period, hours: 1 });
    expect(answered.isError).toBe(true);
    expect(text(answered)).toContain(words);
    expect(fakes.invoices.saveCoaching).not.toHaveBeenCalled();
    expect(changes.finish).not.toHaveBeenCalled();
  }
});

it("MCPWRITE-02 recalling a request is one call and puts the hours back to a draft", async () => {
  const { fakes, changes, call } = setup();
  fakes.invoices.coachingOverview.mockResolvedValue(
    overview({ entry: { ...draft, state: "submitted", revision: 6 } }),
  );
  expect(body(await call("recall_invoice_request", { period }))).toEqual({
    changed: true,
    periodKey: period,
    state: "draft",
  });
  expect(fakes.invoices.recallCoaching).toHaveBeenCalledWith(token, {
    month: period,
    expectedRevision: 6,
    operationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
  });
  expect(changes.begin).toHaveBeenCalledWith(keyId, "recall_invoice_request");
});

it("MCPWRITE-06 proposals and courses each take two calls and then do what their form does", async () => {
  const { fakes, changes, call } = setup();
  const twice = async (name: string, args: Record<string, unknown> = {}) => {
    const preview = body(await call(name, args));
    expect(preview.changed).toBe(false);
    expect(changes.begin).not.toHaveBeenCalledWith(keyId, name);
    const done = await call(name, {
      ...args,
      confirmationCode: preview.confirmationCode,
    });
    expect(changes.begin).toHaveBeenCalledWith(keyId, name);
    return { preview, done: body(done) };
  };

  const accepted = await twice("accept_course_proposal", {
    proposalId: planId,
  });
  expect(accepted.preview.willChange).toMatchObject({
    proposalId: planId,
    terms: plan("offered").terms,
    noLongerOffered: [],
    billTo: {
      name: profile.name,
      email: profile.email,
      company: profile.company,
    },
  });
  expect(accepted.done).toEqual({
    changed: true,
    proposalId: planId,
    invoiceId: "88888888-8888-4888-8888-888888888888",
  });
  expect(fakes.invoices.accept).toHaveBeenCalledWith(token, {
    planId,
    expectedRevision: 4,
    operationId: expect.any(String),
    name: profile.name,
    email: profile.email,
    company: profile.company,
  });

  fakes.invoices.overview.mockResolvedValue({
    kind: "ready",
    value: { plans: [plan("active")], unavailable: {} },
  });
  const cancelled = await twice("cancel_future_billing", {
    proposalId: planId,
  });
  expect(cancelled.done).toEqual({
    changed: true,
    proposalId: planId,
    cancelled: true,
  });
  expect(fakes.invoices.cancel).toHaveBeenCalledWith(token, {
    planId,
    expectedRevision: 4,
    operationId: expect.any(String),
  });

  const enrolled = await twice("enrol_in_course");
  expect(enrolled.preview.willChange).toMatchObject({
    course: "Applied AI foundations",
    placesLeft: 5,
  });
  expect(enrolled.done).toMatchObject({
    changed: true,
    enrolment: { id: enrolmentId },
  });
  const [as, key, intent] = fakes.programs.enroll.mock.calls[0] as unknown as [
    string,
    string,
    unknown,
  ];
  expect(as).toBe(token);
  expect(key).toMatch(/^[0-9a-f-]{36}$/);
  expect(intent).toEqual({
    programVersion: 1,
    termVersion: 1,
    revision: 9,
    digest: receipt.digest,
  });

  fakes.programs.mine.mockResolvedValue({
    kind: "ready",
    value: receipt,
  } as never);
  const withdrawn = await twice("withdraw_from_course");
  expect(withdrawn.preview.willChange).toEqual({
    course: "Applied AI foundations",
    enrolledAt: receipt.enrolledAt,
  });
  expect(withdrawn.done).toMatchObject({ changed: true });
  expect(fakes.programs.withdraw).toHaveBeenCalledWith(token, enrolmentId);
});

it("MCPWRITE-02 hours are saved with the recipient the page would use, and a missing one is asked for first", async () => {
  // Nothing saved on My account yet: the draft's own recipient is kept.
  const first = setup();
  first.fakes.billingProfiles.suggest.mockResolvedValue({
    kind: "ready",
    value: { ...profile, name: "Suggested", revision: 0 },
  });
  await first.call("save_coaching_hours", { hours: 1 });
  expect(first.fakes.invoices.coachingOverview).toHaveBeenCalledWith(
    token,
    undefined,
  );
  expect(first.fakes.invoices.saveCoaching.mock.calls[0]![1]).toMatchObject({
    name: draft.name,
    minutes: 60,
  });
  // No draft yet: the suggested recipient, with no company.
  const second = setup();
  second.fakes.invoices.coachingOverview.mockResolvedValue(
    overview({ entry: null }),
  );
  second.fakes.billingProfiles.suggest.mockResolvedValue({
    kind: "ready",
    value: { ...profile, name: "Suggested", company: null, revision: 0 },
  } as never);
  await second.call("save_coaching_hours", { hours: 0, minutes: 30 });
  expect(second.fakes.invoices.saveCoaching.mock.calls[0]![1]).toMatchObject({
    name: "Suggested",
    company: "",
    minutes: 30,
    expectedRevision: 0,
  });
  // No billing details anywhere: as the form, a draft saves without an
  // invoice email, under the student's own name.
  const third = setup();
  third.fakes.invoices.coachingOverview.mockResolvedValue(
    overview({ entry: null, displayName: "Invented Sam" }),
  );
  third.fakes.billingProfiles.suggest.mockResolvedValue({
    kind: "ready",
    value: null,
  } as never);
  await third.call("save_coaching_hours", { hours: 1 });
  expect(third.fakes.invoices.saveCoaching.mock.calls[0]![1]).toMatchObject({
    name: "Invented Sam",
    email: "",
    company: "",
  });
  // Without that feature a draft keeps its own name; a first one has none.
  const fourth = setup();
  delete (fourth.fakes as Partial<Fakes>).billingProfiles;
  fourth.fakes.invoices.coachingOverview.mockResolvedValue(
    overview({ entry: { ...draft, email: "" } }),
  );
  await fourth.call("save_coaching_hours", { hours: 1 });
  expect(fourth.fakes.invoices.saveCoaching.mock.calls[0]![1]).toMatchObject({
    name: draft.name,
    email: "",
  });
  fourth.fakes.invoices.coachingOverview.mockResolvedValue(
    overview({ entry: null }),
  );
  await fourth.call("save_coaching_hours", { hours: 1 });
  expect(fourth.fakes.invoices.saveCoaching.mock.calls[1]![1]).toMatchObject({
    name: "Student",
  });
  // A suggested name with no email yet is used before the display name.
  const fifth = setup();
  fifth.fakes.invoices.coachingOverview.mockResolvedValue(
    overview({ entry: null }),
  );
  fifth.fakes.billingProfiles.suggest.mockResolvedValue({
    kind: "ready",
    value: { name: "Suggested", email: "", company: null, revision: 0 },
  } as never);
  await fifth.call("save_coaching_hours", { hours: 1 });
  expect(fifth.fakes.invoices.saveCoaching.mock.calls[0]![1]).toMatchObject({
    name: "Suggested",
    email: "",
  });
});

it("AC3 a write tool refuses what its form would refuse, in words, and changes nothing", async () => {
  const says = async (
    arrange: (fakes: Fakes) => void,
    name: string,
    args: Record<string, unknown>,
    words: string,
  ) => {
    const made = setup();
    arrange(made.fakes);
    const answered = await made.call(name, args);
    expect(answered.isError, `${name}: ${words}`).toBe(true);
    expect(text(answered)).toContain(words);
    expect(made.changes.begin).not.toHaveBeenCalled();
  };
  const nothing = () => {};
  const kind = (value: string) => ({ kind: value }) as never;
  // Arguments.
  for (const [name, args] of [
    ["save_billing_details", { name: "A", email: "a@example.invalid" }],
    ["save_billing_details", { name: "A", email: 1, company: "C" }],
    ["save_billing_details", { name: 1, email: "a", company: "C" }],
    ["save_coaching_hours", { hours: -1 }],
    ["save_coaching_hours", { hours: 10000 }],
    ["save_coaching_hours", { hours: 1, minutes: 60 }],
    ["save_coaching_hours", { hours: 1, ownerId: "x" }],
    ["save_coaching_hours", {}],
    ["request_invoice", {}],
    ["request_invoice", { period, extra: true }],
    ["recall_invoice_request", {}],
    ["accept_course_proposal", {}],
    ["cancel_future_billing", {}],
    ["enrol_in_course", { course: "x" }],
  ] as const)
    await says(nothing, name, args, "isn't valid");
  // A feature the site hasn't set up.
  const without = (area: keyof Fakes) => (fakes: Fakes) => {
    delete (fakes as Partial<Fakes>)[area];
  };
  for (const [area, name, args] of [
    [
      "billingProfiles",
      "save_billing_details",
      { name: "A", email: "a@example.invalid", company: "C" },
    ],
    ["invoices", "save_coaching_hours", { hours: 1 }],
    ["invoices", "request_invoice", { period }],
    ["invoices", "recall_invoice_request", { period }],
    ["invoices", "accept_course_proposal", { proposalId: planId }],
    ["programs", "enrol_in_course", {}],
    ["programs", "withdraw_from_course", {}],
  ] as const)
    await says(without(area), name, args, "isn't set up");
  // A read the store refuses.
  await says(
    (f) => f.billingProfiles.read.mockResolvedValue(kind("denied")),
    "save_billing_details",
    { name: "A", email: "a@example.invalid", company: "C" },
    "can't read this account",
  );
  for (const name of [
    "save_coaching_hours",
    "request_invoice",
    "recall_invoice_request",
  ])
    await says(
      (f) => f.invoices.coachingOverview.mockResolvedValue(kind("invalid")),
      name,
      { period, ...(name === "save_coaching_hours" ? { hours: 1 } : {}) },
      "isn't valid",
    );
  await says(
    (f) => f.billingProfiles.suggest.mockResolvedValue(kind("unavailable")),
    "save_coaching_hours",
    { hours: 1 },
    "right now",
  );
  await says(
    (f) => f.billingProfiles.read.mockResolvedValue(kind("unavailable")),
    "request_invoice",
    { period },
    "right now",
  );
  await says(
    (f) => f.invoices.overview.mockResolvedValue(kind("denied")),
    "accept_course_proposal",
    { proposalId: planId },
    "can't read this account",
  );
  await says(
    (f) => f.billingProfiles.suggest.mockResolvedValue(kind("unavailable")),
    "accept_course_proposal",
    { proposalId: planId },
    "right now",
  );
  for (const [name, read] of [
    ["enrol_in_course", "denied"],
    ["enrol_in_course", "unavailable"],
    ["withdraw_from_course", "denied"],
    ["withdraw_from_course", "unavailable"],
  ] as const)
    await says(
      (f) => f.programs.mine.mockResolvedValue(kind(read)),
      name,
      {},
      read === "denied" ? "can't read this account" : "right now",
    );
  await says(
    (f) => f.programs.overview.mockResolvedValue(kind("unavailable")),
    "enrol_in_course",
    {},
    "right now",
  );
  // The state the form would not offer the action in.
  const entry = (over: Record<string, unknown> | null) => (f: Fakes) =>
    f.invoices.coachingOverview.mockResolvedValue(
      overview({ entry: over && { ...draft, ...over } }),
    );
  await says(
    entry({ state: "submitted" }),
    "save_coaching_hours",
    { hours: 1 },
    "already requested or invoiced",
  );
  await says(
    (f) =>
      f.invoices.coachingOverview.mockResolvedValue(overview({ open: false })),
    "save_coaching_hours",
    { hours: 1 },
    "isn't open for hours",
  );
  await says(
    entry({ state: "invoiced" }),
    "request_invoice",
    { period },
    "already requested or invoiced",
  );
  await says(entry(null), "request_invoice", { period }, "no hours are saved");
  await says(
    (f) =>
      f.invoices.coachingOverview.mockResolvedValue(overview({ rate: null })),
    "request_invoice",
    { period },
    "no hourly rate",
  );
  await says(
    (f) =>
      f.invoices.coachingOverview.mockResolvedValue(
        overview({ rate: { id: rateId, cents: 1_000_000_000 } }),
      ),
    "request_invoice",
    { period },
    "over the invoice amount limit",
  );
  for (const value of [null, { ...profile, company: null }])
    await says(
      (f) =>
        f.billingProfiles.read.mockResolvedValue({
          kind: "ready",
          value,
        } as never),
      "request_invoice",
      { period },
      "company name and invoice email",
    );
  await says(
    entry({ state: "draft" }),
    "recall_invoice_request",
    { period },
    "no invoice request awaiting review",
  );
  await says(
    entry(null),
    "recall_invoice_request",
    { period },
    "no invoice request awaiting review",
  );
  await says(
    nothing,
    "accept_course_proposal",
    { proposalId: enrolmentId },
    "Nothing was found",
  );
  await says(
    nothing,
    "cancel_future_billing",
    { proposalId: planId },
    "not active",
  );
  await says(
    (f) =>
      f.invoices.overview.mockResolvedValue({
        kind: "ready",
        value: { plans: [plan("active")], unavailable: {} },
      }),
    "accept_course_proposal",
    { proposalId: planId },
    "not on offer",
  );
  await says(
    (f) =>
      f.billingProfiles.suggest.mockResolvedValue({
        kind: "ready",
        value: { ...profile, email: "" },
      }),
    "accept_course_proposal",
    { proposalId: planId },
    "save_billing_details",
  );
  await says(
    (f) =>
      f.programs.mine.mockResolvedValue({
        kind: "ready",
        value: receipt,
      } as never),
    "enrol_in_course",
    {},
    "already enrolled",
  );
  for (const [availability, words] of [
    ["full", "course is full"],
    ["closed", "isn't open for enrolment"],
  ] as const)
    await says(
      (f) =>
        f.programs.overview.mockResolvedValue({
          kind: "ready",
          value: { manifest: receipt.manifest, availability },
        } as never),
      "enrol_in_course",
      {},
      words,
    );
  await says(nothing, "withdraw_from_course", {}, "not enrolled");
  await says(
    (f) =>
      f.programs.mine.mockResolvedValue({
        kind: "ready",
        value: { ...receipt, withdrawnAt: "2026-12-02T00:00:00.000Z" },
      } as never),
    "withdraw_from_course",
    {},
    "not enrolled",
  );
});

it("AC3 AC5 a store's refusal is said in words and recorded; a failure is recorded as uncertain", async () => {
  const refuses = async (
    name: string,
    args: Record<string, unknown>,
    arrange: (fakes: Fakes) => void,
    words: string,
    outcome: string,
  ) => {
    const made = setup();
    arrange(made.fakes);
    let answered = await made.call(name, args);
    const code = answered.structuredContent?.confirmationCode;
    if (code)
      answered = await made.call(name, { ...args, confirmationCode: code });
    expect(answered.isError, name).toBe(true);
    expect(text(answered)).toContain(words);
    expect(made.changes.finish).toHaveBeenCalledWith("row", outcome);
  };
  const kind = (value: string) => ({ kind: value }) as never;
  const billing = { name: "A", email: "a@example.invalid", company: "C" };
  await refuses(
    "save_billing_details",
    billing,
    (f) => f.billingProfiles.save.mockResolvedValue(kind("invalid")),
    "aren't accepted",
    "refused",
  );
  await refuses(
    "save_coaching_hours",
    { hours: 1 },
    (f) => f.invoices.saveCoaching.mockResolvedValue(kind("conflict")),
    "changed since it was read",
    "refused",
  );
  await refuses(
    "save_coaching_hours",
    { hours: 1 },
    (f) => f.invoices.saveCoaching.mockResolvedValue(kind("unavailable")),
    "outcome is uncertain",
    "uncertain",
  );
  await refuses(
    "save_coaching_hours",
    { hours: 1 },
    (f) => f.invoices.saveCoaching.mockRejectedValue(Error("down")),
    "outcome is uncertain",
    "uncertain",
  );
  await refuses(
    "save_coaching_hours",
    { hours: 1 },
    (f) => f.invoices.saveCoaching.mockResolvedValue(kind("something-new")),
    "aren't accepted",
    "refused",
  );
  await refuses(
    "recall_invoice_request",
    { period },
    (f) => {
      f.invoices.coachingOverview.mockResolvedValue(
        overview({ entry: { ...draft, state: "submitted" } }),
      );
      f.invoices.recallCoaching.mockResolvedValue(kind("conflict"));
    },
    "changed since it was read",
    "refused",
  );
  await refuses(
    "accept_course_proposal",
    { proposalId: planId },
    (f) => f.invoices.accept.mockResolvedValue(kind("not-found")),
    "nothing was found",
    "refused",
  );
  await refuses(
    "cancel_future_billing",
    { proposalId: planId },
    (f) => {
      f.invoices.overview.mockResolvedValue({
        kind: "ready",
        value: { plans: [plan("active")], unavailable: {} },
      });
      f.invoices.cancel.mockResolvedValue(kind("denied"));
    },
    "can't change this account",
    "refused",
  );
  for (const [refusal, words] of [
    ["stale", "course changed"],
    ["full", "course is full"],
    ["closed", "isn't open for enrolment"],
  ] as const)
    await refuses(
      "enrol_in_course",
      {},
      (f) => f.programs.enroll.mockResolvedValue(kind(refusal)),
      words,
      "refused",
    );
  await refuses(
    "withdraw_from_course",
    {},
    (f) => {
      f.programs.mine.mockResolvedValue({
        kind: "ready",
        value: receipt,
      } as never);
      f.programs.withdraw.mockResolvedValue(kind("conflict"));
    },
    "changed since it was read",
    "refused",
  );
  // A billing profile saved with no company comes back as null.
  const made = setup();
  made.fakes.billingProfiles.save.mockResolvedValue({
    kind: "ready",
    value: { ...profile, company: undefined },
  } as never);
  made.fakes.billingProfiles.read.mockResolvedValue({
    kind: "ready",
    value: null,
  } as never);
  expect(body(await made.call("save_billing_details", billing))).toEqual({
    changed: true,
    name: profile.name,
    email: profile.email,
    company: null,
  });
  expect(made.fakes.billingProfiles.save.mock.calls[0]![1]).toMatchObject({
    revision: 0,
  });
});

it("AC3 a store that fails while a tool is reading is unavailable, never a crash", async () => {
  const { fakes, changes, call } = setup();
  fakes.invoices.coachingOverview.mockRejectedValue(Error("down"));
  const answered = await call("request_invoice", { period });
  expect(answered.isError).toBe(true);
  expect(text(answered)).toContain("right now");
  expect(changes.begin).not.toHaveBeenCalled();
});

it("MCPWRITE-05 a key is limited to its changes a minute, and a slowed change is not attempted", async () => {
  const fakes = stores(),
    changes = log(),
    slowed = vi.fn(() => 12);
  const server = agentServer(
    { ...base, changes: fakes as unknown as ChangeStores },
    {},
    token,
    undefined,
    {
      keyId,
      log: changes as unknown as AgentChanges,
      confirmations: confirmations(),
      slowed,
    },
  );
  const answered = (await server.call("save_coaching_hours", {
    hours: 1,
  })) as ToolResult;
  expect(text(answered)).toContain("Wait 12 seconds");
  expect(slowed).toHaveBeenCalledWith(keyId);
  expect(changes.begin).not.toHaveBeenCalled();
  expect(fakes.invoices.saveCoaching).not.toHaveBeenCalled();
});

it("MCPWRITE-04 a key holds a bounded number of codes; the oldest goes first", () => {
  let at = 0,
    n = 0;
  const held = confirmations(
    () => at,
    () => String(n++),
  );
  for (let i = 0; i < CONFIRMATIONS_PER_KEY + 1; i++)
    held.issue(keyId, "request_invoice", { period }, i);
  expect(held.redeem(keyId, "request_invoice", { period }, "0")).toBeNull();
  expect(held.redeem(keyId, "request_invoice", { period }, "1")).toEqual({
    bound: 1,
  });
  // Argument order does not matter; the code itself is not an argument.
  held.issue(keyId, "t", { a: 1, b: 2 }, "bound");
  expect(
    held.redeem(
      keyId,
      "t",
      { b: 2, confirmationCode: String(n - 1), a: 1 },
      String(n - 1),
    ),
  ).toEqual({ bound: "bound" });
  // Codes that ran out are dropped when the next is issued.
  const late = held.issue(otherKey, "t", {}, null).code;
  at += CONFIRMATION_MINUTES * 60_000;
  const fresh = held.issue(otherKey, "t", {}, null).code;
  expect(held.redeem(otherKey, "t", {}, late)).toBeNull();
  expect(held.redeem(otherKey, "t", {}, fresh)).toEqual({ bound: null });
  // The whole store is bounded too.
  const many = confirmations(
    () => 0,
    () => String(n++),
  );
  const first = many.issue("key-0", "t", {}, null).code;
  for (let i = 1; i <= 10_000; i++) many.issue(`key-${i}`, "t", {}, null);
  expect(many.redeem("key-0", "t", {}, first)).toBeNull();
  // The default codes are random.
  expect(confirmations().issue(keyId, "t", {}, null).code).toMatch(
    /^[a-f0-9]{32}$/,
  );
});

it("AC3 without the billing details feature a request still previews, an acceptance asks for them, and the read tools still answer", async () => {
  const made = setup();
  delete (made.fakes as Partial<Fakes>).billingProfiles;
  expect(
    body(await made.call("request_invoice", { period })).willChange,
  ).toMatchObject({ billTo: { company: profile.company } });
  // The draft itself must name a company and an invoice email.
  for (const missing of [{ company: null }, { email: "" }]) {
    made.fakes.invoices.coachingOverview.mockResolvedValue(
      overview({ entry: { ...draft, ...missing } }),
    );
    expect(text(await made.call("request_invoice", { period }))).toContain(
      "company name and invoice email",
    );
  }
  expect(
    text(await made.call("accept_course_proposal", { proposalId: planId })),
  ).toContain("save_billing_details");

  const bare = setup();
  bare.fakes.billingProfiles.suggest.mockResolvedValue({
    kind: "ready",
    value: { ...profile, company: null },
  } as never);
  expect(
    body(await bare.call("accept_course_proposal", { proposalId: planId }))
      .willChange,
  ).toMatchObject({ billTo: { company: "" } });
  // A read tool is answered by the student server underneath.
  vi.mocked(members.session).mockResolvedValue({ kind: "ended" } as never);
  expect(text(await bare.call("whoami"))).toContain("can't read this account");
  expect(bare.server.call("no_such_tool", {})).toBeNull();
});

it("AC3 on a site with none of these features set up, a write tool says so and nothing is recorded", async () => {
  const changes = log();
  const server = agentServer(base, {}, token, undefined, {
    keyId,
    log: changes as unknown as AgentChanges,
    confirmations: confirmations(),
  });
  const answered = (await server.call("save_coaching_hours", {
    hours: 1,
  })) as ToolResult;
  expect(text(answered)).toContain("isn't set up");
  expect(changes.begin).not.toHaveBeenCalled();
});

it("MCPWRITE-03 a request goes to the student's current billing details, or the hours are saved again first", async () => {
  for (const changed of [
    { name: "New Name" },
    { email: "new@example.invalid" },
    { company: "New Co" },
  ]) {
    const { fakes, held, call } = setup();
    fakes.billingProfiles.read.mockResolvedValue({
      kind: "ready",
      value: { ...profile, ...changed },
    });
    const answered = await call("request_invoice", { period });
    expect(answered.isError).toBe(true);
    expect(text(answered)).toContain("Save the hours again");
    expect(answered.structuredContent).toBeUndefined();
    expect(held.holds(keyId, "request_invoice", { period }, "x")).toBe(false);
  }
});

it("MCPWRITE-06 a student who withdrew isn't enrolled again, as on the page, and an earlier receipt is never reported as a change", async () => {
  const gone = { ...receipt, withdrawnAt: "2026-12-02T00:00:00.000Z" };
  const { fakes, changes, call } = setup();
  const code = body(await call("enrol_in_course")).confirmationCode as string;
  // Withdrawn between the two calls: the store answers the earlier receipt.
  fakes.programs.enroll.mockResolvedValue({ kind: "ready", value: gone });
  const answered = await call("enrol_in_course", { confirmationCode: code });
  expect(answered.isError).toBe(true);
  expect(text(answered)).toContain("isn't open for enrolment");
  expect(changes.finish).toHaveBeenCalledWith("row", "refused");
  // And the first call says so before any code is given.
  fakes.programs.mine.mockResolvedValue({
    kind: "ready",
    value: gone,
  } as never);
  const refusedFirst = await call("enrol_in_course");
  expect(text(refusedFirst)).toContain("you withdrew from this course");
  expect(refusedFirst.structuredContent).toBeUndefined();
});

it("MCPWRITE-04 MCPWRITE-05 a code is spent only once its change is admitted and recorded", async () => {
  let wait = 9;
  const fakes = stores(),
    changes = log({ kind: "unavailable" }),
    held = confirmations();
  const server = agentServer(
    { ...base, changes: fakes as unknown as ChangeStores },
    {},
    token,
    undefined,
    {
      keyId,
      log: changes as unknown as AgentChanges,
      confirmations: held,
      slowed: () => wait,
    },
  );
  const call = async (args: Record<string, unknown>) =>
    (await server.call("request_invoice", args)) as ToolResult;
  const confirmationCode = body(await call({ period }))
    .confirmationCode as string;
  // Slowed, then not recorded: nothing is requested and the code is kept.
  expect(text(await call({ period, confirmationCode }))).toContain("Wait 9");
  wait = 0;
  expect(text(await call({ period, confirmationCode }))).toContain(
    "could not be recorded",
  );
  expect(fakes.invoices.submitCoaching).not.toHaveBeenCalled();
  changes.begin.mockResolvedValue({ kind: "ready", id: "row" });
  expect(body(await call({ period, confirmationCode }))).toMatchObject({
    changed: true,
  });
  expect(fakes.invoices.submitCoaching).toHaveBeenCalledTimes(1);

  // Two calls with one code at the same moment: only one is applied, and
  // the other is recorded as refused.
  const racing = {
    issue: held.issue,
    holds: () => true,
    redeem: () => null,
  };
  const second = agentServer(
    { ...base, changes: fakes as unknown as ChangeStores },
    {},
    token,
    undefined,
    {
      keyId,
      log: changes as unknown as AgentChanges,
      confirmations: racing,
    },
  );
  const lost = (await second.call("request_invoice", {
    period,
    confirmationCode,
  })) as ToolResult;
  expect(text(lost)).toContain("confirmation code isn't valid");
  expect(changes.finish).toHaveBeenLastCalledWith("row", "refused");
  expect(fakes.invoices.submitCoaching).toHaveBeenCalledTimes(1);
});

it("MCPWRITE-01 a key that can make changes and is allowed administrator tools changes only its owner's account", async () => {
  const adminToken = "9".repeat(64),
    fakes = stores(),
    changes = log(),
    roles = vi.fn(async () => ({ kind: "ready", value: { roles: [] } }));
  const server = agentServer(
    { ...base, changes: fakes as unknown as ChangeStores },
    { roles: { roles } } as never,
    token,
    adminToken,
    {
      keyId,
      log: changes as unknown as AgentChanges,
      confirmations: confirmations(),
    },
  );
  const listed = server.tools.map((tool) => tool.name);
  expect(listed.slice(0, 135)).toEqual([
    ...MCP_TOOL_NAMES,
    ...WRITE_TOOL_NAMES,
  ]);
  // Every tool that isn't read-only is one of the student's own, or the
  // one that ends the key's administrator tools (#949).
  expect(
    server.tools
      .filter((tool) => !tool.annotations.readOnlyHint)
      .map((tool) => tool.name),
  ).toEqual([...WRITE_TOOL_NAMES, "admin_end_administrator_tools"]);
  expect(listed.slice(135).every((name) => name.startsWith("admin_"))).toBe(
    true,
  );
  // A write goes to the stores as the member, never as the administrator.
  await server.call("save_coaching_hours", { hours: 1 });
  expect(fakes.invoices.saveCoaching.mock.calls[0]![0]).toBe(token);
  for (const store of [
    ...Object.values(fakes.invoices),
    ...Object.values(fakes.billingProfiles),
    ...Object.values(fakes.programs),
  ])
    for (const [as] of store.mock.calls) expect(as).not.toBe(adminToken);
  expect(server.instructions).toContain("the admin_ tools cannot change");
});
