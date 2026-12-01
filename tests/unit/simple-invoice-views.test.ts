import { expect, it } from "vitest";
import {
  simpleInvoiceDocument,
  type SimpleInvoiceDocument,
} from "../../src/simple-invoice-views.ts";

const invoice: SimpleInvoiceDocument = {
  number: "SAMPLE-001",
  issuedOn: "2026-10-31",
  issuer: "Invented preview issuer",
  billedTo: "陳 · Invented learner",
  lines: [{ description: "Invented learning course", amountCents: 10001 }],
  billing: { kind: "one_time" },
  currency: "CAD",
  taxCents: 0,
  paidCents: 2500,
  instructions: "Do not send money for this sample.",
  sample: true,
};

it("OFFPUR-08/09 lists consolidated courses on one individual one-time invoice", () => {
  const consolidated = {
    ...invoice,
    lines: [
      { description: "Claim checking · version 2", amountCents: 7000 },
      { description: "Workflow studio · version 1", amountCents: 3001 },
    ],
    billing: { kind: "one_time" as const },
  };
  const html = simpleInvoiceDocument(consolidated);
  expect(html).toContain("Claim checking · version 2");
  expect(html).toContain("Workflow studio · version 1");
  // #906: course lines are one unit each, amounts without the currency.
  expect(html).toContain(
    "<tr><td>1</td><td>Claim checking · version 2</td><td>1</td><td>70.00</td><td>70.00</td></tr>",
  );
  expect(html).toContain("<td>30.01</td></tr>");
  expect(html).toContain('<th scope="col">Qty</th>');
  // #905 INVFMT-01: a course invoice keeps its billing line.
  expect(html).toContain("One-time billing");
  expect(html).toContain("<dt>Total</dt><dd>CAD 100.01</dd>");
});

it("OFFPUR-10 shows the recurring invoice's own billing period and offline settlement", () => {
  const recurring = {
    ...invoice,
    billing: {
      kind: "recurring" as const,
      periodStart: "2026-11-01",
      periodEnd: "2026-12-01",
    },
  };
  const html = simpleInvoiceDocument(recurring);
  expect(html).toContain("Recurring billing");
  expect(html).toContain("2026-11-01");
  expect(html).toContain("2026-12-01");
  expect(html).toContain("No automatic payment is taken");
});

it("OFFPUR-02/04/07 renders an individual nonpayable sample with exact amounts and printable Unicode billing identity", () => {
  const html = simpleInvoiceDocument(invoice);
  expect(html).toContain("SAMPLE · NOT PAYABLE");
  expect(html).toContain(invoice.billedTo);
  expect(html).toContain("<dt>Total</dt><dd>CAD 100.01</dd>");
  expect(html).toContain("<dt>Recorded payment</dt><dd>CAD 25.00</dd>");
  expect(html).toContain(
    '<div class="invoice-balance-row"><dt>Balance Due</dt><dd>CAD 75.01</dd></div>',
  );
  expect(html).toContain('<p class="invoice-balance">CAD 75.01</p>');
  expect(html).toContain("issuer, amounts and tax are invented");
  expect(html).toContain("Print command");
  expect(html).not.toContain("Zoho");
});

it("OFFPUR-02/05 escapes billing data and describes an issued invoice without claiming payment receipt", () => {
  const html = simpleInvoiceDocument({
    ...invoice,
    number: '<img src=x onerror="bad()">',
    issuer: "<script>bad()</script>",
    billedTo: "<b>陳</b>",
    lines: [{ description: "<svg onload=bad()>", amountCents: 10001 }],
    instructions: "<iframe src=bad>",
    sample: false,
  });
  for (const tag of ["<img", "<script", "<b>", "<svg onload", "<iframe"])
    expect(html).not.toContain(tag);
  // #906: the only drawing is the Deep Native mark, hidden from readers.
  expect(html.match(/<svg/g)).toHaveLength(1);
  expect(html).toContain('<svg class="invoice-mark"');
  expect(html).toContain("&lt;b&gt;陳&lt;/b&gt;");
  expect(html).toContain("after staff records received funds");
  expect(html).not.toContain("SAMPLE · NOT PAYABLE");
});

it("OFFPUR-06 keeps the original invoice visible after an unpaid void and requires no payment", () => {
  const html = simpleInvoiceDocument({
    ...invoice,
    voidReason: "Wrong <course>",
  });
  expect(html).toContain("VOID · No payment due");
  expect(html).toContain("Wrong &lt;course&gt;");
  expect(html).toContain("<dt>Balance Due</dt><dd>CAD 0.00</dd>");
  expect(html).toContain("<dt>Total</dt><dd>CAD 100.01</dd>");
});

