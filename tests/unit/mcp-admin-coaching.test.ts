import { expect, it, vi } from "vitest";
import type { AgentChanges } from "../../src/agent-changes.ts";
import { ADMIN_COACHING_TOOL_NAMES } from "../../src/mcp-admin-coaching-tools.ts";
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
import type { McpStores } from "../../src/mcp-tools.ts";
import type { ChangeContext } from "../../src/mcp-write-tools.ts";

// #935 MCPCOACH-01..06: the coaching administration an administrator's
// allowed key may do, with invented stores.
// tests/integration/mcp-admin-coaching.test.ts runs them on the real ones.
const token = "d".repeat(64),
  adminToken = "a".repeat(64),
  keyId = "22222222-2222-4222-8222-222222222222",
  studentId = "55555555-5555-4555-8555-555555555555",
  invoiceId = "33333333-3333-4333-8333-333333333333",
  period = "2026-11-15";

const base = {
  members: { session: vi.fn() },
  memberExport: {},
} as unknown as McpStores;
const ready = (value: unknown) =>
  vi.fn(async (..._args: unknown[]) => ({ kind: "ready", value }) as never);
const entry = (over: Record<string, unknown> = {}) => ({
  month: period,
  minutes: 150,
  state: "submitted",
  revision: 4,
  snapshot: {
    minutes: 150,
    rate: { cents: 8000 },
    subtotalCents: 20000,
    name: "Invented Payer",
    sample: false,
  },
  ...over,
});
const overview = (over: Record<string, unknown> = {}) => ({
  ownerId: studentId,
  displayName: "Invented Student",
  month: period,
  period: { key: period, start: period, end: "2026-11-28", days: 14 },
  rate: { cents: 8000, effectiveMonth: "2026-11" },
  rateVersion: 2,
  entry: entry(),
  billing: {
    schedules: [{ unit: "days", days: 14, startsOn: "2026-11-01" }],
    defaulted: false,
    version: 3,
    nextStart: "2026-11-29",
  },
  billingItem: { item: "Coaching", revision: 6 },
  ownPeriods: [
    {
      key: period,
      start: period,
      end: "2026-11-28",
      started: true,
      open: true,
    },
  ],
  overrides: [],
  archived: false,
  date: "2026-12-05",
  toronto: "2026-12-05",
  sample: false,
  ...over,
});
function stores(over: Record<string, unknown> = {}) {
  return {
    invoices: {
      tax: { label: "HST", rateBasisPoints: 1300 },
      sample: false,
      coachingOverview: ready(overview()),
      coachingTermsInvoice: ready({
        terms: {
          id: "t",
          version: 2,
          priceCents: 150000,
          startsOn: "2026-11-01",
          endsOn: "2027-01-31",
        },
        recipient: {
          name: "Invented Payer",
          email: "old@example.invalid",
          company: "Invented Co",
        },
        invoiceId: null,
        earlier: [],
      }),
      studentBilling: ready({
        name: "Invented Payer",
        email: "old@example.invalid",
        company: "Invented Co",
        revision: 7,
      }),
      billingPeriods: ready({
        date: "2026-11-20",
        current: period,
        periods: [
          {
            key: "2026-11-29",
            start: "2026-11-29",
            end: "2026-12-12",
            started: false,
            open: false,
          },
        ],
      }),
      setCoachingRate: ready({ rateId: "r", version: 3 }),
      setBillingSchedule: ready({ version: 4, startsOn: "2026-11-29" }),
      setBillingItem: ready({ item: "Mentoring", revision: 7 }),
      setStudentBilling: ready({ revision: 8 }),
      setPeriodOpen: ready({ start: "2026-11-29", open: true }),
      overrideCoachingHours: ready({ month: period, revision: 5 }),
      returnCoaching: ready({ month: period, revision: 5 }),
      issueCoaching: ready({ invoiceId }),
      issueCoachingFromDraft: ready({ invoiceId }),
      issueCoachingTerms: ready({ invoiceId }),
      ...(over.invoices as object),
    },
    coachingTerms: {
      forStudent: ready({ version: 2, priceCents: 150000 }),
      save: ready({ version: 3 }),
    },
    agreedChanges: { record: ready({ id: "change" }) },
    ...Object.fromEntries(
      Object.entries(over).filter(([key]) => key !== "invoices"),
    ),
  };
}
type Fakes = ReturnType<typeof stores>;
function setup(fakes: Fakes = stores()) {
  const changes = {
      begin: vi.fn(async () => ({ kind: "ready", id: "own" }) as never),
      beginAdministrator: vi.fn(
        async () => ({ kind: "ready", id: "row" }) as never,
      ),
      finish: vi.fn(async () => undefined),
    },
    held = confirmations(),
    context: ChangeContext = {
      keyId,
      log: {
        ...changes,
        begin: changes.beginAdministrator,
      } as unknown as AgentChanges,
      confirmations: held,
      denied: ADMIN_CHANGES_ENDED,
    },
    server = agentServer(
      base,
      { invoices: fakes.invoices } as never,
      token,
      adminToken,
      {
        keyId,
        log: changes as unknown as AgentChanges,
        confirmations: held,
      },
      { stores: fakes as unknown as AdminChangeStores, context },
    );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await server.call(name, args)) as ToolResult;
  const twice = async (name: string, args: Record<string, unknown> = {}) => {
    const before = changes.beginAdministrator.mock.calls.length;
    const first = await call(name, args);
    expect(first.isError, text(first)).toBeUndefined();
    expect(body(first)).toMatchObject({ changed: false });
    expect(changes.beginAdministrator).toHaveBeenCalledTimes(before);
    const second = await call(name, {
      ...args,
      confirmationCode: body(first).confirmationCode,
    });
    expect(second.isError, text(second)).toBeUndefined();
    expect(changes.beginAdministrator).toHaveBeenLastCalledWith(keyId, name);
    expect(changes.begin).not.toHaveBeenCalled();
    return {
      preview: body(first).willChange as Record<string, unknown>,
      done: body(second),
    };
  };
  return { fakes, changes, server, call, twice };
}
const text = (result: ToolResult) =>
  (result.content[0] as { text: string }).text;
