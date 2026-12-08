import type { AccountRoleAdmin } from "./account-role-admin.ts";
import type { AdministratorEntry } from "./administrator-entry.ts";
import type { CoachingAgreedChangesStore } from "./coaching-agreed-changes.ts";
import type { CoachingTermsStore } from "./coaching-terms.ts";
import {
  holderReference,
  withAdministratorChanges,
  type AdminChangeStores,
} from "./mcp-admin-write-tools.ts";
import { withChanges, type ChangeContext } from "./mcp-write-tools.ts";
import type { McpServer, ToolDescription, ToolResult } from "./mcp-protocol.ts";
import {
  coachingView,
  data,
  exactly,
  INVOICE_ID,
  invoiceSummary,
  READ_ONLY,
  refused,
  studentServer,
  type McpStores,
} from "./mcp-tools.ts";
import {
  memberRecordReads,
  type MemberRecordStores,
} from "./mcp-records-tools.ts";
import { adminReportReads, type ReportStores } from "./mcp-report-tools.ts";
import { adminSupportReads, type SupportStores } from "./mcp-support-tools.ts";
import { nextReminderOn, reminderAllowed } from "./invoice-reminders.ts";
import { invoicePdf, invoicePdfFilename } from "./simple-invoice-pdf.ts";
import type {
  InvoiceView,
  SimpleInvoiceStore,
} from "./simple-invoice-store.ts";

/**
 * #920: what an agent can read with a key its owner, an administrator, has
 * allowed from the browser. Each tool calls the store method the matching
 * administration page calls, with the value the stores find that
 * administrator's own session by, so the store's check of that session
 * decides every call. Nothing here changes a record, and nothing here can
 * allow or extend the allowance. #949 (owner, 4 December 2026): a key can
 * end its own allowance, which only narrows what it can do.
 */
export interface AdminMcpStores extends MemberRecordStores, ReportStores {
  administration?: Pick<AdministratorEntry, "console">;
  invoices?: Pick<
    SimpleInvoiceStore,
    | "adminOverview"
    | "invoice"
    | "coachingOverview"
    | "billingPeriods"
    | "coachingDashboard"
  >;
  coachingTerms?: Pick<CoachingTermsStore, "forStudent" | "renewalsDue">;
  agreedChanges?: Pick<CoachingAgreedChangesStore, "forStudent">;
  roles?: Pick<AccountRoleAdmin, "roles" | "changes" | "learnerCoaches">;
  /** #937: the support desk's stores. */
  support?: SupportStores;
  /** #949: ends the calling key's own allowance; set for each request. */
  allowance?: { end(): Promise<{ kind: string }> };
  /** Tests replace the PDF builder; the service uses the invoice page's. */
  pdf?: typeof invoicePdf;
}

const ENDED =
  "Administrator tools aren't allowed for this key right now. An administrator can allow them on Agent access while administration is open.";
const ENDED_OR_GONE =
  "This can't be read. Either administrator tools are no longer allowed for this key, or that student's account is no longer active.";
/** The month page lists this many students at most. */
const DASHBOARD_ROWS = 100;
/** The Students page's own limit on a search. */
const SEARCH_MAX = 120;
/**
 * A store's refusal in plain words. `denied` means the allowance is over,
 * or, when the call named a student, that the student's account is not live:
 * the stores give one answer for both.
 */
function refusal(kind: string, namedStudent = false): ToolResult {
  if (kind === "denied")
    return {
      isError: true,
      content: [{ type: "text", text: namedStudent ? ENDED_OR_GONE : ENDED }],
    };
  return refused(
    kind === "invalid" || kind === "not-found" || kind === "conflict"
      ? kind
      : "unavailable",
  );
}

