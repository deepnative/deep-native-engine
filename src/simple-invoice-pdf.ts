import PDFDocument from "pdfkit";
import { shortInvoiceNumber } from "./administration-presentation.ts";
import {
  coachingDuration,
  dayLabel,
  monthLabel,
  periodLabel,
} from "./coaching-values.ts";
import type {
  InvoicePaymentEvent,
  SampleService,
} from "./simple-invoice-store.ts";
import { taxRate } from "./simple-invoice-values.ts";
import {
  entryLabel,
  REVERSED_ENTRY,
  REVERSED_NOTE,
  FROM_DRAFT,
  PAYMENT_TERMS,
  type SimpleInvoiceDocument,
} from "./simple-invoice-views.ts";

// #877: the administrator's invoice as a PDF built on the server with
// pdfkit. It carries the same wording as the invoice page's document
// (simpleInvoiceDocument), from the same validated stored invoice. It uses
// the PDF standard Helvetica font, which pdfkit ships as JavaScript, so no
// font file is read at run time.

/** WinAnsi characters above Latin-1's printable range that Helvetica draws. */
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
const NEAR = new Map([
  ["−", "-"],
  ["‐", "-"],
  ["‑", "-"],
  [" ", " "],
  [" ", " "],
  [" ", " "],
]);
/**
 * Text the standard font can draw. Anything else (for example Chinese
 * characters) prints as "?"; the invoice page still shows it as written.
 */
export function pdfSafeText(text: string) {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    out +=
      ch === "\n" ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      WIN_ANSI_EXTRA.has(ch)
        ? ch
        : (NEAR.get(ch) ?? "?");
  }
  return out;
}

/** #880: the invoice PDF as an email attachment. */
export interface InvoicePdfAttachment {
  name: string;
  content: Buffer;
}
/**
 * #880: Azure Communication Services limits a whole email request,
 * attachments in base64 included, to 10 MB. The PDF's base64 may use 9 MiB,
 * leaving room for the plain-text body and headers.
 */
export const EMAIL_ATTACHMENT_LIMIT = 9 * 1024 * 1024;
export const base64Length = (bytes: number) => Math.ceil(bytes / 3) * 4;

/** An attachment name of letters, digits and hyphens from the number. */
export function invoicePdfFilename(number: string) {
  return `${number.replace(/[^A-Za-z0-9-]/g, "") || "invoice"}.pdf`;
}

const SERVICE_TEXT = (service: SampleService) =>
  service.state === "awaiting_payment"
    ? "Awaiting payment"
    : service.state === "ready"
      ? `Ready since ${service.since}`
      : `Withdrawn after a test refund on ${service.since}`;

