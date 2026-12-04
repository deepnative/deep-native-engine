import { ADMIN_CHANGE_TITLES } from "./mcp-admin-tool-titles.ts";
import type { PoolClient } from "pg";
import { escape } from "./views.ts";

export const CHANGE_HISTORY_PAGE = 30;

export type BillingChangeAction =
  | "plan_offered"
  | "rate_set"
  | "hours_returned"
  | "hours_overridden"
  | "hours_entered"
  | "billing_period_set"
  | "coaching_invoice_issued"
  | "issued_from_draft"
  | "monthly_invoice_issued"
  | "payment_recorded"
  | "payment_refunded"
  | "invoice_voided"
  | "invoice_emailed"
  | "invoice_email_unconfirmed"
  | "invoice_email_simulated"
  | "terms_saved"
  | "agreed_early_release"
  | "agreed_refund"
  | "agreed_other"
  | "monthly_plan_cancelled"
  | "one_time_plan_cancelled"
  | "plan_withdrawn"
  | "agreement_cancelled"
  | "payment_reversed"
  | "billing_item_set"
  | "period_opened"
  | "period_closed"
  | "student_period_opened"
  | "student_period_closed"
  | "invoice_marked_sent"
  | "billing_details_set"
  | "invoice_reminder_sent"
  | "invoice_reminder_simulated"
  | "invoice_reminder_failed"
  | "invoice_reminder_unconfirmed";
export type BillingChange = {
  /** Null for a company-wide change, such as opening a billing period. */
  memberId: string | null;
  month?: string;
  amountCents?: number;
  /** #873 HISTORY-02: the invoice; its number is copied onto the entry. */
  invoiceId?: string;
  /** #873 HISTORY-03: the reason the action required. */
  reason?: string;
};
type Queryable = {
  query: (text: string, values?: unknown[]) => Promise<unknown>;
};

/** #40 CHANGELOG-04: call inside the change's transaction, so neither happens alone. */
export const logBillingChange = (
  tx: Queryable,
  actor: string,
  action: BillingChangeAction,
  change: BillingChange,
) =>
  tx.query(
    "INSERT INTO billing_change_events(actor_id,action,member_id,month,amount_cents,invoice_id,invoice_number,reason) VALUES($1,$2,$3,$4,$5,$6,(SELECT document->>'number' FROM simple_invoices WHERE id=$6),$7)",
    [
      actor,
      action,
      change.memberId,
      change.month ?? null,
      change.amountCents ?? null,
      change.invoiceId ?? null,
      change.reason?.trim() || null,
    ],
  );
/** The same, for a change to one invoice: its student and number come from it. */
export const logInvoiceChange = (
  tx: Queryable,
  actor: string | null,
  action:
    | BillingChangeAction
    | "test_payment_received"
    | "test_payment_failed"
    | "test_refund_recorded",
  invoiceId: string,
  amountCents: number,
  reason?: string,
) =>
  tx.query(
    "INSERT INTO billing_change_events(actor_id,action,member_id,amount_cents,invoice_id,invoice_number,reason) SELECT $1,$2,owner_id,$3,id,document->>'number',$5 FROM simple_invoices WHERE id=$4",
    [actor, action, amountCents, invoiceId, reason?.trim() || null],
  );

export type ChangeEntry = {
  source: "billing" | "role" | "student" | "launch" | "agent" | "agentchange";
  action: string;
  at: Date;
  /** The administrator; `actorFound` is false once their member account is gone. */
  actorFound: boolean;
  actorName: string | null;
  /** The member affected; `personFound` is false once their account is gone. */
  personFound: boolean;
  personName: string | null;
  /** The role holder, known by their verified email's account. */
  holderFound: boolean;
  holderName: string | null;
  role: string | null;
  month: string | null;
  amountCents: number | null;
  /** #881, #873 HISTORY-03: the reason the action required. */
  reason?: string | null;
  /** #873 HISTORY-02: the invoice's number, and its ID while it is kept. */
  invoiceNumber?: string | null;
  invoiceId?: string | null;
};
export type ChangeHistory = { entries: ChangeEntry[]; older: string | null };
export type ChangeHistoryResult =
  | { kind: "ready"; value: ChangeHistory }
  | { kind: "invalid" }
  | { kind: "denied" | "unavailable" };

