import { randomUUID } from "node:crypto";
import type { AgentChanges } from "./agent-changes.ts";
import type { BillingProfileStore } from "./billing-profile.ts";
import { coachingSubtotal } from "./coaching-values.ts";
import {
  communityWrites,
  type CommunityChangeStores,
} from "./mcp-community-write-tools.ts";
import type { Confirmations } from "./mcp-confirmations.ts";
import {
  evidenceWrites,
  type EvidenceChangeStores,
} from "./mcp-evidence-write-tools.ts";
import {
  learningWrites,
  type LearningChangeStores,
} from "./mcp-learning-write-tools.ts";
import type { McpServer, ToolDescription, ToolResult } from "./mcp-protocol.ts";
import { accountWrites, type AccountStores } from "./mcp-account-tools.ts";
import { notebookWrites, type NotebookStores } from "./mcp-notebook-tools.ts";
import {
  studentSupportWrites,
  type SupportStores,
} from "./mcp-support-tools.ts";
import { data, exactly, refused } from "./mcp-tools.ts";
import { publicProgramReceipt, type ProgramStore } from "./program-values.ts";
import type { SimpleInvoiceStore } from "./simple-invoice-store.ts";

/**
 * #929 (owner decisions 3 and 4 on #915): what an agent holding a student's
 * key that can make changes may change. Each tool reads what the form shows,
 * then calls the store method the form calls, as the key's owner, with the
 * revision it just read. So the stores decide exactly as they do for the
 * page. No tool takes a student reference, none is for administrators, and
 * none creates a key or changes what a key may do.
 *
 * The tools marked `twoStep` take two calls (MCPWRITE-03). Every change is recorded before
 * the store is called (MCPWRITE-05).
 */
export interface ChangeStores
  extends
    NotebookStores,
    AccountStores,
    CommunityChangeStores,
    LearningChangeStores,
    EvidenceChangeStores {
  billingProfiles?: Pick<BillingProfileStore, "read" | "suggest" | "save">;
  invoices?: Pick<
    SimpleInvoiceStore,
    | "coachingOverview"
    | "overview"
    | "saveCoaching"
    | "submitCoaching"
    | "recallCoaching"
    | "accept"
    | "cancel"
  >;
  programs?: Pick<ProgramStore, "overview" | "mine" | "enroll" | "withdraw">;
  /** #937: the Support pages' stores. */
  support?: SupportStores;
}
/** One request's key, the record of changes and the codes held for keys. */
export interface ChangeContext {
  keyId: string;
  log: AgentChanges;
  confirmations: Confirmations;
  /** Seconds this key must wait before another change, or 0. */
  slowed?: (keyId: string) => number;
  /** #932: what a key that may no longer change this is told. */
  denied?: string;
}

export const says = (text: string): ToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});
const BAD_CODE =
  "Nothing was changed: that confirmation code isn't valid for this call. A code works once, for five minutes, for the same tool and arguments it was given for. Call the tool without a code to get a new one.";
const NOT_CHANGED = {
  denied: "This key can't change this account any more.",
  invalid:
    "Nothing was changed: those values aren't accepted. Check them and try again.",
  "not-found": "Nothing was changed: nothing was found with that reference.",
  conflict:
    "Nothing was changed: the record changed since it was read. Read it again, then try again.",
  stale:
    "Nothing was changed: the course changed since it was read. Read it again, then try again.",
  full: "Nothing was changed: the course is full.",
  closed: "Nothing was changed: the course isn't open for enrolment.",
  unavailable:
    "The outcome is uncertain. Read the record to see whether it changed before trying again.",
  code: BAD_CODE,
};
const NEEDS_BILLING =
  "Nothing was changed: save your billing details first (save_billing_details). They are the name and invoice email printed on the invoice.";
const REQUEST_NEEDS =
  "Nothing was requested: add your company name and invoice email with save_billing_details, then request the invoice.";

const STALE_RECIPIENT =
  "Nothing was requested: these hours were saved before your billing details were last changed. Save the hours again with save_coaching_hours, so the request goes to your current billing details, then request the invoice.";

export type Outcome =
  | { kind: "ready"; value: Record<string, unknown> }
  /** #932: a refusal the store explained; nothing changed. */
  | { kind: "explained"; text: string }
  | { kind: string };
export type Prepared<B> =
  ToolResult | { summary: Record<string, unknown>; bound: B };
