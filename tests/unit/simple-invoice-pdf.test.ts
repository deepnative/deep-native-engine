import { expect, it } from "vitest";
import {
  invoicePdf,
  invoicePdfFilename,
  pdfSafeText,
} from "../../src/simple-invoice-pdf.ts";
import type { SimpleInvoiceDocument } from "../../src/simple-invoice-views.ts";
import { pdfText, pdfTextRuns } from "../support/pdf-text.ts";
import { DEEP_NATIVE_INVOICE_ISSUER } from "../../src/invoice-issuer.ts";
import { simpleInvoiceSettings } from "../../src/simple-invoice-config.ts";

// #877 PDFDL: every expectation reads text back out of the PDF bytes.
const course: SimpleInvoiceDocument = {
  number: "INV-0007",
  issuedOn: "2026-11-02",
  terms: "net_30",
  dueOn: "2026-12-02",
  issuer: "Invented Issuer Inc.\n100 Invented Street\nToronto ON",
  billedTo: "Zoë Invented",
  billedToCompany: "Invented Studio Ltd.",
  lines: [
    { description: "Claim checking · FND-001 version 2", amountCents: 1000 },
    { description: "Evidence review · FND-002 version 2", amountCents: 2050 },
  ],
  billing: { kind: "one_time" },
  currency: "CAD",
  taxCents: 397,
  paidCents: 1000,
  refundedCents: 250,
  instructions: "Pay by invented transfer to account 000.",
  sample: false,
  tax: {
    label: "HST",
    registration: "123456789 RT0001",
    rateBasisPoints: 1300,
  },
};

it("PDFDL-01 a course invoice PDF holds the number, dates, terms, parties, lines, tax, total and balance", async () => {
  const pdf = await invoicePdf(course, [
    {
      kind: "receipt",
      amountCents: 1000,
      on: "2026-11-05",
      evidence: "Invented cheque 12",
      verification: "manual_unverified",
      recordedBy: "Staff account 1234abcd",
    },
    {
      kind: "refund",
      amountCents: 250,
      on: "2026-11-06",
      evidence: null,
      verification: "manual_unverified",
    },
  ]);
  expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  const text = pdfText(pdf);
  for (const expected of [
    "INVOICE",
    "Invoice INV-0007",
    "Issued 2 Nov 2026",
    "Payment terms: Net 30",
    "Due 2 Dec 2026",
    "From",
    "Invented Issuer Inc.",
    "100 Invented Street",
    "HST registration number 123456789 RT0001",
    "Bill to",
    "Zoë Invented",
    "Invented Studio Ltd.",
    "One-time billing",
    "Included courses",
    "Claim checking · FND-001 version 2",
    "CAD 10.00",
    "Evidence review · FND-002 version 2",
    "CAD 20.50",
    "Subtotal CAD 30.50",
    "HST (13%) CAD 3.97",
    "Total CAD 34.47",
    "Recorded payment CAD 10.00",
    "Recorded refund CAD 2.50",
    "Balance CAD 24.47",
    "Payment record",
    "2026-11-05 Receipt Invented cheque 12 CAD 10.00",
    "2026-11-06 Refund Not recorded -CAD 2.50",
    "Recorded manually by staff when the offline payment was received.",
    "A recorded refund does not reopen this balance or change the course agreement.",
    "Offline payment",
    "Pay by invented transfer to account 000.",
    "Payment is confirmed after staff records received funds against this invoice.",
  ])
    expect(text).toContain(expected);
  // The staff-only "Recorded by" detail stays on the page.
  expect(text).not.toContain("Staff account 1234abcd");
  expect(text).not.toContain("SAMPLE");
  expect(text).not.toContain("VOID");
});