interface AdminTool extends ToolDescription {
  run(
    stores: AdminMcpStores,
    token: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult>;
}
const STUDENT = {
  type: "string",
  description: "The student's reference, from admin_list_students.",
};

const TOOLS: AdminTool[] = [
  {
    name: "admin_list_students",
    title: "Students",
    description:
      "Administrator: the Students page. One page of 25 students by name with their hourly rate and this month's, last month's and the latest earlier coaching hours, plus every student's submitted hours awaiting review.",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "integer", description: "Page number, from 1." },
        search: {
          type: "string",
          description:
            "Part of a name, or one student reference. At most 120 characters.",
        },
        archived: {
          type: "boolean",
          description: "List archived students instead of active ones.",
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (
        !exactly(args, {
          page: "integer",
          search: "string",
          archived: "boolean",
        }) ||
        ((args.search as string | undefined)?.length ?? 0) > SEARCH_MAX
      )
        return refused("invalid");
      if (!stores.administration?.console) return refused("not-set-up");
      const result = await stores.administration.console(token, undefined, {
        page: args.page as number | undefined,
        search: args.search as string | undefined,
        archived: args.archived as boolean | undefined,
      });
      if (result.kind !== "ready") return refusal(result.kind);
      const v = result.value;
      return data({
        // The columns of the Students table, and nothing else the store read.
        students: v.members.map((m) => ({
          studentReference: m.id,
          displayName: m.displayName ?? null,
          joined: m.joined,
          rateCents: m.rateCents ?? null,
          thisMonth: m.thisMonth ?? null,
          lastMonth: m.lastMonth ?? null,
          earlier: m.coaching ?? null,
        })),
        months: v.months,
        total: v.total,
        page: v.page,
        pageSize: v.pageSize,
        search: v.search,
        archived: Boolean(v.archived),
        awaitingReview: v.awaiting.map(({ id, ...waiting }) => ({
          studentReference: id,
          ...waiting,
        })),
      });
    },
  },
  {
    name: "admin_get_student_coaching",
    title: "One student's coaching page",
    description:
      "Administrator: one student's coaching page. Their hours for one period (the current one unless `period` or `year` is given), hourly rate, every saved period with its invoice state, coaching terms and agreed changes.",
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        period: {
          type: "string",
          description:
            "A period key from `periods`: YYYY-MM-DD (the period's first day) or YYYY-MM.",
        },
        year: {
          type: "integer",
          description:
            "Open the latest started period of this year. Not with `period`.",
        },
      },
      required: ["studentReference"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(stores, token, args) {
      const student = args.studentReference;
      if (
        typeof student !== "string" ||
        !exactly(args, {
          studentReference: "string",
          period: "string",
          year: "integer",
        })
      )
        return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.coachingOverview(
        token,
        args.period as string | undefined,
        student,
        args.year as number | undefined,
      );
      if (result.kind !== "ready") return refusal(result.kind, true);
      return data({
        studentReference: result.value.ownerId,
        displayName: result.value.displayName,
        // #935: the student's own periods, each open or closed; null on the
        // company-wide periods, which admin_list_billing_periods lists.
        ownPeriods: result.value.ownPeriods,
        ...coachingView(
          result.value,
          await stores.coachingTerms?.forStudent(token, student),
          await stores.agreedChanges?.forStudent(token, student),
        ),
      });
    },
  },
  {
    name: "admin_list_billing_periods",
    title: "Billing periods",
    description:
      "Administrator: the Billing periods page. The company-wide two-week periods, coming and started, each open or closed for students. A student with their own billing period has theirs under `ownPeriods` on admin_get_student_coaching.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, {})) return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.billingPeriods(token);
      if (result.kind !== "ready") return refusal(result.kind);
      return data({
        today: result.value.date,
        currentPeriod: result.value.current,
        periods: result.value.periods,
      });
    },
  },
  {
    name: "admin_list_invoices",
    title: "Invoices",
    description:
      "Administrator: the Invoices page. 100 invoices a page, newest first, for everyone or one student, with the totals the page's cards show, hours awaiting review, and open course proposals and agreements. Amounts are in cents.",
    inputSchema: {
      type: "object",
      properties: {
        studentReference: STUDENT,
        view: {
          type: "string",
          description:
            "One of the page's views, such as all, unpaid, overdue, paid or void. All when left out.",
        },
        page: { type: "integer", description: "Page number, from 1." },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (
        !exactly(args, {
          studentReference: "string",
          view: "string",
          page: "integer",
        })
      )
        return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.adminOverview(
        token,
        args.studentReference as string | undefined,
        (args.view ?? "all") as InvoiceView,
        (args.page as number | undefined) ?? 1,
      );
      if (result.kind !== "ready")
        return refusal(result.kind, args.studentReference !== undefined);
      const { invoices, summary, coachingPending, openPlans, courses } =
        result.value;
      return data({
        invoices,
        summary,
        // #932: what a course proposal can be made from.
        proposableCourses: courses,
        hoursAwaitingReview: coachingPending.map(({ ownerId, ...waiting }) => ({
          studentReference: ownerId,
          ...waiting,
        })),
        openPlans,
      });
    },
  },
  {
    name: "admin_get_invoice",
    title: "One invoice",
    description:
      "Administrator: one invoice in full, as its administration page shows it: lines, tax, totals, whether it was sent, the payment record with who recorded each entry, each payment reminder tried, whether a reminder is sent for this invoice at all (emailed, with a balance due, none being sent now), and if so the day the next can be sent while one sent in the last 7 days holds it back.",
    inputSchema: INVOICE_ID,
    annotations: READ_ONLY,
    async run(stores, token, args) {
      const id = args.invoiceId;
      if (typeof id !== "string" || !exactly(args, { invoiceId: "string" }))
        return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.invoice(token, id, true);
      if (result.kind !== "ready") return refusal(result.kind);
      const invoice = result.value,
        reminders = invoice.reminders ?? [],
        remindable =
          reminderAllowed(invoice) &&
          !reminders.some((reminder) => reminder.outcome === null);
      return data({
        ...invoiceSummary(invoice),
        studentReference: invoice.ownerId ?? null,
        delivery: invoice.delivery,
        voidReason: invoice.voidReason,
        overdueDays: invoice.overdueDays ?? null,
        document: invoice.document,
        payments: invoice.payments ?? [],
        // #955: the payment reminders tried; whether this invoice is one a
        // reminder is sent for at all; and, only then, the day the next can
        // be sent while one sent in the last 7 days holds it back.
        reminders,
        reminderAllowed: remindable,
        nextReminderOn: remindable
          ? nextReminderOn(reminders, invoice.today ?? "")
          : null,
      });
    },
  },
  {
    name: "admin_get_invoice_pdf",
    title: "One invoice as a PDF",
    description:
      "Administrator: the PDF the invoice's administration page downloads, as an embedded file.",
    inputSchema: INVOICE_ID,
    annotations: READ_ONLY,
    async run(stores, token, args) {
      const id = args.invoiceId;
      if (typeof id !== "string" || !exactly(args, { invoiceId: "string" }))
        return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.invoice(token, id, true);
      if (result.kind !== "ready") return refusal(result.kind);
      const { document, payments, service } = result.value,
        filename = invoicePdfFilename(document.number),
        pdf = await (stores.pdf ?? invoicePdf)(document, payments, service);
      return {
        content: [
          { type: "text", text: `${filename} (${pdf.length} bytes)` },
          {
            type: "resource",
            resource: {
              uri: `dne://invoices/${result.value.id}/${filename}`,
              mimeType: "application/pdf",
              blob: pdf.toString("base64"),
            },
          },
        ],
      };
    },
  },
  {
    name: "admin_list_roles",
    title: "Roles",
    description:
      "Administrator: the Roles page. Who holds the Admin and Coach roles, by name and the masked email hint the page shows. A holder with no people has not signed up yet.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, {})) return refused("invalid");
      if (!stores.roles) return refused("not-set-up");
      const result = await stores.roles.roles(token);
      if (result.kind !== "ready") return refusal(result.kind);
      return data({
        // What the page shows: names and the hint, never an email or its
        // hash. #932: the reference only names the holder to another tool.
        holders: result.value.holders.map((holder) => ({
          holderReference: holderReference(holder.emailHash),
          roles: holder.roles,
          people: holder.people.map((person) => person.name ?? "Name needed"),
          emailHint: holder.hint,
          grantedOn: holder.grantedAt,
          you: holder.self,
        })),
      });
    },
  },
  {
    name: "admin_get_student_coaches",
    title: "A student's coaches",
    description:
      "Administrator: the Coaches box on a student's page. Every holder of the Coach role by the label the page shows, and whether each coaches this student. `holderReference` names a coach to admin_set_student_coaches.",
    inputSchema: {
      type: "object",
      properties: { studentReference: STUDENT },
      required: ["studentReference"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(stores, token, args) {
      const student = args.studentReference;
      if (
        typeof student !== "string" ||
        !exactly(args, { studentReference: "string" })
      )
        return refused("invalid");
      if (!stores.roles) return refused("not-set-up");
      // The box is on the student's page, which opens only for a student
      // whose account is active.
      const page = await stores.administration?.console?.(token, student);
      if (page && page.kind !== "ready") return refusal(page.kind, true);
      const result = await stores.roles.learnerCoaches(token, student);
      if (result.kind !== "ready") return refusal(result.kind, true);
      const { assigned, coaches } = result.value;
      return data({
        studentReference: student,
        // As admin_list_roles: the label, never an email or its hash.
        coaches: coaches.map((coach) => ({
          holderReference: holderReference(coach.emailHash),
          label: coach.label,
          coachesThisStudent: assigned.includes(coach.emailHash),
        })),
      });
    },
  },
  {
    name: "admin_get_coaching_by_month",
    title: "Coaching hours by month",
    description:
      "Administrator: the Coaching hours by month page. For one month (last month unless `month` is given as YYYY-MM): submitted hours, invoiced and outstanding amounts, and the rate, hours, status and invoice balance of each student who has a rate or hours this year (the first 100 by name; `truncated` says when there are more). A period counts in the month it ends in. `awaitingReview` counts submitted periods in all months, not hours, and `oldestWaitingDays` is how long the oldest has waited. A student with no rate or hours yet is on admin_list_students. `invoiceSent` and `invoicesNotSent` mean something only where the site emails invoices. `renewalsDue` lists up to 200 coaching terms whose renewal date has passed or is within 30 days.",
    inputSchema: {
      type: "object",
      properties: {
        month: {
          type: "string",
          description: "YYYY-MM, not later than the current month.",
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, { month: "string" })) return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.coachingDashboard(
        token,
        args.month as string | undefined,
      );
      if (result.kind !== "ready") return refusal(result.kind);
      const due = await stores.coachingTerms?.renewalsDue(token);
      // As the page: a refusal here is never about the arguments.
      if (due && due.kind !== "ready")
        return refusal(due.kind === "invalid" ? "denied" : due.kind);
      const { month, today, summary, contractors } = result.value;
      return data({
        month,
        currentMonth: today,
        summary,
        truncated: contractors.length >= DASHBOARD_ROWS,
        students: contractors.map((row) => ({
          studentReference: row.id,
          displayName: row.displayName,
          rateCents: row.rateCents,
          minutes: row.minutes,
          previousMonthMinutes: row.previousMinutes,
          yearMinutes: row.yearMinutes,
          status: row.status,
          invoiceSent: row.sent,
          balanceCents: row.balanceCents,
          periodKey: row.periodKey,
        })),
        renewalsDue:
          due?.value.map(({ ownerId, ...renewal }) => ({
            studentReference: ownerId,
            ...renewal,
          })) ?? null,
      });
    },
  },
  {
    name: "admin_list_changes",
    title: "Change history",
    description:
      "Administrator: Change history, 30 entries a page, newest first: who changed a role, a student's coaches or someone's billing, and when. Pass `older` back as `before` to read on.",
    inputSchema: {
      type: "object",
      properties: {
        before: {
          type: "string",
          description: "`older` from the previous page.",
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, { before: "string" })) return refused("invalid");
      if (!stores.roles) return refused("not-set-up");
      const result = await stores.roles.changes(
        token,
        args.before as string | undefined,
      );
      if (result.kind !== "ready") return refusal(result.kind);
      return data(result.value);
    },
  },
  // #937: the support desk's pages.
  ...adminSupportReads({ data, exactly, refused, READ_ONLY }),
  // #950: a member's records, where that member allowed the download.
  ...memberRecordReads({ data, exactly, refused, READ_ONLY }),
  // #961: the reports and diagnostics under Staff tools.
  ...adminReportReads({ data, exactly, refused, READ_ONLY }, () =>
    refusal("denied"),
  ),
  // #949: the one administrator tool that is not a read. It is here, not
  // among the write tools, because a read-only allowance has it too.
  {
    name: "admin_end_administrator_tools",
    title: "End administrator tools for this key",
    description:
      "Administrator: stop this key using administrator tools now, as End administrator tools for the key on Agent access does. The key keeps its student tools. Only an administrator can allow it again, from the browser. This does not end the administrator's own session in their browser.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async run(stores, _token, args) {
      if (!exactly(args, {})) return refused("invalid");
      if (!stores.allowance) return refused("not-set-up");
      const result = await stores.allowance.end();
      if (result.kind !== "ready")
        return refused(result.kind === "denied" ? "denied" : "unavailable");
      return data({ ended: true });
    },
  },
];

