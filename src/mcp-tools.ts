import type { BillingProfileStore } from "./billing-profile.ts";
import type { CoachingAgreedChangesStore } from "./coaching-agreed-changes.ts";
import type { CoachingTermsStore } from "./coaching-terms.ts";
import type { MemberExportStore } from "./member-export.ts";
import type { AdminMcpStores } from "./mcp-admin-tools.ts";
import type { AdminChangeStores } from "./mcp-admin-write-tools.ts";
import type { McpServer, ToolDescription, ToolResult } from "./mcp-protocol.ts";
import { accountReads, type AccountStores } from "./mcp-account-tools.ts";
import { communityReads, type CommunityStores } from "./mcp-community-tools.ts";
import { learningReads, type LearningStores } from "./mcp-learning-tools.ts";
import { evidenceReads, type EvidenceStores } from "./mcp-records-tools.ts";
import { notebookReads, type NotebookStores } from "./mcp-notebook-tools.ts";
import {
  studentSupportReads,
  type SupportStores,
} from "./mcp-support-tools.ts";
import type { ChangeStores } from "./mcp-write-tools.ts";
import { publicProgramReceipt, type ProgramStore } from "./program-values.ts";
import { invoicePdf, invoicePdfFilename } from "./simple-invoice-pdf.ts";
import type {
  SimpleInvoiceStore,
  StoredInvoice,
} from "./simple-invoice-store.ts";
import type { Store } from "./store.ts";

/**
 * #916: what an agent holding a student's key can read. Each tool calls the
 * store method the matching page calls, with the value the stores find the
 * key's owner by, so each store's own checks decide what is returned. There
 * is no tool here that changes anything, and none for administrators.
 */
export interface McpStores
  extends
    NotebookStores,
    AccountStores,
    EvidenceStores,
    CommunityStores,
    LearningStores {
  members: Pick<Store, "session">;
  billingProfiles?: Pick<BillingProfileStore, "suggest">;
  invoices?: Pick<
    SimpleInvoiceStore,
    "overview" | "invoice" | "coachingOverview"
  >;
  coachingTerms?: Pick<CoachingTermsStore, "own">;
  agreedChanges?: Pick<CoachingAgreedChangesStore, "own">;
  programs?: Pick<ProgramStore, "mine" | "overview">;
  memberExport: MemberExportStore;
  /** #937: the Support pages' stores. */
  support?: SupportStores;
  /** Tests replace the PDF builder; the service uses the invoice page's. */
  pdf?: typeof invoicePdf;
  /** #920: what an allowed key reads as its owner's administrator session. */
  admin?: AdminMcpStores;
  /** #929: what a key that can make changes calls to change its owner's account. */
  changes?: ChangeStores;
  /** #932: what an allowance with changes calls as the administrator. */
  adminChanges?: AdminChangeStores;
}

const REFUSALS = {
  denied: "This key can't read this account any more.",
  invalid: "That request isn't valid. Check the arguments and try again.",
  "not-found": "Nothing was found with that reference.",
  conflict: "That changed while it was being read. Try again.",
  limit: "There is too much to return at once. Use the cursor to read on.",
  unavailable: "This can't be read right now. Try again shortly.",
  "not-set-up": "This isn't set up on this site.",
};
type Refusal = keyof typeof REFUSALS;
export const refused = (kind: Refusal): ToolResult => ({
  isError: true,
  content: [{ type: "text", text: REFUSALS[kind] }],
});
export const data = (value: Record<string, unknown>): ToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  structuredContent: value,
});
export const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const NO_ARGUMENTS = {
  type: "object" as const,
  properties: {},
  additionalProperties: false as const,
};
export const INVOICE_ID = {
  type: "object" as const,
  properties: {
    invoiceId: {
      type: "string",
      description: "The invoice's id, from list_invoices.",
    },
  },
  required: ["invoiceId"],
  additionalProperties: false as const,
};

/** Only the named arguments, each of the type its schema says. */
export function exactly(
  args: Record<string, unknown>,
  types: Record<string, "string" | "integer" | "boolean">,
) {
  return Object.entries(args).every(([key, value]) =>
    types[key] === "integer"
      ? Number.isSafeInteger(value)
      : types[key] !== undefined && typeof value === types[key],
  );
}

/** A student's invoice as their Invoices page states it. */
export function invoiceSummary(invoice: StoredInvoice) {
  const { document } = invoice,
    dueCents = invoice.totalCents - invoice.paidCents;
  return {
    id: invoice.id,
    number: document.number,
    issuedOn: document.issuedOn,
    dueOn: document.dueOn ?? null,
    currency: document.currency,
    totalCents: invoice.totalCents,
    paidCents: invoice.paidCents,
    refundedCents: invoice.refundedCents ?? 0,
    state:
      invoice.voidReason !== null ? "void" : dueCents > 0 ? "unpaid" : "paid",
    overdue: invoice.overdueDays != null,
    sample: document.sample,
  };
}

