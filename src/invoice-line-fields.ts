import { escape } from "./views.ts";
import { invoiceLineEdit } from "./simple-invoice-values.ts";

/**
 * #904 ITEM-05 (owner, 1 December 2026): while issuing one coaching invoice
 * the administrator may edit its line: the billing item, prefilled from the
 * student's, and the description after it. Edits apply to that invoice only.
 */
export function invoiceLineFields(item: string, description: string) {
  return `<fieldset class="invoice-line-fields"><legend>Invoice line</legend><p class="small">The line reads the item, then the description. Changes apply to this invoice only; the student's billing item stays as it is.</p><label>Billing item<input name="item" maxlength="100" value="${escape(item)}" required></label><label>Line description<input name="description" maxlength="200" value="${escape(description)}" required></label></fieldset>`;
}
/**
 * The posted line, as the store takes it: absent when the form sent neither
 * field, else both. A half-sent or malformed line is "invalid".
 */
export function postedLine(
  body: Record<string, unknown>,
): { line?: { item: string; description: string } } | "invalid" {
  if (body.item === undefined && body.description === undefined) return {};
  const line = invoiceLineEdit({
    item: body.item,
    description: body.description,
  });
  return line ? { line } : "invalid";
}