const body = (result: ToolResult) =>
  result.structuredContent as Record<string, unknown>;
const who = { studentReference: studentId, student: "Invented Student" };
const student = { studentReference: studentId };
const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/);
/** Every argument set here must be refused before anything is read or kept. */
async function refusedAll(
  call: ReturnType<typeof setup>["call"],
  name: string,
  sets: Record<string, unknown>[],
) {
  for (const args of sets)
    expect((await call(name, args)).isError, JSON.stringify(args)).toBe(true);
}

it("MCPCOACH-01 the coaching tools are administrator write tools: listed only with changes, none read-only, each with a title", () => {
  expect(ADMIN_COACHING_TOOL_NAMES).toEqual([
    "admin_set_hourly_rate",
    "admin_set_billing_period",
    "admin_set_billing_item",
    "admin_set_student_billing_details",
    "admin_set_period_open",
    "admin_change_hours",
    "admin_return_hours",
    "admin_issue_hours_invoice",
    "admin_issue_invoice_from_draft",
    "admin_save_coaching_terms",
    "admin_record_agreed_change",
    "admin_issue_terms_invoice",
  ]);
  expect(ADMIN_WRITE_TOOL_NAMES.slice(-18, -6)).toEqual(
    ADMIN_COACHING_TOOL_NAMES,
  );
  // The pages' table of titles is the tools' own.
  expect(ADMIN_CHANGE_TITLES).toEqual(ADMIN_WRITE_TOOL_TITLES);
  const { server } = setup();
  for (const name of ADMIN_COACHING_TOOL_NAMES) {
    const listed = server.tools.find((tool) => tool.name === name)!;
    expect(listed.annotations?.readOnlyHint).toBe(false);
    expect(listed.description).toContain("two calls");
    expect(ADMIN_WRITE_TOOL_TITLES[name]).toBe(listed.title);
  }
  // Closing a period, returning and changing hours take something away.
  const destructive = server.tools
    .filter(
      (tool) =>
        ADMIN_COACHING_TOOL_NAMES.includes(tool.name) &&
        tool.annotations?.destructiveHint,
    )
    .map((tool) => tool.name);
  expect(destructive).toEqual([
    "admin_set_period_open",
    "admin_change_hours",
    "admin_return_hours",
  ]);
  // An allowance without changes: unknown tools, but the periods are read.
  const reading = agentServer(
    base,
    { invoices: stores().invoices } as never,
    token,
    adminToken,
  );
  for (const name of ADMIN_COACHING_TOOL_NAMES)
    expect(reading.call(name, student)).toBeNull();
  expect(ADMIN_TOOL_NAMES).toContain("admin_list_billing_periods");
});

it("MCPCOACH-03 admin_list_billing_periods reads the Billing periods page, and the student's page lists their own periods", async () => {
  const { call, fakes } = setup();
  const listed = await call("admin_list_billing_periods");
  expect(body(listed)).toEqual({
    today: "2026-11-20",
    currentPeriod: period,
    periods: [
      {
        key: "2026-11-29",
        start: "2026-11-29",
        end: "2026-12-12",
        started: false,
        open: false,
      },
    ],
  });
  expect(fakes.invoices.billingPeriods).toHaveBeenCalledWith(adminToken);
  expect((await call("admin_list_billing_periods", { x: 1 })).isError).toBe(
    true,
  );
  fakes.invoices.billingPeriods.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  expect((await call("admin_list_billing_periods")).isError).toBe(true);
  const page = await call("admin_get_student_coaching", student);
  expect(body(page).ownPeriods).toEqual(overview().ownPeriods);
  const bare = agentServer(base, {}, token, adminToken);
  expect(
    ((await bare.call("admin_list_billing_periods", {})) as ToolResult).isError,
  ).toBe(true);
});

