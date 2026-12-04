import { beforeEach, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import {
  simpleInvoiceStore,
  type InvoicePlan,
  type InvoiceSettings,
  type StoredInvoice,
} from "../../src/simple-invoice-store.ts";
import {
  practiceTransaction,
  PracticeLifetimeFailure,
  type PracticeTransaction,
} from "../../src/practice-session-lifetime.ts";
import { invoiceDigest } from "../../src/simple-invoice-values.ts";
vi.mock("../../src/practice-session-lifetime.ts", async () => ({
  ...(await vi.importActual<
    typeof import("../../src/practice-session-lifetime.ts")
  >("../../src/practice-session-lifetime.ts")),
  practiceTransaction: vi.fn(),
}));
const ownerId = "11111111-1111-4111-8111-111111111111",
  planId = "22222222-2222-4222-8222-222222222222",
  invoiceId = "33333333-3333-4333-8333-333333333333",
  operationId = "44444444-4444-4444-8444-444444444444";
const member = "a".repeat(64),
  admin = "b".repeat(64),
  expiry = new Date("2099-01-01");
const terms = {
  courses: [
    {
      id: "FND-001",
      version: 2,
      description: "Checking claims",
      amountCents: 1000,
    },
  ],
  cadence: "monthly" as const,
  startsOn: "2026-10-31",
  taxCents: 100,
  issuer: "Invented issuer",
  instructions: "Sample only",
  sample: true,
};
const plan: InvoicePlan = {
  id: planId,
  ownerId,
  terms,
  state: "offered",
  revision: 1,
  nextCycle: 1,
};
// INVOICELIST-01: one row of the administrator's invoice list.
const listed = {
  id: invoiceId,
  revision: 1,
  delivery: "not_sent",
  number: "SAMPLE-0001",
  student: "Invented Learner",
  totalCents: "1200",
  paidCents: "0",
  refundedCents: "0",
  voided: false,
  coaching: null,
  terms: false,
  firstLine: "Claim checking",
  lineCount: 1,
  issuedOn: "2026-10-31",
  sample: true,
};
// #854: the totals the Invoices page cards and views read.
const summary = {
  outstandingCents: 1200,
  all: 1,
  unpaid: 1,
  notSent: 1,
  paid: 0,
  void: 0,
  hoursToReview: 0,
};
const invoice: StoredInvoice = {
  id: invoiceId,
  // #875: a current student's invoice; a deleted account's has none.
  ownerId,
  document: {
    number: "DN-invented",
    issuedOn: "2026-10-31",
    issuer: terms.issuer,
    billedTo: "Invented student",
    lines: [{ description: "Checking claims", amountCents: 1000 }],
    billing: { kind: "one_time" },
    currency: "CAD",
    taxCents: 100,
    paidCents: 0,
    instructions: terms.instructions,
    sample: true,
  },
  totalCents: 1100,
  paidCents: 0,
  revision: 1,
  delivery: "not_sent",
  voidReason: null,
};
const proposal = {
  ownerId,
  operationId,
  courses: [{ id: "FND-001", version: 2, amountCents: 1000 }],
  cadence: "monthly" as const,
  startsOn: "2026-10-31",
  taxCents: 100,
};
const acceptance = {
  planId,
  operationId,
  expectedRevision: 1,
  name: "Invented student",
  email: "invented@example.invalid",
};
const payment = {
  invoiceId,
  operationId,
  expectedRevision: 1,
  amountCents: 100,
  receivedOn: "2026-10-31",
  evidence: "Invented bank reference",
};
const action = { invoiceId, operationId, expectedRevision: 1 };
// Issued invoices carry the recipient's email beside the printable document.
const emailed: StoredInvoice = {
  ...invoice,
  document: {
    ...invoice.document,
    recipientEmail: "invented@example.invalid",
  } as StoredInvoice["document"],
};
const decoded = {
  ...emailed,
  refundedCents: 0,
};
function fixture(
  options: {
    actor?: boolean;
    wrongKind?: boolean;
    role?: string | null;
    owner?: boolean;
    workspace?: boolean;
    receipt?: { digest: string; result: unknown };
    plan?: InvoicePlan | null;
    invoice?: StoredInvoice | null;
    source?: boolean;
    eligible?: boolean;
    today?: string;
    fail?: boolean;
    lifetime?: boolean;
    receiptExists?: boolean;
    updated?: boolean;
    due?: boolean;
    lease?: boolean;
    activeAgreement?: boolean;
    first?: string | null;
    payments?: unknown[];
    services?: unknown[];
    settings?: InvoiceSettings;
    replaced?: string | null;
    /** #881: the student is archived. */
    archived?: boolean;
    /** #869: plans an administrator can still end. */
    openPlans?: unknown[];
    /** #858: Sending has lasted more than 10 minutes. */
    stuck?: boolean;
    /** #858: the invoice's email attempts. */
    deliveries?: unknown[];
    /** #858/#921: the student's saved billing details; null for none. */
    billing?: Record<string, unknown> | null;
    /** #883: the invoice's reminder attempts. */
    reminders?: unknown[];
    /** #883: what finishing a reminder reads back; null when none is open. */
    finished?: { sample: boolean; due: string } | null;
  } = {},
) {
  const result = (rows: unknown[], rowCount = rows.length) => ({
    rows,
    rowCount,
  });
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    if (options.fail) throw Error("Private driver detail");
    if (sql.includes("AS archived"))
      return result([{ archived: options.archived ?? false }]);
    if (sql.includes("AS stuck"))
      return result([{ stuck: options.stuck ?? false }]);
    if (sql.includes("FROM simple_invoice_deliveries"))
      return result(options.deliveries ?? []);
    if (sql.includes("FROM simple_invoice_reminders"))
      return result(options.reminders ?? []);
    if (sql.startsWith("UPDATE simple_invoice_reminders"))
      return result(
        options.finished === null
          ? []
          : [options.finished ?? { sample: false, due: "900" }],
      );
    if (sql.includes("FROM billing_profiles"))
      return result(
        options.billing === null
          ? []
          : [
              options.billing ?? {
                name: "Invented student",
                email: "current@example.invalid",
                company: "Invented Co",
                revision: 2,
              },
            ],
      );
    if (sql.includes('AS "replacesNumber"'))
      return result(
        options.replaced ? [{ replacesNumber: options.replaced }] : [],
      );
    if (sql.includes("FROM principals WHERE token_hash"))
      return result(
        options.actor === false
          ? []
          : [
              {
                id: ownerId,
                kind: options.wrongKind
                  ? "other"
                  : values?.[0] === awaitHash(admin)
                    ? "staff"
                    : "member",
                expires: expiry,
              },
            ],
      );
    if (sql.includes("FROM authorized_staff_profiles"))
      return result(
        options.role === null
          ? []
          : [{ role: options.role ?? "platform_admin" }],
      );
    if (sql.includes("FROM principals p JOIN learners"))
      return result(options.owner === false ? [] : [{ expires: expiry }]);
    if (sql.includes("FROM workspaces WHERE"))
      return result(options.workspace === false ? [] : [{ id: ownerId }]);
    if (sql.includes("FROM simple_invoice_operations")) {
      if (sql.startsWith("SELECT 1"))
        return result(options.receiptExists === false ? [] : [{}]);
      if (sql.startsWith("SELECT result"))
        return result(
          options.receipt ? [{ result: options.receipt.result }] : [],
        );
      return result(options.receipt ? [options.receipt] : []);
    }
    if (sql.includes("FROM content_versions"))
      return result(
        options.source === false ||
          (sql.includes("member_content_eligible") &&
            options.eligible === false)
          ? []
          : [{ id: "FND-001", version: 2, title: "Checking claims" }],
      );
    if (sql.includes("AS today"))
      return result([
        {
          today: options.today ?? "2026-10-31",
          first: options.first === undefined ? "2026-10-01" : options.first,
        },
      ]);
    if (sql.includes("FROM simple_invoice_payments p"))
      return result(options.payments ?? []);
    if (sql.includes("FROM sample_service_states"))
      return result(options.services ?? []);
    if (sql.includes("FROM simple_invoice_plans p JOIN learners"))
      return result(options.openPlans ?? []);
    if (sql.includes("FROM simple_invoice_plans b"))
      return result(options.due ? [{ id: planId, owner_id: ownerId }] : []);
    if (sql.startsWith("SELECT 1 FROM simple_invoice_plans"))
      return result(options.activeAgreement ? [{}] : []);
    if (sql.includes("FROM simple_invoice_plans WHERE"))
      return result(
        options.plan === null
          ? []
          : [
              {
                ...plan,
                ...options.plan,
                name: "Invented student",
                email: "invented@example.invalid",
              },
            ],
      );
    if (sql.includes("FROM simple_invoices WHERE"))
      return result(
        options.invoice === null ? [] : [options.invoice ?? invoice],
      );
    if (sql.includes("FROM learners l JOIN workspaces"))
      return result([{ id: ownerId }]);
    if (sql.includes("FROM simple_invoices i LEFT JOIN learners l"))
      return result([listed]);
    if (sql.includes("FROM simple_invoices i WHERE")) return result([summary]);
    if (
      sql.includes(
        "FROM coaching_months JOIN learners l ON l.id=owner_id WHERE state",
      )
    )
      return result([]);
    // #856: the next number in the invoice's series.
    if (sql.includes("simple_invoice_numbers")) return result([{ issued: 7 }]);
    // #906: the Toronto year's counter for real invoices.
    if (sql.includes("allocate_invoice_number"))
      return result([{ number: "DN-2026-0007" }]);
    if (sql.includes("interval '10 seconds'"))
      return result(options.lease === false ? [] : [{ expires: expiry }]);
    if (sql.startsWith("INSERT") || sql.startsWith("UPDATE"))
      return result(options.updated === false ? [] : [{ id: invoiceId }]);
    throw Error("Unexpected database interaction: " + sql);
  });
  const observe = vi.fn(async () => {
    if (options.lifetime) throw new PracticeLifetimeFailure("denied");
  });
  vi.mocked(practiceTransaction).mockImplementation(async (_pool, use) =>
    use({ query, observe } as unknown as PracticeTransaction),
  );
  return {
    service: simpleInvoiceStore(
      {} as Pool,
      options.settings ?? {
        sample: true,
        issuer: terms.issuer,
        instructions: terms.instructions,
      },
    ),
    query,
    observe,
  };
}
// Original bearer hashes, not a fixture-specific replacement identity.
import { hash as awaitHash } from "../../src/store.ts";
beforeEach(() => vi.clearAllMocks());
it("OFFPUR-05 requires the original current member or billing administrator and an available workspace", async () => {
  for (const options of [
    { actor: false },
    { wrongKind: true },
    { lifetime: true },
    { owner: false },
    { workspace: false },
  ]) {
    const f = fixture(options);
    expect((await f.service.overview(member)).kind).toBe("denied");
  }
  for (const role of ["reviewer", null])
    expect((await fixture({ role }).service.adminOverview(admin)).kind).toBe(
      "denied",
    );
  for (const token of ["", 1, null])
    expect((await fixture().service.overview(token as string)).kind).toBe(
      "denied",
    );
  expect((await fixture({ fail: true }).service.overview(member)).kind).toBe(
    "unavailable",
  );
  const f = fixture();
  expect((await f.service.overview(member)).kind).toBe("ready");
  expect(f.observe).toHaveBeenCalledWith([expiry]);
  expect((await f.service.adminOverview(admin)).kind).toBe("ready");
});
it("BUILD-09-B lists an open offer's courses that are no longer offered to the member", async () => {
  const unavailable = async (options: Parameters<typeof fixture>[0]) => {
    const r = await fixture(options).service.overview(member);
    if (r.kind !== "ready") throw Error("Expected overview");
    return r.value.unavailable;
  };
  expect(await unavailable({})).toEqual({});
  expect(await unavailable({ eligible: false })).toEqual({
    [planId]: ["FND-001"],
  });
  // A retitled course is not the course the member was offered.
  expect(
    await unavailable({
      plan: {
        ...plan,
        terms: {
          ...terms,
          courses: [
            { ...terms.courses[0]!, description: "Another title" },
            terms.courses[0]!,
          ],
        },
      },
    }),
  ).toEqual({ [planId]: ["FND-001"] });
  // Closed or settled offers are not checked: nothing there can be accepted.
  expect(await unavailable({ eligible: false, today: "2026-11-01" })).toEqual(
    {},
  );
  expect(
    await unavailable({ eligible: false, plan: { ...plan, state: "active" } }),
  ).toEqual({});
});
it("OFFPUR-01/08 prepares exact eligible course terms and rejects changed, missing or malformed proposals", async () => {
  const f = fixture();
  expect((await f.service.propose(admin, proposal)).kind).toBe("ready");
  const write = f.query.mock.calls.find(([sql]) =>
    sql.startsWith("INSERT INTO simple_invoice_plans"),
  )!;
  expect(JSON.parse(write[1]![2] as string)).toEqual(terms);
  for (const options of [
    { source: false },
    { eligible: false },
    { today: "2026-11-01" },
  ])
    expect((await fixture(options).service.propose(admin, proposal)).kind).toBe(
      options.source === false ? "invalid" : "conflict",
    );
  for (const change of [
    { courses: [] },
    { courses: [{ ...proposal.courses[0], id: "" }] },
    { courses: [{ ...proposal.courses[0], version: 0 }] },
    { courses: [{ ...proposal.courses[0], amountCents: -1 }] },
    { cadence: "weekly" },
    { taxCents: -1 },
    { ownerId: "bad" },
    { operationId: "bad" },
  ])
    expect(
      (
        await f.service.propose(admin, {
          ...proposal,
          ...change,
        } as typeof proposal)
      ).kind,
    ).toBe("invalid");
  expect(
    (await f.service.propose(admin, null as unknown as typeof proposal)).kind,
  ).toBe("invalid");
});
it("OFFPUR-03 preserves the original proposal result and refuses another intent with the same operation", async () => {
  const receipt = {
    digest: invoiceDigest({ action: "propose", input: proposal }),
    result: { planId },
  };
  expect(await fixture({ receipt }).service.propose(admin, proposal)).toEqual({
    kind: "ready",
    value: { planId },
  });
  expect(
    (
      await fixture({
        receipt: { ...receipt, digest: "different" },
      }).service.propose(admin, proposal)
    ).kind,
  ).toBe("conflict");
});
it("OFFPUR-08/09 issues one immutable accepted invoice and never accepts stale or unavailable courses", async () => {
  expect(
    (
      await fixture({ activeAgreement: true }).service.accept(
        member,
        acceptance,
      )
    ).kind,
  ).toBe("conflict");
  const f = fixture();
  expect((await f.service.accept(member, acceptance)).kind).toBe("ready");
  const write = f.query.mock.calls.find(([sql]) =>
    sql.startsWith("INSERT INTO simple_invoices"),
  )!;
  const doc = JSON.parse(write[1]![4] as string);
  expect(doc.billedTo).toBe(acceptance.name);
  expect(doc.lines).toEqual([
    { description: "Checking claims · FND-001 version 2", amountCents: 1000 },
  ]);
  expect(doc.billing).toEqual({
    kind: "recurring",
    periodStart: "2026-10-31",
    periodEnd: "2026-11-30",
  });
  expect(
    (
      await fixture({
        plan: { ...plan, terms: { ...terms, cadence: "one_time" } },
      }).service.accept(member, acceptance)
    ).kind,
  ).toBe("ready");
  for (const options of [
    { plan: null },
    { plan: { ...plan, state: "active" as const } },
    { plan: { ...plan, revision: 2 } },
    { eligible: false },
  ])
    expect(
      (await fixture(options).service.accept(member, acceptance)).kind,
    ).toBe(options.plan === null ? "not-found" : "conflict");
  const receipt = {
    digest: invoiceDigest({ action: "accept", input: acceptance }),
    result: { invoiceId },
  };
  expect(await fixture({ receipt }).service.accept(member, acceptance)).toEqual(
    { kind: "ready", value: { invoiceId } },
  );
  for (const change of [
    { planId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
    { name: "" },
    { email: "invalid" },
    { email: 2 },
  ])
    expect(
      (
        await f.service.accept(member, {
          ...acceptance,
          ...change,
        } as typeof acceptance)
      ).kind,
    ).toBe("invalid");
  expect(
    (await f.service.accept(member, null as unknown as typeof acceptance)).kind,
  ).toBe("invalid");
});
it("OFFPUR-10 cancellation is revision guarded and keeps original invoices", async () => {
  const input = { planId, operationId, expectedRevision: 1 },
    f = fixture();
  expect((await f.service.cancel(member, input)).kind).toBe("ready");
  for (const options of [
    { plan: null },
    { plan: { ...plan, state: "cancelled" as const } },
    { plan: { ...plan, revision: 2 } },
  ])
    expect((await fixture(options).service.cancel(member, input)).kind).toBe(
      options.plan === null ? "not-found" : "conflict",
    );
  expect(
    (
      await fixture({
        receipt: {
          digest: invoiceDigest({ action: "cancel", input }),
          result: { cancelled: true },
        },
      }).service.cancel(member, input)
    ).kind,
  ).toBe("ready");
  for (const change of [
    { planId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
  ])
    expect((await f.service.cancel(member, { ...input, ...change })).kind).toBe(
      "invalid",
    );
  expect(
    (await f.service.cancel(member, null as unknown as typeof input)).kind,
  ).toBe("invalid");
});
it("OFFPUR-02/05 returns only the available owned invoice and operation reference", async () => {
  const f = fixture();
  expect(await f.service.invoice(member, invoiceId)).toEqual({
    kind: "ready",
    value: {
      ...invoice,
      refundedCents: 0,
      payments: [],
    },
  });
  expect((await f.service.invoice(admin, invoiceId, true)).kind).toBe("ready");
  expect(
    (await fixture({ invoice: null }).service.invoice(member, invoiceId)).kind,
  ).toBe("not-found");
  expect((await f.service.invoice(member, "bad")).kind).toBe("invalid");
  expect((await f.service.inspect(member, operationId)).kind).toBe("not-found");
  expect((await f.service.inspect(member, "bad")).kind).toBe("invalid");
  const receipt = { digest: "unused", result: { invoiceId } };
  expect(
    await fixture({ receipt }).service.inspect(admin, operationId, true),
  ).toEqual({ kind: "ready", value: { result: { invoiceId } } });
  expect(
    (await fixture({ receipt }).service.inspect(member, operationId)).kind,
  ).toBe("ready");
});
it("OFFPUR-04 only records bounded actual received funds against the exact current outstanding invoice", async () => {
  const f = fixture();
  expect((await f.service.pay(admin, payment)).kind).toBe("ready");
  expect(
    f.query.mock.calls
      .find(([sql]) =>
        sql.startsWith("INSERT INTO simple_invoice_payments"),
      )![1]!
      .slice(1),
  ).toEqual([
    invoiceId,
    ownerId,
    100,
    "2026-10-31",
    "receipt",
    "Invented bank reference",
  ]);
  for (const options of [
    { invoice: null },
    { invoice: { ...invoice, revision: 2 } },
    { invoice: { ...invoice, paidCents: 1100 } },
    { invoice: { ...invoice, voidReason: "Wrong course" } },
    { today: "2026-10-30" },
  ])
    expect((await fixture(options).service.pay(admin, payment)).kind).toBe(
      options.invoice === null ? "not-found" : "conflict",
    );
  const receipt = {
    digest: invoiceDigest({ action: "pay", input: payment }),
    result: { invoiceId },
  };
  expect((await fixture({ receipt }).service.pay(admin, payment)).kind).toBe(
    "ready",
  );
  for (const change of [
    { invoiceId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
    { amountCents: 0 },
    { amountCents: -1 },
    { receivedOn: "2026-02-30" },
  ])
    expect((await f.service.pay(admin, { ...payment, ...change })).kind).toBe(
      "invalid",
    );
  expect(
    (await f.service.pay(admin, null as unknown as typeof payment)).kind,
  ).toBe("invalid");
});
it("OFFPUR-06 voids only an unpaid invoice and preserves receipts and a send in progress", async () => {
  const input = { ...action, reason: "Wrong course" },
    f = fixture();
  expect((await f.service.voidInvoice(admin, input)).kind).toBe("ready");
  for (const options of [
    { invoice: null },
    { invoice: { ...invoice, revision: 2 } },
    { invoice: { ...invoice, paidCents: 1 } },
    { invoice: { ...invoice, voidReason: "Already void" } },
    // #858 RESEND-03: a send still in progress holds the invoice.
    { invoice: { ...invoice, delivery: "sending" as const } },
  ])
    expect(
      (await fixture(options).service.voidInvoice(admin, input)).kind,
    ).toBe(options.invoice === null ? "not-found" : "conflict");
  // #858 RESEND-04: Unconfirmed, or Sending for over 10 minutes, can be voided.
  for (const options of [
    { invoice: { ...invoice, delivery: "unconfirmed" as const } },
    { invoice: { ...invoice, delivery: "sending" as const }, stuck: true },
  ])
    expect(
      (await fixture(options).service.voidInvoice(admin, input)).kind,
    ).toBe("ready");
  expect(
    (
      await fixture({
        receipt: {
          digest: invoiceDigest({ action: "void", input }),
          result: { invoiceId },
        },
      }).service.voidInvoice(admin, input)
    ).kind,
  ).toBe("ready");
  for (const change of [
    { invoiceId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
    { reason: "" },
  ])
    expect(
      (await f.service.voidInvoice(admin, { ...input, ...change })).kind,
    ).toBe("invalid");
  expect(
    (await f.service.voidInvoice(admin, null as unknown as typeof input)).kind,
  ).toBe("invalid");
});
it("OFFPUR-02/03 claims an email once and records confirmed versus unknown provider outcomes", async () => {
  const f = fixture({ invoice: emailed });
  expect(await f.service.claimEmail(admin, action)).toEqual({
    kind: "ready",
    value: { send: true, invoice: decoded, to: "invented@example.invalid" },
  });
  // #858: the attempt is kept with its address.
  expect(f.query).toHaveBeenCalledWith(
    "INSERT INTO simple_invoice_deliveries(invoice_id,operation_id,actor_id,email,again) VALUES($1,$2,$3,$4,$5)",
    [invoiceId, operationId, ownerId, "invented@example.invalid", false],
  );
  const receipt = {
    digest: invoiceDigest({ action: "email", input: action }),
    result: { invoiceId },
  };
  expect(
    await fixture({ receipt, invoice: emailed }).service.claimEmail(
      admin,
      action,
    ),
  ).toEqual({
    kind: "ready",
    value: { send: false, invoice: decoded, to: "invented@example.invalid" },
  });
  expect(
    (
      await fixture({
        receipt: { ...receipt, digest: "other" },
      }).service.claimEmail(admin, action)
    ).kind,
  ).toBe("conflict");
  for (const options of [
    { invoice: null },
    { invoice: { ...invoice, revision: 2 } },
    { invoice: { ...invoice, voidReason: "void" } },
    { invoice: { ...invoice, delivery: "sent" as const } },
  ])
    expect(
      (await fixture(options).service.claimEmail(admin, action)).kind,
    ).toBe(options.invoice === null ? "not-found" : "conflict");
  for (const change of [
    { invoiceId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
  ])
    expect(
      (await f.service.claimEmail(admin, { ...action, ...change })).kind,
    ).toBe("invalid");
  expect(
    (await f.service.claimEmail(admin, null as unknown as typeof action)).kind,
  ).toBe("invalid");
  // #892 LAUNCH-07: a configured (launched) site never claims a sample.
  const launched = fixture({
    invoice: emailed,
    settings: { sample: false, issuer: "Invented issuer", instructions: "x" },
  });
  expect(launched.service.sample).toBe(false);
  expect((await launched.service.claimEmail(admin, action)).kind).toBe(
    "conflict",
  );
  expect(f.service.sample).toBe(true);
  for (const sent of [true, false])
    expect(
      (await f.service.finishEmail(admin, invoiceId, operationId, sent)).kind,
    ).toBe("ready");
  expect(
    (
      await fixture({ receiptExists: false }).service.finishEmail(
        admin,
        invoiceId,
        operationId,
        true,
      )
    ).kind,
  ).toBe("denied");
  expect(
    (
      await fixture({ updated: false }).service.finishEmail(
        admin,
        invoiceId,
        operationId,
        true,
      )
    ).kind,
  ).toBe("conflict");
  expect(
    (await f.service.finishEmail(admin, "bad", operationId, true)).kind,
  ).toBe("invalid");
  expect(
    (await f.service.finishEmail(admin, invoiceId, "bad", true)).kind,
  ).toBe("invalid");
});
it("NOEMAIL-03 refuses to claim an email for an invoice with no email address, changing nothing", async () => {
  for (const document of [
    invoice.document,
    { ...invoice.document, recipientEmail: "" },
  ]) {
    const f = fixture({
      invoice: { ...invoice, document } as StoredInvoice,
    });
    expect((await f.service.claimEmail(admin, action)).kind).toBe("invalid");
    expect(
      f.query.mock.calls.some(([sql]) =>
        sql.startsWith("UPDATE simple_invoices SET delivery"),
      ),
    ).toBe(false);
  }
});
it("OFFPUR-10 processes only active due agreements with unchanged eligible source versions", async () => {
  const active = {
    ...plan,
    state: "active" as const,
    terms: { ...terms, startsOn: "2026-09-30" },
  };
  const f = fixture({ due: true, plan: active });
  expect(await f.service.generateScheduled()).toEqual({
    kind: "ready",
    value: { created: 1 },
  });
  expect(
    (await fixture({ due: true, plan: active }).service.generateDue(admin))
      .kind,
  ).toBe("ready");
  for (const change of [
    null,
    { ...active, state: "cancelled" as const },
    { ...active, nextCycle: 1201 },
    { ...active, terms: { ...terms, startsOn: "2027-01-01" } },
  ])
    expect(
      await fixture({ due: true, plan: change }).service.generateScheduled(),
    ).toEqual({ kind: "ready", value: { created: 0 } });
  expect(
    await fixture({
      due: true,
      plan: active,
      eligible: false,
    }).service.generateScheduled(),
  ).toEqual({ kind: "ready", value: { created: 0 } });
  expect(await fixture().service.generateScheduled()).toEqual({
    kind: "ready",
    value: { created: 0 },
  });
  expect((await fixture({ fail: true }).service.generateScheduled()).kind).toBe(
    "unavailable",
  );
  expect(
    (await fixture({ lease: false }).service.generateScheduled()).kind,
  ).toBe("unavailable");
});

it("INVOICELIST-01 reads each issued invoice with who it is for, its money and its states", async () => {
  const f = fixture();
  const r = await f.service.adminOverview(admin);
  if (r.kind !== "ready") throw Error("Expected overview");
  expect(r.value.invoices).toEqual([listed]);
  const [sql, values] = f.query.mock.calls.find(([text]) =>
    text.includes("FROM simple_invoices i LEFT JOIN learners l"),
  )!;
  // A read only: names come from the account, or the issued snapshot once
  // the account is gone; newest first, bounded.
  expect(sql.startsWith("SELECT i.id,i.revision,i.delivery")).toBe(true);
  expect(sql).toContain(
    "COALESCE(l.display_name,i.document->>'billedTo') AS student",
  );
  // #871 INVLIST-01: 100 a page, in a stable order.
  expect(sql).toContain(
    "ORDER BY i.created_at DESC,i.id DESC LIMIT 100 OFFSET $2",
  );
  expect(values).toEqual([null, 0]);
  await f.service.adminOverview(admin, ownerId);
  expect(
    f.query.mock.calls.some(
      ([text, v]) =>
        text.includes("($1::uuid IS NULL OR i.owner_id=$1)") &&
        v?.[0] === ownerId,
    ),
  ).toBe(true);
});
it("SUMMARY854-02 filters the list by a fixed view condition and refuses any other view", async () => {
  const f = fixture();
  const r = await f.service.adminOverview(admin);
  if (r.kind !== "ready") throw Error("Expected overview");
  expect(r.value.summary).toEqual(summary);
  const listSql = () =>
    f.query.mock.calls
      .filter(([text]) =>
        text.includes("FROM simple_invoices i LEFT JOIN learners l"),
      )
      .at(-1)![0];
  // #924 VOIDHIDE-01: All leaves voided invoices to the Void view.
  expect(listSql()).toContain("AND i.voided_at IS NULL ORDER BY");
  for (const [view, condition] of [
    ["unpaid", "i.voided_at IS NULL AND i.total_cents-i.paid_cents>0"],
    [
      "not-sent",
      "i.voided_at IS NULL AND i.delivery IN ('not_sent','sending','unconfirmed')",
    ],
    ["paid", "i.voided_at IS NULL AND i.total_cents-i.paid_cents<=0"],
    ["void", "i.voided_at IS NOT NULL"],
  ] as const) {
    expect((await f.service.adminOverview(admin, undefined, view)).kind).toBe(
      "ready",
    );
    expect(listSql()).toContain(`AND ${condition} ORDER BY`);
  }
  const calls = f.query.mock.calls.length;
  expect(
    (await f.service.adminOverview(admin, undefined, "bogus" as "all")).kind,
  ).toBe("invalid");
  expect(f.query.mock.calls.length).toBe(calls);
});
it("ADMINCON02 restricts the proposal account picker to the exact valid learner", async () => {
  const f = fixture();
  expect((await f.service.adminOverview(admin, "wrong")).kind).toBe("invalid");
  expect((await f.service.adminOverview(admin, ownerId)).kind).toBe("ready");
  expect(
    f.query.mock.calls.some(
      ([sql, values]) =>
        sql.includes("($1::uuid IS NULL OR l.id=$1)") &&
        values?.[0] === ownerId,
    ),
  ).toBe(true);
});

const refundInput = {
  invoiceId,
  operationId,
  expectedRevision: 1,
  amountCents: 100,
  refundedOn: "2026-10-31",
  evidence: "Invented refund reference",
};
const paidInvoice = { ...invoice, paidCents: 1100, refundedCents: 100 };
it("MANPAY-05 records a refund only within unrefunded funds and valid dates, once per operation", async () => {
  const f = fixture({ invoice: paidInvoice });
  expect((await f.service.refund(admin, refundInput)).kind).toBe("ready");
  expect(
    f.query.mock.calls
      .find(([sql]) =>
        sql.startsWith("INSERT INTO simple_invoice_payments"),
      )![1]!
      .slice(1),
  ).toEqual([
    invoiceId,
    ownerId,
    100,
    "2026-10-31",
    "refund",
    "Invented refund reference",
  ]);
  expect(
    f.query.mock.calls.some(([sql]) => sql.includes("refunded_cents+$2")),
  ).toBe(true);
  expect(
    f.query.mock.calls.find(([sql]) =>
      sql.startsWith("INSERT INTO billing_change_events"),
    )![1],
  ).toEqual([ownerId, "payment_refunded", 100, invoiceId, null]);
  for (const options of [
    { invoice: { ...paidInvoice, revision: 2 } },
    { invoice: { ...paidInvoice, refundedCents: 1100 } },
    { invoice },
    { invoice: paidInvoice, today: "2026-10-30" },
    { invoice: paidInvoice, first: "2026-11-01" },
  ])
    expect(
      (await fixture(options).service.refund(admin, refundInput)).kind,
    ).toBe("conflict");
  expect(
    (await fixture({ invoice: null }).service.refund(admin, refundInput)).kind,
  ).toBe("not-found");
  const receipt = {
    digest: invoiceDigest({ action: "refund", input: refundInput }),
    result: { invoiceId },
  };
  const repeated = fixture({ receipt });
  expect((await repeated.service.refund(admin, refundInput)).kind).toBe(
    "ready",
  );
  expect(
    repeated.query.mock.calls.some(([sql]) => sql.startsWith("INSERT")),
  ).toBe(false);
});
it("MANPAY-02 rejects malformed refund input before opening a transaction", async () => {
  const f = fixture();
  for (const change of [
    { invoiceId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
    { amountCents: 0 },
    { amountCents: 1.5 },
    { refundedOn: "2026-02-31" },
    { evidence: "" },
    { evidence: "4242-4242-4242-4242" },
    { evidence: "two\nlines" },
  ])
    expect(
      (await f.service.refund(admin, { ...refundInput, ...change })).kind,
    ).toBe("invalid");
  expect(
    (await f.service.refund(admin, null as unknown as typeof refundInput)).kind,
  ).toBe("invalid");
  expect(f.query).not.toHaveBeenCalled();
});
it("MANPAY-01/03 reads the record with numeric amounts and drops the actor unless staff asks", async () => {
  const f = fixture({
    payments: [
      {
        kind: "receipt",
        amountCents: "100",
        on: "2026-10-31",
        evidence: "Invented",
        verification: "manual_unverified",
        recordedBy: null,
      },
    ],
  });
  const r = await f.service.invoice(member, invoiceId);
  expect(r.kind === "ready" && r.value.payments).toEqual([
    {
      kind: "receipt",
      amountCents: 100,
      on: "2026-10-31",
      evidence: "Invented",
      verification: "manual_unverified",
    },
  ]);
  const staffRead = fixture({
    payments: [
      {
        kind: "refund",
        amountCents: "5",
        on: "2026-10-31",
        evidence: null,
        verification: "manual_unverified",
        recordedBy: "Removed staff account",
      },
    ],
  });
  const seen = await staffRead.service.invoice(admin, invoiceId, true);
  expect(seen.kind === "ready" && seen.value.payments?.[0]?.recordedBy).toBe(
    "Removed staff account",
  );
});

it("SVC-07 reads the simulated service only once a signed test event reached the invoice", async () => {
  const signed = {
    kind: "failure",
    amountCents: "100",
    on: "2026-10-31",
    evidence: "Test event evt-1",
    verification: "signed_test_event",
    recordedBy: null,
  };
  const manual = fixture({
    payments: [{ ...signed, verification: "manual_unverified" }],
    services: [{ state: "ready", since: "2026-10-31" }],
  });
  const plain = await manual.service.invoice(member, invoiceId);
  expect(plain.kind === "ready" && "service" in plain.value).toBe(false);
  expect(
    manual.query.mock.calls.some(([sql]) =>
      String(sql).includes("sample_service_states"),
    ),
  ).toBe(false);
  const waiting = await fixture({ payments: [signed] }).service.invoice(
    member,
    invoiceId,
  );
  expect(waiting.kind === "ready" && waiting.value.service).toEqual({
    state: "awaiting_payment",
  });
  const withdrawn = await fixture({
    payments: [signed],
    services: [{ state: "withdrawn", since: "2026-11-01" }],
  }).service.invoice(member, invoiceId);
  expect(withdrawn.kind === "ready" && withdrawn.value.service).toEqual({
    state: "withdrawn",
    since: "2026-11-01",
  });
});

it("ISSUER-02/04 computes configured HST at proposal and copies it into the issued invoice", async () => {
  const settings = {
    sample: false,
    issuer: "Deep Native Inc. · Ontario, Canada",
    instructions: "Invented offline instructions",
    tax: {
      label: "HST" as const,
      registration: "713254472RT0001",
      rateBasisPoints: 1300,
    },
  };
  const computed = { ...proposal, taxCents: undefined };
  expect(
    (await fixture({ settings }).service.propose(admin, proposal)).kind,
  ).toBe("invalid");
  const f = fixture({ settings });
  expect((await f.service.propose(admin, computed)).kind).toBe("ready");
  const write = f.query.mock.calls.find(([sql]) =>
    sql.startsWith("INSERT INTO simple_invoice_plans"),
  )!;
  const prepared = JSON.parse(write[1]![2] as string);
  expect(prepared).toMatchObject({ taxCents: 130, tax: settings.tax });
  const g = fixture({ plan: { ...plan, terms: prepared } });
  expect((await g.service.accept(member, acceptance)).kind).toBe("ready");
  const issued = g.query.mock.calls.find(([sql]) =>
    sql.startsWith("INSERT INTO simple_invoices"),
  )!;
  expect(JSON.parse(issued[1]![4] as string)).toMatchObject({
    taxCents: 130,
    tax: settings.tax,
    sample: false,
  });
});

it("RECIPIENT-05 an accepted course keeps an optional company on its first and later invoices", async () => {
  const document = (f: ReturnType<typeof fixture>) =>
    JSON.parse(
      f.query.mock.calls.find(([sql]) =>
        sql.startsWith("INSERT INTO simple_invoices"),
      )![1]![4] as string,
    );
  const f = fixture();
  expect(
    (
      await f.service.accept(member, {
        ...acceptance,
        company: " Invented Co ",
      })
    ).kind,
  ).toBe("ready");
  expect(
    f.query.mock.calls.find(([sql]) =>
      sql.startsWith("UPDATE simple_invoice_plans SET state='active'"),
    )![1],
  ).toEqual([planId, acceptance.name, acceptance.email, "Invented Co"]);
  expect(document(f)).toMatchObject({ billedToCompany: "Invented Co" });
  const blank = fixture();
  await blank.service.accept(member, { ...acceptance, company: "" });
  expect(document(blank)).not.toHaveProperty("billedToCompany");
  for (const company of ["a".repeat(201), "Bad\u0000Co", 4])
    expect(
      (
        await fixture().service.accept(member, {
          ...acceptance,
          company,
        } as never)
      ).kind,
    ).toBe("invalid");
  const due = fixture({
    due: true,
    plan: {
      ...plan,
      state: "active",
      terms: { ...terms, startsOn: "2026-09-30" },
      company: "Invented Co",
    } as InvoicePlan,
  });
  await due.service.generateScheduled();
  expect(document(due)).toMatchObject({ billedToCompany: "Invented Co" });
});

it("TERMS856-13 an invoice that replaces a void one reads that invoice's number for the page, for the same student only", async () => {
  const replacing: StoredInvoice = {
    ...invoice,
    ownerId,
    document: {
      ...invoice.document,
      coaching: {
        month: "2026-10",
        minutes: 60,
        rateCents: 1000,
        rateVersion: 1,
        rateId: planId,
        submissionRevision: 2,
        replacesInvoiceId: invoiceId,
      },
    },
  };
  const read = async (options: Parameters<typeof fixture>[0]) => {
    const f = fixture(options);
    const r = await f.service.invoice(admin, invoiceId, true);
    if (r.kind !== "ready") throw Error("Expected invoice");
    return { document: r.value.document, f };
  };
  const found = await read({ invoice: replacing, replaced: "INV-0042" });
  expect(found.document.replacesNumber).toBe("INV-0042");
  expect(
    found.f.query.mock.calls.find(([sql]) =>
      sql.includes('AS "replacesNumber"'),
    )![1],
  ).toEqual([invoiceId, ownerId]);
  expect(
    (await read({ invoice: replacing, replaced: null })).document,
  ).not.toHaveProperty("replacesNumber");
  // A deleted student's retained invoice, and one that replaces nothing.
  for (const options of [
    { invoice: { ...replacing, ownerId: null }, replaced: "INV-0042" },
    { replaced: "INV-0042" },
  ]) {
    const r = await read(options);
    expect(r.document).not.toHaveProperty("replacesNumber");
    expect(
      r.f.query.mock.calls.some(([sql]) => sql.includes('AS "replacesNumber"')),
    ).toBe(false);
  }
});
it("ARCH881-02 an archived student is offered no plan, accepts none, and gets no monthly invoice", async () => {
  expect(
    (await fixture({ archived: true }).service.propose(admin, proposal)).kind,
  ).toBe("conflict");
  expect(
    (await fixture({ archived: true }).service.accept(member, acceptance)).kind,
  ).toBe("conflict");
  const active = {
    ...plan,
    state: "active" as const,
    terms: { ...terms, startsOn: "2026-09-30" },
  };
  // The due query leaves archived students out; one archived meanwhile is
  // skipped after its account is locked.
  const f = fixture({ due: true, plan: active, archived: true });
  expect(await f.service.generateScheduled()).toEqual({
    kind: "ready",
    value: { created: 0 },
  });
  expect(
    f.query.mock.calls.find(([q]) =>
      q.includes("FROM simple_invoice_plans b"),
    )![0],
  ).toContain(
    "AND NOT EXISTS(SELECT 1 FROM student_archives sa WHERE sa.owner_id=b.owner_id)",
  );
});

// #869: an administrator withdraws an offer or cancels a monthly agreement.
it("PLANADMIN-01/03/05 withdraws an offer or cancels a monthly agreement once, with a logged reason", async () => {
  const input = {
    planId,
    operationId,
    expectedRevision: 1,
    reason: "  Wrong amount  ",
  };
  const ended = async (options: Parameters<typeof fixture>[0]) => {
    const f = fixture(options);
    const r = await f.service.endPlan(admin, input);
    const calls = f.query.mock.calls as [string, unknown[]][];
    return {
      r,
      update: calls.find(([sql]) =>
        sql.startsWith("UPDATE simple_invoice_plans"),
      )?.[1],
      logged: calls.find(([sql]) =>
        sql.startsWith("INSERT INTO billing_change_events"),
      )?.[1],
    };
  };
  const offer = await ended({});
  expect(offer.r).toEqual({
    kind: "ready",
    value: { ownerId, state: "withdrawn" },
  });
  expect(offer.update).toEqual([planId, "withdrawn", ownerId, "Wrong amount"]);
  expect(offer.logged).toEqual([
    ownerId,
    "plan_withdrawn",
    ownerId,
    null,
    1100,
    null,
    "Wrong amount",
  ]);
  const monthly = await ended({ plan: { ...plan, state: "active" } });
  expect(monthly.r).toEqual({
    kind: "ready",
    value: { ownerId, state: "cancelled" },
  });
  expect(monthly.logged![1]).toBe("agreement_cancelled");
  for (const options of [
    {
      plan: {
        ...plan,
        state: "active" as const,
        terms: { ...terms, cadence: "one_time" as const },
      },
    },
    { plan: { ...plan, state: "cancelled" as const } },
    { plan: { ...plan, state: "withdrawn" as const } },
    { plan: { ...plan, revision: 2 } },
  ])
    expect((await ended(options)).r.kind).toBe("conflict");
  expect((await ended({ plan: null })).r.kind).toBe("not-found");
  // A replay answers from its first result and changes nothing.
  const replayed = await ended({
    receipt: {
      digest: invoiceDigest({ action: "end-plan", input }),
      result: { ownerId, state: "withdrawn" },
    },
  });
  expect(replayed.r.kind).toBe("ready");
  expect(replayed.update).toBeUndefined();
  expect(replayed.logged).toBeUndefined();
  expect((await ended({ role: null })).r.kind).toBe("denied");
  const f = fixture();
  for (const change of [
    { planId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
    { reason: " " },
    { reason: "x".repeat(501) },
  ])
    expect((await f.service.endPlan(admin, { ...input, ...change })).kind).toBe(
      "invalid",
    );
  expect(
    (await f.service.endPlan(admin, null as unknown as typeof input)).kind,
  ).toBe("invalid");
});
it("PLANADMIN-01/03 lists the plans an administrator can still end, with their totals", async () => {
  const f = fixture({
    openPlans: [
      {
        id: planId,
        state: "offered",
        revision: 1,
        cadence: "monthly",
        startsOn: "2026-10-31",
        student: "Invented student",
        terms,
      },
    ],
  });
  const r = await f.service.adminOverview(admin);
  if (r.kind !== "ready") throw Error(r.kind);
  expect(r.value.openPlans).toEqual([
    {
      id: planId,
      state: "offered",
      revision: 1,
      cadence: "monthly",
      startsOn: "2026-10-31",
      student: "Invented student",
      totalCents: 1100,
    },
  ]);
});
it("PLANADMIN-02 a student can't cancel a proposal that was withdrawn", async () => {
  expect(
    (
      await fixture({ plan: { ...plan, state: "withdrawn" } }).service.cancel(
        member,
        { planId, operationId, expectedRevision: 1 },
      )
    ).kind,
  ).toBe("conflict");
});
// #859: an administrator reverses a staff-recorded receipt made by mistake.
it("PAYFIX-01/04 reverses a receipt once with a reason, reopening the balance and logging it", async () => {
  const paymentId = "55555555-5555-4555-8555-555555555555";
  const input = {
    invoiceId,
    paymentId,
    expectedRevision: 1,
    operationId,
    reason: "  Wrong invoice  ",
  };
  const paid = { ...invoice, paidCents: 400, refundedCents: 0 };
  const receipt = [{ amountCents: "400", reversed: false }];
  const reversed = async (options: Parameters<typeof fixture>[0]) => {
    const f = fixture(options);
    const r = await f.service.reversePayment(admin, input);
    const calls = f.query.mock.calls as [string, unknown[]][];
    const find = (start: string) =>
      calls.find(([sql]) => sql.startsWith(start))?.[1];
    return {
      r,
      inserted: find("INSERT INTO simple_invoice_payment_reversals"),
      updated: find("UPDATE simple_invoices SET paid_cents"),
      logged: find("INSERT INTO billing_change_events"),
    };
  };
  const done = await reversed({ invoice: paid, payments: receipt });
  expect(done.r).toEqual({ kind: "ready", value: { invoiceId } });
  expect(done.inserted).toEqual([
    paymentId,
    invoiceId,
    ownerId,
    "Wrong invoice",
  ]);
  expect(done.updated).toEqual([invoiceId, 400]);
  expect(done.logged).toEqual([
    ownerId,
    "payment_reversed",
    400,
    invoiceId,
    "Wrong invoice",
  ]);
  for (const options of [
    { invoice: paid, payments: [{ amountCents: "400", reversed: true }] },
    { invoice: { ...paid, revision: 2 }, payments: receipt },
    // Reversing it would leave less paid than was refunded.
    { invoice: { ...paid, refundedCents: 100 }, payments: receipt },
  ])
    expect((await reversed(options)).r.kind).toBe("conflict");
  expect((await reversed({ invoice: paid, payments: [] })).r.kind).toBe(
    "not-found",
  );
  expect((await reversed({ invoice: null })).r.kind).toBe("not-found");
  const replay = await reversed({
    invoice: paid,
    payments: receipt,
    receipt: {
      digest: invoiceDigest({ action: "reverse", input }),
      result: { invoiceId },
    },
  });
  expect(replay.r.kind).toBe("ready");
  expect(replay.inserted).toBeUndefined();
  expect((await reversed({ role: null })).r.kind).toBe("denied");
  const f = fixture();
  for (const change of [
    { invoiceId: "bad" },
    { paymentId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
    { reason: "" },
    { reason: "x".repeat(501) },
  ])
    expect(
      (await f.service.reversePayment(admin, { ...input, ...change })).kind,
    ).toBe("invalid");
  expect(
    (await f.service.reversePayment(admin, null as unknown as typeof input))
      .kind,
  ).toBe("invalid");
});
// #875 DELINV-02: a deleted student's kept invoice is never emailed.
it("DELINV-02 refuses to claim an email for an invoice whose account was deleted", async () => {
  const f = fixture({ invoice: { ...emailed, ownerId: null } });
  expect((await f.service.claimEmail(admin, action)).kind).toBe("conflict");
  expect(
    f.query.mock.calls.some(([sql]) =>
      String(sql).startsWith("UPDATE simple_invoices SET delivery"),
    ),
  ).toBe(false);
});
it("INVLIST-01 reads the chosen page of invoices and refuses an impossible page", async () => {
  const f = fixture();
  expect((await f.service.adminOverview(admin, undefined, "all", 3)).kind).toBe(
    "ready",
  );
  const [, values] = (f.query.mock.calls as [string, unknown[]][]).find(
    ([sql]) => sql.startsWith("SELECT i.id,i.revision,i.delivery"),
  )!;
  expect(values).toEqual([null, 200]);
  for (const page of [0, -1, 1.5, 100001])
    expect(
      (await f.service.adminOverview(admin, undefined, "all", page)).kind,
    ).toBe("invalid");
});
// #910 (owner, 1 December 2026): with no invoice email, overdue counts from the
// due date whatever the delivery; with a sender, #856 counts only sent ones.
it("NOEMAILUI-05/06 the overdue rule follows whether invoice email is set up", async () => {
  const sql = (f: ReturnType<typeof fixture>, from: string) =>
    f.query.mock.calls
      .filter(([text]) => text.includes(from))
      .map(([text]) => text)
      .join("\n");
  const list = "FROM simple_invoices i LEFT JOIN learners l";
  const settings = {
    sample: false,
    issuer: terms.issuer,
    instructions: terms.instructions,
  };
  // Each fixture replaces the shared transaction mock, so one at a time.
  const run = async (f: ReturnType<typeof fixture>) => {
    for (const view of ["overdue", "unpaid"] as const)
      expect((await f.service.adminOverview(admin, undefined, view)).kind).toBe(
        "ready",
      );
    expect((await f.service.overview(member)).kind).toBe("ready");
    return f;
  };
  const off = await run(fixture({ settings: { ...settings, emailOff: true } })),
    on = await run(fixture({ settings }));
  expect(sql(off, list)).toContain(
    "i.total_cents-i.paid_cents>0 AND COALESCE((i.document->>'dueOn')::date<toronto_today(),false)",
  );
  expect(sql(off, list)).not.toContain("delivery='sent'");
  expect(sql(on, list)).toContain(
    "i.total_cents-i.paid_cents>0 AND i.delivery='sent' AND COALESCE(",
  );
  // The student's own list reads the same rule.
  const mine = "FROM simple_invoices WHERE owner_id=$1";
  expect(sql(off, mine)).not.toContain("delivery='sent'");
  expect(sql(on, mine)).toContain("delivery='sent'");
});
// #858 RESEND-01/03: Send again after Unconfirmed, or Sending over 10 minutes.
it("RESEND-01/03 sends again only after an unconfirmed or stuck send, to the confirmed address", async () => {
  const again = { ...action, to: " Right@Example.Invalid " };
  for (const options of [
    { invoice: { ...emailed, delivery: "unconfirmed" as const } },
    { invoice: { ...emailed, delivery: "sending" as const }, stuck: true },
  ]) {
    const f = fixture(options);
    const r = await f.service.claimEmail(admin, again);
    expect(r.kind === "ready" && [r.value.send, r.value.to]).toEqual([
      true,
      "right@example.invalid",
    ]);
    expect(f.query).toHaveBeenCalledWith(
      "INSERT INTO simple_invoice_deliveries(invoice_id,operation_id,actor_id,email,again) VALUES($1,$2,$3,$4,$5)",
      [invoiceId, operationId, ownerId, "right@example.invalid", true],
    );
  }
  // A send in progress, a first send, a sent or void invoice: nothing changes.
  for (const options of [
    { invoice: { ...emailed, delivery: "sending" as const } },
    { invoice: { ...emailed, delivery: "not_sent" as const } },
    { invoice: { ...emailed, delivery: "sent" as const } },
    {
      invoice: {
        ...emailed,
        delivery: "unconfirmed" as const,
        voidReason: "Void",
      },
    },
  ]) {
    const f = fixture(options);
    expect((await f.service.claimEmail(admin, again)).kind).toBe("conflict");
    expect(
      f.query.mock.calls.some(([sql]) => sql.startsWith("INSERT INTO simple")),
    ).toBe(false);
  }
  // A first-send form can't claim an Unconfirmed invoice either.
  expect(
    (
      await fixture({
        invoice: { ...emailed, delivery: "unconfirmed" as const },
      }).service.claimEmail(admin, action)
    ).kind,
  ).toBe("conflict");
  // RESEND-01b: an invalid address is refused before the database.
  for (const to of ["", "not an email", "a@b@c"]) {
    const f = fixture();
    expect((await f.service.claimEmail(admin, { ...action, to })).kind).toBe(
      "invalid",
    );
    expect(f.query).not.toHaveBeenCalled();
  }
  // A retried form replays: nothing is sent twice.
  const replay = await fixture({
    invoice: { ...emailed, delivery: "sending" as const },
    receipt: {
      digest: invoiceDigest({ action: "email", input: again }),
      result: { invoiceId },
    },
  }).service.claimEmail(admin, again);
  expect(replay.kind === "ready" && replay.value.send).toBe(false);
  // The outcome is kept on the attempt.
  const f = fixture();
  await f.service.finishEmail(admin, invoiceId, operationId, false);
  expect(f.query).toHaveBeenCalledWith(
    "UPDATE simple_invoice_deliveries SET outcome=$3,finished_at=clock_timestamp() WHERE invoice_id=$1 AND operation_id=$2",
    [invoiceId, operationId, "unconfirmed"],
  );
});
it("RESEND-02/03 marks an unconfirmed or stuck invoice as sent, once, and records it", async () => {
  for (const options of [
    { invoice: { ...emailed, delivery: "unconfirmed" as const } },
    { invoice: { ...emailed, delivery: "sending" as const }, stuck: true },
  ]) {
    const f = fixture(options);
    expect(await f.service.markSent(admin, action)).toEqual({
      kind: "ready",
      value: { invoiceId },
    });
    expect(f.query).toHaveBeenCalledWith(
      "UPDATE simple_invoices SET delivery='sent',delivery_operation=$2,revision=revision+1 WHERE id=$1",
      [invoiceId, operationId],
    );
    expect(f.query).toHaveBeenCalledWith(
      "INSERT INTO simple_invoice_deliveries(invoice_id,operation_id,actor_id,outcome,finished_at) VALUES($1,$2,$3,'marked_sent',clock_timestamp())",
      [invoiceId, operationId, ownerId],
    );
    expect(
      f.query.mock.calls.some(
        ([sql, values]) =>
          sql.startsWith("INSERT INTO billing_change_events") &&
          (values as unknown[])[1] === "invoice_marked_sent",
      ),
    ).toBe(true);
  }
  for (const options of [
    { invoice: null },
    { invoice: { ...emailed, delivery: "sending" as const } },
    { invoice: { ...emailed, delivery: "not_sent" as const } },
    { invoice: { ...emailed, delivery: "sent" as const } },
    { invoice: { ...emailed, delivery: "unconfirmed" as const, revision: 2 } },
    {
      invoice: {
        ...emailed,
        delivery: "unconfirmed" as const,
        voidReason: "Void",
      },
    },
  ])
    expect((await fixture(options).service.markSent(admin, action)).kind).toBe(
      options.invoice === null ? "not-found" : "conflict",
    );
  expect(
    (
      await fixture({
        receipt: {
          digest: invoiceDigest({ action: "mark-sent", input: action }),
          result: { invoiceId },
        },
      }).service.markSent(admin, action)
    ).kind,
  ).toBe("ready");
  for (const change of [
    { invoiceId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
  ])
    expect(
      (await fixture().service.markSent(admin, { ...action, ...change })).kind,
    ).toBe("invalid");
  expect(
    (await fixture().service.markSent(admin, null as unknown as typeof action))
      .kind,
  ).toBe("invalid");
  expect((await fixture().service.markSent(member, action)).kind).toBe(
    "denied",
  );
});
it("RESEND-01 an administrator's invoice read lists attempts, a stuck send and the current invoice email", async () => {
  const deliveries = [
    {
      on: "2026-12-02",
      email: "wrong@example.invalid",
      again: false,
      outcome: "unconfirmed",
    },
  ];
  const f = fixture({
    invoice: { ...emailed, delivery: "sending" as const },
    stuck: true,
    deliveries,
  });
  const r = await f.service.invoice(admin, invoiceId, true);
  expect(
    r.kind === "ready" && [
      r.value.deliveries,
      r.value.sendingStuck,
      r.value.billingEmail,
    ],
  ).toEqual([deliveries, true, "current@example.invalid"]);
  // No saved details, a deleted student, a delivery that isn't Sending.
  const none = await fixture({ billing: null }).service.invoice(
    admin,
    invoiceId,
    true,
  );
  expect(
    none.kind === "ready" && [none.value.billingEmail, none.value.sendingStuck],
  ).toEqual([null, false]);
  const gone = await fixture({
    invoice: { ...emailed, ownerId: null },
  }).service.invoice(admin, invoiceId, true);
  expect(gone.kind === "ready" && gone.value.billingEmail).toBe(null);
  // The student's own read carries none of it.
  const own = await fixture().service.invoice(member, invoiceId);
  expect(own.kind === "ready" && "deliveries" in own.value).toBe(false);
});
// #921 ADMINBILL-01..04: an administrator corrects a student's billing details.
it("ADMINBILL-01/04 saves the student's billing details as their own save would, naming the fields changed", async () => {
  const input = {
    ownerId,
    name: "Invented student",
    email: " Right@Example.Invalid ",
    company: " Invented Co ",
    expectedRevision: 2,
    operationId,
  };
  const f = fixture();
  expect(await f.service.setStudentBilling(admin, input)).toEqual({
    kind: "ready",
    value: {
      name: "Invented student",
      email: "right@example.invalid",
      company: "Invented Co",
      revision: 3,
    },
  });
  expect(f.query).toHaveBeenCalledWith(
    "INSERT INTO billing_profiles(owner_id,name,email,company,revision) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id) DO UPDATE SET name=EXCLUDED.name,email=EXCLUDED.email,company=EXCLUDED.company,revision=EXCLUDED.revision",
    [ownerId, "Invented student", "right@example.invalid", "Invented Co", 3],
  );
  const logged = f.query.mock.calls.find(([sql]) =>
    sql.startsWith("INSERT INTO billing_change_events"),
  )![1] as unknown[];
  expect([logged[1], logged[2], logged[6]]).toEqual([
    "billing_details_set",
    ownerId,
    "invoice email",
  ]);
  // A first save, with nothing on file, names every field.
  const first = fixture({ billing: null });
  expect(
    (
      await first.service.setStudentBilling(admin, {
        ...input,
        expectedRevision: 0,
      })
    ).kind,
  ).toBe("ready");
  expect(
    (
      first.query.mock.calls.find(([sql]) =>
        sql.startsWith("INSERT INTO billing_change_events"),
      )![1] as unknown[]
    )[6],
  ).toBe("invoice recipient, company name, invoice email");
  // The same details again change nothing and add no history.
  const same = fixture();
  expect(
    await same.service.setStudentBilling(admin, {
      ...input,
      email: "current@example.invalid",
    }),
  ).toEqual({
    kind: "ready",
    value: {
      name: "Invented student",
      email: "current@example.invalid",
      company: "Invented Co",
      revision: 2,
    },
  });
  expect(
    same.query.mock.calls.some(([sql]) =>
      /^INSERT INTO (billing_profiles|billing_change_events)/.test(sql),
    ),
  ).toBe(false);
});
it("ADMINBILL-02/03 refuses blank or invalid details, a stale form, an archived student and anyone but an administrator", async () => {
  const input = {
    ownerId,
    name: "Invented student",
    email: "right@example.invalid",
    company: "Invented Co",
    expectedRevision: 2,
    operationId,
  };
  for (const change of [
    { name: " " },
    { company: "" },
    { company: " " },
    { email: "" },
    { email: "not an email" },
    { email: 1 as unknown as string },
    { ownerId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
  ])
    expect(
      (
        await fixture().service.setStudentBilling(admin, {
          ...input,
          ...change,
        })
      ).kind,
    ).toBe("invalid");
  expect(
    (
      await fixture().service.setStudentBilling(
        admin,
        null as unknown as typeof input,
      )
    ).kind,
  ).toBe("invalid");
  expect(
    (
      await fixture().service.setStudentBilling(admin, {
        ...input,
        expectedRevision: 1,
      })
    ).kind,
  ).toBe("conflict");
  expect(
    (await fixture({ archived: true }).service.setStudentBilling(admin, input))
      .kind,
  ).toBe("conflict");
  for (const options of [{ role: "reviewer" }, { owner: false }])
    expect(
      (await fixture(options).service.setStudentBilling(admin, input)).kind,
    ).toBe("denied");
  expect((await fixture().service.setStudentBilling(member, input)).kind).toBe(
    "denied",
  );
  const receipt = {
    digest: invoiceDigest({ action: "student-billing", input }),
    result: { ...input, revision: 3 },
  };
  expect(
    (await fixture({ receipt }).service.setStudentBilling(admin, input)).kind,
  ).toBe("ready");
  // The read.
  expect(await fixture().service.studentBilling(admin, ownerId)).toEqual({
    kind: "ready",
    value: {
      name: "Invented student",
      email: "current@example.invalid",
      company: "Invented Co",
      revision: 2,
    },
  });
  expect(
    await fixture({ billing: null }).service.studentBilling(admin, ownerId),
  ).toEqual({ kind: "ready", value: null });
  expect((await fixture().service.studentBilling(admin, "bad")).kind).toBe(
    "invalid",
  );
  expect((await fixture().service.studentBilling(member, ownerId)).kind).toBe(
    "denied",
  );
});
// #883 REMIND-01..08 (owner, 4 December 2026): payment reminders by hand.
const owing: StoredInvoice = {
  ...emailed,
  delivery: "sent",
  paidCents: 100,
};
const logged = (f: ReturnType<typeof fixture>) =>
  f.query.mock.calls
    .filter(([sql]) => sql.startsWith("INSERT INTO billing_change_events"))
    .map(([, values]) => values![1]);
it("REMIND-01/04 claims a reminder of a sent invoice with a balance due, to the student's current invoice email", async () => {
  const f = fixture({ invoice: owing, today: "2026-12-04" });
  const r = await f.service.claimReminder(admin, action);
  expect(
    r.kind === "ready" && [r.value.send, r.value.to, r.value.today],
  ).toEqual([true, "current@example.invalid", "2026-12-04"]);
  expect(f.query).toHaveBeenCalledWith(
    "INSERT INTO simple_invoice_reminders(invoice_id,operation_id,actor_id,email) VALUES($1,$2,$3,$4)",
    [invoiceId, operationId, ownerId, "current@example.invalid"],
  );
  // The invoice's delivery and revision are left alone.
  expect(
    f.query.mock.calls.some(([sql]) =>
      sql.startsWith("UPDATE simple_invoices"),
    ),
  ).toBe(false);
  // No billing details saved: the invoice's own address.
  const own = await fixture({
    invoice: owing,
    billing: null,
  }).service.claimReminder(admin, action);
  expect(own.kind === "ready" && own.value.to).toBe("invented@example.invalid");
  // Failed and unconfirmed reminders, or a sent one 7 days ago, don't hold it back.
  for (const reminders of [
    [{ on: "2026-12-04", email: "a@example.invalid", outcome: "failed" }],
    [{ on: "2026-12-04", email: "a@example.invalid", outcome: "unconfirmed" }],
    [{ on: "2026-11-27", email: "a@example.invalid", outcome: "sent" }],
  ])
    expect(
      (
        await fixture({
          invoice: owing,
          today: "2026-12-04",
          reminders,
        }).service.claimReminder(admin, action)
      ).kind,
    ).toBe("ready");
  // A retried form replays: nothing is sent twice.
  const replay = await fixture({
    invoice: owing,
    receipt: {
      digest: invoiceDigest({ action: "remind", input: action }),
      result: { invoiceId },
    },
  }).service.claimReminder(admin, action);
  expect(replay.kind === "ready" && replay.value.send).toBe(false);
  expect(
    (
      await fixture({
        invoice: owing,
        receipt: { digest: "other", result: { invoiceId } },
      }).service.claimReminder(admin, action)
    ).kind,
  ).toBe("conflict");
});
it("REMIND-03/04/07 refuses a reminder that isn't allowed, recording nothing", async () => {
  const at = (on: string, outcome: string | null) => [
    { on, email: "a@example.invalid", outcome },
  ];
  for (const options of [
    { invoice: { ...owing, revision: 2 } },
    { invoice: { ...owing, paidCents: 1100 } },
    { invoice: { ...owing, voidReason: "Void" } },
    { invoice: { ...owing, delivery: "not_sent" as const } },
    { invoice: { ...owing, delivery: "unconfirmed" as const } },
    { invoice: { ...owing, refundedCents: 100 } },
    { invoice: { ...owing, ownerId: null } },
    {
      invoice: owing,
      today: "2026-12-04",
      reminders: at("2026-11-28", "sent"),
    },
    { invoice: owing, today: "2026-12-04", reminders: at("2026-12-04", null) },
    {
      invoice: owing,
      settings: { sample: false, issuer: "Invented issuer", instructions: "x" },
    },
  ]) {
    const f = fixture(options);
    expect((await f.service.claimReminder(admin, action)).kind).toBe(
      "conflict",
    );
    expect(
      f.query.mock.calls.some(([sql]) =>
        sql.startsWith("INSERT INTO simple_invoice_reminders"),
      ),
    ).toBe(false);
  }
  expect(
    (await fixture({ invoice: null }).service.claimReminder(admin, action))
      .kind,
  ).toBe("not-found");
  // Nowhere to send it.
  expect(
    (
      await fixture({
        invoice: { ...owing, document: invoice.document },
        billing: null,
      }).service.claimReminder(admin, action)
    ).kind,
  ).toBe("invalid");
  // REMIND-07: only an administrator.
  expect(
    (await fixture({ invoice: owing }).service.claimReminder(member, action))
      .kind,
  ).toBe("denied");
  const f = fixture();
  for (const change of [
    { invoiceId: "bad" },
    { operationId: "bad" },
    { expectedRevision: -1 },
  ])
    expect(
      (await f.service.claimReminder(admin, { ...action, ...change })).kind,
    ).toBe("invalid");
  expect(
    (await f.service.claimReminder(admin, null as unknown as typeof action))
      .kind,
  ).toBe("invalid");
  expect(f.query).not.toHaveBeenCalled();
});
it("REMIND-01/05/08 keeps each reminder's outcome and lists it in Change history with the balance", async () => {
  for (const [outcome, sample, action] of [
    ["sent", false, "invoice_reminder_sent"],
    ["sent", true, "invoice_reminder_simulated"],
    ["failed", false, "invoice_reminder_failed"],
    ["unconfirmed", false, "invoice_reminder_unconfirmed"],
  ] as const) {
    const f = fixture({ finished: { sample, due: "900" } });
    expect(
      await f.service.finishReminder(admin, invoiceId, operationId, outcome),
    ).toEqual({ kind: "ready", value: { invoiceId } });
    expect(
      f.query.mock.calls.find(([sql]) =>
        sql.startsWith("UPDATE simple_invoice_reminders"),
      )![1],
    ).toEqual([invoiceId, operationId, outcome, ownerId]);
    expect(logged(f)).toEqual([action]);
    expect(
      f.query.mock.calls.find(([sql]) =>
        sql.startsWith("INSERT INTO billing_change_events"),
      )![1]![2],
    ).toBe(900);
  }
  // Already finished, or another administrator's: nothing changes.
  const done = fixture({ finished: null });
  expect(
    (await done.service.finishReminder(admin, invoiceId, operationId, "sent"))
      .kind,
  ).toBe("conflict");
  expect(logged(done)).toEqual([]);
  const f = fixture();
  for (const args of [
    ["bad", operationId, "sent"],
    [invoiceId, "bad", "sent"],
    [invoiceId, operationId, "maybe"],
  ] as const)
    expect(
      (
        await f.service.finishReminder(
          admin,
          args[0],
          args[1],
          args[2] as "sent",
        )
      ).kind,
    ).toBe("invalid");
  expect(f.query).not.toHaveBeenCalled();
});
it("REMIND-04/05 an administrator's invoice lists its reminders and today", async () => {
  const reminders = [
    { on: "2026-12-04", email: "a@example.invalid", outcome: "sent" },
  ];
  const r = await fixture({
    invoice: owing,
    reminders,
    today: "2026-12-04",
  }).service.invoice(admin, invoiceId, true);
  expect(r.kind === "ready" && [r.value.reminders, r.value.today]).toEqual([
    reminders,
    "2026-12-04",
  ]);
});
