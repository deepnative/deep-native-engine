import { beforeEach, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import {
  needsAttention,
  shiftMonth,
  simpleInvoiceStore,
  type InvoiceSettings,
} from "../../src/simple-invoice-store.ts";
import {
  practiceTransaction,
  type PracticeTransaction,
} from "../../src/practice-session-lifetime.ts";
import { invoiceDigest } from "../../src/simple-invoice-values.ts";
import {
  defaultSchedule,
  type PeriodOpening,
} from "../../src/coaching-values.ts";
import { hash } from "../../src/store.ts";
import type {
  CoachingMonth,
  CoachingRate,
  CoachingSnapshot,
} from "../../src/coaching-values.ts";
vi.mock("../../src/practice-session-lifetime.ts", async () => ({
  ...(await vi.importActual<
    typeof import("../../src/practice-session-lifetime.ts")
  >("../../src/practice-session-lifetime.ts")),
  practiceTransaction: vi.fn(),
}));
const id = "11111111-1111-4111-8111-111111111111",
  key = "22222222-2222-4222-8222-222222222222",
  token = "a".repeat(64),
  month = "2026-10",
  rate: CoachingRate = { id, effectiveMonth: month, cents: 12000, version: 1 };
const snapshot: CoachingSnapshot = {
  month,
  minutes: 90,
  rate,
  subtotalCents: 18000,
  name: "Invented",
  email: "invented@example.invalid",
  sample: true,
};
const draft: CoachingMonth = {
  month,
  periodStart: "2026-10-01",
  periodEnd: "2026-10-31",
  minutes: 90,
  name: snapshot.name,
  email: snapshot.email,
  // #903: a request needs the company name and invoice email.
  company: "Invented Co",
  state: "draft",
  revision: 1,
  submittedRevision: null,
  snapshot: null,
  invoiceId: null,
  previousInvoiceId: null,
  returnReason: null,
};
const submitted = {
  ...draft,
  state: "submitted" as const,
  revision: 2,
  submittedRevision: 2,
  snapshot,
};
const rateInput = {
    ownerId: id,
    effectiveMonth: month,
    cents: 12000,
    expectedVersion: 1,
    operationId: key,
  },
  save = {
    month,
    minutes: 90,
    name: snapshot.name,
    email: snapshot.email,
    expectedRevision: 1,
    operationId: key,
  },
  submit = {
    month,
    rateId: id,
    sample: true,
    expectedRevision: 1,
    operationId: key,
  },
  action = {
    ownerId: id,
    month,
    expectedRevision: 2,
    operationId: key,
    reason: "Correction",
    taxCents: 0,
  };
/** #923: an opening for this student on every day these tests use. */
const EVERY_DAY_OPEN: PeriodOpening[] = [
  ...Array.from({ length: 200 }, (_, i) =>
    new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10),
  ),
  "2999-01-01",
].map((start) => ({ start, own: true, open: true }));
function fixture(
  o: {
    admin?: boolean;
    entry?: CoachingMonth | null;
    rates?: CoachingRate[];
    snapshot?: CoachingSnapshot | null;
    receipt?: { digest: string; result: unknown };
    activeInvoice?: boolean;
    invoice?: {
      voidReason: string | null;
      paidCents: number;
      delivery: string;
    } | null;
    settings?: InvoiceSettings;
    dashboard?: { summary: unknown; rows: unknown[] };
    studentGone?: boolean;
    overrides?: unknown[];
    schedules?: unknown[];
    lastSaved?: string;
    date?: string;
    /** #856: Toronto today, and the period's issue-from-draft reason. */
    today?: string;
    adminIssue?: { reason: string; on: string };
    /** #868: the saved billing recipient and the student's name. */
    recipient?: { name: string; email: string; company: string | null };
    displayName?: string | null;
    /** #868: another save or entry wrote the period after it was read. */
    raced?: boolean;
    /** #881: the student is archived. */
    archived?: boolean;
    /** #904: the student's billing item. */
    item?: { item: string; revision: number };
    /** #923: the period openings; by default every period here is open. */
    openings?: PeriodOpening[];
  } = {},
) {
  const query = vi.fn(async (sql: string, _args?: unknown[]) => {
    let rows: unknown[] = [];
    // #856: the next number in the invoice's series.
    if (sql.includes("simple_invoice_numbers")) rows = [{ issued: 7 }];
    // #906: the Toronto year's counter for real invoices.
    else if (sql.includes("allocate_invoice_number"))
      rows = [{ number: "DN-2026-0007" }];
    else if (sql.includes("FROM coaching_period_openings"))
      rows = o.openings ?? EVERY_DAY_OPEN;
    else if (sql.includes("FROM coaching_billing_items"))
      rows = o.item ? [o.item] : [];
    else if (sql.includes(" AS archived"))
      rows = [{ archived: o.archived ?? false }];
    else if (sql.includes("AS student_present"))
      rows = o.studentGone ? [] : [{ student_present: true }];
    else if (sql.includes("FROM principals WHERE token_hash"))
      rows = [
        {
          id,
          kind: o.admin ? "staff" : "member",
          expires: new Date("2099-01-01"),
        },
      ];
    else if (sql.includes("FROM authorized_staff_profiles"))
      rows = [{ role: "platform_admin" }];
    else if (sql.includes("FROM principals p JOIN learners"))
      rows = [{ expires: new Date("2099-01-01") }];
    else if (sql.includes("FROM workspaces WHERE")) rows = [{ id }];
    else if (sql.includes("FROM simple_invoice_operations"))
      rows = o.receipt ? [o.receipt] : [];
    else if (sql.includes('AS "submittedMinutes"'))
      rows = [o.dashboard?.summary];
    else if (sql.includes('AS "yearMinutes"')) rows = o.dashboard?.rows ?? [];
    else if (sql.includes("FROM coaching_billing_schedules"))
      rows = o.schedules ?? [];
    else if (sql.includes("max(period_end)"))
      rows = [{ last: o.lastSaved ?? null }];
    else if (sql.includes("AS month"))
      rows = [{ month, date: o.date ?? month + "-31" }];
    else if (sql.includes("AS today"))
      rows = [{ today: o.today ?? month + "-31" }];
    else if (sql.includes("FROM billing_profiles"))
      rows = o.recipient ? [o.recipient] : [];
    else if (sql.includes("FROM learners WHERE id"))
      rows =
        o.displayName === undefined ? [] : [{ displayName: o.displayName }];
    else if (sql.includes("FROM coaching_admin_issues"))
      rows = o.adminIssue ? [o.adminIssue] : [];
    else if (sql.includes("FROM coaching_rates")) rows = o.rates ?? [rate];
    else if (sql.includes("o.reason,o.state")) rows = o.overrides ?? [];
    else if (sql.includes("FROM coaching_months"))
      rows = o.entry === null ? [] : [o.entry ?? draft];
    else if (sql.includes("FROM coaching_submissions"))
      rows = o.snapshot === null ? [] : [{ snapshot: o.snapshot ?? snapshot }];
    else if (sql.includes("FROM simple_invoices"))
      rows = sql.includes("coaching_month")
        ? o.activeInvoice
          ? [{ id }]
          : []
        : o.invoice === null
          ? []
          : [
              o.invoice ?? {
                voidReason: "Correction",
                paidCents: 0,
                delivery: "not_sent",
              },
            ];
    if (sql.startsWith("INSERT INTO coaching_months"))
      return { rows, rowCount: o.raced ? 0 : 1 };
    return { rows, rowCount: rows.length };
  });
  vi.mocked(practiceTransaction).mockImplementation(async (_pool, use) =>
    use({ query, observe: async () => {} } as unknown as PracticeTransaction),
  );
  return {
    service: simpleInvoiceStore(
      {} as Pool,
      o.settings ?? {
        sample: true,
        issuer: "Invented",
        instructions: "Sample only",
      },
    ),
    query,
  };
}
beforeEach(() => vi.clearAllMocks());
it("HOUR02 overview shows inherited current rates and saved state privately, with no guessed missing rate", async () => {
  for (const [selected, owner] of [
    [undefined, undefined],
    [month, undefined],
    [month, id],
  ] as const)
    expect(
      (
        await fixture({ admin: !!owner }).service.coachingOverview(
          token,
          selected,
          owner,
        )
      ).kind,
    ).toBe("ready");
  const old = { ...rate, effectiveMonth: "2026-01", version: 2 },
    future = { ...rate, effectiveMonth: "2027-01", version: 3 };
  const f = fixture({ rates: [future, old, rate], entry: submitted });
  const result = await f.service.coachingOverview(token);
  expect(result.kind).toBe("ready");
  if (result.kind === "ready") expect(result.value.rate).toEqual(rate);
  const none = await fixture({
    rates: [],
    entry: null,
  }).service.coachingOverview(token);
  if (none.kind === "ready") {
    expect(none.value.rate).toBeNull();
    expect(none.value.rateVersion).toBe(0);
  }
  expect(
    (
      await fixture({
        rates: [{ ...rate, version: 2 }, rate],
      }).service.coachingOverview(token)
    ).kind,
  ).toBe("ready");
  expect(
    (
      await fixture({
        entry: submitted,
        snapshot: null,
      }).service.coachingOverview(token)
    ).kind,
  ).toBe("ready");
  for (const [selected, owner] of [
    ["bad", undefined],
    [month, "bad"],
    ["2999-01", undefined],
  ])
    expect(
      (
        await fixture({ entry: null }).service.coachingOverview(
          token,
          selected,
          owner,
        )
      ).kind,
    ).toBe("invalid");
});
it("HOUR02/06 rate changes are positive, version-bound and original-operation recoverable", async () => {
  expect(
    (await fixture({ admin: true }).service.setCoachingRate(token, rateInput))
      .kind,
  ).toBe("ready");
  expect(
    (
      await fixture({ admin: true, rates: [] }).service.setCoachingRate(token, {
        ...rateInput,
        expectedVersion: 0,
      })
    ).kind,
  ).toBe("ready");
  expect(
    (
      await fixture({ admin: true }).service.setCoachingRate(token, {
        ...rateInput,
        expectedVersion: 0,
      })
    ).kind,
  ).toBe("conflict");
  const receipt = {
    digest: invoiceDigest({ action: "coaching-rate", input: rateInput }),
    result: { rateId: id, version: 2 },
  };
  expect(
    await fixture({ admin: true, receipt }).service.setCoachingRate(
      token,
      rateInput,
    ),
  ).toEqual({ kind: "ready", value: receipt.result });
  for (const change of [
    null,
    { ownerId: "bad" },
    { operationId: "bad" },
    { effectiveMonth: "bad" },
    { cents: -1 },
    { cents: 0 },
    { expectedVersion: -1 },
  ])
    expect(
      (
        await fixture().service.setCoachingRate(
          token,
          change === null ? (null as never) : { ...rateInput, ...change },
        )
      ).kind,
    ).toBe("invalid");
});
it("HOUR03/05 draft saving preserves exact duration/recipient, rejects closed or stale records and future months", async () => {
  expect((await fixture().service.saveCoaching(token, save)).kind).toBe(
    "ready",
  );
  expect(
    (
      await fixture({ entry: null }).service.saveCoaching(token, {
        ...save,
        expectedRevision: 0,
      })
    ).kind,
  ).toBe("ready");
  for (const entry of [submitted, { ...draft, revision: 3 }])
    expect(
      (await fixture({ entry }).service.saveCoaching(token, save)).kind,
    ).toBe("conflict");
  expect(
    (
      await fixture({ entry: null }).service.saveCoaching(token, {
        ...save,
        expectedRevision: 0,
        month: "2999-01",
      })
    ).kind,
  ).toBe("invalid");
  const receipt = {
    digest: invoiceDigest({ action: "coaching-save", input: save }),
    result: { month, revision: 2 },
  };
  expect(await fixture({ receipt }).service.saveCoaching(token, save)).toEqual({
    kind: "ready",
    value: receipt.result,
  });
  for (const change of [
    null,
    { operationId: "bad" },
    { minutes: -1 },
    { expectedRevision: -1 },
    { name: "" },
    { email: 3 },
    { email: "bad" },
  ])
    expect(
      (
        await fixture().service.saveCoaching(
          token,
          change === null ? (null as never) : ({ ...save, ...change } as never),
        )
      ).kind,
    ).toBe("invalid");
});
it("HOUR03/05/09 submission freezes accepted values and mode, rejecting stale rate/revision, missing rate and overflow", async () => {
  const f = fixture();
  expect((await f.service.submitCoaching(token, submit)).kind).toBe("ready");
  const inserted = f.query.mock.calls.find(([sql]) =>
    sql.startsWith("INSERT INTO coaching_submissions"),
  );
  expect(inserted).toBeDefined();
  expect(
    (await fixture({ entry: null }).service.submitCoaching(token, submit)).kind,
  ).toBe("not-found");
  expect(
    (await fixture({ rates: [] }).service.submitCoaching(token, submit)).kind,
  ).toBe("unavailable");
  for (const o of [
    { entry: submitted },
    { entry: { ...draft, revision: 2 } },
    { rates: [{ ...rate, id: key }] },
    { settings: { sample: false, issuer: "Issuer", instructions: "Offline" } },
  ])
    expect((await fixture(o).service.submitCoaching(token, submit)).kind).toBe(
      "conflict",
    );
  expect(
    (
      await fixture({
        entry: { ...draft, minutes: 44640 },
        rates: [{ ...rate, cents: 1000000000 }],
      }).service.submitCoaching(token, submit)
    ).kind,
  ).toBe("invalid");
  // A month that has not started has no saved hours to submit.
  expect(
    (
      await fixture({ entry: null }).service.submitCoaching(token, {
        ...submit,
        month: "2999-01",
      })
    ).kind,
  ).toBe("not-found");
  const receipt = {
    digest: invoiceDigest({ action: "coaching-submit", input: submit }),
    result: { month, revision: 2 },
  };
  expect(
    await fixture({ receipt }).service.submitCoaching(token, submit),
  ).toEqual({ kind: "ready", value: receipt.result });
  for (const change of [
    null,
    { month: "bad" },
    { rateId: "bad" },
    { sample: "true" },
    { expectedRevision: -1 },
    { operationId: "bad" },
  ])
    expect(
      (
        await fixture().service.submitCoaching(
          token,
          change === null
            ? (null as never)
            : ({ ...submit, ...change } as never),
        )
      ).kind,
    ).toBe("invalid");
});
it("HOUR08 return permits only current unissued or safely voided unpaid snapshots", async () => {
  for (const entry of [
    submitted,
    { ...submitted, state: "invoiced" as const, invoiceId: id },
  ])
    expect(
      (
        await fixture({ admin: true, entry }).service.returnCoaching(
          token,
          action,
        )
      ).kind,
    ).toBe("ready");
  expect(
    (
      await fixture({ admin: true, entry: null }).service.returnCoaching(
        token,
        action,
      )
    ).kind,
  ).toBe("not-found");
  for (const entry of [draft, { ...submitted, revision: 3 }])
    expect(
      (
        await fixture({ admin: true, entry }).service.returnCoaching(
          token,
          action,
        )
      ).kind,
    ).toBe("conflict");
  for (const invoice of [
    null,
    { voidReason: null, paidCents: 0, delivery: "not_sent" },
    { voidReason: "Void", paidCents: 1, delivery: "not_sent" },
    // #858: a send still in progress holds the month.
    { voidReason: "Void", paidCents: 0, delivery: "sending" },
  ])
    expect(
      (
        await fixture({
          admin: true,
          entry: { ...submitted, state: "invoiced", invoiceId: id },
          invoice,
        }).service.returnCoaching(token, action)
      ).kind,
    ).toBe("conflict");
  // #858 RESEND-04: a voided Unconfirmed invoice's month can be returned.
  expect(
    (
      await fixture({
        admin: true,
        entry: { ...submitted, state: "invoiced", invoiceId: id },
        invoice: { voidReason: "Void", paidCents: 0, delivery: "unconfirmed" },
      }).service.returnCoaching(token, action)
    ).kind,
  ).toBe("ready");
  const receipt = {
    digest: invoiceDigest({ action: "coaching-return", input: action }),
    result: { month, revision: 3 },
  };
  expect(
    await fixture({ admin: true, receipt }).service.returnCoaching(
      token,
      action,
    ),
  ).toEqual({ kind: "ready", value: receipt.result });
  for (const change of [
    null,
    { ownerId: "bad" },
    { month: "bad" },
    { expectedRevision: -1 },
    { operationId: "bad" },
    { reason: "" },
  ])
    expect(
      (
        await fixture().service.returnCoaching(
          token,
          change === null ? (null as never) : { ...action, ...change },
        )
      ).kind,
    ).toBe("invalid");
});
it("HOUR04/06/09 exact issuance requires positive subtotal, explicit bounded tax, issuer and matching accepted mode", async () => {
  expect(
    (
      await fixture({ admin: true, entry: submitted }).service.issueCoaching(
        token,
        action,
      )
    ).kind,
  ).toBe("ready");
  expect(
    (
      await fixture({ admin: true, entry: null }).service.issueCoaching(
        token,
        action,
      )
    ).kind,
  ).toBe("not-found");
  for (const o of [
    { entry: draft },
    { entry: { ...submitted, revision: 3 } },
    { entry: submitted, snapshot: null },
    { entry: submitted, snapshot: { ...snapshot, sample: false } },
    { entry: submitted, activeInvoice: true },
  ])
    expect(
      (
        await fixture({ admin: true, ...o }).service.issueCoaching(
          token,
          action,
        )
      ).kind,
    ).toBe("conflict");
  for (const o of [
    { snapshot: { ...snapshot, subtotalCents: 0 } },
    { snapshot: { ...snapshot, subtotalCents: 1000000000 } },
    { settings: { sample: true, issuer: "", instructions: "Okay" } },
    { settings: { sample: true, issuer: "Okay", instructions: "" } },
  ])
    expect(
      (
        await fixture({
          admin: true,
          entry: submitted,
          ...o,
        }).service.issueCoaching(token, { ...action, taxCents: 1 })
      ).kind,
    ).toBe("invalid");
  const receipt = {
    digest: invoiceDigest({ action: "coaching-issue", input: action }),
    result: { invoiceId: id },
  };
  expect(
    await fixture({ admin: true, receipt }).service.issueCoaching(
      token,
      action,
    ),
  ).toEqual({ kind: "ready", value: receipt.result });
  for (const change of [
    null,
    { ownerId: "bad" },
    { month: "bad" },
    { expectedRevision: -1 },
    { taxCents: -1 },
    { operationId: "bad" },
  ])
    expect(
      (
        await fixture().service.issueCoaching(
          token,
          change === null ? (null as never) : { ...action, ...change },
        )
      ).kind,
    ).toBe("invalid");
});