export const ADMIN_TOOL_NAMES = TOOLS.map((tool) => tool.name);

/**
 * The server one request talks to. Without `administratorToken` it is the
 * student server and no administrator tool exists; the key check decides
 * whether there is one, on every request.
 */
export function agentServer(
  stores: McpStores,
  admin: AdminMcpStores,
  token: string,
  administratorToken: string | undefined,
  /** #929: present only for a key its owner made able to make changes. */
  changes?: ChangeContext,
  /**
   * #932: present only while the key's allowance includes administrator
   * changes. Its record is written only under that allowance.
   */
  administratorChanges?: { stores: AdminChangeStores; context: ChangeContext },
): McpServer {
  const reads = studentServer(stores, token),
    student = changes
      ? withChanges(reads, stores.changes ?? {}, token, changes)
      : reads;
  if (!administratorToken) return student;
  const reading: McpServer = {
    info: student.info,
    instructions: `${student.instructions} This key is also allowed, for a limited time, to read what the administrator pages show through the tools whose names start with admin_. Those cover every student's records${administratorChanges ? "." : "; the admin_ tools cannot change any record."} admin_end_administrator_tools ends this allowance for this key now; only an administrator can allow it again, from the browser.`,
    tools: [
      ...student.tools,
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
      const tool = TOOLS.find((candidate) => candidate.name === name);
      if (!tool) return student.call(name, args);
      // A store that fails is unavailable, never a crash or a stack trace.
      return tool
        .run(admin, administratorToken, args)
        .catch(() => refused("unavailable"));
    },
  };
  return administratorChanges
    ? withAdministratorChanges(
        reading,
        administratorChanges.stores,
        administratorToken,
        administratorChanges.context,
      )
    : reading;
}
