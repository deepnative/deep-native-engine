import { dayLabel, monthLabel, rangeLabel } from "./coaching-values.ts";
import { shortInvoiceNumber } from "./administration-presentation.ts";
import { taxRate } from "./simple-invoice-values.ts";
import {
  FROM_DRAFT,
  PAYMENT_TERMS,
  type SimpleInvoiceDocument,
} from "./simple-invoice-views.ts";

/**
 * #906 (owner, 1 December 2026): what an invoice says, in the order the
 * approved layout prints it. The invoice page and the PDF both draw from
 * this, so their wording stays the same. Plain text; each renderer escapes.
 */
export interface InvoiceContent {
  /** #905 INVFMT-02: the number, shown once. */
  number: string;
  sample: boolean;
  issuerName: string;
  /** The rest of the issuer line ("Ontario, Canada"), for the footer. */
  issuerPlace: string;
  /** Real invoices only; the issuer's own address for payments. */
  email: string | null;
  taxRegistration: string | null;
  balanceDue: string;
  dates: Array<[label: string, value: string]>;
  voidReason: string | null;
  billedTo: string;
  company: string | null;
  /** #905 INVFMT-01: course invoices only. */
  billing: string | null;
  notes: string[];
  tableName: "Coaching charges" | "Included courses";
  quantityLabel: "Hours" | "Qty";
  rows: Array<{
    item: string;
    detail: string | null;
    quantity: string;
    rate: string;
    amount: string;
  }>;
  totals: Array<[label: string, value: string]>;
  balance: [label: string, value: string];
  instructions: string;
  thanks: string;
}

/** The real issuer's address for e-Transfers (ISSUER-01, #32). */
export const ISSUER_EMAIL = "info@deepnative.io";
const plain = (cents: number) => (cents / 100).toFixed(2);
const day = (date: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) ? dayLabel(date) : date;

export function invoiceContent(invoice: SimpleInvoiceDocument): InvoiceContent {
  const money = (cents: number) => `${invoice.currency} ${plain(cents)}`;
  const subtotal = invoice.lines.reduce((sum, l) => sum + l.amountCents, 0),
    total = subtotal + invoice.taxCents,
    refunded = invoice.refundedCents ?? 0,
    balance = invoice.voidReason ? 0 : total - invoice.paidCents;
  const [issuerName = invoice.issuer, ...place] = invoice.issuer.split(" · ");
  const number = shortInvoiceNumber(invoice.number);
  const coaching = invoice.coaching;
  const notes = [
    ...(coaching?.issuedFromDraft ? [FROM_DRAFT] : []),
    ...(coaching?.replacesInvoiceId
      ? [
          `Replaces void invoice ${invoice.replacesNumber ?? `DN-${coaching.replacesInvoiceId}`}. The original remains retained.`,
        ]
      : []),
  ];
  // A coaching-hours line shows its hours and hourly rate; every other line
  // is one unit at its amount. Lines issued before #906 have no item of
  // their own and show their description.
  // Lines issued before #906 have no item of their own: they show their
  // description, under it the coaching period, month or terms dates.
  const period = coaching
    ? coaching.periodStart && coaching.periodEnd
      ? rangeLabel(coaching.periodStart, coaching.periodEnd)
      : monthLabel(coaching.month)
    : invoice.coachingTerms
      ? `Coaching period ${rangeLabel(invoice.coachingTerms.startsOn, invoice.coachingTerms.endsOn)}`
      : null;
  // A coaching-hours line shows its hours and hourly rate; every other line
  // is one unit at its amount.
  const rows = invoice.lines.map((l) => ({
    item: l.item ?? l.description,
    // Lines issued since #906 always carry their detail with their item.
    detail: l.detail ?? period,
    quantity: coaching ? (coaching.minutes / 60).toFixed(2) : "1",
    rate: plain(coaching ? coaching.rateCents : l.amountCents),
    amount: plain(l.amountCents),
  }));
  return {
    number,
    sample: invoice.sample,
    issuerName,
    issuerPlace: place.join(" · "),
    email: invoice.sample ? null : ISSUER_EMAIL,
    taxRegistration: invoice.tax
      ? `${invoice.tax.label} registration number ${invoice.tax.registration}`
      : null,
    balanceDue: money(balance),
    dates: [
      ["Invoice Date", day(invoice.issuedOn)],
      ...(invoice.terms
        ? [["Terms", PAYMENT_TERMS[invoice.terms].label] as [string, string]]
        : []),
      ...(invoice.dueOn
        ? [["Due Date", dayLabel(invoice.dueOn)] as [string, string]]
        : []),
    ],
    voidReason: invoice.voidReason ?? null,
    billedTo: invoice.billedTo,
    company: invoice.billedToCompany ?? null,
    billing:
      coaching || invoice.coachingTerms
        ? null
        : invoice.billing.kind === "one_time"
          ? "One-time billing"
          : `Recurring billing · Period starts ${invoice.billing.periodStart} and ends before ${invoice.billing.periodEnd}. No automatic payment is taken.`,
    notes,
    tableName:
      coaching || invoice.coachingTerms
        ? "Coaching charges"
        : "Included courses",
    quantityLabel: coaching ? "Hours" : "Qty",
    rows,
    totals: [
      ["Sub Total", plain(subtotal)],
      [
        invoice.tax ? `${invoice.tax.label} (${taxRate(invoice.tax)})` : "Tax",
        plain(invoice.taxCents),
      ],
      ["Total", money(total)],
      ...(invoice.paidCents
        ? [["Recorded payment", money(invoice.paidCents)] as [string, string]]
        : []),
      ...(refunded
        ? [["Recorded refund", money(refunded)] as [string, string]]
        : []),
    ],
    balance: ["Balance Due", money(balance)],
    instructions: [
      invoice.instructions,
      ...(invoice.sample
        ? [
            "This sample cannot be paid. Its issuer, amounts and tax are invented preview values.",
          ]
        : [
            `Please put the invoice number ${number} in the e-Transfer message or on the cheque.`,
            "Payment is confirmed after staff records received funds against this invoice.",
          ]),
    ].join(" "),
    thanks: "Thank you for learning with Deep Native.",
  };
}