it("DASH-01/02 maps one month's records to manager figures and contractor statuses", async () => {
  const row = (over: Record<string, unknown>) => ({
    id,
    displayName: "Invented",
    rateCents: 9500,
    minutes: 60,
    previousMinutes: null,
    yearMinutes: 60,
    state: null,
    returned: false,
    invoiceId: null,
    delivery: null,
    balanceCents: null,
    ...over,
  });
  const f = fixture({
    admin: true,
    dashboard: {
      summary: {
        submittedMinutes: 285,
        contractorsSubmitted: 3,
        invoicedCents: "16000",
        invoicesNotSent: 1,
        outstandingCents: "11000",
        awaitingReview: 2,
        oldestWaitingDays: null,
      },
      rows: [
        row({}),
        row({ state: "draft", periodKey: "2026-09-07" }),
        row({ state: "draft", returned: true, periodKey: "2026-09" }),
        row({ state: null }),
        row({ state: "submitted" }),
        row({ state: "invoiced", invoiceId: id }),
        row({
          state: "invoiced",
          invoiceId: id,
          delivery: "sent",
          balanceCents: "0",
          notSent: 0,
        }),
        row({
          state: "invoiced",
          invoiceId: id,
          delivery: "not_sent",
          balanceCents: "11000",
          notSent: 1,
        }),
      ],
    },
  });
  const result = await f.service.coachingDashboard(token, "2026-09");
  expect(result.kind).toBe("ready");
  if (result.kind !== "ready") return;
  expect(result.value.month).toBe("2026-09");
  expect(result.value.summary).toEqual({
    submittedMinutes: 285,
    contractorsSubmitted: 3,
    invoicedCents: 16000,
    invoicesNotSent: 1,
    outstandingCents: 11000,
    awaitingReview: 2,
    oldestWaitingDays: null,
  });
  expect(
    result.value.contractors.map((c) => [c.status, c.sent, c.balanceCents]),
  ).toEqual([
    ["not_started", null, null],
    ["draft", null, null],
    ["returned", null, null],
    ["not_started", null, null],
    ["submitted", null, null],
    ["voided", null, null],
    ["invoiced", true, 0],
    ["invoiced", false, 11000],
  ]);
  // PERIOD832-08: a name opens the period shown, else (#902: every student
  // has periods) their current period.
  expect(result.value.contractors.slice(0, 4).map((c) => c.periodKey)).toEqual([
    null,
    "2026-09-07",
    "2026-09",
    null,
  ]);
  // The previous, current and year-start months reach the contractor query.
  expect(
    f.query.mock.calls.find(([sql]) => sql.includes('AS "yearMinutes"'))?.[1],
  ).toEqual(["2026-09", "2026-08", "2026-01"]);
  // No month means the previous calendar month; January wraps the year.
  const defaulted = await f.service.coachingDashboard(token);
  if (defaulted.kind === "ready")
    expect(defaulted.value.month).toBe(shiftMonth(month, -1));
  expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  expect((await f.service.coachingDashboard(token, "2999-01")).kind).toBe(
    "invalid",
  );
  f.query.mockClear();
  expect((await f.service.coachingDashboard(token, "2026-13")).kind).toBe(
    "invalid",
  );
  expect(f.query).not.toHaveBeenCalled();
  expect(
    (await fixture().service.coachingDashboard(token, "2026-09")).kind,
  ).toBe("denied");
});