it("HOUR04/08 #844 PLAIN-01 prints the coaching quantity and rate, no version or revision number, and the preserved replacement reference", () => {
  for (const replacesInvoiceId of [null, "invented-original"]) {
    const html = simpleInvoiceDocument({
      ...invoice,
      coaching: {
        month: "2026-10",
        minutes: 90,
        rateCents: 12000,
        rateVersion: 2,
        rateId: "invented-rate",
        submissionRevision: 4,
        replacesInvoiceId,
      },
    });
    // #906: the hours and hourly rate have their own columns.
    expect(html).toContain(
      '<td>1</td><td>Invented learning course <span class="invoice-line-detail">October 2026</span></td><td>1.50</td><td>120.00</td><td>100.01</td>',
    );
    expect(html).toContain('<th scope="col">Hours</th>');
    expect(html).not.toMatch(/rate version|revision/i);
    expect(html).toContain("Coaching charges");
    expect(html.includes("Replaces void invoice")).toBe(
      replacesInvoiceId !== null,
    );
  }
});

it("PERIOD832-03 a coaching invoice for a defined billing period names its dates; a calendar month reads as before", () => {
  const coaching = {
    month: "2026-10-19",
    minutes: 90,
    rateCents: 12000,
    rateVersion: 2,
    rateId: "invented-rate",
    submissionRevision: 4,
    replacesInvoiceId: null,
  };
  const period = simpleInvoiceDocument({
    ...invoice,
    coaching: {
      ...coaching,
      periodStart: "2026-10-19",
      periodEnd: "2026-11-01",
    },
  });
  // A line issued before #906 shows the period under its description.
  expect(period).toContain(
    '<span class="invoice-line-detail">19 Oct – 1 Nov 2026</span>',
  );
  expect(
    simpleInvoiceDocument({
      ...invoice,
      coaching: { ...coaching, month: "2026-10" },
    }),
  ).toContain('<span class="invoice-line-detail">October 2026</span>');
  // #906: a line issued since keeps its item and detail apart.
  expect(
    simpleInvoiceDocument({
      ...invoice,
      lines: [
        {
          description: "Coaching services · 陳 · 19 Oct – 1 Nov 2026",
          item: "Coaching services",
          detail: "陳 · 19 Oct – 1 Nov 2026",
          amountCents: 18000,
        },
      ],
      coaching: {
        ...coaching,
        periodStart: "2026-10-19",
        periodEnd: "2026-11-01",
      },
    }),
  ).toContain(
    '<td>Coaching services <span class="invoice-line-detail">陳 · 19 Oct – 1 Nov 2026</span></td><td>1.50</td><td>120.00</td><td>180.00</td>',
  );
  // #905 INVFMT-01: no billing line on a coaching invoice.
  expect(period).not.toContain("One-time billing");
});

it("TERMSINV318-01 #844 PLAIN-01 an invoice issued from coaching terms names the period, not a version number", () => {
  const html = simpleInvoiceDocument({
    ...invoice,
    coachingTerms: {
      version: 3,
      startsOn: "2026-12-01",
      endsOn: "2027-05-31",
    },
  });
  expect(html).toContain(
    '<span class="invoice-line-detail">Coaching period 1 Dec 2026 – 31 May 2027</span>',
  );
  expect(html).not.toMatch(/version/i);
  expect(html).toContain("Coaching charges");
  expect(html).not.toContain("One-time billing");
  expect(simpleInvoiceDocument(invoice)).not.toContain("Coaching period");
});

it("TESTPAY-10 labels signed test entries as simulated and keeps manual wording to manual entries", () => {
  const entry = {
    amountCents: 100,
    on: "2026-11-01",
    evidence: "Test event evt-1",
    verification: "signed_test_event" as const,
  };
  const all = simpleInvoiceDocument({ ...invoice }, false, [
    { ...entry, kind: "receipt" },
    { ...entry, kind: "refund" },
    { ...entry, kind: "failure" },
    { ...entry, kind: "held" },
  ]);
  for (const label of [
    "Test receipt",
    "Test refund",
    "Test payment failed",
    "Test event not applied",
    "No payment provider checked them and no money moved",
  ])
    expect(all).toContain(label);
  expect(all).not.toContain("Recorded manually by staff");
  const mixed = simpleInvoiceDocument({ ...invoice }, true, [
    { ...entry, kind: "receipt", recordedBy: "Signed test event" },
    {
      ...entry,
      kind: "refund",
      verification: "manual_unverified",
      recordedBy: "Staff account 12345678",
    },
  ]);
  expect(mixed).toContain("Recorded manually by staff");
  expect(mixed).toContain("No payment provider checked them");
  expect(mixed).toContain("Signed test event");
  const manual = simpleInvoiceDocument({ ...invoice }, false, [
    { ...entry, kind: "receipt", verification: "manual_unverified" },
  ]);
  expect(manual).not.toContain("No payment provider checked them");
});

