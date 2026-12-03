import { invoiceLineFields, postedLine } from "./invoice-line-fields.ts";
import type {
  StudentAccountRefusal,
  StudentAccounts,
  StudentAccountStatus,
} from "./student-accounts.ts";
import type { BillingProfileStore } from "./billing-profile.ts";
import { createHash, randomUUID } from "node:crypto";
import type { Express, Request, Response } from "express";
import { csrf, validCsrf } from "./session.ts";
import { page, escape } from "./views.ts";
import { hostingText } from "./hosting-presentation.ts";
import {
  adminMenuFor,
  administrationLink,
  shortInvoiceNumber,
  ADMINISTRATION_ENDED_TITLE,
  administrationEndedText,
} from "./administration-presentation.ts";
import { coachAssignmentCard } from "./account-role-admin-routes.ts";
import type { AccountRoleAdmin } from "./account-role-admin.ts";
import type {
  AdministratorConsole,
  AdministratorEntry,
} from "./administrator-entry.ts";
import {
  coachingDashboardSection,
  DASHBOARD_SORTS,
  type DashboardSort,
  hours,
} from "./coaching-dashboard-views.ts";
import {
  parseInvoiceMoney,
  salesTaxCents,
  taxRate,
} from "./simple-invoice-values.ts";
import {
  coachingPeriodKey,
  coachingSubtotal,
  coachingDuration,
  parseCoachingDuration,
  addDays,
  dayLabel,
  monthNav,
  periodLabel,
  scheduleLabel,
  rangeLabel,
  coachingLineDetail,
  type BillingSchedule,
  type CoachingRate,
} from "./coaching-values.ts";
import {
  adminTermsInvoiceSection,
  adminTermsSection,
  memberTermsSection,
  NO_CANCELLATION,
  parseCoachingTerms,
  renewalsSection,
  TERMS_FIELDS,
  TERMS_BOUNDS,
  type CoachingTermsStore,
} from "./coaching-terms.ts";
import {
  adminAgreedSection,
  AGREED_FIELDS,
  memberAgreedSection,
  parseAgreedChange,
  type CoachingAgreedChangesStore,
} from "./coaching-agreed-changes.ts";
import { paymentTermsSelect, postedTerms } from "./simple-invoice-views.ts";
import {
  needsAttention,
  type CoachingHoursOverride,
  type InvoiceFailure,
  type SavedCoachingMonth,
  type SimpleInvoiceStore,
  type StudentBilling,
} from "./simple-invoice-store.ts";

const memberPath = "/account/coaching",
  adminPath = "/operator/coaching";
const hidden = (name: string, value: string | number) =>
  `<input type="hidden" name="${name}" value="${escape(String(value))}">`;
const money = (cents: number) => `CAD ${(cents / 100).toFixed(2)}`;
/** #865 STUNOTE-05: a refusal in the student's words, back to the same period. */
function studentRefusal(kind: InvoiceFailure["kind"]) {
  return kind === "unavailable"
    ? "We couldn’t confirm whether this went through. Open the period again to check it before you try again."
    : kind === "conflict"
      ? "This page was out of date, or the period changed since you opened it. Open the period again, check its hours and status, and try again."
      : kind === "denied"
        ? "Your session has ended or this page wasn’t opened from your account. Sign in again, then open the period."
        : kind === "not-found"
          ? "This period isn’t open for hours. Choose the period again from Coaching."
          : "Nothing was changed. Enter whole hours, and minutes from 0 to 59, then try again.";
}
function failure(
  res: Response,
  kind: InvoiceFailure["kind"],
  admin: boolean,
  key?: string,
  detail?: string,
  month?: unknown,
) {
  const back =
    !admin && typeof month === "string" && coachingPeriodKey(month)
      ? `${memberPath}?month=${encodeURIComponent(month)}`
      : admin
        ? adminPath
        : memberPath;
  return res
    .status(
      {
        denied: 403,
        invalid: 422,
        conflict: 409,
        unavailable: 503,
        "not-found": 404,
      }[kind],
    )
    .send(
      page(
        "Coaching request not confirmed",
        `<h1>Coaching request not confirmed</h1><p role="alert">${!admin ? (detail ?? studentRefusal(kind)) : kind === "unavailable" ? "The outcome is uncertain. Inspect the original operation before another action." : kind === "conflict" ? "This form is out of date or the current state does not allow this action. Reopen the period and review its rate and invoice status." : (detail ?? (kind === "denied" ? `${ADMINISTRATION_ENDED_TITLE}. ${administrationEndedText}` : "The request was not accepted. Check the period, whole hours and minutes, recipient and explicit amounts using the current form."))}</p>${admin && key ? `<p><a href="/operator/invoices/operations/${escape(key)}">Inspect original operation</a></p>` : ""}<p><a href="${back}">Return to coaching hours</a></p>`,
      ),
    );
}
/** #921 ADMINBILL-01: the student's billing details on their admin page. */
export function studentBillingSection(
  billing: StudentBilling | null,
  form: { action: string; fields: string } | null,
) {
  const shown = billing
    ? `<dl><dt>Invoice recipient</dt><dd>${escape(billing.name)}</dd><dt>Company name</dt><dd>${billing.company ? escape(billing.company) : "None saved"}</dd><dt>Invoice email</dt><dd>${escape(billing.email)}</dd></dl>`
    : "<p>The student hasn’t saved billing details yet.</p>";
  return `<section class="portal-card" aria-labelledby="billing-details"><h2 id="billing-details">Billing details</h2>${shown}${
    form
      ? `<details><summary>Edit billing details</summary><p>These apply to the student’s next invoices and to periods they haven’t requested yet, as if they saved them on My account. Issued invoices keep their recipient. Change history lists which fields you changed.</p><form method="post" action="${form.action}">${form.fields}<label>Invoice recipient<input name="name" maxlength="200" autocomplete="off" value="${escape(billing?.name ?? "")}" required></label><label>Company name<input name="company" maxlength="200" autocomplete="off" value="${escape(billing?.company ?? "")}" required></label><label>Invoice email<input type="email" name="email" maxlength="320" autocomplete="off" value="${escape(billing?.email ?? "")}" required></label><button>Save billing details</button></form></details>`
      : ""
  }</section>`;
}
/** #904 ITEM-05: why an edited invoice line was refused. */
const LINE_REFUSED =
  "The invoice was not issued. The billing item is one line of 1 to 100 characters and the line description one line of 1 to 200.";
/** #903: what a student must add before requesting a coaching invoice. */
const REQUEST_NEEDS =
  "Add your company name and invoice email under Billing details on My account, then request the invoice.";
/** WALK44-01: an administrator opened a student reference no account has now. */
function studentGonePage(menu: string) {
  return page(
    "Student account not found",
    `<section class="invoice-workspace portal-workspace">${menu}<h1>Student account not found</h1><p role="alert">No student account has this reference now. If the student deleted their account, their coaching terms, hours and allowances were removed with it.</p><p>Invoices already issued to a deleted account are kept for the tax record and stay listed under Invoices, without a link to the account.</p>${ALL_STUDENTS}</section>`,
  );
}
// BACK-01 (#850): the one way back from a student's page; the menu has the rest.
const ALL_STUDENTS =
  '<p class="back-link"><a href="/operator">All students</a></p>';
/**
 * SEAM-01 (#850): the student's coaches, folded on their page. The form and
 * its POST are the ones the old Coaches page used.
 */
function coachesDetails(
  result: Awaited<ReturnType<AccountRoleAdmin["learnerCoaches"]>>,
  ownerId: string,
  anti: string,
  saved: boolean,
) {
  const names =
    result.kind !== "ready"
      ? "unavailable"
      : result.value.coaches
          .filter((c) => result.value.assigned.includes(c.emailHash))
          .map((c) => escape(c.label))
          .join(", ") || "none";
  // SAVED852-01: after a save the section opens with its confirmation.
  return `<details class="coaching-details" id="student-coaches"${saved ? " open" : ""}><summary>Coaches: ${names}</summary>${saved ? '<p class="notice" role="status">Coaches saved.</p>' : ""}${coachAssignmentCard(result, ownerId, anti, "coaching")}</details>`;
}
/** SEAM-01 (#850): course enrollments, bundles and course invoices, folded. */
function coursesDetails(
  chosen: NonNullable<AdministratorConsole["selected"]>,
  ownerId: string,
  /** #910: invoice email is set up; otherwise invoices carry no Sent word. */
  email = true,
) {
  const count = (n: number, one: string) =>
    n ? [`${n} ${one}${n === 1 ? "" : "s"}`] : [];
  const group = (title: string, items: string[]) =>
    items.length
      ? `<h3>${title}</h3><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`
      : "";
  const records =
    group(
      "Enrollments",
      chosen.enrollments.map((e) => `${escape(e.title)} · ${escape(e.id)}`),
    ) +
    group(
      "Course bundles",
      chosen.plans.map((p) => `Course bundle · ${escape(p.state)}`),
    ) +
    group(
      "Invoices",
      chosen.invoices.map(
        (i) =>
          `<a href="/operator/invoices/${escape(i.id)}">${escape(shortInvoiceNumber(i.number))}</a> · ${money(Number(i.totalCents))}${email ? ` · ${i.delivery === "sent" ? "Sent" : "Not sent"}` : ""}`,
      ),
    );
  const summary =
    [
      ...count(chosen.enrollments.length, "enrollment"),
      ...count(chosen.plans.length, "bundle"),
      ...count(chosen.invoices.length, "invoice"),
    ].join(", ") || "none";
  return `<details class="coaching-details" id="student-courses"><summary>Courses: ${summary}</summary>${records || "<p>No course enrollment, bundle or course invoice yet.</p>"}<p><a href="/operator/invoices?ownerId=${escape(ownerId)}">Prepare course billing for this student</a></p></details>`;
}
/** HOURTABLE-01/02: saved periods with hours, amount, readable status and invoice. */
// #844 TABLE-01: the explicit roles keep this a table for assistive technology
// when a phone lays each row out as a block.
/** A saved month's state as members and administrators read it. */
export function coachingStatus(m: {
  state: string;
  returned?: boolean;
  totalCents?: string | number | null;
  paidCents?: string | number | null;
  refundedCents?: string | number | null;
  voided?: boolean | null;
  /** #863 STUDUE-02/03: once sent, the due date, and whether it has passed. */
  dueOn?: string | null;
  overdue?: boolean | null;
}) {
  const total = m.totalCents == null ? null : Number(m.totalCents);
  const paid = Number(m.paidCents ?? 0),
    refunded = Number(m.refundedCents ?? 0);
  if (m.state === "invoiced")
    return m.voided
      ? "Void"
      : total === null
        ? "Invoiced"
        : refunded > 0
          ? refunded === paid
            ? "Invoiced · Refunded"
            : "Invoiced · Partly refunded"
          : paid >= total
            ? "Invoiced · Paid"
            : `Invoiced · ${m.overdue ? "Overdue · " : ""}${money(total - paid)} due${m.dueOn ? ` ${dayLabel(m.dueOn)}` : ""}`;
  if (m.state === "submitted") return "Awaiting review";
  return m.returned ? "Returned for correction" : "Draft";
}