// Selects no email, hash, token or staff ID, so the page can't show one.
// #873: a billing entry carries its invoice number and the reason the action
// required; the invoice ID is given only while the invoice is kept.
const HISTORY = `
WITH events AS (
  SELECT 'role' AS source,id,occurred_at,actor_id,action,role,email_hash,learner_id AS member_id,NULL::text AS month,NULL::bigint AS amount_cents,NULL::text AS reason,NULL::uuid AS invoice_id,NULL::text AS invoice_number
    FROM account_role_events
  UNION ALL
  SELECT 'billing',id,occurred_at,actor_id,action,NULL,NULL,member_id,month,amount_cents,reason,invoice_id,invoice_number
    FROM billing_change_events
  UNION ALL
  SELECT 'student',id,occurred_at,actor_id,action,NULL,NULL,member_id,NULL,NULL,reason,NULL,NULL
    FROM student_account_events
  UNION ALL
  -- #892 LAUNCH-14: the one-time launch cleanup, counts only, no actor.
  SELECT 'launch',id,completed_at,NULL,'cleanup',NULL,NULL,NULL,NULL,NULL,
    format('%s accounts deleted, %s sample invoices deleted, %s real invoices kept for retention',
      accounts_deleted,sample_invoices_deleted,real_invoices_kept),NULL,NULL
    FROM launch_cleanup_runs
  UNION ALL
  -- #920: an agent key allowed to use administrator tools, or that ended.
  -- #932: the role column says whether the allowance included changes.
  SELECT 'agent',id,occurred_at,actor_id,action,CASE WHEN changes THEN 'changes' END,NULL,NULL,NULL,NULL,
    to_char(until AT TIME ZONE 'UTC','"until" YYYY-MM-DD HH24:MI "UTC"'),NULL,NULL
    FROM agent_key_administration_events
  UNION ALL
  -- #932: a change an administrator's agent key made. The action is the
  -- tool and the reason column is how it ended.
  SELECT 'agentchange',id,occurred_at,actor_id,tool,NULL,NULL,NULL,NULL,NULL,
    outcome,NULL,NULL
    FROM agent_administrator_change_events
)
SELECT e.source,e.id::text AS id,e.action,e.occurred_at AS at,e.role,e.month,
  e.amount_cents::integer AS "amountCents",e.reason,
  e.invoice_number AS "invoiceNumber",i.id AS "invoiceId",
  to_char(e.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS key,
  -- #745 The binding goes when the administrator's member account is deleted.
  -- A current administrator may have no learner profile, so no name to show.
  s.staff_id IS NOT NULL AS "actorFound",actor.display_name AS "actorName",
  person.id IS NOT NULL AS "personFound",person.display_name AS "personName",
  holder.id IS NOT NULL AS "holderFound",holder.display_name AS "holderName"
FROM events e
LEFT JOIN administrator_sessions s ON s.staff_id=e.actor_id
LEFT JOIN learners actor ON actor.id=s.member_id
LEFT JOIN learners person ON person.id=e.member_id
LEFT JOIN simple_invoices i ON i.id=e.invoice_id
LEFT JOIN LATERAL (
  SELECT l.id,l.display_name FROM member_email_identities i
    JOIN learners l ON l.id=i.principal_id
   WHERE i.email_hash=e.email_hash ORDER BY l.id LIMIT 1
) holder ON true
WHERE $1::timestamptz IS NULL OR (e.occurred_at,e.source,e.id)<($1::timestamptz,$2::text,$3::bigint)
ORDER BY e.occurred_at DESC,e.source DESC,e.id DESC LIMIT $4`;

const CURSOR =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|(billing|role|student|launch|agent|agentchange)\|(\d{1,18})$/;

function position(before: string | undefined) {
  if (before === undefined) return [null, null, null];
  const match = CURSOR.exec(Buffer.from(before, "base64url").toString());
  return match && !Number.isNaN(Date.parse(match[1]!))
    ? [match[1]!, match[2]!, match[3]!]
    : null;
}

