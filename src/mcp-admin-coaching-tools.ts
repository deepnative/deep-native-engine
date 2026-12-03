import { randomUUID } from "node:crypto";
import {
  AGREED_KINDS,
  parseAgreedChange,
  type CoachingAgreedChangesStore,
} from "./coaching-agreed-changes.ts";
import {
  parseCoachingTerms,
  type CoachingTermsStore,
} from "./coaching-terms.ts";
import {
  coachingDate,
  coachingMonth,
  coachingSubtotal,
} from "./coaching-values.ts";
import { postedLine } from "./invoice-line-fields.ts";
import { REASON, STUDENT, line, unread } from "./mcp-admin-change-values.ts";
import type { ToolResult } from "./mcp-protocol.ts";
import { refused } from "./mcp-tools.ts";
import {
  CODE,
  TWO_CALLS,
  changing,
  says,
  type Outcome,
  type WriteTool,
} from "./mcp-write-tools.ts";
import type { SimpleInvoiceStore } from "./simple-invoice-store.ts";
import {
  billingItem,
  invoiceCompany,
  salesTaxCents,
} from "./simple-invoice-values.ts";
import {
  DEFAULT_PAYMENT_TERMS,
  postedTerms,
  type PaymentTerms,
} from "./simple-invoice-views.ts";

/**
 * #935 (slice 4b of #915): the coaching administration an agent may do with
 * a key allowed to make administrator changes (#932). Each tool reads what
 * the student's coaching page, its package page or Billing periods shows,
 * then calls the store method that page's form calls, with the revision it
 * read. Values pass the forms' own parsers. Every tool takes two calls.
 */
export type CoachingInvoiceMethods =
  | "coachingOverview"
  | "studentBilling"
  | "billingPeriods"
  | "setCoachingRate"
  | "setBillingSchedule"
  | "setBillingItem"
  | "setStudentBilling"
  | "setPeriodOpen"
  | "overrideCoachingHours"
  | "returnCoaching"
  | "issueCoaching"
  | "issueCoachingFromDraft"
  | "issueCoachingTerms"
  | "coachingTermsInvoice"
  | "tax"
  | "sample";
export interface AdminCoachingStores {
  invoices?: Pick<SimpleInvoiceStore, CoachingInvoiceMethods>;
  coachingTerms?: Pick<CoachingTermsStore, "forStudent" | "save">;
  agreedChanges?: Pick<CoachingAgreedChangesStore, "record">;
}
type Tool<B> = WriteTool<B, AdminCoachingStores>;
/** Typed loosely here; each store validates what it is given. */
const tool = <B>(definition: Tool<B>) => definition as unknown as Tool<unknown>;
type Overview = Extract<
  Awaited<ReturnType<SimpleInvoiceStore["coachingOverview"]>>,
  { kind: "ready" }
>["value"];

const PERIOD = {
  type: "string",
  description:
    "The period's key, from admin_get_student_coaching: YYYY-MM-DD (its first day) or YYYY-MM.",
};
const ISSUE_FIELDS = {
  taxCents: {
    type: "integer",
    description:
      "The tax in cents, only on a site that takes a typed tax. Leave it out where the site works out the tax itself.",
  },
  paymentTerms: {
    type: "string",
    enum: ["due_on_receipt", "net_15", "net_30"],
    description: "Net 15 when left out.",
  },
  item: {
    type: "string",
    description:
      "This invoice's billing item, up to 100 characters. Give it together with `description`, or leave both out for the usual line.",
  },
  description: {
    type: "string",
    description: "This invoice's line description, up to 200 characters.",
  },
};
const ISSUE_TYPES = {
  taxCents: "integer",
  paymentTerms: "string",
  item: "string",
  description: "string",
} as const;

/** The student's coaching page, for one period when it is named. */
async function page(
  stores: AdminCoachingStores,
  token: string,
  id: unknown,
  period?: string,
  /** Return is the one form the page keeps for an archived student. */
  whenArchived = false,
): Promise<ToolResult | { v: Overview }> {
  if (typeof id !== "string") return refused("invalid");
  if (!stores.invoices) return refused("not-set-up");
  const read = await stores.invoices.coachingOverview(token, period, id);
  if (read.kind !== "ready") return unread(read.kind, true);
  if (read.value.archived && !whenArchived)
    return says(
      "Nothing was changed: that student is archived, so their rates, periods, hours, terms and invoices can't be changed. Unarchive them first with admin_unarchive_student.",
    );
  return { v: read.value };
}
/** As the page: a period is invoiced only after its last day. */
const notEnded = (v: Overview, today: string) =>
  v.period && v.period.end >= today
    ? says(
        `Nothing was changed: that period ends on ${v.period.end}. Its invoice can be issued from the day after.`,
      )
    : null;
