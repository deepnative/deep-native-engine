import { randomUUID } from "node:crypto";
import {
  LEARNING_WORKSPACE_CONTENT,
  resolveLearningWorkspaceBundle,
} from "./learning-workspace-pack.ts";
import type {
  LearningMutation,
  LearningSummary,
  LearningWorkspaceStore,
} from "./learning-workspace-store.ts";
import {
  LEARNING_VARIANTS,
  learningInteger,
  learningUuid,
  type LearningDecision,
  type LearningSnapshot,
  type LearningVariant,
} from "./learning-workspace-values.ts";
import type { ToolDescription, ToolResult } from "./mcp-protocol.ts";
import type * as Reads from "./mcp-tools.ts";
import type * as Writes from "./mcp-write-tools.ts";
import type { Outcome, WriteTool } from "./mcp-write-tools.ts";

/**
 * #939 (slice 6 of #915): a student's learning notebooks through their agent
 * key. Each tool calls the notebook store method the page's own API calls,
 * as the key's owner, so the store's checks (the owner's notebooks only, the
 * course material that account may open, the state's own validators and the
 * revision) decide every call. Starting, saving and a feedback decision take
 * one call (owner decision 3 on #915); deleting takes two.
 *
 * As with the support tools, the modules that list these hand in the helpers
 * they share, so this module loads none of them.
 */
export interface NotebookStores {
  notebooks?: Pick<
    LearningWorkspaceStore,
    | "list"
    | "read"
    | "find"
    | "history"
    | "create"
    | "save"
    | "append"
    | "remove"
  >;
}
export type NotebookReadKit = Pick<
  typeof Reads,
  "data" | "exactly" | "refused" | "READ_ONLY"
>;
export type NotebookWriteKit = Pick<typeof Reads, "data" | "refused"> &
  Pick<typeof Writes, "CODE" | "TWO_CALLS" | "changing">;
interface ReadTool extends ToolDescription {
  run(
    stores: NotebookStores,
    token: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult>;
}
type Write<B> = WriteTool<B, NotebookStores>;
/** Typed loosely here; the store validates what it is given. */
const write = <B>(definition: Write<B>) =>
  definition as unknown as Write<unknown>;

const says = (text: string): ToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});
const at = (value: Date) => value.toISOString();
const DELETED = "That notebook was deleted, and its writing with it.";
const NO_SOURCE =
  "The course material for that isn't available to this account right now, so a notebook can't be started or saved.";
const TOO_LARGE =
  "One call carries at most 64 KB. More writing than that is saved in the browser.";
/** A saved state is four levels deep; anything far deeper is not one. */
const DEPTH = 8;
const shallow = (value: unknown, left = DEPTH): boolean =>
  typeof value !== "object" ||
  value === null ||
  (left > 0 && Object.values(value).every((item) => shallow(item, left - 1)));
const ROUTE = {
  type: "string",
  enum: [...LEARNING_VARIANTS],
  description: "The course route: everyday, work or technical.",
};
const NOTEBOOK = {
  type: "string",
  description: "The notebook's id, from list_notebooks.",
};
const REVISION = {
  type: "integer",
  description:
    "The notebook's `revision` as get_notebook last gave it. A notebook saved since then is not overwritten.",
};
const route = (value: unknown): value is LearningVariant =>
  LEARNING_VARIANTS.includes(value as LearningVariant);
const plain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const only = (args: Record<string, unknown>, keys: string[]) =>
  Object.keys(args).every((key) => keys.includes(key));