it("PDFDL-02 a sample invoice PDF says SAMPLE · NOT PAYABLE and that it cannot be paid", async () => {
  const text = pdfText(
    await invoicePdf({
      ...course,
      number: "SAMPLE-0003",
      sample: true,
      tax: undefined,
      terms: undefined,
      dueOn: undefined,
      billedToCompany: undefined,
      refundedCents: undefined,
      paidCents: 0,
      billing: {
        kind: "recurring",
        periodStart: "2026-11-01",
        periodEnd: "2026-12-01",
      },
    }),
  );
  expect(pdfTextRuns(await invoicePdf({ ...course, sample: true }))[0]).toBe(
    "SAMPLE · NOT PAYABLE",
  );
  for (const expected of [
    "SAMPLE · NOT PAYABLE",
    "Invoice SAMPLE-0003",
    "Tax CAD 3.97",
    "Recurring billing · Period starts 2026-11-01 and ends before 2026-12-01. No automatic payment is taken.",
    "This sample cannot be paid. Its issuer, amounts and tax are invented preview values.",
    "Balance CAD 34.47",
  ])
    expect(text).toContain(expected);
  for (const absent of [
    "Payment terms",
    "Due ",
    "registration number",
    "Payment record",
    "Recorded refund",
  ])
    expect(text).not.toContain(absent);
});

it("PDFDL-03 a voided invoice PDF says no payment is due, with its reason and a zero balance", async () => {
  const text = pdfText(
    await invoicePdf({
      ...course,
      paidCents: 0,
      refundedCents: undefined,
      voidReason: "Wrong course bundle",
    }),
  );
  expect(text).toContain("VOID · No payment due — Wrong course bundle");
  expect(text).toContain("Balance CAD 0.00");
});

it("PDFDL-01 a coaching invoice PDF names its period, hours, rate, draft issue and the invoice it replaces", async () => {
  const coaching = {
    ...course,
    number: "DN-0a1b2c3d-1111-4111-8111-111111111111",
    lines: [
      { description: "Coaching · 1 hour 30 minutes", amountCents: 18000 },
    ],
    coaching: {
      month: "2026-11-01",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-14",
      minutes: 90,
      rateCents: 12000,
      rateVersion: 1,
      rateId: "rate",
      submissionRevision: 1,
      replacesInvoiceId: "99999999-1111-4111-8111-111111111111",
      issuedFromDraft: true as const,
    },
    replacesNumber: "INV-2026-0002",
  };
  const text = pdfText(await invoicePdf(coaching));
  for (const expected of [
    "Invoice DN-0a1b2c3d",
    "DN-0a1b2c3d-1111-4111-8111-111111111111",
    "Coaching hours",
    "Billing period: 1 Nov 2026 to 14 Nov 2026 · 1 hour 30 minutes · CAD 120.00 per hour",
    "Issued by the administrator from the student's saved hours.",
    "Replaces void invoice INV-2026-0002. The original remains retained.",
    "Coaching charges",
  ])
    expect(text).toContain(expected);
  // An older monthly coaching invoice, replacing one named only by its id.
  const monthly = pdfText(
    await invoicePdf({
      ...coaching,
      replacesNumber: undefined,
      coaching: {
        ...coaching.coaching,
        month: "2026-10",
        periodStart: undefined,
        periodEnd: undefined,
        issuedFromDraft: undefined,
      },
    } as SimpleInvoiceDocument),
  );
  expect(monthly).toContain("Monthly coaching");
  expect(monthly).toContain("Month: October 2026 · 1 hour 30 minutes");
  expect(monthly).toContain(
    "Replaces void invoice DN-99999999-1111-4111-8111-111111111111.",
  );
  expect(monthly).not.toContain("saved hours");
  // A first coaching invoice replaces nothing.
  const first = pdfText(
    await invoicePdf({
      ...coaching,
      coaching: { ...coaching.coaching, replacesInvoiceId: null },
    }),
  );
  expect(first).toContain("Coaching hours");
  expect(first).not.toContain("Replaces");
  // Coaching-terms invoices name their coaching period.
  const terms = pdfText(
    await invoicePdf({
      ...course,
      coachingTerms: {
        version: 2,
        startsOn: "2026-11-01",
        endsOn: "2026-11-30",
      },
    }),
  );
  expect(terms).toContain("Coaching terms");
  expect(terms).toContain("Coaching period 2026-11-01 to 2026-11-30");
  expect(terms).toContain("Coaching charges");
});