const who = (v: Overview) => ({
  studentReference: v.ownerId,
  student: v.displayName,
});
const dates = (v: Overview) =>
  v.period ? { start: v.period.start, end: v.period.end } : null;
const NOT_REQUESTED =
  "Nothing was changed: the student hasn't requested an invoice for those hours.";
const NO_HOURS =
  "Nothing was changed: that student has no hours saved for that period.";

interface IssueChoice {
  taxCents?: number;
  terms?: PaymentTerms;
  line?: { item: string; description: string };
}
/** The issue form's own fields: tax as the site is set up, terms, the line. */
function issueChoice(
  stores: AdminCoachingStores,
  args: Record<string, unknown>,
): ToolResult | { choice: IssueChoice } {
  const computed = Boolean(stores.invoices!.tax),
    typed = args.taxCents as number | undefined;
  if (computed && typed !== undefined)
    return says(
      "Nothing was changed: this site works out the tax itself, so leave `taxCents` out.",
    );
  if (!computed && (typed === undefined || typed < 0))
    return says(
      "Nothing was changed: this site takes a typed tax, so give `taxCents` (0 for none).",
    );
  const terms = postedTerms(args.paymentTerms),
    edited = postedLine(args);
  if (!terms || edited === "invalid") return refused("invalid");
  return {
    choice: { ...(computed ? {} : { taxCents: typed }), ...terms, ...edited },
  };
}
/** The figures every issue preview states. */
function stated(
  stores: AdminCoachingStores,
  subtotalCents: number,
  choice: IssueChoice,
) {
  const tax = stores.invoices!.tax,
    taxCents = tax ? salesTaxCents(subtotalCents, tax) : choice.taxCents!;
  return {
    taxCents,
    totalCents: subtotalCents + taxCents,
    paymentTerms: choice.terms ?? DEFAULT_PAYMENT_TERMS,
    line: choice.line
      ? `${choice.line.item} · ${choice.line.description}`
      : "the student's billing item and the usual description",
    sample: Boolean(stores.invoices!.sample),
  };
}
/** The invoice the store issued, as the tool's answer. */
const issued = (
  result: Awaited<ReturnType<SimpleInvoiceStore["issueCoaching"]>>,
): Outcome =>
  result.kind === "ready"
    ? { kind: "ready", value: { invoiceId: result.value.invoiceId } }
    : result;
/** A saved change with nothing to report but the student. */
const done = (result: { kind: string }, studentReference: string): Outcome =>
  result.kind === "ready"
    ? { kind: "ready", value: { studentReference } }
    : result;
const LENGTHS: Record<string, number | null> = {
  "1-week": 7,
  "2-weeks": 14,
  month: null,
};

