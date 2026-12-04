import { expect, it, vi } from "vitest";
import type { AgentChanges } from "../../src/agent-changes.ts";
import { ADMIN_TOOL_NAMES, agentServer } from "../../src/mcp-admin-tools.ts";
import {
  ADMIN_CHANGES_ENDED,
  ADMIN_WRITE_TOOL_NAMES,
  ADMIN_WRITE_TOOL_TITLES,
  holderReference,
  type AdminChangeStores,
} from "../../src/mcp-admin-write-tools.ts";
import { confirmations } from "../../src/mcp-confirmations.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";
import {
  WRITE_TOOL_NAMES,
  type ChangeContext,
} from "../../src/mcp-write-tools.ts";

// #932 MCPADMW-01..07: what an administrator's allowed key may change, with
// invented stores. tests/integration/mcp-admin-write.test.ts runs the same
// tools on the real ones.
const token = "d".repeat(64),
  adminToken = "a".repeat(64),
  keyId = "22222222-2222-4222-8222-222222222222",
  invoiceId = "33333333-3333-4333-8333-333333333333",
  paymentId = "44444444-4444-4444-8444-444444444444",
  studentId = "55555555-5555-4555-8555-555555555555",
  planId = "66666666-6666-4666-8666-666666666666",
  coachHash = "c".repeat(64),
  adminHash = "f".repeat(64);

const members = { session: vi.fn() } as unknown as McpStores["members"];
const base = { members, memberExport: {} } as unknown as McpStores;
const invoiceRow = (over: Record<string, unknown> = {}) => ({
  id: invoiceId,
  revision: 5,
  ownerId: studentId,
  totalCents: 10000,
  paidCents: 4000,
  refundedCents: 1000,
  voidReason: null,
  delivery: "not_sent",
  document: {
    number: "INV-2026-0001",
    billedTo: "Invented Co",
    recipientEmail: "billing@example.invalid",
    sample: false,
  },
  payments: [
    {
      id: paymentId,
      kind: "receipt",
      verification: "manual_unverified",
      reversedOn: null,
      amountCents: 2000,
      on: "2026-12-01",
      evidence: "Transfer 1",
    },
  ],
  service: null,
  ...over,
});
const overviewValue = (over: Record<string, unknown> = {}) => ({
  members: [{ id: studentId, displayName: "Invented Student" }],
  courses: [{ id: "lesson-1", version: 2, title: "Choose a useful task" }],
  invoices: [],
  coachingPending: [],
  summary: {},
  openPlans: [
    {
      id: planId,
      state: "offered",
      revision: 4,
      cadence: "monthly",
      startsOn: "2027-01-01",
      student: "Invented Student",
      totalCents: 11300,
    },
  ],
  ...over,
});
const ready = (value: unknown) =>
  vi.fn(async (..._args: unknown[]) => ({ kind: "ready", value }) as never);
function stores(over: Record<string, unknown> = {}) {
  return {
    invoices: {
      tax: { rate: 13 },
      sample: false,
      invoice: ready(invoiceRow()),
      adminOverview: ready(overviewValue()),
      coachingOverview: ready({ displayName: "Invented Student" }),
      pay: ready({ invoiceId }),
      refund: ready({ invoiceId }),
      reversePayment: ready({ invoiceId }),
      voidInvoice: ready({ invoiceId }),
      claimEmail: ready({
        send: true,
        to: "new@example.invalid",
        invoice: invoiceRow(),
      }),
      finishEmail: ready({ invoiceId }),
      markSent: ready({ invoiceId }),
      claimReminder: ready({
        send: true,
        to: "current@example.invalid",
        today: "2026-12-04",
        invoice: sentRow(),
      }),
      finishReminder: ready({ invoiceId }),
      propose: ready({ planId }),
      endPlan: ready({ ownerId: studentId, state: "withdrawn" }),
      generateDue: ready({ created: 2 }),
    },
    studentAccounts: {
      status: ready({
        archived: false,
        invoices: 3,
        self: false,
        lastAdministrator: false,
      }),
      archive: ready({ changed: true }),
      unarchive: ready({ changed: true }),
      rename: ready({ changed: true }),
    },
    roles: {
      roles: ready({
        holders: [
          {
            emailHash: coachHash,
            roles: ["coach"],
            people: [{ id: "p", name: null }],
            hint: "co…@example.invalid",
            grantedAt: null,
            self: false,
          },
          {
            emailHash: adminHash,
            roles: ["admin"],
            people: [],
            hint: null,
            grantedAt: null,
            self: true,
          },
        ],
      }),
      lookup: ready({ email: "coach@example.invalid", people: [] }),
      grant: vi.fn(async (..._args: unknown[]) => ({ kind: "ready" }) as never),
      remove: vi.fn(
        async (..._args: unknown[]) => ({ kind: "ready" }) as never,
      ),
      learnerCoaches: ready({
        assigned: [coachHash],
        coaches: [{ emailHash: coachHash, label: "Coach One" }],
      }),
      setCoaches: vi.fn(
        async (..._args: unknown[]) => ({ kind: "ready" }) as never,
      ),
    },
    invoiceSender: { send: vi.fn(async (..._args: unknown[]) => undefined) },
    origin: "https://site.example.invalid",
    pdf: vi.fn(async () => Buffer.from("pdf")),
    ...over,
  };
}
type Fakes = ReturnType<typeof stores>;
function log(begin: unknown = { kind: "ready", id: "row" }) {
  return {
    begin: vi.fn(async () => begin as never),
    beginAdministrator: vi.fn(async () => begin as never),
    finish: vi.fn(async () => undefined),
  };
}
function setup(over: { fakes?: Fakes; changes?: ReturnType<typeof log> } = {}) {
  const fakes = over.fakes ?? stores(),
    changes = over.changes ?? log(),
    held = confirmations(),
    // As the endpoint builds them: the student's record for the student's
    // tools, and the administrator's for these.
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
    server = agentServer(base, {}, token, adminToken, own, {
      stores: fakes as unknown as AdminChangeStores,
      context,
    });
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await server.call(name, args)) as ToolResult;
  /** Both calls: the preview, then the same arguments with its code. */
  const twice = async (name: string, args: Record<string, unknown> = {}) => {
    const before = changes.beginAdministrator.mock.calls.length;
    const first = await call(name, args);
    expect(first.isError, text(first)).toBeUndefined();
    expect(body(first)).toMatchObject({ changed: false });
    // The first call records nothing, and never in the student's record.
    expect(changes.beginAdministrator).toHaveBeenCalledTimes(before);
    expect(changes.begin).not.toHaveBeenCalled();
    const second = await call(name, {
      ...args,
      confirmationCode: body(first).confirmationCode,
    });
    return {
      preview: body(first).willChange as Record<string, unknown>,
      second,
    };
  };
  return { fakes, changes, server, call, twice };
}
const text = (result: ToolResult) =>
  (result.content[0] as { text: string }).text;
const body = (result: ToolResult) =>
  result.structuredContent as Record<string, unknown>;
const payment = {
  invoiceId,
  amountCents: 2500,
  receivedOn: "2026-12-02",
  evidence: " Transfer 2 ",
};