it("ISSUER-03 computes HST on a configured coaching invoice and refuses a typed tax", async () => {
  const settings = {
      sample: false,
      issuer: "Deep Native Inc. · Ontario, Canada",
      instructions: "Invented offline instructions",
      tax: {
        label: "HST" as const,
        registration: "713254472RT0001",
        rateBasisPoints: 1300,
      },
    },
    real = { ...snapshot, sample: false },
    entry = { ...submitted, snapshot: real },
    computed = { ...action, taxCents: undefined };
  expect(
    (
      await fixture({
        admin: true,
        entry,
        snapshot: real,
        settings,
      }).service.issueCoaching(token, action)
    ).kind,
  ).toBe("invalid");
  const f = fixture({ admin: true, entry, snapshot: real, settings });
  expect((await f.service.issueCoaching(token, computed)).kind).toBe("ready");
  const write = f.query.mock.calls.find(([sql]) =>
    sql.startsWith("INSERT INTO simple_invoices"),
  )!;
  // 13% of CAD 180.00.
  expect(JSON.parse(write[1]![2] as string)).toMatchObject({
    taxCents: 2340,
    tax: settings.tax,
  });
  expect(write[1]![4]).toBe(18000 + 2340);
});

it("RECIPIENT-03/05 a saved draft keeps an optional company, updates the reusable recipient and carries the company to the invoice", async () => {
  const sql = (f: ReturnType<typeof fixture>, start: string) =>
    f.query.mock.calls.find(([text]) => text.startsWith(start));
  const f = fixture({ entry: null });
  expect(
    (
      await f.service.saveCoaching(token, {
        ...save,
        expectedRevision: 0,
        company: "  Invented Co  ",
      })
    ).kind,
  ).toBe("ready");
  expect(sql(f, "INSERT INTO coaching_months")?.[1]).toEqual([
    id,
    month,
    90,
    snapshot.name,
    snapshot.email,
    1,
    "Invented Co",
    "2026-10-01",
    "2026-10-31",
  ]);
  // The reusable recipient follows the saved draft; the sign-in email is untouched.
  expect(sql(f, "INSERT INTO billing_profiles")?.[1]).toEqual([
    id,
    snapshot.name,
    snapshot.email,
    "Invented Co",
  ]);
  expect(
    f.query.mock.calls.some(([text]) =>
      /member_email|principals SET/.test(text),
    ),
  ).toBe(false);
  for (const company of [undefined, " "]) {
    const g = fixture({ entry: null });
    await g.service.saveCoaching(token, {
      ...save,
      expectedRevision: 0,
      company,
    });
    expect(sql(g, "INSERT INTO billing_profiles")?.[1]).toEqual([
      id,
      snapshot.name,
      snapshot.email,
      null,
    ]);
  }
  for (const company of ["a".repeat(201), "Bad\u0000Co", 3])
    expect(
      (
        await fixture().service.saveCoaching(token, {
          ...save,
          company,
        } as never)
      ).kind,
    ).toBe("invalid");
  const s = fixture({ entry: { ...draft, company: "Invented Co" } });
  expect((await s.service.submitCoaching(token, submit)).kind).toBe("ready");
  expect(
    JSON.parse(sql(s, "INSERT INTO coaching_submissions")![1]![3] as string),
  ).toMatchObject({ company: "Invented Co" });
  // #903 REQBILL-03: without a company or an invoice email nothing is requested.
  for (const missing of [
    { company: undefined },
    { company: "" },
    { email: "" },
  ]) {
    const plain = fixture({ entry: { ...draft, ...missing } });
    expect((await plain.service.submitCoaching(token, submit)).kind).toBe(
      "invalid",
    );
    expect(sql(plain, "INSERT INTO coaching_submissions")).toBeUndefined();
  }
  const i = fixture({
    admin: true,
    entry: submitted,
    snapshot: { ...snapshot, company: "Invented Co" },
  });
  expect((await i.service.issueCoaching(token, action)).kind).toBe("ready");
  expect(
    JSON.parse(sql(i, "INSERT INTO simple_invoices")![1]![2] as string),
  ).toMatchObject({ billedTo: snapshot.name, billedToCompany: "Invented Co" });
  const j = fixture({ admin: true, entry: submitted });
  await j.service.issueCoaching(token, action);
  expect(
    JSON.parse(sql(j, "INSERT INTO simple_invoices")![1]![2] as string),
  ).not.toHaveProperty("billedToCompany");
});

it("WALK44-01 an administrator's overview of a student reference no account has is not-found, before any coaching read", async () => {
  const f = fixture({ admin: true, studentGone: true });
  expect(await f.service.coachingOverview(token, month, id)).toEqual({
    kind: "not-found",
  });
  const statements = f.query.mock.calls.map(([sql]) => sql);
  expect(statements.some((sql) => sql.includes("AS student_present"))).toBe(
    true,
  );
  expect(statements.some((sql) => sql.includes("coaching_"))).toBe(false);
  // A member's own overview never asks.
  const own = fixture();
  expect((await own.service.coachingOverview(token)).kind).toBe("ready");
  expect(
    own.query.mock.calls.some(([sql]) => sql.includes("AS student_present")),
  ).toBe(false);
});
it("DRAFTEMAIL-01/02 saves hours without an invoice email, keeping the reusable recipient; #903 a request needs one", async () => {
  const f = fixture();
  expect(
    (await f.service.saveCoaching(token, { ...save, email: "  " })).kind,
  ).toBe("ready");
  const month = f.query.mock.calls.find(([sql]) =>
    sql.startsWith("INSERT INTO coaching_months"),
  );
  expect(month?.[1]?.[4]).toBe("");
  // No email yet: the reusable billing recipient is left as it was.
  expect(
    f.query.mock.calls.some(([sql]) =>
      sql.startsWith("INSERT INTO billing_profiles"),
    ),
  ).toBe(false);
  // #903 REQBILL-03 supersedes #842 NOEMAIL-02: the draft saves, but a
  // request needs an invoice email.
  const g = fixture({ entry: { ...draft, email: "" } });
  expect((await g.service.submitCoaching(token, submit)).kind).toBe("invalid");
});

