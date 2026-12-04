import type { BillingProfileStore } from "./billing-profile.ts";
import { dayLabel, monthLabel, periodLabel } from "./coaching-values.ts";
import { randomUUID } from "node:crypto";
import type { Express, Request, Response } from "express";
import { csrf, validCsrf } from "./session.ts";
import { page, escape } from "./views.ts";
import {
  parseInvoiceMoney,
  invoicePaymentStatus,
  invoiceUuid,
  invoiceTotal,
  taxRate,
} from "./simple-invoice-values.ts";
import {
  simpleInvoiceDocument,
  downloadPdf,
  type SimpleInvoiceDocument,
} from "./simple-invoice-views.ts";
import {
  INVOICE_VIEWS,
  INVOICE_PAGE,
  SENDING_LIMIT_MINUTES,
  type AdminInvoiceRow,
  type OpenPlan,
  type InvoicePlan,
  type InvoiceFailure,
  type InvoicePaymentEvent,
  type InvoiceSummary,
  type InvoiceView,
  type SimpleInvoiceStore,
  type StoredInvoice,
} from "./simple-invoice-store.ts";
import {
  adminMenuFor,
  shortInvoiceNumber,
} from "./administration-presentation.ts";
import {
  base64Length,
  EMAIL_ATTACHMENT_LIMIT,
  invoicePdf,
  invoicePdfFilename,
  type InvoicePdfAttachment,
} from "./simple-invoice-pdf.ts";
import {
  nextReminderOn,
  reminderAllowed,
  reminderEmail,
  type InvoiceReminder,
} from "./invoice-reminders.ts";
export interface InvoiceSender {
  send(
    address: string,
    document: SimpleInvoiceDocument,
    link: string,
    /** #880: the same PDF as the administrator's Download PDF. */
    pdf: InvoicePdfAttachment,
    /** #883: a payment reminder's own subject and text, in place of the invoice email's. */
    reminder?: { subject: string; text: string },
  ): Promise<void>;
}
const memberPath = "/account/purchases",
  adminPath = "/operator/invoices";
const hidden = (key: string, value: string | number) =>
  `<input type="hidden" name="${key}" value="${escape(String(value))}">`;
function error(
  res: Response,
  kind: InvoiceFailure["kind"],
  key?: string,
  admin = false,
) {
  const status = {
    denied: 403,
    invalid: 422,
    conflict: 409,
    unavailable: 503,
    "not-found": 404,
  }[kind];
  return res
    .status(status)
    .send(
      page(
        "Invoice request not confirmed",
        `<h1>Invoice request not confirmed</h1><p role="alert">${kind === "unavailable" ? "The outcome is uncertain. Inspect the original operation before trying another action." : kind === "conflict" ? "The current record differs from this form. Inspect the latest state before another action." : "This invoice request is not available or was not accepted."}</p>${key ? `<p><a href="${admin ? adminPath : memberPath}/operations/${escape(key)}">Inspect original operation</a></p>` : ""}<p><a href="${admin ? adminPath : memberPath}">Invoices</a></p>`,
      ),
    );
}
// FOLD-01 (#846): an invoice is named by what it bills, not by its reference.
const UNPAID = "Awaiting offline payment";
function invoiceLine(
  i: {
    document: SimpleInvoiceDocument;
    totalCents: number;
    paidCents: number;
    refundedCents?: number;
    voidReason: string | null;
    delivery?: string;
    overdueDays?: number | null;
  },
  /** #910: with no invoice email, the due date shows from issue. */
  emailOff = false,
) {
  const coaching = i.document.coaching;
  const terms = i.document.coachingTerms;
  const what = coaching
    ? `Coaching · ${periodLabel({ key: coaching.month, start: coaching.periodStart, end: coaching.periodEnd })}`
    : terms
      ? `Coaching · ${periodLabel({ key: terms.startsOn, end: terms.endsOn })}`
      : `Courses · ${monthLabel(i.document.issuedOn.slice(0, 7))}`;
  const status = invoicePaymentStatus(i);
  // #863 STUDUE-01/03/04: a sent, unpaid invoice names its due date, and
  // says Overdue, without a day count, once it has passed.
  const owing = status === UNPAID || status === "Partially paid",
    due =
      owing && (emailOff || i.delivery === "sent") && i.document.dueOn
        ? ` · due ${dayLabel(i.document.dueOn)}`
        : "",
    word = status === UNPAID ? "Unpaid" : status;
  return `${escape(what)}</a> — CAD ${(i.totalCents / 100).toFixed(2)} — ${owing && i.overdueDays ? (status === UNPAID ? "Overdue" : `${word} · Overdue`) : word}${due}`;
}
// Delivery states as administrators read them.
const DELIVERY = {
  not_sent: "Not sent",
  sending: "Sending",
  sent: "Sent",
  unconfirmed: "Unconfirmed: check the recipient's inbox before sending again",
} as const;
/** #854: an invoice's money state, the word its status badge shows. */
export function paymentLabel(i: {
  voided: boolean;
  totalCents: number | string;
  paidCents: number | string;
  refundedCents?: number | string;
}) {
  const total = Number(i.totalCents),
    paid = Number(i.paidCents),
    refunded = Number(i.refundedCents ?? 0);
  return i.voided
    ? "Void"
    : refunded > 0
      ? refunded === paid
        ? "Refunded"
        : "Partly refunded"
      : paid >= total
        ? "Paid"
        : paid > 0
          ? "Partly paid"
          : "Unpaid";
}
/** #854: the delivery word beside the badge; a sent sample was simulated. */
export function deliveryLabel(i: { delivery: string; sample?: boolean }) {
  return i.sample && i.delivery === "sent"
    ? "Simulated"
    : DELIVERY[i.delivery as keyof typeof DELIVERY];
}
const cad = (cents: number) => `CAD ${(cents / 100).toFixed(2)}`;
const badge = (word: string) =>
  `<span class="badge badge-${word.toLowerCase().replace(" ", "-")}">${word}</span>`;
/** #856: "1 day overdue", "12 days overdue". */
const daysOverdue = (days: number) =>
  `${days} ${days === 1 ? "day" : "days"} overdue`;