const identity = (variant: LearningVariant) => ({
  contentId: LEARNING_WORKSPACE_CONTENT.id,
  contentVersion: LEARNING_WORKSPACE_CONTENT.version,
  contentHash: LEARNING_WORKSPACE_CONTENT.contentHash,
  variant,
});
/** A notebook as the saved-notebooks list states it. */
const listed = (n: LearningSummary) => ({
  notebookId: n.id,
  course: n.contentId,
  courseVersion: n.contentVersion,
  route: n.variant,
  revision: n.revision,
  decisionSequence: n.decisionSequence,
  createdAt: at(n.createdAt),
  savedAt: at(n.savedAt),
});
/** A read the store refused, in words. */
function unread(kind: string, refused: NotebookReadKit["refused"]): ToolResult {
  if (kind === "deleted") return says(DELETED);
  if (kind === "source-unavailable") return says(NO_SOURCE);
  return refused(
    kind === "denied" || kind === "invalid" || kind === "not-found"
      ? kind
      : "unavailable",
  );
}
/** What a store's answer to a change means for the record and the agent. */
function outcome(result: LearningMutation): Outcome {
  if (result.kind === "saved" || result.kind === "replayed")
    return {
      kind: "ready",
      value: {
        notebookId: result.notebookId,
        revision: result.revision,
        decisionSequence: result.decisionSequence,
        savedAt: at(result.savedAt),
      },
    };
  if (result.kind === "deleted")
    return { kind: "explained", text: `Nothing was changed. ${DELETED}` };
  if (result.kind === "source-unavailable")
    return { kind: "explained", text: `Nothing was changed. ${NO_SOURCE}` };
  return result;
}

/** What a student's key reads: their saved notebooks. */
export function notebookReads({
  data,
  exactly,
  refused,
  READ_ONLY,
}: NotebookReadKit): ReadTool[] {
  return [
    {
      name: "list_notebooks",
      title: "My notebooks",
      description:
        "The student's own learning notebooks, as their saved-notebooks page lists them: course, route, revision and when each was saved. A deleted notebook is not listed. Pass `nextCursor` back as `cursor` to read on.",
      inputSchema: {
        type: "object",
        properties: {
          cursor: {
            type: "string",
            description: "`nextCursor` from the previous page.",
          },
        },
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, { cursor: "string" })) return refused("invalid");
        if (!stores.notebooks) return refused("not-set-up");
        const result = await stores.notebooks.list(
          token,
          args.cursor as string | undefined,
        );
        if (result.kind !== "ok") return unread(result.kind, refused);
        return data({
          notebooks: result.value.items.map(listed),
          nextCursor: result.value.nextCursor,
        });
      },
    },
    {
      name: "get_notebook",
      title: "One notebook",
      description:
        "One of the student's own notebooks with its saved writing (`state`), its `revision`, the current feedback text and the `feedbackCommentVersion` a feedback decision needs. Give `notebookId`, or `route` for the notebook of that course route (null if none is started). Send `state` back, changed, to save_notebook.",
      inputSchema: {
        type: "object",
        properties: { notebookId: NOTEBOOK, route: ROUTE },
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      async run(stores, token, args) {
        const byId = args.notebookId !== undefined;
        if (
          !exactly(args, { notebookId: "string", route: "string" }) ||
          byId === (args.route !== undefined) ||
          (byId ? !learningUuid(args.notebookId) : !route(args.route))
        )
          return refused("invalid");
        if (!stores.notebooks) return refused("not-set-up");
        const result = byId
          ? await stores.notebooks.read(token, args.notebookId as string)
          : await stores.notebooks.find(
              token,
              identity(args.route as LearningVariant),
            );
        if (!byId && result.kind === "not-found")
          return data({ notebook: null });
        if (result.kind !== "ok") return unread(result.kind, refused);
        const n = result.value;
        // The course's own number for the comment a decision answers.
        const bundle =
          n.availability === "available" &&
          n.contentId === LEARNING_WORKSPACE_CONTENT.id &&
          n.contentVersion === LEARNING_WORKSPACE_CONTENT.version
            ? await resolveLearningWorkspaceBundle(identity(n.variant))
            : null;
        return data({
          notebook: {
            ...listed(n),
            draftRevision: n.draftRevision,
            draftBasedOnDecisionSequence: n.draftBasedOnDecisionSequence,
            availability: n.availability,
            currentFeedback: n.currentArtifact,
            feedbackCommentVersion:
              bundle?.routes[n.variant].feedback.commentVersion ?? null,
            state: n.state as unknown as Record<string, unknown>,
          },
        });
      },
    },
    {
      name: "get_notebook_history",
      title: "A notebook's feedback decisions",
      description:
        "The feedback decisions saved in one of the student's notebooks, oldest first, as its history page lists them. Pass `nextSequence` back as `afterSequence` to read on.",
      inputSchema: {
        type: "object",
        properties: {
          notebookId: NOTEBOOK,
          afterSequence: {
            type: "integer",
            description: "`nextSequence` from the previous page.",
          },
        },
        required: ["notebookId"],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (
          !exactly(args, { notebookId: "string", afterSequence: "integer" }) ||
          !learningUuid(args.notebookId) ||
          (args.afterSequence !== undefined &&
            !learningInteger(args.afterSequence))
        )
          return refused("invalid");
        if (!stores.notebooks) return refused("not-set-up");
        const result = await stores.notebooks.history(
          token,
          args.notebookId,
          args.afterSequence as number | undefined,
        );
        if (result.kind !== "ok") return unread(result.kind, refused);
        return data({
          decisions: result.value.items.map(({ acceptedAt, ...decision }) => ({
            ...decision,
            acceptedAt: at(acceptedAt),
          })),
          nextSequence: result.value.nextSequence,
        });
      },
    },
  ];
}