const override = {
  ownerId: id,
  month,
  minutes: 60,
  reason: "Two sessions were cancelled",
  expectedRevision: 1,
  operationId: key,
};
it("OVR832-02/04/05/06 an administrator changes only saved, uninvoiced hours at the current revision, with a reason and a different figure", async () => {
  const f = fixture({ admin: true });
  expect(await f.service.overrideCoachingHours(token, override)).toEqual({
    kind: "ready",
    value: { month, revision: 2 },
  });
  const sql = f.query.mock.calls.map(([text]) => text);
  // A draft has no submitted snapshot to replace, and no period is created.
  expect(sql.some((q) => q.includes("INSERT INTO coaching_submissions"))).toBe(
    false,
  );
  expect(sql.some((q) => q.includes("INSERT INTO coaching_months"))).toBe(
    false,
  );
  expect(
    f.query.mock.calls.find(([q]) =>
      q.startsWith("UPDATE coaching_months"),
    )![1],
  ).toEqual([id, month, 60, 2]);
  expect(
    f.query.mock.calls
      .find(([q]) => q.includes("INSERT INTO coaching_hours_overrides"))![1]!
      .slice(1),
  ).toEqual([id, month, 90, 60, override.reason, "draft", 2, id]);
  expect(
    f.query.mock.calls.find(([q]) =>
      q.includes("INSERT INTO billing_change_events"),
    )![1],
  ).toEqual([
    id,
    "hours_overridden",
    id,
    month,
    null,
    null,
    "Two sessions were cancelled",
  ]);
  for (const entry of [
    { ...draft, revision: 2 },
    { ...submitted, state: "invoiced" as const, revision: 1, invoiceId: id },
  ])
    expect(
      (
        await fixture({ admin: true, entry }).service.overrideCoachingHours(
          token,
          override,
        )
      ).kind,
    ).toBe("conflict");
  // The same figure is not a change.
  expect(
    (
      await fixture({ admin: true }).service.overrideCoachingHours(token, {
        ...override,
        minutes: 90,
      })
    ).kind,
  ).toBe("invalid");
  for (const change of [
    null,
    { ownerId: "bad" },
    { month: "bad" },
    { minutes: -1 },
    { minutes: 31 * 24 * 60 + 1 },
    { expectedRevision: -1 },
    { operationId: "bad" },
    { reason: " " },
    { reason: "x".repeat(501) },
  ])
    expect(
      (
        await fixture({ admin: true }).service.overrideCoachingHours(
          token,
          change === null ? (null as never) : { ...override, ...change },
        )
      ).kind,
    ).toBe("invalid");
  // A student token is not an administrator.
  expect(
    (await fixture().service.overrideCoachingHours(token, override)).kind,
  ).toBe("denied");
  const receipt = {
    digest: invoiceDigest({ action: "coaching-override", input: override }),
    result: { month, revision: 2 },
  };
  expect(
    await fixture({ admin: true, receipt }).service.overrideCoachingHours(
      token,
      override,
    ),
  ).toEqual({ kind: "ready", value: receipt.result });
});
it("NOHOURS-01 an administrator enters hours for a period the student left empty: it is submitted at the period's rate, to the saved recipient", async () => {
  const input = { ...override, minutes: 450, expectedRevision: 0 };
  const f = fixture({
    admin: true,
    entry: null,
    recipient: {
      name: "Invented Billing",
      email: "billing@example.invalid",
      company: "Invented Co",
    },
  });
  expect(await f.service.overrideCoachingHours(token, input)).toEqual({
    kind: "ready",
    value: { month, revision: 1 },
  });
  const call = (text: string) =>
    f.query.mock.calls.find(([q]) => q.includes(text))![1]!;
  expect(call("INSERT INTO coaching_months")).toEqual([
    id,
    month,
    450,
    "Invented Billing",
    "billing@example.invalid",
    "Invented Co",
    "2026-10-01",
    "2026-10-31",
  ]);
  const appended = call("INSERT INTO coaching_submissions");
  expect(appended.slice(0, 3)).toEqual([id, month, 1]);
  expect(JSON.parse(appended[3] as string)).toEqual({
    month,
    minutes: 450,
    rate,
    subtotalCents: 90000,
    name: "Invented Billing",
    email: "billing@example.invalid",
    company: "Invented Co",
    sample: true,
  });
  expect(call("INSERT INTO coaching_hours_overrides").slice(1)).toEqual([
    id,
    month,
    0,
    450,
    override.reason,
    "new",
    1,
    id,
  ]);
  // #873 HISTORY-03: the entry carries the reason.
  expect(call("INSERT INTO billing_change_events")).toEqual([
    id,
    "hours_entered",
    id,
    month,
    null,
    null,
    "Two sessions were cancelled",
  ]);
  // A defined period keeps its dates; with no saved recipient the invoice
  // goes to the student's name with no email, as for their own request.
  const schedules = [
      {
        version: 1,
        unit: "days",
        days: 14,
        startsOn: "2026-10-05",
        setOn: "2026-10-01",
      },
    ],
    defined = fixture({
      admin: true,
      entry: null,
      schedules,
      date: "2026-10-20",
      displayName: "Invented Student",
    });
  expect(
    await defined.service.overrideCoachingHours(token, {
      ...input,
      month: "2026-10-05",
    }),
  ).toEqual({ kind: "ready", value: { month: "2026-10-05", revision: 1 } });
  const snap = JSON.parse(
    defined.query.mock.calls.find(([q]) =>
      q.includes("INSERT INTO coaching_submissions"),
    )![1]![3] as string,
  );
  expect(snap).toMatchObject({
    month: "2026-10-05",
    periodStart: "2026-10-05",
    periodEnd: "2026-10-18",
    name: "Invented Student",
    email: "",
  });
  expect(snap).not.toHaveProperty("company");
  const nameless = fixture({ admin: true, entry: null, displayName: null });
  await nameless.service.overrideCoachingHours(token, input);
  expect(
    nameless.query.mock.calls.find(([q]) =>
      q.includes("INSERT INTO coaching_months"),
    )![1]![3],
  ).toBe("Student");
});
it("NOHOURS-04 when the student and an administrator write an empty period at once, the later one is refused as out of date", async () => {
  // The administrator's entry finds the student's save already there.
  const entered = fixture({ admin: true, entry: null, raced: true });
  expect(
    (
      await entered.service.overrideCoachingHours(token, {
        ...override,
        minutes: 450,
        expectedRevision: 0,
      })
    ).kind,
  ).toBe("conflict");
  expect(
    entered.query.mock.calls.some(([q]) =>
      /INSERT INTO coaching_(submissions|hours_overrides)/.test(q),
    ),
  ).toBe(false);
  // The student's save does not overwrite hours that are no longer their
  // draft at the revision they read.
  const saved = fixture({ entry: null, raced: true });
  expect(
    (await saved.service.saveCoaching(token, { ...save, expectedRevision: 0 }))
      .kind,
  ).toBe("conflict");
  const upsert = saved.query.mock.calls.find(([q]) =>
    q.startsWith("INSERT INTO coaching_months"),
  )![0];
  expect(upsert).toContain(
    "WHERE coaching_months.state='draft' AND coaching_months.revision=EXCLUDED.revision-1",
  );
  expect(
    saved.query.mock.calls.some(([q]) => q.includes("billing_profiles AS b")),
  ).toBe(false);
});
it("NOHOURS-04 entering hours for an empty period is refused without a rate, a started period, hours or a current form", async () => {
  const input = { ...override, minutes: 450, expectedRevision: 0 };
  const kind = async (
    o: Parameters<typeof fixture>[0],
    change: Partial<typeof input> = {},
  ) =>
    (
      await fixture({
        admin: true,
        entry: null,
        ...o,
      }).service.overrideCoachingHours(token, { ...input, ...change })
    ).kind;
  // No hours, or more than the month holds.
  expect(await kind({}, { minutes: 0 })).toBe("invalid");
  expect(await kind({}, { minutes: 31 * 1440 + 1 })).toBe("invalid");
  // A month that has not started, or a calendar month inside defined periods.
  expect(await kind({}, { month: "2026-11" })).toBe("invalid");
  expect(
    await kind({
      schedules: [
        {
          version: 1,
          unit: "days",
          days: 14,
          startsOn: "2026-09-01",
          setOn: "2026-09-01",
        },
      ],
    }),
  ).toBe("invalid");
  // No hourly rate in effect for the period.
  expect(await kind({ rates: [] })).toBe("invalid");
  // Out of date: the student saved hours after the form was opened.
  expect(await kind({}, { expectedRevision: 1 })).toBe("conflict");
  // An amount beyond the invoice limit.
  expect(
    await kind({ rates: [{ ...rate, cents: 1000000000 }] }, { minutes: 600 }),
  ).toBe("invalid");
  // Nothing is written by a refusal.
  const f = fixture({ admin: true, entry: null, rates: [] });
  await f.service.overrideCoachingHours(token, input);
  expect(
    f.query.mock.calls.some(([q]) => q.startsWith("INSERT INTO coaching")),
  ).toBe(false);
});
it("OVR832-01 changing submitted hours appends a snapshot at the rate the student confirmed and keeps the month awaiting review", async () => {
  const input = { ...override, expectedRevision: 2 };
  const f = fixture({ admin: true, entry: submitted });
  expect(await f.service.overrideCoachingHours(token, input)).toEqual({
    kind: "ready",
    value: { month, revision: 3 },
  });
  const appended = f.query.mock.calls.find(([q]) =>
    q.includes("INSERT INTO coaching_submissions"),
  )![1]!;
  expect(appended.slice(0, 3)).toEqual([id, month, 3]);
  expect(JSON.parse(appended[3] as string)).toEqual({
    ...snapshot,
    minutes: 60,
    subtotalCents: 12000,
  });
  expect(
    f.query.mock.calls.find(([q]) =>
      q.startsWith("UPDATE coaching_months"),
    )![0],
  ).toContain("submitted_revision=CASE WHEN state='submitted' THEN $4");
  expect(
    f.query.mock.calls
      .find(([q]) => q.includes("INSERT INTO coaching_hours_overrides"))![1]!
      .slice(3, 8),
  ).toEqual([90, 60, override.reason, "submitted", 3]);
  // A submitted month with no retained snapshot, or an amount beyond the
  // invoice limit, is refused.
  expect(
    (
      await fixture({
        admin: true,
        entry: submitted,
        snapshot: null,
      }).service.overrideCoachingHours(token, input)
    ).kind,
  ).toBe("conflict");
  expect(
    (
      await fixture({
        admin: true,
        entry: submitted,
        snapshot: { ...snapshot, rate: { ...rate, cents: 1000000000 } },
      }).service.overrideCoachingHours(token, { ...input, minutes: 600 })
    ).kind,
  ).toBe("invalid");
});
it("OVR832-07 the overview lists each change for the month, naming the administrator only to administrators", async () => {
  const row = {
    previousMinutes: 90,
    minutes: 60,
    reason: override.reason,
    state: "draft",
    changedAt: new Date("2026-11-12T12:00:00Z"),
    actorName: null,
  };
  for (const admin of [false, true]) {
    const f = fixture({ admin, overrides: [row] });
    const r = await f.service.coachingOverview(
      token,
      month,
      admin ? id : undefined,
    );
    if (r.kind !== "ready") throw Error("Expected overview");
    expect(r.value.overrides).toEqual([row]);
    expect(
      f.query.mock.calls.find(([q]) => q.includes("o.reason,o.state"))![1],
    ).toEqual([id, month, admin]);
  }
});

// #832 slice B: administrator-defined billing periods. Two weeks from
// Monday 5 October 2026; "today" is 20 October unless a case says otherwise.
const twoWeeks = {
    version: 1,
    unit: "days",
    days: 14,
    startsOn: "2026-10-05",
    setOn: "2026-10-01",
  },
  today = "2026-10-20",
  setting = {
    ownerId: id,
    unit: "days" as const,
    days: 14,
    startsOn: "2026-11-02",
    expectedVersion: 0,
    operationId: key,
  },
  periodDraft: CoachingMonth = {
    ...draft,
    month: "2026-10-19",
    periodStart: "2026-10-19",
    periodEnd: "2026-11-01",
  };