it("MCPADMW-01 an allowed key without changes has no administrator write tool, and their names are unknown to it", () => {
  const fakes = stores();
  const server = agentServer(
    { ...base, adminChanges: fakes as unknown as AdminChangeStores },
    {},
    token,
    adminToken,
  );
  expect(server.tools.map((tool) => tool.name)).toEqual([
    ...MCP_TOOL_NAMES,
    ...ADMIN_TOOL_NAMES,
  ]);
  expect(server.instructions).toContain(
    "the admin_ tools cannot change any record",
  );
  for (const name of ADMIN_WRITE_TOOL_NAMES)
    expect(server.call(name, payment)).toBeNull();
  expect(fakes.invoices.pay).not.toHaveBeenCalled();
  // And never without the administrator value, whatever else is passed.
  const student = agentServer(base, {}, token, undefined, undefined, {
    stores: fakes as unknown as AdminChangeStores,
    context: {} as ChangeContext,
  });
  expect(student.call("admin_record_payment", payment)).toBeNull();
});

it("MCPADMW-02 MCPADMW-06 an allowance with changes lists fifteen write tools, none read-only, and none for what stays in the browser", () => {
  const { server } = setup();
  // #935 added the coaching administration tools after these fifteen.
  expect(ADMIN_WRITE_TOOL_NAMES.slice(0, 15)).toEqual([
    "admin_record_payment",
    "admin_record_refund",
    "admin_reverse_payment",
    "admin_void_invoice",
    "admin_send_invoice_email",
    "admin_mark_invoice_sent",
    "admin_propose_course_billing",
    "admin_end_course_plan",
    "admin_generate_due_invoices",
    "admin_archive_student",
    "admin_unarchive_student",
    "admin_rename_student",
    "admin_give_coach_role",
    "admin_remove_coach_role",
    "admin_set_student_coaches",
  ]);
  expect(server.tools.map((tool) => tool.name)).toEqual([
    ...MCP_TOOL_NAMES,
    ...WRITE_TOOL_NAMES,
    ...ADMIN_TOOL_NAMES,
    ...ADMIN_WRITE_TOOL_NAMES,
  ]);
  expect(server.instructions).not.toContain("cannot change anything");
  expect(server.instructions).toContain("No tool deletes a student");
  // The read tools are still there, behind the write tools.
  expect(server.call("admin_list_roles", {})).not.toBeNull();
  expect(server.call("admin_delete_student", {})).toBeNull();
  const written = server.tools.filter((tool) =>
    ADMIN_WRITE_TOOL_NAMES.includes(tool.name),
  );
  for (const tool of written) {
    expect(tool.annotations).toMatchObject({ readOnlyHint: false });
    expect(tool.description).toContain("Takes two calls");
    expect(tool.inputSchema.properties).toHaveProperty("confirmationCode");
    expect(ADMIN_WRITE_TOOL_TITLES[tool.name]).toBe(tool.title);
  }
  // Only the email leaves the site.
  expect(
    written
      .filter((tool) => tool.annotations?.openWorldHint)
      .map((t) => t.name),
  ).toEqual(["admin_send_invoice_email", "admin_send_invoice_reminder"]);
  for (const name of ADMIN_WRITE_TOOL_NAMES)
    expect(name).not.toMatch(/delete|admin_role|enter|allow/);
});

it("MCPADMW-03 MCPADMW-05 recording a payment takes two calls, is recorded first, and calls the form's store method as the administrator", async () => {
  const { fakes, changes, call, twice } = setup();
  const order: string[] = [];
  changes.beginAdministrator.mockImplementation(async () => {
    order.push("recorded");
    return { kind: "ready", id: "row" } as never;
  });
  fakes.invoices.pay.mockImplementation(async () => {
    order.push("store");
    return { kind: "ready", value: { invoiceId } } as never;
  });
  const { preview, second } = await twice("admin_record_payment", payment);
  expect(preview).toEqual({
    invoiceId,
    number: "INV-2026-0001",
    billedTo: "Invented Co",
    totalCents: 10000,
    paidCents: 4000,
    refundedCents: 1000,
    balanceDueCents: 6000,
    sample: false,
    recordPaymentCents: 2500,
    receivedOn: "2026-12-02",
    evidence: "Transfer 2",
    balanceAfterCents: 3500,
  });
  expect(body(second)).toEqual({ changed: true, invoiceId });
  expect(order).toEqual(["recorded", "store"]);
  expect(fakes.invoices.invoice).toHaveBeenCalledWith(
    adminToken,
    invoiceId,
    true,
  );
  expect(fakes.invoices.pay).toHaveBeenCalledWith(adminToken, {
    invoiceId,
    expectedRevision: 5,
    operationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    amountCents: 2500,
    receivedOn: "2026-12-02",
    evidence: "Transfer 2",
  });
  expect(changes.beginAdministrator).toHaveBeenCalledWith(
    keyId,
    "admin_record_payment",
  );
  expect(changes.finish).toHaveBeenCalledWith("row", "changed");

  // The code is spent: the same call again changes nothing.
  const again = await call("admin_record_payment", {
    ...payment,
    confirmationCode: "0".repeat(32),
  });
  expect(again.isError).toBe(true);
  expect(fakes.invoices.pay).toHaveBeenCalledTimes(1);
});

it("MCPADMW-05 an allowance that ended between the two calls changes nothing", async () => {
  const changes = log({ kind: "denied" });
  const { fakes, twice } = setup({ changes });
  const { second } = await twice("admin_record_payment", payment);
  expect(text(second)).toBe(ADMIN_CHANGES_ENDED);
  expect(fakes.invoices.pay).not.toHaveBeenCalled();
  expect(changes.finish).not.toHaveBeenCalled();
});

it("MCPADMW-07 a payment the page would not offer is refused before any code is given", async () => {
  const { fakes, call } = setup();
  for (const args of [
    { ...payment, amountCents: 0 },
    { ...payment, amountCents: 1.5 },
    { ...payment, receivedOn: "yesterday" },
    { ...payment, evidence: "  " },
    { ...payment, evidence: "x".repeat(201) },
    { ...payment, extra: 1 },
    { ...payment, invoiceId: 7 },
  ])
    expect((await call("admin_record_payment", args)).isError).toBe(true);
  fakes.invoices.invoice.mockResolvedValueOnce({
    kind: "ready",
    value: invoiceRow({ voidReason: "Wrong" }),
  } as never);
  expect(text(await call("admin_record_payment", payment))).toContain("void");
  fakes.invoices.invoice.mockResolvedValueOnce({
    kind: "ready",
    value: invoiceRow({ paidCents: 10000 }),
  } as never);
  expect(text(await call("admin_record_payment", payment))).toContain(
    "no balance due",
  );
  expect(
    text(await call("admin_record_payment", { ...payment, amountCents: 6001 })),
  ).toContain("6000 cents");
  // The store's own refusals, in plain words; an ended allowance says so.
  for (const [kind, said] of [
    ["denied", ADMIN_CHANGES_ENDED],
    ["not-found", "Nothing was found"],
    ["invalid", "isn't accepted"],
    ["conflict", "changed"],
    ["unavailable", "can't be read right now"],
    ["something-new", "can't be read right now"],
  ] as const) {
    fakes.invoices.invoice.mockResolvedValueOnce({ kind } as never);
    const refusal = await call("admin_record_payment", payment);
    expect(refusal.isError).toBe(true);
    expect(text(refusal).length).toBeGreaterThan(10);
    if (kind === "denied") expect(text(refusal)).toBe(said);
  }
  expect(fakes.invoices.pay).not.toHaveBeenCalled();
  // No invoice store at all.
  const bare = setup({ fakes: stores({ invoices: undefined }) });
  expect(text(await bare.call("admin_record_payment", payment))).toContain(
    "isn't set up",
  );
});