type Saving = {
  notebookId: string;
  input: Parameters<LearningWorkspaceStore["save"]>[2];
};
type Deciding = {
  notebookId: string;
  input: Parameters<LearningWorkspaceStore["append"]>[2];
};
const revision = (value: unknown) => learningInteger(value) && value >= 1;

/** What a student's key that can make changes may do with their notebooks. */
export function notebookWrites({
  data,
  refused,
  CODE,
  TWO_CALLS,
  changing,
}: NotebookWriteKit): Write<unknown>[] {
  return [
    write<Parameters<LearningWorkspaceStore["create"]>[1]>({
      name: "create_notebook",
      title: "Start a notebook",
      description:
        "Start the student's notebook for one course route, as opening that route does. If one is already started, nothing is changed and the answer names it; read it with get_notebook.",
      inputSchema: {
        type: "object",
        properties: { route: ROUTE },
        required: ["route"],
        additionalProperties: false,
      },
      annotations: changing(false),
      twoStep: false,
      types: { route: "string" },
      async prepare(stores, token, args) {
        if (!route(args.route)) return refused("invalid");
        if (!stores.notebooks) return refused("not-set-up");
        const found = await stores.notebooks.find(token, identity(args.route));
        if (found.kind === "ok")
          return data({
            changed: false,
            alreadyStarted: true,
            notebookId: found.value.id,
            revision: found.value.revision,
          });
        if (found.kind !== "not-found") return unread(found.kind, refused);
        return {
          summary: {},
          bound: { ...identity(args.route), operationId: randomUUID() },
        };
      },
      async apply(stores, token, bound) {
        return outcome(await stores.notebooks!.create(token, bound));
      },
    }),
    write<Saving>({
      name: "save_notebook",
      title: "Save a notebook",
      description: `Save the student's writing in one of their notebooks, as the notebook's own save does. Send the whole \`state\` from get_notebook with your changes, the \`revision\` it gave as \`expectedRevision\`, and its \`decisionSequence\` as \`basedOnDecisionSequence\`. ${TOO_LARGE}`,
      inputSchema: {
        type: "object",
        properties: {
          notebookId: NOTEBOOK,
          expectedRevision: REVISION,
          basedOnDecisionSequence: {
            type: "integer",
            description:
              "The notebook's `decisionSequence` as get_notebook last gave it.",
          },
          state: {
            type: "object",
            description:
              "The notebook's whole saved state, in the shape get_notebook returns.",
          },
        },
        required: [
          "notebookId",
          "expectedRevision",
          "basedOnDecisionSequence",
          "state",
        ],
        additionalProperties: false,
      },
      annotations: changing(false),
      twoStep: false,
      types: {},
      accepts: (args) =>
        only(args, [
          "notebookId",
          "expectedRevision",
          "basedOnDecisionSequence",
          "state",
        ]) &&
        learningUuid(args.notebookId) &&
        revision(args.expectedRevision) &&
        learningInteger(args.basedOnDecisionSequence) &&
        plain(args.state) &&
        shallow(args.state),
      async prepare(stores, _token, args) {
        if (!stores.notebooks) return refused("not-set-up");
        return {
          summary: {},
          bound: {
            notebookId: args.notebookId as string,
            input: {
              operationId: randomUUID(),
              expectedRevision: args.expectedRevision as number,
              basedOnDecisionSequence: args.basedOnDecisionSequence as number,
              state: args.state as unknown as LearningSnapshot,
            },
          },
        };
      },
      async apply(stores, token, bound) {
        return outcome(
          await stores.notebooks!.save(token, bound.notebookId, bound.input),
        );
      },
    }),
    write<Deciding>({
      name: "record_feedback_decision",
      title: "Record a feedback decision",
      description: `Record the student's decision on the feedback in one of their notebooks, as the notebook does. The decision is added to the notebook's history and can't be removed. Build it from get_notebook: \`id\` is \`decisionSequence\` plus one, \`commentVersion\` is \`feedbackCommentVersion\`, \`fromVersion\` is \`currentFeedback.id\`, and \`reason\` is never empty. For "revise", \`text\` is the new feedback text (different from the current one), \`proposedText\` is the same text and \`toVersion\` is \`fromVersion\` plus one. For "decline" or "addressed", \`text\` is \`currentFeedback.text\` unchanged and \`toVersion\` equals \`fromVersion\`; "addressed" is accepted only after a revision. \`question\` may be empty. ${TOO_LARGE}`,
      inputSchema: {
        type: "object",
        properties: {
          notebookId: NOTEBOOK,
          expectedRevision: REVISION,
          decision: {
            type: "object",
            description:
              "Exactly these: id, commentVersion, fromVersion, toVersion, decision (revise, decline or addressed), text, reason, question and proposedText.",
          },
        },
        required: ["notebookId", "expectedRevision", "decision"],
        additionalProperties: false,
      },
      annotations: changing(false),
      twoStep: false,
      types: {},
      accepts: (args) =>
        only(args, ["notebookId", "expectedRevision", "decision"]) &&
        learningUuid(args.notebookId) &&
        revision(args.expectedRevision) &&
        plain(args.decision) &&
        shallow(args.decision),
      async prepare(stores, _token, args) {
        if (!stores.notebooks) return refused("not-set-up");
        return {
          summary: {},
          bound: {
            notebookId: args.notebookId as string,
            input: {
              operationId: randomUUID(),
              expectedRevision: args.expectedRevision as number,
              decision: args.decision as unknown as LearningDecision,
            },
          },
        };
      },
      async apply(stores, token, bound) {
        return outcome(
          await stores.notebooks!.append(token, bound.notebookId, bound.input),
        );
      },
    }),
    write<{
      notebookId: string;
      input: Parameters<LearningWorkspaceStore["remove"]>[2];
    }>({
      name: "delete_notebook",
      title: "Delete a notebook",
      description: `Delete one of the student's notebooks, as "Remove this notebook" on its saved page does. Its writing and saved feedback decisions are erased and can't be restored. ${TWO_CALLS}`,
      inputSchema: {
        type: "object",
        properties: { notebookId: NOTEBOOK, ...CODE },
        required: ["notebookId"],
        additionalProperties: false,
      },
      annotations: changing(true),
      twoStep: true,
      types: { notebookId: "string" },
      async prepare(stores, token, args) {
        if (!learningUuid(args.notebookId)) return refused("invalid");
        if (!stores.notebooks) return refused("not-set-up");
        const read = await stores.notebooks.read(token, args.notebookId);
        if (read.kind !== "ok") return unread(read.kind, refused);
        return {
          summary: {
            ...listed(read.value),
            erases:
              "The notebook's writing and its saved feedback decisions are erased from this site and can't be restored. Download it first if you want a copy.",
          },
          bound: {
            notebookId: args.notebookId,
            input: {
              operationId: randomUUID(),
              expectedRevision: read.value.revision,
            },
          },
        };
      },
      async apply(stores, token, bound) {
        return outcome(
          await stores.notebooks!.remove(token, bound.notebookId, bound.input),
        );
      },
    }),
  ];
}
