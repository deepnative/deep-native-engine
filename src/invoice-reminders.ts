import { dayLabel } from "./coaching-values.ts";
import { invoiceContent } from "./invoice-content.ts";
import type { SimpleInvoiceDocument } from "./simple-invoice-views.ts";

/**
 * #883 (owner, 4 December 2026): payment reminders an administrator sends
 * by hand for a sent invoice with a balance due. Nothing is automatic.
 */

/** Decision 3: at most one sent reminder per invoice every 7 days. */
export const REMINDER_DAYS = 7;

/** One reminder attempt; none while it is still being handed over. */
export interface InvoiceReminder {
  on: string;
  email: string;
  outcome: "sent" | "failed" | "unconfirmed" | null;
}

/**
 * Decision 1: a sent invoice with a balance still due, not void, not
 * refunded in full, and not kept after its student deleted their account.
 */
export function reminderAllowed(i: {
  ownerId?: string | null;
  totalCents: number;
  paidCents: number;
  refundedCents?: number;
  voidReason: string | null;
  delivery: string;
}) {
  const refunded = i.refundedCents ?? 0;
  return (
    i.voidReason === null &&
    i.delivery === "sent" &&
    Boolean(i.ownerId) &&
    i.totalCents - i.paidCents > 0 &&
    !(refunded > 0 && refunded >= i.paidCents)
  );
}

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000)
    .toISOString()
    .slice(0, 10);

/**
 * Decision 3 and 5: the day the next reminder may be sent, when a sent one
 * in the last 7 days still holds it back; failed and unconfirmed ones don't.
 */
export function nextReminderOn(reminders: InvoiceReminder[], today: string) {
  const last = reminders
    .filter((r) => r.outcome === "sent")
    .map((r) => r.on)
    .sort()
    .at(-1);
  const next = last ? addDays(last, REMINDER_DAYS) : null;
  return next && next > today ? next : null;
}

const cad = (cents: number) => `CAD ${(cents / 100).toFixed(2)}`;

/**
 * Decision 2: the subject, then one sentence ("is due on" until the due
 * date has passed) and the offline payment wording the invoice and its PDF
 * print (#906).
 */
export function reminderEmail(
  document: SimpleInvoiceDocument,
  totalCents: number,
  balanceCents: number,
  today: string,
) {
  const { number, instructions } = invoiceContent(document),
    due = document.dueOn
      ? ` ${document.dueOn < today ? "was" : "is"} due on ${dayLabel(document.dueOn)} and`
      : "";
  return {
    subject: `Reminder: invoice ${number}`,
    text: `Reminder: invoice ${number} for ${cad(totalCents)}${due} has a balance of ${cad(balanceCents)}.\n\n${instructions}`,
  };
}