it("MCPADMW-07 a store that refuses the change is a refusal, recorded as one, and an uncertain one says so", async () => {
  const { fakes, changes, twice } = setup();
  fakes.invoices.pay.mockResolvedValueOnce({ kind: "conflict" } as never);
  const refusedOnce = await twice("admin_record_payment", payment);
  expect(text(refusedOnce.second)).toContain("changed since it was read");
  expect(changes.finish).toHaveBeenLastCalledWith("row", "refused");
  fakes.invoices.pay.mockRejectedValueOnce(new Error("down"));
  const uncertain = await twice("admin_record_payment", payment);
  expect(text(uncertain.second)).toContain("outcome is uncertain");
  expect(changes.finish).toHaveBeenLastCalledWith("row", "uncertain");
});

it("MCPADMW-03 a refund, a reversal and a void each read the invoice and call their form's store method", async () => {
  const { fakes, twice, call } = setup();
  const refund = {
    invoiceId,
    amountCents: 3000,
    refundedOn: "2026-12-02",
    evidence: "Refund 1",
  };
  const refunded = await twice("admin_record_refund", refund);
  expect(refunded.preview).toMatchObject({ recordRefundCents: 3000 });
  expect(fakes.invoices.refund).toHaveBeenCalledWith(adminToken, {
    invoiceId,
    expectedRevision: 5,
    operationId: expect.any(String),
    amountCents: 3000,
    refundedOn: "2026-12-02",
    evidence: "Refund 1",
  });
  expect(body(refunded.second)).toEqual({ changed: true, invoiceId });
  for (const args of [
    { ...refund, amountCents: -1 },
    { ...refund, refundedOn: "2026-12" },
    { ...refund, evidence: "" },
    { ...refund, invoiceId: 1 },
  ])
    expect((await call("admin_record_refund", args)).isError).toBe(true);
  expect(
    text(await call("admin_record_refund", { ...refund, amountCents: 3001 })),
  ).toContain("3000 cents");
  fakes.invoices.invoice.mockResolvedValueOnce({
    kind: "ready",
    value: invoiceRow({ paidCents: 0, refundedCents: undefined }),
  } as never);
  expect(text(await call("admin_record_refund", refund))).toContain(
    "left to refund",
  );
  fakes.invoices.refund.mockResolvedValueOnce({ kind: "invalid" } as never);
  expect((await twice("admin_record_refund", refund)).second.isError).toBe(
    true,
  );

  const reverse = { invoiceId, paymentId, reason: "Wrong invoice" };
  const reversed = await twice("admin_reverse_payment", reverse);
  expect(reversed.preview).toMatchObject({
    reversePayment: { paymentId, amountCents: 2000, on: "2026-12-01" },
    balanceAfterCents: 8000,
  });
  expect(fakes.invoices.reversePayment).toHaveBeenCalledWith(adminToken, {
    invoiceId,
    paymentId,
    expectedRevision: 5,
    operationId: expect.any(String),
    reason: "Wrong invoice",
  });
  expect(body(reversed.second)).toEqual({ changed: true, invoiceId });
  for (const args of [
    { ...reverse, paymentId: 5 },
    { ...reverse, reason: "" },
    { ...reverse, invoiceId: 5 },
  ])
    expect((await call("admin_reverse_payment", args)).isError).toBe(true);
  // Not a payment that can be reversed: another id, already reversed, not
  // recorded by staff, not a receipt, or one whose reversal would leave less
  // paid than was refunded. No payments at all reads the same.
  for (const over of [
    { payments: undefined },
    { payments: [{ ...invoiceRow().payments[0], id: "other" }] },
    { payments: [{ ...invoiceRow().payments[0], reversedOn: "2026-12-02" }] },
    { payments: [{ ...invoiceRow().payments[0], verification: "provider" }] },
    { payments: [{ ...invoiceRow().payments[0], kind: "refund" }] },
    { paidCents: 2500, refundedCents: 1000 },
  ]) {
    fakes.invoices.invoice.mockResolvedValueOnce({
      kind: "ready",
      value: invoiceRow(over),
    } as never);
    expect(text(await call("admin_reverse_payment", reverse))).toContain(
      "can't be reversed",
    );
  }
  // Nothing refunded: any staff receipt can be reversed.
  fakes.invoices.invoice.mockResolvedValueOnce({
    kind: "ready",
    value: invoiceRow({ refundedCents: undefined }),
  } as never);
  expect(
    (await call("admin_reverse_payment", reverse)).isError,
  ).toBeUndefined();
  fakes.invoices.reversePayment.mockResolvedValueOnce({
    kind: "not-found",
  } as never);
  expect((await twice("admin_reverse_payment", reverse)).second.isError).toBe(
    true,
  );

  const unpaid = {
    kind: "ready",
    value: invoiceRow({ paidCents: 0 }),
  } as never;
  fakes.invoices.invoice.mockResolvedValueOnce(unpaid);
  const voided = await twice("admin_void_invoice", {
    invoiceId,
    reason: "Wrong amount",
  });
  expect(voided.preview).toMatchObject({ void: true, reason: "Wrong amount" });
  expect(fakes.invoices.voidInvoice).toHaveBeenCalledWith(adminToken, {
    invoiceId,
    expectedRevision: 5,
    operationId: expect.any(String),
    reason: "Wrong amount",
  });
  expect(body(voided.second)).toEqual({ changed: true, invoiceId });
  expect(
    text(await call("admin_void_invoice", { invoiceId, reason: "Wrong" })),
  ).toContain("payment recorded");
  fakes.invoices.invoice.mockResolvedValueOnce({
    kind: "ready",
    value: invoiceRow({ voidReason: "Already" }),
  } as never);
  expect(
    text(await call("admin_void_invoice", { invoiceId, reason: "Wrong" })),
  ).toContain("is void");
  for (const args of [
    { invoiceId, reason: "" },
    { invoiceId: 1, reason: "Wrong" },
  ])
    expect((await call("admin_void_invoice", args)).isError).toBe(true);
  fakes.invoices.invoice.mockResolvedValueOnce(unpaid);
  fakes.invoices.voidInvoice.mockResolvedValueOnce({
    kind: "conflict",
  } as never);
  expect(
    (await twice("admin_void_invoice", { invoiceId, reason: "Wrong" })).second
      .isError,
  ).toBe(true);
});

it("MCPADMW-03 sending an invoice email builds the page's PDF, claims the invoice, sends once and records how it ended", async () => {
  const { fakes, twice } = setup();
  const sent = await twice("admin_send_invoice_email", { invoiceId });
  expect(sent.preview).toMatchObject({
    sendTo: "billing@example.invalid",
    sendingAgain: false,
    simulatedOnly: false,
  });
  expect(fakes.invoices.claimEmail).toHaveBeenCalledWith(adminToken, {
    invoiceId,
    expectedRevision: 5,
    operationId: expect.any(String),
  });
  const operationId = (
    fakes.invoices.claimEmail.mock.calls[0]![1] as { operationId: string }
  ).operationId;
  expect(fakes.invoiceSender.send).toHaveBeenCalledWith(
    "billing@example.invalid",
    expect.objectContaining({ number: "INV-2026-0001" }),
    `https://site.example.invalid/account/purchases/invoices/${invoiceId}`,
    { name: expect.stringContaining(".pdf"), content: Buffer.from("pdf") },
  );
  expect(fakes.invoices.finishEmail).toHaveBeenCalledWith(
    adminToken,
    invoiceId,
    operationId,
    true,
  );
  expect(body(sent.second)).toEqual({
    changed: true,
    invoiceId,
    delivery: "sent",
  });
});