it("SVC-07 shows the simulated service state only when one is given, saying nothing is provided", () => {
  expect(simpleInvoiceDocument(invoice)).not.toContain("Service (simulated)");
  for (const [service, words] of [
    [{ state: "awaiting_payment" }, "Awaiting payment"],
    [{ state: "ready", since: "2026-11-01" }, "Ready since 2026-11-01"],
    [
      { state: "withdrawn", since: "2026-11-02" },
      "Withdrawn after a test refund on 2026-11-02",
    ],
  ] as const) {
    const html = simpleInvoiceDocument(invoice, false, [], service);
    expect(html).toContain("<h2>Service (simulated)</h2>");
    expect(html).toContain(words);
    expect(html).toContain("It provides nothing and grants no access");
    expect(html).toContain("No payment provider checked it and no money moved");
  }
});

it("RECIPIENT-05 shows an optional company under Bill to only when it is set", () => {
  const html = simpleInvoiceDocument({
    ...invoice,
    billedToCompany: "<i>Invented</i> Co",
  });
  expect(html).toContain(
    `<p class="invoice-label">Bill To</p><p><strong>${invoice.billedTo}</strong></p><p>&lt;i&gt;Invented&lt;/i&gt; Co</p>`,
  );
  expect(simpleInvoiceDocument(invoice)).toContain(
    `<p class="invoice-label">Bill To</p><p><strong>${invoice.billedTo}</strong></p><p>One-time billing</p>`,
  );
});

it("TERMS856-10 #906 prints the invoice date, payment terms and due date in the dates block", () => {
  const html = simpleInvoiceDocument({
    ...invoice,
    terms: "net_15",
    dueOn: "2026-11-15",
  });
  expect(html).toContain(
    '<dl class="invoice-dates"><dt>Invoice Date :</dt><dd>31 Oct 2026</dd><dt>Terms :</dt><dd>Net 15</dd><dt>Due Date :</dt><dd>15 Nov 2026</dd></dl>',
  );
  expect(
    simpleInvoiceDocument({
      ...invoice,
      terms: "due_on_receipt",
      dueOn: "2026-10-31",
    }),
  ).toContain(
    "<dt>Terms :</dt><dd>Due on receipt</dd><dt>Due Date :</dt><dd>31 Oct 2026</dd>",
  );
});

it("TERMS856-11 an invoice issued before payment terms prints neither line", () => {
  const html = simpleInvoiceDocument(invoice);
  expect(html).not.toContain("Terms :");
  expect(html).not.toContain("Due Date");
});

it("TERMS856-12 an invoice issued from the student's saved draft says so, without the reason", () => {
  const coaching = {
    month: "2026-10",
    minutes: 90,
    rateCents: 12000,
    rateVersion: 1,
    rateId: "invented-rate",
    submissionRevision: 3,
    replacesInvoiceId: null,
  };
  const line =
    "<p>Issued by the administrator from the student&#39;s saved hours.</p>";
  expect(
    simpleInvoiceDocument({
      ...invoice,
      coaching: { ...coaching, issuedFromDraft: true },
    }),
  ).toContain(line);
  expect(simpleInvoiceDocument({ ...invoice, coaching })).not.toContain(
    "Issued by the administrator",
  );
});

it("TERMS856-13 the replacement line names the replaced invoice's number when the store supplies it", () => {
  const coaching = {
    month: "2026-10",
    minutes: 90,
    rateCents: 12000,
    rateVersion: 1,
    rateId: "invented-rate",
    submissionRevision: 3,
    replacesInvoiceId: "invented-original",
  };
  expect(
    simpleInvoiceDocument({
      ...invoice,
      coaching,
      replacesNumber: "INV-0042",
    }),
  ).toContain(
    "<p>Replaces void invoice INV-0042. The original remains retained.</p>",
  );
  expect(simpleInvoiceDocument({ ...invoice, coaching })).toContain(
    "<p>Replaces void invoice DN-invented-original. The original remains retained.</p>",
  );
});