const changedOn = (at: Date) =>
  at.toLocaleDateString("en-CA", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "America/Toronto",
  });
/**
 * #838 ONEPAGE-01: what the saved draft holds, so a request posted with the
 * same values is requested as it is. It only decides whether to save first;
 * the request always uses the stored draft.
 */
function draftPrint(
  minutes: number,
  name: string,
  email: string,
  company: string,
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        minutes,
        name,
        email.trim().toLowerCase(),
        company.trim(),
      ]),
    )
    .digest("hex");
}
// #844 STUDENT-01: the student's own four steps; the rate is not one of them.
const STEPS = ["Save hours", "Request invoice", "Review", "Invoice issued"];
/**
 * #836 NEXTSTEP-01/02: where the student's month stands and the one thing
 * to do next. It reads the same entry and rate as the forms; it decides
 * nothing the store does not.
 */
function studentNextStep(s: {
  e: {
    minutes: number;
    email: string;
    state: string;
    returnReason?: string | null;
    invoiceId?: string | null;
  } | null;
  rate: { cents: number } | null;
  amount: number | null;
  label: string;
  unit: string;
  periodEnd: string | null;
  /** #865 STUNOTE-03: the period's invoice is void and not yet returned. */
  voided?: boolean;
  /** #865 STUNOTE-04: the recall form for a request awaiting review. */
  recall?: string;
}) {
  const { e, rate, amount, label } = s,
    hours = e ? coachingDuration(e.minutes) : "";
  const button = (href: string, text: string) =>
    `<a class="button" href="${href}">${text}</a>`;
  let step: number,
    status: string,
    message: string,
    action = "";
  if (!e) {
    [step, status] = [0, "Nothing saved yet"];
    message = rate
      ? `Enter your coaching hours for ${label} below, then choose Save and request invoice.`
      : `Enter your coaching hours for ${label} below and save them. Your hourly rate isn't set yet; ask an administrator to set it, then request the invoice here.`;
  } else if (e.state === "submitted") {
    [step, status] = [2, "Awaiting review"];
    message = `Your invoice request is with your administrator for review. The invoice appears here once it is issued; nothing is charged on this site.${s.periodEnd ? ` The invoice can be issued after this ${s.unit} ends on ${dayLabel(s.periodEnd)}.` : ""} Found a mistake? Recall the request to correct your hours, then request the invoice again. You can recall it until your administrator reviews it.`;
    action = s.recall ?? "";
  } else if (e.state === "invoiced" && s.voided) {
    // #865 STUNOTE-03: a void invoice is never shown as issued.
    [step, status] = [2, "Invoice void"];
    message = `Your administrator voided the invoice for this ${s.unit}, so nothing is due on it. They will return the hours to you for correction or tell you what happens next.`;
    if (e.invoiceId)
      action = button(
        `/account/purchases/invoices/${escape(e.invoiceId)}`,
        "View void invoice",
      );
  } else if (e.state === "invoiced") {
    [step, status] = [3, "Invoice issued"];
    message = "Your invoice has been issued.";
    if (e.invoiceId)
      action = button(
        `/account/purchases/invoices/${escape(e.invoiceId)}`,
        "View invoice",
      );
  } else if (e.returnReason) {
    [step, status] = [0, "Returned for correction"];
    message = `Your administrator returned these hours: ${escape(e.returnReason)}. Correct them below and choose Save and request invoice.`;
  } else if (!rate) {
    [step, status] = [1, "Draft, not sent yet"];
    message = `Your ${hours} are saved. Your hourly rate isn't set yet, so the invoice can't be requested. Ask an administrator to set it, then come back here to request the invoice.`;
  } else if (amount === null) {
    [step, status] = [1, "Draft, not sent yet"];
    message =
      "The saved hours at this rate exceed the invoice amount limit. Correct your hours or ask your administrator to review the rate.";
  } else {
    [step, status] = [1, "Draft, not sent yet"];
    message = `Ready to request: ${hours} at ${money(rate.cents)} per hour is ${money(amount)} before tax.${amount === 0 ? " A zero total creates no invoice." : ""} Check your hours below and choose Save and request invoice.`;
  }
  const steps = STEPS.map((name, i) =>
    i === step
      ? `<li aria-current="step">${name}</li>`
      : i < step
        ? `<li class="done">${name}</li>`
        : `<li>${name}</li>`,
  ).join("");
  return `<section class="portal-card next-step" aria-labelledby="next-step"><h3 id="next-step">Next step</h3><ol class="coaching-steps">${steps}</ol><p class="next-step-message">${message}</p>${action}<p class="small">Status: ${status} · Rate: ${rate ? `${money(rate.cents)} per hour` : "not set yet"}</p></section>`;
}
/** OVR832-07: each administrator change, with the figure it replaced.
 * #868 NOHOURS-02: hours an administrator entered for an empty period. */
function hoursChangesSection(rows: CoachingHoursOverride[], admin: boolean) {
  if (!rows.length) return "";
  const entered = rows.some((r) => r.state === "new"),
    changed = rows.some((r) => r.state !== "new"),
    title = !entered
      ? "Hours changed by an administrator"
      : changed
        ? "Hours entered and changed by an administrator"
        : "Hours entered by an administrator",
    intro = admin
      ? "The student sees each change and its reason, without the administrator’s name."
      : !entered
        ? "An administrator changed the hours you reported here. Your earlier figure is kept below."
        : changed
          ? "An administrator entered the hours for this period for you and changed them later. Each earlier figure and reason is kept below."
          : "An administrator entered the hours for this period for you. The reason is below.";
  return `<h2 id="hours-changes">${title}</h2><p>${intro}</p><ul class="portal-list hours-changes">${rows
    .map(
      (r) =>
        `<li>${changedOn(r.changedAt)} · ${r.state === "new" ? `entered <strong>${coachingDuration(r.minutes)}</strong>` : `from <strong>${coachingDuration(r.previousMinutes)}</strong> to <strong>${coachingDuration(r.minutes)}</strong>`}${admin ? ` · by ${r.actorName ? escape(r.actorName) : "an administrator"}` : ""}<p>Reason: ${escape(r.reason)}</p></li>`,
    )
    .join("")}</ul>`;
}

type Billing = {
  schedules: BillingSchedule[];
  /** #902: the student has the default periods; no administrator set any. */
  defaulted?: boolean;
  version: number;
  nextStart: string | null;
};
/** "2 weeks, from 2 Nov 2026", then any change that has not started yet. */
function billingSummary(b: Billing, today: string) {
  const started = b.schedules.filter((s) => s.startsOn <= today).at(-1),
    later = b.schedules.filter((s) => s.startsOn > today).at(-1);
  return [
    started
      ? `${scheduleLabel(started)}, from ${dayLabel(started.startsOn)}`
      : null,
    later
      ? `${started ? "then " : ""}${scheduleLabel(later)} from ${dayLabel(later.startsOn)}`
      : null,
  ]
    .filter(Boolean)
    .join("; ");
}
/** PERIOD832-01/04: the student's billing period and the form that sets it. */
function adminBillingSection(
  b: Billing,
  today: string,
  action: string,
  hiddenFields: string,
) {
  // #902: with the default periods the form starts on 2 weeks, as always.
  const length = b.defaulted ? undefined : b.schedules.at(-1),
    custom = length?.unit === "days" && length.days !== 7 && length.days !== 14;
  const chosen = !length
    ? "14"
    : length.unit === "month"
      ? "month"
      : custom
        ? "custom"
        : String(length.days);
  const option = (value: string, label: string) =>
    `<option value="${value}"${value === chosen ? " selected" : ""}>${label}</option>`;
  const first = b.defaulted ? (b.nextStart ?? "") : (length?.startsOn ?? "");
  return `<details class="coaching-details" id="billing-period"><summary>Billing period: ${b.defaulted ? "2 weeks, Sunday to Saturday (default)" : b.schedules.length ? billingSummary(b, today) : "calendar month"}</summary><p>${
    b.defaulted
      ? "No billing period is set, so this student reports hours per two weeks, Sunday to Saturday, on the company-wide periods (1–14 Nov 2026, 15–28 Nov and so on). Set another length or first day here if they should report differently."
      : b.schedules.length
        ? `This student’s billing period: <strong>${billingSummary(b, today)}</strong>.`
        : "No billing period is set, so this student reports hours by calendar month. Set one to have them report per period."
  } The student reports hours for each period, and a period can be invoiced once it has ended.</p><form method="post" action="${action}">${hiddenFields}<label>Billing period length<select name="length" required>${option("14", "2 weeks")}${option("7", "1 week")}${option("month", "1 month")}${option("custom", "Custom number of days")}</select></label><label>Custom number of days (1 to 31)<input name="days" type="number" min="1" max="31" step="1" value="${custom ? length!.days : ""}"></label>${
    b.nextStart && !b.defaulted
      ? `<p>A new length applies from ${dayLabel(b.nextStart)}, the day after the current period ends. Periods already saved, submitted or invoiced are not changed.</p>`
      : `<label>First period starts on<input name="startsOn" type="date" value="${first}" required></label><p>Periods run back to back from this date. It must be after the last ${b.defaulted ? "period" : "month or period"} this student has already saved hours for.${b.defaulted ? " Periods before it stay as they are." : ""}</p>`
  }<button>Save billing period</button></form></details>`;
}
// #923 (owner, 3 December 2026): students enter hours only in periods an
// administrator has opened.
const CLOSED_PERIOD =
  "This period is closed, so its hours can’t be changed here. They stay under Saved periods. If they need correcting, ask your administrator.";
const NO_OPEN_PERIOD =
  "Your administrator opens each billing period before hours can be entered for it. None is open for you right now. Hours you saved stay under Saved periods.";