it("MCPCOACH-02 the hourly rate, billing period, billing item and billing details are set with the revision the page read", async () => {
  const { call, twice, fakes } = setup();
  const rate = await twice("admin_set_hourly_rate", {
    ...student,
    rateCents: 9000,
    effectiveMonth: "2026-12",
  });
  expect(rate.preview).toEqual({
    ...who,
    currentRateCents: 8000,
    currentRateFrom: "2026-11",
    newRateCents: 9000,
    effectiveMonth: "2026-12",
  });
  expect(fakes.invoices.setCoachingRate).toHaveBeenCalledWith(adminToken, {
    ownerId: studentId,
    effectiveMonth: "2026-12",
    cents: 9000,
    expectedVersion: 2,
    operationId: uuid,
  });
  expect(rate.done).toMatchObject({ changed: true, ...student });
  await refusedAll(call, "admin_set_hourly_rate", [
    { ...student, rateCents: 0, effectiveMonth: "2026-12" },
    { ...student, rateCents: 9000, effectiveMonth: "December" },
    { ...student, rateCents: 9000 },
    { rateCents: 9000, effectiveMonth: "2026-12" },
  ]);

  // The billing period: the page's four choices.
  const schedule = async (args: Record<string, unknown>) => {
    fakes.invoices.setBillingSchedule.mockClear();
    const done = await twice("admin_set_billing_period", {
      ...student,
      ...args,
    });
    return {
      ...done,
      sent: fakes.invoices.setBillingSchedule.mock.calls[0]![1],
    };
  };
  const weekly = await schedule({ length: "1-week" });
  expect(weekly.preview).toEqual({
    ...who,
    current: overview().billing.schedules,
    changeWouldStartOn: "2026-11-29",
    newLength: "1-week",
  });
  expect(weekly.sent).toEqual({
    ownerId: studentId,
    unit: "days",
    days: 7,
    expectedVersion: 3,
    operationId: uuid,
  });
  expect((await schedule({ length: "2-weeks" })).sent).toMatchObject({
    unit: "days",
    days: 14,
  });
  // Once a student has their own periods only the length changes.
  expect(
    text(
      await call("admin_set_billing_period", {
        ...student,
        length: "month",
        startsOn: "2026-12-01",
      }),
    ),
  ).toContain("Leave `startsOn` out");
  // On the company-wide periods the form asks for their first day.
  const defaulted = overview();
  defaulted.billing.defaulted = true;
  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "ready",
    value: defaulted,
  } as never);
  expect(
    text(
      await call("admin_set_billing_period", { ...student, length: "month" }),
    ),
  ).toContain("with `startsOn`");
  const monthly = await schedule({ length: "month", startsOn: "2026-12-01" });
  expect(monthly.sent).toEqual({
    ownerId: studentId,
    unit: "month",
    startsOn: "2026-12-01",
    expectedVersion: 3,
    operationId: uuid,
  });
  expect(monthly.preview).toEqual({
    ...who,
    current: "the company-wide periods",
    firstPeriodStartsOn: "2026-12-01",
    newLength: "month",
  });
  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "ready",
    value: overview(),
  } as never);
  const custom = await schedule({ length: "custom", days: 10 });
  expect(custom.sent).toMatchObject({ unit: "days", days: 10 });
  expect(custom.preview).toMatchObject({ newLength: "custom", days: 10 });
  await refusedAll(call, "admin_set_billing_period", [
    { ...student, length: "fortnight" },
    { ...student, length: "custom" },
    { ...student, length: "custom", days: 32 },
    { ...student, length: "month", days: 3 },
    { ...student, length: "month", startsOn: "soon" },
    { ...student },
  ]);

  const item = await twice("admin_set_billing_item", {
    ...student,
    item: " Mentoring ",
  });
  expect(item.preview).toEqual({
    ...who,
    currentItem: "Coaching",
    newItem: "Mentoring",
  });
  expect(fakes.invoices.setBillingItem).toHaveBeenCalledWith(adminToken, {
    ownerId: studentId,
    item: "Mentoring",
    expectedRevision: 6,
    operationId: uuid,
  });
  await refusedAll(call, "admin_set_billing_item", [
    { ...student, item: " " },
    { ...student, item: "x".repeat(101) },
    { ...student },
  ]);

  const details = {
    ...student,
    name: "Invented Payer",
    company: "Invented Co",
    email: "new@example.invalid",
  };
  const billing = await twice("admin_set_student_billing_details", details);
  expect(billing.preview).toEqual({
    ...who,
    current: {
      name: "Invented Payer",
      company: "Invented Co",
      email: "old@example.invalid",
    },
    new: {
      name: "Invented Payer",
      company: "Invented Co",
      email: "new@example.invalid",
    },
  });
  expect(fakes.invoices.setStudentBilling).toHaveBeenCalledWith(adminToken, {
    ownerId: studentId,
    name: "Invented Payer",
    company: "Invented Co",
    email: "new@example.invalid",
    expectedRevision: 7,
    operationId: uuid,
  });
  // None saved yet: the form's revision is 0.
  fakes.invoices.studentBilling.mockResolvedValue({
    kind: "ready",
    value: null,
  } as never);
  const first = await twice("admin_set_student_billing_details", details);
  expect(first.preview).toMatchObject({ current: null });
  expect(fakes.invoices.setStudentBilling.mock.calls.at(-1)![1]).toMatchObject({
    expectedRevision: 0,
  });
  await refusedAll(call, "admin_set_student_billing_details", [
    { ...details, email: undefined },
    { ...details, name: " " },
    { ...details, company: 3 },
  ]);
  fakes.invoices.studentBilling.mockResolvedValue({ kind: "denied" } as never);
  expect(
    text(await call("admin_set_student_billing_details", details)),
  ).toContain("no longer");
});