it("MCPADMW-03 sending again names the address, a failed send is left unconfirmed, and an already handled claim sends nothing", async () => {
  const fakes = stores({ origin: undefined });
  const { twice, call } = setup({ fakes });
  const unconfirmed = () =>
    fakes.invoices.invoice.mockResolvedValue({
      kind: "ready",
      value: invoiceRow({ delivery: "unconfirmed" }),
    } as never);
  unconfirmed();
  // Unconfirmed: only with `to`, and then to that address.
  expect(text(await call("admin_send_invoice_email", { invoiceId }))).toContain(
    "give `to`",
  );
  fakes.invoiceSender.send.mockRejectedValueOnce(new Error("smtp"));
  const again = await twice("admin_send_invoice_email", {
    invoiceId,
    to: "new@example.invalid",
  });
  expect(again.preview).toMatchObject({
    sendTo: "new@example.invalid",
    sendingAgain: true,
  });
  expect(fakes.invoices.claimEmail).toHaveBeenCalledWith(
    adminToken,
    expect.objectContaining({ to: "new@example.invalid" }),
  );
  expect(fakes.invoiceSender.send).toHaveBeenCalledWith(
    "new@example.invalid",
    expect.anything(),
    `/account/purchases/invoices/${invoiceId}`,
    expect.anything(),
  );
  // The send failed: recorded as not sent, never sent again by itself.
  expect(fakes.invoices.finishEmail).toHaveBeenLastCalledWith(
    adminToken,
    invoiceId,
    expect.any(String),
    false,
  );
  expect(body(again.second)).toMatchObject({ delivery: "unconfirmed" });

  // Sending for over ten minutes counts as unresolved too.
  fakes.invoices.invoice.mockResolvedValue({
    kind: "ready",
    value: invoiceRow({ delivery: "sending", sendingStuck: true }),
  } as never);
  fakes.invoices.claimEmail.mockResolvedValueOnce({
    kind: "ready",
    value: { send: false, to: "", invoice: invoiceRow() },
  } as never);
  fakes.invoiceSender.send.mockClear();
  const handled = await twice("admin_send_invoice_email", {
    invoiceId,
    to: "new@example.invalid",
  });
  expect(body(handled.second)).toMatchObject({ delivery: "already handled" });
  expect(fakes.invoiceSender.send).not.toHaveBeenCalled();

  // Each store step can refuse; nothing is sent unless the claim succeeded.
  fakes.invoices.claimEmail.mockResolvedValueOnce({
    kind: "conflict",
  } as never);
  expect(
    (
      await twice("admin_send_invoice_email", {
        invoiceId,
        to: "new@example.invalid",
      })
    ).second.isError,
  ).toBe(true);
  expect(fakes.invoiceSender.send).not.toHaveBeenCalled();
  fakes.invoices.finishEmail.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(
    (
      await twice("admin_send_invoice_email", {
        invoiceId,
        to: "new@example.invalid",
      })
    ).second.isError,
  ).toBe(true);
  // The invoice went between the two calls.
  const first = await call("admin_send_invoice_email", {
    invoiceId,
    to: "new@example.invalid",
  });
  fakes.invoices.invoice.mockResolvedValue({ kind: "not-found" } as never);
  expect(
    (
      await call("admin_send_invoice_email", {
        invoiceId,
        to: "new@example.invalid",
        confirmationCode: body(first).confirmationCode,
      })
    ).isError,
  ).toBe(true);
});

it("MCPADMW-07 an invoice the page would not offer to email is refused, and so is a site with no sender", async () => {
  const { fakes, call } = setup();
  const refusedFor = async (
    over: Record<string, unknown>,
    args: Record<string, unknown> = { invoiceId },
  ) => {
    fakes.invoices.invoice.mockResolvedValueOnce({
      kind: "ready",
      value: invoiceRow(over),
    } as never);
    const result = await call("admin_send_invoice_email", args);
    expect(result.isError).toBe(true);
    return text(result);
  };
  expect(await refusedFor({ voidReason: "Wrong" })).toContain("void");
  expect(await refusedFor({ ownerId: null })).toContain("deleted");
  expect(
    await refusedFor({ document: { ...invoiceRow().document, sample: true } }),
  ).toContain("other invoice mode");
  expect(
    await refusedFor({ document: { number: "N", billedTo: "B" } }),
  ).toContain("no billing email");
  expect(
    await refusedFor({}, { invoiceId, to: "new@example.invalid" }),
  ).toContain("Leave it out");
  // Sending that is not stuck is not offered Send again.
  expect(
    await refusedFor(
      { delivery: "sending" },
      { invoiceId, to: "new@example.invalid" },
    ),
  ).toContain("Leave it out");
  expect(
    (await call("admin_send_invoice_email", { invoiceId: 3 })).isError,
  ).toBe(true);
  expect(fakes.invoices.claimEmail).not.toHaveBeenCalled();

  // A PDF too large to attach.
  const small = setup({ fakes: stores({ invoiceEmailAttachmentLimit: 2 }) });
  expect(
    text(await small.call("admin_send_invoice_email", { invoiceId })),
  ).toContain("too large");
  // A site whose mode is not stated emails either kind.
  const anyMode = stores();
  (anyMode.invoices as { sample?: boolean }).sample = undefined;
  expect(
    (
      await setup({ fakes: anyMode }).call("admin_send_invoice_email", {
        invoiceId,
      })
    ).isError,
  ).toBeUndefined();
  for (const over of [{ invoiceSender: undefined }, { invoices: undefined }])
    expect(
      text(
        await setup({ fakes: stores(over) }).call("admin_send_invoice_email", {
          invoiceId,
        }),
      ),
    ).toContain("isn't set up");
});

it("MCPADMW-03 marking as sent is only for an unconfirmed invoice", async () => {
  const { fakes, twice, call } = setup();
  expect(text(await call("admin_mark_invoice_sent", { invoiceId }))).toContain(
    "unconfirmed",
  );
  fakes.invoices.invoice.mockResolvedValueOnce({
    kind: "ready",
    value: invoiceRow({ voidReason: "Wrong", delivery: "unconfirmed" }),
  } as never);
  expect(text(await call("admin_mark_invoice_sent", { invoiceId }))).toContain(
    "void",
  );
  expect(
    (await call("admin_mark_invoice_sent", { invoiceId: 2 })).isError,
  ).toBe(true);
  fakes.invoices.invoice.mockResolvedValue({
    kind: "ready",
    value: invoiceRow({ delivery: "unconfirmed" }),
  } as never);
  const marked = await twice("admin_mark_invoice_sent", { invoiceId });
  expect(marked.preview).toMatchObject({ markAsSent: true });
  expect(fakes.invoices.markSent).toHaveBeenCalledWith(adminToken, {
    invoiceId,
    expectedRevision: 5,
    operationId: expect.any(String),
  });
  expect(body(marked.second)).toEqual({ changed: true, invoiceId });
  fakes.invoices.markSent.mockResolvedValueOnce({ kind: "conflict" } as never);
  expect(
    (await twice("admin_mark_invoice_sent", { invoiceId })).second.isError,
  ).toBe(true);
});

const proposal = {
  studentReference: studentId,
  courses: [{ id: "lesson-1", version: 2, amountCents: 10000 }],
  cadence: "monthly",
  startsOn: "2027-01-01",
};