it("PDFDL-01 signed test entries read as simulated in the PDF too", async () => {
  const text = pdfText(
    await invoicePdf(
      { ...course, refundedCents: undefined, issuedOn: "2026-11-02 (Toronto)" },
      [
        {
          kind: "receipt",
          amountCents: 1000,
          on: "2026-11-05",
          evidence: "evt_invented",
          verification: "signed_test_event",
        },
        {
          kind: "failure",
          amountCents: 1000,
          on: "2026-11-05",
          evidence: null,
          verification: "signed_test_event",
        },
      ],
      { state: "ready", since: "2026-11-05" },
    ),
  );
  expect(text).toContain("2026-11-05 Test receipt evt_invented CAD 10.00");
  expect(text).toContain("Service (simulated) Ready since 2026-11-05");
  expect(text).toContain("It provides nothing and grants no access.");
  for (const [service, words] of [
    [{ state: "awaiting_payment" }, "Service (simulated) Awaiting payment"],
    [
      { state: "withdrawn", since: "2026-11-07" },
      "Withdrawn after a test refund on 2026-11-07",
    ],
  ] as const)
    expect(pdfText(await invoicePdf(course, [], service))).toContain(words);
  expect(text).toContain("Test payment failed");
  expect(text).toContain(
    "No payment provider checked them and no money moved.",
  );
  expect(text).not.toContain("Recorded manually by staff");
  expect(text).not.toContain("A recorded refund");
  // An issue date stored in another form prints as stored, like the page.
  expect(text).toContain("Issued 2026-11-02 (Toronto)");
});

it("PDFDL-01 a long invoice continues on another page without losing lines", async () => {
  const lines = Array.from({ length: 60 }, (_, n) => ({
    description: `Invented course line ${n + 1}`,
    amountCents: 100,
  }));
  const pdf = await invoicePdf({ ...course, lines });
  const text = pdfText(pdf);
  expect(text).toContain("Invented course line 1 ");
  expect(text).toContain("Invented course line 60 ");
  expect(text).toContain("Subtotal CAD 60.00");
  expect(
    pdf.toString("latin1").match(/\/Type \/Page\b/g)!.length,
  ).toBeGreaterThan(1);
});

it("PDFDL-05 the file name keeps only letters, digits and hyphens of the invoice number", () => {
  expect(invoicePdfFilename("INV-0007")).toBe("INV-0007.pdf");
  expect(invoicePdfFilename("SAMPLE-0003")).toBe("SAMPLE-0003.pdf");
  expect(invoicePdfFilename('DN-x"; filename=evil.exe\r\n/..')).toBe(
    "DN-xfilenameevilexe.pdf",
  );
  expect(invoicePdfFilename("陳")).toBe("invoice.pdf");
});

it("PDFDL-01 text the PDF's standard font cannot draw prints as ?, and a minus as a hyphen", async () => {
  expect(pdfSafeText("陳 · Zoë − x € ’")).toBe("? · Zoë - x € ’");
  const text = pdfText(
    await invoicePdf({ ...course, billedTo: "陳 · Invented student" }),
  );
  expect(text).toContain("? · Invented student");
});

it("PDFDL-06 the PDF prints the payment instructions exactly as the invoice holds them, configured and sample", async () => {
  const configured = DEEP_NATIVE_INVOICE_ISSUER.instructions,
    sample = simpleInvoiceSettings(
      { DNE_INVOICE_MODE: "sample" },
      false,
    )!.instructions;
  // The owner's wording, so a change to either is a deliberate one.
  expect(configured).toBe(
    "Pay by Interac e-Transfer to info@deepnative.io or by cheque to Deep Native Inc.",
  );
  expect(sample).toBe("Sample invoice only. Do not send money.");
  expect(
    pdfText(await invoicePdf({ ...course, instructions: configured })),
  ).toContain(`Offline payment ${configured}`);
  expect(
    pdfText(
      await invoicePdf({ ...course, sample: true, instructions: sample }),
    ),
  ).toContain(`Offline payment ${sample}`);
});
it("PAYFIX-01 a reversed receipt is followed by its reversal in the PDF's payment record", async () => {
  const text = pdfText(
    await invoicePdf(course, [
      {
        kind: "receipt",
        amountCents: 4000,
        on: "2026-11-20",
        evidence: "Invented e-Transfer",
        verification: "manual_unverified",
        reversedOn: "2026-11-21",
        reverseReason: "Staff-only invented reason",
      },
    ]),
  );
  expect(text).toContain("Payment reversed");
  expect(text).toContain("Recorded by mistake; no money moved");
  expect(text).toContain("-CAD 40.00");
  expect(text).not.toContain("Staff-only invented reason");
});