/** #40 CHANGELOG-02/11: both logs, newest first; the caller has checked the administrator. */
export async function readChangeHistory(
  tx: PoolClient,
  before: string | undefined,
): Promise<Extract<ChangeHistoryResult, { kind: "ready" | "invalid" }>> {
  const from = position(before);
  if (!from) return { kind: "invalid" };
  const found = await tx.query<ChangeEntry & { id: string; key: string }>(
    HISTORY,
    [...from, CHANGE_HISTORY_PAGE + 1],
  );
  const rows = found.rows.slice(0, CHANGE_HISTORY_PAGE);
  const last = rows[CHANGE_HISTORY_PAGE - 1];
  return {
    kind: "ready",
    value: {
      entries: rows.map(({ id: _id, key: _key, ...entry }) => entry),
      older:
        found.rows.length > CHANGE_HISTORY_PAGE
          ? Buffer.from(`${last!.key}|${last!.source}|${last!.id}`).toString(
              "base64url",
            )
          : null,
    },
  };
}

const NAMELESS = "someone with no name set";
const money = (cents: number | null) =>
  cents === null ? "" : ` of CAD ${(cents / 100).toFixed(2)}`;
const roleName = (role: string | null) =>
  role === "admin" ? "Admin" : role === "coach" ? "Coach" : "staff";

function actorText(entry: ChangeEntry) {
  // TESTPAY-10: no staff member acted, so this can't read as a former administrator.
  if (entry.action.startsWith("test_")) return "A signed test event";
  if (!entry.actorFound) return "A former administrator";
  return entry.actorName
    ? escape(entry.actorName)
    : "An administrator with no name set";
}
function personText(entry: ChangeEntry) {
  if (!entry.personFound) return "a deleted account";
  return entry.personName ? escape(entry.personName) : NAMELESS;
}
function holderText(entry: ChangeEntry) {
  if (!entry.holderFound) return "an email not linked to an account";
  return entry.holderName ? escape(entry.holderName) : NAMELESS;
}

/** #873 HISTORY-02: the invoice's number, linked while the invoice is kept. */
function invoiceNumber(entry: ChangeEntry) {
  if (!entry.invoiceNumber) return "";
  const number = escape(entry.invoiceNumber);
  return entry.invoiceId
    ? ` <a href="/operator/invoices/${escape(entry.invoiceId)}">${number}</a>`
    : ` ${number}`;
}
/** #932: how a change made with an agent key ended. */
const AGENT_OUTCOMES: Record<string, string> = {
  changed: "Done",
  refused: "Refused; nothing changed",
  uncertain: "The outcome is uncertain",
  started: "The outcome was not recorded",
};
const AGREED: Record<string, string> = {
  agreed_early_release: "an early release",
  agreed_refund: "a refund",
  agreed_other: "a change",
};