it("MCPADMW-03 proposing course billing names the student and the courses, and calls the form's store method", async () => {
  const { fakes, twice } = setup();
  const proposed = await twice("admin_propose_course_billing", proposal);
  expect(proposed.preview).toEqual({
    studentReference: studentId,
    displayName: "Invented Student",
    courses: [{ ...proposal.courses[0], title: "Choose a useful task" }],
    cadence: "monthly",
    startsOn: "2027-01-01",
    subtotalCents: 10000,
    tax: "The site adds the tax when it issues each invoice.",
  });
  expect(fakes.invoices.adminOverview).toHaveBeenCalledWith(
    adminToken,
    studentId,
  );
  expect(fakes.invoices.propose).toHaveBeenCalledWith(adminToken, {
    ownerId: studentId,
    operationId: expect.any(String),
    courses: proposal.courses,
    cadence: "monthly",
    startsOn: "2027-01-01",
  });
  expect(body(proposed.second)).toEqual({ changed: true, proposalId: planId });
  fakes.invoices.propose.mockResolvedValueOnce({ kind: "invalid" } as never);
  expect(
    (await twice("admin_propose_course_billing", proposal)).second.isError,
  ).toBe(true);

  // Where the site doesn't work the tax out, it is typed.
  const typed = stores();
  (typed.invoices as { tax?: unknown }).tax = undefined;
  const sample = setup({ fakes: typed });
  expect(
    text(await sample.call("admin_propose_course_billing", proposal)),
  ).toContain("give `taxCents`");
  const taxed = await sample.twice("admin_propose_course_billing", {
    ...proposal,
    cadence: "one_time",
    taxCents: 1300,
  });
  expect(taxed.preview).toMatchObject({ tax: { taxCents: 1300 } });
  expect(typed.invoices.propose).toHaveBeenCalledWith(
    adminToken,
    expect.objectContaining({ taxCents: 1300, cadence: "one_time" }),
  );
});

it("MCPADMW-07 a proposal the page would not make is refused", async () => {
  const { fakes, call } = setup();
  const course = proposal.courses[0]!;
  for (const args of [
    { ...proposal, courses: [] },
    { ...proposal, courses: "lesson-1" },
    { ...proposal, courses: Array(21).fill(course) },
    { ...proposal, courses: [null] },
    { ...proposal, courses: ["lesson-1"] },
    { ...proposal, courses: [{ ...course, extra: 1 }] },
    { ...proposal, courses: [{ id: "lesson-1", version: 2 }] },
    { ...proposal, courses: [{ ...course, amountCents: 0 }] },
    { ...proposal, courses: [{ ...course, version: "2" }] },
    { ...proposal, courses: [{ ...course, id: 4 }] },
    { ...proposal, cadence: "weekly" },
    { ...proposal, startsOn: "soon" },
    { ...proposal, studentReference: undefined },
    { ...proposal, extra: true },
  ])
    expect(
      (await call("admin_propose_course_billing", args)).isError,
      JSON.stringify(args),
    ).toBe(true);
  expect(
    text(
      await call("admin_propose_course_billing", { ...proposal, taxCents: 5 }),
    ),
  ).toContain("Leave `taxCents` out");
  fakes.invoices.adminOverview.mockResolvedValueOnce({
    kind: "ready",
    value: overviewValue({ members: [] }),
  } as never);
  expect(text(await call("admin_propose_course_billing", proposal))).toContain(
    "archived or no longer active",
  );
  expect(
    text(
      await call("admin_propose_course_billing", {
        ...proposal,
        courses: [{ ...course, version: 3 }],
      }),
    ),
  ).toContain("isn't offered in that version");
  fakes.invoices.adminOverview.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  expect(text(await call("admin_propose_course_billing", proposal))).toContain(
    "no longer active",
  );
  expect(fakes.invoices.propose).not.toHaveBeenCalled();
  expect(
    text(
      await setup({ fakes: stores({ invoices: undefined }) }).call(
        "admin_propose_course_billing",
        proposal,
      ),
    ),
  ).toContain("isn't set up");
});

it("MCPADMW-03 ending a plan and generating due invoices call their forms' store methods", async () => {
  const { fakes, twice, call } = setup();
  const end = { proposalId: planId, reason: "Asked to stop" };
  const ended = await twice("admin_end_course_plan", end);
  expect(ended.preview).toEqual({
    proposalId: planId,
    student: "Invented Student",
    cadence: "monthly",
    startsOn: "2027-01-01",
    totalCents: 11300,
    willBe: "withdrawn",
    reason: "Asked to stop",
  });
  expect(fakes.invoices.endPlan).toHaveBeenCalledWith(adminToken, {
    planId,
    expectedRevision: 4,
    operationId: expect.any(String),
    reason: "Asked to stop",
  });
  expect(body(ended.second)).toEqual({
    changed: true,
    proposalId: planId,
    state: "withdrawn",
  });
  const active = overviewValue({
    openPlans: [{ ...overviewValue().openPlans[0], state: "active" }],
  });
  fakes.invoices.adminOverview.mockResolvedValueOnce({
    kind: "ready",
    value: active,
  } as never);
  expect(
    body(await call("admin_end_course_plan", end)).willChange,
  ).toMatchObject({ willBe: "cancelled" });
  for (const args of [
    { proposalId: 1, reason: "x" },
    { proposalId: planId, reason: "" },
    { proposalId: "77777777-7777-4777-8777-777777777777", reason: "x" },
  ])
    expect((await call("admin_end_course_plan", args)).isError).toBe(true);
  fakes.invoices.adminOverview.mockResolvedValueOnce({
    kind: "unavailable",
  } as never);
  expect((await call("admin_end_course_plan", end)).isError).toBe(true);
  fakes.invoices.endPlan.mockResolvedValueOnce({ kind: "conflict" } as never);
  expect((await twice("admin_end_course_plan", end)).second.isError).toBe(true);

  fakes.invoices.adminOverview.mockResolvedValue({
    kind: "ready",
    value: active,
  } as never);
  const due = await twice("admin_generate_due_invoices");
  expect(due.preview).toMatchObject({ runningMonthlyAgreements: 1 });
  expect(fakes.invoices.generateDue).toHaveBeenCalledWith(adminToken);
  expect(body(due.second)).toEqual({ changed: true, invoicesIssued: 2 });
  fakes.invoices.generateDue.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(text((await twice("admin_generate_due_invoices")).second)).toBe(
    ADMIN_CHANGES_ENDED,
  );
  fakes.invoices.adminOverview.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  expect(text(await call("admin_generate_due_invoices"))).toBe(
    ADMIN_CHANGES_ENDED,
  );
  expect(
    (await call("admin_generate_due_invoices", { all: true })).isError,
  ).toBe(true);
  for (const [name, args] of [
    ["admin_end_course_plan", end],
    ["admin_generate_due_invoices", {}],
  ] as const)
    expect(
      text(
        await setup({ fakes: stores({ invoices: undefined }) }).call(
          name,
          args,
        ),
      ),
    ).toContain("isn't set up");
});

