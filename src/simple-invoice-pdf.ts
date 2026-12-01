import PDFDocument from "pdfkit";
import { invoiceContent } from "./invoice-content.ts";
import type {
  InvoicePaymentEvent,
  SampleService,
} from "./simple-invoice-store.ts";
import {
  entryLabel,
  REVERSED_ENTRY,
  REVERSED_NOTE,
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

/**
 * #906 INVFMT-03: the Deep Native mark from site/favicon.svg, drawn as the
 * same vector shapes (a rounded square and three leaves), `size` points wide.
 */
function drawMark(doc: PDFKit.PDFDocument, x: number, y: number, size: number) {
  doc
    .save()
    .translate(x, y)
    .scale(size / 64);
  doc.roundedRect(0, 0, 64, 64, 14).fill("#123e42");
  for (const turn of [0, 120, 240]) {
    doc
      .save()
      .translate(32, 32)
      .rotate(-23 + turn);
    doc.path("M0 0C-7-11-8-21 0-26 8-21 7-11 0 0Z").fill("#b9decf");
    doc.restore();
  }
  doc.restore();
}

const DARK = "#333333",
  GREY = "#666666",
  BAND = "#3a3a3a",
  SHADE = "#f2f2f2",
  RULE = "#cccccc";

/**
 * #906 INVLAYOUT-01 (owner-approved mock-up, 1 December 2026): header with
 * the mark, issuer, email and HST number on the left and INVOICE, the number
 * and Balance Due on the right; dates; Bill To; a banded line table; totals;
 * payment record; notes; and a footer with page numbers. Wording comes from
 * invoiceContent, shared with the invoice page.
 */
export function invoicePdf(
  invoice: SimpleInvoiceDocument,
  payments: InvoicePaymentEvent[] = [],
  service?: SampleService,
): Promise<Buffer> {
  const c = invoiceContent(invoice);
  const doc = new PDFDocument({
    size: "LETTER",
    margin: 54,
    bufferPages: true,
    info: { Title: pdfSafeText(`Invoice ${c.number}`) },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const L = doc.page.margins.left,
    R = doc.page.width - doc.page.margins.right,
    W = R - L,
    bottom = () => doc.page.height - 100;
  const f = (bold: boolean, size: number, color = DARK) =>
    doc
      .font(bold ? "Helvetica-Bold" : "Helvetica")
      .fontSize(size)
      .fillColor(color);
  const text = (
    value: string,
    x: number,
    y: number,
    options: PDFKit.Mixins.TextOptions = {},
  ) => doc.text(pdfSafeText(value), x, y, options);
  /** Room for `height` more points, else a new page from the top margin. */
  const room = (y: number, height: number) => {
    if (y + height <= bottom()) return y;
    doc.addPage();
    return doc.page.margins.top;
  };

  // Header: issuer on the left (no address), the title on the right.
  drawMark(doc, L, 60, 34);
  f(true, 13);
  text(c.issuerName, L + 44, 64, { width: W / 2 - 44 });
  if (c.email) {
    f(false, 9, GREY);
    text(c.email, L + 44, 81);
  }
  if (c.taxRegistration) {
    f(false, 9, GREY);
    text(c.taxRegistration, L, 106, { width: W / 2 });
  }
  if (c.sample) {
    f(true, 9);
    text("SAMPLE · NOT PAYABLE", L, 40, { width: W, align: "right" });
  }
  f(false, 30);
  text("INVOICE", L, 56, { width: W, align: "right" });
  f(true, 11);
  text(`# ${c.number}`, L, 94, { width: W, align: "right" });
  f(true, 8, GREY);
  text("Balance Due", L, 124, { width: W, align: "right" });
  f(true, 15);
  text(c.balanceDue, L, 136, { width: W, align: "right" });
  let y = 166;
  if (c.voidReason) {
    f(true, 10);
    text(`VOID · No payment due — ${c.voidReason}`, L, y, { width: W });
    y = doc.y + 6;
  }

  // Dates on the right, Bill To on the left.
  let dy = y + 20;
  for (const [label, value] of c.dates) {
    f(false, 10, GREY);
    text(`${label} :`, R - 250, dy, { width: 120, align: "right" });
    f(false, 10);
    text(value, R - 120, dy, { width: 120, align: "right" });
    dy += 20;
  }
  f(false, 10, GREY);
  text("Bill To", L, y + 46);
  f(true, 10);
  text(c.billedTo, L, y + 60, { width: W / 2 - 20 });
  f(false, 10);
  if (c.company) text(c.company, L, doc.y + 2, { width: W / 2 - 20 });
  if (c.billing) text(c.billing, L, doc.y + 2, { width: W / 2 - 20 });
  y = Math.max(dy, doc.y) + 14;
  for (const note of c.notes) {
    f(false, 9);
    text(note, L, y, { width: W });
    y = doc.y + 6;
  }

  // The line table, under a dark header band.
  const cols = [
    { title: "#", x: L, w: 28, align: "center" as const },
    { title: "Item & Description", x: L + 28, w: 262, align: "left" as const },
    { title: c.quantityLabel, x: L + 290, w: 70, align: "right" as const },
    { title: "Rate", x: L + 360, w: 70, align: "right" as const },
    { title: "Amount", x: L + 430, w: W - 430, align: "right" as const },
  ];
  const band = () => {
    doc.rect(L, y, W, 24).fill(BAND);
    for (const col of cols) {
      f(false, 9.5, "#ffffff");
      text(col.title, col.x + 8, y + 8, {
        width: col.w - 16,
        align: col.align,
      });
    }
    y += 32;
  };
  y = room(y, 70);
  band();
  c.rows.forEach((r, i) => {
    f(false, 10);
    const itemHeight = doc.heightOfString(pdfSafeText(r.item), {
      width: cols[1]!.w - 16,
    });
    f(false, 8.5);
    const detailHeight = r.detail
      ? doc.heightOfString(pdfSafeText(r.detail), { width: cols[1]!.w - 16 }) +
        2
      : 0;
    const height = Math.max(itemHeight + detailHeight, 14) + 12;
    const top = room(y, height);
    if (top !== y) {
      y = top;
      band();
    }
    f(false, 10);
    text(String(i + 1), cols[0]!.x + 8, y, { width: 12, align: "center" });
    text(r.item, cols[1]!.x + 8, y, { width: cols[1]!.w - 16 });
    if (r.detail) {
      f(false, 8.5, GREY);
      text(r.detail, cols[1]!.x + 8, y + itemHeight + 2, {
        width: cols[1]!.w - 16,
      });
    }
    f(false, 10);
    for (const [k, value] of [r.quantity, r.rate, r.amount].entries()) {
      const col = cols[k + 2]!;
      text(value, col.x + 8, y, { width: col.w - 16, align: "right" });
    }
    y += height;
  });
  doc.moveTo(L, y).lineTo(R, y).lineWidth(0.7).strokeColor(RULE).stroke();

  // Totals, then the shaded Balance Due row.
  y = room(y + 14, 26 * (c.totals.length + 1));
  for (const [label, value] of c.totals) {
    const bold = label === "Total";
    f(bold, 10);
    text(label, R - 260, y, { width: 150, align: "right" });
    text(value, R - 100, y, { width: 92, align: "right" });
    y += 24;
  }
  doc.rect(R - 270, y - 6, 270, 26).fill(SHADE);
  f(true, 10);
  text(c.balance[0], R - 260, y + 2, { width: 150, align: "right" });
  text(c.balance[1], R - 100, y + 2, { width: 92, align: "right" });
  y += 40;

  const heading = (value: string, size = 11) => {
    y = room(y + 10, 40);
    f(size === 11 ? false : true, size);
    text(value, L, y);
    y = doc.y + 4;
  };
  const para = (value: string, width = W) => {
    f(false, 9);
    const height = doc.heightOfString(pdfSafeText(value), {
      width,
      lineGap: 2,
    });
    y = room(y, height);
    text(value, L, y, { width, lineGap: 2 });
    y = doc.y + 6;
  };
  const money = (cents: number) =>
    `${invoice.currency} ${(cents / 100).toFixed(2)}`;
  if (payments.length) {
    heading("Payment record");
    const widths = [70, 110, W - 70 - 110 - 110 - 24, 110];
    const record = (cells: string[], bold = false) => {
      f(bold, 9);
      const height = Math.max(
        ...cells.map((cell, i) =>
          doc.heightOfString(pdfSafeText(cell), { width: widths[i]! }),
        ),
      );
      y = room(y, height + 4);
      let x = L;
      cells.forEach((cell, i) => {
        text(cell, x, y, {
          width: widths[i]!,
          align: i === 3 ? "right" : "left",
        });
        x += widths[i]! + 8;
      });
      y += height + 4;
    };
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
    if (invoice.refundedCents)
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
  heading("Notes");
  heading("Offline payment", 9);
  para(c.instructions, W * 0.75);
  para(c.thanks);

  // Footer on every page: issuer, place and page number.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const fy = doc.page.height - 90;
    doc.moveTo(L, fy).lineTo(R, fy).lineWidth(0.5).strokeColor(RULE).stroke();
    f(false, 8, GREY);
    text(
      [
        c.issuerName.split("\n")[0],
        c.issuerPlace,
        `Page ${i - range.start + 1} of ${range.count}`,
      ]
        .filter(Boolean)
        .join(" · "),
      L,
      fy + 8,
      { width: W, align: "center", lineBreak: false },
    );
  }
  doc.end();
  return finished;
}