/** One plain sentence, so a later kind of record still shows rather than vanishing. */
export function changeText(entry: ChangeEntry) {
  // #892 LAUNCH-14: no staff member acted; the launch release did it once.
  if (entry.source === "launch")
    return `Launch cleanup (#892): ${escape(String(entry.reason))}.`;
  // #920: the reason column holds how long an allowance could last. The
  // key's name is not kept, because this entry outlives the account.
  if (entry.source === "agent")
    return entry.action === "ended"
      ? `${actorText(entry)} ended administrator tools for one of their agent keys.`
      : `${actorText(entry)} allowed one of their agent keys to use administrator tools${entry.role === "changes" ? " and make administrator changes" : ""}, ${escape(String(entry.reason))}.`;
  // #932: the change itself is listed by its own entry; this one says an
  // agent key was used for it. No key name: this entry outlives the account.
  if (entry.source === "agentchange")
    return `${actorText(entry)} used one of their agent keys: ${escape(ADMIN_CHANGE_TITLES[entry.action] ?? entry.action)}. ${AGENT_OUTCOMES[entry.reason ?? ""] ?? AGENT_OUTCOMES.started}.`;
  // #873 HISTORY-01: a student cancelling their own plan acted themselves.
  if (entry.source === "billing" && entry.action.endsWith("_plan_cancelled"))
    return `${personText(entry)} cancelled their ${entry.action.startsWith("monthly") ? "monthly" : "one-time"} course plan${money(entry.amountCents)}.`;
  const named = invoiceNumber(entry),
    invoice = named ? `invoice${named}` : "an invoice",
    who = actorText(entry),
    person = personText(entry),
    holder = holderText(entry),
    // #832: a calendar month, or a defined period named by its first day.
    month = !entry.month
      ? ""
      : entry.month.length === 10
        ? `the period starting ${escape(entry.month)}`
        : escape(entry.month);
  const change: Record<string, string> = {
    "role:granted": `gave ${holder} the ${roleName(entry.role)} role`,
    "role:removed": `removed the ${roleName(entry.role)} role from ${holder}`,
    "role:assigned": `made ${holder} a coach for ${person}`,
    "role:cleared": `removed ${holder} as a coach for ${person}`,
    "billing:plan_offered": `offered ${person} a course plan${money(entry.amountCents)}`,
    "billing:rate_set": `set the coaching rate for ${person} to${money(entry.amountCents).replace(" of", "")} per hour from ${month}`,
    "billing:hours_returned": `returned the coaching hours for ${person} for ${month}`,
    // #904 ITEM-04: the new item is kept in the reason column.
    "billing:billing_item_set": `set the billing item for ${person} to “${escape(String(entry.reason))}”`,
    // #923: a company-wide two-week period, or one student's own period.
    "billing:period_opened": `opened the billing period starting ${escape(String(entry.month))} for students`,
    "billing:period_closed": `closed the billing period starting ${escape(String(entry.month))} for students`,
    "billing:student_period_opened": `opened the billing period starting ${escape(String(entry.month))} for ${person}`,
    "billing:student_period_closed": `closed the billing period starting ${escape(String(entry.month))} for ${person}`,
    "billing:billing_period_set": `set the coaching billing period for ${person}${entry.month ? `, starting ${escape(entry.month)}` : ""}`,
    "billing:hours_overridden": `changed the coaching hours ${person} reported for ${month}`,
    "billing:hours_entered": `entered the coaching hours for ${person} for ${month}`,
    "billing:issued_from_draft": `issued the invoice${named} for ${person} for ${month} from their saved draft`,
    // TERMSINV318: a coaching-terms invoice is logged with no month.
    "billing:coaching_invoice_issued": month
      ? `issued ${person} a coaching invoice${named}${money(entry.amountCents)} for ${month}`
      : `issued ${person} an invoice${named} for their coaching terms${money(entry.amountCents)}`,
    "billing:monthly_invoice_issued": `issued ${person} a monthly invoice${named}${money(entry.amountCents)}`,
    "billing:payment_recorded": `recorded a payment${money(entry.amountCents)} from ${person}${entry.invoiceNumber ? ` for ${invoice}` : ""}`,
    // #859 PAYFIX-04: a mistaken receipt undone; no money moved.
    "billing:payment_reversed": `reversed a payment${money(entry.amountCents)} from ${person}${named ? ` on ${invoice}` : ""} recorded by mistake; no money moved`,
    "billing:payment_refunded": `recorded a refund${money(entry.amountCents)} to ${person}${entry.invoiceNumber ? ` on ${invoice}` : ""}`,
    "billing:test_payment_received": `recorded a simulated test payment${money(entry.amountCents)} for ${person}${entry.invoiceNumber ? ` on ${invoice}` : ""}; no money moved`,
    "billing:test_payment_failed": `recorded a simulated failed test payment${money(entry.amountCents)} for ${person}${entry.invoiceNumber ? ` on ${invoice}` : ""}; no money moved`,
    "billing:test_refund_recorded": `recorded a simulated test refund${money(entry.amountCents)} for ${person}${entry.invoiceNumber ? ` on ${invoice}` : ""}; no money moved`,
    "billing:invoice_voided": `voided ${invoice}${money(entry.amountCents)} for ${person}`,
    "billing:invoice_emailed": `emailed ${invoice}${money(entry.amountCents)} to ${person}`,
    "billing:invoice_email_unconfirmed": `tried to email ${invoice}${money(entry.amountCents)} to ${person}; it isn't known whether the email was sent`,
    // #858 RESEND-02: the student confirmed they received it.
    "billing:invoice_marked_sent": `marked ${invoice}${money(entry.amountCents)} for ${person} as sent; the student confirmed they received it`,
    // #921 ADMINBILL-01: the fields changed are kept in the reason column.
    "billing:billing_details_set": `changed the billing details for ${person} (${escape(String(entry.reason))})`,
    "billing:invoice_email_simulated": `simulated emailing sample ${invoice}${money(entry.amountCents)} to ${person}; no email went out`,
    // #883 REMIND-01/05: the amount is the balance the reminder named.
    "billing:invoice_reminder_sent": `sent ${person} a payment reminder for ${invoice}, balance${money(entry.amountCents).replace(" of", "")}`,
    "billing:invoice_reminder_simulated": `simulated a payment reminder to ${person} for sample ${invoice}, balance${money(entry.amountCents).replace(" of", "")}; no email went out`,
    "billing:invoice_reminder_failed": `tried to send ${person} a payment reminder for ${invoice}; it was not sent`,
    "billing:invoice_reminder_unconfirmed": `tried to send ${person} a payment reminder for ${invoice}; it isn't known whether it was sent`,
    // #869 PLANADMIN-05: the reason follows the sentence.
    "billing:plan_withdrawn": `withdrew a course proposal${money(entry.amountCents)} for ${person}`,
    "billing:agreement_cancelled": `cancelled the monthly course agreement${money(entry.amountCents)} for ${person} from its next invoice`,
    "billing:terms_saved": `saved new coaching terms for ${person}${money(entry.amountCents)}${entry.month ? ` starting ${escape(entry.month)}` : ""}`,
    ...Object.fromEntries(
      Object.entries(AGREED).map(([action, what]) => [
        `billing:${action}`,
        `recorded ${what} agreed with ${person}`,
      ]),
    ),
    // #881 ARCH881-01/03, DEL881-01: the deleted student is not named.
    "student:archived": `archived ${person}`,
    "student:unarchived": `unarchived ${person}`,
    "student:deleted": "deleted a student account",
    // #922 ADMINNAME-01: the previous name is kept in the reason column.
    "student:renamed": `renamed ${entry.reason ? `“${escape(entry.reason)}”` : "a student with no name set"} to ${person}`,
  };
  return `${who} ${change[`${entry.source}:${entry.action}`] ?? "made a change"}.${
    entry.reason &&
    !["billing_item_set", "billing_details_set", "renamed"].includes(
      entry.action,
    )
      ? ` Reason: ${escape(entry.reason)}`
      : ""
  }`;
}