it("MCPCOACH-03 a period is opened or closed only when the page lists it: company-wide, or one of the student's own", async () => {
  const { call, twice, fakes } = setup();
  const company = await twice("admin_set_period_open", {
    periodStart: "2026-11-29",
    state: "open",
  });
  expect(company.preview).toEqual({
    companyWide: true,
    period: { start: "2026-11-29", end: "2026-12-12", started: false },
    currently: "closed",
    change: "open",
  });
  expect(fakes.invoices.setPeriodOpen).toHaveBeenCalledWith(adminToken, {
    start: "2026-11-29",
    open: true,
    operationId: uuid,
  });
  const own = await twice("admin_set_period_open", {
    ...student,
    periodStart: period,
    state: "closed",
  });
  expect(own.preview).toEqual({
    ...who,
    companyWide: false,
    period: { start: period, end: "2026-11-28", started: true },
    currently: "open",
    change: "closed",
  });
  expect(fakes.invoices.setPeriodOpen).toHaveBeenLastCalledWith(adminToken, {
    ownerId: studentId,
    start: period,
    open: false,
    operationId: uuid,
  });
  // Not on the list, already so, or a student on the company-wide periods.
  for (const [args, said] of [
    [{ periodStart: "2026-01-04", state: "open" }, "isn't one of"],
    [{ periodStart: "2026-11-29", state: "closed" }, "already closed"],
    [{ ...student, periodStart: "2026-01-04", state: "open" }, "isn't one of"],
  ] as const) {
    const answer = await call("admin_set_period_open", args);
    expect(answer.isError).toBe(true);
    expect(text(answer)).toContain(said);
  }
  fakes.invoices.coachingOverview.mockResolvedValueOnce({
    kind: "ready",
    value: overview({ ownPeriods: null }),
  } as never);
  expect(
    text(
      await call("admin_set_period_open", {
        ...student,
        periodStart: period,
        state: "open",
      }),
    ),
  ).toContain("company-wide periods");
  await refusedAll(call, "admin_set_period_open", [
    { periodStart: "2026-11-29", state: "ajar" },
    { periodStart: "tomorrow", state: "open" },
    { state: "open" },
    { studentReference: 4, periodStart: period, state: "open" },
  ]);
  fakes.invoices.billingPeriods.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  expect(
    text(
      await call("admin_set_period_open", {
        periodStart: "2026-11-29",
        state: "open",
      }),
    ),
  ).toBe(ADMIN_CHANGES_ENDED);
});

it("MCPCOACH-04 hours are changed and returned with a reason, against the revision the page read", async () => {
  const { call, twice, fakes } = setup();
  const changed = await twice("admin_change_hours", {
    ...student,
    period,
    minutes: 120,
    reason: " Agreed by email ",
  });
  expect(changed.preview).toEqual({
    ...who,
    period: { start: period, end: "2026-11-28" },
    state: "submitted",
    currentMinutes: 150,
    newMinutes: 120,
    rateCents: 8000,
    subtotalAtThisRateCents: 16000,
    reason: "Agreed by email",
  });
  // The figure already saved, and hours already invoiced: nothing to do.
  expect(
    text(
      await call("admin_change_hours", {
        ...student,
        period,
        minutes: 150,
        reason: "x",
      }),
    ),
  ).toContain("already saved");
  fakes.invoices.coachingOverview.mockResolvedValueOnce({
    kind: "ready",
    value: overview({ entry: entry({ state: "invoiced" }) }),
  } as never);
  expect(
    text(
      await call("admin_change_hours", {
        ...student,
        period,
        minutes: 60,
        reason: "x",
      }),
    ),
  ).toContain("are invoiced");
  expect(fakes.invoices.coachingOverview).toHaveBeenCalledWith(
    adminToken,
    period,
    studentId,
  );
  expect(fakes.invoices.overrideCoachingHours).toHaveBeenCalledWith(
    adminToken,
    {
      ownerId: studentId,
      month: period,
      minutes: 120,
      reason: "Agreed by email",
      expectedRevision: 4,
      operationId: uuid,
    },
  );
  // A period with no hours saved: entered against revision 0.
  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "ready",
    value: overview({ entry: null }),
  } as never);
  const entered = await twice("admin_change_hours", {
    ...student,
    period,
    minutes: 60,
    reason: "Entered for them",
  });
  expect(entered.preview).toMatchObject({
    state: null,
    currentMinutes: null,
    note: expect.stringContaining("requests the invoice at once"),
  });
  // No hours saved and none entered, and no rate to work an amount from.
  expect(
    text(
      await call("admin_change_hours", {
        ...student,
        period,
        minutes: 0,
        reason: "x",
      }),
    ),
  ).toContain("already saved");
  expect(
    fakes.invoices.overrideCoachingHours.mock.calls.at(-1)![1],
  ).toMatchObject({ expectedRevision: 0 });
  // Nothing to return, issue from a request, or issue from a draft.
  for (const [name, args] of [
    ["admin_return_hours", { reason: "Wrong period" }],
    ["admin_issue_hours_invoice", {}],
    ["admin_issue_invoice_from_draft", { reason: "They asked" }],
  ] as const)
    expect(text(await call(name, { ...student, period, ...args }))).toContain(
      "no hours saved",
    );
  await refusedAll(call, "admin_change_hours", [
    { ...student, period, minutes: -1, reason: "x" },
    { ...student, period, minutes: 60, reason: " " },
    { ...student, period, minutes: 60, reason: "x".repeat(501) },
    { ...student, minutes: 60, reason: "x" },
  ]);

  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "ready",
    value: overview(),
  } as never);
  const returned = await twice("admin_return_hours", {
    ...student,
    period,
    reason: "Wrong period",
  });
  expect(returned.preview).toEqual({
    ...who,
    period: { start: period, end: "2026-11-28" },
    state: "submitted",
    minutes: 150,
    reason: "Wrong period",
  });
  expect(fakes.invoices.returnCoaching).toHaveBeenCalledWith(adminToken, {
    ownerId: studentId,
    month: period,
    expectedRevision: 4,
    operationId: uuid,
    reason: "Wrong period",
  });
  await refusedAll(call, "admin_return_hours", [
    { ...student, period },
    { ...student, reason: "x" },
  ]);
  // The store's refusal is the tool's.
  fakes.invoices.returnCoaching.mockResolvedValueOnce({
    kind: "conflict",
  } as never);
  const first = await call("admin_return_hours", {
    ...student,
    period,
    reason: "Wrong period",
  });
  const second = await call("admin_return_hours", {
    ...student,
    period,
    reason: "Wrong period",
    confirmationCode: body(first).confirmationCode,
  });
  expect(second.isError).toBe(true);
});

