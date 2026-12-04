import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { AccountRoleAdmin } from "./account-role-admin.ts";
import {
  ADMIN_CHANGES_ENDED,
  REASON,
  STUDENT,
  line,
  unread,
} from "./mcp-admin-change-values.ts";
import {
  COACHING_TOOLS,
  type AdminCoachingStores,
  type CoachingInvoiceMethods,
} from "./mcp-admin-coaching-tools.ts";
import { adminSupportWrites, type SupportStores } from "./mcp-support-tools.ts";
import type { McpServer, ToolResult } from "./mcp-protocol.ts";
import { exactly, refused } from "./mcp-tools.ts";
import {
  changing,
  CODE,
  run,
  says,
  TWO_CALLS,
  type ChangeContext,
  type Outcome,
  type WriteTool,
} from "./mcp-write-tools.ts";
import {
  base64Length,
  EMAIL_ATTACHMENT_LIMIT,
  invoicePdf,
  invoicePdfFilename,
} from "./simple-invoice-pdf.ts";
import {
  nextReminderOn,
  reminderAllowed,
  reminderEmail,
} from "./invoice-reminders.ts";
import type { InvoiceSender } from "./simple-invoice-routes.ts";
import type {
  SimpleInvoiceStore,
  StoredInvoice,
} from "./simple-invoice-store.ts";
import type { StudentAccounts } from "./student-accounts.ts";

/**
 * #932 (owner decisions 3 and 4 on #915): what an agent may change with a key
 * its owner, an administrator, allowed from the browser with "Also let this
 * key make administrator changes" ticked. Each tool reads what the
 * administration page shows, then calls the store method that page's form
 * calls, with the value the stores find that administrator's own session by.
 * So each store's check of that session decides every call, as it does for
 * the browser.
 *
 * Every tool takes two calls. No tool deletes a student, gives or removes
 * the Admin role, enters or ends administration, or allows a key.
 */
export { ADMIN_CHANGES_ENDED };
export interface AdminChangeStores extends AdminCoachingStores {
  /** #937: the support desk's stores. */
  support?: SupportStores;
  invoices?: Pick<
    SimpleInvoiceStore,
    | CoachingInvoiceMethods
    | "invoice"
    | "adminOverview"
    | "coachingOverview"
    | "pay"
    | "refund"
    | "reversePayment"
    | "voidInvoice"
    | "claimEmail"
    | "finishEmail"
    | "markSent"
    | "claimReminder"
    | "finishReminder"
    | "propose"
    | "endPlan"
    | "generateDue"
    | "tax"
    | "sample"
  >;
  studentAccounts?: Pick<
    StudentAccounts,
    "status" | "archive" | "unarchive" | "rename"
  >;
  roles?: Pick<
    AccountRoleAdmin,
    "roles" | "lookup" | "grant" | "remove" | "learnerCoaches" | "setCoaches"
  >;
  /** The invoice page's own sender; without it no tool sends an email. */
  invoiceSender?: InvoiceSender;
  /** The site's address, for the link in an invoice email. */
  origin?: string;
  invoiceEmailAttachmentLimit?: number;
  /** Tests replace the PDF builder; the service uses the invoice page's. */
  pdf?: typeof invoicePdf;
}

// Known only to this running server, so a reference can't be worked out
// from a guessed address. References last until the server restarts.
const HOLDER_SECRET = randomBytes(32);
/**
 * The reference admin_list_roles gives for one role holder. It is keyed, so
 * it neither turns back into their email nor confirms a guess at it.
 */
export const holderReference = (emailHash: string) =>
  createHmac("sha256", HOLDER_SECRET)
    .update(`role-holder:${emailHash}`)
    .digest("hex")
    .slice(0, 32);

type Tool<B> = WriteTool<B, AdminChangeStores>;
/** Typed loosely here; each store validates what it is given. */
const tool = <B>(definition: Tool<B>) => definition as unknown as Tool<unknown>;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const cents = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) > 0;
const INVOICE = {
  type: "string",
  description: "The invoice's id, from admin_list_invoices.",
};

async function invoice(
  stores: AdminChangeStores,
  token: string,
  id: unknown,
): Promise<ToolResult | { found: StoredInvoice }> {
  if (typeof id !== "string") return refused("invalid");
  if (!stores.invoices) return refused("not-set-up");
  const result = await stores.invoices.invoice(token, id, true);
  return result.kind === "ready"
    ? { found: result.value }
    : unread(result.kind);
}
/** What every invoice preview names, so the person can tell which it is. */
const named = (i: StoredInvoice) => ({
  invoiceId: i.id,
  number: i.document.number,
  billedTo: i.document.billedTo,
  totalCents: i.totalCents,
  paidCents: i.paidCents,
  refundedCents: i.refundedCents ?? 0,
  balanceDueCents: i.totalCents - i.paidCents,
  sample: Boolean(i.document.sample),
});
const VOIDED = "Nothing was changed: that invoice is void.";
/** Unconfirmed, or Sending for over ten minutes: the page's Send again. */
const unresolved = (i: StoredInvoice) =>
  i.delivery === "unconfirmed" ||
  (i.delivery === "sending" && Boolean(i.sendingStuck));
/** The PDF the invoice page downloads and attaches. */
const pdfOf = (stores: AdminChangeStores, i: StoredInvoice) =>
  (stores.pdf ?? invoicePdf)(i.document, i.payments, i.service);