/** INVOICELIST-01/#854: one issued invoice as a row an administrator can scan. */
/** #869 PLANADMIN-02/03: what the student sees once an administrator ended a plan. */
function planEnded(plan: InvoicePlan) {
  if (!plan.endReason) return "";
  return `<p role="status">${
    plan.state === "withdrawn"
      ? "Your administrator withdrew this proposal, so it can no longer be accepted."
      : "Your administrator cancelled this agreement from its next invoice. Invoices already issued are unchanged."
  } Reason: ${escape(plan.endReason)}</p>`;
}
/** #869 PLANADMIN-01/03: each open plan with the form that ends it. */
function openPlansSection(plans: OpenPlan[], anti: string) {
  const items = plans
    .map((plan) => {
      const offer = plan.state === "offered",
        what = offer ? "proposal" : "agreement";
      return `<li><p><strong>${escape(plan.student ?? "Name needed")}</strong> · ${plan.cadence === "monthly" ? "Monthly" : "One-time"} · ${cad(plan.totalCents)}${plan.cadence === "monthly" ? " each month" : ""} · starts ${escape(plan.startsOn)} · ${offer ? "Proposed, not accepted" : "Accepted, invoicing monthly"}</p><form method="post" action="${adminPath}/plans/${plan.id}/end">${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${hidden("revision", plan.revision)}<label>Reason for ${offer ? "withdrawing" : "cancelling"} this ${what}<input name="reason" maxlength="500" required></label><label class="check"><input type="checkbox" name="confirm" value="end" required><span>${offer ? "Withdraw this proposal. The student can no longer accept it and sees your reason." : "Stop invoicing this agreement from its next cycle. Invoices already issued are unchanged, and the student sees your reason."}</span></label><button class="secondary">${offer ? "Withdraw proposal" : "Cancel agreement"}</button></form></li>`;
    })
    .join("");
  return `<section class="admin-section" aria-labelledby="course-plans"><h2 id="course-plans">Course proposals and agreements</h2>${items ? `<ul class="portal-list">${items}</ul>` : "<p>No open proposals or monthly agreements.</p>"}</section>`;
}
function invoiceRow(i: AdminInvoiceRow, email = true) {
  const total = Number(i.totalCents),
    paid = Number(i.paidCents);
  const what = i.coaching
    ? `Coaching · ${periodLabel({ key: i.coaching.month, start: i.coaching.periodStart, end: i.coaching.periodEnd })}`
    : i.terms
      ? "Coaching package"
      : `${escape(i.firstLine ?? "Courses")}${i.lineCount > 1 ? ` and ${i.lineCount - 1} more` : ""}`;
  const payment = paymentLabel(i);
  // Status is always a word; the badge colour only repeats it. #856: an
  // overdue invoice says Overdue and by how long instead.
  const status =
    i.overdueDays !== null
      ? `${badge("Overdue")} ${daysOverdue(i.overdueDays)}`
      : `${badge(payment)}${i.voided || !email ? "" : ` ${deliveryLabel(i)}`}`;
  const number = shortInvoiceNumber(i.number ?? i.id);
  return `<tr><td data-label="Issued">${dayLabel(i.issuedOn)}</td><td data-label="Number"><a href="${adminPath}/${i.id}">${escape(number)}</a></td><td data-label="Student">${escape(i.student ?? "Name needed")}</td><td data-label="For">${what}</td><td data-label="Due">${i.dueOn ? dayLabel(i.dueOn) : "—"}</td><td data-label="Amount">${cad(total)}</td><td data-label="Balance">${i.voided ? "—" : cad(total - paid)}</td><td data-label="Status"><div class="invoice-status">${status}</div></td></tr>`;
}
// #854: what each view is called, and what it says when it is empty.
const VIEW_NAMES: Record<InvoiceView, [string, keyof InvoiceSummary, string]> =
  {
    all: ["All", "all", "No invoices have been issued yet."],
    unpaid: ["Unpaid", "unpaid", "No unpaid invoices."],
    overdue: ["Overdue", "overdue", "No overdue invoices."],
    "not-sent": ["Not sent", "notSent", "No invoices waiting to be sent."],
    paid: ["Paid", "paid", "No paid invoices."],
    void: ["Void", "void", "No voided invoices."],
  };
// #875 DELINV-03 (owner, 30 November 2026): what stays possible on a kept
// invoice once the student deleted their account.
const DELETED_ACCOUNT_NOTICE =
  "The student's account was deleted. This invoice is kept for the tax record: payments, refunds and voids can still be recorded, but it can't be emailed.";
// #910: the same notice while invoice email is not set up at all.
const DELETED_ACCOUNT_NOTICE_NO_EMAIL =
  "The student's account was deleted. This invoice is kept for the tax record: payments, refunds and voids can still be recorded.";
const DELETED_ACCOUNT_SEND =
  "The student's account was deleted, so this invoice can't be emailed. Nothing was sent.";
// #854 PAGE854-04: delivery as a timeline line.
const DELIVERY_EVENT = {
  not_sent: "Not sent",
  sending: "Sending",
  sent: "Sent by email",
  unconfirmed: "Delivery unconfirmed",
} as const;
/** #858: each email attempt with its address; older invoices have one line. */
function deliveryEvents(i: StoredInvoice, simulated: boolean) {
  if (simulated) return "<li>Delivery simulated; no email sent</li>";
  if (!i.deliveries?.length) return `<li>${DELIVERY_EVENT[i.delivery]}</li>`;
  return i.deliveries
    .map(
      (d) =>
        `<li>${dayLabel(d.on)} · ${
          d.outcome === "marked_sent"
            ? "Marked as sent; the student confirmed they received it"
            : `${d.again ? "Sent again" : "Emailed"} to ${escape(d.email!)} · ${
                d.outcome === "sent"
                  ? "Sent"
                  : d.outcome === "unconfirmed"
                    ? "Delivery unconfirmed"
                    : "Sending"
              }`
        }</li>`,
    )
    .join("");
}
// #883 REMIND-01/05/08: each payment reminder attempt as a timeline line.
const REMINDER_OUTCOME = {
  sent: "Sent",
  failed: "Failed, not sent",
  unconfirmed: "Delivery unconfirmed",
} as const;
function reminderEvents(reminders: InvoiceReminder[], sample: boolean) {
  return reminders
    .map(
      (r) =>
        `<li>${dayLabel(r.on)} · ${
          sample && r.outcome === "sent"
            ? "Reminder simulated; no email sent"
            : `Reminder emailed to ${escape(r.email)} · ${r.outcome ? REMINDER_OUTCOME[r.outcome] : "Sending"}`
        }</li>`,
    )
    .join("");
}
const TEST_EVENT = {
  receipt: "Test receipt",
  refund: "Test refund",
  failure: "Test payment failed",
  held: "Test event not applied",
} as const;
const eventLabel = (p: InvoicePaymentEvent) =>
  p.verification === "signed_test_event"
    ? TEST_EVENT[p.kind]
    : p.kind === "refund"
      ? "Refund"
      : "Payment received";
