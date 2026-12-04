import { randomUUID } from "node:crypto";
import { archivedStudent } from "./student-accounts.ts";
import type { Pool } from "pg";
import { hash } from "./store.ts";
import {
  practiceTransaction,
  PracticeLifetimeFailure,
  type PracticeTransaction,
} from "./practice-session-lifetime.ts";
import {
  billingItem,
  DEFAULT_BILLING_ITEM,
  invoiceLineEdit,
  invoiceCompany,
  invoiceCents,
  invoiceDate,
  invoiceEvidence,
  invoiceDigest,
  invoicePeriod,
  invoiceText,
  invoiceTotal,
  invoiceUuid,
  salesTaxCents,
  validInvoiceTerms,
  type InvoiceTax,
  type InvoiceTerms,
} from "./simple-invoice-values.ts";
import { normalizedEmail } from "./member-email-access.ts";
import { logBillingChange, logInvoiceChange } from "./staff-change-history.ts";
import {
  nextReminderOn,
  reminderAllowed,
  type InvoiceReminder,
} from "./invoice-reminders.ts";
import {
  DEFAULT_PAYMENT_TERMS,
  PAYMENT_TERMS,
  paymentTerms,
  type PaymentTerms,
  type SimpleInvoiceDocument,
} from "./simple-invoice-views.ts";

import {
  addDays,
  coachingDate,
  coachingMonth,
  coachingPeriodKey,
  coachingSubtotal,
  DEFAULT_PERIODS_FROM,
  defaultPeriodAfter,
  defaultSchedule,
  effectiveSchedules,
  monthPeriod,
  periodContaining,
  periodsInYear,
  periodYears,
  periodOpen,
  periodsAfter,
  PERIODS_AHEAD,
  coachingLineDetail,
  termsLineDetail,
  type BillingSchedule,
  type CoachingPeriod,
  type CoachingRate,
  type CoachingMonth,
  type CoachingSnapshot,
  type PeriodOpening,
} from "./coaching-values.ts";

export type InvoiceFailure = {
  kind: "denied" | "invalid" | "conflict" | "unavailable" | "not-found";
};
export type InvoiceResult<T> = { kind: "ready"; value: T } | InvoiceFailure;
/** INVOICELIST-01: one issued invoice as the administrator's list reads it. */
export interface AdminInvoiceRow {
  id: string;
  revision: number;
  delivery: string;
  number: string | null;
  /** The student's name, or the billed name once the account is deleted. */
  student: string | null;
  totalCents: string;
  paidCents: string;
  refundedCents: string;
  voided: boolean;
  coaching: { month: string; periodStart?: string; periodEnd?: string } | null;
  terms: boolean;
  firstLine: string | null;
  lineCount: number;
  /** #854: the issued date and whether it is a sample, from the snapshot. */
  issuedOn: string;
  sample: boolean;
  /** #856: null on invoices issued before payment terms. */
  dueOn: string | null;
  /** #856: whole days past the due date while overdue; otherwise null. */
  overdueDays: number | null;
}
/** #854: the administrator's invoice list views, in the order they appear. */
export type InvoiceView =
  "all" | "unpaid" | "overdue" | "not-sent" | "paid" | "void";
export const INVOICE_VIEWS: readonly InvoiceView[] = [
  "all",
  "unpaid",
  "overdue",
  "not-sent",
  "paid",
  "void",
];
/**
 * #856: a sent, unpaid, real invoice past its due date (Toronto). An invoice
 * with no due date, a sample, or one not yet sent is never overdue.
 * #910 (owner, 1 December 2026): while invoice email is not set up
 * (`unsent`), the student sees the invoice from issue, so it is overdue from
 * its due date whatever its delivery state.
 */
const overdueSql = (t: string, unsent = false) =>
  `(${t}voided_at IS NULL AND NOT ${t}sample AND ${t}total_cents-${t}paid_cents>0 AND ${unsent ? "" : `${t}delivery='sent' AND `}COALESCE((${t}document->>'dueOn')::date<toronto_today(),false))`;
const overdueDaysSql = (t: string, unsent = false) =>
  `CASE WHEN ${overdueSql(t, unsent)} THEN toronto_today()-(${t}document->>'dueOn')::date END`;
// Fixed SQL conditions per view; request input only chooses among them.
const UNPAID_SQL = "i.voided_at IS NULL AND i.total_cents-i.paid_cents>0",
  NOT_SENT_SQL =
    "i.voided_at IS NULL AND i.delivery IN ('not_sent','sending','unconfirmed')",
  PAID_SQL = "i.voided_at IS NULL AND i.total_cents-i.paid_cents<=0",
  VOID_SQL = "i.voided_at IS NOT NULL";
// #924 (owner, 3 December 2026): a voided invoice is kept but listed only
// under Void, never under All.
const ALL_SQL = "i.voided_at IS NULL";
const VIEW_SQL: Record<InvoiceView, string> = {
  all: ALL_SQL,
  unpaid: UNPAID_SQL,
  overdue: overdueSql("i."),
  "not-sent": NOT_SENT_SQL,
  paid: PAID_SQL,
  void: VOID_SQL,
};
/** #871 INVLIST-01: invoices listed per page. */
export const INVOICE_PAGE = 100;
/** #854: totals across every matching invoice, not only the listed 100. */
export interface InvoiceSummary {
  outstandingCents: number;
  all: number;
  unpaid: number;
  notSent: number;
  paid: number;
  void: number;
  hoursToReview: number;
  /**
   * #856: overdue invoices, and unpaid real money by age. #871 INVAGE-01:
   * Outstanding is that same real money, so its aging lines add up to it;
   * unpaid samples are counted apart and are never money.
   */
  sampleOutstandingCents?: number;
  overdue: number;
  notYetDueCents: number;
  overdue1to30Cents: number;
  overdueOver30Cents: number;
}
export interface InvoicePlan {
  id: string;
  ownerId: string;
  terms: InvoiceTerms;
  state: "offered" | "active" | "cancelled" | "withdrawn";
  /** #869: the reason an administrator gave for withdrawing or cancelling it. */
  endReason?: string | null;
  revision: number;
  nextCycle: number;
}
export interface StoredInvoice {
  id: string;
  /** #844 LINK-01: the student it was issued to; absent once they are gone. */
  ownerId?: string | null;
  document: SimpleInvoiceDocument;
  totalCents: number;
  paidCents: number;
  refundedCents?: number;
  revision: number;
  voidReason: string | null;
  delivery: "not_sent" | "sending" | "sent" | "unconfirmed";
  payments?: InvoicePaymentEvent[];
  /** SVC: present only on a sample invoice that signed test events reached. */
  service?: SampleService;
  /** #856: whole days past the due date while overdue; read by `invoice`. */
  overdueDays?: number | null;
  /** #858: each email attempt, oldest first; read for administrators only. */
  deliveries?: InvoiceDelivery[];
  /** #858 RESEND-03: Sending for more than 10 minutes, so it can be resolved. */
  sendingStuck?: boolean;
  /** #858: the student's current invoice email, to prefill Send again. */
  billingEmail?: string | null;
  /** #883: each reminder attempt, oldest first; read for administrators only. */
  reminders?: InvoiceReminder[];
  /** #883: today in Toronto, for the reminder's wording and 7 days. */
  today?: string;
}
/** #858: one email attempt, or the administrator marking it sent. */
export interface InvoiceDelivery {
  on: string;
  email: string | null;
  again: boolean;
  outcome: "sent" | "unconfirmed" | "marked_sent" | null;
}
/** #921: a student's billing details as an administrator reads them. */
export interface StudentBilling {
  name: string;
  email: string;
  company: string | null;
  revision: number;
}
/** #858 RESEND-03 (owner, 30 November 2026): how long Sending may last. */
export const SENDING_LIMIT_MINUTES = 10;
export type SampleService =
  | { state: "awaiting_payment" }
  | { state: "ready" | "withdrawn"; since: string };
/** Staff-entered or a signed test event. Never a payment-provider confirmation. */
export interface InvoicePaymentEvent {
  /** #859: the entry, so a staff-recorded receipt can be reversed by it. */
  id?: string;
  kind: "receipt" | "refund" | "failure" | "held";
  /** #859 PAYFIX-01: when a mistaken receipt was reversed. */
  reversedOn?: string | null;
  /** #859: why, for staff only; never read for the student. */
  reverseReason?: string | null;
  amountCents: number;
  on: string;
  evidence: string | null;
  verification: "manual_unverified" | "signed_test_event";
  recordedBy?: string;
}
/** #869: a plan an administrator can withdraw or cancel. */
export interface OpenPlan {
  id: string;
  state: "offered" | "active";
  revision: number;
  cadence: "one_time" | "monthly";
  startsOn: string;
  student: string | null;
  totalCents: number;
}
export interface InvoiceOverview {
  plans: InvoicePlan[];
  invoices: StoredInvoice[];
  /** UTC date on the database clock; an offer closes once its start passes. */
  today: string;
  /** Open offers that can't be accepted, by plan ID: the courses no longer offered. */
  unavailable: Record<string, string[]>;
}
export interface InvoiceSettings {
  sample: boolean;
  issuer: string;
  instructions: string;
  /** ISSUER-02: configured invoices only; samples keep an invented typed tax. */
  tax?: InvoiceTax;
  /** #910: no invoice sender, so overdue counts from the due date alone. */
  emailOff?: boolean;
}
const fail = (kind: InvoiceFailure["kind"]): InvoiceFailure => ({ kind });
async function utcToday(tx: PracticeTransaction) {
  return (
    await tx.query<{ today: string }>(
      "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS today",
    )
  ).rows[0]!.today;
}
/** #856: new invoices are dated in Toronto, so an evening issue is not tomorrow. */
async function torontoToday(tx: PracticeTransaction) {
  return (
    await tx.query<{ today: string }>(
      "SELECT to_char(toronto_today(),'YYYY-MM-DD') AS today",
    )
  ).rows[0]!.today;
}
/**
 * #856: the next number in the real or sample series. The row stays locked
 * until the issuing transaction ends, so concurrent issues queue for it and a
 * rolled-back issue leaves no gap. Call it only once nothing else can refuse.
 */
/**
 * #906 INVNUM-01..03: the next real number, DN-YYYY-NNNN for the Toronto
 * issue year, from that year's counter row inside the issuing transaction;
 * never reused. Samples keep their own SAMPLE- series (#856).
 */
async function nextNumber(tx: PracticeTransaction, sample: boolean) {
  if (sample) {
    const n = (
      await tx.query<{ issued: number }>(
        "UPDATE simple_invoice_numbers SET next=next+1 WHERE series='sample' RETURNING next-1 AS issued",
      )
    ).rows[0]!.issued;
    return `SAMPLE-${String(n).padStart(4, "0")}`;
  }
  return (
    await tx.query<{ number: string }>(
      "SELECT allocate_invoice_number(toronto_today()) AS number",
    )
  ).rows[0]!.number;
}
/** #856: the dates and terms every new invoice prints. */
async function issueDates(tx: PracticeTransaction, terms: PaymentTerms) {
  const issuedOn = await torontoToday(tx);
  return {
    issuedOn,
    terms,
    dueOn: addDays(issuedOn, PAYMENT_TERMS[terms].days),
  };
}
const planColumns =
  'id,owner_id AS "ownerId",terms,state,revision,next_cycle AS "nextCycle",end_reason AS "endReason"';
const invoiceColumns =
  'id,document,total_cents AS "totalCents",paid_cents AS "paidCents",refunded_cents AS "refundedCents",revision,delivery,void_reason AS "voidReason"';
const decodeInvoice = (row: StoredInvoice): StoredInvoice => ({
  ...row,
  totalCents: Number(row.totalCents),
  paidCents: Number(row.paidCents),
  refundedCents: Number(row.refundedCents ?? 0),
  document: {
    ...row.document,
    paidCents: Number(row.paidCents),
    ...(Number(row.refundedCents ?? 0)
      ? { refundedCents: Number(row.refundedCents) }
      : {}),
    ...(row.voidReason ? { voidReason: row.voidReason } : {}),
  },
});
/** TERMSINV318: the student's current terms, saved recipient and live invoice. */
export interface CoachingTermsInvoiceView {
  terms: {
    id: string;
    version: number;
    priceCents: number;
    startsOn: string;
    endsOn: string;
  } | null;
  recipient: { name: string; email: string; company: string | null } | null;
  invoiceId: string | null;
  /**
   * TERMSINV318-08: live invoices for earlier versions whose coaching period
   * overlaps the current one, listed while the current version is unbilled.
   */
  earlier: {
    version: number;
    startsOn: string;
    endsOn: string;
    invoiceId: string;
  }[];
}
export type CoachingStatus =
  "not_started" | "draft" | "returned" | "submitted" | "invoiced" | "voided";
/** Calendar arithmetic on YYYY-MM strings. */
/** A saved coaching month as listed in the Saved months table. */
export interface SavedCoachingMonth {
  month: string;
  /** #832: the period's first and last day; a calendar month for YYYY-MM keys. */
  periodStart?: string;
  periodEnd?: string;
  state: string;
  minutes: number;
  returned?: boolean;
  submittedCents?: number | string | null;
  invoiceId?: string | null;
  totalCents?: string | null;
  paidCents?: string | null;
  refundedCents?: string | null;
  voided?: boolean;
  /** OVR832-07: an administrator changed this period's hours at least once. */
  overridden?: boolean;
  /** #868 NOHOURS-02: an administrator entered this period's hours. */
  entered?: boolean;
  /** #863 STUDUE-02/03: the invoice's due date once sent, and whether it is overdue. */
  dueOn?: string | null;
  overdue?: boolean;
  /** #865 STUNOTE-01: why an administrator returned the hours, if they did. */
  returnReason?: string | null;
  /** #865 STUNOTE-02: the current invoice was issued from the saved draft. */
  issuedFromDraft?: boolean;
}
/**
 * #865 STUNOTE-01: a period needs the student's attention while it was
 * returned for correction, an administrator changed or entered its hours and
 * it is not invoiced yet, or its invoice is void or still has an amount due.
 * The header marker counts the same periods (ATTENTION_SQL below).
 */
export function needsAttention(m: SavedCoachingMonth) {
  if (m.state === "invoiced")
    return Boolean(
      m.voided ||
      (m.totalCents != null && Number(m.paidCents ?? 0) < Number(m.totalCents)),
    );
  return Boolean(
    (m.state === "draft" && m.returned) || m.overridden || m.entered,
  );
}
const ATTENTION_SQL = `(m.state='invoiced' AND (i.voided_at IS NOT NULL OR i.paid_cents<i.total_cents))
  OR (m.state='draft' AND m.return_reason IS NOT NULL)
  OR (m.state<>'invoiced' AND EXISTS(SELECT 1 FROM coaching_hours_overrides o WHERE o.owner_id=m.owner_id AND o.month=m.month))`;
/** OVR832-07: one administrator change to a period's hours, newest first. */
export interface CoachingHoursOverride {
  previousMinutes: number;
  minutes: number;
  reason: string;
  /** What the period was when it was changed; "new" when it had no hours
   * and an administrator entered them (#868). */
  state: "draft" | "submitted" | "new";
  changedAt: Date;
  /** Administrators only; null when no name is set or for the student. */
  actorName: string | null;
}

export function shiftMonth(month: string, by: number) {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
}
/** #856: a form without a terms field is the same request as Net 15, so a
 * retry from either replays the same invoice. */
function withoutDefaultTerms<T extends { terms?: PaymentTerms }>(input: T) {
  return input.terms === DEFAULT_PAYMENT_TERMS
    ? { ...input, terms: undefined }
    : input;
}