it("PERIOD832-01 the first billing period needs a start date after everything the student saved, within a year", async () => {
  const f = fixture({ admin: true, date: today, lastSaved: "2026-10-31" });
  expect(await f.service.setBillingSchedule(token, setting)).toEqual({
    kind: "ready",
    value: { version: 1, startsOn: "2026-11-02" },
  });
  expect(
    f.query.mock.calls
      .find(([q]) => q.includes("INSERT INTO coaching_billing_schedules"))![1]!
      .slice(1),
  ).toEqual([id, 1, "days", 14, "2026-11-02", id]);
  expect(
    f.query.mock.calls.find(([q]) =>
      q.includes("INSERT INTO billing_change_events"),
    )![1],
  ).toEqual([id, "billing_period_set", id, "2026-11-02", null, null, null]);
  const month = fixture({ admin: true, date: today });
  expect(
    (
      await month.service.setBillingSchedule(token, {
        ownerId: id,
        unit: "month",
        startsOn: "2026-10-15",
        expectedVersion: 0,
        operationId: key,
      })
    ).kind,
  ).toBe("ready");
  expect(
    month.query.mock.calls
      .find(([q]) => q.includes("INSERT INTO coaching_billing_schedules"))![1]!
      .slice(3, 6),
  ).toEqual(["month", null, "2026-10-15"]);
  for (const startsOn of [
    undefined,
    "2026-10-31",
    "2026-10-01",
    "2025-10-18",
    "2027-10-22",
  ])
    expect(
      (
        await fixture({
          admin: true,
          date: today,
          lastSaved: "2026-10-31",
        }).service.setBillingSchedule(token, { ...setting, startsOn })
      ).kind,
    ).toBe("invalid");
  for (const change of [
    null,
    { ownerId: "bad" },
    { operationId: "bad" },
    { expectedVersion: -1 },
    { days: 0 },
    { days: 32 },
    { days: 1.5 },
    { days: undefined },
    { unit: "week" },
    { unit: "month" },
    { startsOn: "2026-02-30" },
    { startsOn: "2026-11" },
  ])
    expect(
      (
        await fixture({ admin: true, date: today }).service.setBillingSchedule(
          token,
          change === null
            ? (null as never)
            : ({ ...setting, ...change } as never),
        )
      ).kind,
    ).toBe("invalid");
  expect(
    (
      await fixture({
        admin: true,
        date: today,
        schedules: [twoWeeks],
      }).service.setBillingSchedule(token, setting)
    ).kind,
  ).toBe("conflict");
  expect(
    (await fixture().service.setBillingSchedule(token, setting)).kind,
  ).toBe("denied");
  const receipt = {
    digest: invoiceDigest({ action: "coaching-period", input: setting }),
    result: { version: 1, startsOn: "2026-11-02" },
  };
  expect(
    await fixture({ admin: true, receipt }).service.setBillingSchedule(
      token,
      setting,
    ),
  ).toEqual({ kind: "ready", value: receipt.result });
});
it("PERIOD832-04 once periods have started only the length changes, from the day after the current period", async () => {
  const started = () =>
    fixture({ admin: true, date: today, schedules: [twoWeeks] });
  const weekly = {
    ownerId: id,
    unit: "days" as const,
    days: 7,
    expectedVersion: 1,
    operationId: key,
  };
  // 20 October is in the period 19 October to 1 November.
  const f = started();
  expect(await f.service.setBillingSchedule(token, weekly)).toEqual({
    kind: "ready",
    value: { version: 2, startsOn: "2026-11-02" },
  });
  // No saved period is read or rewritten for a change of length.
  expect(
    f.query.mock.calls.some(
      ([q]) =>
        q.includes("max(period_end)") || q.includes("UPDATE coaching_months"),
    ),
  ).toBe(false);
  expect(
    (
      await started().service.setBillingSchedule(token, {
        ...weekly,
        startsOn: "2026-10-26",
      })
    ).kind,
  ).toBe("invalid");
  // The same length again is not a change.
  expect(
    (await started().service.setBillingSchedule(token, { ...weekly, days: 14 }))
      .kind,
  ).toBe("invalid");
  // A pending change is replaced by a newer one from the same day.
  const pending = [
    twoWeeks,
    {
      ...twoWeeks,
      version: 2,
      days: 7,
      startsOn: "2026-11-02",
      setOn: "2026-10-19",
    },
  ];
  expect(
    await fixture({
      admin: true,
      date: today,
      schedules: pending,
    }).service.setBillingSchedule(token, {
      ownerId: id,
      unit: "month",
      expectedVersion: 2,
      operationId: key,
    }),
  ).toEqual({ kind: "ready", value: { version: 3, startsOn: "2026-11-02" } });
  // Before a first period starts, the start date can still be moved, but
  // the same setting again is refused.
  const unstarted = [{ ...twoWeeks, startsOn: "2026-11-02" }];
  const again = { ...setting, expectedVersion: 1 };
  expect(
    (
      await fixture({
        admin: true,
        date: today,
        schedules: unstarted,
      }).service.setBillingSchedule(token, again)
    ).kind,
  ).toBe("invalid");
  expect(
    await fixture({
      admin: true,
      date: today,
      schedules: unstarted,
    }).service.setBillingSchedule(token, { ...again, startsOn: "2026-11-09" }),
  ).toEqual({ kind: "ready", value: { version: 2, startsOn: "2026-11-09" } });
});
it("PERIOD832-02/05 the overview opens the current period, lists started periods and refuses keys that are not the student's periods", async () => {
  const open = (selected?: string, schedules: unknown[] = [twoWeeks]) =>
    fixture({ entry: null, date: today, schedules }).service.coachingOverview(
      token,
      selected,
    );
  const current = await open();
  if (current.kind !== "ready") throw Error("Expected overview");
  expect(current.value).toMatchObject({
    month: "2026-10-19",
    date: today,
    period: {
      key: "2026-10-19",
      start: "2026-10-19",
      end: "2026-11-01",
      days: 14,
    },
    billing: { version: 1, nextStart: "2026-11-02", schedules: [twoWeeks] },
  });
  expect(current.value.periods.map((p) => p.key)).toEqual([
    "2026-10-19",
    "2026-10-05",
  ]);
  expect((await open("2026-10-05")).kind).toBe("ready");
  // Not a period start, not started yet, and a month the periods reach into.
  for (const selected of ["2026-10-12", "2026-11-02", "2026-10", "2026-11"])
    expect((await open(selected)).kind).toBe("invalid");
  // A calendar month wholly before the first period is still reportable.
  const earlier = await open("2026-09");
  expect(earlier.kind === "ready" && earlier.value.period).toEqual({
    key: "2026-09",
    start: "2026-09-01",
    end: "2026-09-30",
    days: 30,
  });
  // Saved hours keep their own dates whatever the setting says now.
  const saved = await fixture({
    entry: periodDraft,
    date: today,
    schedules: [],
  }).service.coachingOverview(token, "2026-10-19");
  expect(saved.kind === "ready" && saved.value.period).toEqual({
    key: "2026-10-19",
    start: "2026-10-19",
    end: "2026-11-01",
    days: 14,
  });
  // Before a first period starts mid-month, the opening view has no period.
  const waiting = await open(undefined, [
    { ...twoWeeks, startsOn: "2026-10-26" },
  ]);
  expect(waiting.kind === "ready" && waiting.value).toMatchObject({
    month: "2026-10",
    period: null,
    periods: [],
    billing: { nextStart: null },
  });
  // #902 (replaces the calendar month with no setting): before the default
  // periods start on 1 November 2026, the calendar month.
  const legacy = await open(undefined, []);
  expect(legacy.kind === "ready" && legacy.value).toMatchObject({
    month: "2026-10",
    period: { key: "2026-10", days: 31 },
    periods: [],
    years: [],
    billing: {
      version: 0,
      defaulted: true,
      nextStart: null,
      schedules: [defaultSchedule()],
    },
  });
});
it("PERIOD832-02/06 hours are saved for a started period within its length, and submitted at the rate for its first day", async () => {
  const input = {
    ...save,
    month: "2026-10-19",
    minutes: 14 * 1440,
    expectedRevision: 0,
  };
  const f = fixture({ entry: null, date: today, schedules: [twoWeeks] });
  expect((await f.service.saveCoaching(token, input)).kind).toBe("ready");
  expect(
    f.query.mock.calls
      .find(([q]) => q.includes("INSERT INTO coaching_months"))![1]!
      .slice(-2),
  ).toEqual(["2026-10-19", "2026-11-01"]);
  for (const change of [
    { minutes: 14 * 1440 + 1 },
    { month: "2026-10-20" },
    { month: "2026-11-02" },
    { month: "2026-10" },
    { minutes: 1.5 },
  ])
    expect(
      (
        await fixture({
          entry: null,
          date: today,
          schedules: [twoWeeks],
        }).service.saveCoaching(token, { ...input, ...change })
      ).kind,
    ).toBe("invalid");
  // A saved one-day period keeps its own length.
  expect(
    (
      await fixture({
        entry: { ...periodDraft, periodEnd: "2026-10-19" },
        date: today,
      }).service.saveCoaching(token, {
        ...input,
        minutes: 1441,
        expectedRevision: 1,
      })
    ).kind,
  ).toBe("invalid");
  const s = fixture({ entry: periodDraft, date: today });
  expect(
    (await s.service.submitCoaching(token, { ...submit, month: "2026-10-19" }))
      .kind,
  ).toBe("ready");
  expect(
    s.query.mock.calls.find(
      ([q]) =>
        q.includes("FROM coaching_rates") && q.includes("effective_month<=$2"),
    )![1],
  ).toEqual([id, "2026-10"]);
  expect(
    JSON.parse(
      s.query.mock.calls.find(([q]) =>
        q.includes("INSERT INTO coaching_submissions"),
      )![1]![3] as string,
    ),
  ).toMatchObject({
    month: "2026-10-19",
    periodStart: "2026-10-19",
    periodEnd: "2026-11-01",
  });
  // An administrator's change must fit the period too.
  expect(
    (
      await fixture({
        admin: true,
        entry: { ...periodDraft, periodEnd: "2026-10-19" },
      }).service.overrideCoachingHours(token, {
        ...override,
        month: "2026-10-19",
        minutes: 1441,
      })
    ).kind,
  ).toBe("invalid");
});
it("PERIOD832-03 a defined period is invoiced only after its last day, and the invoice names its dates", async () => {
  const entry = {
    ...submitted,
    month: "2026-10-19",
    periodStart: "2026-10-19",
    periodEnd: "2026-11-01",
  };
  const input = { ...action, month: "2026-10-19" };
  const issue = input;
  // #871 INVDATE-01: decided by the Toronto date, as issuing from a draft is.
  for (const today of ["2026-10-20", "2026-11-01"])
    expect(
      (
        await fixture({ admin: true, entry, today }).service.issueCoaching(
          token,
          issue,
        )
      ).kind,
    ).toBe("invalid");
  const f = fixture({ admin: true, entry, today: "2026-11-02" });
  expect((await f.service.issueCoaching(token, issue)).kind).toBe("ready");
  const inserted = f.query.mock.calls.find(([q]) =>
    q.includes("INSERT INTO simple_invoices"),
  )![1]!;
  expect(inserted.at(-1)).toBe("2026-10-19");
  expect(JSON.parse(inserted[2] as string)).toMatchObject({
    // #904 ITEM-01: the default item, the dates and the hours.
    lines: [
      { description: "Coaching services · Invented · 19 Oct – 1 Nov 2026" },
    ],
    coaching: {
      month: snapshot.month,
      periodStart: "2026-10-19",
      periodEnd: "2026-11-01",
    },
  });
  // A calendar month is unchanged: invoiced during the month, named by month.
  const legacy = fixture({ admin: true, entry: submitted, date: today });
  const monthly = action;
  expect((await legacy.service.issueCoaching(token, monthly)).kind).toBe(
    "ready",
  );
  const document = JSON.parse(
    legacy.query.mock.calls.find(([q]) =>
      q.includes("INSERT INTO simple_invoices"),
    )![1]![2] as string,
  );
  expect(document.lines[0].description).toBe(
    "Coaching services · Invented · October 2026",
  );
  expect(document.coaching).not.toHaveProperty("periodStart");
  // Returning a period for correction takes its key like any other.
  expect(
    (await fixture({ admin: true, entry }).service.returnCoaching(token, input))
      .kind,
  ).toBe("ready");
});
it("TERMS856-01/03/04 a coaching invoice takes a short number, Toronto date and chosen terms; unknown terms are invalid", async () => {
  const issued = async (terms?: unknown) => {
    const f = fixture({ admin: true, entry: submitted });
    const r = await f.service.issueCoaching(token, {
      ...action,
      ...(terms === undefined ? {} : { terms: terms as never }),
    });
    const insert = f.query.mock.calls.find(([sql]) =>
      sql.startsWith("INSERT INTO simple_invoices("),
    );
    return {
      r,
      document: insert ? JSON.parse(String(insert[1]![2])) : null,
      f,
    };
  };
  const plain = await issued();
  expect(plain.r.kind).toBe("ready");
  expect(plain.document).toMatchObject({
    number: "SAMPLE-0007",
    issuedOn: "2026-10-31",
    terms: "net_15",
    dueOn: "2026-11-15",
  });
  expect(
    plain.f.query.mock.calls.some(([sql]) => sql.includes("toronto_today()")),
  ).toBe(true);
  expect((await issued("due_on_receipt")).document).toMatchObject({
    terms: "due_on_receipt",
    dueOn: "2026-10-31",
  });
  expect((await issued("net_30")).document.dueOn).toBe("2026-11-30");
  for (const terms of ["net_60", "", 15, null, "toString"]) {
    const refused = await issued(terms);
    expect(refused.r.kind).toBe("invalid");
    expect(refused.f.query).not.toHaveBeenCalled();
  }
  const configured = fixture({
    admin: true,
    entry: { ...submitted, snapshot: { ...snapshot, sample: false } },
    snapshot: { ...snapshot, sample: false },
    settings: { sample: false, issuer: "Okay", instructions: "Okay" },
  });
  await configured.service.issueCoaching(token, action);
  // #906 INVNUM-01: a real invoice takes DN-YYYY-NNNN from its year's row.
  expect(
    configured.query.mock.calls.some(([sql]) =>
      sql.includes("allocate_invoice_number"),
    ),
  ).toBe(true);
  expect(
    JSON.parse(
      configured.query.mock.calls.find(([sql]) =>
        sql.includes("INSERT INTO simple_invoices"),
      )![1]![2] as string,
    ).number,
  ).toBe("DN-2026-0007");
});