const BILLING_PERIODS = "/operator/billing-periods";
type OpenablePeriod = {
  key: string;
  start: string;
  end: string;
  started: boolean;
  open: boolean;
};
/** #923: one period's row with its Open or Close button. */
function openingRow(
  p: OpenablePeriod,
  action: string,
  anti: string | null,
  current: string | null,
) {
  const form = anti
    ? `<form method="post" action="${action}">${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${hidden("start", p.start)}${hidden("open", p.open ? "false" : "true")}<button class="${p.open ? "secondary" : ""}" aria-label="${p.open ? "Close" : "Open"} ${rangeLabel(p.start, p.end)}">${p.open ? "Close" : "Open"}</button></form>`
    : "";
  return `<tr><td data-label="Period">${rangeLabel(p.start, p.end)}${p.key === current ? " (current)" : ""}</td><td data-label="Students">${p.open ? (p.started ? "Open" : "Open from its first day") : "Closed"}</td><td data-label="Change">${form}</td></tr>`;
}
function openingsTable(
  periods: OpenablePeriod[],
  action: string,
  anti: string | null,
  current: string | null,
  label: string,
) {
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${label}"><table class="member-table stack-table billing-periods"><thead><tr><th scope="col">Period</th><th scope="col">Students</th><th scope="col">Change</th></tr></thead><tbody>${periods.map((p) => openingRow(p, action, anti, current)).join("")}</tbody></table></div>`;
}
/** #923 PERIODOPEN-04: the student's own periods, on their admin page. */
function ownPeriodsSection(
  periods: OpenablePeriod[] | null,
  action: string,
  anti: string | null,
) {
  return `<details class="coaching-details" id="open-periods"><summary>Periods open for hours</summary>${
    periods
      ? `<p>This student has their own billing period, so you open each of their periods here. They can enter and change hours only in an open period that has started. Closing a period keeps their saved hours; you can still change them and issue the invoice.</p>${openingsTable(periods, action, anti, null, "This student’s periods")}`
      : `<p>This student reports on the company-wide two-week periods. Open or close them on <a href="${BILLING_PERIODS}">Billing periods</a>.</p>`
  }</details>`;
}

/** PERIOD832-02: what the student is told about their billing period. */
function memberBillingSection(b: Billing, today: string) {
  // #902 WEEK-01: the default periods need no explanation of who set them.
  if (b.defaulted)
    return `<section class="portal-card" aria-labelledby="billing-period"><h2 id="billing-period">Your billing period</h2><p>You report your hours for each two weeks, Sunday to Saturday, and its invoice can be issued once the period has ended. Your administrator opens each period for hours and can change the length; periods you already saved stay as they are.</p></section>`;
  return b.schedules.length
    ? `<section class="portal-card" aria-labelledby="billing-period"><h2 id="billing-period">Your billing period</h2><p>Your administrator set your billing period: <strong>${billingSummary(b, today)}</strong>. You report your hours for each period, and its invoice can be issued once the period has ended. A change of length applies from the next period; periods you already saved stay as they are.</p></section>`
    : "";
}

/** #865 STUNOTE-01: the periods that need the student, at the top of Coaching. */
function attentionSection(months: SavedCoachingMonth[]) {
  const items = months.filter(needsAttention).map((m) => {
    const total = Number(m.totalCents ?? 0),
      text =
        m.state === "invoiced"
          ? m.voided
            ? "invoice void. Nothing is due on it; your administrator will return the hours or tell you what happens next."
            : `invoice issued${m.issuedFromDraft ? " from your saved draft" : ""}, ${money(total - Number(m.paidCents ?? 0))} due.`
          : m.state === "draft" && m.returnReason
            ? `returned for correction. Reason: ${escape(m.returnReason)}`
            : `hours ${m.entered ? "entered" : "changed"} by an administrator. See the reason on the period.`;
    return `<li><a href="${memberPath}?month=${m.month}">${periodLabel({ key: m.month, start: m.periodStart, end: m.periodEnd })}</a>: ${text}</li>`;
  });
  return items.length
    ? `<section class="portal-card attention" aria-labelledby="attention"><h2 id="attention">Needs your attention</h2><ul class="portal-list">${items.join("")}</ul></section>`
    : "";
}

function savedMonthsTable(
  months: SavedCoachingMonth[],
  rates: CoachingRate[],
  base: string,
  invoicePath: string,
) {
  if (!months.length) return "<p>No saved periods.</p>";
  const rateFor = (month: string) =>
    rates
      .filter((r) => r.effectiveMonth <= month)
      .sort(
        (a, b) =>
          b.effectiveMonth.localeCompare(a.effectiveMonth) ||
          b.version - a.version,
      )[0];
  const rows = months.map((m) => {
    const total = m.totalCents == null ? null : Number(m.totalCents);
    const draftRate = rateFor(m.month.slice(0, 7));
    const amount =
      total !== null
        ? money(total)
        : m.submittedCents != null
          ? money(Number(m.submittedCents))
          : draftRate
            ? money(coachingSubtotal(m.minutes, draftRate.cents) ?? 0)
            : "No rate";
    // #865 STUNOTE-02: an invoice issued from the saved draft says so here.
    const status = `${coachingStatus(m)}${m.state === "invoiced" && m.issuedFromDraft ? ` <span class="small">${invoicePath.startsWith("/operator") ? "issued from the student’s draft" : "issued from your saved draft"}</span>` : ""}`;
    const invoice = m.invoiceId
      ? `<a href="${invoicePath}${escape(m.invoiceId)}">View invoice</a>`
      : "—";
    return `<tr role="row"><th scope="row" role="rowheader"><a href="${base}?month=${m.month}">${periodLabel({ key: m.month, start: m.periodStart, end: m.periodEnd })}</a></th><td role="cell" data-label="Hours">${hours(m.minutes)}${m.entered ? ' <span class="small">entered by an administrator</span>' : m.overridden ? ' <span class="small">changed by an administrator</span>' : ""}</td><td role="cell" data-label="Amount">${amount}</td><td role="cell" data-label="Status">${status}</td><td role="cell" data-label="Invoice">${invoice}</td></tr>`;
  });
  return `<div class="table-scroll" role="region" aria-labelledby="saved-months" tabindex="0"><table class="coaching-months stack-table" role="table" aria-labelledby="saved-months"><caption class="visually-hidden">Saved periods</caption><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Period</th><th scope="col" role="columnheader">Hours</th><th scope="col" role="columnheader">Amount</th><th scope="col" role="columnheader">Status</th><th scope="col" role="columnheader">Invoice</th></tr></thead><tbody role="rowgroup">${rows.join("")}</tbody></table></div>`;
}

/** #881 ARCH881/DEL881/GUARD881: archive, unarchive or delete a student. */
const ACCOUNT_REFUSALS: Record<StudentAccountRefusal, string> = {
  self: "You can’t archive or delete your own account here.",
  "last-administrator":
    "This account is the last administrator, so it can’t be archived or deleted. Give another account the Admin role first.",
  invoices:
    "This student has invoices, which are kept for the tax record, so the account can’t be deleted. Archive the student instead.",
};
function studentAccountSection(
  s: StudentAccountStatus,
  base: string,
  anti: string,
) {
  const fields = hidden("csrf", anti);
  const guard = s.self
    ? ACCOUNT_REFUSALS.self
    : s.lastAdministrator
      ? ACCOUNT_REFUSALS["last-administrator"]
      : null;
  const archive = s.archived
    ? `<p>This student is archived and hidden from the student lists.</p><form method="post" action="${base}/unarchive">${fields}<button class="secondary">Unarchive student</button></form>`
    : guard
      ? `<p>${guard}</p>`
      : `<p>Archiving hides the student from the student lists and blocks new hours, rates, plans and invoices. Their invoices, payments and history stay viewable, and you can unarchive them at any time.</p><form method="post" action="${base}/archive">${fields}<label>Reason for archiving<input name="reason" maxlength="500" required></label><button class="secondary">Archive student</button></form>`;
  const remove = guard
    ? ""
    : s.invoices
      ? `<h3>Delete</h3><p>This student has ${s.invoices === 1 ? "1 invoice" : `${s.invoices} invoices`}, kept for the tax record, so the account can’t be deleted. ${s.archived ? "The student stays archived." : "Archive the student instead."}</p>`
      : `<h3>Delete</h3><p>The student has no invoices, so their account can be deleted, as if they deleted it themselves: their hours, coaching records and files are removed and can’t be restored. Change history keeps your reason, without the student’s name.</p><form method="post" action="${base}/delete">${fields}<label>Reason for deleting<input name="reason" maxlength="500" required></label><label class="check"><input type="checkbox" name="confirm" value="delete" required><span>I understand this student’s account is deleted and can’t be restored.</span></label><button class="secondary">Delete student account</button></form>`;
  return `<details class="coaching-details" id="student-account"${s.archived ? " open" : ""}><summary>${s.archived ? "Archived student" : "Archive or delete"}</summary>${archive}${remove}</details>`;
}