it("MCPCOACH-04 MCPCOACH-05 invoices are issued from a request and from a draft, with the amounts the page states and tax as the site is set up", async () => {
  const { call, twice, fakes } = setup();
  const issued = await twice("admin_issue_hours_invoice", {
    ...student,
    period,
  });
  expect(issued.preview).toEqual({
    ...who,
    period: { start: period, end: "2026-11-28" },
    state: "submitted",
    minutes: 150,
    rateCents: 8000,
    subtotalCents: 20000,
    taxCents: 2600,
    totalCents: 22600,
    paymentTerms: "net_15",
    line: "the student's billing item and the usual description",
    sample: false,
  });
  expect(fakes.invoices.issueCoaching).toHaveBeenCalledWith(adminToken, {
    ownerId: studentId,
    month: period,
    expectedRevision: 4,
    operationId: uuid,
  });
  expect(issued.done).toMatchObject({ changed: true, invoiceId });
  // The page's choices: payment terms and this invoice's own line.
  const chosen = await twice("admin_issue_hours_invoice", {
    ...student,
    period,
    paymentTerms: "net_30",
    item: "Mentoring",
    description: "November sessions",
  });
  expect(chosen.preview).toMatchObject({
    paymentTerms: "net_30",
    line: "Mentoring · November sessions",
  });
  expect(fakes.invoices.issueCoaching.mock.calls.at(-1)![1]).toMatchObject({
    terms: "net_30",
    line: { item: "Mentoring", description: "November sessions" },
  });
  // This site works out the tax: a typed one is refused.
  const typed = await call("admin_issue_hours_invoice", {
    ...student,
    period,
    taxCents: 100,
  });
  expect(typed.isError).toBe(true);
  expect(text(typed)).toContain("leave `taxCents` out");
  await refusedAll(call, "admin_issue_hours_invoice", [
    { ...student, period, paymentTerms: "net_90" },
    { ...student, period, item: "Mentoring" },
    { ...student, period, item: "Mentoring", description: " " },
    { ...student },
  ]);

  // As the page: no issue form for a zero total or another billing mode.
  for (const snapshot of [
    { ...entry().snapshot, subtotalCents: 0 },
    { ...entry().snapshot, sample: true },
  ]) {
    fakes.invoices.coachingOverview.mockResolvedValueOnce({
      kind: "ready",
      value: overview({ entry: entry({ snapshot }) }),
    } as never);
    expect(
      text(await call("admin_issue_hours_invoice", { ...student, period })),
    ).toContain("can't be invoiced as it stands");
  }
  // Requested hours are not a draft.
  expect(
    text(
      await call("admin_issue_invoice_from_draft", {
        ...student,
        period,
        reason: "x",
      }),
    ),
  ).toContain("aren't a saved draft");
  // A draft is issued at the current rate, with a reason.
  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "ready",
    value: overview({ entry: entry({ state: "draft", snapshot: null }) }),
  } as never);
  const draft = await twice("admin_issue_invoice_from_draft", {
    ...student,
    period,
    reason: " They asked by phone ",
  });
  expect(draft.preview).toMatchObject({
    state: "draft",
    minutes: 150,
    rateCents: 8000,
    subtotalCents: 20000,
    taxCents: 2600,
    totalCents: 22600,
    reason: "They asked by phone",
  });
  expect(fakes.invoices.issueCoachingFromDraft).toHaveBeenCalledWith(
    adminToken,
    {
      ownerId: studentId,
      month: period,
      expectedRevision: 4,
      operationId: uuid,
      reason: "They asked by phone",
    },
  );
  // A draft was never requested: nothing to issue as a request or return.
  for (const [name, args] of [
    ["admin_issue_hours_invoice", {}],
    ["admin_return_hours", { reason: "x" }],
  ] as const)
    expect(text(await call(name, { ...student, period, ...args }))).toContain(
      "hasn't requested an invoice",
    );
  await refusedAll(call, "admin_issue_invoice_from_draft", [
    { ...student, period },
    { ...student, period, reason: "x", paymentTerms: 3 },
  ]);
  // No rate: nothing to state, so nothing to issue.
  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "ready",
    value: overview({
      rate: null,
      entry: entry({ state: "draft", snapshot: null }),
    }),
  } as never);
  expect(
    text(
      await call("admin_issue_invoice_from_draft", {
        ...student,
        period,
        reason: "x",
      }),
    ),
  ).toContain("no hourly rate");

  // A site that takes a typed tax needs one, and states it.
  const sample = setup(
    stores({ invoices: { tax: undefined, sample: true } }) as Fakes,
  );
  const needed = await sample.call("admin_issue_hours_invoice", {
    ...student,
    period,
  });
  expect(needed.isError).toBe(true);
  expect(text(needed)).toContain("give `taxCents`");
  const taxed = await sample.twice("admin_issue_hours_invoice", {
    ...student,
    period,
    taxCents: 0,
  });
  expect(taxed.preview).toMatchObject({ taxCents: 0, totalCents: 20000 });
  expect(sample.fakes.invoices.issueCoaching).toHaveBeenCalledWith(
    adminToken,
    expect.objectContaining({ taxCents: 0 }),
  );
});