const recipient = (i: StoredInvoice) =>
  (i.document as { recipientEmail?: string }).recipientEmail ?? "";

async function student(stores: AdminChangeStores, token: string, id: unknown) {
  if (typeof id !== "string") return refused("invalid");
  if (!stores.studentAccounts) return refused("not-set-up");
  const status = await stores.studentAccounts.status(token, id);
  if (status.kind !== "ready") return unread(status.kind, true);
  // The name the student's page shows, when the coaching store is set up.
  const page = await stores.invoices?.coachingOverview(token, undefined, id);
  return {
    status: status.value,
    displayName: page?.kind === "ready" ? page.value.displayName : null,
  };
}
const accountOutcome = (
  result: Awaited<ReturnType<StudentAccounts["archive"]>>,
  ownerId: string,
  archived: boolean,
): Outcome =>
  result.kind === "ready"
    ? {
        kind: "ready",
        value: {
          studentReference: ownerId,
          archived,
          changed: result.value.changed,
        },
      }
    : result.kind === "refused"
      ? {
          kind: "explained",
          text:
            result.reason === "last-administrator"
              ? "Nothing was changed: this account is the last administrator, so it can't be archived. Give another account the Admin role first."
              : "Nothing was changed: you can't archive your own account here.",
        }
      : result;
const roleOutcome = (
  result: Awaited<ReturnType<AccountRoleAdmin["grant"]>>,
  value: Record<string, unknown>,
): Outcome =>
  result.kind === "ready"
    ? { kind: "ready", value }
    : result.kind === "self" || result.kind === "last-administrator"
      ? {
          kind: "explained",
          text: "Nothing was changed: that would change your own or the last administrator's role, which is done in the browser.",
        }
      : result;