export function mountCoachingRoutes(
  app: Express,
  store: SimpleInvoiceStore | undefined,
  options: {
    origin: string;
    secret: string;
    billingProfiles?: BillingProfileStore;
    coachingTerms?: CoachingTermsStore;
    agreedChanges?: CoachingAgreedChangesStore;
    /** #881: archive, unarchive and guarded delete of a student. */
    studentAccounts?: StudentAccounts;
    /** #910: whether invoice email is set up; only its presence is read. */
    invoiceSender?: unknown;
  },
  /** #850: the student's coaches and course records on their page. */
  student: {
    roleAdmin?: Pick<AccountRoleAdmin, "learnerCoaches">;
    administratorEntry?: Pick<AdministratorEntry, "console">;
  } = {},
) {
  const token = (res: Response) => res.locals.token as string;
  function valid(
    req: Request,
    res: Response,
    fields: string[] = [],
    query = ["month"],
  ) {
    res.set("Cache-Control", "no-store");
    if (
      Object.entries(req.query).some(
        ([key, value]) =>
          req.method !== "GET" ||
          !query.includes(key) ||
          typeof value !== "string",
      ) ||
      (req.method === "POST" &&
        (!req.body ||
          typeof req.body !== "object" ||
          Array.isArray(req.body) ||
          Object.entries(req.body).some(
            ([key, value]) =>
              typeof value !== "string" ||
              !["csrf", "operationId", "revision", ...fields].includes(key),
          ) ||
          req.get("origin") !== options.origin ||
          !validCsrf(req.body.csrf, token(res), options.secret)))
    ) {
      failure(
        res,
        "denied",
        req.path.startsWith("/operator"),
        undefined,
        undefined,
        (req.body as Record<string, unknown> | undefined)?.month,
      );
      return false;
    }
    return true;
  }
  app.get(adminPath, async (req, res) => {
    if (!valid(req, res, [], ["month", "sort"])) return;
    const sort = (req.query.sort ?? "name") as DashboardSort;
    if (!DASHBOARD_SORTS.includes(sort)) return failure(res, "denied", true);
    if (!store) return failure(res, "unavailable", true);
    const dashboard = await store.coachingDashboard(
      token(res),
      req.query.month as string | undefined,
    );
    if (dashboard.kind !== "ready") return failure(res, dashboard.kind, true);
    const result = await store.adminOverview(token(res));
    if (result.kind !== "ready") return failure(res, result.kind, true);
    // #317 RENEW317-01: renewal dates that have passed or are near; read-only.
    let renewals = "";
    if (options.coachingTerms) {
      const due = await options.coachingTerms.renewalsDue(token(res));
      if (due.kind !== "ready")
        return failure(res, due.kind === "invalid" ? "denied" : due.kind, true);
      // #844 PACKAGE-01: no card until a renewal is actually due.
      if (due.value.length) renewals = renewalsSection(due.value, adminPath);
    }
    // #844 NAMES-01: one table of students. Anyone with no rate or hours yet
    // is still a row, so a new student can be opened from here.
    const listed = new Set(dashboard.value.contractors.map((c) => c.id));
    const students = {
      ...dashboard.value,
      contractors: [
        ...dashboard.value.contractors,
        ...result.value.members
          .filter((m) => !listed.has(m.id))
          .map((m) => ({
            id: m.id,
            displayName: m.displayName ?? null,
            rateCents: null,
            minutes: null,
            previousMinutes: null,
            yearMinutes: 0,
            status: "not_started" as const,
            sent: null,
            balanceCents: null,
            periodKey: null,
          })),
      ],
    };
    res.send(
      page(
        "Coaching hours by month",
        `<section class="invoice-workspace portal-workspace">${adminMenuFor(res, "more")}<h1>Coaching hours by month</h1><p>Choose a student to set an hourly rate or billing period, or to review submitted hours. Open and close the company-wide periods students enter hours in on <a href="${BILLING_PERIODS}">Billing periods</a>.</p>${coachingDashboardSection(students, adminPath, sort, Boolean(options.invoiceSender))}<section class="portal-card" aria-labelledby="awaiting-review"><h2 id="awaiting-review">Awaiting review</h2><ul class="portal-list">${result.value.coachingPending.map((m) => `<li><a href="${adminPath}/${m.ownerId}?month=${m.month}">${escape(m.displayName ?? "Name needed")} · ${periodLabel({ key: m.month, start: m.periodStart, end: m.periodEnd })}</a></li>`).join("") || "<li>No submitted hours await review.</li>"}</ul></section>${renewals}</section>`,
      ),
    );
  });
  for (const admin of [false, true]) {
    const path = admin ? `${adminPath}/:ownerId` : memberPath;
    app.get(path, async (req, res) => {
      // NEXTSTEP-03: the student's page also reads which action just finished.
      if (!valid(req, res, [], ["month", "done", "year"])) return;
      // #902 WEEK-02: a year opens its latest started period.
      const year = req.query.year;
      if (year !== undefined && !/^[0-9]{4}$/.test(year as string))
        return failure(res, "invalid", admin);
      // SAVED852-02: the administrator's one confirmation is a coaches save.
      if (
        req.query.done !== undefined &&
        !(admin ? ["coaches"] : ["saved", "requested", "recalled"]).includes(
          req.query.done as string,
        )
      )
        return failure(res, "denied", admin);
      if (!store)
        return res
          .status(admin ? 503 : 200)
          .send(
            page(
              "Coaching",
              "<h1>Coaching</h1><p>Coaching invoicing is not configured. No rate or payable amount is assumed. Your learning and saved work remain available.</p><h2>How to enter coaching hours</h2><p>Hours entry is unavailable " +
                hostingText("on this preview", "here") +
                " while coaching invoicing is disabled. Ask your administrator to arrange coaching and enable the agreed workflow; there is no hours form to complete here yet.</p><ol><li>When coaching is configured, choose the billing period and save hours and minutes as a draft.</li><li>Your administrator records the agreed hourly rate before you submit.</li><li>Review and submit your hours. Submission does not take payment; an administrator reviews it before an invoice is issued.</li></ol><p>" +
                administrationLink('<a href="/admin">Administration</a> · ') +
                '<a href="/account">My account</a></p>',
            ),
          );
      const r = await store.coachingOverview(
        token(res),
        req.query.month as string | undefined,
        admin ? (req.params as Record<string, string>).ownerId! : undefined,
        year === undefined ? undefined : Number(year),
      );
      if (admin && r.kind === "not-found")
        return res
          .status(404)
          .send(studentGonePage(adminMenuFor(res, "students")));
      if (r.kind !== "ready") return failure(res, r.kind, admin);
      const v = r.value,
        e = v.entry,
        base = admin ? `${adminPath}/${v.ownerId}` : memberPath,
        anti = csrf(token(res), options.secret),
        // ISSUER-03: configured invoices add HST computed by the server.
        hst = store?.tax;
      const recipient =
        !admin && options.billingProfiles
          ? await options.billingProfiles.suggest(token(res))
          : { kind: "ready" as const, value: null };
      if (recipient.kind !== "ready")
        return failure(res, recipient.kind, admin);
      // The tax line of an administrator's issue form.
      const taxField = (subtotalCents: number) =>
        hst
          ? `<p>${escape(hst.label)} at ${taxRate(hst)} (${money(salesTaxCents(subtotalCents, hst))}) is added to the subtotal.</p>`
          : `<label>${v.sample ? "Invented sample tax (CAD)" : "Explicit tax amount (CAD)"}<input name="tax" inputmode="decimal" ${v.sample ? 'value="0.00"' : ""} required></label>`;
      const form = (action: string, revision: number) =>
        `${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${hidden("revision", revision)}${hidden("month", v.month)}<input type="hidden" name="action" value="${action}">`;
      const snapshot = e?.snapshot,
        amount = v.rate
          ? coachingSubtotal(e?.minutes ?? 0, v.rate.cents)
          : null,
        // #832: a defined period is keyed by its first day; a calendar month
        // keeps the wording it always had.
        period = v.period,
        defined = v.month.length === 10,
        unit = defined ? "period" : "month",
        label = period ? periodLabel(period) : "",
        periodic = v.years.length > 0;
      // PERIOD832-02: once periods have started, the student picks one of
      // them; before that, a calendar month as before. #902 WEEK-01/02: a
      // year first, then one of its started weeks or periods.
      // #909 PICKROW-01: one dropdown, its periods grouped by year (newest
      // first), and one button, on a single row.
      const listed = v.periodGroups.flatMap((g) => g.periods),
        all = [
          ...(period && !listed.some((p) => p.key === period.key)
            ? [period]
            : []),
          ...listed,
        ];
      const weekly = all.every((p) => p.days === 7),
        noun = weekly ? "week" : "period";
      const option = (p: (typeof all)[number]) =>
        `<option value="${p.key}"${p.key === v.month ? " selected" : ""}>${p.key.length === 10 ? rangeLabel(p.start, p.end) : periodLabel(p)}${p.key === v.current?.key ? " (current)" : ""}</option>`;
      const picker = periodic
        ? `<form class="period-picker period-row" method="get" action="${base}"><label>${weekly ? "Week" : "Billing period"}<select name="month">${all.length > listed.length ? option(all[0]!) : ""}${v.periodGroups.map((g) => `<optgroup label="${g.year}">${g.periods.map(option).join("")}</optgroup>`).join("")}</select></label><button class="secondary">Open ${noun}</button></form>`
        : monthNav(base, v.month.slice(0, 7), v.today);
      // #844 STUDENT-01/PLAIN-01: the rate is stated once, in Next step for
      // the student and in the Hourly rate card for the administrator.
      const noRate = v.rate
        ? ""
        : `<p>No rate is set for this ${unit}. Set it under Hourly rate.</p>`;
      // NEXTSTEP-03: a plain confirmation after the student's save or request.
      const done =
        !admin && e && req.query.done === "saved"
          ? `Saved ${coachingDuration(e.minutes)} for ${label}.${v.rate ? "" : " Ask an administrator to set your hourly rate, then request the invoice here."}`
          : !admin && req.query.done === "requested"
            ? `Invoice requested for ${label}. Your administrator will review it.`
            : !admin && req.query.done === "recalled"
              ? `Request recalled for ${label}. Correct your hours, then request the invoice again.`
              : "";
      // #840 SIMPLE-03: a wide page, the hours on the left and the settings
      // beside them, with no card inside another.
      const current = v.months.find((m) => m.month === v.month);
      let body = `${admin ? "" : attentionSection(v.months)}${picker}${
        period
          ? admin
            ? `<h2>${label}</h2><p>Status: ${e ? coachingStatus({ state: e.state, returned: Boolean(e.returnReason) }) : "No hours saved"}</p>${defined ? `<p class="period-open">${v.open ? "Open: the student can enter and change hours for this period." : "Closed: the student can’t add or change hours for this period. You can still change the hours and issue its invoice."}</p>` : ""}${e?.returnReason ? `<p role="status">Returned for correction: ${escape(e.returnReason)}</p>` : ""}${noRate}`
            : `<h2>${label}</h2>${v.open ? "" : `<p class="notice" role="status">${CLOSED_PERIOD}</p>`}${studentNextStep({ e, rate: v.rate, amount, label, unit, periodEnd: defined && period.end >= v.date ? period.end : null, voided: Boolean(current?.voided), recall: e?.state === "submitted" && v.open ? `<form class="recall-form" method="post" action="${memberPath}/recall">${form("recall", e.revision)}<button class="secondary">Recall request</button></form>` : "" })}`
          : !admin && periodic
            ? `<h2>No billing period is open</h2><p role="status">${NO_OPEN_PERIOD}</p>`
            : `<h2>No billing period has started</h2><p role="status">${admin ? "This student’s" : "Your"} first billing period starts on ${dayLabel(v.billing.schedules[0]!.startsOn)}. Hours can be reported from that day.</p>`
      }`;
      // #881 ARCH881-02: an archived student's records stay; nothing new.
      const open = !v.archived;
      if (!open)
        body = `<p class="notice" role="status">${admin ? "This student is archived. Their hours, invoices, payments and history stay here; new hours, rates, billing periods, plans and invoices are blocked until you unarchive them." : "Your coaching is paused by your administrator. Your hours, invoices and records stay here and in Download my records."}</p>${body}`;
      // #844 PLAIN-01: what was saved and what was submitted, one line each,
      // for the administrator only. The student reads theirs in Next step.
      if (admin && e)
        body += `${snapshot && e.state !== "draft" ? "" : `<p>Saved hours: ${hours(e.minutes)}</p>`}${snapshot ? `<p>Submitted: ${hours(snapshot.minutes)} at ${money(snapshot.rate.cents)} per hour = ${money(snapshot.subtotalCents)}</p>` : ""}<p>Invoice to: ${escape(e.name)}${e.company ? ` · ${escape(e.company)}` : ""}${e.email ? ` · ${escape(e.email)}` : ""}</p>`;
      // #854 QUEUE854-02: the issue panel comes first, after the month, its
      // status and the submitted figure.
      if (open && admin && e?.state === "submitted") {
        // PERIOD832-03: a defined period is invoiced only after its last day.
        if (defined && period!.end >= v.date)
          body += `<p role="status">This period ends on ${dayLabel(period!.end)}. Its invoice can be issued from ${dayLabel(addDays(period!.end, 1))}; until then you can change the hours or return them for correction.</p>`;
        else if (
          snapshot &&
          snapshot.subtotalCents > 0 &&
          snapshot.sample === v.sample
        )
          body += `<h2>Issue the reviewed invoice</h2><form method="post" action="${base}/issue">${form("issue", e.revision)}${invoiceLineFields(v.billingItem.item, coachingLineDetail(period!, snapshot.name))}${taxField(snapshot.subtotalCents)}${paymentTermsSelect()}<label class="check"><input type="checkbox" name="confirm" value="issue" required><span>I reviewed these submitted hours and the ${hst ? `computed ${escape(hst.label)}` : "separately supplied tax"}.</span></label><button>Issue coaching invoice</button></form>`;
        else
          body += `<p role="status">${snapshot?.sample !== v.sample ? "The submitted billing mode differs from current configuration. Return it and ask the student to confirm the current mode." : "This zero-total submission is retained. No invoice can be issued."}</p>`;
      }
      // #856: the administrator may issue a draft the student never
      // requested, once its period has ended, giving the student a reason.
      if (open && admin && e?.state === "draft" && period && amount) {
        if (period.end >= v.toronto)
          body += `<p role="status">The student hasn’t requested the invoice for this ${unit}. You can issue it from their saved hours after the ${unit} ends on ${dayLabel(period.end)}.</p>`;
        else
          body += `<h2>Issue invoice from this draft</h2><p>The student saved ${hours(e.minutes)} at ${money(v.rate!.cents)} per hour = ${money(amount)} but hasn’t requested the invoice.</p><form method="post" action="${base}/issue-draft">${form("issue-draft", e.revision)}${invoiceLineFields(v.billingItem.item, coachingLineDetail(period, e.name))}${taxField(amount)}${paymentTermsSelect()}<label>Reason the student did not submit<input name="reason" maxlength="500" required></label><label class="check"><input type="checkbox" name="confirm" value="issue-draft" required><span>I issue these hours for the student. They will see the hours, the amount and this reason.</span></label><button>Issue invoice from this draft</button></form>`;
      }
      // #856: why the administrator issued this invoice from the draft.
      if (v.adminIssue && e?.state === "invoiced")
        body += `<p class="notice" role="status">${admin ? `Issued by an administrator from the student’s saved draft on ${dayLabel(v.adminIssue.on)}. The student sees this reason: ${escape(v.adminIssue.reason)}` : `Your administrator issued this invoice from your saved draft on ${dayLabel(v.adminIssue.on)}. Reason: ${escape(v.adminIssue.reason)}`}</p>`;
      if (admin) body += hoursChangesSection(v.overrides, admin);
      if (open && !admin && period && v.open && (!e || e.state === "draft")) {
        // #838 ONEPAGE-01..03: hours, recipient and the invoice request are
        // one form. Save draft comes first, so Enter never requests.
        // #842 NOEMAIL-01: the student is never asked for an invoice
        // email. #864 RECIP-01/02: billing details saved on My account
        // (revision 1 on) replace a draft's or returned month's recipient;
        // otherwise the draft's own email, then the sign-in email suggested,
        // else their own name. A submitted month keeps its recipient.
        const saved = recipient.value?.revision && recipient.value.email,
          known = saved
            ? recipient.value
            : e?.email
              ? e
              : recipient.value?.email
                ? recipient.value
                : null,
          to = {
            name:
              known?.name ||
              e?.name ||
              recipient.value?.name ||
              v.displayName ||
              "Student",
            email: known?.email ?? "",
            company: known?.company ?? "",
          },
          rate = v.rate,
          fields = `${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${hidden("revision", e?.revision ?? 0)}${hidden("month", v.month)}${e ? hidden("saved", draftPrint(e.minutes, e.name, e.email, e.company ?? "")) : ""}`,
          // #903 REQBILL-03: say before the request what My account lacks.
          needs =
            recipient.value &&
            (!recipient.value.company || !recipient.value.email)
              ? `<p class="request-needs" role="status">${REQUEST_NEEDS.replace("My account", '<a href="/account#billing">My account</a>')} You can save your hours as a draft now.</p>`
              : "",
          request = rate
            ? `<h3>Request the invoice</h3><p>The subtotal is your hours × your hourly rate, before ${hst ? `${escape(hst.label)}. ${escape(hst.label)} at ${taxRate(hst)} is added when the invoice is issued` : "tax"}.</p>${needs}${e && amount === 0 ? "<p>A zero-total submission creates no invoice.</p>" : ""}${e && amount === null ? '<p role="alert">The saved duration at this rate exceeds the invoice amount limit. Correct the draft or ask the administrator to review the rate.</p>' : ""}<label class="check"><input type="checkbox" name="confirm" value="submit" required><span>I confirm these hours, recipient and the rate ${money(rate.cents)} per hour for ${label}. ${v.sample ? "This is a sample, not payable." : "I submit for configured offline invoicing; issued financial records may be retained after account deletion."}</span></label>${hidden("rateId", rate.id)}${hidden("sample", String(v.sample))}<div class="form-actions"><button class="secondary" name="action" value="save" formnovalidate>Save draft</button><button name="action" value="request" formaction="${base}/request">Save and request invoice</button></div>`
            : `<h3>Request the invoice</h3><p class="rate-missing">Your hourly rate for ${label} isn't set yet, so the invoice can't be requested. Ask an administrator to set it. You can save your hours now and request the invoice here once it's set.</p><div class="form-actions"><button name="action" value="save">Save draft</button><button type="button" disabled>Save and request invoice</button></div>`;
        body += `<h2>Your hours</h2><form id="hours-form" method="post" action="${base}/save">${fields}<div class="duration-fields"><label>Hours<input name="hours" type="number" min="0" max="${defined ? period.days * 24 : 744}" step="1" value="${Math.floor((e?.minutes ?? 0) / 60)}" required></label><label>Minutes<input name="minutes" type="number" min="0" max="59" step="1" value="${(e?.minutes ?? 0) % 60}" required></label></div>${hidden("name", to.name)}${hidden("email", to.email)}${hidden("company", to.company)}<p class="invoice-to">Invoice to: <strong>${escape(to.name)}</strong>${to.company ? ` · ${escape(to.company)}` : ""}${to.email ? ` · ${escape(to.email)}` : ""}. <a href="/account/billing">Change</a>${to.email ? "" : '<br><span class="small">The invoice will be under Invoices.</span>'}</p>${request}</form>`;
      }
      if (e?.invoiceId)
        body += `${admin ? `<p><a href="/operator/invoices/${e.invoiceId}">View issued invoice</a></p>` : ""}<p>To correct an issued ${unit}, the administrator must first void its unpaid invoice. Paid or partially paid invoices cannot be corrected here; contact the administrator for financial review.</p>`;
      if (e?.previousInvoiceId)
        body += `<p><a href="${admin ? "/operator/invoices/" : "/account/purchases/invoices/"}${e.previousInvoiceId}">View preserved original invoice</a></p>`;
      if (admin && e && e.state !== "draft") {
        body += `<details class="coaching-details"><summary>Return for correction</summary><p>An issued ${unit} can only be returned after its invoice is void and unpaid, with no delivery in progress or unconfirmed. Other financial corrections require administrator review outside this action.</p><form method="post" action="${base}/return">${form("return", e.revision)}<label>Correction reason<input name="reason" maxlength="500" required></label><button class="secondary">Return ${unit} for correction</button></form></details>`;
      }
      // #832 OVR832-01..03/06: change hours the student saved or submitted.
      if (open && admin && e && e.state !== "invoiced")
        body += `<details class="coaching-details"><summary>Change this student’s hours</summary><p>Correct hours the student has saved or submitted. The student sees the earlier figure, the new figure and your reason on their coaching page and in Download my records. ${e.state === "submitted" ? `The ${unit} stays awaiting review at the rate the student confirmed, and its subtotal is recalculated.` : "The draft stays the student’s to submit."}</p><form method="post" action="${base}/override">${form("override", e.revision)}<div class="duration-fields"><label>Hours<input name="hours" type="number" min="0" max="${defined ? period!.days * 24 : 744}" step="1" value="${Math.floor(e.minutes / 60)}" required></label><label>Minutes<input name="minutes" type="number" min="0" max="59" step="1" value="${e.minutes % 60}" required></label></div><label>Reason for the change<input name="reason" maxlength="500" required></label><button>Change hours</button></form></details>`;
      // #868 NOHOURS-05: enter hours for a started period the student left
      // empty; it goes straight to awaiting review.
      else if (open && admin && !e && period)
        body += v.rate
          ? `<h2 id="enter-hours">Enter hours for this student</h2><p>The student hasn’t saved hours for this ${unit}. Enter the hours delivered and a reason. The ${unit} goes straight to awaiting review at ${money(v.rate.cents)} per hour, so you can issue its invoice${defined ? ` after it ends on ${dayLabel(period.end)}` : ""}. The student sees the hours and your reason on their coaching page and in Download my records.</p><form method="post" action="${base}/override">${form("override", 0)}<div class="duration-fields"><label>Hours<input name="hours" type="number" min="0" max="${period.days * 24}" step="1" value="0" required></label><label>Minutes<input name="minutes" type="number" min="0" max="59" step="1" value="0" required></label></div><label>Reason you are entering these hours<input name="reason" maxlength="500" required></label><button>Enter hours</button></form>`
          : `<p>The student hasn’t saved hours for this ${unit}. Set the hourly rate first; then you can enter hours for them here.</p>`;
      if (!admin) body += hoursChangesSection(v.overrides, admin);
      body += `<h2 id="saved-months">Saved periods</h2>${savedMonthsTable(v.months, v.rates, base, admin ? "/operator/invoices/" : "/account/purchases/invoices/")}`;
      let side = "";
      // #840 SIMPLE-01: one hourly rate, first in the side column.
      if (admin)
        side += `<section class="portal-card" aria-labelledby="hourly-rate"><h2 id="hourly-rate">Hourly rate</h2><p class="rate-now">${v.rate ? `<strong>${money(v.rate.cents)} per hour</strong> from ${periodLabel({ key: v.rate.effectiveMonth })}` : `No hourly rate set${label ? ` for ${label}` : ""}.`}</p>${open ? `<form method="post" action="${base}/rate">${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${hidden("revision", v.rateVersion)}<label>Hourly rate (CAD)<input name="rate" inputmode="decimal" value="${v.rate ? (v.rate.cents / 100).toFixed(2) : ""}" required></label><label>Applies from<input type="month" name="effectiveMonth" value="${v.month.slice(0, 7)}" required></label><button>Save hourly rate</button></form><p class="small">The rate applies from that month on. Hours a student already requested keep the rate they confirmed.</p>` : ""}</section>`;
      // PERIOD832-01/02: the billing period, beside the hours.
      side +=
        admin && open
          ? adminBillingSection(
              v.billing,
              v.date,
              `${base}/billing-period`,
              `${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${hidden("revision", v.billing.version)}`,
            )
          : admin
            ? ""
            : memberBillingSection(v.billing, v.date);
      // #923 PERIODOPEN-04: which periods the student can enter hours in.
      if (admin)
        side += ownPeriodsSection(
          v.ownPeriods,
          `${base}/period-open`,
          open ? anti : null,
        );
      // #904 ITEM-02/04: the words that start this student's invoice lines.
      if (admin)
        side += `<section class="portal-card" aria-labelledby="billing-item"><h2 id="billing-item">Billing item</h2><p>Each new coaching invoice line for this student reads <strong>${escape(v.billingItem.item)} · </strong>then the dates and hours. Issued invoices keep their line.</p>${open ? `<form method="post" action="${base}/billing-item">${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${hidden("revision", v.billingItem.revision)}<label>Billing item<input name="item" maxlength="100" value="${escape(v.billingItem.item)}" required></label><button>Save billing item</button></form>` : ""}</section>`;
      // #922 ADMINNAME-01: the student's display name, as on their profile.
      if (admin && options.studentAccounts)
        side += `<section class="portal-card" aria-labelledby="display-name"><h2 id="display-name">Display name</h2><p>Shown to administrators, coaches and in lists. The student can still change it on My account. Issued invoices keep the name they were issued with.</p><form method="post" action="${base}/display-name">${hidden("csrf", anti)}<label>Display name<input name="display_name" maxlength="80" autocomplete="off" value="${escape(v.displayName ?? "")}" required></label><button>Save display name</button></form></section>`;
      // #921 ADMINBILL-01/02: the student's billing details, edited here as
      // the student would on My account. Issued invoices keep theirs.
      if (admin) {
        const b = await store.studentBilling(token(res), v.ownerId);
        if (b.kind !== "ready") return failure(res, b.kind, admin);
        side += studentBillingSection(
          b.value,
          open
            ? {
                action: `${base}/billing-details`,
                fields: `${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${hidden("revision", b.value?.revision ?? 0)}`,
              }
            : null,
        );
      }
      // #840 SIMPLE-02: packages and agreed changes are optional and live on
      // their own page; the student keeps their terms card, with the contact
      // line, and the folded agreed changes beside the hours.
      // #844 PACKAGE-01/STUDENT-01: the package link, the terms card and the
      // agreed changes appear only once there is something in them. The
      // contact line is on the student's page once either way.
      const refused = (kind: string) =>
        failure(res, (kind === "invalid" ? "denied" : kind) as never, admin);
      let foot = "";
      if (admin) {
        let has = false;
        if (options.coachingTerms) {
          const t = await options.coachingTerms.forStudent(
            token(res),
            v.ownerId,
          );
          if (t.kind !== "ready") return refused(t.kind);
          has = t.value !== null;
        }
        if (!has && options.agreedChanges) {
          const a = await options.agreedChanges.forStudent(
            token(res),
            v.ownerId,
          );
          if (a.kind !== "ready") return refused(a.kind);
          has = a.value.length > 0;
        }
        if (has)
          side += `<p class="coaching-more"><a href="${base}/package">Coaching package and agreed changes</a></p>`;
        // SEAM-01 (#850): coaches and course records live on this page now.
        if (student.roleAdmin)
          side += coachesDetails(
            await student.roleAdmin.learnerCoaches(token(res), v.ownerId),
            v.ownerId,
            anti,
            req.query.done === "coaches",
          );
        const courses = await student.administratorEntry?.console?.(
          token(res),
          v.ownerId,
        );
        if (courses?.kind === "ready" && courses.value.selected)
          side += coursesDetails(
            courses.value.selected,
            v.ownerId,
            Boolean(options.invoiceSender),
          );
        // #881: archive, unarchive or delete, last in the side column.
        if (options.studentAccounts) {
          const status = await options.studentAccounts.status(
            token(res),
            v.ownerId,
          );
          if (status.kind === "ready")
            side += studentAccountSection(status.value, base, anti);
        }
      } else {
        foot = `<p class="small coaching-contact">${NO_CANCELLATION}</p>`;
        if (options.coachingTerms) {
          const t = await options.coachingTerms.own(token(res));
          if (t.kind !== "ready") return refused(t.kind);
          if (t.value) {
            side += memberTermsSection(t.value);
            foot = "";
          }
        }
        if (options.agreedChanges) {
          const a = await options.agreedChanges.own(token(res));
          if (a.kind !== "ready") return refused(a.kind);
          if (a.value.length)
            side += `<details class="coaching-details"><summary>Agreed changes, early release and refunds</summary>${memberAgreedSection(a.value)}</details>`;
        }
      }
      body = `<section class="invoice-workspace coaching-page${admin ? " portal-workspace" : ""}">${admin ? adminMenuFor(res, "students") : ""}<h1>${admin ? escape(v.displayName ?? "Name needed") : "Coaching"}</h1>${admin ? '<p class="page-kind">Student</p>' : ""}${done ? `<p class="notice" role="status">${done}</p>` : ""}${admin || v.sample ? `<p>${v.sample ? "SAMPLE · NOT PAYABLE. All sample amounts and tax are invented." : "Configured offline invoicing. Submission does not take payment; an administrator reviews it before issuing an invoice."}</p>` : ""}${admin ? "" : `<p>Enter your hours for the ${periodic ? "billing period" : "month"}, then request the invoice; your administrator reviews it before it is issued and nothing is charged on this site.</p>`}<div class="coaching-layout"><div class="coaching-main">${body}</div>${side ? `<aside class="coaching-side">${side}</aside>` : ""}</div>${foot}${
        admin
          ? ALL_STUDENTS
          : '<p class="back-link"><a href="/account/purchases">Invoices</a></p>'
      }</section>`;
      res.send(
        page(admin ? (v.displayName ?? "Name needed") : "Coaching", body),
      );
    });
  }
  // #840 SIMPLE-02: the optional coaching package, its invoice and agreed
  // changes, off the student's hours page.
  app.get(`${adminPath}/:ownerId/package`, async (req, res) => {
    if (!valid(req, res, [], [])) return;
    if (!store) return failure(res, "unavailable", true);
    const ownerId = (req.params as Record<string, string>).ownerId!;
    const r = await store.coachingOverview(token(res), undefined, ownerId);
    if (r.kind === "not-found")
      return res
        .status(404)
        .send(studentGonePage(adminMenuFor(res, "students")));
    if (r.kind !== "ready") return failure(res, r.kind, true);
    const refused = (kind: string) =>
      failure(res, (kind === "invalid" ? "denied" : kind) as never, true);
    const base = `${adminPath}/${ownerId}`,
      anti = csrf(token(res), options.secret),
      fields = (revision?: number) =>
        `${hidden("csrf", anti)}${hidden("operationId", randomUUID())}${revision === undefined ? "" : hidden("revision", revision)}`;
    let main = "",
      side = "";
    if (options.coachingTerms) {
      const t = await options.coachingTerms.forStudent(token(res), ownerId);
      if (t.kind !== "ready") return refused(t.kind);
      const i = await store.coachingTermsInvoice(token(res), ownerId);
      if (i.kind !== "ready") return refused(i.kind);
      main = adminTermsSection(
        t.value,
        `${base}/terms`,
        fields(t.value?.version ?? 0),
      );
      side = adminTermsInvoiceSection(
        i.value,
        `${base}/terms-invoice`,
        fields(i.value.terms?.version ?? 0),
        store.tax,
        r.value.sample,
        r.value.billingItem.item,
      );
    }
    if (options.agreedChanges) {
      const a = await options.agreedChanges.forStudent(token(res), ownerId);
      if (a.kind !== "ready") return refused(a.kind);
      side += adminAgreedSection(a.value, `${base}/agreed-change`, fields());
    }
    // #881 ARCH881-02: an archived student's package is read only.
    if (r.value.archived) {
      const readOnly = (html: string) =>
        html.replace(/<form\b[\s\S]*?<\/form>/g, "");
      main = `<p class="notice" role="status">This student is archived. Their terms, invoices and agreed changes stay here; nothing new can be saved or issued until you unarchive them on the student’s page.</p>${readOnly(main)}`;
      side = readOnly(side);
    }
    res.send(
      page(
        "Coaching package",
        `<section class="invoice-workspace portal-workspace coaching-page">${adminMenuFor(res, "students")}<h1>Coaching package</h1><p class="page-kind">Student: <a href="${base}">${escape(r.value.displayName ?? "Name needed")}</a></p><p>Optional. Most students only need an hourly rate, which you set on their page. Use this page for a prepaid coaching package with allowances, its invoice, or a change you agreed with the student.</p><div class="coaching-layout"><div class="coaching-main">${main}</div><aside class="coaching-side">${side}</aside></div></section>`,
      ),
    );
  });
  // #316 TERMS316-01..05: a platform administrator saves a new terms version.
  app.post(`${adminPath}/:ownerId/terms`, async (req, res) => {
    if (!valid(req, res, [...TERMS_FIELDS])) return;
    if (!options.coachingTerms) return failure(res, "unavailable", true);
    const values = parseCoachingTerms(req.body);
    if (
      values === null ||
      !/^(0|[1-9]\d{0,8})$/.test(String(req.body.revision))
    )
      return failure(
        res,
        "invalid",
        true,
        undefined,
        `The coaching terms were not saved. Check the price, dates and whole-number allowances, and that ${TERMS_BOUNDS} are within their bounds.`,
      );
    const ownerId = (req.params as Record<string, string>).ownerId!;
    const r = await options.coachingTerms.save(token(res), {
      ...values,
      ownerId,
      expectedVersion: Number(req.body.revision),
      operationId: req.body.operationId,
    });
    return r.kind === "ready"
      ? res.redirect(303, `${adminPath}/${ownerId}/package`)
      : failure(res, r.kind, true);
  });
  // #94 AGREED94-01/02/04/05: a platform administrator records an agreed change.
  app.post(`${adminPath}/:ownerId/agreed-change`, async (req, res) => {
    if (!valid(req, res, [...AGREED_FIELDS])) return;
    if (!options.agreedChanges) return failure(res, "unavailable", true);
    const values = parseAgreedChange(req.body);
    if (values === null) return failure(res, "invalid", true);
    const ownerId = (req.params as Record<string, string>).ownerId!;
    const r = await options.agreedChanges.record(token(res), {
      ...values,
      ownerId,
      operationId: req.body.operationId,
    });
    return r.kind === "ready"
      ? res.redirect(303, `${adminPath}/${ownerId}/package#agreed-changes`)
      : failure(res, r.kind, true);
  });
  // #318 TERMSINV318-01..06: one invoice for the current terms version.
  app.post(`${adminPath}/:ownerId/terms-invoice`, async (req, res) => {
    // ISSUER-03: a typed tax is refused when the server computes HST.
    if (
      !valid(
        req,
        res,
        // #904 ITEM-05: the invoice line as the administrator left it.
        store?.tax
          ? ["confirm", "terms", "item", "description"]
          : ["tax", "confirm", "terms", "item", "description"],
      )
    )
      return;
    if (!store) return failure(res, "unavailable", true);
    const taxCents = parseInvoiceMoney(req.body.tax),
      terms = postedTerms(req.body.terms),
      line = postedLine(req.body);
    if (
      req.body.confirm !== "terms-invoice" ||
      !/^[1-9]\d{0,8}$/.test(String(req.body.revision)) ||
      (!store.tax && taxCents === null) ||
      !terms
    )
      return failure(res, "invalid", true);
    if (line === "invalid")
      return failure(res, "invalid", true, undefined, LINE_REFUSED);
    const r = await store.issueCoachingTerms(token(res), {
      ownerId: (req.params as Record<string, string>).ownerId!,
      version: Number(req.body.revision),
      operationId: req.body.operationId,
      ...(store.tax ? {} : { taxCents: taxCents! }),
      ...terms,
      ...line,
    });
    return r.kind === "ready"
      ? res.redirect(303, `/operator/invoices/${r.value.invoiceId}`)
      : failure(res, r.kind, true, req.body.operationId);
  });
  app.post(`${adminPath}/:ownerId/rate`, async (req, res) => {
    if (!valid(req, res, ["effectiveMonth", "rate"])) return;
    if (!store) return failure(res, "unavailable", true);
    const cents = parseInvoiceMoney(req.body.rate);
    if (cents === null) return failure(res, "invalid", true);
    const r = await store.setCoachingRate(token(res), {
      ownerId: (req.params as Record<string, string>).ownerId!,
      effectiveMonth: req.body.effectiveMonth,
      cents,
      expectedVersion: Number(req.body.revision),
      operationId: req.body.operationId,
    });
    return r.kind === "ready"
      ? res.redirect(
          303,
          `${adminPath}/${(req.params as Record<string, string>).ownerId!}`,
        )
      : failure(res, r.kind, true, req.body.operationId);
  });
  // #832 PERIOD832-01/04: a platform administrator sets the billing period.
  app.post(`${adminPath}/:ownerId/billing-period`, async (req, res) => {
    if (!valid(req, res, ["length", "days", "startsOn"])) return;
    if (!store) return failure(res, "unavailable", true);
    const ownerId = (req.params as Record<string, string>).ownerId!,
      { length, days = "", startsOn } = req.body as Record<string, string>,
      custom = length === "custom";
    if (
      !["7", "14", "month", "custom"].includes(length ?? "") ||
      (custom ? !/^([1-9]|[12]\d|3[01])$/.test(days) : days !== "") ||
      !/^(0|[1-9]\d{0,8})$/.test(String(req.body.revision))
    )
      return failure(
        res,
        "invalid",
        true,
        undefined,
        "The billing period was not saved. Choose 1 week, 2 weeks or 1 month, or choose a custom number of days and enter 1 to 31; leave the custom days empty otherwise.",
      );
    const r = await store.setBillingSchedule(token(res), {
      ownerId,
      ...(length === "month"
        ? { unit: "month" as const }
        : { unit: "days" as const, days: Number(custom ? days : length) }),
      ...(startsOn === undefined ? {} : { startsOn }),
      expectedVersion: Number(req.body.revision),
      operationId: req.body.operationId,
    });
    return r.kind === "ready"
      ? res.redirect(303, `${adminPath}/${ownerId}#billing-period`)
      : failure(
          res,
          r.kind,
          true,
          req.body.operationId,
          "The billing period was not saved. A first period must start on a valid date within a year of today, after the last month or period the student already saved hours for. Once periods have started, only the length changes, from the next period, and it must differ from the current setting.",
        );
  });
  // #904 ITEM-02/04: the student's billing item, one line of up to 100.
  app.post(`${adminPath}/:ownerId/billing-item`, async (req, res) => {
    if (!valid(req, res, ["item"])) return;
    if (!store) return failure(res, "unavailable", true);
    const ownerId = (req.params as Record<string, string>).ownerId!,
      refused =
        "The billing item was not saved. Enter one line of 1 to 100 characters.";
    if (!/^(0|[1-9]\d{0,8})$/.test(String(req.body.revision)))
      return failure(res, "invalid", true, undefined, refused);
    const r = await store.setBillingItem(token(res), {
      ownerId,
      item: req.body.item,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
    });
    return r.kind === "ready"
      ? res.redirect(303, `${adminPath}/${ownerId}#billing-item`)
      : failure(res, r.kind, true, req.body.operationId, refused);
  });
  // #923 PERIODOPEN-02..05: open or close a company-wide period, or one of
  // a student's own periods.
  const periodRefused =
    "The period was not opened or closed. Open the page again and choose a period from its list.";
  const opening = async (req: Request, res: Response, ownerId?: string) => {
    if (!valid(req, res, ["start", "open"], [])) return;
    if (!store) return failure(res, "unavailable", true);
    if (!["true", "false"].includes(req.body.open))
      return failure(res, "invalid", true, undefined, periodRefused);
    const r = await store.setPeriodOpen(token(res), {
      ...(ownerId === undefined ? {} : { ownerId }),
      start: req.body.start,
      open: req.body.open === "true",
      operationId: req.body.operationId,
    });
    return r.kind === "ready"
      ? res.redirect(
          303,
          ownerId === undefined
            ? BILLING_PERIODS
            : `${adminPath}/${ownerId}#open-periods`,
        )
      : failure(res, r.kind, true, req.body.operationId, periodRefused);
  };
  app.post(`${adminPath}/:ownerId/period-open`, (req, res) =>
    opening(req, res, (req.params as Record<string, string>).ownerId!),
  );
  app.post(BILLING_PERIODS, (req, res) => opening(req, res));
  app.get(BILLING_PERIODS, async (req, res) => {
    if (!valid(req, res, [], [])) return;
    if (!store) return failure(res, "unavailable", true);
    const r = await store.billingPeriods(token(res));
    if (r.kind !== "ready") return failure(res, r.kind, true);
    res.send(
      page(
        "Billing periods",
        `<section class="invoice-workspace portal-workspace">${adminMenuFor(res, "more")}<h1>Billing periods</h1><p>Students report coaching hours for each company-wide two-week period, Sunday to Saturday. A new period starts closed: students can enter and change hours only in a period you open, once it has started. Closing a period stops students adding or changing hours in it; their saved, requested and invoiced hours stay visible, and you can still change hours and issue invoices. Students with their own billing period have their periods opened on their own page. Each open and close is listed in <a href="/operator/changes">Change history</a>.</p>${openingsTable(r.value.periods, BILLING_PERIODS, csrf(token(res), options.secret), r.value.current, "Company-wide billing periods")}<p class="back-link"><a href="${adminPath}">Coaching hours by month</a></p></section>`,
      ),
    );
  });
  // #921 ADMINBILL-01..03: an administrator corrects the student's billing
  // details. Refusals change nothing.
  app.post(`${adminPath}/:ownerId/billing-details`, async (req, res) => {
    if (!valid(req, res, ["name", "company", "email"])) return;
    if (!store) return failure(res, "unavailable", true);
    const ownerId = (req.params as Record<string, string>).ownerId!,
      refused =
        "The billing details were not saved. Enter the invoice recipient, the company name and a valid invoice email; all three are required.";
    if (!/^(0|[1-9]\d{0,8})$/.test(String(req.body.revision)))
      return failure(res, "invalid", true, undefined, refused);
    const r = await store.setStudentBilling(token(res), {
      ownerId,
      name: req.body.name,
      company: req.body.company,
      email: req.body.email,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
    });
    return r.kind === "ready"
      ? res.redirect(303, `${adminPath}/${ownerId}#billing-details`)
      : failure(res, r.kind, true, req.body.operationId, refused);
  });
  // #922 ADMINNAME-01..03: an administrator renames a student.
  app.post(`${adminPath}/:ownerId/display-name`, async (req, res) => {
    if (!valid(req, res, ["display_name"])) return;
    const accounts = options.studentAccounts;
    if (!accounts) return failure(res, "unavailable", true);
    const ownerId = (req.params as Record<string, string>).ownerId!;
    const r = await accounts.rename(token(res), {
      ownerId,
      displayName: req.body.display_name,
    });
    if (r.kind === "ready")
      return res.redirect(303, `${adminPath}/${ownerId}#display-name`);
    if (r.kind === "not-found")
      return res
        .status(404)
        .send(studentGonePage(adminMenuFor(res, "students")));
    return failure(
      res,
      r.kind,
      true,
      undefined,
      "The display name was not saved. Enter 1 to 80 characters without control characters.",
    );
  });
  // #881 ARCH881-01/03, DEL881-01/02, GUARD881-01: archive, unarchive and
  // delete a student. Refusals say why and change nothing.
  for (const action of ["archive", "unarchive", "delete"] as const)
    app.post(`${adminPath}/:ownerId/${action}`, async (req, res) => {
      if (
        !valid(
          req,
          res,
          action === "unarchive"
            ? []
            : action === "archive"
              ? ["reason"]
              : ["reason", "confirm"],
        )
      )
        return;
      const accounts = options.studentAccounts;
      if (!accounts) return failure(res, "unavailable", true);
      const ownerId = (req.params as Record<string, string>).ownerId!;
      if (action === "delete" && req.body.confirm !== "delete")
        return failure(
          res,
          "invalid",
          true,
          undefined,
          "The account was not deleted. Tick the confirmation and give a reason.",
        );
      const r =
        action === "unarchive"
          ? await accounts.unarchive(token(res), { ownerId })
          : await accounts[action === "archive" ? "archive" : "remove"](
              token(res),
              { ownerId, reason: req.body.reason },
            );
      if (r.kind === "ready")
        return action === "delete"
          ? res.send(
              page(
                "Student account deleted",
                `<section class="invoice-workspace portal-workspace">${adminMenuFor(res, "students")}<h1>Student account deleted</h1><p role="status">The student’s account, hours and coaching records were deleted. Change history keeps your reason.</p>${ALL_STUDENTS}</section>`,
              ),
            )
          : res.redirect(303, `${adminPath}/${ownerId}#student-account`);
      if (r.kind === "not-found")
        return res
          .status(404)
          .send(studentGonePage(adminMenuFor(res, "students")));
      if (r.kind === "refused")
        return res
          .status(409)
          .send(
            page(
              "Not changed",
              `<h1>Not changed</h1><p role="alert">${ACCOUNT_REFUSALS[r.reason]}</p><p><a href="${adminPath}/${escape(ownerId)}#student-account">Return to the student</a></p>`,
            ),
          );
      return failure(
        res,
        r.kind,
        true,
        undefined,
        "Nothing was changed. Give a reason of up to 500 characters.",
      );
    });
  // #832 OVR832-01..06/08: a platform administrator changes saved hours;
  // #868 NOHOURS-01/04: or enters them for a period with none saved.
  app.post(`${adminPath}/:ownerId/override`, async (req, res) => {
    if (!valid(req, res, ["month", "action", "hours", "minutes", "reason"]))
      return;
    if (!store) return failure(res, "unavailable", true);
    const minutes = parseCoachingDuration(req.body.hours, req.body.minutes),
      ownerId = (req.params as Record<string, string>).ownerId!;
    if (req.body.action !== "override" || minutes === null)
      return failure(res, "invalid", true);
    const r = await store.overrideCoachingHours(token(res), {
      ownerId,
      month: req.body.month,
      minutes,
      reason: req.body.reason,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
    });
    return r.kind === "ready"
      ? res.redirect(
          303,
          `${adminPath}/${ownerId}?month=${encodeURIComponent(req.body.month)}#hours-changes`,
        )
      : failure(
          res,
          r.kind,
          true,
          req.body.operationId,
          // NOHOURS-04: what to correct, including for an empty period.
          "The hours were not saved. Give a reason, and hours that fit the period and differ from the current figure. To enter hours for a period with none saved, the period must have started and an hourly rate must be in effect for it.",
        );
  });
  // #838 ONEPAGE-01/02: the student's one form saves the entered values and
  // requests the invoice. Each step keeps its own operation and revision.
  app.post(`${memberPath}/request`, async (req, res) => {
    if (
      !valid(req, res, [
        "month",
        "action",
        "hours",
        "minutes",
        "name",
        "email",
        "company",
        "rateId",
        "sample",
        "confirm",
        "saved",
      ])
    )
      return;
    if (!store) return failure(res, "unavailable", false);
    const minutes = parseCoachingDuration(req.body.hours, req.body.minutes);
    if (
      req.body.action !== "request" ||
      req.body.confirm !== "submit" ||
      minutes === null ||
      typeof req.body.email !== "string" ||
      !["true", "false"].includes(req.body.sample)
    )
      return failure(
        res,
        "invalid",
        false,
        undefined,
        "The invoice was not requested and nothing was saved. Enter whole hours and minutes and tick the confirmation.",
        req.body.month,
      );
    const month = req.body.month,
      expected = Number(req.body.revision),
      name = req.body.name,
      email = req.body.email,
      company = req.body.company ?? "";
    // A draft saved exactly as posted is requested as it is, keeping its
    // revision and this form's operation; otherwise the edits are saved first.
    const unchanged =
      typeof req.body.saved === "string" &&
      req.body.saved === draftPrint(minutes, name, email, company);
    let revision = expected,
      operationId = req.body.operationId as string;
    if (!unchanged) {
      const saved = await store.saveCoaching(token(res), {
        month,
        expectedRevision: expected,
        operationId,
        minutes,
        name,
        email,
        company,
      });
      if (saved.kind !== "ready")
        return failure(res, saved.kind, false, operationId, undefined, month);
      revision = saved.value.revision;
      operationId = randomUUID();
    }
    // #903 REQBILL-03: no request until My account has a company name and
    // an invoice email; the hours stay a draft.
    if (options.billingProfiles) {
      const profile = await options.billingProfiles.read(token(res));
      if (profile.kind !== "ready")
        return failure(res, profile.kind, false, operationId, undefined, month);
      if (!profile.value?.company || !profile.value.email)
        return res
          .status(422)
          .send(
            page(
              "Invoice not requested",
              `<h1>Invoice not requested</h1><p role="alert">${unchanged ? "Your hours are" : "Your hours were saved, but they are"} still a draft: the invoice was not requested. ${REQUEST_NEEDS}</p><p><a href="/account#billing">My account</a> · <a href="${memberPath}?month=${encodeURIComponent(month)}">Return to coaching hours</a></p>`,
            ),
          );
    }
    const requested = await store.submitCoaching(token(res), {
      month,
      expectedRevision: revision,
      operationId,
      rateId: req.body.rateId,
      sample: req.body.sample === "true",
    });
    if (requested.kind !== "ready" && unchanged)
      return failure(res, requested.kind, false, operationId, undefined, month);
    if (requested.kind !== "ready")
      return res
        .status(
          {
            denied: 403,
            invalid: 422,
            conflict: 409,
            unavailable: 503,
            "not-found": 404,
          }[requested.kind],
        )
        .send(
          page(
            "Invoice not requested",
            `<h1>Invoice not requested</h1><p role="alert">Your hours were saved, but the invoice was not requested. ${requested.kind === "conflict" ? "This form is out of date: the rate or the period changed since the page opened. Review them and request again." : requested.kind === "unavailable" ? "The outcome is uncertain; reopen the period to see whether it was requested." : "Check the period and rate, then request again."}</p><p><a href="${memberPath}?month=${encodeURIComponent(month)}">Return to coaching hours</a></p>`,
          ),
        );
    return res.redirect(
      303,
      `${memberPath}?month=${encodeURIComponent(month)}&done=requested`,
    );
  });
  // #856 TERMS856-40..47: issue the invoice from a student's saved draft.
  app.post(`${adminPath}/:ownerId/issue-draft`, async (req, res) => {
    const fields = [
      "month",
      "action",
      "reason",
      "confirm",
      "terms",
      "item",
      "description",
    ];
    // ISSUER-03: a typed tax is refused when the server computes HST.
    if (!valid(req, res, store?.tax ? fields : [...fields, "tax"])) return;
    if (!store) return failure(res, "unavailable", true);
    const taxCents = parseInvoiceMoney(req.body.tax),
      terms = postedTerms(req.body.terms),
      line = postedLine(req.body);
    if (
      req.body.action !== "issue-draft" ||
      req.body.confirm !== "issue-draft" ||
      (!store.tax && taxCents === null) ||
      !terms
    )
      return failure(res, "invalid", true);
    if (line === "invalid")
      return failure(res, "invalid", true, undefined, LINE_REFUSED);
    const r = await store.issueCoachingFromDraft(token(res), {
      ownerId: (req.params as Record<string, string>).ownerId!,
      month: req.body.month,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
      reason: req.body.reason,
      ...(store.tax ? {} : { taxCents: taxCents! }),
      ...terms,
      ...line,
    });
    return r.kind === "ready"
      ? res.redirect(303, `/operator/invoices/${r.value.invoiceId}`)
      : failure(
          res,
          r.kind,
          true,
          req.body.operationId,
          "The invoice was not issued. A draft can be issued only after its period has ended, with a reason of up to 500 characters; also check the amount and the current form.",
        );
  });
  // #865 STUNOTE-04: the student recalls a request awaiting review.
  app.post(`${memberPath}/recall`, async (req, res) => {
    if (!valid(req, res, ["month", "action"])) return;
    const month: unknown = req.body.month;
    if (!store)
      return failure(res, "unavailable", false, undefined, undefined, month);
    if (req.body.action !== "recall")
      return failure(res, "invalid", false, undefined, undefined, month);
    const r = await store.recallCoaching(token(res), {
      month: req.body.month,
      expectedRevision: Number(req.body.revision),
      operationId: req.body.operationId,
    });
    if (r.kind !== "ready")
      return failure(
        res,
        r.kind,
        false,
        undefined,
        r.kind === "conflict"
          ? "The request wasn’t recalled: your administrator has already reviewed it, or the page was out of date. Open the period again to see where it stands."
          : undefined,
        month,
      );
    return res.redirect(
      303,
      `${memberPath}?month=${encodeURIComponent(r.value.month)}&done=recalled`,
    );
  });
  for (const action of ["save", "submit", "return", "issue"] as const) {
    const admin = action === "return" || action === "issue",
      base = admin ? `${adminPath}/:ownerId` : memberPath;
    app.post(`${base}/${action}`, async (req, res) => {
      const fields = {
        // ONEPAGE-01: Save draft sends the whole form, request fields too.
        save: [
          "hours",
          "minutes",
          "name",
          "email",
          "company",
          "rateId",
          "sample",
          "confirm",
          "saved",
        ],
        submit: ["rateId", "sample", "confirm"],
        return: ["reason"],
        // ISSUER-03: a typed tax is refused when the server computes HST.
        // #856: the payment terms chosen on the form.
        // #904 ITEM-05: and the invoice line as the administrator left it.
        issue: store?.tax
          ? ["confirm", "terms", "item", "description"]
          : ["tax", "confirm", "terms", "item", "description"],
      }[action];
      if (!valid(req, res, ["month", "action", ...fields])) return;
      const month: unknown = req.body.month;
      if (!store)
        return failure(res, "unavailable", admin, undefined, undefined, month);
      if (
        req.body.action !== action ||
        ((action === "submit" || action === "issue") &&
          req.body.confirm !== action)
      )
        return failure(res, "invalid", admin, undefined, undefined, month);
      const input = {
        month: req.body.month,
        expectedRevision: Number(req.body.revision),
        operationId: req.body.operationId,
      };
      const minutes = parseCoachingDuration(req.body.hours, req.body.minutes),
        taxCents = parseInvoiceMoney(req.body.tax),
        terms = postedTerms(req.body.terms),
        line = action === "issue" ? postedLine(req.body) : {};
      if (line === "invalid")
        return failure(res, "invalid", admin, undefined, LINE_REFUSED, month);
      if (
        (action === "save" && minutes === null) ||
        (action === "issue" && !store?.tax && taxCents === null) ||
        (action === "issue" && !terms) ||
        (action === "submit" && !["true", "false"].includes(req.body.sample))
      )
        return failure(res, "invalid", admin, undefined, undefined, month);
      const r =
        action === "save"
          ? await store.saveCoaching(token(res), {
              ...input,
              minutes: minutes!,
              name: req.body.name,
              email: req.body.email,
              company: req.body.company,
            })
          : action === "submit"
            ? await store.submitCoaching(token(res), {
                ...input,
                rateId: req.body.rateId,
                sample: req.body.sample === "true",
              })
            : action === "return"
              ? await store.returnCoaching(token(res), {
                  ...input,
                  ownerId: (req.params as Record<string, string>).ownerId!,
                  reason: req.body.reason,
                })
              : await store.issueCoaching(token(res), {
                  ...input,
                  ownerId: (req.params as Record<string, string>).ownerId!,
                  ...(store?.tax ? {} : { taxCents: taxCents! }),
                  ...terms,
                  ...line,
                });
      if (r.kind !== "ready")
        return failure(
          res,
          r.kind,
          admin,
          req.body.operationId,
          action === "issue"
            ? "The invoice was not issued. A billing period can be invoiced only after its last day; also check the amount and the current form."
            : undefined,
          month,
        );
      return res.redirect(
        303,
        "invoiceId" in r.value
          ? `/operator/invoices/${r.value.invoiceId}`
          : `${admin ? `${adminPath}/${(req.params as Record<string, string>).ownerId!}` : memberPath}?month=${encodeURIComponent(req.body.month)}${admin ? "" : action === "save" ? "&done=saved" : "&done=requested"}`,
      );
    });
  }
}