export const COACHING_TOOLS: Tool<unknown>[] = [
  tool<Parameters<SimpleInvoiceStore["setCoachingRate"]>[1]>({
    name: "admin_set_hourly_rate",
    title: "Set a student's hourly rate",
    description: `Administrator: set one student's hourly coaching rate from a month on, as Hourly rate on the student's page does. Hours already invoiced keep their rate. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        rateCents: {
          type: "integer",
          description: "The rate for one hour, in cents.",
        },
        effectiveMonth: {
          type: "string",
          description:
            "The first month it applies to, YYYY-MM. A period uses the rate in effect in the month of its first day, so to cover a period already under way give that period's month.",
        },
        ...CODE,
      },
      required: ["studentReference", "rateCents", "effectiveMonth"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: {
      studentReference: "string",
      rateCents: "integer",
      effectiveMonth: "string",
    },
    async prepare(stores, token, args) {
      const cents = args.rateCents as number | undefined;
      if (!cents || cents < 1 || !coachingMonth(args.effectiveMonth))
        return refused("invalid");
      const read = await page(stores, token, args.studentReference);
      if (!("v" in read)) return read;
      const { v } = read;
      return {
        summary: {
          ...who(v),
          currentRateCents: v.rate?.cents ?? null,
          currentRateFrom: v.rate?.effectiveMonth ?? null,
          newRateCents: cents,
          effectiveMonth: args.effectiveMonth,
        },
        bound: {
          ownerId: v.ownerId,
          effectiveMonth: args.effectiveMonth,
          cents,
          expectedVersion: v.rateVersion,
          operationId: randomUUID(),
        },
      };
    },
    apply: async (stores, token, bound) =>
      done(await stores.invoices!.setCoachingRate(token, bound), bound.ownerId),
  }),
  tool<Parameters<SimpleInvoiceStore["setBillingSchedule"]>[1]>({
    name: "admin_set_billing_period",
    title: "Set a student's billing period",
    description: `Administrator: set how long one student's billing periods are, as Billing period on the student's page does. Before a first period has started, \`startsOn\` says when it starts; after that only the length changes, from the next period. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        length: {
          type: "string",
          enum: ["1-week", "2-weeks", "month", "custom"],
        },
        days: {
          type: "integer",
          description: "Only with `custom`: 1 to 31 days.",
        },
        startsOn: {
          type: "string",
          description:
            "The first period's first day, YYYY-MM-DD. Only before a first period has started.",
        },
        ...CODE,
      },
      required: ["studentReference", "length"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: {
      studentReference: "string",
      length: "string",
      days: "integer",
      startsOn: "string",
    },
    async prepare(stores, token, args) {
      const length = String(args.length),
        custom = length === "custom",
        days = args.days as number | undefined;
      if (
        !(custom || Object.hasOwn(LENGTHS, length)) ||
        (custom ? !days || days < 1 || days > 31 : days !== undefined) ||
        (args.startsOn !== undefined && !coachingDate(args.startsOn))
      )
        return refused("invalid");
      const read = await page(stores, token, args.studentReference);
      if (!("v" in read)) return read;
      const { v } = read,
        fixed = custom ? days! : LENGTHS[length]!,
        startsOn = args.startsOn as string | undefined,
        first = v.billing.defaulted;
      // On the company-wide periods the form asks when the student's own
      // first period starts; once they have their own, only the length.
      if (first !== (startsOn !== undefined))
        return says(
          first
            ? "Nothing was changed: this student is on the company-wide periods, so say when their own first period starts with `startsOn`."
            : "Nothing was changed: this student's own periods have been set, so only the length changes, from the next period. Leave `startsOn` out.",
        );
      return {
        summary: {
          ...who(v),
          current: first ? "the company-wide periods" : v.billing.schedules,
          ...(first
            ? { firstPeriodStartsOn: startsOn }
            : { changeWouldStartOn: v.billing.nextStart }),
          newLength: length,
          ...(custom ? { days } : {}),
        },
        bound: {
          ownerId: v.ownerId,
          ...(length === "month"
            ? { unit: "month" as const }
            : { unit: "days" as const, days: fixed }),
          ...(startsOn === undefined ? {} : { startsOn }),
          expectedVersion: v.billing.version,
          operationId: randomUUID(),
        },
      };
    },
    apply: async (stores, token, bound) =>
      done(
        await stores.invoices!.setBillingSchedule(token, bound),
        bound.ownerId,
      ),
  }),
  tool<Parameters<SimpleInvoiceStore["setBillingItem"]>[1]>({
    name: "admin_set_billing_item",
    title: "Set a student's billing item",
    description: `Administrator: set the words that start each new coaching invoice line for one student, as Billing item on the student's page does. Issued invoices keep their line. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        item: { type: "string", description: "One line, 1 to 100 characters." },
        ...CODE,
      },
      required: ["studentReference", "item"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: { studentReference: "string", item: "string" },
    async prepare(stores, token, args) {
      const item = billingItem(args.item);
      if (item === undefined) return refused("invalid");
      const read = await page(stores, token, args.studentReference);
      if (!("v" in read)) return read;
      const { v } = read;
      return {
        summary: {
          ...who(v),
          currentItem: v.billingItem.item,
          newItem: item,
        },
        bound: {
          ownerId: v.ownerId,
          item,
          expectedRevision: v.billingItem.revision,
          operationId: randomUUID(),
        },
      };
    },
    apply: async (stores, token, bound) =>
      done(await stores.invoices!.setBillingItem(token, bound), bound.ownerId),
  }),
  tool<Parameters<SimpleInvoiceStore["setStudentBilling"]>[1]>({
    name: "admin_set_student_billing_details",
    title: "Set a student's billing details",
    description: `Administrator: correct the invoice recipient, company and invoice email one student's invoices carry, as Billing details on the student's page does. All three are required. Issued invoices keep theirs. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        name: { type: "string", description: "The invoice recipient." },
        company: { type: "string", description: "The company name." },
        email: { type: "string", description: "The invoice email." },
        ...CODE,
      },
      required: ["studentReference", "name", "company", "email"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: {
      studentReference: "string",
      name: "string",
      company: "string",
      email: "string",
    },
    async prepare(stores, token, args) {
      if (
        !line(args.name, 200) ||
        !invoiceCompany(args.company) ||
        typeof args.email !== "string"
      )
        return refused("invalid");
      const read = await page(stores, token, args.studentReference);
      if (!("v" in read)) return read;
      const { v } = read,
        saved = await stores.invoices!.studentBilling(token, v.ownerId);
      if (saved.kind !== "ready") return unread(saved.kind, true);
      const now = saved.value,
        next = {
          name: (args.name as string).trim(),
          company: (args.company as string).trim(),
          email: args.email.trim(),
        };
      return {
        summary: {
          ...who(v),
          current: now && {
            name: now.name,
            company: now.company,
            email: now.email,
          },
          new: next,
        },
        bound: {
          ownerId: v.ownerId,
          ...next,
          expectedRevision: now?.revision ?? 0,
          operationId: randomUUID(),
        },
      };
    },
    apply: async (stores, token, bound) =>
      done(
        await stores.invoices!.setStudentBilling(token, bound),
        bound.ownerId,
      ),
  }),
  tool<Parameters<SimpleInvoiceStore["setPeriodOpen"]>[1]>({
    name: "admin_set_period_open",
    title: "Open or close a billing period",
    description: `Administrator: open or close one billing period, as Billing periods does for a company-wide period and the student's page does for one of a student's own. Students can enter and change hours only in an open period that has started; closing keeps what they saved. Leave \`studentReference\` out for a company-wide period. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: {
          ...STUDENT,
          description:
            "Only for a student with their own billing period: the student's reference.",
        },
        periodStart: {
          type: "string",
          description:
            "The period's first day, YYYY-MM-DD, from admin_list_billing_periods or the student's `ownPeriods`.",
        },
        state: { type: "string", enum: ["open", "closed"] },
        ...CODE,
      },
      required: ["periodStart", "state"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: {
      studentReference: "string",
      periodStart: "string",
      state: "string",
    },
    async prepare(stores, token, args) {
      if (
        !coachingDate(args.periodStart) ||
        (args.state !== "open" && args.state !== "closed")
      )
        return refused("invalid");
      const open = args.state === "open",
        own = args.studentReference !== undefined;
      let listed: {
          start: string;
          end: string;
          started: boolean;
          open: boolean;
        }[],
        named = {};
      if (own) {
        const read = await page(stores, token, args.studentReference);
        if (!("v" in read)) return read;
        if (!read.v.ownPeriods)
          return says(
            "Nothing was changed: that student is on the company-wide periods. Leave `studentReference` out to open or close one of those.",
          );
        listed = read.v.ownPeriods;
        named = who(read.v);
      } else {
        if (!stores.invoices) return refused("not-set-up");
        const read = await stores.invoices.billingPeriods(token);
        if (read.kind !== "ready") return unread(read.kind);
        listed = read.value.periods;
      }
      const found = listed.find((p) => p.start === args.periodStart);
      if (!found)
        return says(
          "Nothing was changed: that day isn't one of the listed periods' first days. Read the periods again and choose one.",
        );
      if (found.open === open)
        return says(
          `Nothing was changed: that period is already ${args.state}.`,
        );
      return {
        summary: {
          ...named,
          companyWide: !own,
          period: {
            start: found.start,
            end: found.end,
            started: found.started,
          },
          currently: found.open ? "open" : "closed",
          change: args.state,
        },
        bound: {
          ...(own ? { ownerId: args.studentReference as string } : {}),
          start: found.start,
          open,
          operationId: randomUUID(),
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.setPeriodOpen(token, bound);
      return result.kind === "ready"
        ? { kind: "ready", value: result.value }
        : result;
    },
  }),
  tool<Parameters<SimpleInvoiceStore["overrideCoachingHours"]>[1]>({
    name: "admin_change_hours",
    title: "Change a student's hours",
    description: `Administrator: change the hours one student saved for a period, or enter them for a started period with none, as the student's page does. It needs a reason, which the student can read. Hours already invoiced are not changed. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        period: PERIOD,
        minutes: {
          type: "integer",
          description: "The new total for the period, in minutes.",
        },
        reason: {
          type: "string",
          description: "Why, in up to 500 characters. The student can read it.",
        },
        ...CODE,
      },
      required: ["studentReference", "period", "minutes", "reason"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: {
      studentReference: "string",
      period: "string",
      minutes: "integer",
      reason: "string",
    },
    async prepare(stores, token, args) {
      const minutes = args.minutes as number | undefined;
      if (
        typeof args.period !== "string" ||
        minutes === undefined ||
        minutes < 0 ||
        !line(args.reason, 500)
      )
        return refused("invalid");
      const read = await page(
        stores,
        token,
        args.studentReference,
        args.period,
      );
      if (!("v" in read)) return read;
      const { v } = read,
        reason = (args.reason as string).trim();
      if (v.entry?.state === "invoiced")
        return says(
          "Nothing was changed: those hours are invoiced. To correct them, void the unpaid invoice first, then return the hours.",
        );
      if ((v.entry?.minutes ?? 0) === minutes)
        return says(
          "Nothing was changed: that is the figure already saved for the period.",
        );
      return {
        summary: {
          ...who(v),
          period: dates(v),
          state: v.entry?.state ?? null,
          currentMinutes: v.entry?.minutes ?? null,
          newMinutes: minutes,
          rateCents: v.rate?.cents ?? null,
          subtotalAtThisRateCents: v.rate
            ? coachingSubtotal(minutes, v.rate.cents)
            : null,
          ...(v.entry
            ? {}
            : {
                note: "No hours are saved for this period. Entering them requests the invoice at once, as the student's own request would, at the rate in effect.",
              }),
          reason,
        },
        bound: {
          ownerId: v.ownerId,
          month: args.period,
          minutes,
          reason,
          expectedRevision: v.entry?.revision ?? 0,
          operationId: randomUUID(),
        },
      };
    },
    apply: async (stores, token, bound) =>
      done(
        await stores.invoices!.overrideCoachingHours(token, bound),
        bound.ownerId,
      ),
  }),
  tool<Parameters<SimpleInvoiceStore["returnCoaching"]>[1]>({
    name: "admin_return_hours",
    title: "Return requested hours",
    description: `Administrator: return one student's invoice request for a period so they can correct it, as Return on the student's page does. It needs a reason, which the student reads. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        period: PERIOD,
        reason: {
          type: "string",
          description: "Why, in up to 500 characters. The student reads it.",
        },
        ...CODE,
      },
      required: ["studentReference", "period", "reason"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: { studentReference: "string", period: "string", reason: "string" },
    async prepare(stores, token, args) {
      if (typeof args.period !== "string" || !line(args.reason, 500))
        return refused("invalid");
      const read = await page(
        stores,
        token,
        args.studentReference,
        args.period,
        true,
      );
      if (!("v" in read)) return read;
      const { v } = read,
        reason = (args.reason as string).trim();
      if (!v.entry) return says(NO_HOURS);
      // As the page: anything but a draft. The store returns issued hours
      // only once their invoice is void and unpaid.
      if (v.entry.state === "draft") return says(NOT_REQUESTED);
      return {
        summary: {
          ...who(v),
          period: dates(v),
          state: v.entry.state,
          minutes: v.entry.minutes,
          reason,
        },
        bound: {
          ownerId: v.ownerId,
          month: args.period,
          expectedRevision: v.entry.revision,
          operationId: randomUUID(),
          reason,
        },
      };
    },
    apply: async (stores, token, bound) =>
      done(await stores.invoices!.returnCoaching(token, bound), bound.ownerId),
  }),
  tool<Parameters<SimpleInvoiceStore["issueCoaching"]>[1]>({
    name: "admin_issue_hours_invoice",
    title: "Issue the invoice for requested hours",
    description: `Administrator: issue the invoice for hours one student requested an invoice for, as Issue the reviewed invoice on the student's page does. A period can be invoiced only after its last day. The invoice is not emailed; use admin_send_invoice_email. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        period: PERIOD,
        ...ISSUE_FIELDS,
        ...CODE,
      },
      required: ["studentReference", "period"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: { studentReference: "string", period: "string", ...ISSUE_TYPES },
    async prepare(stores, token, args) {
      if (typeof args.period !== "string") return refused("invalid");
      const read = await page(
        stores,
        token,
        args.studentReference,
        args.period,
      );
      if (!("v" in read)) return read;
      const { v } = read,
        requested = v.entry?.snapshot;
      if (!v.entry) return says(NO_HOURS);
      if (v.entry.state !== "submitted" || !requested)
        return says(
          `${NOT_REQUESTED} To issue from their saved draft, use admin_issue_invoice_from_draft.`,
        );
      // As the page: a zero total, or a request made in the other billing
      // mode, has no issue form.
      if (requested.subtotalCents <= 0 || requested.sample !== v.sample)
        return says(
          "Nothing was changed: that request can't be invoiced as it stands (a zero total, or it was requested in a different billing mode). Return it with admin_return_hours.",
        );
      // PERIOD832-03: a defined period, after its last day.
      const early = v.month.length === 10 ? notEnded(v, v.date) : null;
      if (early) return early;
      const chosen = issueChoice(stores, args);
      if (!("choice" in chosen)) return chosen;
      return {
        summary: {
          ...who(v),
          period: dates(v),
          state: v.entry.state,
          minutes: requested.minutes,
          rateCents: requested.rate.cents,
          subtotalCents: requested.subtotalCents,
          ...stated(stores, requested.subtotalCents, chosen.choice),
        },
        bound: {
          ownerId: v.ownerId,
          month: args.period,
          expectedRevision: v.entry.revision,
          operationId: randomUUID(),
          ...chosen.choice,
        },
      };
    },
    apply: async (stores, token, bound) =>
      issued(await stores.invoices!.issueCoaching(token, bound)),
  }),
  tool<
    Parameters<SimpleInvoiceStore["issueCoachingFromDraft"]>[1] & {
      stated: { minutes: number; rateCents: number };
    }
  >({
    name: "admin_issue_invoice_from_draft",
    title: "Issue an invoice from a saved draft",
    description: `Administrator: issue the invoice from hours one student saved but did not request an invoice for, as the student's page does. Only after the period has ended, with a reason. The invoice is not emailed; use admin_send_invoice_email. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        period: PERIOD,
        reason: REASON,
        ...ISSUE_FIELDS,
        ...CODE,
      },
      required: ["studentReference", "period", "reason"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: {
      studentReference: "string",
      period: "string",
      reason: "string",
      ...ISSUE_TYPES,
    },
    async prepare(stores, token, args) {
      if (typeof args.period !== "string" || !line(args.reason, 500))
        return refused("invalid");
      const read = await page(
        stores,
        token,
        args.studentReference,
        args.period,
      );
      if (!("v" in read)) return read;
      const { v } = read;
      if (!v.entry) return says(NO_HOURS);
      if (v.entry.state !== "draft")
        return says(
          "Nothing was changed: those hours aren't a saved draft. For requested hours use admin_issue_hours_invoice.",
        );
      const subtotalCents = v.rate
        ? coachingSubtotal(v.entry.minutes, v.rate.cents)
        : null;
      if (!v.rate || !subtotalCents)
        return says(
          "Nothing was changed: there is no amount to invoice for that period: no hourly rate (set it with admin_set_hourly_rate) or no hours.",
        );
      const early = notEnded(v, v.toronto);
      if (early) return early;
      const chosen = issueChoice(stores, args);
      if (!("choice" in chosen)) return chosen;
      const reason = (args.reason as string).trim();
      return {
        summary: {
          ...who(v),
          period: dates(v),
          state: v.entry.state,
          minutes: v.entry.minutes,
          rateCents: v.rate.cents,
          subtotalCents,
          ...stated(stores, subtotalCents, chosen.choice),
          reason,
        },
        bound: {
          ownerId: v.ownerId,
          month: args.period,
          expectedRevision: v.entry.revision,
          operationId: randomUUID(),
          reason,
          ...chosen.choice,
          stated: { minutes: v.entry.minutes, rateCents: v.rate.cents },
        },
      };
    },
    async apply(stores, token, { stated: previewed, ...input }) {
      // The store invoices at the rate in effect when it runs. If the rate
      // or the hours moved since the preview, the person confirmed other
      // figures, so nothing is issued.
      const now = await stores.invoices!.coachingOverview(
        token,
        input.month,
        input.ownerId,
      );
      if (now.kind !== "ready") return now;
      if (
        now.value.rate?.cents !== previewed.rateCents ||
        now.value.entry?.minutes !== previewed.minutes
      )
        return {
          kind: "explained",
          text: "Nothing was changed: the hourly rate or the hours changed since the first call. Call again without a code to see the figures now.",
        };
      return issued(
        await stores.invoices!.issueCoachingFromDraft(token, input),
      );
    },
  }),
  tool<Parameters<CoachingTermsStore["save"]>[1]>({
    name: "admin_save_coaching_terms",
    title: "Save coaching terms",
    description: `Administrator: save a new version of one student's coaching terms (the package), as the package page does: price, dates and allowances. Earlier versions are kept. It issues no invoice; use admin_issue_terms_invoice. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        priceCents: { type: "integer", description: "The price, in cents." },
        startsOn: { type: "string", description: "YYYY-MM-DD." },
        endsOn: {
          type: "string",
          description: "YYYY-MM-DD, not before the start.",
        },
        renewsOn: {
          type: "string",
          description: "YYYY-MM-DD, not before the start.",
        },
        reviewMinutes: { type: "integer", description: "0 to 100000." },
        coachingSessions: { type: "integer", description: "0 to 1000." },
        aiRequests: { type: "integer", description: "0 to 1000000." },
        sessionMinutes: {
          type: "integer",
          description: "Minutes one session takes: 15 to 60; 60 when left out.",
        },
        practiceExchanges: {
          type: "integer",
          description:
            "Exchanges one practice conversation can have: 1 to 50; 15 when left out.",
        },
        ...CODE,
      },
      required: [
        "studentReference",
        "priceCents",
        "startsOn",
        "endsOn",
        "renewsOn",
        "reviewMinutes",
        "coachingSessions",
        "aiRequests",
      ],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: {
      studentReference: "string",
      priceCents: "integer",
      startsOn: "string",
      endsOn: "string",
      renewsOn: "string",
      reviewMinutes: "integer",
      coachingSessions: "integer",
      aiRequests: "integer",
      sessionMinutes: "integer",
      practiceExchanges: "integer",
    },
    async prepare(stores, token, args) {
      // The package form's own parser, given the values as the form sends
      // them: whole numbers as digits and the price in dollars.
      const digits = (value: unknown) =>
        value === undefined ? undefined : String(value);
      const values = parseCoachingTerms({
        price: ((args.priceCents as number) / 100).toFixed(2),
        startsOn: args.startsOn,
        endsOn: args.endsOn,
        renewsOn: args.renewsOn,
        reviewMinutes: digits(args.reviewMinutes),
        coachingSessions: digits(args.coachingSessions),
        aiRequests: digits(args.aiRequests),
        sessionMinutes: digits(args.sessionMinutes),
        practiceExchanges: digits(args.practiceExchanges),
      });
      if (values === null) return refused("invalid");
      const read = await page(stores, token, args.studentReference);
      if (!("v" in read)) return read;
      if (!stores.coachingTerms) return refused("not-set-up");
      const current = await stores.coachingTerms.forStudent(
        token,
        read.v.ownerId,
      );
      if (current.kind !== "ready") return unread(current.kind, true);
      return {
        summary: {
          ...who(read.v),
          currentVersion: current.value?.version ?? null,
          newTerms: values,
        },
        bound: {
          ...values,
          ownerId: read.v.ownerId,
          expectedVersion: current.value?.version ?? 0,
          operationId: randomUUID(),
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.coachingTerms!.save(token, bound);
      return result.kind === "ready"
        ? {
            kind: "ready",
            value: {
              studentReference: bound.ownerId,
              version: result.value.version,
            },
          }
        : result;
    },
  }),
  tool<Parameters<CoachingAgreedChangesStore["record"]>[1]>({
    name: "admin_record_agreed_change",
    title: "Record an agreed change",
    description: `Administrator: record a change agreed with one student outside their coaching terms (an early release, a refund or something else), as the package page does. It is a record only: it moves no money and changes no terms, and it can't be edited afterwards. The student can read it. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        kind: { type: "string", enum: [...AGREED_KINDS] },
        agreed: {
          type: "string",
          description: "What was agreed, in up to 1000 characters.",
        },
        reason: {
          type: "string",
          description: "Why, in up to 1000 characters.",
        },
        ...CODE,
      },
      required: ["studentReference", "kind", "agreed", "reason"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: {
      studentReference: "string",
      kind: "string",
      agreed: "string",
      reason: "string",
    },
    async prepare(stores, token, args) {
      // The package form's own parser, with its confirmation ticked.
      const values = parseAgreedChange({ ...args, confirm: "agreed-change" });
      if (values === null) return refused("invalid");
      const read = await page(stores, token, args.studentReference);
      if (!("v" in read)) return read;
      if (!stores.agreedChanges) return refused("not-set-up");
      return {
        summary: { ...who(read.v), ...values },
        bound: {
          ...values,
          ownerId: read.v.ownerId,
          operationId: randomUUID(),
        },
      };
    },
    apply: async (stores, token, bound) =>
      done(await stores.agreedChanges!.record(token, bound), bound.ownerId),
  }),
  tool<Parameters<SimpleInvoiceStore["issueCoachingTerms"]>[1]>({
    name: "admin_issue_terms_invoice",
    title: "Issue the coaching terms invoice",
    description: `Administrator: issue the one invoice for one student's current coaching terms version, as the package page does. A version is invoiced once. The invoice is not emailed; use admin_send_invoice_email. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { studentReference: STUDENT, ...ISSUE_FIELDS, ...CODE },
      required: ["studentReference"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: { studentReference: "string", ...ISSUE_TYPES },
    async prepare(stores, token, args) {
      const read = await page(stores, token, args.studentReference);
      if (!("v" in read)) return read;
      // What the package page's invoice card reads.
      const card = await stores.invoices!.coachingTermsInvoice(
        token,
        read.v.ownerId,
      );
      if (card.kind !== "ready") return unread(card.kind, true);
      const { terms, recipient, invoiceId, earlier } = card.value;
      if (!terms)
        return says(
          "Nothing was changed: that student has no coaching terms to invoice. Save them with admin_save_coaching_terms.",
        );
      if (invoiceId)
        return says(
          `Nothing was changed: terms version ${terms.version} is already invoiced (invoice ${invoiceId}). To issue it again, void that invoice first.`,
        );
      if (!recipient)
        return says(
          "Nothing was changed: that student has no billing details to invoice. Save them with admin_set_student_billing_details.",
        );
      const chosen = issueChoice(stores, args);
      if (!("choice" in chosen)) return chosen;
      return {
        summary: {
          ...who(read.v),
          billedTo: recipient,
          termsVersion: terms.version,
          termsFrom: terms.startsOn,
          termsTo: terms.endsOn,
          priceCents: terms.priceCents,
          ...stated(stores, terms.priceCents, chosen.choice),
          // TERMSINV318-08: a corrected version must not look unbilled.
          ...(earlier.length
            ? {
                alreadyInvoicedForOverlappingDates: earlier,
                warning:
                  "An earlier terms version covering overlapping dates is already invoiced. Issue another invoice only if the student owes both; to replace the earlier one, void it first.",
              }
            : {}),
        },
        bound: {
          ownerId: read.v.ownerId,
          version: terms.version,
          operationId: randomUUID(),
          ...chosen.choice,
        },
      };
    },
    apply: async (stores, token, bound) =>
      issued(await stores.invoices!.issueCoachingTerms(token, bound)),
  }),
];

export const ADMIN_COACHING_TOOL_NAMES = COACHING_TOOLS.map(
  (item) => item.name,
);