export function invoicePdf(
  invoice: SimpleInvoiceDocument,
  payments: InvoicePaymentEvent[] = [],
  service?: SampleService,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "LETTER",
    margin: 54,
    info: { Title: pdfSafeText(`Invoice ${invoice.number}`) },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const left = doc.page.margins.left,
    width = doc.page.width - left - doc.page.margins.right;
  const font = (bold = false, size = 10) =>
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size);
  const para = (text: string, bold = false, size = 10) => {
    font(bold, size).text(pdfSafeText(text), left, doc.y, { width });
  };
  const heading = (text: string) => {
    doc.moveDown(0.6);
    para(text, true, 12);
    doc.moveDown(0.2);
  };
  /** One table row; it moves whole to a new page if it would not fit. */
  const row = (
    cells: Array<{ text: string; width: number; right?: boolean }>,
    bold = false,
  ) => {
    font(bold);
    const safe = cells.map((c) => ({ ...c, text: pdfSafeText(c.text) }));
    const height = Math.max(
      ...safe.map((c) => doc.heightOfString(c.text, { width: c.width })),
    );
    if (doc.y + height > doc.page.maxY()) doc.addPage();
    const y = doc.y;
    let x = left;
    for (const c of safe) {
      doc.text(c.text, x, y, {
        width: c.width,
        align: c.right ? "right" : "left",
      });
      x += c.width + 8;
    }
    doc.x = left;
    doc.y = y + height + 3;
  };
  const money = (cents: number) =>
    `${invoice.currency} ${(cents / 100).toFixed(2)}`;
  const amountWidth = 110,
    pair = (label: string, value: string, bold = false) =>
      row(
        [
          { text: label, width: width - amountWidth - 8 },
          { text: value, width: amountWidth, right: true },
        ],
        bold,
      );
  const subtotal = invoice.lines.reduce((sum, l) => sum + l.amountCents, 0),
    total = subtotal + invoice.taxCents,
    refunded = invoice.refundedCents ?? 0;

  para(invoice.sample ? "SAMPLE · NOT PAYABLE" : "INVOICE", true);
  doc.moveDown(0.3);
  para(`Invoice ${shortInvoiceNumber(invoice.number)}`, true, 20);
  doc.moveDown(0.3);
  para(invoice.number);
  para(
    `Issued ${/^\d{4}-\d{2}-\d{2}$/.test(invoice.issuedOn) ? dayLabel(invoice.issuedOn) : invoice.issuedOn}`,
  );
  if (invoice.terms)
    para(`Payment terms: ${PAYMENT_TERMS[invoice.terms].label}`);
  if (invoice.dueOn) para(`Due ${dayLabel(invoice.dueOn)}`);
  if (invoice.voidReason) {
    doc.moveDown(0.3);
    para(`VOID · No payment due — ${invoice.voidReason}`, true);
  }
  heading("From");
  para(invoice.issuer);
  if (invoice.tax)
    para(
      `${invoice.tax.label} registration number ${invoice.tax.registration}`,
    );
  heading("Bill to");
  para(invoice.billedTo);
  if (invoice.billedToCompany) para(invoice.billedToCompany);
  para(
    invoice.billing.kind === "one_time"
      ? "One-time billing"
      : `Recurring billing · Period starts ${invoice.billing.periodStart} and ends before ${invoice.billing.periodEnd}. No automatic payment is taken.`,
  );
  const coaching = invoice.coaching;
  if (coaching) {
    const rate = `${coachingDuration(coaching.minutes)} · ${money(coaching.rateCents)} per hour`;
    if (coaching.periodStart) {
      heading("Coaching hours");
      para(
        `Billing period: ${periodLabel({ key: coaching.month, start: coaching.periodStart, end: coaching.periodEnd })} · ${rate}`,
      );
    } else {
      heading("Monthly coaching");
      para(`Month: ${monthLabel(coaching.month)} · ${rate}`);
    }
    if (coaching.issuedFromDraft) para(FROM_DRAFT);
    if (coaching.replacesInvoiceId)
      para(
        `Replaces void invoice ${invoice.replacesNumber ?? `DN-${coaching.replacesInvoiceId}`}. The original remains retained.`,
      );
  }
  if (invoice.coachingTerms) {
    heading("Coaching terms");
    para(
      `Coaching period ${invoice.coachingTerms.startsOn} to ${invoice.coachingTerms.endsOn}`,
    );
  }
  heading(
    coaching || invoice.coachingTerms ? "Coaching charges" : "Included courses",
  );
  pair("Description", "Amount", true);
  for (const line of invoice.lines)
    pair(line.description, money(line.amountCents));
  doc.moveDown(0.5);
  pair("Subtotal", money(subtotal));
  pair(
    invoice.tax ? `${invoice.tax.label} (${taxRate(invoice.tax)})` : "Tax",
    money(invoice.taxCents),
  );
  pair("Total", money(total), true);
  pair("Recorded payment", money(invoice.paidCents));
  if (refunded) pair("Recorded refund", money(refunded));
  pair(
    "Balance",
    money(invoice.voidReason ? 0 : total - invoice.paidCents),
    true,
  );
  if (payments.length) {
    heading("Payment record");
    const columns = [70, 110, width - 70 - 110 - amountWidth - 24, amountWidth];
    const record = (texts: string[], bold = false) =>
      row(
        texts.map((text, i) => ({
          text,
          width: columns[i]!,
          right: i === 3,
        })),
        bold,
      );
    record(["Date", "Entry", "Reference", "Amount"], true);
    for (const p of payments) {
      record([
        p.on,
        entryLabel(p),
        p.evidence ?? "Not recorded",
        `${p.kind === "refund" ? "-" : ""}${money(p.amountCents)}`,
      ]);
      // #859 PAYFIX-01: the reversal of a receipt recorded by mistake.
      if (p.reversedOn)
        record([
          p.reversedOn,
          REVERSED_ENTRY,
          REVERSED_NOTE,
          `-${money(p.amountCents)}`,
        ]);
    }
    if (payments.some((p) => p.verification === "manual_unverified"))
      para("Recorded manually by staff when the offline payment was received.");
    if (payments.some((p) => p.verification === "signed_test_event"))
      para(
        "Test entries come from signed test events simulated by this site’s test setup. No payment provider checked them and no money moved. A failed or not applied test event changes no amount.",
      );
    if (refunded)
      para(
        "A recorded refund does not reopen this balance or change the course agreement.",
      );
  }
  if (service) {
    heading("Service (simulated)");
    para(SERVICE_TEXT(service));
    para(
      "Signed test events move this sample service state. It provides nothing and grants no access. No payment provider checked it and no money moved.",
    );
  }
  heading("Offline payment");
  para(invoice.instructions);
  para(
    invoice.sample
      ? "This sample cannot be paid. Its issuer, amounts and tax are invented preview values."
      : "Payment is confirmed after staff records received funds against this invoice.",
  );
  doc.end();
  return finished;
}