it("MCPADMW-03 archiving, unarchiving and renaming a student read their status and call the student page's store methods", async () => {
  const { fakes, twice, call } = setup();
  const archive = { studentReference: studentId, reason: "Left the course" };
  const archived = await twice("admin_archive_student", archive);
  expect(archived.preview).toEqual({
    studentReference: studentId,
    displayName: "Invented Student",
    archive: true,
    invoices: 3,
    reason: "Left the course",
  });
  expect(fakes.studentAccounts.status).toHaveBeenCalledWith(
    adminToken,
    studentId,
  );
  expect(fakes.studentAccounts.archive).toHaveBeenCalledWith(adminToken, {
    ownerId: studentId,
    reason: "Left the course",
  });
  expect(body(archived.second)).toEqual({
    changed: true,
    studentReference: studentId,
    archived: true,
  });
  // The store's guards are said in the page's words.
  for (const [reason, said] of [
    ["self", "your own account"],
    ["last-administrator", "last administrator"],
  ] as const) {
    fakes.studentAccounts.archive.mockResolvedValueOnce({
      kind: "refused",
      reason,
    } as never);
    expect(
      text((await twice("admin_archive_student", archive)).second),
    ).toContain(said);
  }
  fakes.studentAccounts.archive.mockResolvedValueOnce({
    kind: "not-found",
  } as never);
  expect((await twice("admin_archive_student", archive)).second.isError).toBe(
    true,
  );
  for (const args of [
    { studentReference: studentId, reason: "" },
    { studentReference: 9, reason: "x" },
  ])
    expect((await call("admin_archive_student", args)).isError).toBe(true);
  expect(
    text(
      await call("admin_unarchive_student", { studentReference: studentId }),
    ),
  ).toContain("not archived");

  const rename = { studentReference: studentId, displayName: " New Name " };
  const renamed = await twice("admin_rename_student", rename);
  expect(renamed.preview).toEqual({
    studentReference: studentId,
    currentName: "Invented Student",
    newName: "New Name",
  });
  expect(fakes.studentAccounts.rename).toHaveBeenCalledWith(adminToken, {
    ownerId: studentId,
    displayName: " New Name ",
  });
  expect(body(renamed.second)).toEqual({
    changed: true,
    studentReference: studentId,
    renamed: true,
  });
  fakes.studentAccounts.rename.mockResolvedValueOnce({
    kind: "invalid",
  } as never);
  expect((await twice("admin_rename_student", rename)).second.isError).toBe(
    true,
  );
  for (const args of [
    { ...rename, displayName: "" },
    { ...rename, displayName: "x".repeat(81) },
    { ...rename, studentReference: 1 },
  ])
    expect((await call("admin_rename_student", args)).isError).toBe(true);

  // An archived student: the name comes from nowhere when the page can't be
  // read, and the student can be unarchived but not archived again.
  fakes.studentAccounts.status.mockResolvedValue({
    kind: "ready",
    value: {
      archived: true,
      invoices: 0,
      self: false,
      lastAdministrator: false,
    },
  } as never);
  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "denied",
  } as never);
  expect(text(await call("admin_archive_student", archive))).toContain(
    "already archived",
  );
  const unarchived = await twice("admin_unarchive_student", {
    studentReference: studentId,
  });
  expect(unarchived.preview).toEqual({
    studentReference: studentId,
    displayName: null,
    unarchive: true,
  });
  expect(fakes.studentAccounts.unarchive).toHaveBeenCalledWith(adminToken, {
    ownerId: studentId,
  });
  expect(body(unarchived.second)).toMatchObject({ archived: false });
  // A student who is gone, or an ended allowance: one answer for both.
  fakes.studentAccounts.status.mockResolvedValue({ kind: "denied" } as never);
  expect(
    text(
      await call("admin_unarchive_student", { studentReference: studentId }),
    ),
  ).toContain("no longer active");
  // No coaching store: the name is simply not given.
  const noNames = stores();
  (noNames as { invoices?: unknown }).invoices = undefined;
  expect(
    body(await setup({ fakes: noNames }).call("admin_archive_student", archive))
      .willChange,
  ).toMatchObject({ displayName: null });
  expect(
    text(
      await setup({ fakes: stores({ studentAccounts: undefined }) }).call(
        "admin_archive_student",
        archive,
      ),
    ),
  ).toContain("isn't set up");
});

it("MCPADMW-03 MCPADMW-06 the Coach role is given and removed as the Roles page does, and never Admin", async () => {
  const { fakes, twice, call } = setup();
  const given = await twice("admin_give_coach_role", {
    email: "Coach@Example.invalid",
  });
  expect(given.preview).toEqual({
    giveRole: "Coach",
    email: "coach@example.invalid",
  });
  expect(fakes.roles.lookup).toHaveBeenCalledWith(
    adminToken,
    "Coach@Example.invalid",
  );
  // Only ever Coach, to the address the lookup returned.
  expect(fakes.roles.grant).toHaveBeenCalledWith(adminToken, {
    email: "coach@example.invalid",
    roles: ["coach"],
  });
  expect(body(given.second)).toEqual({
    changed: true,
    role: "Coach",
    given: true,
  });
  expect(
    (
      await call("admin_give_coach_role", {
        email: "a@b.invalid",
        role: "admin",
      })
    ).isError,
  ).toBe(true);
  expect((await call("admin_give_coach_role", { email: 4 })).isError).toBe(
    true,
  );
  fakes.roles.lookup.mockResolvedValueOnce({ kind: "invalid" } as never);
  expect((await call("admin_give_coach_role", { email: "nope" })).isError).toBe(
    true,
  );
  fakes.roles.grant.mockResolvedValueOnce({ kind: "invalid" } as never);
  expect(
    (await twice("admin_give_coach_role", { email: "c@example.invalid" }))
      .second.isError,
  ).toBe(true);

  const holder = { holderReference: holderReference(coachHash) };
  const removed = await twice("admin_remove_coach_role", holder);
  expect(removed.preview).toEqual({
    removeRole: "Coach",
    people: ["Name needed"],
    emailHint: "co…@example.invalid",
  });
  expect(fakes.roles.remove).toHaveBeenCalledWith(adminToken, {
    emailHash: coachHash,
    role: "coach",
  });
  expect(body(removed.second)).toEqual({
    changed: true,
    role: "Coach",
    removed: true,
  });
  // An administrator's reference is not a Coach holder: nothing to remove.
  expect(
    (
      await call("admin_remove_coach_role", {
        holderReference: holderReference(adminHash),
      })
    ).isError,
  ).toBe(true);
  expect(
    (await call("admin_remove_coach_role", { holderReference: 3 })).isError,
  ).toBe(true);
  fakes.roles.roles.mockResolvedValueOnce({ kind: "unavailable" } as never);
  expect((await call("admin_remove_coach_role", holder)).isError).toBe(true);
  for (const kind of ["self", "last-administrator"]) {
    fakes.roles.remove.mockResolvedValueOnce({ kind } as never);
    expect(
      text((await twice("admin_remove_coach_role", holder)).second),
    ).toContain("done in the browser");
  }
  expect(JSON.stringify(removed)).not.toContain(coachHash);
  for (const [name, args] of [
    ["admin_give_coach_role", { email: "c@example.invalid" }],
    ["admin_remove_coach_role", holder],
  ] as const)
    expect(
      text(
        await setup({ fakes: stores({ roles: undefined }) }).call(name, args),
      ),
    ).toContain("isn't set up");
});

it("MCPADMW-03 setting a student's coaches replaces them with exactly the holders named", async () => {
  const { fakes, twice, call } = setup();
  const set = {
    studentReference: studentId,
    coaches: [holderReference(coachHash)],
  };
  const done = await twice("admin_set_student_coaches", set);
  expect(done.preview).toEqual({
    studentReference: studentId,
    coachesNow: ["Coach One"],
    coachesAfter: ["Coach One"],
  });
  expect(fakes.roles.learnerCoaches).toHaveBeenCalledWith(
    adminToken,
    studentId,
  );
  expect(fakes.roles.setCoaches).toHaveBeenCalledWith(adminToken, {
    learnerId: studentId,
    coaches: [coachHash],
  });
  expect(body(done.second)).toEqual({
    changed: true,
    studentReference: studentId,
    coaches: 1,
  });
  const none = await twice("admin_set_student_coaches", {
    ...set,
    coaches: [],
  });
  expect(none.preview).toMatchObject({ coachesAfter: [] });
  expect(fakes.roles.setCoaches).toHaveBeenLastCalledWith(adminToken, {
    learnerId: studentId,
    coaches: [],
  });
  for (const args of [
    { ...set, coaches: "all" },
    { ...set, coaches: [1] },
    { ...set, coaches: [set.coaches[0], set.coaches[0]] },
    { ...set, coaches: Array.from({ length: 51 }, (_, i) => `c${i}`) },
    { ...set, studentReference: undefined },
    { ...set, extra: 1 },
  ])
    expect((await call("admin_set_student_coaches", args)).isError).toBe(true);
  expect(
    text(
      await call("admin_set_student_coaches", {
        ...set,
        coaches: [holderReference(adminHash)],
      }),
    ),
  ).toContain("not a holder of the Coach role");
  fakes.roles.learnerCoaches.mockResolvedValueOnce({
    kind: "not-found",
  } as never);
  expect((await call("admin_set_student_coaches", set)).isError).toBe(true);
  fakes.roles.setCoaches.mockResolvedValueOnce({ kind: "invalid" } as never);
  expect((await twice("admin_set_student_coaches", set)).second.isError).toBe(
    true,
  );
  expect(
    text(
      await setup({ fakes: stores({ roles: undefined }) }).call(
        "admin_set_student_coaches",
        set,
      ),
    ),
  ).toContain("isn't set up");
});