const issuedDay = (on: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(on) ? dayLabel(on) : on;

/**
 * #854 PAGE854-03: the one usual next step for this invoice, and the panel
 * that step needs, which then starts open.
 */
export function whatsNext(
  i: StoredInvoice,
  opts: {
    canEmail: boolean;
    emailOff?: boolean;
    otherMode?: boolean;
    deleted?: boolean;
  },
): { text: string; open: "send" | "payment" | null; download?: boolean } {
  const due = i.totalCents - i.paidCents,
    refunded = i.refundedCents ?? 0;
  if (i.voidReason !== null)
    return {
      text: `Voided: ${i.voidReason.replace(/[.!?]$/, "")}.`,
      open: null,
    };
  // #858 RESEND-01..03: an Unconfirmed send, or one stuck Sending, is sent
  // again or marked as sent once the student confirms it arrived.
  const resolvable =
    i.delivery === "unconfirmed" ||
    (i.delivery === "sending" && i.sendingStuck);
  if (resolvable)
    return {
      text: `${i.delivery === "unconfirmed" ? "Delivery unconfirmed" : `Sending didn’t finish within ${SENDING_LIMIT_MINUTES} minutes`}: ask the student whether it arrived. Mark it as sent if it did${opts.canEmail ? ", or send it again" : ""}.`,
      open: "send",
    };
  if (i.delivery === "sending")
    return {
      text: `Sending. If it doesn’t finish, you can send it again or mark it as sent ${SENDING_LIMIT_MINUTES} minutes after it started.`,
      open: null,
    };
  if (due <= 0) {
    if (refunded > 0)
      return {
        text: `${refunded === i.paidCents ? "Refunded in full" : "Partly refunded"}; nothing is due.`,
        open: null,
      };
    // #859: a reversed receipt didn't pay it.
    const last = (i.payments ?? [])
      .filter((p) => p.kind === "receipt" && !p.reversedOn)
      .at(-1);
    return {
      text: last ? `Paid in full on ${dayLabel(last.on)}.` : "Paid in full.",
      open: null,
    };
  }
  if (i.delivery === "not_sent" && opts.canEmail)
    return {
      text: `Not sent yet. Send it to ${i.document.billedTo}.`,
      open: "send",
    };
  const pay = "Record a payment when it arrives.";
  // #910 (owner, 1 December 2026): with no invoice email the administrator
  // downloads the PDF and sends it.
  if (i.delivery === "not_sent" && opts.emailOff && !i.overdueDays)
    return {
      text: `Download the PDF and send it to ${i.document.billedTo} yourself. ${pay}`,
      open: "payment",
      download: true,
    };
  // #856: only a sent invoice is ever overdue.
  if (i.overdueDays)
    return {
      text: `Overdue by ${i.overdueDays} ${i.overdueDays === 1 ? "day" : "days"}. ${pay}`,
      open: "payment",
    };
  if (i.delivery === "not_sent" && opts.deleted)
    return {
      text: `The student's account was deleted, so it can't be emailed. ${pay}`,
      open: "payment",
    };
  if (i.delivery === "not_sent")
    return {
      text: `${opts.otherMode ? `${i.document.sample ? "Sample invoices" : "Real invoices"} are not emailed on this service` : "No email on file"}; the student sees it under Invoices. ${pay}`,
      open: "payment",
    };
  return { text: pay, open: "payment" };
}

export function mountSimpleInvoiceRoutes(
  app: Express,
  store: SimpleInvoiceStore | undefined,
  options: {
    origin: string;
    secret: string;
    invoiceSender?: InvoiceSender;
    billingProfiles?: BillingProfileStore;
    /** #880: base64 characters an emailed PDF may use; tests lower it. */
    invoiceEmailAttachmentLimit?: number;
  },
) {
  const token = (res: Response) => res.locals.token as string;
  const protect = (res: Response) =>
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  const valid = (
    req: Request,
    res: Response,
    fields: string[] = [],
    queries: string[] = [],
  ) => {
    protect(res);
    const body = req.body;
    if (
      Object.keys(req.query).some((key) => !queries.includes(key)) ||
      (req.method === "POST" &&
        (!body ||
          typeof body !== "object" ||
          Array.isArray(body) ||
          Object.entries(body).some(
            ([key, value]) =>
              (typeof value !== "string" &&
                !(
                  key === "courses" &&
                  Array.isArray(value) &&
                  value.every((v) => typeof v === "string")
                )) ||
              (!["csrf", "operationId", "revision", ...fields].includes(key) &&
                !(
                  fields.includes("courses") &&
                  /^amount_[A-Za-z0-9-]+_[1-9][0-9]*$/.test(key)
                )),
          ) ||
          req.get("origin") !== options.origin ||
          !validCsrf(body.csrf, token(res), options.secret)))
    ) {
      res
        .status(403)
        .send(
          page(
            "Request not accepted",
            "<h1>Request not accepted</h1><p>Open the current invoice form and try again.</p>",
          ),
        );
      return false;
    }
    return true;
  };
  // FOLD-02 (#846): billing details are a form on My account. The old page
  // address still works for the coaching page's link and saved bookmarks.
  app.get("/account/billing", (req, res) => {
    if (!valid(req, res)) return;
    return res.redirect(303, "/account#billing");
  });
  app.post("/account/billing", async (req, res) => {
    if (!valid(req, res, ["name", "email", "company"])) return;
    const profiles = options.billingProfiles;
    if (!profiles) return error(res, "unavailable");
    const outcome = (kind: string) =>
      res.redirect(303, `/account?billing=${kind}#billing`);
    // #903 REQBILL-01: a blank company name or invoice email saves nothing.
    const result = await profiles.save(token(res), {
      name: req.body.name,
      email: req.body.email,
      company: req.body.company,
      revision: Number(req.body.revision),
    });
    if (
      result.kind === "ready" ||
      result.kind === "invalid" ||
      result.kind === "conflict"
    )
      return outcome(result.kind === "ready" ? "saved" : result.kind);
    return error(res, result.kind);
  });
  app.get(memberPath, async (req, res) => {
    if (!valid(req, res)) return;
    if (!store)
      return res.send(
        page(
          "Invoices",
          '<section class="invoice-workspace"><h1>Invoices</h1><p>Invoices are not set up here.</p><p><a href="/account">My account</a></p></section>',
        ),
      );
    const result = await store.overview(token(res));
    if (result.kind !== "ready") return error(res, result.kind);
    const profile = options.billingProfiles
      ? await options.billingProfiles.suggest(token(res))
      : { kind: "ready" as const, value: null };
    if (profile.kind !== "ready") return error(res, profile.kind);
    const anti = csrf(token(res), options.secret);
    const { plans, invoices } = result.value;
    const sample = invoices.some((i) => i.document.sample);
    return res.send(
      page(
        "Invoices",
        `<section class="invoice-workspace"><h1>Invoices</h1>${sample ? '<p class="small">Sample invoices are not payable.</p>' : ""}${invoices.length ? `<ul class="invoice-list">${invoices.map((i) => `<li><a href="${memberPath}/invoices/${i.id}">${invoiceLine(i, !options.invoiceSender)}</li>`).join("")}</ul>` : "<p>No invoices yet.</p>"}${plans.length ? `<h2>Course proposals</h2><p>Accepting a proposal creates an invoice; nothing is charged automatically. Cancel a monthly agreement before accepting a replacement.</p>${plans.map((plan) => `<article id="plan-${plan.id}"><h3>Course bundle</h3><p><a href="/courses/proposals/${plan.id}">Reopen this proposal after sign-in</a></p><p>${plan.terms.sample ? "SAMPLE · NOT PAYABLE" : "Prepared course offer"} · ${escape(plan.state)}</p><ul>${plan.terms.courses.map((c) => `<li>${escape(c.description)} · ${escape(c.id)} version ${c.version} · CAD ${(c.amountCents / 100).toFixed(2)}</li>`).join("")}</ul><p>${plan.terms.cadence === "one_time" ? "One-time invoice" : "Monthly invoices until cancelled"} · starts ${escape(plan.terms.startsOn)} · ${plan.terms.tax ? `${escape(plan.terms.tax.label)} ${taxRate(plan.terms.tax)}` : "tax"} CAD ${(plan.terms.taxCents / 100).toFixed(2)}</p><p><strong>${plan.terms.cadence === "monthly" ? "Total each month" : "Total"}: CAD ${(invoiceTotal(plan.terms) / 100).toFixed(2)}</strong></p><p>Invoice issuer: ${escape(plan.terms.issuer)}${plan.terms.tax ? ` · ${escape(plan.terms.tax.label)} registration number ${escape(plan.terms.tax.registration)}` : ""}</p><p class="invoice-instructions">${escape(plan.terms.instructions)}</p>${planEnded(plan)}${plan.state === "offered" && plan.terms.startsOn < result.value.today ? `<p role="status">Acceptance closed on ${escape(plan.terms.startsOn)}. A proposal can be accepted only until its start date, so this one can no longer be accepted and will not bill any past month. Ask your administrator for a new proposal if you still want these courses.</p>` : plan.state === "offered" && result.value.unavailable[plan.id] ? `<p role="status">This proposal can no longer be accepted: ${escape(result.value.unavailable[plan.id]!.join(", "))} ${result.value.unavailable[plan.id]!.length === 1 ? "is" : "are"} not currently offered. No invoice was created. Ask your administrator for a new proposal if you still want these courses.</p>` : plan.state === "offered" ? `<form method="post" action="${memberPath}/plans/${plan.id}/accept">${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${hidden("revision", plan.revision)}<label>Invoice recipient name<input name="name" maxlength="200" value="${escape(profile.value?.name ?? "")}" required></label><label>Invoice email<input type="email" name="email" maxlength="254" value="${escape(profile.value?.email ?? "")}" required></label><label>Company name (optional)<input name="company" maxlength="200" value="${escape(profile.value?.company ?? "")}"></label><label class="check"><input type="checkbox" name="confirm" value="accept" required><span>I accept these exact courses and ${plan.terms.cadence === "monthly" ? "monthly recurring invoices until I cancel" : "one-time billing terms"}. Issued financial invoices can be retained for accounting after learning-account deletion.</span></label><button>Accept courses and create invoice</button></form>` : plan.state === "active" ? `<form method="post" action="${memberPath}/plans/${plan.id}/cancel">${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${hidden("revision", plan.revision)}<label class="check"><input type="checkbox" name="confirm" value="cancel" required><span>Stop future invoices; retain already issued invoices.</span></label><button class="secondary">Cancel future billing</button></form>` : ""}</article>`).join("")}` : ""}<p><a href="/account">My account</a></p></section>`,
      ),
    );
  });
  app.get(adminPath, async (req, res) => {
    if (
      !valid(req, res, [], ["ownerId", "prepared", "status", "ended", "page"])
    )
      return;
    const selected = req.query.ownerId,
      prepared = req.query.prepared,
      ended = req.query.ended,
      status = req.query.status ?? "all",
      // #871 INVLIST-01: which 100 invoices of the view.
      pageText = req.query.page ?? "1",
      pageNumber = /^[1-9]\d{0,5}$/.test(String(pageText))
        ? Number(pageText)
        : 0;
    if (
      !pageNumber ||
      (selected !== undefined && !invoiceUuid(selected)) ||
      (prepared !== undefined &&
        (prepared !== "1" || selected === undefined)) ||
      (ended !== undefined &&
        ((ended !== "withdrawn" && ended !== "cancelled") ||
          selected === undefined)) ||
      !INVOICE_VIEWS.includes(status as InvoiceView)
    )
      return error(res, "invalid", undefined, true);
    // #910 NOEMAILUI-02: with no invoice email there is no Not sent view;
    // an old address to it shows All.
    const emailOn = Boolean(options.invoiceSender),
      view =
        !emailOn && status === "not-sent" ? "all" : (status as InvoiceView);
    if (!store) return error(res, "unavailable", undefined, true);
    const r = await store.adminOverview(token(res), selected, view, pageNumber);
    if (r.kind !== "ready") return error(res, r.kind, undefined, true);
    const anti = csrf(token(res), options.secret);
    const invoices = r.value.invoices
        .map((row) => invoiceRow(row, emailOn))
        .join(""),
      summary = r.value.summary;
    // Views and cards keep the chosen student.
    const href = (to: InvoiceView) =>
      `${adminPath}${
        selected
          ? `?ownerId=${selected}${to === "all" ? "" : `&amp;status=${to}`}`
          : to === "all"
            ? ""
            : `?status=${to}`
      }`;
    const card = (link: string, name: string, value: string, more = "") =>
      `<a href="${link}"><span>${name}</span> <strong>${value}</strong>${more}</a>`;
    // #856: the Outstanding card splits real money by how late it is.
    const aging = `<span class="invoice-aging">Not yet due ${cad(summary.notYetDueCents)}</span><span class="invoice-aging">1–30 days overdue ${cad(summary.overdue1to30Cents)}</span><span class="invoice-aging">Over 30 days overdue ${cad(summary.overdueOver30Cents)}</span>`;
    // #871 INVAGE-01: Outstanding is real money, as its aging lines are.
    const samples = summary.sampleOutstandingCents
      ? `<span class="invoice-aging">Samples, not money ${cad(summary.sampleOutstandingCents)}</span>`
      : "";
    const cards = `<section class="invoice-summary" aria-label="Summary">${card(href("unpaid"), "Outstanding", cad(summary.outstandingCents), aging + samples)}${card(href("unpaid"), "Unpaid", String(summary.unpaid))}${emailOn ? card(href("not-sent"), "Not sent", String(summary.notSent)) : ""}${card("/operator#awaiting-review", "Hours to review", String(summary.hoursToReview))}</section>`;
    // #871 INVLIST-01: 100 invoices a page, newest first, in the chosen view.
    const listed = Number(summary[VIEW_NAMES[view][1]]),
      pageHref = (n: number) => {
        const at = href(view);
        return n === 1
          ? at
          : `${at}${at.includes("?") ? "&amp;" : "?"}page=${n}`;
      },
      first = (pageNumber - 1) * INVOICE_PAGE;
    const pager =
      listed > INVOICE_PAGE
        ? `<nav class="invoice-pages" aria-label="Invoice pages"><p>${first < listed ? `Showing ${first + 1}–${Math.min(first + INVOICE_PAGE, listed)} of ${listed}` : `No invoices on page ${pageNumber}`}</p>${pageNumber > 1 ? `<a href="${pageHref(Math.min(pageNumber - 1, Math.ceil(listed / INVOICE_PAGE)))}">Newer invoices</a>` : ""}${first + INVOICE_PAGE < listed ? ` <a href="${pageHref(pageNumber + 1)}">Older invoices</a>` : ""}</nav>`
        : "";
    const views = `<nav class="invoice-views" aria-label="Invoice views">${INVOICE_VIEWS.filter(
      (v) => emailOn || v !== "not-sent",
    )
      .map(
        (v) =>
          `<a href="${href(v)}"${v === view ? ' aria-current="page"' : ""}>${VIEW_NAMES[v][0]} (${summary[VIEW_NAMES[v][1]]})</a>`,
      )
      .join("")}</nav>`;
    return res.send(
      page(
        "Invoices",
        `<section class="invoice-workspace portal-workspace">${adminMenuFor(res, "invoices")}<h1>Invoices</h1>${prepared ? '<p role="status">Proposal prepared. The student can now review and accept it under Invoices.</p>' : ""}${ended === "withdrawn" ? '<p role="status">Proposal withdrawn. The student can no longer accept it.</p>' : ended === "cancelled" ? '<p role="status">Agreement cancelled. No further monthly invoices will be issued; issued invoices are unchanged.</p>' : ""}${cards}${views}${
          invoices
            ? `<div class="table-scroll" tabindex="0" role="region" aria-label="Invoices"><table class="member-table stack-table invoice-list"><thead><tr><th scope="col">Issued</th><th scope="col">Number</th><th scope="col">Student</th><th scope="col">For</th><th scope="col">Due</th><th scope="col">Amount</th><th scope="col">Balance</th><th scope="col">Status</th></tr></thead><tbody>${invoices}</tbody></table></div>`
            : `<p role="status">${view === "all" && summary.void ? "No invoices other than voided ones. Voided invoices are under Void." : VIEW_NAMES[view][2]}</p>`
        }${pager}<details class="admin-details"${selected ? " open" : ""}><summary>More actions</summary><section class="admin-section" aria-labelledby="prepare-billing"><h2 id="prepare-billing">Prepare course billing</h2><p>Prepare courses for a registered student. No invoice is issued until the student accepts the exact terms.</p><form method="post" action="${adminPath}/plans">${hidden("csrf", anti)}${hidden("operationId", randomUUID())}<label for="invoice-owner">Student</label><select id="invoice-owner" name="ownerId" required>${r.value.members.map((m) => `<option value="${m.id}">${escape(m.displayName ?? "Name needed")}</option>`).join("")}</select><fieldset><legend>Courses</legend>${r.value.courses.map((c) => `<label class="check"><input type="checkbox" name="courses" value="${escape(JSON.stringify([c.id, c.version]))}"><span>${escape(c.title)} · ${escape(c.id)} version ${c.version}</span></label><label>Amount for ${escape(c.title)} (CAD)<input name="amount_${escape(c.id)}_${c.version}" inputmode="decimal" value="0.00"></label>`).join("")}</fieldset><label for="invoice-cadence">Billing</label><select id="invoice-cadence" name="cadence"><option value="one_time">One-time</option><option value="monthly">Recurring monthly</option></select><label>Starts on<input type="date" name="startsOn" required></label>${store.tax ? `<p>${escape(store.tax.label)} at ${taxRate(store.tax)} is added to each invoice from its course subtotal.</p>` : '<label>Configured tax amount per invoice (CAD)<input name="tax" inputmode="decimal" value="0.00" required></label>'}<button>Prepare course billing proposal</button></form></section>${openPlansSection(r.value.openPlans ?? [], anti)}<section class="admin-section" aria-labelledby="recurring-invoices"><h2 id="recurring-invoices">Recurring invoices</h2><form method="post" action="${adminPath}/due">${hidden("csrf", anti)}<button class="secondary">Generate due recurring invoices</button></form></section></details></section>`,
      ),
    );
  });
  for (const admin of [false, true]) {
    const base = admin ? adminPath : memberPath;
    app.get(`${base}/operations/:key`, async (req, res) => {
      if (!valid(req, res)) return;
      if (!store) return error(res, "unavailable", req.params.key, admin);
      const r = await store.inspect(token(res), req.params.key, admin);
      if (r.kind !== "ready") return error(res, r.kind, undefined, admin);
      return res.send(
        page(
          "Original invoice operation",
          `<h1>Original invoice operation</h1><p>This is the retained original result. It does not submit another invoice or payment. A missing receipt does not prove an earlier operation never committed.</p><pre>${escape(JSON.stringify(r.value.result, null, 2))}</pre><p><a href="${base}">Inspect current invoices</a></p>`,
        ),
      );
    });
    const path = admin ? `${base}/:id` : `${base}/invoices/:id`;
    app.get(path, async (req, res) => {
      if (!valid(req, res)) return;
      if (!store) return error(res, "unavailable", undefined, admin);
      const invoiceId = req.params.id;
      if (!invoiceUuid(invoiceId))
        return error(res, "invalid", undefined, admin);
      const r = await store.invoice(token(res), invoiceId, admin);
      if (r.kind !== "ready") return error(res, r.kind, undefined, admin);
      const i = r.value;
      if (!admin)
        return res.send(
          simpleInvoiceDocument(
            i.document,
            false,
            i.payments,
            i.service,
            "",
            `${memberPath}/invoices/${i.id}/pdf`,
          ),
        );
      const anti = csrf(token(res), options.secret),
        // WALK-04: offer only what the store would accept.
        due = i.totalCents - i.paidCents,
        live = i.voidReason === null,
        emailOff = !options.invoiceSender,
        // #892 LAUNCH-07: a sample from the demo site is never offered to a
        // real sender, nor a real invoice to the simulated one.
        otherMode =
          typeof store.sample === "boolean" &&
          store.sample !== Boolean(i.document.sample),
        // #875 DELINV-01/02: a deleted student's kept invoice is never emailed.
        deleted = !i.ownerId,
        canEmail =
          !emailOff &&
          !otherMode &&
          !deleted &&
          Boolean((i.document as { recipientEmail?: string }).recipientEmail),
        next = whatsNext(i, { canEmail, emailOff, otherMode, deleted }),
        fields = `${hidden("csrf", anti)}${hidden("revision", i.revision)}${hidden("operationId", randomUUID())}`,
        // #854 PAGE854-02: the bar is one row of links; each opens its panel
        // below the bar (CSS :target). The panel What's next suggests shows
        // until another is chosen. Every panel holds its unchanged form.
        panel = (
          id: "send" | "remind" | "payment" | "refund" | "void" | "reverse",
          title: string,
          body: string,
        ) =>
          `<section id="${id}" class="action-panel${next.open === id ? " suggested" : ""}" aria-labelledby="${id}-title"><h2 id="${id}-title">${title}</h2>${body}</section>`,
        link = (id: string, label: string) =>
          `<a class="action" href="#${id}">${label}</a>`,
        // #858 RESEND-01..03: Unconfirmed, or Sending for over 10 minutes.
        resolvable =
          i.delivery === "unconfirmed" ||
          (i.delivery === "sending" && Boolean(i.sendingStuck)),
        recipientEmail =
          (i.document as { recipientEmail?: string }).recipientEmail ?? "",
        send =
          live && resolvable
            ? panel(
                "send",
                "Send again or mark as sent",
                `${
                  canEmail
                    ? `<h3>Send again</h3><p>The student may get this invoice twice. The invoice keeps its own Bill To; only this email goes to the address below.</p><form method="post" action="${adminPath}/${i.id}/email">${fields}<label>Send to<input type="email" name="to" maxlength="320" autocomplete="off" value="${escape(i.billingEmail ?? recipientEmail)}" required></label><p class="small">The student’s current invoice email. Correct it if the first one was wrong; the address is listed on this invoice’s timeline.</p><label class="check"><input type="checkbox" name="confirm" value="send-again" required><span>Send this invoice again. The student may receive it twice.</span></label><button>Send again</button></form>`
                    : ""
                }<h3>Mark as sent</h3><p>Use this only when the student confirmed they received it. The invoice then counts as sent and can become overdue.</p><form method="post" action="${adminPath}/${i.id}/sent">${fields}<label class="check"><input type="checkbox" name="confirm" value="received" required><span>The student confirmed they received this invoice.</span></label><button class="secondary">Mark as sent</button></form>`,
              )
            : live && canEmail
              ? panel(
                  "send",
                  "Send the invoice",
                  `<form method="post" action="${adminPath}/${i.id}/email">${fields}<label class="check"><input type="checkbox" name="confirm" value="send" required><span>${i.document.sample ? "Simulate delivery only; no email will be sent." : "Send this individual invoice to its accepted billing recipient."}</span></label><button>${i.document.sample ? "Simulate invoice email" : "Send invoice email"}</button></form>`,
                )
              : "",
        // #883 REMIND-01/03/04/05: a sent invoice with a balance due gets a
        // reminder by hand, at most one sent every 7 days.
        reminders = i.reminders ?? [],
        remindable =
          canEmail &&
          reminderAllowed(i) &&
          !reminders.some((r) => r.outcome === null),
        nextReminder = remindable
          ? nextReminderOn(reminders, i.today ?? "")
          : null,
        reminderTo = i.billingEmail ?? recipientEmail,
        reminder = reminderEmail(i.document, i.totalCents, due, i.today ?? ""),
        remind =
          remindable && !nextReminder
            ? panel(
                "remind",
                "Send a payment reminder",
                `<p>Emails ${escape(reminderTo)}, the student’s current invoice email, a reminder of the balance due with the invoice PDF attached. The invoice’s delivery doesn’t change. At most one reminder is sent every 7 days.</p><div class="reminder-preview"><p><strong>Subject:</strong> ${escape(reminder.subject)}</p>${reminder.text
                  .split("\n\n")
                  .map((t) => `<p>${escape(t)}</p>`)
                  .join(
                    "",
                  )}</div><form method="post" action="${adminPath}/${i.id}/remind">${fields}<label class="check"><input type="checkbox" name="confirm" value="remind" required><span>${i.document.sample ? "Simulate the reminder only; no email will be sent." : `Send this reminder to ${escape(reminderTo)}.`}</span></label><button>Send reminder</button></form>`,
              )
            : "",
        reminderNote = nextReminder
          ? `<p class="reminder-next" role="status">A reminder was sent in the last 7 days. The next one can be sent from ${dayLabel(nextReminder)}.</p>`
          : "",
        payment =
          live && due > 0
            ? panel(
                "payment",
                "Record a payment",
                `<p>Balance still due: CAD ${(due / 100).toFixed(2)}. A receipt can't be more than this.</p><p>This is a manual record of an offline payment. The student can read the reference, so never enter card numbers, CVV or bank credentials.</p><form method="post" action="${adminPath}/${i.id}/payment">${fields}<label>Amount received (CAD)<input name="amount" inputmode="decimal" required></label><label>Received on<input type="date" name="receivedOn" required></label><label>Evidence reference<input name="evidence" maxlength="200" required></label><label class="check"><input type="checkbox" name="confirm" value="received" required><span>I verified these funds were received for this exact invoice.</span></label><button>Record offline payment</button></form>`,
              )
            : "",
        refund =
          i.paidCents - (i.refundedCents ?? 0) > 0
            ? panel(
                "refund",
                "Record a refund",
                `<p>Use this after the money has actually gone back. It moves no money, cancels no agreement and does not reopen the balance.</p><form method="post" action="${adminPath}/${i.id}/refund">${fields}<label>Amount refunded (CAD)<input name="amount" inputmode="decimal" required></label><label>Refunded on<input type="date" name="refundedOn" required></label><label>Evidence reference<input name="evidence" maxlength="200" required></label><label class="check"><input type="checkbox" name="confirm" value="refunded" required><span>I confirm this refund was sent for this exact invoice.</span></label><button>Record offline refund</button></form>`,
              )
            : "",
        voiding =
          live && i.paidCents === 0
            ? panel(
                "void",
                "Void this invoice",
                `<p>${i.document.coaching ? `Void the incorrect invoice, then <a href="/operator/coaching${i.ownerId ? `/${escape(i.ownerId)}?month=${escape(i.document.coaching.month)}` : ""}">return its coaching month for correction</a>. Paid or partially paid corrections are unavailable here and require financial review.` : "Void the incorrect invoice, then prepare a new proposal."} Issued details and recorded funds cannot be edited.</p><form method="post" action="${adminPath}/${i.id}/void">${fields}<label>Reason<input name="reason" maxlength="500" required></label><label class="check"><input type="checkbox" name="confirm" value="void" required><span>Void this unpaid invoice. This does not cancel its course agreement or refund any funds.</span></label><button class="secondary">Void unpaid invoice</button></form>`,
              )
            : "",
        // #859 PAYFIX-01: each staff-recorded receipt not yet reversed, while
        // reversing it leaves enough paid to cover what was refunded.
        reversible = (i.payments ?? []).filter(
          (p) =>
            p.id &&
            p.kind === "receipt" &&
            p.verification === "manual_unverified" &&
            !p.reversedOn &&
            i.paidCents - p.amountCents >= (i.refundedCents ?? 0),
        ),
        reversing = reversible.length
          ? panel(
              "reverse",
              "Reverse a payment recorded by mistake",
              `<p>Use this when a payment was recorded on the wrong invoice or for the wrong amount. It moves no money and is not a refund. The balance is due again, and the payment and its reversal both stay listed. The student sees the reversal; the reason is for staff only.</p>${reversible
                .map(
                  (p) =>
                    `<form method="post" action="${adminPath}/${i.id}/reverse">${fields}${hidden("paymentId", p.id!)}<p>${escape(dayLabel(p.on))} · ${cad(p.amountCents)} · ${p.evidence === null ? "No reference" : escape(p.evidence)}</p><label>Reason<input name="reason" maxlength="500" required></label><label class="check"><input type="checkbox" name="confirm" value="reverse" required><span>Reverse this ${cad(p.amountCents)} payment. No money moves; the balance is due again.</span></label><button class="secondary">Reverse this payment</button></form>`,
                )
                .join("")}`,
            )
          : "",
        more =
          refund || voiding || reversing
            ? `<details class="action-menu"><summary>More</summary><ul>${refund ? `<li>${link("refund", "Record refund")}</li>` : ""}${reversing ? `<li>${link("reverse", "Reverse a payment")}</li>` : ""}${voiding ? `<li>${link("void", "Void")}</li>` : ""}</ul></details>`
            : "",
        state = i.overdueDays
          ? "Overdue"
          : paymentLabel({ ...i, voided: !live }),
        simulated = i.document.sample && i.delivery === "sent",
        // The page keeps a short Unconfirmed word; What's next carries the
        // warning in full.
        header = `<div class="invoice-header"><h1>Invoice ${escape(shortInvoiceNumber(i.document.number))}</h1><p class="invoice-state">${badge(state)}${live && !emailOff ? ` <span class="invoice-delivery${i.delivery === "unconfirmed" ? " warning" : ""}">${i.delivery === "unconfirmed" ? "Unconfirmed" : deliveryLabel({ delivery: i.delivery, sample: i.document.sample })}</span>` : ""}</p><p class="invoice-due">${i.document.dueOn ? `Due ${dayLabel(i.document.dueOn)}` : "No due date"}</p></div>`,
        actions =
          send || remind || payment || more
            ? `<div class="invoice-actions" role="group" aria-label="Invoice actions">${send ? link("send", resolvable ? "Send again or mark sent" : "Send") : ""}${remind ? link("remind", "Send reminder") : ""}${payment ? link("payment", "Record payment") : ""}${more}</div>${reminderNote}`
            : reminderNote,
        panels =
          send || remind || payment || more
            ? `<div class="action-panels">${send}${remind}${payment}${refund}${reversing}${voiding}</div>`
            : "",
        whats = `<section class="whats-next" aria-labelledby="whats-next"><h2 id="whats-next">What’s next</h2><p>${escape(next.text)}</p>${next.download ? `<a class="button secondary" href="${adminPath}/${i.id}/pdf" download>Download PDF</a> ` : ""}${next.open === "send" ? `<a class="button" href="#send">${resolvable ? "Send again or mark sent" : "Send"}</a>` : next.open === "payment" ? '<a class="button" href="#payment">Record payment</a>' : ""}</section>`,
        // PAGE854-04: only what the page already loads; delivery has no date.
        timeline = `<section class="invoice-timeline" aria-labelledby="invoice-timeline"><h2 id="invoice-timeline">Timeline</h2><ol><li>Issued ${escape(issuedDay(i.document.issuedOn))}</li>${emailOff ? "" : deliveryEvents(i, simulated) + reminderEvents(i.reminders ?? [], Boolean(i.document.sample))}${(i.payments ?? []).map((p) => `<li>${dayLabel(p.on)} · ${eventLabel(p)} · ${cad(p.amountCents)}</li>${p.reversedOn ? `<li>${dayLabel(p.reversedOn)} · Payment reversed · ${cad(p.amountCents)} · Reason: ${escape(p.reverseReason ?? "")}</li>` : ""}`).join("")}${live ? "" : `<li>Voided: ${escape(i.voidReason!)}</li>`}</ol></section>`;
      // #877 PDFDL-01: the same invoice as a server-built PDF.
      const download = downloadPdf(`${adminPath}/${i.id}/pdf`);
      const html = simpleInvoiceDocument(
        i.document,
        true,
        i.payments,
        i.service,
        `${adminMenuFor(res, "invoices")}${header}${deleted ? `<p role="status" class="invoice-deleted-account">${emailOff ? DELETED_ACCOUNT_NOTICE_NO_EMAIL : DELETED_ACCOUNT_NOTICE}</p>` : ""}${download}${actions}${whats}${panels}`,
      ).replace(
        '<aside class="invoice-controls">',
        `${timeline}<aside class="invoice-controls">`,
      );
      return res.send(html);
    });
  }
  // #877 PDFDL-01/04/05: an administrator downloads the invoice as a PDF.
  // The store refuses every other caller before looking the invoice up, so
  // they get one answer whether or not it exists. Never cached.
  // #878 SPDF-01/02/04: a student downloads the same PDF of their own
  // invoice. The store reads only the caller's own invoices, so another
  // student's invoice is "not found" exactly like a made-up one.
  for (const admin of [false, true]) {
    const path = admin
      ? `${adminPath}/:id/pdf`
      : `${memberPath}/invoices/:id/pdf`;
    app.get(path, async (req, res) => {
      if (!valid(req, res)) return;
      if (!store) return error(res, "unavailable", undefined, admin);
      const invoiceId = req.params.id;
      if (!invoiceUuid(invoiceId))
        return error(res, "invalid", undefined, admin);
      const r = await store.invoice(token(res), invoiceId, admin);
      if (r.kind !== "ready") return error(res, r.kind, undefined, admin);
      const pdf = await invoicePdf(
        r.value.document,
        r.value.payments,
        r.value.service,
      );
      return res
        .set({
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${invoicePdfFilename(r.value.document.number)}"`,
        })
        .send(pdf);
    });
  }
  app.post(`${memberPath}/plans/:id/accept`, async (req, res) => {
    if (!valid(req, res, ["confirm", "name", "email", "company"])) return;
    if (!store) return error(res, "unavailable");
    if (req.body.confirm !== "accept") return error(res, "invalid");
    const r = await store.accept(token(res), {
      planId: req.params.id,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
      name: req.body.name,
      email: req.body.email,
      company: req.body.company,
    });
    return r.kind === "ready"
      ? res.redirect(303, `${memberPath}/invoices/${r.value.invoiceId}`)
      : error(res, r.kind, req.body.operationId);
  });
  app.post(`${memberPath}/plans/:id/cancel`, async (req, res) => {
    if (!valid(req, res, ["confirm"])) return;
    if (!store) return error(res, "unavailable");
    if (req.body.confirm !== "cancel") return error(res, "invalid");
    const r = await store.cancel(token(res), {
      planId: req.params.id,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
    });
    return r.kind === "ready"
      ? res.redirect(303, memberPath)
      : error(res, r.kind, req.body.operationId);
  });
  app.post(`${adminPath}/plans`, async (req, res) => {
    const fields = ["ownerId", "courses", "cadence", "startsOn"];
    // ISSUER-02: a typed tax is refused when the server computes HST.
    if (!valid(req, res, store?.tax ? fields : [...fields, "tax"])) return;
    if (!store) return error(res, "unavailable", undefined, true);
    try {
      const selected = Array.isArray(req.body.courses)
        ? req.body.courses
        : [req.body.courses];
      const courses = selected.map((v: unknown) => {
        if (typeof v !== "string") throw Error();
        const [id, version] = JSON.parse(v);
        if (typeof id !== "string" || !Number.isSafeInteger(version))
          throw Error();
        const amountCents = parseInvoiceMoney(
          req.body[`amount_${id}_${version}`],
        );
        if (amountCents === null) throw Error();
        return { id, version, amountCents };
      });
      const taxCents = store.tax ? undefined : parseInvoiceMoney(req.body.tax);
      if (taxCents === null) throw Error();
      const r = await store.propose(token(res), {
        ownerId: req.body.ownerId,
        operationId: req.body.operationId,
        courses,
        cadence: req.body.cadence,
        startsOn: req.body.startsOn,
        ...(taxCents === undefined ? {} : { taxCents }),
      });
      return r.kind === "ready"
        ? res.redirect(
            303,
            `${adminPath}?ownerId=${encodeURIComponent(req.body.ownerId)}&prepared=1`,
          )
        : error(res, r.kind, req.body.operationId, true);
    } catch {
      return error(res, "invalid", undefined, true);
    }
  });
  // #869 PLANADMIN-01/03: withdraw an offer or cancel a monthly agreement.
  app.post(`${adminPath}/plans/:id/end`, async (req, res) => {
    if (!valid(req, res, ["confirm", "reason"])) return;
    if (!store) return error(res, "unavailable", undefined, true);
    if (req.body.confirm !== "end")
      return error(res, "invalid", undefined, true);
    const r = await store.endPlan(token(res), {
      planId: req.params.id,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
      reason: req.body.reason,
    });
    return r.kind === "ready"
      ? res.redirect(
          303,
          `${adminPath}?ownerId=${r.value.ownerId}&ended=${r.value.state}#course-plans`,
        )
      : error(res, r.kind, req.body.operationId, true);
  });
  app.post(`${adminPath}/due`, async (req, res) => {
    if (!valid(req, res)) return;
    if (!store) return error(res, "unavailable", undefined, true);
    const r = await store.generateDue(token(res));
    return r.kind === "ready"
      ? res.redirect(303, adminPath)
      : error(res, r.kind, undefined, true);
  });
  app.post(`${adminPath}/:id/payment`, async (req, res) => {
    if (!valid(req, res, ["confirm", "amount", "receivedOn", "evidence"]))
      return;
    if (!store) return error(res, "unavailable", undefined, true);
    const amount = parseInvoiceMoney(req.body.amount);
    if (req.body.confirm !== "received" || amount === null)
      return error(res, "invalid", undefined, true);
    const r = await store.pay(token(res), {
      invoiceId: req.params.id,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
      amountCents: amount,
      receivedOn: req.body.receivedOn,
      evidence: String(req.body.evidence ?? "").trim(),
    });
    return r.kind === "ready"
      ? res.redirect(303, `${adminPath}/${req.params.id}`)
      : error(res, r.kind, req.body.operationId, true);
  });
  app.post(`${adminPath}/:id/refund`, async (req, res) => {
    if (!valid(req, res, ["confirm", "amount", "refundedOn", "evidence"]))
      return;
    if (!store) return error(res, "unavailable", undefined, true);
    const amount = parseInvoiceMoney(req.body.amount);
    if (req.body.confirm !== "refunded" || amount === null)
      return error(res, "invalid", undefined, true);
    const r = await store.refund(token(res), {
      invoiceId: req.params.id,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
      amountCents: amount,
      refundedOn: req.body.refundedOn,
      evidence: String(req.body.evidence ?? "").trim(),
    });
    return r.kind === "ready"
      ? res.redirect(303, `${adminPath}/${req.params.id}`)
      : error(res, r.kind, req.body.operationId, true);
  });
  // #859 PAYFIX-01: reverse a staff-recorded receipt that was a mistake.
  app.post(`${adminPath}/:id/reverse`, async (req, res) => {
    if (!valid(req, res, ["confirm", "reason", "paymentId"])) return;
    if (!store) return error(res, "unavailable", undefined, true);
    if (req.body.confirm !== "reverse")
      return error(res, "invalid", undefined, true);
    const r = await store.reversePayment(token(res), {
      invoiceId: req.params.id,
      paymentId: req.body.paymentId,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
      reason: req.body.reason,
    });
    return r.kind === "ready"
      ? res.redirect(303, `${adminPath}/${req.params.id}`)
      : error(res, r.kind, req.body.operationId, true);
  });
  app.post(`${adminPath}/:id/void`, async (req, res) => {
    if (!valid(req, res, ["confirm", "reason"])) return;
    if (!store) return error(res, "unavailable", undefined, true);
    if (req.body.confirm !== "void")
      return error(res, "invalid", undefined, true);
    const r = await store.voidInvoice(token(res), {
      invoiceId: req.params.id,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
      reason: req.body.reason,
    });
    return r.kind === "ready"
      ? res.redirect(303, `${adminPath}/${req.params.id}`)
      : error(res, r.kind, req.body.operationId, true);
  });
  app.post(`${adminPath}/:id/email`, async (req, res) => {
    if (!valid(req, res, ["confirm", "to"])) return;
    if (!store || !options.invoiceSender)
      return error(res, "unavailable", undefined, true);
    // #858 RESEND-01: Send again names the address; a first send doesn't.
    const again = req.body.confirm === "send-again";
    if (
      !(again || req.body.confirm === "send") ||
      again !== (req.body.to !== undefined)
    )
      return error(res, "invalid", undefined, true);
    // #880 MAILPDF-01/04: build the Download PDF first; one too large to
    // email is refused before the invoice is claimed, so nothing changes.
    const read = await store.invoice(token(res), req.params.id, true);
    if (read.kind !== "ready") return error(res, read.kind, undefined, true);
    // #875 DELINV-02: a deleted student's kept invoice is never emailed.
    if (!read.value.ownerId)
      return res
        .status(409)
        .send(
          page(
            "Invoice email not sent",
            `<h1>Invoice email not sent</h1><p role="alert">${DELETED_ACCOUNT_SEND}</p><p><a href="${adminPath}/${escape(req.params.id)}">Back to the invoice</a></p>`,
          ),
        );
    const content = await invoicePdf(
      read.value.document,
      read.value.payments,
      read.value.service,
    );
    if (
      base64Length(content.length) >
      (options.invoiceEmailAttachmentLimit ?? EMAIL_ATTACHMENT_LIMIT)
    )
      return res
        .status(413)
        .send(
          page(
            "Invoice email not sent",
            `<h1>Invoice email not sent</h1><p role="alert">This invoice’s PDF is too large to attach to an email. Nothing was sent. Download the PDF from the invoice page and send it another way.</p><p><a href="${adminPath}/${escape(req.params.id)}">Back to the invoice</a></p>`,
          ),
        );
    const r = await store.claimEmail(token(res), {
      invoiceId: req.params.id,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
      ...(again ? { to: req.body.to } : {}),
    });
    if (r.kind !== "ready")
      return error(res, r.kind, req.body.operationId, true);
    if (!r.value.send)
      return res.redirect(303, `${adminPath}/${req.params.id}`);
    let sent = false;
    try {
      const document = r.value.invoice.document as SimpleInvoiceDocument & {
        recipientEmail: string;
      };
      await options.invoiceSender.send(
        again ? r.value.to : document.recipientEmail,
        document,
        `${options.origin}${memberPath}/invoices/${r.value.invoice.id}`,
        { name: invoicePdfFilename(document.number), content },
      );
      sent = true;
    } catch {
      /* An uncertain email must not be automatically sent again. */
    }
    const done = await store.finishEmail(
      token(res),
      req.params.id,
      req.body.operationId,
      sent,
    );
    return done.kind === "ready"
      ? res.redirect(303, `${adminPath}/${req.params.id}`)
      : error(res, done.kind, req.body.operationId, true);
  });
  // #883 REMIND-01..08: an administrator sends a payment reminder by hand.
  app.post(`${adminPath}/:id/remind`, async (req, res) => {
    if (!valid(req, res, ["confirm"])) return;
    if (!store || !options.invoiceSender)
      return error(res, "unavailable", undefined, true);
    if (req.body.confirm !== "remind")
      return error(res, "invalid", undefined, true);
    // #880: the same PDF as the invoice email; one too large is refused
    // before anything is recorded.
    const read = await store.invoice(token(res), req.params.id, true);
    if (read.kind !== "ready") return error(res, read.kind, undefined, true);
    const content = await invoicePdf(
      read.value.document,
      read.value.payments,
      read.value.service,
    );
    if (
      base64Length(content.length) >
      (options.invoiceEmailAttachmentLimit ?? EMAIL_ATTACHMENT_LIMIT)
    )
      return res
        .status(413)
        .send(
          page(
            "Reminder not sent",
            `<h1>Reminder not sent</h1><p role="alert">This invoice’s PDF is too large to attach to an email. Nothing was sent. Download the PDF from the invoice page and send it another way.</p><p><a href="${adminPath}/${escape(req.params.id)}">Back to the invoice</a></p>`,
          ),
        );
    const r = await store.claimReminder(token(res), {
      invoiceId: req.params.id,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
    });
    if (r.kind !== "ready")
      return error(res, r.kind, req.body.operationId, true);
    if (!r.value.send)
      return res.redirect(303, `${adminPath}/${req.params.id}`);
    const invoice = r.value.invoice;
    let outcome: "sent" | "failed" | "unconfirmed" = "sent";
    try {
      await options.invoiceSender.send(
        r.value.to,
        invoice.document,
        `${options.origin}${memberPath}/invoices/${invoice.id}`,
        { name: invoicePdfFilename(invoice.document.number), content },
        reminderEmail(
          invoice.document,
          invoice.totalCents,
          invoice.totalCents - invoice.paidCents,
          r.value.today,
        ),
      );
    } catch (failure) {
      // REMIND-05: refused by the email service, or not known either way.
      outcome = (failure as { notSent?: boolean } | null)?.notSent
        ? "failed"
        : "unconfirmed";
    }
    const done = await store.finishReminder(
      token(res),
      req.params.id,
      req.body.operationId,
      outcome,
    );
    return done.kind === "ready"
      ? res.redirect(303, `${adminPath}/${req.params.id}`)
      : error(res, done.kind, req.body.operationId, true);
  });
  // #858 RESEND-02/03: the student confirmed an Unconfirmed invoice arrived.
  app.post(`${adminPath}/:id/sent`, async (req, res) => {
    if (!valid(req, res, ["confirm"])) return;
    if (!store) return error(res, "unavailable", undefined, true);
    if (req.body.confirm !== "received")
      return error(res, "invalid", undefined, true);
    const r = await store.markSent(token(res), {
      invoiceId: req.params.id,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
    });
    return r.kind === "ready"
      ? res.redirect(303, `${adminPath}/${req.params.id}`)
      : error(res, r.kind, req.body.operationId, true);
  });
}