it("MCPCOACH-05 terms are saved as a new version, an agreed change is recorded and the terms invoice is issued for the current version", async () => {
  const { call, twice, fakes } = setup();
  const terms = {
    ...student,
    priceCents: 180000,
    startsOn: "2027-01-01",
    endsOn: "2027-03-31",
    renewsOn: "2027-04-01",
    reviewMinutes: 120,
    coachingSessions: 6,
    aiRequests: 200,
  };
  const saved = await twice("admin_save_coaching_terms", terms);
  expect(saved.preview).toEqual({
    ...who,
    currentVersion: 2,
    newTerms: {
      priceCents: 180000,
      startsOn: "2027-01-01",
      endsOn: "2027-03-31",
      renewsOn: "2027-04-01",
      reviewMinutes: 120,
      coachingSessions: 6,
      aiRequests: 200,
      sessionMinutes: 60,
      practiceExchanges: 15,
    },
  });
  expect(fakes.coachingTerms.save).toHaveBeenCalledWith(adminToken, {
    ...(saved.preview.newTerms as object),
    ownerId: studentId,
    expectedVersion: 2,
    operationId: uuid,
  });
  expect(saved.done).toMatchObject({ changed: true, version: 3 });
  const own = await twice("admin_save_coaching_terms", {
    ...terms,
    sessionMinutes: 30,
    practiceExchanges: 20,
  });
  expect(own.preview.newTerms).toMatchObject({
    sessionMinutes: 30,
    practiceExchanges: 20,
  });
  await refusedAll(call, "admin_save_coaching_terms", [
    { ...terms, priceCents: 0 },
    { ...terms, endsOn: "2026-12-31" },
    { ...terms, sessionMinutes: 5 },
    { ...terms, aiRequests: undefined },
  ]);

  const agreed = await twice("admin_record_agreed_change", {
    ...student,
    kind: "refund",
    agreed: " Half back ",
    reason: " Moved away ",
  });
  expect(agreed.preview).toEqual({
    ...who,
    kind: "refund",
    agreed: "Half back",
    reason: "Moved away",
  });
  expect(fakes.agreedChanges.record).toHaveBeenCalledWith(adminToken, {
    kind: "refund",
    agreed: "Half back",
    reason: "Moved away",
    ownerId: studentId,
    operationId: uuid,
  });
  await refusedAll(call, "admin_record_agreed_change", [
    { ...student, kind: "gift", agreed: "x", reason: "y" },
    { ...student, kind: "refund", agreed: "x" },
  ]);

  const invoice = await twice("admin_issue_terms_invoice", student);
  expect(invoice.preview).toEqual({
    ...who,
    billedTo: {
      name: "Invented Payer",
      email: "old@example.invalid",
      company: "Invented Co",
    },
    termsVersion: 2,
    termsFrom: "2026-11-01",
    termsTo: "2027-01-31",
    priceCents: 150000,
    taxCents: 19500,
    totalCents: 169500,
    paymentTerms: "net_15",
    line: "the student's billing item and the usual description",
    sample: false,
  });
  expect(fakes.invoices.issueCoachingTerms).toHaveBeenCalledWith(adminToken, {
    ownerId: studentId,
    version: 2,
    operationId: uuid,
  });
  await refusedAll(call, "admin_issue_terms_invoice", [
    { ...student, taxCents: 5 },
    { ...student, paymentTerms: "later" },
  ]);
  // What the package page's card says instead of offering the form.
  const card = async (over: Record<string, unknown>) => {
    const value = (
      (await stores().invoices.coachingTermsInvoice()) as unknown as {
        value: Record<string, unknown>;
      }
    ).value;
    fakes.invoices.coachingTermsInvoice.mockResolvedValueOnce({
      kind: "ready",
      value: { ...value, ...over },
    } as never);
    return call("admin_issue_terms_invoice", student);
  };
  expect(text(await card({ recipient: null }))).toContain("no billing details");
  expect(text(await card({ invoiceId: "inv-1" }))).toContain(
    "already invoiced (invoice inv-1)",
  );
  expect(text(await card({ terms: null }))).toContain("no coaching terms");
  // TERMSINV318-08: an earlier version with overlapping dates is named.
  const earlier = [
    {
      version: 1,
      startsOn: "2026-11-01",
      endsOn: "2026-12-31",
      invoiceId: "inv-0",
    },
  ];
  expect(body(await card({ earlier })).willChange).toMatchObject({
    alreadyInvoicedForOverlappingDates: earlier,
    warning: expect.stringContaining("only if the student owes both"),
  });
  fakes.invoices.coachingTermsInvoice.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  expect((await call("admin_issue_terms_invoice", student)).isError).toBe(true);
  // No terms yet: first version from 0, and no invoice.
  fakes.coachingTerms.forStudent.mockResolvedValue({
    kind: "ready",
    value: null,
  } as never);
  expect(
    (await twice("admin_save_coaching_terms", terms)).preview,
  ).toMatchObject({ currentVersion: null });
  expect(fakes.coachingTerms.save.mock.calls.at(-1)![1]).toMatchObject({
    expectedVersion: 0,
  });
  fakes.coachingTerms.forStudent.mockResolvedValue({
    kind: "not-found",
  } as never);
  expect((await call("admin_save_coaching_terms", terms)).isError).toBe(true);
});