const fromDraft = {
  ownerId: id,
  month,
  expectedRevision: 1,
  taxCents: 0,
  reason: "  Invented: travelling  ",
  operationId: key,
};
it("TERMS856-40..44 issuing from a draft checks the draft, then writes the submission, the reason and the invoice", async () => {
  const f = fixture({ admin: true, today: "2026-11-01" });
  const r = await f.service.issueCoachingFromDraft(token, {
    ...fromDraft,
    terms: "net_30",
  });
  expect(r).toEqual({
    kind: "ready",
    value: { invoiceId: expect.any(String) },
  });
  const calls = f.query.mock.calls.map(([sql, args]) => [sql, args] as const);
  const at = (start: string) =>
    calls.findIndex(([sql]) => sql.startsWith(start));
  // Everything is checked before the first write.
  expect(at("SELECT id FROM simple_invoices WHERE owner_id")).toBeLessThan(
    at("INSERT INTO coaching_submissions"),
  );
  const snap = JSON.parse(
    String(calls[at("INSERT INTO coaching_submissions")]![1]![3]),
  );
  expect(snap).toEqual({
    month,
    minutes: 90,
    rate,
    subtotalCents: 18000,
    name: draft.name,
    email: draft.email,
    company: "Invented Co",
    sample: true,
  });
  expect(calls[at("UPDATE coaching_months SET state='submitted'")]![1]).toEqual(
    [id, month, 2],
  );
  expect(calls[at("INSERT INTO coaching_admin_issues")]![1]).toEqual([
    id,
    month,
    2,
    "Invented: travelling",
    id,
  ]);
  expect(
    calls
      .filter(([sql]) => sql.startsWith("INSERT INTO billing_change_events"))
      .map(([, args]) => args![1]),
    // #873: logged once the invoice exists, so the entry can name it.
  ).toEqual(["coaching_invoice_issued", "issued_from_draft"]);
  const document = JSON.parse(
    String(calls[at("INSERT INTO simple_invoices(")]![1]![2]),
  );
  expect(document).toMatchObject({
    terms: "net_30",
    coaching: { submissionRevision: 2, issuedFromDraft: true },
  });
  // A defined period and a company carry to the snapshot.
  const period = fixture({
    admin: true,
    today: "2026-11-02",
    entry: {
      ...draft,
      month: "2026-10-19",
      periodStart: "2026-10-19",
      periodEnd: "2026-11-01",
      company: "Invented Studio",
    },
  });
  expect(
    (
      await period.service.issueCoachingFromDraft(token, {
        ...fromDraft,
        month: "2026-10-19",
      })
    ).kind,
  ).toBe("ready");
  expect(
    JSON.parse(
      String(
        period.query.mock.calls.find(([sql]) =>
          sql.startsWith("INSERT INTO coaching_submissions"),
        )![1]![3],
      ),
    ),
  ).toMatchObject({
    periodStart: "2026-10-19",
    periodEnd: "2026-11-01",
    company: "Invented Studio",
  });
});
it("TERMS856-41..44 refusals from a draft write nothing", async () => {
  const writes = (f: ReturnType<typeof fixture>) =>
    f.query.mock.calls.filter(([sql]) => /^(INSERT|UPDATE)/.test(sql));
  const refused = async (
    o: Parameters<typeof fixture>[0],
    change: Record<string, unknown> = {},
  ) => {
    const f = fixture({ admin: true, today: "2026-11-01", ...o });
    const r = await f.service.issueCoachingFromDraft(token, {
      ...fromDraft,
      ...change,
    } as never);
    expect(writes(f)).toEqual([]);
    return r.kind;
  };
  for (const change of [
    { ownerId: "bad" },
    { month: "bad" },
    { expectedRevision: -1 },
    { taxCents: undefined },
    { terms: "net_60" },
    { reason: "" },
    { reason: "x".repeat(501) },
    { operationId: "bad" },
  ])
    expect(await refused({}, change)).toBe("invalid");
  expect(
    await fixture({ admin: true }).service.issueCoachingFromDraft(
      token,
      null as never,
    ),
  ).toEqual({ kind: "invalid" });
  // Configured HST: a typed tax is refused.
  expect(
    await refused({
      settings: {
        sample: false,
        issuer: "Okay",
        instructions: "Okay",
        tax: { label: "HST", registration: "1", rateBasisPoints: 1300 },
      },
    }),
  ).toBe("invalid");
  expect(await refused({ entry: null })).toBe("not-found");
  for (const o of [
    { entry: submitted },
    { entry: { ...draft, revision: 4 } },
    // TERMS856-41: the period ends today or later in Toronto.
    { today: "2026-10-31" },
    { rates: [] },
    { activeInvoice: true },
  ])
    expect(await refused(o)).toBe("conflict");
  for (const o of [
    { entry: { ...draft, minutes: 0 } },
    { rates: [{ ...rate, cents: 1000000000 }] },
    { settings: { sample: true, issuer: "", instructions: "Okay" } },
  ])
    expect(await refused(o)).toBe("invalid");
  // A retried submit returns its first result.
  const receipt = {
    digest: invoiceDigest({ action: "coaching-issue-draft", input: fromDraft }),
    result: { invoiceId: id },
  };
  expect(await refused({ receipt })).toBe("ready");
});
it("TERMS856-45 the overview carries the draft-issue reason of the current submission and Toronto today", async () => {
  const adminIssue = { reason: "Invented: travelling", on: "2026-11-16" };
  const r = await fixture({
    today: "2026-11-16",
    adminIssue,
  }).service.coachingOverview(token);
  expect(r).toMatchObject({
    kind: "ready",
    value: { adminIssue, toronto: "2026-11-16" },
  });
  const f = fixture();
  expect(await f.service.coachingOverview(token)).toMatchObject({
    value: { adminIssue: null },
  });
  expect(
    f.query.mock.calls.find(([sql]) => sql.includes("SELECT a.reason"))![0],
  ).toContain("m.submitted_revision=a.revision");
});

it("ARCH881-02 nothing new is written for an archived student: hours, rates, billing periods, submissions or invoices", async () => {
  const calls: [
    boolean,
    (s: ReturnType<typeof fixture>["service"]) => Promise<{ kind: string }>,
  ][] = [
    [true, (s) => s.setCoachingRate(token, rateInput)],
    [false, (s) => s.saveCoaching(token, save)],
    [false, (s) => s.submitCoaching(token, submit)],
    [true, (s) => s.overrideCoachingHours(token, override)],
    [
      true,
      (s) =>
        s.issueCoachingTerms(token, {
          ownerId: id,
          version: 1,
          taxCents: 0,
          operationId: key,
        }),
    ],
    [true, (s) => s.issueCoaching(token, { ...action, expectedRevision: 2 })],
    [
      true,
      (s) =>
        s.issueCoachingFromDraft(token, { ...action, expectedRevision: 1 }),
    ],
    [
      true,
      (s) =>
        s.setBillingSchedule(token, {
          ownerId: id,
          unit: "days",
          days: 14,
          startsOn: "2026-10-05",
          expectedVersion: 0,
          operationId: key,
        }),
    ],
  ];
  for (const [admin, call] of calls) {
    const f = fixture({ admin, archived: true });
    expect((await call(f.service)).kind).toBe("conflict");
    expect(
      f.query.mock.calls.some(([q]) =>
        /^(INSERT|UPDATE) (INTO )?(coaching|simple_invoice|billing_change)/.test(
          q,
        ),
      ),
    ).toBe(false);
  }
  // The overview says so, for both pages.
  const r = await fixture({ archived: true }).service.coachingOverview(token);
  expect(r.kind === "ready" && r.value.archived).toBe(true);
});

it("#865 STUNOTE-04 the student recalls only a current request awaiting review", async () => {
  const recall = { month, expectedRevision: 2, operationId: key };
  const f = fixture({ entry: submitted });
  expect(await f.service.recallCoaching(token, recall)).toEqual({
    kind: "ready",
    value: { month, revision: 3 },
  });
  const update = f.query.mock.calls.find(([sql]) =>
    sql.startsWith("UPDATE coaching_months"),
  )!;
  expect(update[0]).toBe(
    "UPDATE coaching_months SET state='draft',revision=$3 WHERE owner_id=$1 AND month=$2",
  );
  expect(update[1]).toEqual([id, month, 3]);
  // Reviewed (invoiced), still a draft or out of date: nothing changes.
  for (const entry of [
    draft,
    { ...submitted, revision: 3 },
    { ...submitted, state: "invoiced" as const, invoiceId: id },
  ])
    expect(
      (await fixture({ entry }).service.recallCoaching(token, recall)).kind,
    ).toBe("conflict");
  expect(
    (await fixture({ entry: null }).service.recallCoaching(token, recall)).kind,
  ).toBe("not-found");
  const receipt = {
    digest: invoiceDigest({ action: "coaching-recall", input: recall }),
    result: { month, revision: 3 },
  };
  expect(
    await fixture({ receipt }).service.recallCoaching(token, recall),
  ).toEqual({ kind: "ready", value: receipt.result });
  for (const change of [
    null,
    { month: "bad" },
    { expectedRevision: -1 },
    { operationId: "bad" },
  ])
    expect(
      (
        await fixture().service.recallCoaching(
          token,
          change === null ? (null as never) : { ...recall, ...change },
        )
      ).kind,
    ).toBe("invalid");
  // An administrator is not the student.
  expect(
    (
      await fixture({ admin: true, entry: submitted }).service.recallCoaching(
        token,
        recall,
      )
    ).kind,
  ).toBe("denied");
});

it("#865 STUNOTE-01 the header count reads the student's own periods and fails quiet", async () => {
  const query = vi.fn().mockResolvedValueOnce({ rows: [{ count: 2 }] });
  const service = simpleInvoiceStore({ query } as unknown as Pool, {
    sample: true,
    issuer: "Invented",
    instructions: "Sample only",
  });
  expect(await service.coachingAttention(token)).toBe(2);
  const [sql, args] = query.mock.calls[0]!;
  expect(sql).toContain("p.token_hash=$1 AND p.kind='member'");
  expect(sql).toContain("m.state='draft' AND m.return_reason IS NOT NULL");
  expect(sql).toContain(
    "i.voided_at IS NOT NULL OR i.paid_cents<i.total_cents",
  );
  expect(sql).toContain("FROM coaching_hours_overrides o");
  expect(args).toEqual([hash(token)]);
  query.mockResolvedValueOnce({ rows: [] });
  expect(await service.coachingAttention(token)).toBe(0);
  query.mockRejectedValueOnce(new Error("invented outage"));
  expect(await service.coachingAttention(token)).toBe(0);
  expect(await service.coachingAttention("not-a-token")).toBe(0);
  expect(query).toHaveBeenCalledTimes(3);
});

it("#865 STUNOTE-01 a period needs attention when returned, changed, void or with an amount due", () => {
  const base = { month, minutes: 60 };
  expect(needsAttention({ ...base, state: "draft", returned: true })).toBe(
    true,
  );
  expect(
    needsAttention({ ...base, state: "submitted", overridden: true }),
  ).toBe(true);
  expect(needsAttention({ ...base, state: "draft", entered: true })).toBe(true);
  const invoiced = { ...base, state: "invoiced", totalCents: "100" };
  expect(needsAttention({ ...invoiced, paidCents: "40" })).toBe(true);
  expect(needsAttention({ ...invoiced })).toBe(true);
  expect(needsAttention({ ...invoiced, paidCents: "100", voided: true })).toBe(
    true,
  );
  expect(needsAttention({ ...invoiced, paidCents: "100" })).toBe(false);
  // A changed period that was invoiced and paid needs nothing more.
  expect(
    needsAttention({ ...invoiced, paidCents: "100", overridden: true }),
  ).toBe(false);
  expect(needsAttention({ ...base, state: "invoiced", totalCents: null })).toBe(
    false,
  );
  expect(needsAttention({ ...base, state: "submitted", returned: true })).toBe(
    false,
  );
  expect(needsAttention({ ...base, state: "draft" })).toBe(false);
});