const TOOLS: Tool<unknown>[] = [
  tool<{
    invoiceId: string;
    expectedRevision: number;
    operationId: string;
    amountCents: number;
    receivedOn: string;
    evidence: string;
  }>({
    name: "admin_record_payment",
    title: "Record a payment",
    description: `Administrator: record an offline payment received for one invoice, as Record a payment on the invoice page does. It moves no money. The student can read the reference, so never put card numbers or bank credentials in it. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: INVOICE,
        amountCents: {
          type: "integer",
          description: "The amount received, in cents. At most the balance.",
        },
        receivedOn: {
          type: "string",
          description: "The day it was received, YYYY-MM-DD.",
        },
        evidence: {
          type: "string",
          description: "A reference for the payment, up to 200 characters.",
        },
        ...CODE,
      },
      required: ["invoiceId", "amountCents", "receivedOn", "evidence"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: {
      invoiceId: "string",
      amountCents: "integer",
      receivedOn: "string",
      evidence: "string",
    },
    async prepare(stores, token, args) {
      if (
        !cents(args.amountCents) ||
        !DAY.test(String(args.receivedOn)) ||
        !line(args.evidence, 200)
      )
        return refused("invalid");
      const read = await invoice(stores, token, args.invoiceId);
      if (!("found" in read)) return read;
      const i = read.found,
        due = i.totalCents - i.paidCents,
        amountCents = args.amountCents as number;
      if (i.voidReason !== null) return says(VOIDED);
      if (due <= 0)
        return says("Nothing was changed: that invoice has no balance due.");
      if (amountCents > due)
        return says(
          `Nothing was changed: the balance still due is ${due} cents, and a payment can't be more than that.`,
        );
      const evidence = (args.evidence as string).trim();
      return {
        summary: {
          ...named(i),
          recordPaymentCents: amountCents,
          receivedOn: args.receivedOn,
          evidence,
          balanceAfterCents: due - amountCents,
        },
        bound: {
          invoiceId: i.id,
          expectedRevision: i.revision,
          operationId: randomUUID(),
          amountCents,
          receivedOn: args.receivedOn as string,
          evidence,
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.pay(token, bound);
      if (result.kind !== "ready") return result;
      return { kind: "ready", value: { invoiceId: result.value.invoiceId } };
    },
  }),
  tool<{
    invoiceId: string;
    expectedRevision: number;
    operationId: string;
    amountCents: number;
    refundedOn: string;
    evidence: string;
  }>({
    name: "admin_record_refund",
    title: "Record a refund",
    description: `Administrator: record a refund that was already sent for one invoice, as Record a refund on the invoice page does. It moves no money, cancels no agreement and does not reopen the balance. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: INVOICE,
        amountCents: {
          type: "integer",
          description:
            "The amount refunded, in cents. At most what was paid and not yet refunded.",
        },
        refundedOn: {
          type: "string",
          description: "The day it was refunded, YYYY-MM-DD.",
        },
        evidence: {
          type: "string",
          description: "A reference for the refund, up to 200 characters.",
        },
        ...CODE,
      },
      required: ["invoiceId", "amountCents", "refundedOn", "evidence"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: {
      invoiceId: "string",
      amountCents: "integer",
      refundedOn: "string",
      evidence: "string",
    },
    async prepare(stores, token, args) {
      if (
        !cents(args.amountCents) ||
        !DAY.test(String(args.refundedOn)) ||
        !line(args.evidence, 200)
      )
        return refused("invalid");
      const read = await invoice(stores, token, args.invoiceId);
      if (!("found" in read)) return read;
      const i = read.found,
        refundable = i.paidCents - (i.refundedCents ?? 0),
        amountCents = args.amountCents as number;
      if (refundable <= 0)
        return says(
          "Nothing was changed: nothing paid on that invoice is left to refund.",
        );
      if (amountCents > refundable)
        return says(
          `Nothing was changed: ${refundable} cents were paid and not refunded, and a refund can't be more than that.`,
        );
      const evidence = (args.evidence as string).trim();
      return {
        summary: {
          ...named(i),
          recordRefundCents: amountCents,
          refundedOn: args.refundedOn,
          evidence,
        },
        bound: {
          invoiceId: i.id,
          expectedRevision: i.revision,
          operationId: randomUUID(),
          amountCents,
          refundedOn: args.refundedOn as string,
          evidence,
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.refund(token, bound);
      if (result.kind !== "ready") return result;
      return { kind: "ready", value: { invoiceId: result.value.invoiceId } };
    },
  }),
  tool<{
    invoiceId: string;
    paymentId: string;
    expectedRevision: number;
    operationId: string;
    reason: string;
  }>({
    name: "admin_reverse_payment",
    title: "Reverse a payment recorded by mistake",
    description: `Administrator: reverse a payment that was recorded on the wrong invoice or for the wrong amount, as the invoice page does. It moves no money and is not a refund; the balance is due again and both entries stay listed. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: INVOICE,
        paymentId: {
          type: "string",
          description: "The payment's id, from admin_get_invoice.",
        },
        reason: REASON,
        ...CODE,
      },
      required: ["invoiceId", "paymentId", "reason"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: { invoiceId: "string", paymentId: "string", reason: "string" },
    async prepare(stores, token, args) {
      if (typeof args.paymentId !== "string" || !line(args.reason, 500))
        return refused("invalid");
      const read = await invoice(stores, token, args.invoiceId);
      if (!("found" in read)) return read;
      const i = read.found,
        // As the page: a staff-recorded receipt not yet reversed, while
        // reversing it leaves enough paid to cover what was refunded.
        payment = (i.payments ?? []).find(
          (p) =>
            p.id === args.paymentId &&
            p.kind === "receipt" &&
            p.verification === "manual_unverified" &&
            !p.reversedOn &&
            i.paidCents - p.amountCents >= (i.refundedCents ?? 0),
        );
      if (!payment)
        return says(
          "Nothing was changed: that payment can't be reversed. Only a payment an administrator recorded, not yet reversed, can be, and only while what stays paid covers what was refunded.",
        );
      return {
        summary: {
          ...named(i),
          reversePayment: {
            paymentId: payment.id,
            on: payment.on,
            amountCents: payment.amountCents,
            evidence: payment.evidence,
          },
          reason: (args.reason as string).trim(),
          balanceAfterCents: i.totalCents - i.paidCents + payment.amountCents,
        },
        bound: {
          invoiceId: i.id,
          paymentId: payment.id!,
          expectedRevision: i.revision,
          operationId: randomUUID(),
          reason: args.reason as string,
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.reversePayment(token, bound);
      if (result.kind !== "ready") return result;
      return { kind: "ready", value: { invoiceId: result.value.invoiceId } };
    },
  }),
  tool<{
    invoiceId: string;
    expectedRevision: number;
    operationId: string;
    reason: string;
  }>({
    name: "admin_void_invoice",
    title: "Void an invoice",
    description: `Administrator: void an unpaid invoice that is incorrect, as Void on the invoice page does. It can't be undone. It cancels no course agreement and refunds nothing. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { invoiceId: INVOICE, reason: REASON, ...CODE },
      required: ["invoiceId", "reason"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: { invoiceId: "string", reason: "string" },
    async prepare(stores, token, args) {
      if (!line(args.reason, 500)) return refused("invalid");
      const read = await invoice(stores, token, args.invoiceId);
      if (!("found" in read)) return read;
      const i = read.found;
      if (i.voidReason !== null) return says(VOIDED);
      if (i.paidCents !== 0)
        return says(
          "Nothing was changed: an invoice with a payment recorded can't be voided here. A paid or partly paid correction needs financial review.",
        );
      return {
        summary: { ...named(i), void: true, reason: args.reason },
        bound: {
          invoiceId: i.id,
          expectedRevision: i.revision,
          operationId: randomUUID(),
          reason: args.reason as string,
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.voidInvoice(token, bound);
      if (result.kind !== "ready") return result;
      return { kind: "ready", value: { invoiceId: result.value.invoiceId } };
    },
  }),
  tool<{
    invoiceId: string;
    expectedRevision: number;
    operationId: string;
    to?: string;
  }>({
    name: "admin_send_invoice_email",
    title: "Send an invoice email",
    description: `Administrator: email one invoice with its PDF, as Send on the invoice page does. A first send goes to the invoice's own billing recipient: leave \`to\` out. An invoice whose delivery is unconfirmed is sent again only with \`to\`, the address to send it to; the student may then get it twice. A sample invoice is simulated and no email goes out. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: INVOICE,
        to: {
          type: "string",
          description:
            "Only to send again: the address this email goes to. The invoice keeps its own Bill To.",
        },
        ...CODE,
      },
      required: ["invoiceId"],
      additionalProperties: false,
    },
    annotations: { ...changing(false), openWorldHint: true },
    twoStep: true,
    types: { invoiceId: "string", to: "string" },
    async prepare(stores, token, args) {
      if (!stores.invoiceSender || !stores.invoices)
        return refused("not-set-up");
      const read = await invoice(stores, token, args.invoiceId);
      if (!("found" in read)) return read;
      const i = read.found,
        again = unresolved(i);
      if (i.voidReason !== null) return says(VOIDED);
      // A deleted student's kept invoice is never emailed, nor a sample from
      // the demonstration site by a real sender, nor the other way round.
      if (!i.ownerId)
        return says(
          "Nothing was sent: this invoice's student account was deleted, so it can't be emailed.",
        );
      if (
        typeof stores.invoices.sample === "boolean" &&
        stores.invoices.sample !== Boolean(i.document.sample)
      )
        return says(
          "Nothing was sent: this invoice was made in the other invoice mode and can't be emailed from here.",
        );
      if (!recipient(i))
        return says(
          "Nothing was sent: this invoice has no billing email to send to.",
        );
      if (again !== (args.to !== undefined))
        return says(
          again
            ? "Nothing was sent: this invoice was already sent and its delivery is unconfirmed. To send it again, give `to`, the address to send it to. To record that the student has it, use admin_mark_invoice_sent."
            : "Nothing was sent: `to` is only for sending an unconfirmed invoice again. Leave it out.",
        );
      const pdf = await pdfOf(stores, i);
      if (
        base64Length(pdf.length) >
        (stores.invoiceEmailAttachmentLimit ?? EMAIL_ATTACHMENT_LIMIT)
      )
        return says(
          "Nothing was sent: this invoice's PDF is too large to attach to an email.",
        );
      return {
        summary: {
          ...named(i),
          sendTo: again ? args.to : recipient(i),
          sendingAgain: again,
          simulatedOnly: Boolean(i.document.sample),
        },
        bound: {
          invoiceId: i.id,
          expectedRevision: i.revision,
          operationId: randomUUID(),
          ...(again ? { to: args.to as string } : {}),
        },
      };
    },
    async apply(stores, token, bound) {
      const store = stores.invoices!,
        read = await store.invoice(token, bound.invoiceId, true);
      if (read.kind !== "ready") return read;
      // The same PDF the page attaches, built before the invoice is claimed.
      const content = await pdfOf(stores, read.value);
      const claimed = await store.claimEmail(token, bound);
      if (claimed.kind !== "ready") return claimed;
      if (!claimed.value.send)
        return {
          kind: "ready",
          value: { invoiceId: bound.invoiceId, delivery: "already handled" },
        };
      let sent = false;
      try {
        const document = claimed.value.invoice
          .document as typeof read.value.document & {
          recipientEmail: string;
        };
        await stores.invoiceSender!.send(
          bound.to === undefined ? document.recipientEmail : claimed.value.to,
          document,
          `${stores.origin ?? ""}/account/purchases/invoices/${claimed.value.invoice.id}`,
          { name: invoicePdfFilename(document.number), content },
        );
        sent = true;
      } catch {
        /* An uncertain email must not be automatically sent again. */
      }
      const done = await store.finishEmail(
        token,
        bound.invoiceId,
        bound.operationId,
        sent,
      );
      if (done.kind !== "ready") return done;
      return {
        kind: "ready",
        value: {
          invoiceId: bound.invoiceId,
          delivery: sent ? "sent" : "unconfirmed",
        },
      };
    },
  }),
  tool<{ invoiceId: string; expectedRevision: number; operationId: string }>({
    name: "admin_mark_invoice_sent",
    title: "Mark an invoice as sent",
    description: `Administrator: record that the student confirmed they received an invoice whose delivery is unconfirmed, as Mark as sent on the invoice page does. Use it only when the student confirmed it. The invoice then counts as sent and can become overdue. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { invoiceId: INVOICE, ...CODE },
      required: ["invoiceId"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: { invoiceId: "string" },
    async prepare(stores, token, args) {
      const read = await invoice(stores, token, args.invoiceId);
      if (!("found" in read)) return read;
      const i = read.found;
      if (i.voidReason !== null) return says(VOIDED);
      if (!unresolved(i))
        return says(
          "Nothing was changed: only an invoice whose delivery is unconfirmed can be marked as sent.",
        );
      return {
        summary: { ...named(i), markAsSent: true },
        bound: {
          invoiceId: i.id,
          expectedRevision: i.revision,
          operationId: randomUUID(),
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.markSent(token, bound);
      if (result.kind !== "ready") return result;
      return { kind: "ready", value: { invoiceId: result.value.invoiceId } };
    },
  }),
  tool<{
    ownerId: string;
    operationId: string;
    courses: { id: string; version: number; amountCents: number }[];
    cadence: "one_time" | "monthly";
    startsOn: string;
    taxCents?: number;
  }>({
    name: "admin_propose_course_billing",
    title: "Propose course billing",
    description: `Administrator: offer one student a course billing proposal, as Propose on the Invoices page does. The student accepts it themselves; nothing is invoiced until they do. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        courses: {
          type: "array",
          description:
            "1 to 20 courses from `proposableCourses` in admin_list_invoices, each with its price in cents.",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              version: { type: "integer" },
              amountCents: { type: "integer" },
            },
            required: ["id", "version", "amountCents"],
            additionalProperties: false,
          },
        },
        cadence: {
          type: "string",
          description: "one_time or monthly.",
        },
        startsOn: {
          type: "string",
          description: "The first billing day, YYYY-MM-DD.",
        },
        taxCents: {
          type: "integer",
          description:
            "Tax in cents. Only where the site does not work the tax out itself; otherwise leave it out.",
        },
        ...CODE,
      },
      required: ["studentReference", "courses", "cadence", "startsOn"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: {},
    accepts: ({ courses, ...rest }) =>
      exactly(rest, {
        studentReference: "string",
        cadence: "string",
        startsOn: "string",
        taxCents: "integer",
      }) &&
      Array.isArray(courses) &&
      courses.length >= 1 &&
      courses.length <= 20 &&
      courses.every(
        (course: unknown) =>
          typeof course === "object" &&
          course !== null &&
          Object.keys(course).length === 3 &&
          exactly(course as Record<string, unknown>, {
            id: "string",
            version: "integer",
            amountCents: "integer",
          }) &&
          typeof (course as { id?: unknown }).id === "string" &&
          Number.isSafeInteger((course as { version?: unknown }).version) &&
          cents((course as { amountCents?: unknown }).amountCents),
      ),
    async prepare(stores, token, args) {
      const { studentReference, cadence, startsOn, taxCents } = args,
        courses = args.courses as {
          id: string;
          version: number;
          amountCents: number;
        }[];
      if (
        typeof studentReference !== "string" ||
        (cadence !== "one_time" && cadence !== "monthly") ||
        !DAY.test(String(startsOn))
      )
        return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      // The site works the tax out itself, or it is typed: never both.
      if (Boolean(stores.invoices.tax) === (taxCents !== undefined))
        return says(
          stores.invoices.tax
            ? "Nothing was changed: the site works the tax out itself. Leave `taxCents` out."
            : "Nothing was changed: give `taxCents`, the tax in cents (0 for none).",
        );
      const page = await stores.invoices.adminOverview(token, studentReference);
      if (page.kind !== "ready") return unread(page.kind, true);
      const member = page.value.members[0];
      if (!member)
        return says(
          "Nothing was changed: that student is archived or no longer active, and can't be offered a proposal.",
        );
      const chosen = courses.map((course) => ({
        ...course,
        title: page.value.courses.find(
          (offered) =>
            offered.id === course.id && offered.version === course.version,
        )?.title,
      }));
      if (chosen.some((course) => course.title === undefined))
        return says(
          "Nothing was changed: one of those courses isn't offered in that version. Read `proposableCourses` in admin_list_invoices again.",
        );
      return {
        summary: {
          studentReference,
          displayName: member.displayName,
          courses: chosen,
          cadence,
          startsOn,
          subtotalCents: courses.reduce((sum, c) => sum + c.amountCents, 0),
          tax:
            taxCents === undefined
              ? "The site adds the tax when it issues each invoice."
              : { taxCents },
        },
        bound: {
          ownerId: studentReference,
          operationId: randomUUID(),
          courses,
          cadence,
          startsOn: startsOn as string,
          ...(taxCents === undefined ? {} : { taxCents: taxCents as number }),
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.propose(token, bound);
      if (result.kind !== "ready") return result;
      return { kind: "ready", value: { proposalId: result.value.planId } };
    },
  }),
  tool<{
    planId: string;
    expectedRevision: number;
    operationId: string;
    reason: string;
  }>({
    name: "admin_end_course_plan",
    title: "Withdraw a proposal or cancel an agreement",
    description: `Administrator: withdraw a course proposal the student has not accepted, or cancel a running monthly agreement, as the Invoices page does. Invoices already issued stay as they are. It can't be undone. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        proposalId: {
          type: "string",
          description:
            "The plan's id, from `openPlans` in admin_list_invoices.",
        },
        reason: REASON,
        ...CODE,
      },
      required: ["proposalId", "reason"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: { proposalId: "string", reason: "string" },
    async prepare(stores, token, args) {
      if (typeof args.proposalId !== "string" || !line(args.reason, 500))
        return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const page = await stores.invoices.adminOverview(token);
      if (page.kind !== "ready") return unread(page.kind);
      const plan = page.value.openPlans.find(
        (open) => open.id === args.proposalId,
      );
      if (!plan) return refused("not-found");
      return {
        summary: {
          proposalId: plan.id,
          student: plan.student,
          cadence: plan.cadence,
          startsOn: plan.startsOn,
          totalCents: plan.totalCents,
          willBe: plan.state === "offered" ? "withdrawn" : "cancelled",
          reason: args.reason,
        },
        bound: {
          planId: plan.id,
          expectedRevision: plan.revision,
          operationId: randomUUID(),
          reason: args.reason as string,
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.endPlan(token, bound);
      if (result.kind !== "ready") return result;
      return {
        kind: "ready",
        value: { proposalId: bound.planId, state: result.value.state },
      };
    },
  }),
  tool<Record<string, never>>({
    name: "admin_generate_due_invoices",
    title: "Generate due invoices",
    description: `Administrator: issue every monthly invoice that is due today under an accepted agreement, as Generate due invoices on the Invoices page does. Each invoice it issues is listed in Change history. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { ...CODE },
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: {},
    async prepare(stores, token) {
      if (!stores.invoices) return refused("not-set-up");
      const page = await stores.invoices.adminOverview(token);
      if (page.kind !== "ready") return unread(page.kind);
      return {
        summary: {
          issues:
            "Every monthly invoice due today under an accepted agreement. None if none is due.",
          runningMonthlyAgreements: page.value.openPlans.filter(
            (plan) => plan.state === "active",
          ).length,
        },
        bound: {},
      };
    },
    async apply(stores, token) {
      const result = await stores.invoices!.generateDue(token);
      if (result.kind !== "ready") return result;
      return { kind: "ready", value: { invoicesIssued: result.value.created } };
    },
  }),
  tool<{ ownerId: string; reason: string }>({
    name: "admin_archive_student",
    title: "Archive a student",
    description: `Administrator: archive a student, as Archive on the student's page does. Nothing new can be saved or issued for them until they are unarchived; their records stay. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { studentReference: STUDENT, reason: REASON, ...CODE },
      required: ["studentReference", "reason"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: { studentReference: "string", reason: "string" },
    async prepare(stores, token, args) {
      if (!line(args.reason, 500)) return refused("invalid");
      const read = await student(stores, token, args.studentReference);
      if (!("status" in read)) return read;
      if (read.status.archived)
        return says("Nothing was changed: that student is already archived.");
      return {
        summary: {
          studentReference: args.studentReference,
          displayName: read.displayName,
          archive: true,
          invoices: read.status.invoices,
          reason: args.reason,
        },
        bound: {
          ownerId: args.studentReference as string,
          reason: args.reason as string,
        },
      };
    },
    apply: async (stores, token, bound) =>
      accountOutcome(
        await stores.studentAccounts!.archive(token, bound),
        bound.ownerId,
        true,
      ),
  }),
  tool<{ ownerId: string }>({
    name: "admin_unarchive_student",
    title: "Unarchive a student",
    description: `Administrator: unarchive a student, as Unarchive on the student's page does. Hours, invoices and proposals can be saved for them again. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { studentReference: STUDENT, ...CODE },
      required: ["studentReference"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: { studentReference: "string" },
    async prepare(stores, token, args) {
      const read = await student(stores, token, args.studentReference);
      if (!("status" in read)) return read;
      if (!read.status.archived)
        return says("Nothing was changed: that student is not archived.");
      return {
        summary: {
          studentReference: args.studentReference,
          displayName: read.displayName,
          unarchive: true,
        },
        bound: { ownerId: args.studentReference as string },
      };
    },
    apply: async (stores, token, bound) =>
      accountOutcome(
        await stores.studentAccounts!.unarchive(token, bound),
        bound.ownerId,
        false,
      ),
  }),
  tool<{ ownerId: string; displayName: string }>({
    name: "admin_rename_student",
    title: "Rename a student",
    description: `Administrator: change a student's display name, as the student's page does. The name is what the student and staff see; invoices already issued keep the name printed on them. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        displayName: {
          type: "string",
          description: "The new name, 1 to 80 characters.",
        },
        ...CODE,
      },
      required: ["studentReference", "displayName"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: { studentReference: "string", displayName: "string" },
    async prepare(stores, token, args) {
      if (!line(args.displayName, 80)) return refused("invalid");
      const read = await student(stores, token, args.studentReference);
      if (!("status" in read)) return read;
      return {
        summary: {
          studentReference: args.studentReference,
          currentName: read.displayName,
          newName: (args.displayName as string).trim(),
        },
        bound: {
          ownerId: args.studentReference as string,
          displayName: args.displayName as string,
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.studentAccounts!.rename(token, bound);
      if (result.kind !== "ready") return result;
      return {
        kind: "ready",
        value: {
          studentReference: bound.ownerId,
          renamed: result.value.changed,
        },
      };
    },
  }),
  tool<{ email: string }>({
    name: "admin_give_coach_role",
    title: "Give the Coach role",
    description: `Administrator: give the Coach role to a verified email, as Give a role on the Roles page does. A coach sees the hours of students assigned to them. It takes effect when the person signs in with that email. This tool can't give the Admin role; that is done in the browser. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        email: {
          type: "string",
          description: "The person's email address, exactly.",
        },
        ...CODE,
      },
      required: ["email"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: { email: "string" },
    async prepare(stores, token, args) {
      if (typeof args.email !== "string") return refused("invalid");
      if (!stores.roles) return refused("not-set-up");
      // The Roles page's own check of the address. Who signed up with it is
      // left out, as the page leaves it out when giving Coach.
      const found = await stores.roles.lookup(token, args.email);
      if (found.kind !== "ready") return unread(found.kind);
      return {
        summary: {
          giveRole: "Coach",
          email: found.value.email,
        },
        bound: { email: found.value.email },
      };
    },
    apply: async (stores, token, bound) =>
      roleOutcome(
        await stores.roles!.grant(token, {
          email: bound.email,
          roles: ["coach"],
        }),
        { role: "Coach", given: true },
      ),
  }),
  tool<{ emailHash: string }>({
    name: "admin_remove_coach_role",
    title: "Remove the Coach role",
    description: `Administrator: remove the Coach role from one holder, as Remove on the Roles page does. They stop seeing students' hours and are taken off as a coach for every student they coach. This tool can't remove the Admin role; that is done in the browser. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        holderReference: {
          type: "string",
          description: "The holder's reference, from admin_list_roles.",
        },
        ...CODE,
      },
      required: ["holderReference"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: { holderReference: "string" },
    async prepare(stores, token, args) {
      if (typeof args.holderReference !== "string") return refused("invalid");
      if (!stores.roles) return refused("not-set-up");
      const listed = await stores.roles.roles(token);
      if (listed.kind !== "ready") return unread(listed.kind);
      const holder = listed.value.holders.find(
        (h) =>
          holderReference(h.emailHash) === args.holderReference &&
          h.roles.includes("coach"),
      );
      if (!holder) return refused("not-found");
      return {
        summary: {
          removeRole: "Coach",
          people: holder.people.map((person) => person.name ?? "Name needed"),
          emailHint: holder.hint,
        },
        bound: { emailHash: holder.emailHash },
      };
    },
    apply: async (stores, token, bound) =>
      roleOutcome(
        await stores.roles!.remove(token, {
          emailHash: bound.emailHash,
          role: "coach",
        }),
        { role: "Coach", removed: true },
      ),
  }),
  tool<{ learnerId: string; coaches: string[] }>({
    name: "admin_set_student_coaches",
    title: "Set a student's coaches",
    description: `Administrator: replace one student's coaches with exactly the holders named, as Coaches on the student's page does. An empty list leaves the student with no coach. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        coaches: {
          type: "array",
          description:
            "The holder references, from admin_list_roles, of people with the Coach role. At most 50.",
          items: { type: "string" },
        },
        ...CODE,
      },
      required: ["studentReference", "coaches"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: {},
    accepts: ({ coaches, ...rest }) =>
      exactly(rest, { studentReference: "string" }) &&
      Array.isArray(coaches) &&
      coaches.length <= 50 &&
      coaches.every((coach) => typeof coach === "string") &&
      new Set(coaches).size === coaches.length,
    async prepare(stores, token, args) {
      const learnerId = args.studentReference,
        wanted = args.coaches as string[];
      if (typeof learnerId !== "string") return refused("invalid");
      if (!stores.roles) return refused("not-set-up");
      const read = await stores.roles.learnerCoaches(token, learnerId);
      if (read.kind !== "ready") return unread(read.kind, true);
      const choice = (reference: string) =>
          read.value.coaches.find(
            (coach) => holderReference(coach.emailHash) === reference,
          ),
        chosen = wanted.map(choice);
      if (chosen.some((coach) => !coach))
        return says(
          "Nothing was changed: one of those references is not a holder of the Coach role. Read admin_list_roles again.",
        );
      return {
        summary: {
          studentReference: learnerId,
          coachesNow: read.value.coaches
            .filter((coach) => read.value.assigned.includes(coach.emailHash))
            .map((coach) => coach.label),
          coachesAfter: chosen.map((coach) => coach!.label),
        },
        bound: {
          learnerId,
          coaches: chosen.map((coach) => coach!.emailHash),
        },
      };
    },
    apply: async (stores, token, bound) =>
      roleOutcome(await stores.roles!.setCoaches(token, bound), {
        studentReference: bound.learnerId,
        coaches: bound.coaches.length,
      }),
  }),
  // #935: the student's coaching page, its package page and Billing periods.
  ...COACHING_TOOLS,
  // #937: the support desk.
  ...adminSupportWrites({
    refused,
    CODE,
    TWO_CALLS,
    changing,
    ended: ADMIN_CHANGES_ENDED,
  }),
  // #955: Send reminder on the invoice page (#883). Last, so the tools
  // before it keep their places.
  tool<{ invoiceId: string; expectedRevision: number; operationId: string }>({
    name: "admin_send_invoice_reminder",
    title: "Send a payment reminder",
    description: `Administrator: email a payment reminder for one invoice with its PDF, as Send reminder on the invoice page does. Only for an invoice that has been emailed and has a balance due, and at most one sent reminder every 7 days. It goes to the student's current invoice email. The invoice's own delivery doesn't change. A sample invoice is simulated and no email goes out. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { invoiceId: INVOICE, ...CODE },
      required: ["invoiceId"],
      additionalProperties: false,
    },
    annotations: { ...changing(false), openWorldHint: true },
    twoStep: true,
    types: { invoiceId: "string" },
    async prepare(stores, token, args) {
      if (!stores.invoiceSender || !stores.invoices)
        return refused("not-set-up");
      const read = await invoice(stores, token, args.invoiceId);
      if (!("found" in read)) return read;
      const i = read.found,
        tried = i.reminders ?? [],
        today = i.today ?? "",
        due = i.totalCents - i.paidCents,
        sendTo = i.billingEmail ?? recipient(i);
      // Each reason the page has for not offering Send reminder, said.
      if (i.voidReason !== null) return says(VOIDED);
      if (!i.ownerId)
        return says(
          "Nothing was sent: this invoice's student account was deleted, so no reminder is sent for it.",
        );
      if (i.delivery !== "sent")
        return says(
          "Nothing was sent: a reminder is only for an invoice that has been emailed. Send the invoice first, or mark it as sent if the student confirmed they have it.",
        );
      if (due <= 0)
        return says("Nothing was sent: that invoice has no balance due.");
      if (!reminderAllowed(i))
        return says(
          "Nothing was sent: that invoice was refunded in full, so no reminder is sent for it.",
        );
      if (
        typeof stores.invoices.sample === "boolean" &&
        stores.invoices.sample !== Boolean(i.document.sample)
      )
        return says(
          "Nothing was sent: this invoice was made in the other invoice mode and can't be reminded from here.",
        );
      // As the page: no invoice of its own to email, no Send reminder.
      if (!recipient(i))
        return says(
          "Nothing was sent: this invoice has no billing email, so no reminder is sent for it.",
        );
      if (tried.some((reminder) => reminder.outcome === null))
        return says(
          "Nothing was sent: a reminder for this invoice is being sent now. Read the invoice again in a few minutes.",
        );
      const next = nextReminderOn(tried, today);
      if (next)
        return says(
          `Nothing was sent: a reminder was sent in the last 7 days. The next can be sent from ${next}.`,
        );
      const pdf = await pdfOf(stores, i);
      if (
        base64Length(pdf.length) >
        (stores.invoiceEmailAttachmentLimit ?? EMAIL_ATTACHMENT_LIMIT)
      )
        return says(
          "Nothing was sent: this invoice's PDF is too large to attach to an email.",
        );
      return {
        summary: {
          ...named(i),
          sendTo,
          ...reminderEmail(i.document, i.totalCents, due, today),
          simulatedOnly: Boolean(i.document.sample),
        },
        bound: {
          invoiceId: i.id,
          expectedRevision: i.revision,
          operationId: randomUUID(),
        },
      };
    },
    async apply(stores, token, bound) {
      const store = stores.invoices!,
        read = await store.invoice(token, bound.invoiceId, true);
      if (read.kind !== "ready") return read;
      // The same PDF the page attaches, built before anything is recorded.
      const content = await pdfOf(stores, read.value);
      const claimed = await store.claimReminder(token, bound);
      if (claimed.kind !== "ready") return claimed;
      if (!claimed.value.send)
        return {
          kind: "ready",
          value: { invoiceId: bound.invoiceId, reminder: "already handled" },
        };
      const { invoice: i, to, today } = claimed.value;
      let outcome: "sent" | "failed" | "unconfirmed" = "sent";
      try {
        await stores.invoiceSender!.send(
          to,
          i.document,
          `${stores.origin ?? ""}/account/purchases/invoices/${i.id}`,
          { name: invoicePdfFilename(i.document.number), content },
          reminderEmail(
            i.document,
            i.totalCents,
            i.totalCents - i.paidCents,
            today,
          ),
        );
      } catch (failure) {
        // Refused by the email service, or not known either way. An
        // uncertain reminder must not be automatically sent again.
        outcome = (failure as { notSent?: boolean } | null)?.notSent
          ? "failed"
          : "unconfirmed";
      }
      const done = await store.finishReminder(
        token,
        bound.invoiceId,
        bound.operationId,
        outcome,
      );
      if (done.kind !== "ready") return done;
      // Refused by the email service: recorded as failed, and nothing went.
      if (outcome === "failed")
        return {
          kind: "explained",
          text: "Nothing was sent: the email service refused this reminder. The invoice's timeline lists it as failed, and it doesn't count towards the 7 days.",
        };
      return {
        kind: "ready",
        value: {
          invoiceId: bound.invoiceId,
          reminder:
            outcome === "sent" && i.document.sample ? "simulated" : outcome,
          address: to,
        },
      };
    },
  }),
];

export const ADMIN_WRITE_TOOL_NAMES = TOOLS.map((item) => item.name);
/** What Agent access calls each tool in its list of changes. */
export const ADMIN_WRITE_TOOL_TITLES: Record<string, string> =
  Object.fromEntries(TOOLS.map((item) => [item.name, item.title]));

/**
 * The server with the administrator write tools added, for a key whose
 * allowance includes changes. Any other key never reaches this, so for it the
 * names above are unknown tools.
 */
export function withAdministratorChanges(
  server: McpServer,
  stores: AdminChangeStores,
  administratorToken: string,
  context: ChangeContext,
): McpServer {
  return {
    info: server.info,
    instructions: `${server.instructions} This key may also, for the same limited time, make the administrator changes the other admin_ tools name: payments, refunds, voiding and emailing invoices and payment reminders, course proposals, archiving and renaming students, the Coach role and students' coaches, and coaching administration: rates, billing periods, hours, coaching terms and issuing coaching invoices, and the support desk: taking, acknowledging, replying to, noting, resolving and revoking support requests. Each takes two calls: show the person what the first call says would change before making the second. Each is listed in Change history as made through an agent key. No tool deletes a student or gives the Admin role.`,
    tools: [
      ...server.tools,
      ...TOOLS.map(
        ({ name, title, description, inputSchema, annotations }) => ({
          name,
          title,
          description,
          inputSchema,
          annotations,
        }),
      ),
    ],
    call(name, args) {
      const item = TOOLS.find((candidate) => candidate.name === name);
      if (!item) return server.call(name, args);
      // A store that fails while reading is unavailable, never a crash.
      return run(item, stores, administratorToken, args, context).catch(() =>
        refused("unavailable"),
      );
    },
  };
}