it("MCPADMW-04 a code is for one tool and its arguments, and a store that throws while reading is unavailable", async () => {
  const { fakes, call } = setup();
  const first = await call("admin_record_payment", payment);
  const confirmationCode = body(first).confirmationCode;
  // Other arguments, or another tool, spend nothing and change nothing.
  for (const [name, args] of [
    ["admin_record_payment", { ...payment, amountCents: 2600 }],
    [
      "admin_record_refund",
      {
        invoiceId,
        amountCents: 2500,
        refundedOn: "2026-12-02",
        evidence: "Transfer 2",
      },
    ],
  ] as const)
    expect(text(await call(name, { ...args, confirmationCode }))).toContain(
      "isn't valid for this call",
    );
  expect(fakes.invoices.pay).not.toHaveBeenCalled();
  expect(
    body(await call("admin_record_payment", { ...payment, confirmationCode })),
  ).toMatchObject({ changed: true });
  fakes.invoices.invoice.mockRejectedValueOnce(new Error("down"));
  expect(text(await call("admin_record_payment", payment))).toContain(
    "can't be read right now",
  );
});

it("MCPADMW-07 a call that leaves out what it must name is refused, for every tool", async () => {
  const { fakes, changes, call } = setup();
  const day = "2026-12-02";
  for (const [name, args] of [
    [
      "admin_record_payment",
      { amountCents: 1, receivedOn: day, evidence: "x" },
    ],
    ["admin_record_refund", { amountCents: 1, refundedOn: day, evidence: "x" }],
    ["admin_reverse_payment", { paymentId, reason: "x" }],
    ["admin_void_invoice", { reason: "x" }],
    ["admin_send_invoice_email", {}],
    ["admin_mark_invoice_sent", {}],
    ["admin_propose_course_billing", {}],
    ["admin_end_course_plan", { reason: "x" }],
    ["admin_archive_student", { reason: "x" }],
    ["admin_unarchive_student", {}],
    ["admin_rename_student", { displayName: "x" }],
    ["admin_give_coach_role", {}],
    ["admin_remove_coach_role", {}],
    ["admin_set_student_coaches", { coaches: [] }],
  ] as const) {
    const result = await call(name, args);
    expect(result.isError, name).toBe(true);
    expect(text(result), name).toContain("isn't valid");
  }
  expect(fakes.invoices.invoice).not.toHaveBeenCalled();
  expect(changes.beginAdministrator).not.toHaveBeenCalled();
});

it("MCPADMW-03 without a replacement the email's PDF is the invoice page's own builder", async () => {
  // The invented invoice is not a whole document, so the real builder may
  // refuse it; either way the tool answers and nothing is claimed or sent.
  const fakes = stores({ pdf: undefined });
  const result = await setup({ fakes }).call("admin_send_invoice_email", {
    invoiceId,
  });
  expect(result.content[0]).toBeDefined();
  expect(fakes.invoices.claimEmail).not.toHaveBeenCalled();
  expect(fakes.invoiceSender.send).not.toHaveBeenCalled();
});

// #955: Send reminder on the invoice page (#883), for an agent.
const remindable = {
  ...invoiceRow().document,
  number: "DN-2026-0001",
  dueOn: "2026-12-01",
  issuer: "Invented issuer",
  lines: [{ description: "Invented coaching", amountCents: 10000 }],
  billing: { kind: "one_time" },
  currency: "CAD",
  taxCents: 0,
  paidCents: 4000,
  instructions: "Pay by Interac e-Transfer to invented@example.invalid.",
};
const sentRow = (over: Record<string, unknown> = {}) =>
  invoiceRow({
    delivery: "sent",
    billingEmail: "current@example.invalid",
    reminders: [],
    today: "2026-12-04",
    document: remindable,
    ...over,
  });
const reminding = (over: Record<string, unknown> = {}) => {
  const fakes = stores();
  fakes.invoices.invoice = ready(sentRow(over));
  return setup({ fakes });
};

it("MCPREM-01 a payment reminder shows the page's subject, text and address first, then claims, sends with the PDF and records it as sent", async () => {
  const { fakes, twice } = reminding();
  expect(ADMIN_WRITE_TOOL_NAMES.at(-1)).toBe("admin_send_invoice_reminder");
  const sent = await twice("admin_send_invoice_reminder", { invoiceId });
  expect(sent.preview).toMatchObject({
    invoiceId,
    number: "DN-2026-0001",
    balanceDueCents: 6000,
    sendTo: "current@example.invalid",
    subject: "Reminder: invoice DN-2026-0001",
    simulatedOnly: false,
  });
  expect(sent.preview.text).toContain(
    "for CAD 100.00 was due on 1 Dec 2026 and has a balance of CAD 60.00.",
  );
  expect(fakes.invoices.claimReminder).toHaveBeenCalledWith(adminToken, {
    invoiceId,
    expectedRevision: 5,
    operationId: expect.any(String),
  });
  const operationId = (
    fakes.invoices.claimReminder.mock.calls[0]![1] as { operationId: string }
  ).operationId;
  expect(fakes.invoiceSender.send).toHaveBeenCalledExactlyOnceWith(
    "current@example.invalid",
    expect.objectContaining({ number: "DN-2026-0001" }),
    `https://site.example.invalid/account/purchases/invoices/${invoiceId}`,
    { name: expect.stringContaining(".pdf"), content: Buffer.from("pdf") },
    {
      subject: "Reminder: invoice DN-2026-0001",
      text: expect.stringContaining("has a balance of CAD 60.00."),
    },
  );
  expect(fakes.invoices.finishReminder).toHaveBeenCalledWith(
    adminToken,
    invoiceId,
    operationId,
    "sent",
  );
  expect(body(sent.second)).toEqual({
    changed: true,
    invoiceId,
    reminder: "sent",
    address: "current@example.invalid",
  });
  // Neither the invoice email's claim nor its record is touched.
  expect(fakes.invoices.claimEmail).not.toHaveBeenCalled();
  expect(fakes.invoices.finishEmail).not.toHaveBeenCalled();
});