type Read<T> = { kind: "ready"; value: T } | { kind: string };
export type CoachingOverview = Extract<
  Awaited<ReturnType<SimpleInvoiceStore["coachingOverview"]>>,
  { kind: "ready" }
>["value"];
/** One student's coaching page: the period, saved periods, terms, changes. */
export function coachingView(
  v: CoachingOverview,
  terms: Read<unknown> | undefined,
  agreed: Read<unknown[]> | undefined,
) {
  return {
    period: v.period,
    periodKey: v.month,
    // #923: whether the student can still add or change hours in it.
    periodOpen: v.open,
    entry: v.entry,
    rate: v.rate,
    billingItem: v.billingItem,
    archived: v.archived,
    savedPeriods: v.months,
    administratorChanges: v.overrides.map(
      ({ previousMinutes, minutes, reason, state, changedAt }) => ({
        previousMinutes,
        minutes,
        reason,
        state,
        changedAt,
      }),
    ),
    issuedFromDraft: v.adminIssue,
    currentPeriod: v.current,
    periods: v.periods,
    years: v.years,
    sample: v.sample,
    terms: terms && "value" in terms ? terms.value : null,
    agreedChanges: agreed && "value" in agreed ? agreed.value : [],
  };
}

interface Tool extends ToolDescription {
  run(
    stores: McpStores,
    token: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult>;
}

export const STUDENT_TOOLS: Tool[] = [
  {
    name: "whoami",
    title: "My account",
    description:
      "The signed-in student's own account: student reference, display name and learning profile.",
    inputSchema: NO_ARGUMENTS,
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, {})) return refused("invalid");
      const session = await stores.members.session(token, "account");
      if (session.kind !== "active") return refused("denied");
      const { id, ...profile } = session.learner;
      return data({ studentReference: id, ...profile });
    },
  },
  {
    name: "get_billing_details",
    title: "My billing details",
    description:
      "The name, company and invoice email printed on the student's invoices. `saved` is false while they are only suggested from the account.",
    inputSchema: NO_ARGUMENTS,
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, {})) return refused("invalid");
      if (!stores.billingProfiles) return refused("not-set-up");
      const result = await stores.billingProfiles.suggest(token);
      if (result.kind !== "ready") return refused(result.kind);
      const { name, email, company, revision } = result.value;
      return data({
        name,
        email,
        company: company ?? null,
        saved: revision > 0,
      });
    },
  },
  {
    name: "get_coaching_hours",
    title: "My coaching hours",
    description:
      "The student's coaching hours for one period (the current one unless `period` or `year` is given), their hourly rate, every saved period with its invoice state, and their coaching terms and agreed changes.",
    inputSchema: {
      type: "object",
      properties: {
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
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, { period: "string", year: "integer" }))
        return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.coachingOverview(
        token,
        args.period as string | undefined,
        undefined,
        args.year as number | undefined,
      );
      if (result.kind !== "ready") return refused(result.kind);
      return data(
        coachingView(
          result.value,
          await stores.coachingTerms?.own(token),
          await stores.agreedChanges?.own(token),
        ),
      );
    },
  },
  {
    name: "list_invoices",
    title: "My invoices",
    description:
      "The student's invoices, newest first, and their course proposals and agreements. Amounts are in cents.",
    inputSchema: NO_ARGUMENTS,
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, {})) return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.overview(token);
      if (result.kind !== "ready") return refused(result.kind);
      const { invoices, plans, today, unavailable } = result.value;
      return data({
        invoices: invoices.map(invoiceSummary),
        proposals: plans.map(({ id, state, terms, endReason }) => ({
          id,
          state,
          terms,
          endReason: endReason ?? null,
          noLongerOffered: unavailable[id] ?? [],
        })),
        today,
      });
    },
  },
  {
    name: "get_invoice",
    title: "One of my invoices",
    description:
      "One of the student's own invoices in full: lines, tax, totals, payment record and how to pay.",
    inputSchema: INVOICE_ID,
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, { invoiceId: "string" })) return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.invoice(
        token,
        args.invoiceId as string,
      );
      if (result.kind !== "ready") return refused(result.kind);
      const invoice = result.value;
      return data({
        ...invoiceSummary(invoice),
        document: invoice.document,
        // What the student's page lists: no staff reasons or identities.
        payments: (invoice.payments ?? []).map(
          ({ kind, amountCents, on, reversedOn, verification }) => ({
            kind,
            amountCents,
            on,
            reversedOn: reversedOn ?? null,
            verification,
          }),
        ),
      });
    },
  },
  {
    name: "get_invoice_pdf",
    title: "One of my invoices as a PDF",
    description:
      "The same PDF the student downloads from their invoice page, as an embedded file.",
    inputSchema: INVOICE_ID,
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, { invoiceId: "string" })) return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.invoice(
        token,
        args.invoiceId as string,
      );
      if (result.kind !== "ready") return refused(result.kind);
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
    name: "list_courses",
    title: "My courses",
    description:
      "The student's program enrolment, as My courses shows it, or null when they aren't enrolled.",
    inputSchema: NO_ARGUMENTS,
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, {})) return refused("invalid");
      if (!stores.programs) return refused("not-set-up");
      const result = await stores.programs.mine(token);
      if (result.kind !== "ready")
        return refused(result.kind === "denied" ? "denied" : "unavailable");
      return data({
        enrolment: result.value ? publicProgramReceipt(result.value) : null,
      });
    },
  },
  {
    name: "get_course_offer",
    title: "The course on offer",
    description:
      "The course the site offers, as the Courses page shows it to anyone: its title, whether enrolment is open (`availability` is ready, full, not_open, closed or course_unavailable), how many students it takes at most, and its lessons. `simulation` true means it is practice with invented material. list_courses says whether the student is enrolled.",
    inputSchema: NO_ARGUMENTS,
    annotations: READ_ONLY,
    async run(stores, _token, args) {
      if (!exactly(args, {})) return refused("invalid");
      if (!stores.programs) return refused("not-set-up");
      const result = await stores.programs.overview();
      if (result.kind !== "ready") return refused("unavailable");
      const { manifest, availability, lessons } = result.value;
      return data({
        course: manifest.title,
        // As the page: open or full, never how many are enrolled.
        availability,
        capacity: manifest.capacity,
        simulation: manifest.simulation,
        lessons: manifest.lessons.map(({ id, outcome }) => ({
          id,
          title: lessons.find((lesson) => lesson.id === id)?.title ?? null,
          outcome,
        })),
      });
    },
  },
  {
    name: "export_my_records",
    title: "Download my records",
    description:
      "The student's own saved records, one page at a time, exactly as Download my records gives them. Pass `page.nextCursor` back as `cursor` within 15 minutes to read the next page.",
    inputSchema: {
      type: "object",
      properties: {
        cursor: {
          type: "string",
          description: "`page.nextCursor` from the previous page.",
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(stores, token, args) {
      if (!exactly(args, { cursor: "string" })) return refused("invalid");
      const result = await stores.memberExport.exportOwned(
        token,
        args.cursor as string | undefined,
      );
      if (result.kind !== "ready") return refused(result.kind);
      return data(result.payload as unknown as Record<string, unknown>);
    },
  },
  // #937: the student's own support requests.
  ...studentSupportReads({ data, exactly, refused, READ_ONLY }),
  // #939: the student's own learning notebooks.
  ...notebookReads({ data, exactly, refused, READ_ONLY }),
  ...accountReads({ data, exactly, refused, READ_ONLY }),
  // #950: the student's own private evidence files.
  ...evidenceReads({ data, exactly, refused, READ_ONLY }),
  // #962: circles, events, contributions and workflows.
  ...communityReads({ data, exactly, refused, READ_ONLY }),
  ...learningReads({ data, exactly, refused, READ_ONLY }),
];

export const MCP_TOOL_NAMES = STUDENT_TOOLS.map((tool) => tool.name);

/** The server one request talks to: these stores, as this key's owner. */
export function studentServer(stores: McpStores, token: string): McpServer {
  return {
    info: {
      name: "deep-native-engine",
      title: "Deep Native Engine",
      version: "1",
    },
    instructions:
      "These tools read the signed-in student's own Deep Native Engine account: billing details, coaching hours, invoices, courses, support requests, learning notebooks, who can see their work, saved records, private evidence files, practice circles, sample events, contributions and workflows, and their older learning pages: private activity, the library, practice notes and sessions, assignment attempts, milestones and career planning. They cannot change anything. Amounts are Canadian dollars in cents.",
    tools: STUDENT_TOOLS.map(
      ({ name, title, description, inputSchema, annotations }) => ({
        name,
        title,
        description,
        inputSchema,
        annotations,
      }),
    ),
    call(name, args) {
      const tool = STUDENT_TOOLS.find((candidate) => candidate.name === name);
      return tool ? tool.run(stores, token, args) : null;
    },
  };
}