export interface WriteTool<B, S = ChangeStores> extends ToolDescription {
  twoStep: boolean;
  types: Record<string, "string" | "integer">;
  /** #932: checks arguments `types` can't describe, such as a list. */
  accepts?(args: Record<string, unknown>): boolean;
  /** Reads what the form shows and changes nothing. */
  prepare(
    stores: S,
    token: string,
    args: Record<string, unknown>,
  ): Promise<Prepared<B>>;
  /** The form's own store call, with what `prepare` read. */
  apply(stores: S, token: string, bound: B): Promise<Outcome>;
}

export const changing = (destructive: boolean) => ({
  readOnlyHint: false,
  destructiveHint: destructive,
  idempotentHint: false,
  openWorldHint: false,
});
export const CODE = {
  confirmationCode: {
    type: "string",
    description:
      "Leave out on the first call. The first call changes nothing and returns this code with what would change; send it back with the same arguments to go ahead.",
  },
};
export const TWO_CALLS =
  "Takes two calls: the first changes nothing and returns what would change and a confirmationCode; show that to the person, then call again with the same arguments and the code.";
const PERIOD = {
  type: "string",
  description:
    "A period key from get_coaching_hours: YYYY-MM-DD (the period's first day) or YYYY-MM.",
};
const PROPOSAL = {
  proposalId: {
    type: "string",
    description: "The proposal's id, from list_invoices.",
  },
};
const whole = (value: unknown, most: number) =>
  Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= most;
/** Typed loosely here; each store validates what it is given. */
const tool = <B>(definition: WriteTool<B>) =>
  definition as unknown as WriteTool<unknown>;

async function plan(
  stores: ChangeStores,
  token: string,
  args: Record<string, unknown>,
  state: "offered" | "active",
  not: string,
) {
  if (typeof args.proposalId !== "string") return refused("invalid");
  if (!stores.invoices) return refused("not-set-up");
  const result = await stores.invoices.overview(token);
  if (result.kind !== "ready") return refused(result.kind);
  const found = result.value.plans.find(
    (candidate) => candidate.id === args.proposalId,
  );
  if (!found) return refused("not-found");
  if (found.state !== state) return says(not);
  return {
    found,
    noLongerOffered: result.value.unavailable[found.id] ?? [],
  };
}