export function simpleInvoiceStore(pool: Pool, settings: InvoiceSettings) {
  // #910: the overdue rule for this service, fixed when the store starts.
  const unsent = settings.emailOff === true,
    OVERDUE_SQL = overdueSql("i.", unsent),
    OVERDUE_DAYS_SQL = overdueDaysSql("i.", unsent),
    viewSql = (view: InvoiceView) =>
      view === "overdue" ? OVERDUE_SQL : VIEW_SQL[view];
  async function run<T>(
    token: string,
    admin: boolean,
    use: (
      tx: PracticeTransaction,
      actor: string,
      expiry: Date,
    ) => Promise<InvoiceResult<T>>,
  ): Promise<InvoiceResult<T>> {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
      return fail("denied");
    try {
      return await practiceTransaction(pool, async (tx) => {
        const actor = (
          await tx.query<{ id: string; kind: string; expires: Date }>(
            "SELECT id,kind,expires_at AS expires FROM principals WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE",
            [hash(token)],
          )
        ).rows[0];
        if (!actor || actor.kind !== (admin ? "staff" : "member"))
          throw new PracticeLifetimeFailure("denied");
        await tx.observe([actor.expires]);
        if (admin) {
          const role = (
            await tx.query<{ role: string }>(
              "SELECT role FROM authorized_staff_profiles WHERE principal_id=$1 FOR SHARE",
              [actor.id],
            )
          ).rows[0];
          if (role?.role !== "platform_admin")
            throw new PracticeLifetimeFailure("denied");
        }
        const result = await use(tx, actor.id, actor.expires);
        await tx.observe([actor.expires]);
        return result;
      });
    } catch (error) {
      return fail(
        error instanceof PracticeLifetimeFailure && error.kind === "denied"
          ? "denied"
          : "unavailable",
      );
    }
  }
  async function owner(tx: PracticeTransaction, id: string, durable = false) {
    const row = (
      await tx.query<{ expires: Date }>(
        "SELECT p.expires_at AS expires FROM principals p JOIN learners l ON l.id=p.id WHERE p.id=$1 AND p.kind='member' AND p.revoked_at IS NULL AND ($2::boolean OR p.expires_at>clock_timestamp()) FOR SHARE OF p",
        [id, durable],
      )
    ).rows[0];
    if (!row) throw new PracticeLifetimeFailure("denied");
    if (!durable) await tx.observe([row.expires]);
    const w = await tx.query(
      "SELECT id FROM workspaces WHERE id=$1 AND owner_principal_id=$1 AND deleting_at IS NULL FOR UPDATE",
      [id],
    );
    if (!w.rowCount) throw new PracticeLifetimeFailure("denied");
  }
  /** #881 ARCH881-02: the student is archived; checked after `owner`. */
  const archived = async (tx: PracticeTransaction, id: string) =>
    Boolean(
      (
        await tx.query<{ archived: boolean }>(
          `SELECT ${archivedStudent("$1")} AS archived`,
          [id],
        )
      ).rows[0]?.archived,
    );
  /**
   * #858 RESEND-03: an invoice left Sending for more than 10 minutes (or
   * claimed before attempts were kept) can be resolved by hand.
   */
  const stuck = async (tx: PracticeTransaction, invoiceId: string) =>
    Boolean(
      (
        await tx.query<{ stuck: boolean }>(
          `SELECT COALESCE(max(started_at)<clock_timestamp()-interval '${SENDING_LIMIT_MINUTES} minutes',true) AS stuck FROM simple_invoice_deliveries WHERE invoice_id=$1`,
          [invoiceId],
        )
      ).rows[0]?.stuck,
    );
  /**
   * #883: each reminder attempt. One still being handed over after 10
   * minutes is unconfirmed, so it can be tried again.
   */
  const reminders = async (tx: PracticeTransaction, invoiceId: string) =>
    (
      await tx.query<InvoiceReminder>(
        `SELECT to_char(started_at AT TIME ZONE 'America/Toronto','YYYY-MM-DD') AS "on",email,
                CASE WHEN outcome IS NULL AND started_at<clock_timestamp()-interval '${SENDING_LIMIT_MINUTES} minutes' THEN 'unconfirmed' ELSE outcome END AS outcome
           FROM simple_invoice_reminders WHERE invoice_id=$1 ORDER BY started_at,id`,
        [invoiceId],
      )
    ).rows;
  /** #858: Sending that is still in progress, so nothing else may change it. */
  const inFlight = async (
    tx: PracticeTransaction,
    invoice: { id: string; delivery: string },
  ) => invoice.delivery === "sending" && !(await stuck(tx, invoice.id));
  async function replay<T>(
    tx: PracticeTransaction,
    actor: string,
    key: string,
    digest: string,
  ): Promise<InvoiceResult<T> | null> {
    const previous = (
      await tx.query<{ digest: string; result: T }>(
        "SELECT digest,result FROM simple_invoice_operations WHERE actor_id=$1 AND operation_id=$2",
        [actor, key],
      )
    ).rows[0];
    return previous
      ? previous.digest === digest
        ? { kind: "ready", value: previous.result }
        : fail("conflict")
      : null;
  }
  async function remember<T>(
    tx: PracticeTransaction,
    actor: string,
    key: string,
    digest: string,
    value: T,
  ): Promise<InvoiceResult<T>> {
    await tx.query(
      "INSERT INTO simple_invoice_operations(actor_id,operation_id,digest,result) VALUES($1,$2,$3,$4)",
      [actor, key, digest, JSON.stringify(value)],
    );
    return { kind: "ready", value };
  }
  /** #40 CHANGELOG-04: inside the change's transaction, so neither happens alone. */
  const logChange = logBillingChange;
  // Course IDs in these terms that are no longer offered to this member as
  // the exact published version and title they were proposed with.
  async function unofferedCourses(
    tx: PracticeTransaction,
    ownerId: string,
    terms: InvoiceTerms,
    current = true,
  ) {
    const missing: string[] = [];
    for (const course of terms.courses) {
      const row = (
        await tx.query<{ title: string }>(
          `SELECT title FROM content_versions c WHERE id=$1 AND version=$2 AND state='published' AND kind='lesson' AND NOT requires_qualified_signoff AND (NOT $4::boolean OR version=(SELECT max(version) FROM content_versions WHERE id=c.id AND state='published')) AND member_content_eligible($3,id,version) FOR SHARE`,
          [course.id, course.version, ownerId, current],
        )
      ).rows[0];
      if (!row || row.title !== course.description) missing.push(course.id);
    }
    return missing;
  }
  const coursesEligible = async (
    tx: PracticeTransaction,
    ownerId: string,
    terms: InvoiceTerms,
    current = true,
  ) => !(await unofferedCourses(tx, ownerId, terms, current)).length;
  async function issue(
    tx: PracticeTransaction,
    plan: InvoicePlan,
    name: string,
    email: string,
    cycle: number,
    company: string | null,
  ) {
    const id = randomUUID(),
      period = invoicePeriod(plan.terms.startsOn, cycle);
    const document: SimpleInvoiceDocument & { recipientEmail: string } = {
      // #856: course billing has no form, so it takes the default terms.
      number: await nextNumber(tx, plan.terms.sample),
      ...(await issueDates(tx, DEFAULT_PAYMENT_TERMS)),
      issuer: plan.terms.issuer,
      billedTo: name,
      ...(company ? { billedToCompany: company } : {}),
      recipientEmail: email,
      lines: plan.terms.courses.map((c) => ({
        description: `${c.description} · ${c.id} version ${c.version}`,
        amountCents: c.amountCents,
      })),
      billing:
        plan.terms.cadence === "one_time"
          ? { kind: "one_time" }
          : {
              kind: "recurring",
              periodStart: period.start,
              periodEnd: period.end,
            },
      currency: "CAD",
      taxCents: plan.terms.taxCents,
      paidCents: 0,
      instructions: plan.terms.instructions,
      sample: plan.terms.sample,
      ...(plan.terms.tax ? { tax: plan.terms.tax } : {}),
    };
    await tx.query(
      "INSERT INTO simple_invoices(id,plan_id,owner_id,cycle,document,sample,total_cents) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [
        id,
        plan.id,
        plan.ownerId,
        cycle,
        JSON.stringify(document),
        plan.terms.sample,
        invoiceTotal(plan.terms),
      ],
    );
    await tx.query(
      "UPDATE simple_invoice_plans SET next_cycle=$2,revision=revision+1 WHERE id=$1",
      [plan.id, cycle + 1],
    );
    return id;
  }
  // A signed-in administrator's run is logged; the scheduled worker has no actor.
  async function due(
    tx: PracticeTransaction,
    actor?: string,
  ): Promise<InvoiceResult<{ created: number }>> {
    const candidates = (
      await tx.query<{ id: string; owner_id: string }>(
        `SELECT b.id,b.owner_id FROM simple_invoice_plans b JOIN principals p ON p.id=b.owner_id JOIN workspaces w ON w.id=b.workspace_id WHERE b.state='active' AND b.accepted_at IS NOT NULL AND b.recipient_name IS NOT NULL AND b.recipient_email IS NOT NULL AND b.terms->>'cadence'='monthly' AND b.next_cycle<=1200 AND ((b.terms->>'startsOn')::date+make_interval(months=>b.next_cycle))::date<=toronto_today() AND p.revoked_at IS NULL AND w.deleting_at IS NULL AND NOT ${archivedStudent("b.owner_id")} ORDER BY b.owner_id,b.id LIMIT 50`,
      )
    ).rows;
    let created = 0;
    for (const candidate of candidates) {
      await owner(tx, candidate.owner_id, true);
      // #881: archived after the candidates were read.
      if (await archived(tx, candidate.owner_id)) continue;
      const plan = (
        await tx.query<
          InvoicePlan & { name: string; email: string; company?: string | null }
        >(
          `SELECT ${planColumns},recipient_name AS name,recipient_email AS email,recipient_company AS company FROM simple_invoice_plans WHERE id=$1 FOR UPDATE`,
          [candidate.id],
        )
      ).rows[0];
      if (!plan || plan.state !== "active" || plan.nextCycle > 1200) continue;
      // #871 INVDATE-02: a cycle falls due on its first day in Toronto, the
      // day the invoice is dated, so it is never dated before its period.
      const period = invoicePeriod(plan.terms.startsOn, plan.nextCycle),
        today = await torontoToday(tx);
      if (
        period.start > today ||
        !(await coursesEligible(tx, plan.ownerId, plan.terms, false))
      )
        continue;
      const invoiceId = await issue(
        tx,
        plan,
        plan.name,
        plan.email,
        plan.nextCycle,
        plan.company ?? null,
      );
      if (actor)
        await logChange(tx, actor, "monthly_invoice_issued", {
          memberId: plan.ownerId,
          amountCents: invoiceTotal(plan.terms),
          invoiceId,
        });
      created++;
    }
    return { kind: "ready", value: { created } };
  }
  const rateColumns = 'id,effective_month AS "effectiveMonth",cents,version';
  /**
   * The Toronto month and date; periods follow the date. #871: UTC put the
   * coaching pages a day, and on the 1st a month, ahead in the evening.
   */
  async function coachingClock(tx: PracticeTransaction) {
    return (
      await tx.query<{ month: string; date: string }>(
        "SELECT to_char(toronto_today(),'YYYY-MM') AS month,to_char(toronto_today(),'YYYY-MM-DD') AS date",
      )
    ).rows[0]!;
  }
  const coachingToday = async (tx: PracticeTransaction) =>
    (await coachingClock(tx)).month;
  /** #832: every version an administrator saved of the student's billing period. */
  async function storedSchedules(tx: PracticeTransaction, ownerId: string) {
    return (
      await tx.query<BillingSchedule>(
        `SELECT version,unit,days,to_char(starts_on,'YYYY-MM-DD') AS "startsOn",
                to_char(created_at AT TIME ZONE 'America/Toronto','YYYY-MM-DD') AS "setOn"
         FROM coaching_billing_schedules WHERE owner_id=$1 ORDER BY version`,
        [ownerId],
      )
    ).rows;
  }
  /**
   * #902 WEEK-01: with none saved, the company-wide two-week periods. Before
   * #902 such a student reported calendar months; the periods then start
   * with the first one after the last saved month, so no day is reported
   * twice.
   */
  async function defaultPeriods(tx: PracticeTransaction, ownerId: string) {
    const saved = (
      await tx.query<{ last: string | null }>(
        "SELECT to_char(max(period_end),'YYYY-MM-DD') AS last FROM coaching_months WHERE owner_id=$1 AND length(month)=7",
        [ownerId],
      )
    ).rows[0]?.last;
    return defaultSchedule(
      saved && saved >= DEFAULT_PERIODS_FROM
        ? defaultPeriodAfter(saved)
        : DEFAULT_PERIODS_FROM,
    );
  }
  /** #904: the item that starts the student's coaching invoice lines. */
  async function billingItemOf(tx: PracticeTransaction, ownerId: string) {
    return (
      (
        await tx.query<{ item: string; revision: number }>(
          "SELECT item,revision FROM coaching_billing_items WHERE owner_id=$1",
          [ownerId],
        )
      ).rows[0] ?? { item: DEFAULT_BILLING_ITEM, revision: 0 }
    );
  }
  /**
   * #906: a coaching line keeps its item and the text after it apart for
   * the invoice table, and the two joined as its description.
   */
  const lineParts = (l: { item: string; description: string }) => ({
    description: `${l.item} · ${l.description}`,
    item: l.item,
    detail: l.description,
  });
  /** The periods the student reports by: an administrator's, else the default. */
  async function billingSchedules(tx: PracticeTransaction, ownerId: string) {
    const stored = await storedSchedules(tx, ownerId);
    return stored.length ? stored : [await defaultPeriods(tx, ownerId)];
  }
  /** #923: the company-wide openings and this student's own. */
  async function periodOpenings(tx: PracticeTransaction, ownerId: string) {
    return (
      await tx.query<PeriodOpening>(
        `SELECT to_char(period_start,'YYYY-MM-DD') AS start,owner_id IS NOT NULL AS own,open
         FROM coaching_period_openings WHERE owner_id=$1 OR owner_id IS NULL`,
        [ownerId],
      )
    ).rows;
  }
  /** #923: a student may add or change hours in this saved or new period. */
  async function studentMayChange(
    tx: PracticeTransaction,
    ownerId: string,
    p: { key: string; start: string; end: string },
  ) {
    return periodOpen(await periodOpenings(tx, ownerId), p);
  }
  /**
   * PERIOD832-02/05: the period a key names for hours not saved yet, or null
   * when it has not started, is not one of the student's periods, or is a
   * calendar month that their defined periods reach into.
   */
  function openPeriod(
    schedules: BillingSchedule[],
    key: string,
    clock: { month: string; date: string },
  ): CoachingPeriod | null {
    const first = effectiveSchedules(schedules)[0]?.startsOn;
    if (key.length === 7) {
      const month = monthPeriod(key);
      return key <= clock.month && (!first || month.end < first) ? month : null;
    }
    const period = key <= clock.date ? periodContaining(schedules, key) : null;
    return period?.start === key ? period : null;
  }
  async function coachingEntry(
    tx: PracticeTransaction,
    memberId: string,
    month: string,
  ): Promise<CoachingMonth | null> {
    const row = (
      await tx.query<CoachingMonth>(
        `SELECT month,minutes,name,email,company,state,revision,submitted_revision AS "submittedRevision",invoice_id AS "invoiceId",previous_invoice_id AS "previousInvoiceId",return_reason AS "returnReason",to_char(period_start,'YYYY-MM-DD') AS "periodStart",to_char(period_end,'YYYY-MM-DD') AS "periodEnd" FROM coaching_months WHERE owner_id=$1 AND month=$2 FOR UPDATE`,
        [memberId, month],
      )
    ).rows[0];
    if (!row) return null;
    const snapshot =
      row.submittedRevision === null
        ? null
        : ((
            await tx.query<{ snapshot: CoachingSnapshot }>(
              "SELECT snapshot FROM coaching_submissions WHERE owner_id=$1 AND month=$2 AND revision=$3",
              [memberId, month, row.submittedRevision],
            )
          ).rows[0]?.snapshot ?? null);
    return { ...row, snapshot };
  }
  const currentTerms = async (tx: PracticeTransaction, ownerId: string) =>
    (
      await tx.query<CoachingTermsInvoiceView["terms"] & {}>(
        `SELECT id,version,price_cents AS "priceCents",to_char(starts_on,'YYYY-MM-DD') AS "startsOn",to_char(ends_on,'YYYY-MM-DD') AS "endsOn" FROM coaching_terms WHERE owner_id=$1 ORDER BY version DESC LIMIT 1`,
        [ownerId],
      )
    ).rows[0] ?? null;
  const recipient = async (tx: PracticeTransaction, ownerId: string) =>
    (
      await tx.query<{ name: string; email: string; company: string | null }>(
        "SELECT name,email,company FROM billing_profiles WHERE owner_id=$1",
        [ownerId],
      )
    ).rows[0] ?? null;
  /**
   * #868 NOHOURS-01/04: an administrator enters hours for a started period
   * the student left empty. The period is submitted at once, exactly as the
   * student's own request would be: at the rate in effect on its first day,
   * to the saved billing recipient or else the student's name with no email.
   */
  async function enterCoachingHours(
    tx: PracticeTransaction,
    actor: string,
    input: {
      ownerId: string;
      month: string;
      minutes: number;
      reason: string;
      expectedRevision: number;
      operationId: string;
    },
    digest: string,
  ): Promise<InvoiceResult<{ month: string; revision: number }>> {
    if (input.expectedRevision !== 0) return fail("conflict");
    const period = openPeriod(
      await billingSchedules(tx, input.ownerId),
      input.month,
      await coachingClock(tx),
    );
    const rate = (
      await tx.query<CoachingRate>(
        `SELECT ${rateColumns} FROM coaching_rates WHERE owner_id=$1 AND effective_month<=$2 ORDER BY effective_month DESC,version DESC LIMIT 1`,
        [input.ownerId, input.month.slice(0, 7)],
      )
    ).rows[0];
    const subtotalCents = rate
      ? coachingSubtotal(input.minutes, rate.cents)
      : null;
    if (
      !period ||
      input.minutes === 0 ||
      input.minutes > period.days * 1440 ||
      subtotalCents === null
    )
      return fail("invalid");
    const to = await recipient(tx, input.ownerId),
      name =
        to?.name ||
        (
          await tx.query<{ displayName: string | null }>(
            'SELECT display_name AS "displayName" FROM learners WHERE id=$1',
            [input.ownerId],
          )
        ).rows[0]?.displayName ||
        "Student",
      email = to?.email ?? "",
      company = to?.company ?? null,
      snapshot: CoachingSnapshot = {
        month: input.month,
        ...(input.month.length === 10
          ? { periodStart: period.start, periodEnd: period.end }
          : {}),
        minutes: input.minutes,
        rate: rate!,
        subtotalCents,
        name,
        email,
        ...(company ? { company } : {}),
        sample: settings.sample,
      };
    // The student may have saved hours since the read above; that save wins
    // and this form is out of date.
    if (
      !(
        await tx.query(
          "INSERT INTO coaching_months(owner_id,month,minutes,name,email,state,revision,submitted_revision,company,period_start,period_end) VALUES($1,$2,$3,$4,$5,'submitted',1,1,$6,$7,$8) ON CONFLICT(owner_id,month) DO NOTHING",
          [
            input.ownerId,
            input.month,
            input.minutes,
            name,
            email,
            company,
            period.start,
            period.end,
          ],
        )
      ).rowCount
    )
      return fail("conflict");
    await tx.query(
      "INSERT INTO coaching_submissions(owner_id,month,revision,snapshot) VALUES($1,$2,$3,$4)",
      [input.ownerId, input.month, 1, JSON.stringify(snapshot)],
    );
    await tx.query(
      "INSERT INTO coaching_hours_overrides(id,owner_id,month,previous_minutes,minutes,reason,state,revision,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [
        randomUUID(),
        input.ownerId,
        input.month,
        0,
        input.minutes,
        input.reason.trim(),
        "new",
        1,
        actor,
      ],
    );
    await logChange(tx, actor, "hours_entered", {
      memberId: input.ownerId,
      month: input.month,
      reason: input.reason,
    });
    return remember(tx, actor, input.operationId, digest, {
      month: input.month,
      revision: 1,
    });
  }
  /**
   * #856: what issuing coaching hours checks before anything is written, so
   * a refusal leaves no number used and nothing half done. Shared by the
   * reviewed path and issuing from a draft.
   */
  async function coachingInvoiceMoney(
    tx: PracticeTransaction,
    input: { ownerId: string; month: string; taxCents?: number },
    snapshot: CoachingSnapshot,
  ): Promise<InvoiceFailure | { taxCents: number; total: number }> {
    const taxCents = settings.tax
        ? salesTaxCents(snapshot.subtotalCents, settings.tax)
        : input.taxCents!,
      total = snapshot.subtotalCents + taxCents;
    if (
      snapshot.subtotalCents <= 0 ||
      !invoiceCents(total) ||
      !invoiceText(settings.issuer, 500) ||
      !invoiceText(settings.instructions, 2000)
    )
      return fail("invalid");
    if (
      (
        await tx.query(
          "SELECT id FROM simple_invoices WHERE owner_id=$1 AND coaching_month=$2 AND void_reason IS NULL FOR UPDATE",
          [input.ownerId, input.month],
        )
      ).rowCount
    )
      return fail("conflict");
    return { taxCents, total };
  }
  /** Issues the checked coaching invoice and marks the period invoiced. */
  async function writeCoachingInvoice(
    tx: PracticeTransaction,
    actor: string,
    input: {
      ownerId: string;
      month: string;
      terms?: PaymentTerms;
      /** #904 ITEM-05: the line as the administrator edited it. */
      line?: { item: string; description: string };
    },
    entry: CoachingMonth,
    snapshot: CoachingSnapshot,
    money: { taxCents: number; total: number },
    issuedFromDraft = false,
  ) {
    const { taxCents, total } = money,
      invoiceId = randomUUID(),
      edited = invoiceLineEdit(input.line);
    const document: SimpleInvoiceDocument & { recipientEmail: string } = {
      number: await nextNumber(tx, snapshot.sample),
      ...(await issueDates(tx, input.terms ?? DEFAULT_PAYMENT_TERMS)),
      issuer: settings.issuer,
      billedTo: snapshot.name,
      ...(snapshot.company ? { billedToCompany: snapshot.company } : {}),
      recipientEmail: snapshot.email,
      lines: [
        {
          // #904 ITEM-01/02/05, #906: the item and the text after it, as the
          // administrator issued them, else the student's billing item, then
          // their name and the period. Fixed on the invoice when it is issued.
          ...lineParts(
            edited ?? {
              item: (await billingItemOf(tx, input.ownerId)).item,
              description: coachingLineDetail(
                {
                  key: input.month,
                  start: entry.periodStart,
                  end: entry.periodEnd,
                },
                snapshot.name,
              ),
            },
          ),
          amountCents: snapshot.subtotalCents,
        },
      ],
      billing: { kind: "one_time" },
      currency: "CAD",
      taxCents,
      paidCents: 0,
      instructions: settings.instructions,
      sample: snapshot.sample,
      ...(settings.tax ? { tax: settings.tax } : {}),
      coaching: {
        month: snapshot.month,
        ...(input.month.length === 10
          ? { periodStart: entry.periodStart, periodEnd: entry.periodEnd }
          : {}),
        minutes: snapshot.minutes,
        rateCents: snapshot.rate.cents,
        rateVersion: snapshot.rate.version,
        rateId: snapshot.rate.id,
        submissionRevision: entry.submittedRevision!,
        replacesInvoiceId: entry.previousInvoiceId,
        ...(issuedFromDraft ? { issuedFromDraft: true as const } : {}),
      },
    };
    await tx.query(
      "INSERT INTO simple_invoices(id,owner_id,cycle,document,sample,total_cents,coaching_month) VALUES($1,$2,0,$3,$4,$5,$6)",
      [
        invoiceId,
        input.ownerId,
        JSON.stringify(document),
        snapshot.sample,
        total,
        input.month,
      ],
    );
    await tx.query(
      "UPDATE coaching_months SET state='invoiced',revision=revision+1,invoice_id=$3 WHERE owner_id=$1 AND month=$2",
      [input.ownerId, input.month, invoiceId],
    );
    await logChange(tx, actor, "coaching_invoice_issued", {
      memberId: input.ownerId,
      month: input.month,
      amountCents: total,
      invoiceId,
    });
    return invoiceId;
  }
  return {
    async coachingOverview(
      token: string,
      month?: string,
      ownerId?: string,
      /** #902 WEEK-02: open the latest started period of this year. */
      year?: number,
    ) {
      if (
        (month !== undefined && !coachingPeriodKey(month)) ||
        (ownerId !== undefined && !invoiceUuid(ownerId)) ||
        (year !== undefined &&
          (month !== undefined ||
            !Number.isSafeInteger(year) ||
            year < 1 ||
            year > 9999))
      )
        return fail("invalid");
      return run(token, ownerId !== undefined, async (tx, actor) => {
        const memberId = ownerId ?? actor;
        // WALK44-01: the administrator is already authorized, so say plainly
        // when no student account has this reference any more.
        if (
          ownerId !== undefined &&
          !(
            await tx.query(
              `SELECT true AS student_present FROM principals p JOIN learners l ON l.id=p.id
               JOIN workspaces w ON w.id=p.id AND w.owner_principal_id=p.id AND w.deleting_at IS NULL
               WHERE p.id=$1 AND p.kind='member'`,
              [ownerId],
            )
          ).rowCount
        )
          return fail("not-found");
        await owner(tx, memberId, ownerId !== undefined);
        // PERIOD832-02: with a billing period in force the page opens on the
        // current period; otherwise on the calendar month, as before #832.
        // #902: every student has periods now, the default two weeks unless
        // an administrator set others; a calendar month opens only before
        // the first one.
        const clock = await coachingClock(tx),
          today = clock.month,
          schedules = await billingSchedules(tx, memberId),
          current = periodContaining(schedules, clock.date),
          // #923: a student is offered only started periods an
          // administrator opened; the administrator sees every one.
          student = ownerId === undefined,
          openings = await periodOpenings(tx, memberId),
          offered = (periods: CoachingPeriod[]) =>
            student ? periods.filter((p) => periodOpen(openings, p)) : periods,
          groups = periodYears(schedules, clock.date)
            .reverse()
            .map((y) => ({
              year: y,
              periods: offered(periodsInYear(schedules, y, clock.date)),
            }))
            .filter((g) => g.periods.length),
          chosenYear =
            year === undefined
              ? undefined
              : offered(periodsInYear(schedules, year, clock.date))[0]?.key;
        if (year !== undefined && !chosenYear) return fail("invalid");
        const selected =
            month ??
            chosenYear ??
            (student ? groups[0]?.periods[0]?.key : current?.key) ??
            today,
          shownYear = Number(
            (selected.length === 10 ? selected : `${selected}-01`).slice(0, 4),
          );
        const rates = (
          await tx.query<CoachingRate>(
            `SELECT ${rateColumns} FROM coaching_rates WHERE owner_id=$1 ORDER BY version DESC`,
            [memberId],
          )
        ).rows;
        const entry = await coachingEntry(tx, memberId, selected);
        // Saved hours keep their own dates; otherwise the key must name a
        // period the student could report now. Only the unasked opening view
        // may have none, before a first period starts.
        const started: CoachingPeriod | null = entry
            ? {
                key: selected,
                start: entry.periodStart,
                end: entry.periodEnd,
                days:
                  (Date.parse(entry.periodEnd) -
                    Date.parse(entry.periodStart)) /
                    86400000 +
                  1,
              }
            : openPeriod(schedules, selected, clock),
          // #923 PERIODOPEN-01/03: a student sees a closed period only when
          // they saved hours in it; then it is read only.
          open = started !== null && periodOpen(openings, started),
          period = entry || !student || open ? started : null;
        if (!period && month !== undefined) return fail("invalid");
        // HOURTABLE-01: each saved month with its amount and invoice state.
        const months = (
          await tx.query<SavedCoachingMonth>(
            `SELECT m.month,to_char(m.period_start,'YYYY-MM-DD') AS "periodStart",to_char(m.period_end,'YYYY-MM-DD') AS "periodEnd",
                    m.state,m.minutes,m.return_reason IS NOT NULL AS returned,
                    (SELECT (s.snapshot->>'subtotalCents')::bigint FROM coaching_submissions s
                     WHERE s.owner_id=m.owner_id AND s.month=m.month AND s.revision=m.submitted_revision) AS "submittedCents",
                    m.invoice_id AS "invoiceId",i.total_cents::text AS "totalCents",
                    i.paid_cents::text AS "paidCents",i.refunded_cents::text AS "refundedCents",i.voided_at IS NOT NULL AS voided,
                    CASE WHEN ${unsent ? "true" : "i.delivery='sent'"} THEN i.document->>'dueOn' END AS "dueOn",
                    COALESCE(${OVERDUE_SQL},false) AS overdue,
                    EXISTS(SELECT 1 FROM coaching_hours_overrides o WHERE o.owner_id=m.owner_id AND o.month=m.month) AS overridden,
                    EXISTS(SELECT 1 FROM coaching_hours_overrides o WHERE o.owner_id=m.owner_id AND o.month=m.month AND o.state='new') AS entered,
                    m.return_reason AS "returnReason",
                    EXISTS(SELECT 1 FROM coaching_admin_issues a WHERE a.owner_id=m.owner_id AND a.month=m.month AND a.revision=m.submitted_revision) AS "issuedFromDraft"
             FROM coaching_months m LEFT JOIN simple_invoices i ON i.id=m.invoice_id
             WHERE m.owner_id=$1 ORDER BY m.period_start DESC LIMIT 100`,
            [memberId],
          )
        ).rows;
        // OVR832-07: each administrator change to this period's hours. The
        // student reads the figures and the reason, never who changed them.
        const overrides = (
          await tx.query<CoachingHoursOverride>(
            `SELECT o.previous_minutes AS "previousMinutes",o.minutes,o.reason,o.state,o.created_at AS "changedAt",
                    CASE WHEN $3::boolean THEN actor.display_name END AS "actorName"
             FROM coaching_hours_overrides o
             LEFT JOIN administrator_sessions s ON s.staff_id=o.actor_id
             LEFT JOIN learners actor ON actor.id=s.member_id
             WHERE o.owner_id=$1 AND o.month=$2 ORDER BY o.revision DESC LIMIT 50`,
            [memberId, selected, ownerId !== undefined],
          )
        ).rows;
        // #856: the reason the administrator gave for issuing the invoice of
        // this period's current submission from the saved draft.
        const adminIssue =
          (
            await tx.query<{ reason: string; on: string }>(
              `SELECT a.reason,to_char(a.created_at AT TIME ZONE 'America/Toronto','YYYY-MM-DD') AS "on"
               FROM coaching_admin_issues a JOIN coaching_months m
                 ON m.owner_id=a.owner_id AND m.month=a.month AND m.submitted_revision=a.revision
               WHERE a.owner_id=$1 AND a.month=$2`,
              [memberId, selected],
            )
          ).rows[0] ?? null;
        const displayName =
          (
            await tx.query<{ displayName: string | null }>(
              'SELECT display_name AS "displayName" FROM learners WHERE id=$1',
              [memberId],
            )
          ).rows[0]?.displayName ?? null;
        // PERIOD832-06: the rate in effect on the period's first day.
        const rate =
          rates
            .filter((r) => r.effectiveMonth <= selected.slice(0, 7))
            .sort(
              (a, b) =>
                b.effectiveMonth.localeCompare(a.effectiveMonth) ||
                b.version - a.version,
            )[0] ?? null;
        return {
          kind: "ready",
          value: {
            ownerId: memberId,
            displayName,
            /** #881 ARCH881-02: nothing new until unarchived. */
            archived: await archived(tx, memberId),
            month: selected,
            today,
            rates,
            rate,
            rateVersion: rates[0]?.version ?? 0,
            entry,
            months,
            overrides,
            adminIssue,
            /** #856: today in Toronto, when a draft's period has ended. */
            toronto: await torontoToday(tx),
            period,
            /** UTC date today. */
            date: clock.date,
            /** #904: the item on the student's coaching invoice lines. */
            billingItem: await billingItemOf(tx, memberId),
            /** #902 WEEK-02: started periods of the shown year, newest first. */
            periods: offered(periodsInYear(schedules, shownYear, clock.date)),
            /** #923: the student may add or change hours in this period. */
            open,
            /** The current period, if one has started. */
            current,
            /** Years with started periods, oldest first. */
            years: periodYears(schedules, clock.date),
            /** #909 PICKROW-01: every year's started periods, newest year first. */
            periodGroups: groups,
            /**
             * #923 PERIODOPEN-04: for the administrator, a student on their
             * own billing period's recent and coming periods, newest first,
             * each open or closed for that student. Null on the default periods.
             */
            ownPeriods:
              student || schedules[0]?.version === 0
                ? null
                : [
                    ...periodsAfter(schedules, clock.date, PERIODS_AHEAD)
                      .reverse()
                      .map((p) => ({ ...p, started: false })),
                    ...groups
                      .flatMap((g) => g.periods)
                      .slice(0, 20)
                      .map((p) => ({ ...p, started: true })),
                  ].map((p) => ({ ...p, open: periodOpen(openings, p) })),
            year: shownYear,
            billing: {
              /** Settings that take effect, oldest first. */
              schedules: effectiveSchedules(schedules),
              /** #902: true while the student has the default periods. */
              defaulted: schedules[0]?.version === 0,
              /** The newest version saved, for the next change. */
              version: schedules.at(-1)?.version ?? 0,
              /**
               * A change now would start here; null before a first period.
               * With the default periods it is the suggested first day.
               */
              nextStart: current ? addDays(current.end, 1) : null,
            },
            sample: settings.sample,
          },
        };
      });
    },
    async setCoachingRate(
      token: string,
      input: {
        ownerId: string;
        effectiveMonth: string;
        cents: number;
        expectedVersion: number;
        operationId: string;
      },
    ): Promise<InvoiceResult<{ rateId: string; version: number }>> {
      if (
        !input ||
        !invoiceUuid(input.ownerId) ||
        !invoiceUuid(input.operationId) ||
        !coachingMonth(input.effectiveMonth) ||
        !invoiceCents(input.cents) ||
        input.cents === 0 ||
        !invoiceCents(input.expectedVersion)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        await owner(tx, input.ownerId, true);
        const digest = invoiceDigest({ action: "coaching-rate", input }),
          previous = await replay<{ rateId: string; version: number }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, input.ownerId)) return fail("conflict");
        const current =
          (
            await tx.query<{ version: number }>(
              "SELECT version FROM coaching_rates WHERE owner_id=$1 ORDER BY version DESC LIMIT 1",
              [input.ownerId],
            )
          ).rows[0]?.version ?? 0;
        if (current !== input.expectedVersion) return fail("conflict");
        const rateId = randomUUID(),
          version = current + 1;
        await tx.query(
          "INSERT INTO coaching_rates(id,owner_id,effective_month,cents,version) VALUES($1,$2,$3,$4,$5)",
          [rateId, input.ownerId, input.effectiveMonth, input.cents, version],
        );
        await logChange(tx, actor, "rate_set", {
          memberId: input.ownerId,
          month: input.effectiveMonth,
          amountCents: input.cents,
        });
        return remember(tx, actor, input.operationId, digest, {
          rateId,
          version,
        });
      });
    },
    async saveCoaching(
      token: string,
      input: {
        month: string;
        minutes: number;
        name: string;
        email: string;
        company?: string;
        expectedRevision: number;
        operationId: string;
      },
    ): Promise<InvoiceResult<{ month: string; revision: number }>> {
      if (
        !input ||
        !invoiceUuid(input.operationId) ||
        !coachingPeriodKey(input.month) ||
        !Number.isSafeInteger(input.minutes) ||
        input.minutes < 0 ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceText(input.name, 200) ||
        typeof input.email !== "string" ||
        // DRAFTEMAIL-01: hours save without an invoice email; it is needed
        // only to submit.
        (input.email.trim() !== "" && !normalizedEmail(input.email)) ||
        invoiceCompany(input.company) === undefined
      )
        return fail("invalid");
      const email =
          input.email.trim() === "" ? "" : normalizedEmail(input.email)!,
        company = invoiceCompany(input.company)!;
      return run(token, false, async (tx, actor) => {
        await owner(tx, actor);
        const digest = invoiceDigest({ action: "coaching-save", input }),
          previous = await replay<{ month: string; revision: number }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, actor)) return fail("conflict");
        const entry = await coachingEntry(tx, actor, input.month);
        // PERIOD832-02/05: saved hours keep their dates; new hours need a
        // period of the student's that has started.
        const period = entry
          ? { start: entry.periodStart, end: entry.periodEnd }
          : openPeriod(
              await billingSchedules(tx, actor),
              input.month,
              await coachingClock(tx),
            );
        if (
          !period ||
          input.minutes >
            ((Date.parse(period.end) - Date.parse(period.start)) / 86400000 +
              1) *
              1440
        )
          return fail("invalid");
        // #923 PERIODOPEN-01/03: only in a period an administrator opened.
        if (
          !(await studentMayChange(tx, actor, {
            key: input.month,
            ...period,
          }))
        )
          return fail(entry ? "conflict" : "invalid");
        if (
          (entry?.revision ?? 0) !== input.expectedRevision ||
          (entry && entry.state !== "draft")
        )
          return fail("conflict");
        const revision = input.expectedRevision + 1;
        // #868: hours an administrator entered since the read above are not
        // overwritten; only the draft at the expected revision is updated.
        if (
          !(
            await tx.query(
              "INSERT INTO coaching_months(owner_id,month,minutes,name,email,state,revision,company,period_start,period_end) VALUES($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9) ON CONFLICT(owner_id,month) DO UPDATE SET minutes=EXCLUDED.minutes,name=EXCLUDED.name,email=EXCLUDED.email,revision=EXCLUDED.revision,company=EXCLUDED.company WHERE coaching_months.state='draft' AND coaching_months.revision=EXCLUDED.revision-1",
              [
                actor,
                input.month,
                input.minutes,
                input.name,
                email,
                revision,
                company,
                period.start,
                period.end,
              ],
            )
          ).rowCount
        )
          return fail("conflict");
        // RECIPIENT-03: the saved recipient becomes the reusable billing
        // recipient for later months. Its revision moves only on a change, so
        // an open Billing recipient form sees the edit. Sign-in is untouched.
        // DRAFTEMAIL-02: without an email the reusable recipient is kept.
        if (email)
          await tx.query(
            "INSERT INTO billing_profiles AS b(owner_id,name,email,company,revision) VALUES($1,$2,$3,$4,1) ON CONFLICT(owner_id) DO UPDATE SET name=EXCLUDED.name,email=EXCLUDED.email,company=EXCLUDED.company,revision=b.revision+1 WHERE (b.name,b.email,b.company) IS DISTINCT FROM (EXCLUDED.name,EXCLUDED.email,EXCLUDED.company)",
            [actor, input.name, email, company],
          );
        return remember(tx, actor, input.operationId, digest, {
          month: input.month,
          revision,
        });
      });
    },
    async submitCoaching(
      token: string,
      input: {
        month: string;
        rateId: string;
        sample: boolean;
        expectedRevision: number;
        operationId: string;
      },
    ): Promise<InvoiceResult<{ month: string; revision: number }>> {
      if (
        !input ||
        !coachingPeriodKey(input.month) ||
        !invoiceUuid(input.rateId) ||
        typeof input.sample !== "boolean" ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceUuid(input.operationId)
      )
        return fail("invalid");
      return run(token, false, async (tx, actor) => {
        await owner(tx, actor);
        const digest = invoiceDigest({ action: "coaching-submit", input }),
          previous = await replay<{ month: string; revision: number }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, actor)) return fail("conflict");
        // PERIOD832-06: the rate in effect on the period's first day.
        const entry = await coachingEntry(tx, actor, input.month),
          rate = (
            await tx.query<CoachingRate>(
              `SELECT ${rateColumns} FROM coaching_rates WHERE owner_id=$1 AND effective_month<=$2 ORDER BY effective_month DESC,version DESC LIMIT 1`,
              [actor, input.month.slice(0, 7)],
            )
          ).rows[0];
        if (!entry) return fail("not-found");
        // #923 PERIODOPEN-03: a closed period's draft stays as it is.
        if (
          !(await studentMayChange(tx, actor, {
            key: input.month,
            start: entry.periodStart,
            end: entry.periodEnd,
          }))
        )
          return fail("conflict");
        if (!rate) return fail("unavailable");
        // #903 REQBILL-03 (supersedes #842 NOEMAIL-02): a student requests an
        // invoice only to a company and an invoice email.
        if (!entry.company || !entry.email) return fail("invalid");
        if (
          entry.state !== "draft" ||
          entry.revision !== input.expectedRevision ||
          rate.id !== input.rateId ||
          input.sample !== settings.sample
        )
          return fail("conflict");
        const subtotalCents = coachingSubtotal(entry.minutes, rate.cents);
        if (subtotalCents === null) return fail("invalid");
        const revision = entry.revision + 1,
          snapshot: CoachingSnapshot = {
            month: input.month,
            ...(input.month.length === 10
              ? { periodStart: entry.periodStart, periodEnd: entry.periodEnd }
              : {}),
            minutes: entry.minutes,
            rate,
            subtotalCents,
            name: entry.name,
            email: entry.email,
            ...(entry.company ? { company: entry.company } : {}),
            sample: settings.sample,
          };
        await tx.query(
          "INSERT INTO coaching_submissions(owner_id,month,revision,snapshot) VALUES($1,$2,$3,$4)",
          [actor, input.month, revision, JSON.stringify(snapshot)],
        );
        await tx.query(
          "UPDATE coaching_months SET state='submitted',revision=$3,submitted_revision=$3,return_reason=NULL WHERE owner_id=$1 AND month=$2",
          [actor, input.month, revision],
        );
        return remember(tx, actor, input.operationId, digest, {
          month: input.month,
          revision,
        });
      });
    },
    /**
     * #865 STUNOTE-04 (owner, 30 November 2026): the student recalls a
     * submitted period before an administrator reviews it. The period goes
     * back to a draft they can correct and request again; the earlier
     * submission stays in its history.
     */
    async recallCoaching(
      token: string,
      input: { month: string; expectedRevision: number; operationId: string },
    ): Promise<InvoiceResult<{ month: string; revision: number }>> {
      if (
        !input ||
        !coachingPeriodKey(input.month) ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceUuid(input.operationId)
      )
        return fail("invalid");
      return run(token, false, async (tx, actor) => {
        await owner(tx, actor);
        const digest = invoiceDigest({ action: "coaching-recall", input }),
          previous = await replay<{ month: string; revision: number }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        const entry = await coachingEntry(tx, actor, input.month);
        if (!entry) return fail("not-found");
        if (
          entry.state !== "submitted" ||
          entry.revision !== input.expectedRevision ||
          // #923 PERIODOPEN-03: a closed period's request stays as it is.
          !(await studentMayChange(tx, actor, {
            key: input.month,
            start: entry.periodStart,
            end: entry.periodEnd,
          }))
        )
          return fail("conflict");
        const revision = entry.revision + 1;
        await tx.query(
          "UPDATE coaching_months SET state='draft',revision=$3 WHERE owner_id=$1 AND month=$2",
          [actor, input.month, revision],
        );
        return remember(tx, actor, input.operationId, digest, {
          month: input.month,
          revision,
        });
      });
    },
    /** #865 STUNOTE-01: how many periods need the student's attention, for
     * the header marker. Zero for anyone else or on any failure. */
    async coachingAttention(token: string): Promise<number> {
      if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return 0;
      try {
        return (
          (
            await pool.query<{ count: number }>(
              `SELECT count(*)::integer AS count FROM coaching_months m
                 JOIN principals p ON p.id=m.owner_id AND p.token_hash=$1 AND p.kind='member'
                  AND p.revoked_at IS NULL AND p.expires_at>clock_timestamp()
                 LEFT JOIN simple_invoices i ON i.id=m.invoice_id
                WHERE ${ATTENTION_SQL}`,
              [hash(token)],
            )
          ).rows[0]?.count ?? 0
        );
      } catch {
        return 0;
      }
    },
    async returnCoaching(
      token: string,
      input: {
        ownerId: string;
        month: string;
        expectedRevision: number;
        operationId: string;
        reason: string;
      },
    ): Promise<InvoiceResult<{ month: string; revision: number }>> {
      if (
        !input ||
        !invoiceUuid(input.ownerId) ||
        !coachingPeriodKey(input.month) ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceUuid(input.operationId) ||
        !invoiceText(input.reason, 500)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        await owner(tx, input.ownerId, true);
        const digest = invoiceDigest({ action: "coaching-return", input }),
          previous = await replay<{ month: string; revision: number }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        const entry = await coachingEntry(tx, input.ownerId, input.month);
        if (!entry) return fail("not-found");
        if (
          entry.state === "draft" ||
          entry.revision !== input.expectedRevision
        )
          return fail("conflict");
        if (entry.state === "invoiced") {
          const invoice = (
            await tx.query<StoredInvoice>(
              `SELECT ${invoiceColumns} FROM simple_invoices WHERE id=$1 AND owner_id=$2 FOR UPDATE`,
              [entry.invoiceId, input.ownerId],
            )
          ).rows[0];
          // #858 RESEND-04: a voided Unconfirmed invoice's month returns;
          // only a send still in progress holds it.
          if (
            !invoice ||
            !invoice.voidReason ||
            Number(invoice.paidCents) !== 0 ||
            (await inFlight(tx, invoice))
          )
            return fail("conflict");
        }
        const revision = entry.revision + 1;
        await tx.query(
          "UPDATE coaching_months SET state='draft',revision=$3,return_reason=$4,previous_invoice_id=COALESCE(invoice_id,previous_invoice_id),invoice_id=NULL WHERE owner_id=$1 AND month=$2",
          [input.ownerId, input.month, revision, input.reason],
        );
        await logChange(tx, actor, "hours_returned", {
          memberId: input.ownerId,
          month: input.month,
          reason: input.reason,
        });
        return remember(tx, actor, input.operationId, digest, {
          month: input.month,
          revision,
        });
      });
    },
    /**
     * #904 ITEM-02/04: a platform administrator sets the item that starts the
     * student's future coaching invoice lines. Issued invoices keep theirs.
     */
    async setBillingItem(
      token: string,
      input: {
        ownerId: string;
        item: string;
        expectedRevision: number;
        operationId: string;
      },
    ): Promise<InvoiceResult<{ item: string; revision: number }>> {
      const item = billingItem(input?.item);
      if (
        !input ||
        !invoiceUuid(input.ownerId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision) ||
        item === undefined
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        await owner(tx, input.ownerId, true);
        const digest = invoiceDigest({ action: "billing-item", input }),
          previous = await replay<{ item: string; revision: number }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, input.ownerId)) return fail("conflict");
        const current = await billingItemOf(tx, input.ownerId);
        if (current.revision !== input.expectedRevision)
          return fail("conflict");
        // The same words again change nothing and add no history.
        if (current.item === item)
          return remember(tx, actor, input.operationId, digest, current);
        const revision = current.revision + 1;
        await tx.query(
          "INSERT INTO coaching_billing_items(owner_id,item,revision,actor_id) VALUES($1,$2,$3,$4) ON CONFLICT(owner_id) DO UPDATE SET item=EXCLUDED.item,revision=EXCLUDED.revision,actor_id=EXCLUDED.actor_id,updated_at=clock_timestamp()",
          [input.ownerId, item, revision, actor],
        );
        // ITEM-04: the entry keeps the new item in its reason column.
        await logChange(tx, actor, "billing_item_set", {
          memberId: input.ownerId,
          reason: item,
        });
        return remember(tx, actor, input.operationId, digest, {
          item,
          revision,
        });
      });
    },
    /** #921: the student's saved billing details, for their admin page. */
    async studentBilling(
      token: string,
      ownerId: string,
    ): Promise<InvoiceResult<StudentBilling | null>> {
      if (!invoiceUuid(ownerId)) return fail("invalid");
      return run(token, true, async (tx) => {
        await owner(tx, ownerId, true);
        return {
          kind: "ready",
          value:
            (
              await tx.query<StudentBilling>(
                "SELECT name,email,company,revision FROM billing_profiles WHERE owner_id=$1",
                [ownerId],
              )
            ).rows[0] ?? null,
        };
      });
    },
    /**
     * #921 ADMINBILL-01/02/04: an administrator corrects the student's billing
     * details. It writes them exactly as the student's own save on My account
     * does, so later invoices and draft or returned periods use them; issued
     * invoices keep their recipient. Change history names the fields changed.
     */
    async setStudentBilling(
      token: string,
      input: {
        ownerId: string;
        name: string;
        email: string;
        company: string;
        expectedRevision: number;
        operationId: string;
      },
    ): Promise<InvoiceResult<StudentBilling>> {
      if (
        !input ||
        !invoiceUuid(input.ownerId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceText(input.name, 200) ||
        typeof input.email !== "string" ||
        !normalizedEmail(input.email) ||
        !invoiceCompany(input.company)
      )
        return fail("invalid");
      const saved = {
        name: input.name,
        email: normalizedEmail(input.email)!,
        company: invoiceCompany(input.company)!,
      };
      return run(token, true, async (tx, actor) => {
        await owner(tx, input.ownerId, true);
        const digest = invoiceDigest({ action: "student-billing", input }),
          previous = await replay<StudentBilling>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, input.ownerId)) return fail("conflict");
        const current = (
          await tx.query<StudentBilling>(
            "SELECT name,email,company,revision FROM billing_profiles WHERE owner_id=$1 FOR UPDATE",
            [input.ownerId],
          )
        ).rows[0];
        if ((current?.revision ?? 0) !== input.expectedRevision)
          return fail("conflict");
        const changed = [
          saved.name !== current?.name && "invoice recipient",
          saved.company !== current?.company && "company name",
          saved.email !== current?.email && "invoice email",
        ].filter((field): field is string => Boolean(field));
        // The same details again change nothing and add no history.
        if (!changed.length)
          return remember(tx, actor, input.operationId, digest, current!);
        const value = { ...saved, revision: input.expectedRevision + 1 };
        await tx.query(
          "INSERT INTO billing_profiles(owner_id,name,email,company,revision) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id) DO UPDATE SET name=EXCLUDED.name,email=EXCLUDED.email,company=EXCLUDED.company,revision=EXCLUDED.revision",
          [
            input.ownerId,
            value.name,
            value.email,
            value.company,
            value.revision,
          ],
        );
        // ADMINBILL-01: which fields, never the address itself.
        await logChange(tx, actor, "billing_details_set", {
          memberId: input.ownerId,
          reason: changed.join(", "),
        });
        return remember(tx, actor, input.operationId, digest, value);
      });
    },
    /**
     * #923 (owner, 3 December 2026): the company-wide two-week periods, the
     * coming ones first and then every started one, newest first, each open
     * or closed for students.
     */
    async billingPeriods(token: string) {
      return run(token, true, async (tx) => {
        const clock = await coachingClock(tx),
          schedules = [defaultSchedule()],
          openings = (
            await tx.query<PeriodOpening>(
              `SELECT to_char(period_start,'YYYY-MM-DD') AS start,false AS own,open
               FROM coaching_period_openings WHERE owner_id IS NULL`,
            )
          ).rows,
          coming = periodsAfter(schedules, clock.date, PERIODS_AHEAD)
            .reverse()
            .map((p) => ({ ...p, started: false })),
          started = periodYears(schedules, clock.date)
            .reverse()
            .flatMap((y) => periodsInYear(schedules, y, clock.date))
            .map((p) => ({ ...p, started: true }));
        return {
          kind: "ready" as const,
          value: {
            date: clock.date,
            current: periodContaining(schedules, clock.date)?.key ?? null,
            periods: [...coming, ...started].map((p) => ({
              ...p,
              open: periodOpen(openings, p),
            })),
          },
        };
      });
    },
    /**
     * #923 PERIODOPEN-02..05: an administrator opens or closes one period:
     * a company-wide one, or one of a student's own (`ownerId`) when they
     * have their own billing period. A period that has not started can be
     * opened ahead; students are offered it from its first day. Each change
     * is listed in Change history.
     */
    async setPeriodOpen(
      token: string,
      input: {
        ownerId?: string;
        start: string;
        open: boolean;
        operationId: string;
      },
    ): Promise<InvoiceResult<{ start: string; open: boolean }>> {
      if (
        !input ||
        (input.ownerId !== undefined && !invoiceUuid(input.ownerId)) ||
        !coachingDate(input.start) ||
        typeof input.open !== "boolean" ||
        !invoiceUuid(input.operationId)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        const ownerId = input.ownerId;
        if (ownerId !== undefined) await owner(tx, ownerId, true);
        const digest = invoiceDigest({ action: "period-open", input }),
          previous = await replay<{ start: string; open: boolean }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        if (ownerId !== undefined && (await archived(tx, ownerId)))
          return fail("conflict");
        // A student on the default periods follows the company-wide page.
        const schedules =
          ownerId === undefined
            ? [defaultSchedule()]
            : await storedSchedules(tx, ownerId);
        const clock = await coachingClock(tx),
          period = periodContaining(schedules, input.start);
        if (
          !schedules.length ||
          period?.start !== input.start ||
          (period.start > clock.date &&
            !periodsAfter(schedules, clock.date, PERIODS_AHEAD).some(
              (p) => p.start === input.start,
            ))
        )
          return fail("invalid");
        const openings =
            ownerId === undefined
              ? (
                  await tx.query<PeriodOpening>(
                    `SELECT to_char(period_start,'YYYY-MM-DD') AS start,false AS own,open
                     FROM coaching_period_openings WHERE owner_id IS NULL`,
                  )
                ).rows
              : await periodOpenings(tx, ownerId),
          result = { start: input.start, open: input.open };
        // Opening an open period, or closing a closed one, changes nothing.
        if (periodOpen(openings, period) !== input.open) {
          await tx.query(
            `INSERT INTO coaching_period_openings(owner_id,period_start,open,actor_id) VALUES($1,$2,$3,$4)
             ON CONFLICT(owner_id,period_start) DO UPDATE SET open=EXCLUDED.open,actor_id=EXCLUDED.actor_id,updated_at=clock_timestamp()`,
            [ownerId ?? null, input.start, input.open, actor],
          );
          await logChange(
            tx,
            actor,
            `${ownerId === undefined ? "" : "student_"}period_${input.open ? "opened" : "closed"}`,
            { memberId: ownerId ?? null, month: input.start },
          );
        }
        return remember(tx, actor, input.operationId, digest, result);
      });
    },
    /**
     * #832 PERIOD832-01/04: a platform administrator sets the student's
     * billing period. The first setting names the first period's start date;
     * a later one applies from the day after the current period ends.
     */
    async setBillingSchedule(
      token: string,
      input: {
        ownerId: string;
        unit: "days" | "month";
        /** 1 to 31 for "days"; absent for a month. */
        days?: number;
        /** Only before a first period has started. */
        startsOn?: string;
        expectedVersion: number;
        operationId: string;
      },
    ): Promise<InvoiceResult<{ version: number; startsOn: string }>> {
      if (
        !input ||
        !invoiceUuid(input.ownerId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedVersion) ||
        (input.unit === "month"
          ? input.days !== undefined
          : input.unit !== "days" ||
            !Number.isSafeInteger(input.days) ||
            input.days! < 1 ||
            input.days! > 31) ||
        (input.startsOn !== undefined && !coachingDate(input.startsOn))
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        await owner(tx, input.ownerId, true);
        const digest = invoiceDigest({ action: "coaching-period", input }),
          previous = await replay<{ version: number; startsOn: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, input.ownerId)) return fail("conflict");
        // #902: the default periods are not a setting; the first one saved
        // names its first day, as before.
        const schedules = await storedSchedules(tx, input.ownerId),
          latest = schedules.at(-1),
          clock = await coachingClock(tx),
          current = periodContaining(schedules, clock.date);
        if ((latest?.version ?? 0) !== input.expectedVersion)
          return fail("conflict");
        let startsOn: string;
        if (current) {
          // Saved, submitted and invoiced periods are never rewritten.
          if (input.startsOn !== undefined) return fail("invalid");
          startsOn = addDays(current.end, 1);
        } else {
          // The first period starts after everything the student has saved.
          const saved = (
            await tx.query<{ last: string | null }>(
              "SELECT to_char(max(period_end),'YYYY-MM-DD') AS last FROM coaching_months WHERE owner_id=$1",
              [input.ownerId],
            )
          ).rows[0]!.last;
          if (
            input.startsOn === undefined ||
            input.startsOn < addDays(clock.date, -366) ||
            input.startsOn > addDays(clock.date, 366) ||
            (saved !== null && input.startsOn <= saved)
          )
            return fail("invalid");
          startsOn = input.startsOn;
        }
        const pending = effectiveSchedules(schedules).at(-1),
          days = input.unit === "days" ? input.days! : null;
        // The same length again, from the same day, is not a change.
        if (
          pending &&
          pending.unit === input.unit &&
          pending.days === days &&
          (current
            ? pending.startsOn <= startsOn
            : pending.startsOn === startsOn)
        )
          return fail("invalid");
        // #902 WEEK-03/05: the default periods the student has used, from the
        // first one they saved hours for or else the current one, stay theirs
        // up to the new first day, kept as the version before it.
        const preset = schedules.length
            ? null
            : await defaultPeriods(tx, input.ownerId),
          running = preset && periodContaining([preset], clock.date)?.start,
          firstSaved = preset
            ? (
                await tx.query<{ first: string | null }>(
                  "SELECT to_char(min(period_start),'YYYY-MM-DD') AS first FROM coaching_months WHERE owner_id=$1 AND length(month)=10",
                  [input.ownerId],
                )
              ).rows[0]?.first
            : null,
          from = [running, firstSaved].filter(Boolean).sort()[0],
          kept =
            preset && from && from < startsOn
              ? [{ ...preset, startsOn: from }]
              : [];
        const version = input.expectedVersion + 1 + kept.length;
        for (const [i, s] of [
          ...kept,
          { unit: input.unit, days, startsOn },
        ].entries())
          await tx.query(
            "INSERT INTO coaching_billing_schedules(id,owner_id,version,unit,days,starts_on,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7)",
            [
              randomUUID(),
              input.ownerId,
              input.expectedVersion + 1 + i,
              s.unit,
              s.days,
              s.startsOn,
              actor,
            ],
          );
        await logChange(tx, actor, "billing_period_set", {
          memberId: input.ownerId,
          month: startsOn,
        });
        return remember(tx, actor, input.operationId, digest, {
          version,
          startsOn,
        });
      });
    },
    /**
     * #832 OVR832-01..06: a platform administrator changes hours the student
     * already saved or submitted; an issued invoice changes only through void
     * and return. #868: for a period with no saved hours, the administrator
     * enters them instead.
     */
    async overrideCoachingHours(
      token: string,
      input: {
        ownerId: string;
        month: string;
        minutes: number;
        reason: string;
        expectedRevision: number;
        operationId: string;
      },
    ): Promise<InvoiceResult<{ month: string; revision: number }>> {
      if (
        !input ||
        !invoiceUuid(input.ownerId) ||
        !coachingPeriodKey(input.month) ||
        !Number.isSafeInteger(input.minutes) ||
        input.minutes < 0 ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceUuid(input.operationId) ||
        !invoiceText(input.reason, 500)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        await owner(tx, input.ownerId, true);
        const digest = invoiceDigest({ action: "coaching-override", input }),
          previous = await replay<{ month: string; revision: number }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, input.ownerId)) return fail("conflict");
        const entry = await coachingEntry(tx, input.ownerId, input.month);
        // #868 NOHOURS-01/04 (owner, 30 November 2026, reversing OVR832-03).
        if (!entry) return enterCoachingHours(tx, actor, input, digest);
        if (
          entry.state === "invoiced" ||
          entry.revision !== input.expectedRevision
        )
          return fail("conflict");
        if (
          entry.minutes === input.minutes ||
          input.minutes >
            ((Date.parse(entry.periodEnd) - Date.parse(entry.periodStart)) /
              86400000 +
              1) *
              1440
        )
          return fail("invalid");
        const revision = entry.revision + 1;
        if (entry.state === "submitted") {
          // The student confirmed this rate version; only the hours change.
          const submitted = entry.snapshot,
            subtotalCents = submitted
              ? coachingSubtotal(input.minutes, submitted.rate.cents)
              : null;
          if (!submitted) return fail("conflict");
          if (subtotalCents === null) return fail("invalid");
          const snapshot: CoachingSnapshot = {
            ...submitted,
            minutes: input.minutes,
            subtotalCents,
          };
          await tx.query(
            "INSERT INTO coaching_submissions(owner_id,month,revision,snapshot) VALUES($1,$2,$3,$4)",
            [input.ownerId, input.month, revision, JSON.stringify(snapshot)],
          );
        }
        await tx.query(
          "UPDATE coaching_months SET minutes=$3,revision=$4,submitted_revision=CASE WHEN state='submitted' THEN $4 ELSE submitted_revision END WHERE owner_id=$1 AND month=$2",
          [input.ownerId, input.month, input.minutes, revision],
        );
        await tx.query(
          "INSERT INTO coaching_hours_overrides(id,owner_id,month,previous_minutes,minutes,reason,state,revision,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
          [
            randomUUID(),
            input.ownerId,
            input.month,
            entry.minutes,
            input.minutes,
            input.reason.trim(),
            entry.state,
            revision,
            actor,
          ],
        );
        await logChange(tx, actor, "hours_overridden", {
          memberId: input.ownerId,
          month: input.month,
          reason: input.reason,
        });
        return remember(tx, actor, input.operationId, digest, {
          month: input.month,
          revision,
        });
      });
    },
    async issueCoaching(
      token: string,
      input: {
        ownerId: string;
        month: string;
        expectedRevision: number;
        /** Sample mode only: configured invoices compute HST. */
        taxCents?: number;
        /** #856: Net 15 when not chosen. */
        terms?: PaymentTerms;
        operationId: string;
        /** #904 ITEM-05: the line as the administrator edited it. */
        line?: { item: string; description: string };
      },
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (
        !input ||
        !invoiceUuid(input.ownerId) ||
        !coachingPeriodKey(input.month) ||
        !invoiceCents(input.expectedRevision) ||
        (settings.tax
          ? input.taxCents !== undefined
          : !invoiceCents(input.taxCents)) ||
        (input.terms !== undefined && !paymentTerms(input.terms)) ||
        invoiceLineEdit(input.line) === undefined ||
        !invoiceUuid(input.operationId)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        await owner(tx, input.ownerId, true);
        const digest = invoiceDigest({
            action: "coaching-issue",
            input: withoutDefaultTerms(input),
          }),
          previous = await replay<{ invoiceId: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, input.ownerId)) return fail("conflict");
        const entry = await coachingEntry(tx, input.ownerId, input.month);
        if (!entry) return fail("not-found");
        if (
          entry.state !== "submitted" ||
          entry.revision !== input.expectedRevision ||
          !entry.snapshot ||
          entry.snapshot.sample !== settings.sample
        )
          return fail("conflict");
        // PERIOD832-03: a defined period is invoiced only after its last day.
        // #871 INVDATE-01: in Toronto, as issuing from a draft decides it.
        if (
          input.month.length === 10 &&
          entry.periodEnd >= (await torontoToday(tx))
        )
          return fail("invalid");
        const money = await coachingInvoiceMoney(tx, input, entry.snapshot);
        if ("kind" in money) return money;
        const invoiceId = await writeCoachingInvoice(
          tx,
          actor,
          input,
          entry,
          entry.snapshot,
          money,
        );
        return remember(tx, actor, input.operationId, digest, { invoiceId });
      });
    },
    /**
     * #856: the administrator issues the invoice from the student's saved
     * draft, once its period has ended (Toronto), with a reason the student
     * sees. The submission is written as the student's would be, then the
     * invoice is issued as on the reviewed path.
     */
    async issueCoachingFromDraft(
      token: string,
      input: {
        ownerId: string;
        month: string;
        expectedRevision: number;
        /** Sample mode only: configured invoices compute HST. */
        taxCents?: number;
        terms?: PaymentTerms;
        reason: string;
        operationId: string;
        /** #904 ITEM-05: the line as the administrator edited it. */
        line?: { item: string; description: string };
      },
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (
        !input ||
        !invoiceUuid(input.ownerId) ||
        !coachingPeriodKey(input.month) ||
        !invoiceCents(input.expectedRevision) ||
        (settings.tax
          ? input.taxCents !== undefined
          : !invoiceCents(input.taxCents)) ||
        (input.terms !== undefined && !paymentTerms(input.terms)) ||
        !invoiceText(input.reason, 500) ||
        invoiceLineEdit(input.line) === undefined ||
        !invoiceUuid(input.operationId)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        await owner(tx, input.ownerId, true);
        const digest = invoiceDigest({
            action: "coaching-issue-draft",
            input: withoutDefaultTerms(input),
          }),
          previous = await replay<{ invoiceId: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, input.ownerId)) return fail("conflict");
        const entry = await coachingEntry(tx, input.ownerId, input.month);
        if (!entry) return fail("not-found");
        // Never lock a period the student may still be filling in.
        if (
          entry.state !== "draft" ||
          entry.revision !== input.expectedRevision ||
          entry.periodEnd >= (await torontoToday(tx))
        )
          return fail("conflict");
        // PERIOD832-06: the rate in effect on the period's first day.
        const rate = (
          await tx.query<CoachingRate>(
            `SELECT ${rateColumns} FROM coaching_rates WHERE owner_id=$1 AND effective_month<=$2 ORDER BY effective_month DESC,version DESC LIMIT 1`,
            [input.ownerId, input.month.slice(0, 7)],
          )
        ).rows[0];
        if (!rate) return fail("conflict");
        const subtotalCents = coachingSubtotal(entry.minutes, rate.cents);
        if (subtotalCents === null) return fail("invalid");
        const revision = entry.revision + 1,
          snapshot: CoachingSnapshot = {
            month: input.month,
            ...(input.month.length === 10
              ? { periodStart: entry.periodStart, periodEnd: entry.periodEnd }
              : {}),
            minutes: entry.minutes,
            rate,
            subtotalCents,
            name: entry.name,
            email: entry.email,
            ...(entry.company ? { company: entry.company } : {}),
            sample: settings.sample,
          };
        const money = await coachingInvoiceMoney(tx, input, snapshot);
        if ("kind" in money) return money;
        await tx.query(
          "INSERT INTO coaching_submissions(owner_id,month,revision,snapshot) VALUES($1,$2,$3,$4)",
          [input.ownerId, input.month, revision, JSON.stringify(snapshot)],
        );
        await tx.query(
          "UPDATE coaching_months SET state='submitted',revision=$3,submitted_revision=$3,return_reason=NULL WHERE owner_id=$1 AND month=$2",
          [input.ownerId, input.month, revision],
        );
        await tx.query(
          "INSERT INTO coaching_admin_issues(owner_id,month,revision,reason,actor_id) VALUES($1,$2,$3,$4,$5)",
          [input.ownerId, input.month, revision, input.reason.trim(), actor],
        );
        const invoiceId = await writeCoachingInvoice(
          tx,
          actor,
          input,
          { ...entry, submittedRevision: revision },
          snapshot,
          money,
          true,
        );
        await logChange(tx, actor, "issued_from_draft", {
          memberId: input.ownerId,
          month: input.month,
          invoiceId,
          reason: input.reason,
        });
        return remember(tx, actor, input.operationId, digest, { invoiceId });
      });
    },
    /** TERMSINV318-01/03: what the terms-invoice form needs for one student. */
    async coachingTermsInvoice(
      token: string,
      ownerId: string,
    ): Promise<InvoiceResult<CoachingTermsInvoiceView>> {
      if (!invoiceUuid(ownerId)) return fail("invalid");
      return run(token, true, async (tx) => {
        await owner(tx, ownerId, true);
        const terms = await currentTerms(tx, ownerId);
        const invoiceId = terms
          ? ((
              await tx.query<{ id: string }>(
                "SELECT id FROM simple_invoices WHERE coaching_terms_id=$1 AND void_reason IS NULL",
                [terms.id],
              )
            ).rows[0]?.id ?? null)
          : null;
        return {
          kind: "ready",
          value: {
            terms,
            recipient: await recipient(tx, ownerId),
            invoiceId,
            // A correction of the same period is a new version, so its
            // earlier invoice is named before another can be issued.
            earlier:
              terms && !invoiceId
                ? (
                    await tx.query<CoachingTermsInvoiceView["earlier"][number]>(
                      `SELECT t.version,to_char(t.starts_on,'YYYY-MM-DD') AS "startsOn",to_char(t.ends_on,'YYYY-MM-DD') AS "endsOn",i.id AS "invoiceId" FROM simple_invoices i JOIN coaching_terms t ON t.id=i.coaching_terms_id WHERE t.owner_id=$1 AND t.id<>$2 AND i.void_reason IS NULL AND t.starts_on<=$4::date AND t.ends_on>=$3::date ORDER BY t.version`,
                      [ownerId, terms.id, terms.startsOn, terms.endsOn],
                    )
                  ).rows
                : [],
          },
        };
      });
    },
    /**
     * TERMSINV318-01..06: one invoice for the student's current coaching-terms
     * version, to their saved billing recipient. Configured invoices compute
     * HST; sample mode takes an invented tax. Payment is recorded offline with
     * the existing `pay`.
     */
    async issueCoachingTerms(
      token: string,
      input: {
        ownerId: string;
        version: number;
        /** Sample mode only: configured invoices compute HST. */
        taxCents?: number;
        /** #856: Net 15 when not chosen. */
        terms?: PaymentTerms;
        operationId: string;
        /** #904 ITEM-05: the line as the administrator edited it. */
        line?: { item: string; description: string };
      },
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (
        !input ||
        !invoiceUuid(input.ownerId) ||
        !Number.isSafeInteger(input.version) ||
        input.version < 1 ||
        (settings.tax
          ? input.taxCents !== undefined
          : !invoiceCents(input.taxCents)) ||
        (input.terms !== undefined && !paymentTerms(input.terms)) ||
        invoiceLineEdit(input.line) === undefined ||
        !invoiceUuid(input.operationId)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        await owner(tx, input.ownerId, true);
        const digest = invoiceDigest({
            action: "terms-invoice",
            input: withoutDefaultTerms(input),
          }),
          previous = await replay<{ invoiceId: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, input.ownerId)) return fail("conflict");
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtext('coaching_terms:' || $1))",
          [input.ownerId],
        );
        const terms = await currentTerms(tx, input.ownerId);
        if (!terms) return fail("not-found");
        const to = await recipient(tx, input.ownerId);
        if (terms.version !== input.version || !to) return fail("conflict");
        const taxCents = settings.tax
            ? salesTaxCents(terms.priceCents, settings.tax)
            : input.taxCents!,
          total = terms.priceCents + taxCents;
        if (
          !invoiceCents(total) ||
          !invoiceText(settings.issuer, 500) ||
          !invoiceText(settings.instructions, 2000)
        )
          return fail("invalid");
        if (
          (
            await tx.query(
              "SELECT id FROM simple_invoices WHERE coaching_terms_id=$1 AND void_reason IS NULL FOR UPDATE",
              [terms.id],
            )
          ).rowCount
        )
          return fail("conflict");
        const invoiceId = randomUUID(),
          edited = invoiceLineEdit(input.line);
        const document: SimpleInvoiceDocument & { recipientEmail: string } = {
          number: await nextNumber(tx, settings.sample),
          ...(await issueDates(tx, input.terms ?? DEFAULT_PAYMENT_TERMS)),
          issuer: settings.issuer,
          billedTo: to.name,
          ...(to.company ? { billedToCompany: to.company } : {}),
          recipientEmail: to.email,
          lines: [
            {
              // #904 ITEM-02/05: the administrator's line, else the billing
              // item, then the terms' dates and version.
              ...lineParts(
                edited ?? {
                  item: (await billingItemOf(tx, input.ownerId)).item,
                  description: termsLineDetail(terms),
                },
              ),
              amountCents: terms.priceCents,
            },
          ],
          billing: { kind: "one_time" },
          currency: "CAD",
          taxCents,
          paidCents: 0,
          instructions: settings.instructions,
          sample: settings.sample,
          ...(settings.tax ? { tax: settings.tax } : {}),
          coachingTerms: {
            version: terms.version,
            startsOn: terms.startsOn,
            endsOn: terms.endsOn,
          },
        };
        await tx.query(
          "INSERT INTO simple_invoices(id,owner_id,cycle,document,sample,total_cents,coaching_terms_id) VALUES($1,$2,0,$3,$4,$5,$6)",
          [
            invoiceId,
            input.ownerId,
            JSON.stringify(document),
            settings.sample,
            total,
            terms.id,
          ],
        );
        // Logged with no month, which names it a coaching-terms invoice.
        await logChange(tx, actor, "coaching_invoice_issued", {
          memberId: input.ownerId,
          amountCents: total,
          invoiceId,
        });
        return remember(tx, actor, input.operationId, digest, { invoiceId });
      });
    },
    // shortcut: Lists show 100 records; add pagination before account volume exceeds this bound.
    async overview(token: string): Promise<InvoiceResult<InvoiceOverview>> {
      return run(token, false, async (tx, actor) => {
        await owner(tx, actor);
        const plans = (
          await tx.query<InvoicePlan>(
            `SELECT ${planColumns} FROM simple_invoice_plans WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 100`,
            [actor],
          )
        ).rows;
        const invoices = (
          await tx.query<StoredInvoice>(
            // #863 STUDUE-03: overdue as staff see it, without the day count.
            `SELECT ${invoiceColumns},${overdueDaysSql("", unsent)} AS "overdueDays" FROM simple_invoices WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 100`,
            [actor],
          )
        ).rows.map(decodeInvoice);
        const today = await utcToday(tx),
          unavailable: Record<string, string[]> = {};
        // BUILD-09-B: an open offer whose course is no longer published for
        // this member cannot be accepted, so it is named rather than offered.
        for (const plan of plans)
          if (plan.state === "offered" && plan.terms.startsOn >= today) {
            const missing = await unofferedCourses(tx, actor, plan.terms);
            if (missing.length) unavailable[plan.id] = missing;
          }
        return {
          kind: "ready",
          value: { plans, invoices, today, unavailable },
        };
      });
    },
    async adminOverview(
      token: string,
      ownerId?: string,
      view: InvoiceView = "all",
      /** #871 INVLIST-01: which 100 invoices of the view, from 1. */
      page = 1,
    ) {
      if (
        (ownerId !== undefined && !invoiceUuid(ownerId)) ||
        !INVOICE_VIEWS.includes(view) ||
        !Number.isSafeInteger(page) ||
        page < 1 ||
        page > 100000
      )
        return fail("invalid");
      return run(token, true, async (tx) => {
        if (ownerId) await owner(tx, ownerId);
        const members = (
          await tx.query<{ id: string; displayName: string | null }>(
            // #881: an archived student is offered no plan.
            // #871 INVLIST-01: every active student, by name.
            `SELECT l.id,l.display_name AS "displayName" FROM learners l JOIN workspaces w ON w.owner_principal_id=l.id WHERE w.deleting_at IS NULL AND NOT ${archivedStudent("l.id")} AND ($1::uuid IS NULL OR l.id=$1) ORDER BY l.display_name NULLS LAST,l.id`,
            [ownerId ?? null],
          )
        ).rows;
        const courses = (
          await tx.query<{ id: string; version: number; title: string }>(
            "SELECT id,version,title FROM content_versions c WHERE state='published' AND kind='lesson' AND NOT requires_qualified_signoff AND version=(SELECT max(version) FROM content_versions WHERE id=c.id AND state='published') ORDER BY id",
          )
        ).rows;
        const invoices = (
          await tx.query<AdminInvoiceRow>(
            // INVOICELIST-01: what the list names, read from the issued snapshot.
            `SELECT i.id,i.revision,i.delivery,i.document->>'number' AS number,
               COALESCE(l.display_name,i.document->>'billedTo') AS student,
               i.total_cents::text AS "totalCents",i.paid_cents::text AS "paidCents",
               i.refunded_cents::text AS "refundedCents",i.voided_at IS NOT NULL AS voided,
               i.document->'coaching' AS coaching,i.document->'coachingTerms' IS NOT NULL AS terms,
               i.document->'lines'->0->>'description' AS "firstLine",
               jsonb_array_length(i.document->'lines') AS "lineCount",
               i.document->>'issuedOn' AS "issuedOn",
               COALESCE((i.document->>'sample')::boolean,false) AS sample,
               i.document->>'dueOn' AS "dueOn",${OVERDUE_DAYS_SQL} AS "overdueDays"
             FROM simple_invoices i LEFT JOIN learners l ON l.id=i.owner_id
             WHERE ($1::uuid IS NULL OR i.owner_id=$1) AND ${viewSql(view)} ORDER BY i.created_at DESC,i.id DESC LIMIT ${INVOICE_PAGE} OFFSET $2`,
            [ownerId ?? null, (page - 1) * INVOICE_PAGE],
          )
        ).rows;
        const summary = (
          await tx.query<InvoiceSummary>(
            `SELECT
               COALESCE(sum(i.total_cents-i.paid_cents) FILTER (WHERE ${UNPAID_SQL} AND NOT i.sample),0)::float8 AS "outstandingCents",
               COALESCE(sum(i.total_cents-i.paid_cents) FILTER (WHERE ${UNPAID_SQL} AND i.sample),0)::float8 AS "sampleOutstandingCents",
               count(*) FILTER (WHERE ${ALL_SQL})::integer AS "all",
               count(*) FILTER (WHERE ${UNPAID_SQL})::integer AS unpaid,
               count(*) FILTER (WHERE ${NOT_SENT_SQL})::integer AS "notSent",
               count(*) FILTER (WHERE ${PAID_SQL})::integer AS paid,
               count(*) FILTER (WHERE ${VOID_SQL})::integer AS void,
               count(*) FILTER (WHERE ${OVERDUE_SQL})::integer AS overdue,
               COALESCE(sum(i.total_cents-i.paid_cents) FILTER (WHERE ${UNPAID_SQL} AND NOT i.sample AND NOT ${OVERDUE_SQL}),0)::float8 AS "notYetDueCents",
               COALESCE(sum(i.total_cents-i.paid_cents) FILTER (WHERE ${OVERDUE_DAYS_SQL}<=30),0)::float8 AS "overdue1to30Cents",
               COALESCE(sum(i.total_cents-i.paid_cents) FILTER (WHERE ${OVERDUE_DAYS_SQL}>30),0)::float8 AS "overdueOver30Cents",
               (SELECT count(*)::integer FROM coaching_months WHERE state='submitted' AND ($1::uuid IS NULL OR owner_id=$1)) AS "hoursToReview"
             FROM simple_invoices i WHERE ($1::uuid IS NULL OR i.owner_id=$1)`,
            [ownerId ?? null],
          )
        ).rows[0]!;
        const coachingPending = (
          await tx.query<{
            ownerId: string;
            month: string;
            periodStart: string;
            periodEnd: string;
            displayName: string | null;
          }>(
            `SELECT owner_id AS "ownerId",month,to_char(period_start,'YYYY-MM-DD') AS "periodStart",to_char(period_end,'YYYY-MM-DD') AS "periodEnd",l.display_name AS "displayName" FROM coaching_months JOIN learners l ON l.id=owner_id WHERE state='submitted' AND NOT ${archivedStudent("owner_id")} AND ($1::uuid IS NULL OR owner_id=$1) ORDER BY period_start,owner_id,month`,
            [ownerId ?? null],
          )
        ).rows;
        // #869 PLANADMIN-01/03: proposals not yet accepted and monthly
        // agreements still running, which an administrator can end.
        const openPlans = (
          await tx.query<
            Omit<OpenPlan, "totalCents"> & { terms: InvoiceTerms }
          >(
            `SELECT p.id,p.state,p.revision,p.terms->>'cadence' AS cadence,p.terms->>'startsOn' AS "startsOn",
               COALESCE(l.display_name,p.recipient_name) AS student,p.terms
             FROM simple_invoice_plans p JOIN learners l ON l.id=p.owner_id
             WHERE (p.state='offered' OR (p.state='active' AND p.terms->>'cadence'='monthly'))
               AND ($1::uuid IS NULL OR p.owner_id=$1)
             ORDER BY p.created_at DESC,p.id LIMIT 100`,
            [ownerId ?? null],
          )
        ).rows.map(({ terms, ...plan }) => ({
          ...plan,
          totalCents: invoiceTotal(terms),
        }));
        return {
          kind: "ready",
          value: {
            members,
            courses,
            invoices,
            coachingPending,
            summary,
            openPlans,
          },
        };
      });
    },
    /**
     * Manager view of one month's contractor hours and coaching invoices.
     * PERIOD832-08: a billing period counts in the calendar month it ends in,
     * which is when it can be invoiced; a calendar month ends in itself.
     */
    async coachingDashboard(token: string, month?: string) {
      if (month !== undefined && !coachingMonth(month)) return fail("invalid");
      return run(token, true, async (tx) => {
        const today = await coachingToday(tx);
        const selected = month ?? shiftMonth(today, -1);
        if (selected > today) return fail("invalid");
        const previous = shiftMonth(selected, -1),
          yearStart = `${selected.slice(0, 4)}-01`;
        // Hours count once submitted; drafts and returned months do not.
        const summary = (
          await tx.query<{
            submittedMinutes: number;
            contractorsSubmitted: number;
            invoicedCents: string;
            invoicesNotSent: number;
            outstandingCents: string;
            awaitingReview: number;
            oldestWaitingDays: number | null;
          }>(
            `SELECT
              (SELECT COALESCE(sum(minutes),0)::integer FROM coaching_months WHERE to_char(period_end,'YYYY-MM')=$1 AND state IN ('submitted','invoiced')) AS "submittedMinutes",
              (SELECT count(DISTINCT owner_id)::integer FROM coaching_months WHERE to_char(period_end,'YYYY-MM')=$1 AND state IN ('submitted','invoiced')) AS "contractorsSubmitted",
              COALESCE(sum(i.total_cents),0)::text AS "invoicedCents",
              count(i.id) FILTER (WHERE i.delivery<>'sent')::integer AS "invoicesNotSent",
              COALESCE(sum(i.total_cents-i.paid_cents),0)::text AS "outstandingCents",
              (SELECT count(*)::integer FROM coaching_months WHERE state='submitted') AS "awaitingReview",
              (SELECT floor(extract(epoch FROM clock_timestamp()-min(s.submitted_at))/86400)::integer FROM coaching_months c JOIN coaching_submissions s ON s.owner_id=c.owner_id AND s.month=c.month AND s.revision=c.submitted_revision WHERE c.state='submitted') AS "oldestWaitingDays"
            FROM coaching_months m JOIN simple_invoices i ON i.id=m.invoice_id AND i.voided_at IS NULL
            WHERE to_char(m.period_end,'YYYY-MM')=$1`,
            [selected],
          )
        ).rows[0]!;
        // Contractors: a rate in effect for the month, or hours this year.
        const rows = (
          await tx.query<{
            id: string;
            displayName: string | null;
            rateCents: number | null;
            minutes: number | null;
            previousMinutes: number | null;
            yearMinutes: number;
            state: string | null;
            returned: boolean;
            invoiceId: string | null;
            delivery: string | null;
            balanceCents: string | null;
            notSent: number | null;
            periodKey: string | null;
          }>(
            `SELECT l.id,l.display_name AS "displayName",
              (SELECT r.cents FROM coaching_rates r WHERE r.owner_id=l.id AND r.effective_month<=$1 ORDER BY r.effective_month DESC,r.version DESC LIMIT 1) AS "rateCents",
              (SELECT sum(x.minutes)::integer FROM coaching_months x WHERE x.owner_id=l.id AND to_char(x.period_end,'YYYY-MM')=$1 AND x.state IN ('submitted','invoiced')) AS minutes,
              (SELECT sum(x.minutes)::integer FROM coaching_months x WHERE x.owner_id=l.id AND to_char(x.period_end,'YYYY-MM')=$2 AND x.state IN ('submitted','invoiced')) AS "previousMinutes",
              (SELECT COALESCE(sum(x.minutes),0)::integer FROM coaching_months x WHERE x.owner_id=l.id AND to_char(x.period_end,'YYYY-MM') BETWEEN $3 AND $1 AND x.state IN ('submitted','invoiced')) AS "yearMinutes",
              m.state,m.return_reason IS NOT NULL AS returned,m.invoice_id AS "invoiceId",m.month AS "periodKey",
              i.delivery,
              (SELECT sum(j.total_cents-j.paid_cents)::text FROM coaching_months x JOIN simple_invoices j ON j.id=x.invoice_id AND j.voided_at IS NULL WHERE x.owner_id=l.id AND to_char(x.period_end,'YYYY-MM')=$1) AS "balanceCents",
              (SELECT count(*) FILTER (WHERE j.delivery<>'sent')::integer FROM coaching_months x JOIN simple_invoices j ON j.id=x.invoice_id AND j.voided_at IS NULL WHERE x.owner_id=l.id AND to_char(x.period_end,'YYYY-MM')=$1) AS "notSent"
            FROM learners l JOIN workspaces w ON w.owner_principal_id=l.id AND w.deleting_at IS NULL
              AND NOT ${archivedStudent("l.id")}
            -- With several periods ending in the month, show the one that
            -- most needs the manager: awaiting review, then returned, draft,
            -- voided and invoiced; the latest of equals.
            LEFT JOIN LATERAL (
              SELECT x.* FROM coaching_months x LEFT JOIN simple_invoices j ON j.id=x.invoice_id AND j.voided_at IS NULL
              WHERE x.owner_id=l.id AND to_char(x.period_end,'YYYY-MM')=$1
              ORDER BY CASE WHEN x.state='submitted' THEN 0 WHEN x.state='draft' AND x.return_reason IS NOT NULL THEN 1
                WHEN x.state='draft' THEN 2 WHEN j.id IS NULL THEN 3 ELSE 4 END,x.period_start DESC LIMIT 1
            ) m ON true
            LEFT JOIN simple_invoices i ON i.id=m.invoice_id AND i.voided_at IS NULL
            WHERE EXISTS (SELECT 1 FROM coaching_rates r WHERE r.owner_id=l.id AND r.effective_month<=$1)
              OR EXISTS (SELECT 1 FROM coaching_months x WHERE x.owner_id=l.id AND to_char(x.period_end,'YYYY-MM') BETWEEN $3 AND $1)
            ORDER BY l.display_name NULLS LAST,l.id LIMIT 100`,
            [selected, previous, yearStart],
          )
        ).rows;
        const contractors = rows.map((r) => ({
          id: r.id,
          displayName: r.displayName,
          rateCents: r.rateCents,
          minutes: r.minutes,
          previousMinutes: r.previousMinutes,
          yearMinutes: r.yearMinutes,
          status: (!r.state
            ? "not_started"
            : r.state === "draft"
              ? r.returned
                ? "returned"
                : "draft"
              : r.state === "invoiced" && r.delivery === null
                ? "voided"
                : r.state) as CoachingStatus,
          sent: r.balanceCents === null ? null : r.notSent === 0,
          balanceCents: r.balanceCents === null ? null : Number(r.balanceCents),
          // Where the name links: the period shown, or with none here the
          // student's current one (#902: every student has periods).
          periodKey: r.periodKey ?? null,
        }));
        return {
          kind: "ready",
          value: {
            month: selected,
            today,
            summary: {
              submittedMinutes: summary.submittedMinutes,
              contractorsSubmitted: summary.contractorsSubmitted,
              invoicedCents: Number(summary.invoicedCents),
              invoicesNotSent: summary.invoicesNotSent,
              outstandingCents: Number(summary.outstandingCents),
              awaitingReview: summary.awaitingReview,
              oldestWaitingDays: summary.oldestWaitingDays,
            },
            contractors,
          },
        };
      });
    },
    async propose(
      token: string,
      input: {
        ownerId: string;
        operationId: string;
        courses: Array<{ id: string; version: number; amountCents: number }>;
        cadence: "one_time" | "monthly";
        startsOn: string;
        /** Sample mode only: configured terms compute HST. */
        taxCents?: number;
      },
    ): Promise<InvoiceResult<{ planId: string }>> {
      if (
        !input ||
        !invoiceUuid(input.ownerId) ||
        !invoiceUuid(input.operationId) ||
        (settings.tax && input.taxCents !== undefined) ||
        !Array.isArray(input.courses) ||
        input.courses.length < 1 ||
        input.courses.length > 20 ||
        !input.courses.every(
          (c) =>
            c &&
            typeof c === "object" &&
            invoiceText(c.id, 80) &&
            Number.isSafeInteger(c.version) &&
            c.version > 0 &&
            invoiceCents(c.amountCents),
        )
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        await owner(tx, input.ownerId);
        const digest = invoiceDigest({ action: "propose", input });
        const previous = await replay<{ planId: string }>(
          tx,
          actor,
          input.operationId,
          digest,
        );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, input.ownerId)) return fail("conflict");
        const courses = [];
        for (const selected of input.courses) {
          const row = (
            await tx.query<{ title: string }>(
              "SELECT title FROM content_versions WHERE id=$1 AND version=$2 FOR SHARE",
              [selected.id, selected.version],
            )
          ).rows[0];
          if (!row) return fail("invalid");
          courses.push({ ...selected, description: row.title });
        }
        const terms: InvoiceTerms = {
          courses,
          cadence: input.cadence,
          startsOn: input.startsOn,
          taxCents: settings.tax
            ? salesTaxCents(
                courses.reduce((sum, c) => sum + c.amountCents, 0),
                settings.tax,
              )
            : input.taxCents!,
          ...settings,
        };
        if (!validInvoiceTerms(terms)) return fail("invalid");
        const today = (
          await tx.query<{ today: string }>(
            "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS today",
          )
        ).rows[0]!.today;
        if (
          terms.startsOn < today ||
          !(await coursesEligible(tx, input.ownerId, terms))
        )
          return fail("conflict");
        const planId = randomUUID();
        await tx.query(
          "INSERT INTO simple_invoice_plans(id,owner_id,workspace_id,terms,created_by) VALUES($1,$2,$2,$3,$4)",
          [planId, input.ownerId, JSON.stringify(terms), actor],
        );
        await logChange(tx, actor, "plan_offered", {
          memberId: input.ownerId,
          amountCents: invoiceTotal(terms),
        });
        return remember(tx, actor, input.operationId, digest, { planId });
      });
    },
    async accept(
      token: string,
      input: {
        planId: string;
        expectedRevision: number;
        operationId: string;
        name: string;
        email: string;
        company?: string;
      },
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (
        !input ||
        !invoiceUuid(input.planId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceText(input.name, 200) ||
        typeof input.email !== "string" ||
        !normalizedEmail(input.email) ||
        invoiceCompany(input.company) === undefined
      )
        return fail("invalid");
      const company = invoiceCompany(input.company)!;
      return run(token, false, async (tx, actor) => {
        await owner(tx, actor);
        const digest = invoiceDigest({ action: "accept", input }),
          previous = await replay<{ invoiceId: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        // #881 ARCH881-02: nothing new for an archived student.
        if (await archived(tx, actor)) return fail("conflict");
        const plan = (
          await tx.query<InvoicePlan>(
            `SELECT ${planColumns} FROM simple_invoice_plans WHERE id=$1 AND owner_id=$2 FOR UPDATE`,
            [input.planId, actor],
          )
        ).rows[0];
        if (!plan) return fail("not-found");
        // An offer can be accepted only until its start date. Accepting later
        // would issue the first invoice for a past period and let the monthly
        // run bill every missed month (BUILD-04-C); a new proposal is needed.
        if (
          plan.state !== "offered" ||
          plan.revision !== input.expectedRevision ||
          plan.terms.startsOn < (await utcToday(tx)) ||
          !(await coursesEligible(tx, actor, plan.terms))
        )
          return fail("conflict");
        if (
          plan.terms.cadence === "monthly" &&
          (
            await tx.query(
              "SELECT 1 FROM simple_invoice_plans WHERE owner_id=$1 AND state='active' AND terms->>'cadence'='monthly'",
              [actor],
            )
          ).rowCount
        )
          return fail("conflict");
        await tx.query(
          "UPDATE simple_invoice_plans SET state='active',accepted_at=clock_timestamp(),recipient_name=$2,recipient_email=$3,recipient_company=$4 WHERE id=$1",
          [plan.id, input.name, normalizedEmail(input.email), company],
        );
        const invoiceId = await issue(
          tx,
          plan,
          input.name,
          normalizedEmail(input.email)!,
          0,
          company,
        );
        return remember(tx, actor, input.operationId, digest, { invoiceId });
      });
    },
    async cancel(
      token: string,
      input: { planId: string; expectedRevision: number; operationId: string },
    ): Promise<InvoiceResult<{ cancelled: boolean }>> {
      if (
        !input ||
        !invoiceUuid(input.planId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision)
      )
        return fail("invalid");
      return run(token, false, async (tx, actor) => {
        await owner(tx, actor);
        const digest = invoiceDigest({ action: "cancel", input }),
          previous = await replay<{ cancelled: boolean }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        const plan = (
          await tx.query<InvoicePlan>(
            `SELECT ${planColumns} FROM simple_invoice_plans WHERE id=$1 AND owner_id=$2 FOR UPDATE`,
            [input.planId, actor],
          )
        ).rows[0];
        if (!plan) return fail("not-found");
        // #869: a withdrawn proposal is already closed.
        if (
          plan.state === "cancelled" ||
          plan.state === "withdrawn" ||
          plan.revision !== input.expectedRevision
        )
          return fail("conflict");
        await tx.query(
          "UPDATE simple_invoice_plans SET state='cancelled',revision=revision+1 WHERE id=$1",
          [plan.id],
        );
        // #873 HISTORY-01: the student acted, so the entry names them.
        await logChange(
          tx,
          actor,
          plan.terms.cadence === "monthly"
            ? "monthly_plan_cancelled"
            : "one_time_plan_cancelled",
          { memberId: actor, amountCents: invoiceTotal(plan.terms) },
        );
        return remember(tx, actor, input.operationId, digest, {
          cancelled: true,
        });
      });
    },
    /**
     * #869 PLANADMIN-01..05: an administrator withdraws a proposal the student
     * hasn't accepted, or cancels an accepted monthly agreement so no further
     * cycle is invoiced. Issued invoices are untouched; a replay changes nothing.
     */
    async endPlan(
      token: string,
      input: {
        planId: string;
        expectedRevision: number;
        operationId: string;
        reason: string;
      },
    ): Promise<
      InvoiceResult<{ ownerId: string; state: "withdrawn" | "cancelled" }>
    > {
      if (
        !input ||
        !invoiceUuid(input.planId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceText(input.reason, 500)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        const digest = invoiceDigest({ action: "end-plan", input }),
          previous = await replay<{
            ownerId: string;
            state: "withdrawn" | "cancelled";
          }>(tx, actor, input.operationId, digest);
        if (previous) return previous;
        const plan = (
          await tx.query<InvoicePlan>(
            `SELECT ${planColumns} FROM simple_invoice_plans WHERE id=$1 FOR UPDATE`,
            [input.planId],
          )
        ).rows[0];
        if (!plan) return fail("not-found");
        const state =
          plan.state === "offered"
            ? "withdrawn"
            : plan.state === "active" && plan.terms.cadence === "monthly"
              ? "cancelled"
              : null;
        if (!state || plan.revision !== input.expectedRevision)
          return fail("conflict");
        const reason = input.reason.trim();
        await tx.query(
          "UPDATE simple_invoice_plans SET state=$2,revision=revision+1,ended_by=$3,end_reason=$4,ended_at=clock_timestamp() WHERE id=$1",
          [plan.id, state, actor, reason],
        );
        await logChange(
          tx,
          actor,
          state === "withdrawn" ? "plan_withdrawn" : "agreement_cancelled",
          {
            memberId: plan.ownerId,
            amountCents: invoiceTotal(plan.terms),
            reason,
          },
        );
        return remember(tx, actor, input.operationId, digest, {
          ownerId: plan.ownerId,
          state,
        });
      });
    },
    async invoice(
      token: string,
      id: string,
      admin = false,
    ): Promise<InvoiceResult<StoredInvoice>> {
      if (!invoiceUuid(id)) return fail("invalid");
      return run(token, admin, async (tx, actor) => {
        if (!admin) await owner(tx, actor);
        const row = (
          await tx.query<StoredInvoice>(
            `SELECT ${invoiceColumns},owner_id AS "ownerId",${overdueDaysSql("", unsent)} AS "overdueDays" FROM simple_invoices WHERE id=$1 AND ($2::boolean OR owner_id=$3) FOR SHARE`,
            [id, admin, actor],
          )
        ).rows[0];
        if (!row) return fail("not-found");
        const payments = (
          await tx.query<InvoicePaymentEvent>(
            `SELECT p.id,p.kind,p.amount_cents AS "amountCents",to_char(p.received_on,'YYYY-MM-DD') AS "on",
                    p.evidence_reference AS evidence,p.verification,
                    to_char(r.reversed_at AT TIME ZONE 'America/Toronto','YYYY-MM-DD') AS "reversedOn",
                    CASE WHEN $2::boolean THEN r.reason END AS "reverseReason",
                    CASE WHEN NOT $2::boolean THEN NULL
                         WHEN p.verification='signed_test_event' THEN 'Signed test event'
                         WHEN p.actor_id IS NULL THEN 'Removed staff account'
                         ELSE 'Staff account '||left(p.actor_id::text,8) END AS "recordedBy"
             FROM simple_invoice_payments p LEFT JOIN simple_invoice_payment_reversals r ON r.payment_id=p.id
             WHERE p.invoice_id=$1
               AND NOT (p.kind='held' AND EXISTS(SELECT 1 FROM simple_invoice_payments a
                 WHERE a.provider_event_id=p.provider_event_id AND a.kind='refund'))
             ORDER BY p.received_on,p.recorded_at,p.id`,
            [id, admin],
          )
        ).rows.map(({ recordedBy, ...event }) => ({
          ...event,
          amountCents: Number(event.amountCents),
          ...(recordedBy ? { recordedBy } : {}),
        }));
        // SVC-07: the latest simulated service state, once a signed test event arrived.
        const service = payments.some(
          (p) => p.verification === "signed_test_event",
        )
          ? ((
              await tx.query<SampleService>(
                `SELECT state,to_char(changed_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS since
                 FROM sample_service_states WHERE invoice_id=$1 ORDER BY state='withdrawn' DESC LIMIT 1`,
                [id],
              )
            ).rows[0] ?? { state: "awaiting_payment" })
          : undefined;
        // #856: a replacement names the voided invoice by its own number.
        const replaces = row.document.coaching?.replacesInvoiceId,
          replacesNumber =
            replaces && row.ownerId
              ? (
                  await tx.query<{ replacesNumber: string }>(
                    `SELECT document->>'number' AS "replacesNumber" FROM simple_invoices WHERE id=$1 AND owner_id=$2`,
                    [replaces, row.ownerId],
                  )
                ).rows[0]?.replacesNumber
              : undefined;
        const decoded = decodeInvoice(row);
        // #858: the administrator sees each email attempt, whether a stuck
        // Sending may be resolved, and the student's current invoice email.
        const staff = admin
          ? {
              deliveries: (
                await tx.query<InvoiceDelivery>(
                  `SELECT to_char(started_at AT TIME ZONE 'America/Toronto','YYYY-MM-DD') AS "on",email,again,outcome FROM simple_invoice_deliveries WHERE invoice_id=$1 ORDER BY started_at,id`,
                  [id],
                )
              ).rows,
              sendingStuck:
                row.delivery === "sending" && (await stuck(tx, row.id)),
              billingEmail: row.ownerId
                ? ((
                    await tx.query<{ email: string }>(
                      "SELECT email FROM billing_profiles WHERE owner_id=$1",
                      [row.ownerId],
                    )
                  ).rows[0]?.email ?? null)
                : null,
              reminders: await reminders(tx, row.id),
              today: await torontoToday(tx),
            }
          : {};
        return {
          kind: "ready",
          value: {
            ...decoded,
            document: {
              ...decoded.document,
              ...(replacesNumber ? { replacesNumber } : {}),
            },
            payments,
            ...(service ? { service } : {}),
            ...staff,
          },
        };
      });
    },
    /**
     * #859 PAYFIX-01: an administrator reverses a staff-recorded receipt that
     * was a mistake, with a reason. The balance is due again; the receipt and
     * its reversal both stay. Funds already refunded can't be reversed.
     */
    async reversePayment(
      token: string,
      input: {
        invoiceId: string;
        paymentId: string;
        expectedRevision: number;
        operationId: string;
        reason: string;
      },
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (
        !input ||
        !invoiceUuid(input.invoiceId) ||
        !invoiceUuid(input.paymentId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceText(input.reason, 500)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        const digest = invoiceDigest({ action: "reverse", input }),
          previous = await replay<{ invoiceId: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        const row = (
          await tx.query<StoredInvoice>(
            `SELECT ${invoiceColumns} FROM simple_invoices WHERE id=$1 FOR UPDATE`,
            [input.invoiceId],
          )
        ).rows[0];
        if (!row) return fail("not-found");
        const invoice = decodeInvoice(row);
        const payment = (
          await tx.query<{ amountCents: string; reversed: boolean }>(
            `SELECT p.amount_cents AS "amountCents",
               EXISTS(SELECT 1 FROM simple_invoice_payment_reversals r WHERE r.payment_id=p.id) AS reversed
             FROM simple_invoice_payments p
             WHERE p.id=$1 AND p.invoice_id=$2 AND p.kind='receipt' AND p.verification='manual_unverified'`,
            [input.paymentId, invoice.id],
          )
        ).rows[0];
        if (!payment) return fail("not-found");
        const amount = Number(payment.amountCents);
        if (
          payment.reversed ||
          invoice.revision !== input.expectedRevision ||
          invoice.paidCents - amount < invoice.refundedCents!
        )
          return fail("conflict");
        const reason = input.reason.trim();
        await tx.query(
          "INSERT INTO simple_invoice_payment_reversals(payment_id,invoice_id,actor_id,reason) VALUES($1,$2,$3,$4)",
          [input.paymentId, invoice.id, actor, reason],
        );
        await tx.query(
          "UPDATE simple_invoices SET paid_cents=paid_cents-$2,revision=revision+1 WHERE id=$1",
          [invoice.id, amount],
        );
        await logInvoiceChange(
          tx,
          actor,
          "payment_reversed",
          invoice.id,
          amount,
          reason,
        );
        return remember(tx, actor, input.operationId, digest, {
          invoiceId: invoice.id,
        });
      });
    },
    async pay(
      token: string,
      input: {
        invoiceId: string;
        expectedRevision: number;
        operationId: string;
        amountCents: number;
        receivedOn: string;
        evidence: string;
      },
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (
        !input ||
        !invoiceUuid(input.invoiceId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceCents(input.amountCents) ||
        input.amountCents === 0 ||
        !invoiceDate(input.receivedOn) ||
        !invoiceEvidence(input.evidence)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        const digest = invoiceDigest({ action: "pay", input }),
          previous = await replay<{ invoiceId: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        const row = (
          await tx.query<StoredInvoice>(
            `SELECT ${invoiceColumns} FROM simple_invoices WHERE id=$1 FOR UPDATE`,
            [input.invoiceId],
          )
        ).rows[0];
        if (!row) return fail("not-found");
        const invoice = decodeInvoice(row);
        const today = (
          await tx.query<{ today: string }>(
            "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS today",
          )
        ).rows[0]!.today;
        if (
          invoice.voidReason !== null ||
          invoice.revision !== input.expectedRevision ||
          input.amountCents > invoice.totalCents - invoice.paidCents ||
          input.receivedOn > today
        )
          return fail("conflict");
        await tx.query(
          "INSERT INTO simple_invoice_payments(id,invoice_id,actor_id,amount_cents,received_on,kind,evidence_reference) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            randomUUID(),
            invoice.id,
            actor,
            input.amountCents,
            input.receivedOn,
            "receipt",
            input.evidence,
          ],
        );
        await tx.query(
          "UPDATE simple_invoices SET paid_cents=paid_cents+$2,revision=revision+1 WHERE id=$1",
          [invoice.id, input.amountCents],
        );
        await logInvoiceChange(
          tx,
          actor,
          "payment_recorded",
          invoice.id,
          input.amountCents,
        );
        return remember(tx, actor, input.operationId, digest, {
          invoiceId: invoice.id,
        });
      });
    },
    /** MANPAY-04/05: records a refund already made; no money moves here. */
    async refund(
      token: string,
      input: {
        invoiceId: string;
        expectedRevision: number;
        operationId: string;
        amountCents: number;
        refundedOn: string;
        evidence: string;
      },
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (
        !input ||
        !invoiceUuid(input.invoiceId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceCents(input.amountCents) ||
        input.amountCents === 0 ||
        !invoiceDate(input.refundedOn) ||
        !invoiceEvidence(input.evidence)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        const digest = invoiceDigest({ action: "refund", input }),
          previous = await replay<{ invoiceId: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        const row = (
          await tx.query<StoredInvoice>(
            `SELECT ${invoiceColumns} FROM simple_invoices WHERE id=$1 FOR UPDATE`,
            [input.invoiceId],
          )
        ).rows[0];
        if (!row) return fail("not-found");
        const invoice = decodeInvoice(row);
        const { today, first } = (
          await tx.query<{ today: string; first: string | null }>(
            `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS today,
                    (SELECT to_char(min(received_on),'YYYY-MM-DD') FROM simple_invoice_payments
                     WHERE invoice_id=$1 AND kind='receipt') AS first`,
            [invoice.id],
          )
        ).rows[0]!;
        if (
          invoice.revision !== input.expectedRevision ||
          input.amountCents > invoice.paidCents - invoice.refundedCents! ||
          input.refundedOn > today ||
          input.refundedOn < String(first)
        )
          return fail("conflict");
        await tx.query(
          "INSERT INTO simple_invoice_payments(id,invoice_id,actor_id,amount_cents,received_on,kind,evidence_reference) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            randomUUID(),
            invoice.id,
            actor,
            input.amountCents,
            input.refundedOn,
            "refund",
            input.evidence,
          ],
        );
        await tx.query(
          "UPDATE simple_invoices SET refunded_cents=refunded_cents+$2,revision=revision+1 WHERE id=$1",
          [invoice.id, input.amountCents],
        );
        await logInvoiceChange(
          tx,
          actor,
          "payment_refunded",
          invoice.id,
          input.amountCents,
        );
        return remember(tx, actor, input.operationId, digest, {
          invoiceId: invoice.id,
        });
      });
    },
    async voidInvoice(
      token: string,
      input: {
        invoiceId: string;
        expectedRevision: number;
        operationId: string;
        reason: string;
      },
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (
        !input ||
        !invoiceUuid(input.invoiceId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision) ||
        !invoiceText(input.reason, 500)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        const digest = invoiceDigest({ action: "void", input }),
          previous = await replay<{ invoiceId: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        const row = (
          await tx.query<StoredInvoice>(
            `SELECT ${invoiceColumns} FROM simple_invoices WHERE id=$1 FOR UPDATE`,
            [input.invoiceId],
          )
        ).rows[0];
        if (!row) return fail("not-found");
        // #858 RESEND-04: an Unconfirmed invoice, or one stuck Sending, can
        // be voided; a send still in progress can't.
        if (
          row.revision !== input.expectedRevision ||
          row.voidReason !== null ||
          Number(row.paidCents) !== 0 ||
          (await inFlight(tx, row))
        )
          return fail("conflict");
        await tx.query(
          "UPDATE simple_invoices SET void_reason=$2,voided_at=clock_timestamp(),voided_by=$3,revision=revision+1 WHERE id=$1",
          [row.id, input.reason, actor],
        );
        await logInvoiceChange(
          tx,
          actor,
          "invoice_voided",
          row.id,
          Number(row.totalCents),
          input.reason,
        );
        return remember(tx, actor, input.operationId, digest, {
          invoiceId: row.id,
        });
      });
    },
    async inspect(
      token: string,
      key: string,
      admin = false,
    ): Promise<InvoiceResult<{ result: unknown }>> {
      if (!invoiceUuid(key)) return fail("invalid");
      return run(token, admin, async (tx, actor) => {
        if (!admin) await owner(tx, actor);
        const row = (
          await tx.query<{ result: unknown }>(
            "SELECT result FROM simple_invoice_operations WHERE actor_id=$1 AND operation_id=$2",
            [actor, key],
          )
        ).rows[0];
        return row ? { kind: "ready", value: row } : fail("not-found");
      });
    },
    /**
     * Claims one email of the invoice. #858 RESEND-01/03: `to` sends it again
     * after an Unconfirmed delivery, or Sending for more than 10 minutes, to
     * the address the administrator confirmed; the document keeps its own.
     */
    async claimEmail(
      token: string,
      input: {
        invoiceId: string;
        expectedRevision: number;
        operationId: string;
        to?: string;
      },
    ): Promise<
      InvoiceResult<{ send: boolean; invoice: StoredInvoice; to: string }>
    > {
      if (
        !input ||
        !invoiceUuid(input.invoiceId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision) ||
        (input.to !== undefined && !normalizedEmail(input.to))
      )
        return fail("invalid");
      const again = input.to !== undefined;
      return run<{ send: boolean; invoice: StoredInvoice; to: string }>(
        token,
        true,
        async (tx, actor) => {
          const digest = invoiceDigest({ action: "email", input }),
            previous = await replay<{ invoiceId: string }>(
              tx,
              actor,
              input.operationId,
              digest,
            );
          if (previous && previous.kind !== "ready") return previous;
          const row = (
            await tx.query<StoredInvoice>(
              `SELECT ${invoiceColumns},owner_id AS "ownerId" FROM simple_invoices WHERE id=$1 FOR UPDATE`,
              [input.invoiceId],
            )
          ).rows[0];
          if (!row) return fail("not-found");
          const recipient = (row.document as { recipientEmail?: string })
              .recipientEmail,
            to = again ? normalizedEmail(input.to!)! : (recipient ?? "");
          if (previous)
            return {
              kind: "ready",
              value: { send: false, invoice: decodeInvoice(row), to },
            };
          // #875 DELINV-02: nothing is emailed once the student's account is gone.
          if (
            row.voidReason !== null ||
            row.revision !== input.expectedRevision ||
            !row.ownerId ||
            (again
              ? !(
                  row.delivery === "unconfirmed" ||
                  (row.delivery === "sending" && (await stuck(tx, row.id)))
                )
              : row.delivery !== "not_sent")
          )
            return fail("conflict");
          // #842 NOEMAIL-03: nothing to send to without an email.
          if (!recipient) return fail("invalid");
          // #892 LAUNCH-07: an invoice is emailed only in its own invoicing
          // mode, so a sample from the demo site never reaches a real sender.
          if (Boolean(row.document.sample) !== settings.sample)
            return fail("conflict");
          await tx.query(
            "UPDATE simple_invoices SET delivery='sending',delivery_operation=$2,revision=revision+1 WHERE id=$1",
            [row.id, input.operationId],
          );
          // #858: the attempt and its address, for the invoice's timeline.
          await tx.query(
            "INSERT INTO simple_invoice_deliveries(invoice_id,operation_id,actor_id,email,again) VALUES($1,$2,$3,$4,$5)",
            [row.id, input.operationId, actor, to, again],
          );
          await remember(tx, actor, input.operationId, digest, {
            invoiceId: row.id,
          });
          return {
            kind: "ready",
            value: { send: true, invoice: decodeInvoice(row), to },
          };
        },
      );
    },
    async finishEmail(
      token: string,
      invoiceId: string,
      operationId: string,
      sent: boolean,
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (!invoiceUuid(invoiceId) || !invoiceUuid(operationId))
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        const receipt = (
          await tx.query(
            "SELECT 1 FROM simple_invoice_operations WHERE actor_id=$1 AND operation_id=$2 AND result->>'invoiceId'=$3",
            [actor, operationId, invoiceId],
          )
        ).rowCount;
        if (!receipt) return fail("denied");
        const updated = await tx.query<{ sample: boolean; total: string }>(
          "UPDATE simple_invoices SET delivery=$3,revision=revision+1 WHERE id=$1 AND delivery_operation=$2 AND delivery='sending' RETURNING sample,total_cents AS total",
          [invoiceId, operationId, sent ? "sent" : "unconfirmed"],
        );
        if (!updated.rowCount) return fail("conflict");
        await tx.query(
          "UPDATE simple_invoice_deliveries SET outcome=$3,finished_at=clock_timestamp() WHERE invoice_id=$1 AND operation_id=$2",
          [invoiceId, operationId, sent ? "sent" : "unconfirmed"],
        );
        // #873 HISTORY-01: a sample invoice's email goes nowhere.
        await logInvoiceChange(
          tx,
          actor,
          !sent
            ? "invoice_email_unconfirmed"
            : updated.rows[0]!.sample
              ? "invoice_email_simulated"
              : "invoice_emailed",
          invoiceId,
          Number(updated.rows[0]!.total),
        );
        return { kind: "ready", value: { invoiceId } };
      });
    },
    /**
     * #858 RESEND-02/03: the administrator confirmed the student received an
     * Unconfirmed invoice (or one stuck Sending), so it counts as sent and
     * can become overdue.
     */
    async markSent(
      token: string,
      input: {
        invoiceId: string;
        expectedRevision: number;
        operationId: string;
      },
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (
        !input ||
        !invoiceUuid(input.invoiceId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        const digest = invoiceDigest({ action: "mark-sent", input }),
          previous = await replay<{ invoiceId: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous) return previous;
        const row = (
          await tx.query<StoredInvoice>(
            `SELECT ${invoiceColumns} FROM simple_invoices WHERE id=$1 FOR UPDATE`,
            [input.invoiceId],
          )
        ).rows[0];
        if (!row) return fail("not-found");
        if (
          row.revision !== input.expectedRevision ||
          row.voidReason !== null ||
          !(
            row.delivery === "unconfirmed" ||
            (row.delivery === "sending" && (await stuck(tx, row.id)))
          )
        )
          return fail("conflict");
        await tx.query(
          "UPDATE simple_invoices SET delivery='sent',delivery_operation=$2,revision=revision+1 WHERE id=$1",
          [row.id, input.operationId],
        );
        await tx.query(
          "INSERT INTO simple_invoice_deliveries(invoice_id,operation_id,actor_id,outcome,finished_at) VALUES($1,$2,$3,'marked_sent',clock_timestamp())",
          [row.id, input.operationId, actor],
        );
        await logInvoiceChange(
          tx,
          actor,
          "invoice_marked_sent",
          row.id,
          Number(row.totalCents),
        );
        return remember(tx, actor, input.operationId, digest, {
          invoiceId: row.id,
        });
      });
    },
    /**
     * #883 REMIND-01/03/04: claims one payment reminder of a sent invoice
     * with a balance due, to the student's current invoice email. At most
     * one sent reminder every 7 days and one at a time; the invoice's own
     * delivery and revision are left as they are.
     */
    async claimReminder(
      token: string,
      input: {
        invoiceId: string;
        expectedRevision: number;
        operationId: string;
      },
    ): Promise<
      InvoiceResult<{
        send: boolean;
        invoice: StoredInvoice;
        to: string;
        today: string;
      }>
    > {
      if (
        !input ||
        !invoiceUuid(input.invoiceId) ||
        !invoiceUuid(input.operationId) ||
        !invoiceCents(input.expectedRevision)
      )
        return fail("invalid");
      return run<{
        send: boolean;
        invoice: StoredInvoice;
        to: string;
        today: string;
      }>(token, true, async (tx, actor) => {
        const digest = invoiceDigest({ action: "remind", input }),
          previous = await replay<{ invoiceId: string }>(
            tx,
            actor,
            input.operationId,
            digest,
          );
        if (previous && previous.kind !== "ready") return previous;
        const row = (
          await tx.query<StoredInvoice>(
            `SELECT ${invoiceColumns},owner_id AS "ownerId" FROM simple_invoices WHERE id=$1 FOR UPDATE`,
            [input.invoiceId],
          )
        ).rows[0];
        if (!row) return fail("not-found");
        const invoice = decodeInvoice(row),
          today = await torontoToday(tx),
          to =
            (row.ownerId
              ? (
                  await tx.query<{ email: string }>(
                    "SELECT email FROM billing_profiles WHERE owner_id=$1",
                    [row.ownerId],
                  )
                ).rows[0]?.email
              : undefined) ??
            (row.document as { recipientEmail?: string }).recipientEmail ??
            "";
        if (previous)
          return { kind: "ready", value: { send: false, invoice, to, today } };
        const tried = await reminders(tx, row.id);
        if (
          row.revision !== input.expectedRevision ||
          !reminderAllowed(invoice) ||
          tried.some((r) => r.outcome === null) ||
          nextReminderOn(tried, today) !== null ||
          // #892 LAUNCH-07: only in this service's own invoicing mode.
          Boolean(row.document.sample) !== settings.sample
        )
          return fail("conflict");
        if (!to) return fail("invalid");
        await tx.query(
          "INSERT INTO simple_invoice_reminders(invoice_id,operation_id,actor_id,email) VALUES($1,$2,$3,$4)",
          [row.id, input.operationId, actor, to],
        );
        await remember(tx, actor, input.operationId, digest, {
          invoiceId: row.id,
        });
        return { kind: "ready", value: { send: true, invoice, to, today } };
      });
    },
    /**
     * #883 REMIND-01/05: what became of a claimed reminder. A failed or
     * unconfirmed one doesn't count towards the 7 days.
     */
    async finishReminder(
      token: string,
      invoiceId: string,
      operationId: string,
      outcome: "sent" | "failed" | "unconfirmed",
    ): Promise<InvoiceResult<{ invoiceId: string }>> {
      if (
        !invoiceUuid(invoiceId) ||
        !invoiceUuid(operationId) ||
        !["sent", "failed", "unconfirmed"].includes(outcome)
      )
        return fail("invalid");
      return run(token, true, async (tx, actor) => {
        const updated = await tx.query<{ sample: boolean; due: string }>(
          `UPDATE simple_invoice_reminders r SET outcome=$3,finished_at=clock_timestamp()
             FROM simple_invoices i
            WHERE r.invoice_id=$1 AND r.operation_id=$2 AND r.actor_id=$4 AND r.outcome IS NULL AND i.id=r.invoice_id
            RETURNING i.sample,i.total_cents-i.paid_cents AS due`,
          [invoiceId, operationId, outcome, actor],
        );
        if (!updated.rowCount) return fail("conflict");
        // #873 HISTORY-01: a sample invoice's reminder goes nowhere.
        await logInvoiceChange(
          tx,
          actor,
          outcome === "failed"
            ? "invoice_reminder_failed"
            : outcome === "unconfirmed"
              ? "invoice_reminder_unconfirmed"
              : updated.rows[0]!.sample
                ? "invoice_reminder_simulated"
                : "invoice_reminder_sent",
          invoiceId,
          Number(updated.rows[0]!.due),
        );
        return { kind: "ready", value: { invoiceId } };
      });
    },
    async generateDue(
      token: string,
    ): Promise<InvoiceResult<{ created: number }>> {
      return run(token, true, (tx, actor) => due(tx, actor));
    },
    async generateScheduled(): Promise<InvoiceResult<{ created: number }>> {
      try {
        return await practiceTransaction(pool, async (tx) => {
          // Accepted agreements authorize this bounded worker; browser expiry is not cancellation.
          const lease = (
            await tx.query<{ expires: Date }>(
              "SELECT clock_timestamp()+interval '10 seconds' AS expires",
            )
          ).rows[0]!;
          await tx.observe([lease.expires]);
          return due(tx);
        });
      } catch {
        return fail("unavailable");
      }
    },
    /** ISSUER-02: forms omit the tax field when the server computes HST. */
    tax: settings.tax,
    /** LAUNCH-07 (#892): whether this site issues samples or real invoices. */
    sample: settings.sample,
  };
}
export type SimpleInvoiceStore = ReturnType<typeof simpleInvoiceStore>;
