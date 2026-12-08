import type { AdministratorDiagnostics } from "./administrator-diagnostics.ts";
import type { AgreementOutcomesStore } from "./agreement-outcomes.ts";
import type { InvoiceReconciliationStore } from "./invoice-reconciliation.ts";
import type { ToolDescription, ToolResult } from "./mcp-protocol.ts";
import type * as Reads from "./mcp-tools.ts";
import type { MetricsStore } from "./metrics.ts";
import type { StaffCapacityStore } from "./staff-capacity.ts";

/**
 * #961 (slice 15 of #915; owner, 8 December 2026): the reports and
 * diagnostics under Staff tools, as figures. Each tool calls the store
 * method its page calls with the administrator credential the allowance
 * gives, so the store's own check decides every call, and returns what that
 * page shows with the page's own caution. Nothing here changes a record.
 * Reading metrics is recorded as an export and an email lookup is recorded,
 * as the pages record them.
 *
 * As with the other tool modules, the module that lists these hands in the
 * helpers they share, so this module loads none of them.
 */
export interface ReportStores {
  reports?: {
    /** The pages below, metrics apart, show nothing in live mode. */
    live?: boolean;
    reconciliation?: Pick<InvoiceReconciliationStore, "snapshot">;
    agreements?: Pick<AgreementOutcomesStore, "snapshot">;
    capacity?: Pick<StaffCapacityStore, "snapshot">;
    metrics?: Pick<MetricsStore, "snapshot" | "logExport">;
    diagnostics?: Pick<AdministratorDiagnostics, "site" | "email">;
  };
}
export type ReportsKit = Pick<
  typeof Reads,
  "data" | "exactly" | "refused" | "READ_ONLY"