const TOOLS: WriteTool<unknown>[] = [
  tool<{ name: string; email: string; company: string; revision: number }>({
    name: "save_billing_details",
    title: "Save my billing details",
    description:
      "Save the name, company and invoice email printed on the student's invoices, as Billing details on My account does. All three are needed. Replaces what was saved.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The name to bill." },
        email: { type: "string", description: "The invoice email." },
        company: { type: "string", description: "The company name." },
      },
      required: ["name", "email", "company"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: false,
    types: { name: "string", email: "string", company: "string" },
    async prepare(stores, token, args) {
      const { name, email, company } = args;
      if (
        typeof name !== "string" ||
        typeof email !== "string" ||
        typeof company !== "string"
      )
        return refused("invalid");
      if (!stores.billingProfiles) return refused("not-set-up");
      const current = await stores.billingProfiles.read(token);
      if (current.kind !== "ready") return refused(current.kind);
      return {
        summary: {},
        bound: { name, email, company, revision: current.value?.revision ?? 0 },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.billingProfiles!.save(token, bound);
      if (result.kind !== "ready") return result;
      const { name, email, company } = result.value!;
      return {
        kind: "ready",
        value: { name, email, company: company ?? null },
      };
    },
  }),
  tool<{
    month: string;
    minutes: number;
    name: string;
    email: string;
    company: string;
    expectedRevision: number;
    operationId: string;
  }>({
    name: "save_coaching_hours",
    title: "Save my coaching hours",
    description:
      "Save the student's hours for one period as a draft, as Save draft on Coaching hours does. Replaces the draft's hours. It does not request the invoice. The period must be open and not already requested or invoiced.",
    inputSchema: {
      type: "object",
      properties: {
        period: {
          ...PERIOD,
          description: `${PERIOD.description} The current period when left out.`,
        },
        hours: { type: "integer", description: "Whole hours, 0 to 9999." },
        minutes: {
          type: "integer",
          description: "Minutes on top, 0 to 59. 0 when left out.",
        },
      },
      required: ["hours"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: false,
    types: { period: "string", hours: "integer", minutes: "integer" },
    async prepare(stores, token, args) {
      const minutes = args.minutes ?? 0;
      if (!whole(args.hours, 9999) || !whole(minutes, 59))
        return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.coachingOverview(
        token,
        args.period as string | undefined,
      );
      if (result.kind !== "ready") return refused(result.kind);
      const v = result.value,
        entry = v.entry;
      if (entry && entry.state !== "draft")
        return says(
          "Nothing was changed: the hours for that period are already requested or invoiced. Recall the request first if it is still awaiting review.",
        );
      if (!v.open)
        return says(
          "Nothing was changed: that period isn't open for hours. Ask your administrator to open it.",
        );
      // The recipient the page would save with the hours: billing details
      // saved on My account, else the draft's own, else the suggested ones.
      const suggested = stores.billingProfiles
        ? await stores.billingProfiles.suggest(token)
        : undefined;
      if (suggested && suggested.kind !== "ready")
        return refused(suggested.kind);
      const profile = suggested?.value,
        known =
          profile?.revision && profile.email
            ? profile
            : entry?.email
              ? entry
              : profile?.email
                ? profile
                : null;
      return {
        summary: {},
        bound: {
          month: v.month,
          minutes: Number(args.hours) * 60 + Number(minutes),
          // As the form: a draft saves without an invoice email, under the
          // student's own name until they give another.
          name:
            known?.name ||
            entry?.name ||
            profile?.name ||
            v.displayName ||
            "Student",
          email: known?.email ?? "",
          company: known?.company ?? "",
          expectedRevision: entry?.revision ?? 0,
          operationId: randomUUID(),
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.saveCoaching(token, bound);
      if (result.kind !== "ready") return result;
      return {
        kind: "ready",
        value: {
          periodKey: result.value.month,
          hours: Math.floor(bound.minutes / 60),
          minutes: bound.minutes % 60,
          state: "draft",
        },
      };
    },
  }),
  tool<{
    month: string;
    rateId: string;
    sample: boolean;
    expectedRevision: number;
    operationId: string;
  }>({
    name: "request_invoice",
    title: "Request my invoice",
    description: `Request the invoice for a period's saved draft hours at the student's hourly rate, as Request invoice on Coaching hours does. An administrator then reviews it. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { period: PERIOD, ...CODE },
      required: ["period"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: { period: "string" },
    async prepare(stores, token, args) {
      if (typeof args.period !== "string") return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.coachingOverview(token, args.period);
      if (result.kind !== "ready") return refused(result.kind);
      const v = result.value,
        entry = v.entry;
      if (!entry || entry.state !== "draft")
        return says(
          entry
            ? "Nothing was requested: that period is already requested or invoiced."
            : "Nothing was requested: no hours are saved for that period. Save them first with save_coaching_hours.",
        );
      if (!v.rate)
        return says(
          "Nothing was requested: no hourly rate is in effect for that period. Ask your administrator.",
        );
      const subtotalCents = coachingSubtotal(entry.minutes, v.rate.cents);
      if (subtotalCents === null)
        return says(
          "Nothing was requested: the saved hours at this rate are over the invoice amount limit. Correct the draft or ask your administrator.",
        );
      if (stores.billingProfiles) {
        const profile = await stores.billingProfiles.read(token);
        if (profile.kind !== "ready") return refused(profile.kind);
        const to = profile.value;
        if (!to?.company || !to.email) return says(REQUEST_NEEDS);
        // The form saves the hours again with the billing details on My
        // account before it requests. Here that is a separate, explicit step.
        if (
          entry.name !== to.name ||
          entry.email !== to.email ||
          (entry.company ?? "") !== to.company
        )
          return says(STALE_RECIPIENT);
      } else if (!entry.company || !entry.email) return says(REQUEST_NEEDS);
      return {
        summary: {
          period: v.period,
          periodKey: v.month,
          hours: Math.floor(entry.minutes / 60),
          minutes: entry.minutes % 60,
          ratePerHourCents: v.rate.cents,
          subtotalCents,
          tax: "Tax, where it applies, is added when the invoice is issued.",
          billTo: {
            name: entry.name,
            email: entry.email,
            company: entry.company ?? null,
          },
          sample: v.sample,
        },
        bound: {
          month: v.month,
          rateId: v.rate.id,
          sample: v.sample,
          expectedRevision: entry.revision,
          operationId: randomUUID(),
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.submitCoaching(token, bound);
      if (result.kind !== "ready") return result;
      return {
        kind: "ready",
        value: { periodKey: result.value.month, state: "awaiting review" },
      };
    },
  }),
  tool<{ month: string; expectedRevision: number; operationId: string }>({
    name: "recall_invoice_request",
    title: "Recall my invoice request",
    description:
      "Take back an invoice request that is still awaiting review, as Recall request on Coaching hours does. The hours become a draft again.",
    inputSchema: {
      type: "object",
      properties: { period: PERIOD },
      required: ["period"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: false,
    types: { period: "string" },
    async prepare(stores, token, args) {
      if (typeof args.period !== "string") return refused("invalid");
      if (!stores.invoices) return refused("not-set-up");
      const result = await stores.invoices.coachingOverview(token, args.period);
      if (result.kind !== "ready") return refused(result.kind);
      const entry = result.value.entry;
      if (entry?.state !== "submitted")
        return says(
          "Nothing was changed: there is no invoice request awaiting review for that period.",
        );
      return {
        summary: {},
        bound: {
          month: result.value.month,
          expectedRevision: entry.revision,
          operationId: randomUUID(),
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.recallCoaching(token, bound);
      if (result.kind !== "ready") return result;
      return {
        kind: "ready",
        value: { periodKey: result.value.month, state: "draft" },
      };
    },
  }),
  tool<{
    planId: string;
    expectedRevision: number;
    operationId: string;
    name: string;
    email: string;
    company: string;
  }>({
    name: "accept_course_proposal",
    title: "Accept a course proposal",
    description: `Accept a course proposal offered to the student, as Accept on Invoices does. Accepting issues its first invoice. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { ...PROPOSAL, ...CODE },
      required: ["proposalId"],
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: { proposalId: "string" },
    async prepare(stores, token, args) {
      const offered = await plan(
        stores,
        token,
        args,
        "offered",
        "Nothing was changed: that proposal is not on offer any more.",
      );
      if (!("found" in offered)) return offered;
      const suggested = stores.billingProfiles
        ? await stores.billingProfiles.suggest(token)
        : undefined;
      if (suggested && suggested.kind !== "ready")
        return refused(suggested.kind);
      const to = suggested?.value;
      if (!to?.email) return says(NEEDS_BILLING);
      const billTo = {
        name: to.name,
        email: to.email,
        company: to.company ?? "",
      };
      return {
        summary: {
          proposalId: offered.found.id,
          terms: offered.found.terms,
          noLongerOffered: offered.noLongerOffered,
          billTo,
        },
        bound: {
          planId: offered.found.id,
          expectedRevision: offered.found.revision,
          operationId: randomUUID(),
          ...billTo,
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.accept(token, bound);
      if (result.kind !== "ready") return result;
      return {
        kind: "ready",
        value: { proposalId: bound.planId, invoiceId: result.value.invoiceId },
      };
    },
  }),
  tool<{ planId: string; expectedRevision: number; operationId: string }>({
    name: "cancel_future_billing",
    title: "Cancel future billing",
    description: `Cancel future billing under a course agreement the student accepted, as Cancel future billing on Invoices does. Invoices already issued stay as they are. It can't be undone here. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { ...PROPOSAL, ...CODE },
      required: ["proposalId"],
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: { proposalId: "string" },
    async prepare(stores, token, args) {
      const active = await plan(
        stores,
        token,
        args,
        "active",
        "Nothing was changed: that agreement is not active.",
      );
      if (!("found" in active)) return active;
      return {
        summary: { proposalId: active.found.id, terms: active.found.terms },
        bound: {
          planId: active.found.id,
          expectedRevision: active.found.revision,
          operationId: randomUUID(),
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.invoices!.cancel(token, bound);
      if (result.kind !== "ready") return result;
      return {
        kind: "ready",
        value: { proposalId: bound.planId, cancelled: result.value.cancelled },
      };
    },
  }),
  tool<{
    key: string;
    intent: {
      programVersion: number;
      termVersion: number;
      revision: number;
      digest: string;
    };
  }>({
    name: "enrol_in_course",
    title: "Enrol in the course",
    description: `Enrol the student in the course the site offers, as Enrol on Courses does. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { ...CODE },
      additionalProperties: false,
    },
    annotations: changing(false),
    twoStep: true,
    types: {},
    async prepare(stores, token) {
      if (!stores.programs) return refused("not-set-up");
      const mine = await stores.programs.mine(token);
      if (mine.kind !== "ready")
        return refused(mine.kind === "denied" ? "denied" : "unavailable");
      // As the page: a student with a receipt, withdrawn or not, isn't
      // offered enrolment again.
      if (mine.value)
        return says(
          mine.value.withdrawnAt
            ? "Nothing was changed: you withdrew from this course, and it can't be joined again here. Ask your administrator."
            : "Nothing was changed: you are already enrolled.",
        );
      const offered = await stores.programs.overview();
      if (offered.kind !== "ready") return refused("unavailable");
      const { manifest, digest, revision, availability, remaining } =
        offered.value;
      if (availability !== "ready")
        return says(
          availability === "full"
            ? NOT_CHANGED.full
            : "Nothing was changed: the course isn't open for enrolment right now.",
        );
      return {
        summary: {
          course: manifest.title,
          lessons: manifest.lessons.map(({ id, outcome }) => ({ id, outcome })),
          placesLeft: remaining,
          simulation: manifest.simulation,
        },
        bound: {
          key: randomUUID(),
          intent: {
            programVersion: manifest.programVersion,
            termVersion: manifest.termVersion,
            revision,
            digest,
          },
        },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.programs!.enroll(
        token,
        bound.key,
        bound.intent,
      );
      if (result.kind !== "ready") return result;
      // The store answers an earlier receipt as it is; that enrolled nobody.
      if (result.value.withdrawnAt) return { kind: "closed" };
      return {
        kind: "ready",
        value: { enrolment: publicProgramReceipt(result.value) },
      };
    },
  }),
  tool<{ enrolmentId: string }>({
    name: "withdraw_from_course",
    title: "Withdraw from the course",
    description: `Withdraw the student from the course they are enrolled in, as Withdraw on My courses does. Their account and other records stay. ${TWO_CALLS}`,
    inputSchema: {
      type: "object",
      properties: { ...CODE },
      additionalProperties: false,
    },
    annotations: changing(true),
    twoStep: true,
    types: {},
    async prepare(stores, token) {
      if (!stores.programs) return refused("not-set-up");
      const mine = await stores.programs.mine(token);
      if (mine.kind !== "ready")
        return refused(mine.kind === "denied" ? "denied" : "unavailable");
      if (!mine.value || mine.value.withdrawnAt)
        return says("Nothing was changed: you are not enrolled in a course.");
      return {
        summary: {
          course: mine.value.manifest.title,
          enrolledAt: mine.value.enrolledAt,
        },
        bound: { enrolmentId: mine.value.id },
      };
    },
    async apply(stores, token, bound) {
      const result = await stores.programs!.withdraw(token, bound.enrolmentId);
      if (result.kind !== "ready") return result;
      return {
        kind: "ready",
        value: { enrolment: publicProgramReceipt(result.value) },
      };
    },
  }),
  // #937: send or withdraw a support request.
  ...studentSupportWrites({ refused, CODE, TWO_CALLS, changing }),
  // #939: start, save and delete a notebook.
  ...notebookWrites({ data, refused, CODE, TWO_CALLS, changing }),
  ...accountWrites({ refused, CODE, TWO_CALLS, changing }),
  // #964: the community pages.
  ...(communityWrites({
    data,
    refused,
    CODE,
    TWO_CALLS,
    changing,
  }) as unknown as WriteTool<unknown>[]),
  // #969: the older learning pages.
  ...(learningWrites({
    data,
    refused,
    CODE,
    TWO_CALLS,
    changing,
  }) as unknown as WriteTool<unknown>[]),
  // #971: Private evidence.
  ...(evidenceWrites({
    data,
    refused,
    CODE,
    TWO_CALLS,
    changing,
  }) as unknown as WriteTool<unknown>[]),
];

export const WRITE_TOOL_NAMES = TOOLS.map((item) => item.name);
/** What Agent access calls each tool in its list of changes. */
export const WRITE_TOOL_TITLES: Record<string, string> = Object.fromEntries(
  TOOLS.map((item) => [item.name, item.title]),
);

/** Record the change, call the store, then record how it ended. */
async function change(
  context: ChangeContext,
  name: string,
  work: () => Promise<Outcome>,
): Promise<ToolResult> {
  const wait = context.slowed?.(context.keyId) ?? 0;
  if (wait)
    return says(
      `Nothing was changed: this key has made too many changes in a minute. Wait ${wait} seconds.`,
    );
  const begun = await context.log.begin(context.keyId, name);
  if (begun.kind !== "ready")
    return says(
      begun.kind === "denied"
        ? (context.denied ?? NOT_CHANGED.denied)
        : "Nothing was changed: the change could not be recorded. Try again shortly.",
    );
  let result: Outcome;
  try {
    result = await work();
  } catch {
    result = { kind: "unavailable" };
  }
  await context.log.finish(
    begun.id,
    result.kind === "ready"
      ? "changed"
      : result.kind === "unavailable"
        ? "uncertain"
        : "refused",
  );
  if ("value" in result) return data({ changed: true, ...result.value });
  if ("text" in result) return says(result.text);
  if (result.kind === "denied")
    return says(context.denied ?? NOT_CHANGED.denied);
  return says(
    NOT_CHANGED[result.kind as keyof typeof NOT_CHANGED] ?? NOT_CHANGED.invalid,
  );
}

export async function run<S>(
  item: WriteTool<unknown, S>,
  stores: S,
  token: string,
  args: Record<string, unknown>,
  context: ChangeContext,
): Promise<ToolResult> {
  const code = args.confirmationCode;
  if (item.twoStep && code !== undefined) {
    const { confirmations, keyId } = context;
    if (!confirmations.holds(keyId, item.name, args, code))
      return says(BAD_CODE);
    // The code is spent only once the change is admitted and recorded, so a
    // call that was slowed or couldn't be recorded can be made again.
    return change(context, item.name, async () => {
      const held = confirmations.redeem(keyId, item.name, args, code);
      return held ? item.apply(stores, token, held.bound) : { kind: "code" };
    });
  }
  if (item.accepts ? !item.accepts(args) : !exactly(args, item.types))
    return refused("invalid");
  const prepared = await item.prepare(stores, token, args);
  if (!("bound" in prepared)) return prepared;
  if (!item.twoStep)
    return change(context, item.name, () =>
      item.apply(stores, token, prepared.bound),
    );
  const { code: confirmationCode, expiresInSeconds } =
    context.confirmations.issue(context.keyId, item.name, args, prepared.bound);
  return data({
    changed: false,
    willChange: prepared.summary,
    confirmationCode,
    expiresInSeconds,
    next: `Nothing has changed yet. Show this to the person. To go ahead, call ${item.name} again with the same arguments and this confirmationCode.`,
  });
}

/**
 * The student server with the write tools added, for a key that can make
 * changes. Any other key never reaches this, so for it the names below are
 * unknown tools.
 */
export function withChanges(
  student: McpServer,
  stores: ChangeStores,
  token: string,
  context: ChangeContext,
): McpServer {
  return {
    info: student.info,
    instructions:
      "These tools read the signed-in student's own Deep Native Engine account: billing details, coaching hours, invoices, courses, support requests, learning notebooks, who can see their work, saved records and private evidence files. This key can also make changes for that student: save billing details and draft hours, request or recall an invoice, accept a course proposal, cancel future billing, enrol in or withdraw from the course, send or withdraw a support request, start, save or delete a learning notebook, update their profile, allow or stop operator downloads of their records, and do what their community pages do: join or leave a circle, choose circle sharing, post, withdraw or report in a circle discussion, register for a practice event, save, submit, share or withdraw a contribution, and save or withdraw a private workflow note; and do what their older learning pages do: open, start and complete a lesson, answer whether it was useful, save or withdraw a practice note, run a practice session, choose an assignment and work an attempt with its reflections, and keep milestones, career planning and the starter exercise; and do what Private evidence does: save, revise, send for review and delete a text sample, stop review access, permit, queue, run and withdraw an AI simulation, and make a private copy of a provided example or a submitted assignment version. Requesting an invoice, accepting, cancelling, enrolling, withdrawing, sending or withdrawing a support request, deleting a notebook, allowing operator downloads, most community changes, any learning change that can't be taken back or erases something, and every evidence change except queueing and running an ordinary simulation take two calls: show the person what the first call says would change before making the second. Every change is listed for the student on their Agent access page. Amounts are Canadian dollars in cents.",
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
      const item = TOOLS.find((candidate) => candidate.name === name);
      if (!item) return student.call(name, args);
      // A store that fails while reading is unavailable, never a crash.
      return run(item, stores, token, args, context).catch(() =>
        refused("unavailable"),
      );
    },
  };
}