it("MCPCOACH-06 a site without these stores, a student who is gone and an ended allowance each change nothing", async () => {
  const bare = setup({} as Fakes);
  for (const [name, args] of [
    ["admin_set_hourly_rate", { rateCents: 1, effectiveMonth: "2026-12" }],
    ["admin_set_period_open", { periodStart: period, state: "open" }],
    [
      "admin_save_coaching_terms",
      {
        priceCents: 1,
        startsOn: period,
        endsOn: period,
        renewsOn: period,
        reviewMinutes: 0,
        coachingSessions: 0,
        aiRequests: 0,
      },
    ],
    ["admin_record_agreed_change", { kind: "other", agreed: "a", reason: "b" }],
    ["admin_issue_terms_invoice", {}],
  ] as const)
    expect(
      text(await bare.call(name, { ...student, ...args })),
      name,
    ).toContain("isn't set up");
  expect(
    text(
      await bare.call("admin_set_period_open", {
        periodStart: period,
        state: "open",
      }),
    ),
  ).toContain("isn't set up");
  // The invoices are there but not the terms.
  const partial = setup({ invoices: stores().invoices } as Fakes);
  expect(
    text(
      await partial.call("admin_record_agreed_change", {
        ...student,
        kind: "other",
        agreed: "a",
        reason: "b",
      }),
    ),
  ).toContain("isn't set up");

  const { call, fakes, changes } = setup();
  fakes.invoices.coachingOverview.mockResolvedValueOnce({
    kind: "not-found",
  } as never);
  expect(
    (await call("admin_set_billing_item", { ...student, item: "Mentoring" }))
      .isError,
  ).toBe(true);
  // Previewed, then the allowance ends: the record refuses, no store call.
  const first = await call("admin_set_billing_item", {
    ...student,
    item: "Mentoring",
  });
  changes.beginAdministrator.mockResolvedValueOnce({ kind: "denied" } as never);
  const second = await call("admin_set_billing_item", {
    ...student,
    item: "Mentoring",
    confirmationCode: body(first).confirmationCode,
  });
  expect(text(second)).toBe(ADMIN_CHANGES_ENDED);
  expect(fakes.invoices.setBillingItem).not.toHaveBeenCalled();
});

it("MCPCOACH-06 every tool that names a student stops at a page it can't read, and passes on what the store refuses", async () => {
  const { call, fakes, changes } = setup();
  const terms = {
    priceCents: 1000,
    startsOn: period,
    endsOn: period,
    renewsOn: period,
    reviewMinutes: 0,
    coachingSessions: 0,
    aiRequests: 0,
  };
  const calls: [string, Record<string, unknown>][] = [
    ["admin_set_hourly_rate", { rateCents: 1, effectiveMonth: "2026-12" }],
    ["admin_set_billing_period", { length: "month" }],
    ["admin_set_billing_item", { item: "Mentoring" }],
    [
      "admin_set_student_billing_details",
      { name: "A", company: "B", email: "a@example.invalid" },
    ],
    ["admin_set_period_open", { periodStart: period, state: "closed" }],
    ["admin_change_hours", { period, minutes: 1, reason: "x" }],
    ["admin_return_hours", { period, reason: "x" }],
    ["admin_issue_hours_invoice", { period }],
    ["admin_issue_invoice_from_draft", { period, reason: "x" }],
    ["admin_save_coaching_terms", terms],
    ["admin_record_agreed_change", { kind: "other", agreed: "a", reason: "b" }],
    ["admin_issue_terms_invoice", {}],
  ];
  expect(calls.map(([name]) => name)).toEqual(ADMIN_COACHING_TOOL_NAMES);
  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "not-found",
  } as never);
  for (const [name, args] of calls)
    expect((await call(name, { ...student, ...args })).isError, name).toBe(
      true,
    );
  expect(changes.beginAdministrator).not.toHaveBeenCalled();

  // A student with no rate yet and a page with no period: said as nothing.
  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "ready",
    value: overview({ rate: null, period: null }),
  } as never);
  expect(
    body(
      await call("admin_set_hourly_rate", {
        ...student,
        rateCents: 9000,
        effectiveMonth: "2026-12",
      }),
    ).willChange,
  ).toMatchObject({ currentRateCents: null, currentRateFrom: null });
  expect(
    body(
      await call("admin_change_hours", {
        ...student,
        period,
        minutes: 1,
        reason: "x",
      }),
    ).willChange,
  ).toMatchObject({ period: null });

  // The store refuses the second call: nothing is reported as changed.
  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "ready",
    value: overview({ entry: entry({ state: "draft", snapshot: null }) }),
  } as never);
  const refusedBy = async (
    name: string,
    args: Record<string, unknown>,
    store: { mockResolvedValueOnce(value: never): unknown },
  ) => {
    const first = await call(name, args);
    store.mockResolvedValueOnce({ kind: "conflict" } as never);
    const second = await call(name, {
      ...args,
      confirmationCode: body(first).confirmationCode,
    });
    expect(second.isError, name).toBe(true);
    expect(changes.finish).toHaveBeenLastCalledWith("row", "refused");
  };
  await refusedBy(
    "admin_issue_invoice_from_draft",
    { ...student, period, reason: "x" },
    fakes.invoices.issueCoachingFromDraft,
  );
  await refusedBy(
    "admin_set_period_open",
    { periodStart: "2026-11-29", state: "open" },
    fakes.invoices.setPeriodOpen,
  );
  await refusedBy(
    "admin_save_coaching_terms",
    { ...student, ...terms },
    fakes.coachingTerms.save,
  );
  // A typed tax on a draft, where the site works it out.
  expect(
    text(
      await call("admin_issue_invoice_from_draft", {
        ...student,
        period,
        reason: "x",
        taxCents: 1,
      }),
    ),
  ).toContain("leave `taxCents` out");
  // The invoices are set up but the package store is not.
  const partial = setup({ invoices: stores().invoices } as Fakes);
  expect(
    text(
      await partial.call("admin_save_coaching_terms", { ...student, ...terms }),
    ),
  ).toContain("isn't set up");
});