// #902 WEEK-01/02/03/05: the default two-week periods and the year choice.
const periods = { entry: null, date: "2026-12-01" };
it("WEEK-01 a student with no setting opens the current company-wide two-week period, and can report any started one", async () => {
  const r = await fixture(periods).service.coachingOverview(token);
  if (r.kind !== "ready") throw Error("Expected overview");
  expect(r.value).toMatchObject({
    month: "2026-11-29",
    period: { start: "2026-11-29", end: "2026-12-12", days: 14 },
    current: { key: "2026-11-29" },
    years: [2026],
    // #909 PICKROW-01: every started period, grouped by year.
    periodGroups: [
      {
        year: 2026,
        periods: [
          { key: "2026-11-29" },
          { key: "2026-11-15" },
          { key: "2026-11-01" },
        ],
      },
    ],
    year: 2026,
    billing: {
      defaulted: true,
      version: 0,
      nextStart: "2026-12-13",
      schedules: [defaultSchedule()],
    },
  });
  expect(r.value.periods.map((p) => p.key)).toEqual([
    "2026-11-29",
    "2026-11-15",
    "2026-11-01",
  ]);
  // Hours save for a started period, within fourteen days.
  const f = fixture(periods);
  const input = {
    ...save,
    month: "2026-11-15",
    minutes: 14 * 1440,
    expectedRevision: 0,
  };
  expect((await f.service.saveCoaching(token, input)).kind).toBe("ready");
  expect(
    f.query.mock.calls
      .find(([q]) => q.startsWith("INSERT INTO coaching_months"))![1]!
      .slice(-2),
  ).toEqual(["2026-11-15", "2026-11-28"]);
  // Not a period's first day, not started, too long, or a covered month.
  for (const change of [
    { month: "2026-11-16" },
    { month: "2026-12-13" },
    { minutes: 14 * 1440 + 1 },
    { month: "2026-11" },
  ])
    expect(
      (
        await fixture(periods).service.saveCoaching(token, {
          ...input,
          ...change,
        })
      ).kind,
    ).toBe("invalid");
  // Calendar months saved before #902 move the first default period on.
  const legacy = await fixture({
    ...periods,
    lastSaved: "2026-11-30",
  }).service.coachingOverview(token);
  expect(legacy.kind === "ready" && legacy.value.billing.schedules).toEqual([
    defaultSchedule("2026-12-13"),
  ]);
});
it("WEEK-02 a year opens its latest started period; a year with none, or with a period too, is refused", async () => {
  const f = fixture({ ...periods, date: "2027-01-13" });
  const r = await f.service.coachingOverview(token, undefined, undefined, 2026);
  if (r.kind !== "ready") throw Error("Expected overview");
  expect(r.value).toMatchObject({ month: "2026-12-27", year: 2026 });
  expect(r.value.years).toEqual([2026, 2027]);
  expect(r.value.periods.map((p) => p.key)).toEqual([
    "2026-12-27",
    "2026-12-13",
    "2026-11-29",
    "2026-11-15",
    "2026-11-01",
  ]);
  const next = await f.service.coachingOverview(
    token,
    undefined,
    undefined,
    2027,
  );
  expect(next.kind === "ready" && next.value.periods.map((p) => p.key)).toEqual(
    ["2027-01-10"],
  );
  for (const [month, year] of [
    [undefined, 2028],
    [undefined, 2025],
    ["2026-12-27", 2026],
    [undefined, 1.5],
    [undefined, 0],
    [undefined, 10000],
  ] as const)
    expect(
      (await f.service.coachingOverview(token, month, undefined, year)).kind,
    ).toBe("invalid");
});
it("WEEK-03/05 the administrator's first setting applies from its first day; default periods the student used stay theirs", async () => {
  const f = fixture({ ...periods, admin: true, schedules: [] });
  expect(
    await f.service.setBillingSchedule(token, {
      ...setting,
      days: 7,
      startsOn: "2026-12-13",
    }),
  ).toEqual({ kind: "ready", value: { version: 2, startsOn: "2026-12-13" } });
  expect(
    f.query.mock.calls
      .filter(([q]) => q.includes("INSERT INTO coaching_billing_schedules"))
      .map(([, args]) => args!.slice(2, 6)),
  ).toEqual([
    [1, "days", 14, "2026-11-29"],
    [2, "days", 7, "2026-12-13"],
  ]);
  // From the first period with saved hours, when that is earlier.
  const saved = fixture({ ...periods, admin: true });
  saved.query.mockImplementation(
    ((original) => async (sql: string, args?: unknown[]) =>
      sql.includes("min(period_start)")
        ? { rows: [{ first: "2026-11-01" }], rowCount: 1 }
        : original(sql, args))(saved.query.getMockImplementation()!),
  );
  expect(
    await saved.service.setBillingSchedule(token, {
      ...setting,
      startsOn: "2026-12-13",
    }),
  ).toEqual({ kind: "ready", value: { version: 2, startsOn: "2026-12-13" } });
  expect(
    saved.query.mock.calls
      .find(([q]) => q.includes("INSERT INTO coaching_billing_schedules"))![1]!
      .slice(2, 6),
  ).toEqual([1, "days", 14, "2026-11-01"]);
  // A first day on or before the current period replaces the default outright.
  expect(
    await fixture({ ...periods, admin: true }).service.setBillingSchedule(
      token,
      { ...setting, startsOn: "2026-11-23" },
    ),
  ).toEqual({ kind: "ready", value: { version: 1, startsOn: "2026-11-23" } });
  // Default periods not yet started (after months saved before #902) too.
  const early = fixture({ ...periods, admin: true, lastSaved: "2026-11-30" });
  expect(
    await early.service.setBillingSchedule(token, {
      ...setting,
      startsOn: "2026-12-13",
    }),
  ).toEqual({ kind: "ready", value: { version: 1, startsOn: "2026-12-13" } });
});