const when = (at: Date) =>
  `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;

export function changeHistoryBody(
  history: ChangeHistory,
  first: boolean,
  menu = "",
) {
  const items = history.entries
    .map(
      (entry) =>
        `<li><time datetime="${entry.at.toISOString()}">${when(entry.at)}</time><br>${changeText(entry)}</li>`,
    )
    .join("");
  return `<div class="portal-page">${menu}<div class="portal-intro"><h1>Change history</h1><p>Who changed a role, a student's coaches or someone's billing, and when, newest first. An entry about an invoice names it and links to it, and an action that needed a reason shows it. Entries can't be edited, and they stay when an account is deleted.</p></div><section class="portal-card" aria-labelledby="change-entries"><h2 id="change-entries">Changes</h2>${
    items
      ? `<ul>${items}</ul>`
      : `<p role="status">${first ? "No changes are recorded." : "There are no older entries."}</p>`
  }${
    history.older
      ? `<p><a href="/operator/changes?before=${encodeURIComponent(history.older)}">Older entries</a></p>`
      : ""
  }</section><section class="portal-card" aria-labelledby="change-covers"><h2 id="change-covers">What this covers</h2><p>Roles and coach assignments, archiving, deleting and renaming students, offering, withdrawing and cancelling plans, saving coaching terms, recording agreed changes, setting coaching rates, billing items and students' billing details, opening and closing billing periods, entering, changing and returning hours, issuing, emailing, marking as sent and voiding invoices, recording payments and refunds, and reversing a payment recorded by mistake. It also lists a student cancelling their own course plan, an administrator allowing one of their agent keys to use administrator tools or ending that, and each change made with such a key.</p><p>It doesn't list anything else members do themselves, or invoices the scheduled run creates. It doesn't list time-limited staff access to a member's work. Members see that under When staff opened my work.</p><p>The one-time launch cleanup (#892) is listed with its counts.</p><p>Signed test events on sample invoices are listed as test events. No staff member acted on them and no money moved. Emailing a sample invoice is simulated, and no email goes out.</p><p>Issuing invoices, returning hours and setting rates are listed only from when this history began. Older records didn't say who did them. Entries made before December 2026 have no invoice number or reason, and emails, coaching terms, agreed changes and cancelled plans are listed only from then.</p></section></div>`;
}