>;
interface ReadTool extends ToolDescription {
  run(
    stores: ReportStores,
    token: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult>;
}

const NO_ARGUMENTS = {
  type: "object" as const,
  properties: {},
  additionalProperties: false as const,
};
/** The longest address the lookup form takes. */
const EMAIL_MAX = 254;
/** Dates as text, so the text and the structured answer are the same value. */
const plain = <T>(value: T) =>
  JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
const at = (value: Date) => value.toISOString();
/** #856: how the reconciliation page lists an invoice. */
const listNumber = (row: { id: string; number: string }) =>
  /^(INV|SAMPLE)-\d{4,}$/.test(row.number)
    ? row.number
    : `DN-${row.id.slice(0, 8)}`;

// Each page's own "What this report cannot establish", in its words.
const RECONCILIATION_CAUTION =
  "Not a live figure. Sample invoices are kept apart from the others and never added to them. Collected cash here is what staff recorded; no bank or payment provider record is compared. Signed test events are invented, and AI request costs are simulated points; neither is money. This is not revenue, conversion, renewal or cancellation. Nothing is corrected or stored.";
const AGREEMENTS_CAUTION =
  "Not a live figure. Real and test agreements are kept apart and never added together. Offered counts every agreement, including offers later withdrawn; accepted counts every agreement a member accepted, including ones cancelled since. Cancellation has no recorded date, so those counts are as of this snapshot. This is not revenue or collected cash, and renewal isn't counted. A small number of agreements can't show a trend.";
const CAPACITY_CAUTION =
  "Not a live figure: these are test roster records. Coaching, formal review and support are kept apart and never added together. A roster record is not proof of qualification, and unverified records are never counted as available coverage. Declared capacity and commitments are what staff typed into the registry; no timesheet, calendar or contract is compared. No staff cost, forecast, booked service or revenue is shown.";
const COST_CAUTION =
  "Not a live figure. No cost in money: staff pay rates and AI prices aren't set, so minutes and points are not converted. Minutes are what staff typed when they recorded a completed review or support booking. AI figures are simulated cost points at test rates: estimates, not a provider's bill, and no AI provider is connected. Coaching sessions aren't recorded as minutes, so they aren't here.";
const DIAGNOSTICS_NOTE =
  "Read-only counts of this engine's data, as they are now. Nothing here changes an account or sends email.";
const LOOKUP_NOTE =
  "This lookup is recorded, as each lookup on Diagnostics is. A link listed here was handed to the email service; if it never arrived, the recipient's spam or quarantine is the place to check. Nothing was changed or sent.";

/** What an administrator's allowed key reads of the reports and diagnostics. */
export function adminReportReads(
  { data, exactly, refused, READ_ONLY }: ReportsKit,
  /** The administrator tools' own answer once the allowance has ended. */
  ended: () => ToolResult,
): ReadTool[] {
  const unread = (kind: string) =>
    kind === "denied"
      ? ended()
      : refused(kind === "invalid" ? "invalid" : "unavailable");
  /** The pages that show nothing in live mode, or where no store is set. */
  const page = <K extends "reconciliation" | "agreements" | "capacity">(
    stores: ReportStores,
    key: K,
  ) => (stores.reports?.live ? undefined : stores.reports?.[key]);
  const diagnostics = (stores: ReportStores) =>
    stores.reports?.live ? undefined : stores.reports?.diagnostics;
  const tools: ReadTool[] = [
    {
      name: "admin_get_invoice_reconciliation",
      title: "Invoice reconciliation",
      description:
        "Administrator: the Invoice reconciliation report. One read-only snapshot comparing invoices with the payments and refunds staff recorded on them, sample invoices apart from the others, with the flagged invoices (at most 50, mismatches first). Amounts are in cents. No student is named.",
      inputSchema: NO_ARGUMENTS,
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, {})) return refused("invalid");
        const store = page(stores, "reconciliation");
        if (!store) return refused("not-set-up");
        const result = await store.snapshot(token);
        if (result.kind !== "ready") return unread(result.kind);
        const { asOf, groups, flagged, flaggedTotal, manual, ...sources } =
          result.value;
        return data({
          asOf: at(asOf),
          caution: RECONCILIATION_CAUTION,
          ...plain({ groups, ...sources }),
          manualRecords: manual,
          flagged: flagged.map((row) => ({
            invoiceId: row.id,
            number: listNumber(row),
            group: row.group,
            gapCents: row.gapCents,
            flags: row.flags,
          })),
          flaggedTotal,
        });
      },
    },
    {
      name: "admin_get_course_agreements",
      title: "Course agreement outcomes",
      description:
        "Administrator: the Course agreement outcomes report. One read-only snapshot of how many course-billing agreements were offered, accepted, withdrawn or cancelled, real and test agreements apart. No student, term or amount is shown.",
      inputSchema: NO_ARGUMENTS,
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, {})) return refused("invalid");
        const store = page(stores, "agreements");
        if (!store) return refused("not-set-up");
        const result = await store.snapshot(token);
        if (result.kind !== "ready") return unread(result.kind);
        const { asOf, real, test } = result.value;
        return data({
          asOf: at(asOf),
          caution: AGREEMENTS_CAUTION,
          ...plain({ real, test }),
        });
      },
    },
    {
      name: "admin_get_staff_capacity",
      title: "Staff capacity",
      description:
        "Administrator: the Staff capacity report. One read-only snapshot comparing the expert registry's declared capacity with its open slots and recorded review time, with support time beside them, all in minutes. No staff member is named.",
      inputSchema: NO_ARGUMENTS,
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, {})) return refused("invalid");
        const store = page(stores, "capacity");
        if (!store) return refused("not-set-up");
        const result = await store.snapshot(token);
        if (result.kind !== "ready") return unread(result.kind);
        const { asOf, groups, reviewTime, supportTime } = result.value;
        return data({
          asOf: at(asOf),
          caution: CAPACITY_CAUTION,
          ...plain({ groups, reviewTime, supportTime }),
        });
      },
    },
    {
      name: "admin_get_delivery_cost",
      title: "Delivery cost",
      description:
        "Administrator: the Delivery cost report. One read-only snapshot of what delivery has used: the minutes staff recorded on completed reviews and support bookings, and estimated AI use in simulated cost points. No money is shown, and nobody is named.",
      inputSchema: NO_ARGUMENTS,
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, {})) return refused("invalid");
        const store = page(stores, "capacity");
        if (!store) return refused("not-set-up");
        const result = await store.snapshot(token);
        if (result.kind !== "ready") return unread(result.kind);
        const { asOf, reviewTime: review, supportTime: support } = result.value;
        return data({
          asOf: at(asOf),
          caution: COST_CAUTION,
          staffTime: {
            completedReviews: review.completed,
            reviewMinutes: review.reviewMinutes,
            reviewPreparationMinutes: review.preparationMinutes,
            completedSupportBookings: support.completed,
            supportMinutes: support.supportMinutes,
            supportPreparationMinutes: support.preparationMinutes,
            staffMinutes:
              review.reviewMinutes +
              review.preparationMinutes +
              support.supportMinutes +
              support.preparationMinutes,
          },
          aiUse: plain(result.value.aiUsage),
        });
      },
    },
    {
      name: "admin_get_metrics",
      title: "Metrics",
      description:
        "Administrator: the aggregate learning metrics, as View aggregate JSON on the Metrics report gives them, with each figure's definition. Small counts are suppressed or shown as a band. No student is named. Each call is recorded as an export by this administrator, as taking the JSON is.",
      inputSchema: NO_ARGUMENTS,
      // It changes no record, but each call adds a line to the export log.
      annotations: { ...READ_ONLY, idempotentHint: false },
      async run(stores, token, args) {
        if (!exactly(args, {})) return refused("invalid");
        const store = stores.reports?.metrics;
        if (!store) return refused("not-set-up");
        const snapshot = await store.snapshot(token);
        // Logged before it leaves: a failed log write sends no data.
        if (!snapshot || !(await store.logExport(token))) return ended();
        return data(plain(snapshot));
      },
    },
    {
      name: "admin_get_diagnostics",
      title: "Diagnostics",
      description:
        "Administrator: the Site table on Diagnostics. Counts of accounts, verified and unverified emails and passwords, the email links and notices of the last 24 hours, and the latest database migration. No account is named.",
      inputSchema: NO_ARGUMENTS,
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, {})) return refused("invalid");
        const store = diagnostics(stores);
        if (!store) return refused("not-set-up");
        const result = await store.site(token);
        if (result.kind !== "ready") return unread(result.kind);
        return data({ ...plain(result.value), note: DIAGNOSTICS_NOTE });
      },
    },
    {
      name: "admin_look_up_email",
      title: "Look up an email",
      description:
        "Administrator: Look up an email on Diagnostics. Says whether one address belongs to an account, whether it is verified, and the links and no-account notices lately emailed to it. Nothing is changed or sent. Each lookup is recorded, including one that finds nothing.",
      inputSchema: {
        type: "object",
        properties: {
          email: {
            type: "string",
            description: "One full email address, at most 254 characters.",
          },
        },
        required: ["email"],
        additionalProperties: false,
      },
      // It changes no account, but each lookup adds a line to the lookup log.
      annotations: { ...READ_ONLY, idempotentHint: false },
      async run(stores, token, args) {
        const email = args.email;
        if (
          !exactly(args, { email: "string" }) ||
          typeof email !== "string" ||
          !email ||
          email.length > EMAIL_MAX
        )
          return refused("invalid");
        const store = diagnostics(stores);
        if (!store) return refused("not-set-up");
        const result = await store.email(token, email);
        if (result.kind !== "ready") return unread(result.kind);
        const owner = (found: typeof result.value.verified) =>
          found && {
            studentReference: found.accountId,
            name: found.displayName,
            since: at(found.since),
          };
        return data({
          address: result.value.address,
          verified: owner(result.value.verified),
          unverified: owner(result.value.unverified),
          links: result.value.links.map((link) => ({
            purpose: link.purpose,
            created: at(link.created),
            state: link.state,
          })),
          noAccountNotices: result.value.notices.map(at),
          note: LOOKUP_NOTE,
        });
      },
    },
  ];
  return tools;
}