it("MCPREM-01 without a current invoice email the reminder goes to the invoice's own, and a sample is simulated", async () => {
  const plain = reminding({ billingEmail: null });
  expect(
    (await plain.twice("admin_send_invoice_reminder", { invoiceId })).preview
      .sendTo,
  ).toBe("billing@example.invalid");
  const fakes = stores({ origin: undefined });
  (fakes.invoices as { sample: boolean }).sample = true;
  const sample = sentRow({
    document: { ...remindable, dueOn: undefined, sample: true },
  });
  fakes.invoices.invoice = ready(sample);
  fakes.invoices.claimReminder = ready({
    send: true,
    to: "current@example.invalid",
    today: "2026-12-04",
    invoice: sample,
  });
  const simulated = await setup({ fakes }).twice(
    "admin_send_invoice_reminder",
    { invoiceId },
  );
  expect(simulated.preview).toMatchObject({ simulatedOnly: true });
  // No due date: the sentence leaves it out, as the page's does.
  expect(simulated.preview.text).toContain(
    "for CAD 100.00 has a balance of CAD 60.00.",
  );
  expect(body(simulated.second)).toMatchObject({ reminder: "simulated" });
  expect(fakes.invoiceSender.send.mock.calls[0]![2]).toBe(
    `/account/purchases/invoices/${invoiceId}`,
  );
});

it("MCPREM-02 within 7 days of a sent reminder nothing is sent and the day the next can be sent is named", async () => {
  const { fakes, call } = reminding({
    reminders: [
      { on: "2026-11-20", email: "a@example.invalid", outcome: "failed" },
      { on: "2026-12-01", email: "a@example.invalid", outcome: "sent" },
    ],
  });
  const result = await call("admin_send_invoice_reminder", { invoiceId });
  expect(result.isError).toBe(true);
  expect(text(result)).toContain("2026-12-08");
  expect(fakes.invoices.claimReminder).not.toHaveBeenCalled();
  // An invoice read without its reminders or the day has none to hold it.
  const bare = reminding({ reminders: undefined, today: undefined });
  expect(
    (await bare.call("admin_send_invoice_reminder", { invoiceId })).isError,
  ).toBeUndefined();
  // A failed or unconfirmed one does not hold the next back.
  const after = reminding({
    reminders: [
      { on: "2026-12-03", email: "a@example.invalid", outcome: "unconfirmed" },
    ],
  });
  expect(
    (await after.call("admin_send_invoice_reminder", { invoiceId })).isError,
  ).toBeUndefined();
});

it("MCPREM-03 an invoice the page would not offer a reminder for is refused with the reason, before any code", async () => {
  const refusedFor = async (over: Record<string, unknown>) => {
    const { fakes, call } = reminding(over);
    const result = await call("admin_send_invoice_reminder", { invoiceId });
    expect(result.isError).toBe(true);
    expect(fakes.invoices.claimReminder).not.toHaveBeenCalled();
    expect(fakes.invoiceSender.send).not.toHaveBeenCalled();
    return text(result);
  };
  expect(await refusedFor({ voidReason: "Wrong" })).toContain("void");
  expect(await refusedFor({ ownerId: null })).toContain("deleted");
  for (const delivery of ["not_sent", "sending", "unconfirmed"])
    expect(await refusedFor({ delivery })).toContain("has been emailed");
  expect(await refusedFor({ paidCents: 10000 })).toContain("no balance due");
  expect(await refusedFor({ paidCents: 4000, refundedCents: 4000 })).toContain(
    "refunded in full",
  );
  expect(
    await refusedFor({ document: { ...remindable, sample: true } }),
  ).toContain("other invoice mode");
  expect(
    await refusedFor({
      billingEmail: null,
      document: { ...remindable, recipientEmail: undefined },
    }),
  ).toContain("no billing email");
  // As the page: the student's current invoice email alone is not enough.
  expect(
    await refusedFor({
      document: { ...remindable, recipientEmail: undefined },
    }),
  ).toContain("no billing email");
  expect(
    await refusedFor({
      reminders: [
        { on: "2026-12-04", email: "a@example.invalid", outcome: null },
      ],
    }),
  ).toContain("is being sent");
  // A PDF too large to attach.
  const small = stores({ invoiceEmailAttachmentLimit: 2 });
  small.invoices.invoice = ready(sentRow());
  expect(
    text(
      await setup({ fakes: small }).call("admin_send_invoice_reminder", {
        invoiceId,
      }),
    ),
  ).toContain("too large");
  expect(small.invoices.claimReminder).not.toHaveBeenCalled();
  expect(
    (await reminding().call("admin_send_invoice_reminder", { invoiceId: 3 }))
      .isError,
  ).toBe(true);
  expect(
    (
      await reminding().call("admin_send_invoice_reminder", {
        invoiceId,
        to: "other@example.invalid",
      })
    ).isError,
  ).toBe(true);
});

it("MCPREM-04 a refused send is recorded as failed and answered as nothing sent, an uncertain one as unconfirmed, and a claim the store refuses sends nothing", async () => {
  for (const [failure, outcome] of [
    [Object.assign(new Error("refused"), { notSent: true }), "failed"],
    [new Error("timeout"), "unconfirmed"],
    [null, "unconfirmed"],
  ] as const) {
    const { fakes, changes, twice } = reminding();
    fakes.invoiceSender.send.mockRejectedValueOnce(failure);
    const done = await twice("admin_send_invoice_reminder", { invoiceId });
    if (outcome === "failed") {
      // Nothing went out, so it is not answered or recorded as a change.
      expect(done.second.isError).toBe(true);
      expect(text(done.second)).toContain("refused this reminder");
      expect(changes.finish).toHaveBeenLastCalledWith("row", "refused");
    } else {
      expect(body(done.second)).toMatchObject({
        changed: true,
        reminder: outcome,
      });
      expect(changes.finish).toHaveBeenLastCalledWith("row", "changed");
    }
    expect(fakes.invoices.finishReminder.mock.calls[0]![3]).toBe(outcome);
    expect(fakes.invoiceSender.send).toHaveBeenCalledTimes(1);
  }
  // Claimed before by the same operation: nothing is sent again.
  const handled = reminding();
  handled.fakes.invoices.claimReminder.mockResolvedValueOnce({
    kind: "ready",
    value: { send: false, to: "", today: "2026-12-04", invoice: sentRow() },
  } as never);
  expect(
    body(
      (await handled.twice("admin_send_invoice_reminder", { invoiceId }))
        .second,
    ),
  ).toMatchObject({ reminder: "already handled" });
  expect(handled.fakes.invoiceSender.send).not.toHaveBeenCalled();
  expect(handled.fakes.invoices.finishReminder).not.toHaveBeenCalled();
  // The store's own refusals: the claim, the second read, and the record.
  for (const method of [
    "claimReminder",
    "finishReminder",
    "invoice",
  ] as const) {
    const { fakes, twice } = reminding();
    if (method === "invoice")
      fakes.invoices.invoice = vi
        .fn()
        .mockResolvedValueOnce({ kind: "ready", value: sentRow() })
        .mockResolvedValue({ kind: "conflict" }) as never;
    else
      fakes.invoices[method].mockResolvedValueOnce({
        kind: "conflict",
      } as never);
    const result = (await twice("admin_send_invoice_reminder", { invoiceId }))
      .second;
    expect(result.isError).toBe(true);
    // Refused before the email: nothing is sent. Refused while recording
    // it: the one email went, and it is not sent again.
    expect(fakes.invoiceSender.send).toHaveBeenCalledTimes(
      method === "finishReminder" ? 1 : 0,
    );
  }
});

it("MCPREM-05 without an email sender or an invoice store the reminder tool says it isn't set up", async () => {
  for (const over of [{ invoiceSender: undefined }, { invoices: undefined }])
    expect(
      text(
        await setup({ fakes: stores(over) }).call(
          "admin_send_invoice_reminder",
          { invoiceId },
        ),
      ),
    ).toContain("isn't set up");
});