it("MCPCOACH-04 MCPCOACH-06 an archived student, a period not yet ended, a draft with no amount and figures that moved after the preview each change nothing", async () => {
  const { fakes, call } = setup();
  const reads = (over: Record<string, unknown>) =>
    fakes.invoices.coachingOverview.mockResolvedValue({
      kind: "ready",
      value: overview(over),
    } as never);
  const draft = entry({ state: "draft", snapshot: null });
  const fromDraft = { ...student, period, reason: "They asked" };
  // The page offers an archived student no form but Return.
  reads({ archived: true });
  for (const [name, args] of [
    ["admin_set_hourly_rate", { rateCents: 9000, effectiveMonth: "2026-12" }],
    ["admin_change_hours", { period, minutes: 60, reason: "x" }],
    ["admin_issue_hours_invoice", { period }],
  ] as const)
    expect(text(await call(name, { ...student, ...args }))).toContain(
      "that student is archived",
    );
  const returned = await call("admin_return_hours", {
    ...student,
    period,
    reason: "Archived by mistake",
  });
  expect(returned.isError, text(returned)).toBeUndefined();
  // PERIOD832-03: a period is invoiced only after its last day.
  reads({ date: "2026-11-28", toronto: "2026-11-28" });
  expect(
    text(await call("admin_issue_hours_invoice", { ...student, period })),
  ).toContain("that period ends on 2026-11-28");
  // A calendar month has no such rule on the page's request form.
  reads({ month: "2026-11", date: "2026-11-28" });
  expect(
    (await call("admin_issue_hours_invoice", { ...student, period: "2026-11" }))
      .isError,
  ).toBeUndefined();
  reads({ entry: draft, date: "2026-11-28", toronto: "2026-11-28" });
  expect(
    text(await call("admin_issue_invoice_from_draft", fromDraft)),
  ).toContain("that period ends on 2026-11-28");
  // No rate, or no hours: nothing to invoice.
  for (const over of [
    { entry: draft, rate: null },
    { entry: entry({ state: "draft", snapshot: null, minutes: 0 }) },
  ]) {
    reads(over);
    expect(
      text(await call("admin_issue_invoice_from_draft", fromDraft)),
    ).toContain("there is no amount to invoice");
  }
  // The rate, the hours or the page itself moved between the two calls.
  for (const [later, says] of [
    [{ entry: draft, rate: { cents: 9000 } }, "changed since the first call"],
    [{ entry: entry({ state: "draft", minutes: 60 }) }, "changed since"],
    [{ entry: null }, "changed since the first call"],
    [{ entry: draft, rate: null }, "changed since the first call"],
  ] as const) {
    reads({ entry: draft });
    const first = await call("admin_issue_invoice_from_draft", fromDraft);
    reads(later);
    const second = await call("admin_issue_invoice_from_draft", {
      ...fromDraft,
      confirmationCode: body(first).confirmationCode,
    });
    expect(second.isError).toBe(true);
    expect(text(second)).toContain(says);
  }
  reads({ entry: draft });
  const first = await call("admin_issue_invoice_from_draft", fromDraft);
  fakes.invoices.coachingOverview.mockResolvedValue({
    kind: "not-found",
  } as never);
  expect(
    (
      await call("admin_issue_invoice_from_draft", {
        ...fromDraft,
        confirmationCode: body(first).confirmationCode,
      })
    ).isError,
  ).toBe(true);
  expect(fakes.invoices.issueCoachingFromDraft).not.toHaveBeenCalled();
});