// #904 ITEM-01..04: the student's billing item.
const itemInput = {
  ownerId: id,
  item: "  AI engineering coaching  ",
  expectedRevision: 0,
  operationId: key,
};
it("ITEM-02/04 an administrator sets a student's billing item, logged in change history", async () => {
  const f = fixture({ admin: true });
  expect(await f.service.setBillingItem(token, itemInput)).toEqual({
    kind: "ready",
    value: { item: "AI engineering coaching", revision: 1 },
  });
  expect(
    f.query.mock.calls.find(([q]) =>
      q.startsWith("INSERT INTO coaching_billing_items"),
    )![1],
  ).toEqual([id, "AI engineering coaching", 1, id]);
  expect(
    f.query.mock.calls.find(([q]) =>
      q.includes("INSERT INTO billing_change_events"),
    )![1],
  ).toEqual([
    id,
    "billing_item_set",
    id,
    null,
    null,
    null,
    "AI engineering coaching",
  ]);
  // The same words again change nothing and log nothing.
  const same = fixture({
    admin: true,
    item: { item: "AI engineering coaching", revision: 3 },
  });
  expect(
    await same.service.setBillingItem(token, {
      ...itemInput,
      expectedRevision: 3,
    }),
  ).toEqual({
    kind: "ready",
    value: { item: "AI engineering coaching", revision: 3 },
  });
  expect(
    same.query.mock.calls.some(([q]) =>
      q.includes("INSERT INTO billing_change_events"),
    ),
  ).toBe(false);
  // A stale form, an archived student and a replay.
  expect(
    (
      await fixture({
        admin: true,
        item: { item: "Other", revision: 2 },
      }).service.setBillingItem(token, itemInput)
    ).kind,
  ).toBe("conflict");
  expect(
    (
      await fixture({ admin: true, archived: true }).service.setBillingItem(
        token,
        itemInput,
      )
    ).kind,
  ).toBe("conflict");
  const receipt = {
    digest: invoiceDigest({ action: "billing-item", input: itemInput }),
    result: { item: "AI engineering coaching", revision: 1 },
  };
  expect(
    await fixture({ admin: true, receipt }).service.setBillingItem(
      token,
      itemInput,
    ),
  ).toEqual({ kind: "ready", value: receipt.result });
  // ITEM-04: blank, too long, more than one line, or malformed input.
  for (const change of [
    null,
    { item: "" },
    { item: "   " },
    { item: "a".repeat(101) },
    { item: "Line one\nLine two" },
    { item: 7 },
    { ownerId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
  ])
    expect(
      (
        await fixture({ admin: true }).service.setBillingItem(
          token,
          change === null
            ? (null as never)
            : ({ ...itemInput, ...change } as never),
        )
      ).kind,
    ).toBe("invalid");
  expect(
    (
      await fixture({ admin: true }).service.setBillingItem(token, {
        ...itemInput,
        item: "a".repeat(100),
      })
    ).kind,
  ).toBe("ready");
});
it("ITEM-01/02 a new coaching invoice line starts with the student's item, else Coaching services, then the dates and hours", async () => {
  const line = async (o: Parameters<typeof fixture>[0]) => {
    const f = fixture({ admin: true, entry: submitted, ...o });
    expect((await f.service.issueCoaching(token, action)).kind).toBe("ready");
    return JSON.parse(
      f.query.mock.calls.find(([q]) =>
        q.includes("INSERT INTO simple_invoices"),
      )![1]![2] as string,
    ).lines[0].description;
  };
  expect(await line({})).toBe("Coaching services · Invented · October 2026");
  expect(
    await line({ item: { item: "AI engineering coaching", revision: 1 } }),
  ).toBe("AI engineering coaching · Invented · October 2026");
  // The overview carries the item for the administrator's form.
  const r = await fixture({
    admin: true,
    item: { item: "AI engineering coaching", revision: 4 },
  }).service.coachingOverview(token, month, id);
  expect(r.kind === "ready" && r.value.billingItem).toEqual({
    item: "AI engineering coaching",
    revision: 4,
  });
});
// #904 ITEM-05: the administrator edits the line of one invoice while issuing.
it("ITEM-05 an edited item and description are that invoice's line only; a malformed one issues nothing", async () => {
  const line = {
    item: " Mentoring ",
    description: " Two sessions in October ",
  };
  const f = fixture({
    admin: true,
    entry: submitted,
    item: { item: "AI engineering coaching", revision: 1 },
  });
  expect((await f.service.issueCoaching(token, { ...action, line })).kind).toBe(
    "ready",
  );
  expect(
    JSON.parse(
      f.query.mock.calls.find(([q]) =>
        q.includes("INSERT INTO simple_invoices"),
      )![1]![2] as string,
    ).lines[0].description,
  ).toBe("Mentoring · Two sessions in October");
  // The student's own item is not written.
  expect(
    f.query.mock.calls.some(([q]) =>
      q.startsWith("INSERT INTO coaching_billing_items"),
    ),
  ).toBe(false);
  for (const bad of [
    { item: "", description: "x" },
    { item: "x", description: "" },
    { item: "x", description: "a".repeat(201) },
    { item: "x", description: "Two\nlines" },
    { item: "a".repeat(101), description: "x" },
    { item: "x" },
    "Mentoring",
    null,
  ]) {
    const g = fixture({ admin: true, entry: submitted });
    expect(
      (
        await g.service.issueCoaching(token, {
          ...action,
          line: bad as never,
        })
      ).kind,
    ).toBe("invalid");
    expect(
      (
        await g.service.issueCoachingFromDraft(token, {
          ...action,
          reason: "Invented",
          line: bad as never,
        })
      ).kind,
    ).toBe("invalid");
    expect(
      g.query.mock.calls.some(([q]) =>
        q.includes("INSERT INTO simple_invoices"),
      ),
    ).toBe(false);
  }
  expect(
    (
      await fixture({ admin: true, entry: submitted }).service.issueCoaching(
        token,
        {
          ...action,
          line: { item: "a".repeat(100), description: "a".repeat(200) },
        },
      )
    ).kind,
  ).toBe("ready");
});
// #910: with no invoice email a coaching month's due date shows from issue.
it("NOEMAILUI-05/06 a coaching month's due date and overdue follow whether invoice email is set up", async () => {
  const months = (f: ReturnType<typeof fixture>) =>
    f.query.mock.calls
      .map(([text]) => String(text))
      .filter((text) => text.includes('AS "dueOn"'))
      .join("\n");
  const settings = { sample: false, issuer: "Invented", instructions: "Pay" };
  // Each fixture replaces the shared transaction mock, so one at a time.
  const run = async (f: ReturnType<typeof fixture>) => {
    expect((await f.service.coachingOverview(token)).kind).toBe("ready");
    return f;
  };
  const off = await run(fixture({ settings: { ...settings, emailOff: true } })),
    on = await run(fixture({ settings }));
  expect(months(off)).toContain(
    "CASE WHEN true THEN i.document->>'dueOn' END AS \"dueOn\"",
  );
  expect(months(off)).not.toContain("delivery='sent'");
  expect(months(on)).toContain(
    "CASE WHEN i.delivery='sent' THEN i.document->>'dueOn' END AS \"dueOn\"",
  );
});

// #923 (owner, 3 December 2026): students enter hours only in billing
// periods an administrator opened.
const companyOpen = (...starts: string[]): PeriodOpening[] =>
  starts.map((start) => ({ start, own: false, open: true }));
it("PERIODOPEN-01 a student is offered only open started periods and is refused a closed one", async () => {
  const f = fixture({ ...periods, openings: companyOpen("2026-11-01") });
  const r = await f.service.coachingOverview(token);
  if (r.kind !== "ready") throw Error("Expected overview");
  expect(r.value).toMatchObject({
    month: "2026-11-01",
    open: true,
    ownPeriods: null,
    periodGroups: [{ year: 2026, periods: [{ key: "2026-11-01" }] }],
  });
  expect(r.value.periods.map((p) => p.key)).toEqual(["2026-11-01"]);
  expect(
    f.query.mock.calls.some(([sql]) =>
      sql.includes("coaching_period_openings"),
    ),
  ).toBe(true);
  // A year opens its newest open period.
  const y = await fixture({
    ...periods,
    openings: companyOpen("2026-11-01", "2026-11-15"),
  }).service.coachingOverview(token, undefined, undefined, 2026);
  expect(y.kind === "ready" && y.value.month).toBe("2026-11-15");
  // A closed period with nothing saved is not the student's to open.
  expect(
    (
      await fixture({
        ...periods,
        openings: companyOpen("2026-11-01"),
      }).service.coachingOverview(token, "2026-11-15")
    ).kind,
  ).toBe("invalid");
  // With none open, nothing is selected and no year is offered.
  const none = await fixture({
    ...periods,
    openings: [],
  }).service.coachingOverview(token);
  if (none.kind !== "ready") throw Error("Expected overview");
  expect(none.value).toMatchObject({
    period: null,
    open: false,
    periodGroups: [],
  });
  expect(
    (
      await fixture({ ...periods, openings: [] }).service.coachingOverview(
        token,
        undefined,
        undefined,
        2026,
      )
    ).kind,
  ).toBe("invalid");
  // The administrator sees every started period, open or not.
  const admin = await fixture({
    ...periods,
    admin: true,
    openings: [],
  }).service.coachingOverview(token, undefined, id);
  if (admin.kind !== "ready") throw Error("Expected overview");
  expect(admin.value).toMatchObject({ month: "2026-11-29", open: false });
  expect(admin.value.periodGroups[0]!.periods).toHaveLength(3);
});
it("PERIODOPEN-03 a closed period's saved hours stay readable but the student can't save, request or recall them", async () => {
  const closed = await fixture({ openings: [] }).service.coachingOverview(
    token,
    month,
  );
  expect(closed).toMatchObject({
    kind: "ready",
    value: {
      month,
      open: false,
      period: { key: month },
      entry: { state: "draft" },
    },
  });
  expect(
    (await fixture({ openings: [] }).service.saveCoaching(token, save)).kind,
  ).toBe("conflict");
  expect(
    (
      await fixture({ ...periods, openings: [] }).service.saveCoaching(token, {
        ...save,
        month: "2026-11-15",
        expectedRevision: 0,
      })
    ).kind,
  ).toBe("invalid");
  expect(
    (await fixture({ openings: [] }).service.submitCoaching(token, submit))
      .kind,
  ).toBe("conflict");
  expect(
    (
      await fixture({ entry: submitted, openings: [] }).service.recallCoaching(
        token,
        { month, expectedRevision: 2, operationId: key },
      )
    ).kind,
  ).toBe("conflict");
});
it("PERIODOPEN-04 an administrator sees a student's own periods, coming and started, each open or closed for them", async () => {
  const r = await fixture({
    admin: true,
    date: today,
    schedules: [twoWeeks],
    openings: [{ start: "2026-10-19", own: true, open: true }],
  }).service.coachingOverview(token, undefined, id);
  if (r.kind !== "ready") throw Error("Expected overview");
  expect(r.value.ownPeriods).toHaveLength(8);
  expect(r.value.ownPeriods![0]).toMatchObject({
    start: "2027-01-11",
    started: false,
    open: false,
  });
  expect(r.value.ownPeriods!.slice(-2)).toEqual([
    {
      key: "2026-10-19",
      start: "2026-10-19",
      end: "2026-11-01",
      days: 14,
      started: true,
      open: true,
    },
    {
      key: "2026-10-05",
      start: "2026-10-05",
      end: "2026-10-18",
      days: 14,
      started: true,
      open: false,
    },
  ]);
});
it("PERIODOPEN-02/05 the Billing periods list shows coming and started company-wide periods, each open or closed", async () => {
  const r = await fixture({
    admin: true,
    date: "2026-12-01",
    openings: companyOpen("2026-11-01", "2026-12-13"),
  }).service.billingPeriods(token);
  if (r.kind !== "ready") throw Error("Expected periods");
  expect(r.value.current).toBe("2026-11-29");
  expect(r.value.periods.map((p) => [p.start, p.started, p.open])).toEqual([
    ["2027-02-21", false, false],
    ["2027-02-07", false, false],
    ["2027-01-24", false, false],
    ["2027-01-10", false, false],
    ["2026-12-27", false, false],
    ["2026-12-13", false, true],
    ["2026-11-29", true, false],
    ["2026-11-15", true, false],
    ["2026-11-01", true, true],
  ]);
  // Before the first period nothing has started.
  const early = await fixture({
    admin: true,
    date: "2026-10-20",
    openings: [],
  }).service.billingPeriods(token);
  expect(early.kind === "ready" && early.value.current).toBeNull();
  expect(
    early.kind === "ready" && early.value.periods.every((p) => !p.started),
  ).toBe(true);
});
it("PERIODOPEN-02..05 an administrator opens or closes a listed period once, and each change is logged", async () => {
  const open = (o: Parameters<typeof fixture>[0], input: object) => {
    const f = fixture({ admin: true, date: "2026-12-01", ...o });
    return {
      f,
      result: f.service.setPeriodOpen(token, {
        start: "2026-11-15",
        open: true,
        operationId: key,
        ...input,
      }),
    };
  };
  const writes = (f: ReturnType<typeof fixture>) =>
    f.query.mock.calls
      .filter(
        ([sql]) =>
          sql.startsWith("INSERT INTO coaching_period_openings") ||
          sql.startsWith("INSERT INTO billing_change_events"),
      )
      .map(([, args]) => args);
  // Company-wide: open, then close.
  let o = open({ openings: [] }, {});
  expect(await o.result).toEqual({
    kind: "ready",
    value: { start: "2026-11-15", open: true },
  });
  expect(writes(o.f)).toEqual([
    [null, "2026-11-15", true, id],
    [id, "period_opened", null, "2026-11-15", null, null, null],
  ]);
  o = open({ openings: companyOpen("2026-11-15") }, { open: false });
  expect((await o.result).kind).toBe("ready");
  expect(writes(o.f)[1]![1]).toBe("period_closed");
  // Opening an open period changes nothing.
  o = open({ openings: companyOpen("2026-11-15") }, {});
  expect((await o.result).kind).toBe("ready");
  expect(writes(o.f)).toEqual([]);
  // A coming period within the list; not further, not a first day, not before.
  expect(
    (await open({ openings: [] }, { start: "2026-12-13" }).result).kind,
  ).toBe("ready");
  for (const start of ["2027-08-08", "2026-11-16", "2026-10-18"])
    expect((await open({ openings: [] }, { start }).result).kind).toBe(
      "invalid",
    );
  // A student's own period.
  o = open(
    { schedules: [twoWeeks], date: today, openings: [] },
    { ownerId: id, start: "2026-10-19" },
  );
  expect((await o.result).kind).toBe("ready");
  expect(writes(o.f)).toEqual([
    [id, "2026-10-19", true, id],
    [id, "student_period_opened", id, "2026-10-19", null, null, null],
  ]);
  o = open(
    {
      schedules: [twoWeeks],
      date: today,
      openings: [{ start: "2026-10-19", own: true, open: true }],
    },
    { ownerId: id, start: "2026-10-19", open: false },
  );
  expect((await o.result).kind).toBe("ready");
  expect(writes(o.f)[1]![1]).toBe("student_period_closed");
  // A student on the default periods is opened on Billing periods.
  expect(
    (await open({ schedules: [], openings: [] }, { ownerId: id }).result).kind,
  ).toBe("invalid");
  expect(
    (
      await open(
        { schedules: [twoWeeks], archived: true },
        { ownerId: id, start: "2026-10-19" },
      ).result
    ).kind,
  ).toBe("conflict");
  // A retried form replays its first answer.
  const digest = invoiceDigest({
    action: "period-open",
    input: { start: "2026-11-15", open: true, operationId: key },
  });
  expect(
    await open(
      { receipt: { digest, result: { start: "2026-11-15", open: true } } },
      {},
    ).result,
  ).toEqual({ kind: "ready", value: { start: "2026-11-15", open: true } });
  for (const bad of [
    { ownerId: "x" },
    { start: "2026-13-01" },
    { open: "true" },
    { operationId: "x" },
  ])
    expect((await open({}, bad).result).kind).toBe("invalid");
  expect(
    (await fixture({ admin: true }).service.setPeriodOpen(token, null as never))
      .kind,
  ).toBe("invalid");
});
