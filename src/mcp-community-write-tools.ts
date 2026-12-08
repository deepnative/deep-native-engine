import { randomUUID } from "node:crypto";
import {
  CIRCLE_APPEAL_REASONS,
  CIRCLE_DISCUSSION_POLICY,
  REPORT_CATEGORIES,
  type CircleDiscussionStore,
  type CircleResult,
} from "./circle-discussion.ts";
import type { CircleStore } from "./circles.ts";
import type { EventEnrollmentStore } from "./event-enrollments.ts";
import type { ToolResult } from "./mcp-protocol.ts";
import type * as Reads from "./mcp-tools.ts";
import type * as Writes from "./mcp-write-tools.ts";
import type { Outcome, Prepared, WriteTool } from "./mcp-write-tools.ts";
import {
  DISPLAY_PERMISSION,
  type PublicationResult,
  type PublicationStore,
} from "./proposal-publication.ts";
import { validProposal, type ProposalStore } from "./proposals.ts";
import {
  parseWorkflowFeedback,
  type WorkflowFeedbackStore,
} from "./workflow-feedback.ts";

/**
 * #964 (slice 17 of #915; owner, 8 December 2026): what a student's agent,
 * holding a key that can make changes, changes on the community pages. Each
 * tool reads what the form shows, then calls the store method the form calls
 * as the key's owner, so membership, the sharing choice, ownership, revisions
 * and the feature switches are the stores' own checks. No tool takes a member
 * reference.
 *
 * Where the page asks for a tick, or the change shows the student's words to
 * other members or erases them, the tool takes two calls and the first states
 * the page's own consent wording. The request key a form would carry is made
 * on the first call and kept with the confirmation code, so one confirmation
 * makes at most one post, registration or share.
 */
export interface CommunityChangeStores {
  community?: {
    circles?: Pick<CircleStore, "list" | "join" | "leave">;
    discussion?: Pick<
      CircleDiscussionStore,
      | "choice"
      | "choose"
      | "withdrawChoice"
      | "thread"
      | "post"
      | "withdraw"
      | "report"
      | "moderationNotice"
      | "appeals"
      | "appealReceipt"
      | "requestAppeal"
      | "withdrawAppeal"
    >;
    enrollments?: Pick<
      EventEnrollmentStore,
      "preview" | "enroll" | "receipt" | "withdraw"
    >;
    proposals?: Pick<
      ProposalStore,
      "preview" | "createDraft" | "editDraft" | "submit" | "withdraw"
    >;
    publications?: Pick<PublicationStore, "owner" | "publish" | "withdraw">;
    workflowFeedback?: Pick<
      WorkflowFeedbackStore,
      "list" | "save" | "withdraw"
    >;
  };
}
export type CommunityWriteKit = Pick<typeof Reads, "data" | "refused"> &
  Pick<typeof Writes, "CODE" | "TWO_CALLS" | "changing">;
type Args = Record<string, unknown>;
type Write<B> = WriteTool<B, CommunityChangeStores>;
type Community = NonNullable<CommunityChangeStores["community"]>;
type Property = { type: string; description: string; enum?: string[] };

const says = (text: string): ToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});
const explained = (text: string): Outcome => ({ kind: "explained", text });
const ready = (value: Record<string, unknown>): Outcome => ({
  kind: "ready",
  value,
});
/** A reference: short and not empty. */
const ref = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 100;
/** Words the person wrote: something in them, and within the page's limit. */
const words = (value: unknown, most: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= most;
const whole = (value: unknown, least: number): value is number =>
  Number.isSafeInteger(value) &&
  (value as number) >= least &&
  (value as number) <= 2147483647;
/** A store's ready answer has to be used before its own deadline. */
const current = (result: { deadline: number }) =>
  Number.isFinite(result.deadline) && performance.now() < result.deadline;

const NO_CIRCLES =
  "Nothing was changed: circles are unavailable to this account right now.";
const NOT_SHARING =
  "Nothing was changed. Either you haven't joined this circle, you haven't enabled sharing for it (enable_circle_sharing), that reference isn't one you can act on, or circle discussion is switched off on this site.";
const CIRCLE_LIMIT =
  "Nothing was changed: this circle's limit for that has been reached.";
const SHOWN_TO_PEERS =
  "It is shown to this circle's other members under your circle pseudonym, never your name, and may be sent to the AI service another member uses. Use invented information only.";
const NO_PRACTICE = "This practice registration is unavailable.";
const NO_REGISTRATION = "This registration is unavailable to this account.";
const NO_CONTRIBUTION = "Only your own contribution can be changed.";
const NOT_SAVED =
  "Nothing was saved: complete the title, text and sources notes within their limits (160, 4,000 and 1,000 characters).";
const SHARING_OFF =
  "Nothing was changed: contribution acceptance and sharing are unavailable on this site.";
const NO_NOTES =
  "Nothing was changed: your private workflow notes are unavailable right now.";

const CIRCLE = {
  type: "string",
  description: "The circle's id, from list_circles.",
};
const POST = {
  type: "string",
  description:
    "The post's id, from list_circle_questions, get_circle_thread or list_my_circle_posts.",
};
const CONTRIBUTION = {
  type: "string",
  description: "The contribution's id, from list_my_contributions.",
};
const DRAFT = {
  title: { type: "string", description: "The title, up to 160 characters." },
  text: {
    type: "string",
    description: "The original text, up to 4,000 characters.",
  },
  sources: {
    type: "string",
    description: "Sources and rights notes, up to 1,000 characters.",
  },
};
const WORKFLOW = {
  workflowId: {
    type: "string",
    description: "The workflow's id, from list_workflows.",
  },
  workflowVersion: {
    type: "integer",
    description: "The workflow's version the note is on.",
  },
};

/** What a student's key that can make changes may do on the community pages. */
export function communityWrites({
  data,
  refused,
  CODE,
  TWO_CALLS,
  changing,
}: CommunityWriteKit): Write<unknown>[] {
  /** One tool: its schema and its types come from the same properties. */
  const define = <B>(
    name: string,
    title: string,
    description: string,
    properties: Record<string, Property>,
    required: string[],
    how: { twoStep: boolean; erases?: boolean },
    prepare: (
      community: Community,
      token: string,
      args: Args,
    ) => Promise<Prepared<B>>,
    apply: (community: Community, token: string, bound: B) => Promise<Outcome>,
  ): Write<unknown> => {
    const item: Write<B> = {
      name,
      title,
      description: how.twoStep ? `${description} ${TWO_CALLS}` : description,
      inputSchema: {
        type: "object",
        properties: how.twoStep ? { ...properties, ...CODE } : properties,
        required,
        additionalProperties: false,
      },
      annotations: changing(how.erases === true),
      twoStep: how.twoStep,
      types: Object.fromEntries(
        Object.entries(properties).map(([key, property]) => [
          key,
          property.type as "string" | "integer",
        ]),
      ),
      prepare: async (stores, token, args) =>
        stores.community
          ? prepare(stores.community, token, args)
          : refused("not-set-up"),
      apply: (stores, token, bound) => apply(stores.community!, token, bound),
    };
    return item as unknown as Write<unknown>;
  };
  const unread = (kind: string) =>
    kind === "denied"
      ? says(NOT_SHARING)
      : refused(kind as "invalid" | "conflict" | "limit");
  const circleOutcome = <T>(
    result: CircleResult<T>,
    value: (found: T) => Record<string, unknown>,
    conflict?: string,
  ): Outcome =>
    result.kind === "ready"
      ? ready(value(result.value))
      : result.kind === "denied"
        ? explained(NOT_SHARING)
        : result.kind === "limit"
          ? explained(CIRCLE_LIMIT)
          : result.kind === "conflict" && conflict
            ? explained(conflict)
            : { kind: result.kind };
  /** The circle as the Circles page lists it, or why not. */
  const listed = async (community: Community, token: string, args: Args) => {
    if (!ref(args.circleId)) return refused("invalid");
    if (!community.circles) return refused("not-set-up");
    const list = await community.circles.list(token);
    if (!list) return says(NO_CIRCLES);
    return (
      list.find((circle) => circle.id === args.circleId) ?? refused("not-found")
    );
  };
  /** The discussion store once the circle reference is acceptable. */
  const discussion = (community: Community, args: Args, ...more: unknown[]) =>
    !ref(args.circleId) || !more.every(ref)
      ? refused("invalid")
      : (community.discussion ?? refused("not-set-up"));
  const publication = <T>(result: PublicationResult<T>) =>
    result.kind === "ready"
      ? current(result)
        ? { value: result.value }
        : refused("unavailable")
      : result.kind === "denied"
        ? says(NO_CONTRIBUTION)
        : result.kind === "disabled"
          ? says(SHARING_OFF)
          : refused(result.kind);
  const published = <T>(
    result: PublicationResult<T>,
    value: (found: T) => Record<string, unknown>,
  ): Outcome =>
    result.kind === "ready"
      ? current(result)
        ? ready(value(result.value))
        : { kind: "unavailable" }
      : result.kind === "denied"
        ? explained(
            "Nothing was changed: this isn't a contribution of yours that can be shared now, or sharing new contributions is switched off on this site.",
          )
        : result.kind === "disabled"
          ? explained(SHARING_OFF)
          : { kind: result.kind };
  const noted = (result: boolean | "uncertain", done: string): Outcome =>
    result === "uncertain"
      ? { kind: "unavailable" }
      : result
        ? ready({ [done]: true })
        : explained(
            "Nothing was changed. Read the workflow's current version (get_workflow) and your note (list_my_workflow_notes), then try again.",
          );

  return [
    define<{ circleId: string }>(
      "join_circle",
      "Join a circle",
      "Join a practice circle, as Join on the Circles page does. Joining gives no access to the circle's discussion; that needs the sharing choice (enable_circle_sharing).",
      { circleId: CIRCLE },
      ["circleId"],
      { twoStep: false },
      async (community, token, args) => {
        const found = await listed(community, token, args);
        if ("content" in found) return found;
        if (found.joined)
          return data({
            changed: false,
            alreadyJoined: true,
            circleId: found.id,
          });
        return { summary: {}, bound: { circleId: found.id } };
      },
      async (community, token, { circleId }) => {
        const result = await community.circles!.join(token, circleId);
        return result === "joined"
          ? ready({ circleId, joined: true })
          : result === "full"
            ? explained("Nothing was changed: the circle is full.")
            : { kind: "not-found" };
      },
    ),
    define<{ circleId: string }>(
      "leave_circle",
      "Leave a circle",
      "Leave a practice circle, as Leave on the Circles page does. Leaving removes what the student posted from the other members' views.",
      { circleId: CIRCLE },
      ["circleId"],
      { twoStep: true, erases: true },
      async (community, token, args) => {
        const found = await listed(community, token, args);
        if ("content" in found) return found;
        if (!found.joined)
          return says("Nothing was changed: you aren't in this circle.");
        return {
          summary: {
            circleId: found.id,
            title: found.title,
            ends: "Leaving removes your contributions from the other members' views. If you join again you choose sharing again, and a later choice does not republish older contributions.",
          },
          bound: { circleId: found.id },
        };
      },
      async (community, token, { circleId }) =>
        (await community.circles!.leave(token, circleId))
          ? ready({ circleId, left: true })
          : explained(
              "Nothing was changed: you may already have left this circle.",
            ),
    ),
    define<{ circleId: string; key: string; generation: string }>(
      "enable_circle_sharing",
      "Enable sharing in a circle",
      "Make the student's sharing choice for one circle they joined, as Choose circle sharing does. After it the student can read and post in that circle's discussion.",
      { circleId: CIRCLE },
      ["circleId"],
      { twoStep: true },
      async (community, token, args) => {
        const store = discussion(community, args);
        if ("content" in store) return store;
        const choice = await store.choice(token, args.circleId as string);
        if (choice.kind !== "ready") return unread(choice.kind);
        if (choice.value.active)
          return data({
            changed: false,
            alreadyEnabled: true,
            circleId: args.circleId,
          });
        return {
          summary: {
            circleId: args.circleId,
            policy: CIRCLE_DISCUSSION_POLICY,
            confirms: `I choose to share invented examples in this circle under this exact policy. ${SHOWN_TO_PEERS} Leaving or withdrawing the choice removes your contributions from peer views.`,
          },
          bound: {
            circleId: args.circleId as string,
            key: randomUUID(),
            generation: choice.value.generation,
          },
        };
      },
      async (community, token, { circleId, key, generation }) =>
        circleOutcome(
          await community.discussion!.choose(
            token,
            circleId,
            key,
            generation,
            CIRCLE_DISCUSSION_POLICY,
            true,
          ),
          () => ({ circleId, sharing: "enabled" }),
        ),
    ),
    define<{ circleId: string }>(
      "withdraw_circle_sharing",
      "Withdraw sharing in a circle",
      "Withdraw the student's sharing choice for one circle, as Withdraw sharing permission does. Their contributions leave the other members' views, and they stay in the circle.",
      { circleId: CIRCLE },
      ["circleId"],
      { twoStep: true, erases: true },
      async (community, _token, args) => {
        const store = discussion(community, args);
        if ("content" in store) return store;
        return {
          summary: {
            circleId: args.circleId,
            confirms:
              "Withdraw this circle's sharing permission. Your contributions are removed from peer views, and a later choice does not republish older contributions.",
          },
          bound: { circleId: args.circleId as string },
        };
      },
      async (community, token, { circleId }) =>
        circleOutcome(
          await community.discussion!.withdrawChoice(token, circleId, true),
          () => ({ circleId, sharing: "withdrawn" }),
          "Nothing was changed: there is no active sharing choice for this circle.",
        ),
    ),
    define<{ circleId: string; key: string; body: string }>(
      "post_circle_question",
      "Ask a question in a circle",
      `Share a question in a circle's discussion, as Share question does. ${SHOWN_TO_PEERS}`,
      {
        circleId: CIRCLE,
        text: {
          type: "string",
          description: "The invented question, up to 2,000 characters.",
        },
      },
      ["circleId", "text"],
      { twoStep: true },
      async (community, token, args) => {
        const store = discussion(community, args);
        if ("content" in store) return store;
        if (!words(args.text, 2000)) return refused("invalid");
        const choice = await store.choice(token, args.circleId as string);
        if (choice.kind !== "ready" || !choice.value.active)
          return says(NOT_SHARING);
        return {
          summary: {
            circleId: args.circleId,
            question: args.text,
            confirms: SHOWN_TO_PEERS,
          },
          bound: {
            circleId: args.circleId as string,
            key: randomUUID(),
            body: args.text,
          },
        };
      },
      async (community, token, { circleId, key, body }) =>
        circleOutcome(
          await community.discussion!.post(token, circleId, key, body, true),
          ({ id }) => ({ circleId, postId: id }),
        ),
    ),
    define<{ circleId: string; postId: string; key: string; body: string }>(
      "post_circle_reply",
      "Reply to a question in a circle",
      `Share a reply to one question in a circle's discussion, as Share reply does. ${SHOWN_TO_PEERS}`,
      {
        circleId: CIRCLE,
        postId: {
          type: "string",
          description: "The question's id, from list_circle_questions.",
        },
        text: {
          type: "string",
          description: "The invented reply, up to 2,000 characters.",
        },
      },
      ["circleId", "postId", "text"],
      { twoStep: true },
      async (community, token, args) => {
        const store = discussion(community, args, args.postId);
        if ("content" in store) return store;
        if (!words(args.text, 2000)) return refused("invalid");
        const thread = await store.thread(
          token,
          args.circleId as string,
          args.postId as string,
        );
        if (thread.kind !== "ready") return unread(thread.kind);
        return {
          summary: {
            circleId: args.circleId,
            question: thread.value.root.body,
            reply: args.text,
            confirms: SHOWN_TO_PEERS,
          },
          bound: {
            circleId: args.circleId as string,
            postId: args.postId as string,
            key: randomUUID(),
            body: args.text,
          },
        };
      },
      async (community, token, { circleId, postId, key, body }) =>
        circleOutcome(
          await community.discussion!.post(
            token,
            circleId,
            key,
            body,
            true,
            postId,
          ),
          ({ id }) => ({ circleId, postId: id, questionId: postId }),
        ),
    ),
    define<{ circleId: string; postId: string }>(
      "withdraw_circle_post",
      "Withdraw my circle post",
      "Withdraw one of the student's own questions or replies, as Withdraw on Your retained circle contributions does. Its text is erased and can't be restored.",
      { circleId: CIRCLE, postId: POST },
      ["circleId", "postId"],
      { twoStep: true, erases: true },
      async (community, token, args) => {
        const store = discussion(community, args, args.postId);
        if ("content" in store) return store;
        // Only the post's owner gets its notice, so this is the ownership check.
        const notice = await store.moderationNotice(
          token,
          args.circleId as string,
          args.postId as string,
        );
        if (notice.kind !== "ready") return unread(notice.kind);
        if (notice.value.postState === "withdrawn")
          return data({
            changed: false,
            alreadyWithdrawn: true,
            postId: args.postId,
          });
        return {
          summary: {
            circleId: args.circleId,
            postId: args.postId,
            erases:
              "Withdrawing a contribution removes its text, which can't be restored. A content-free record stays in your private history.",
          },
          bound: {
            circleId: args.circleId as string,
            postId: args.postId as string,
          },
        };
      },
      async (community, token, { circleId, postId }) =>
        circleOutcome(
          await community.discussion!.withdraw(token, circleId, postId, true),
          () => ({ circleId, postId, withdrawn: true }),
        ),
    ),
    define<{ circleId: string; postId: string; key: string; category: string }>(
      "report_circle_post",
      "Report a circle post",
      "Report one question or reply the student can see in a circle, as Report this exact invented contribution does. The report is private and content-free, and promises no response or formal moderation.",
      {
        circleId: CIRCLE,
        postId: POST,
        category: {
          type: "string",
          description: "Why: privacy, conduct, off_topic or other.",
          enum: [...REPORT_CATEGORIES],
        },
      },
      ["circleId", "postId", "category"],
      { twoStep: false },
      async (community, _token, args) => {
        const store = discussion(community, args, args.postId);
        if ("content" in store) return store;
        if (!(REPORT_CATEGORIES as readonly unknown[]).includes(args.category))
          return refused("invalid");
        return {
          summary: {},
          bound: {
            circleId: args.circleId as string,
            postId: args.postId as string,
            key: randomUUID(),
            category: args.category as string,
          },
        };
      },
      async (community, token, { circleId, postId, key, category }) =>
        circleOutcome(
          await community.discussion!.report(
            token,
            circleId,
            postId,
            key,
            category as (typeof REPORT_CATEGORIES)[number],
          ),
          ({ id }) => ({ circleId, reportId: id }),
          "Nothing was changed: you already reported this post under another category. list_my_circle_reports shows it.",
        ),
    ),
    define<{
      circleId: string;
      postId: string;
      key: string;
      decisionRevision: number;
      reason: string;
    }>(
      "request_circle_post_review",
      "Ask for a hidden post to be reconsidered",
      "Request reconsideration of the latest decision that hid one of the student's own posts, as Request reconsideration of this decision does. It is not a promise of a response or an independent review.",
      {
        circleId: CIRCLE,
        postId: POST,
        reason: {
          type: "string",
          description: "Why: recheck_rule, missing_context or other.",
          enum: [...CIRCLE_APPEAL_REASONS],
        },
      },
      ["circleId", "postId", "reason"],
      { twoStep: true },
      async (community, token, args) => {
        const store = discussion(community, args, args.postId);
        if ("content" in store) return store;
        if (
          !(CIRCLE_APPEAL_REASONS as readonly unknown[]).includes(args.reason)
        )
          return refused("invalid");
        const page = await store.appeals(
          token,
          args.circleId as string,
          args.postId as string,
        );
        if (page.kind !== "ready") return unread(page.kind);
        if (!page.value.canRequest || page.value.decisionRevision === null)
          return says(
            "Nothing was changed: reconsideration can't be requested for this post now. It is offered for the latest decision that hid your own post while it stays shared in this circle.",
          );
        return {
          summary: {
            circleId: args.circleId,
            postId: args.postId,
            reason: args.reason,
            confirms:
              "A structured request is not a promise of response, independent review or qualified judgment. You may withdraw a pending request.",
          },
          bound: {
            circleId: args.circleId as string,
            postId: args.postId as string,
            key: randomUUID(),
            decisionRevision: page.value.decisionRevision,
            reason: args.reason as string,
          },
        };
      },
      async (community, token, bound) =>
        circleOutcome(
          await community.discussion!.requestAppeal(
            token,
            bound.circleId,
            bound.postId,
            bound.key,
            bound.decisionRevision,
            bound.reason,
            true,
          ),
          ({ id }) => ({ circleId: bound.circleId, requestId: id }),
        ),
    ),
    define<{ circleId: string; requestId: string }>(
      "withdraw_circle_post_review",
      "Withdraw a reconsideration request",
      "Withdraw one of the student's pending reconsideration requests, as its page does.",
      {
        circleId: CIRCLE,
        requestId: {
          type: "string",
          description: "The request's id, from list_my_circle_appeals.",
        },
      },
      ["circleId", "requestId"],
      { twoStep: true },
      async (community, token, args) => {
        const store = discussion(community, args, args.requestId);
        if ("content" in store) return store;
        const receipt = await store.appealReceipt(
          token,
          args.circleId as string,
          args.requestId as string,
        );
        if (receipt.kind !== "ready") return unread(receipt.kind);
        if (receipt.value.state !== "pending")
          return says(
            `Nothing was changed: this request is ${receipt.value.state}, not pending.`,
          );
        return {
          summary: {
            circleId: args.circleId,
            requestId: args.requestId,
            postId: receipt.value.postId,
            ends: "The pending request is withdrawn. Its content-free record stays in your private history.",
          },
          bound: {
            circleId: args.circleId as string,
            requestId: args.requestId as string,
          },
        };
      },
      async (community, token, { circleId, requestId }) =>
        circleOutcome(
          await community.discussion!.withdrawAppeal(
            token,
            circleId,
            requestId,
            true,
          ),
          () => ({ circleId, requestId, withdrawn: true }),
        ),
    ),
    define<{ eventId: string; version: number; operationId: string }>(
      "register_for_event",
      "Register for a practice event",
      "Save a practice registration for one sample event version, as Enroll on the event's registration page does. It is an invented-data registration, not a real appointment.",
      {
        eventId: {
          type: "string",
          description: "The event's id, from list_events.",
        },
        version: {
          type: "integer",
          description: "The event's version, from list_events.",
        },
      },
      ["eventId", "version"],
      { twoStep: true },
      async (community, token, args) => {
        if (!ref(args.eventId) || !whole(args.version, 1))
          return refused("invalid");
        if (!community.enrollments) return refused("not-set-up");
        const preview = await community.enrollments.preview(
          token,
          args.eventId,
          args.version,
        );
        if (!preview?.event.localRegistration) return says(NO_PRACTICE);
        if (preview.activeReceiptId)
          return data({
            changed: false,
            alreadyRegistered: true,
            registrationId: preview.activeReceiptId,
          });
        if (!preview.canEnroll)
          return says(
            "Nothing was changed: registration for this event version isn't open.",
          );
        return {
          summary: {
            eventId: args.eventId,
            version: args.version,
            title: preview.event.title,
            startsAt: preview.event.startsAt,
            endsAt: preview.event.endsAt,
            seatsRemaining: preview.remaining,
            confirms:
              "I want to save an invented-data registration; this is not a real appointment.",
          },
          bound: {
            eventId: args.eventId,
            version: args.version,
            operationId: randomUUID(),
          },
        };
      },
      async (community, token, { eventId, version, operationId }) => {
        const result = await community.enrollments!.enroll(
          token,
          eventId,
          version,
          operationId,
        );
        return "receiptId" in result
          ? ready({ registrationId: result.receiptId, eventId, version })
          : result.kind === "full"
            ? explained(
                "Nothing was changed: this practice registration is full. No seat was reserved.",
              )
            : result.kind === "conflict"
              ? { kind: "conflict" }
              : explained(
                  "Nothing was changed: new registration is unavailable.",
                );
      },
    ),
    define<{ registrationId: string }>(
      "withdraw_event_registration",
      "Withdraw an event registration",
      "Withdraw one of the student's practice registrations and release its seat, as Withdraw on the registration's page does.",
      {
        registrationId: {
          type: "string",
          description: "The registration's id, from list_event_registrations.",
        },
      },
      ["registrationId"],
      { twoStep: true },
      async (community, token, args) => {
        if (!ref(args.registrationId)) return refused("invalid");
        if (!community.enrollments) return refused("not-set-up");
        const receipt = await community.enrollments.receipt(
          token,
          args.registrationId,
        );
        if (!receipt) return says(NO_REGISTRATION);
        if (receipt.withdrawnAt)
          return data({
            changed: false,
            alreadyWithdrawn: true,
            registrationId: receipt.id,
          });
        return {
          summary: {
            registrationId: receipt.id,
            eventId: receipt.eventId,
            title: receipt.title,
            confirms:
              "Withdraw this exact sample registration and release its seat.",
          },
          bound: { registrationId: receipt.id },
        };
      },
      async (community, token, { registrationId }) =>
        (await community.enrollments!.withdraw(token, registrationId)) ===
        "unavailable"
          ? explained(NO_REGISTRATION)
          : ready({ registrationId, withdrawn: true }),
    ),
    define<{
      value: { title: string; body: string; sources: string };
      sample: boolean;
      workflow?: { id: string; version: number };
    }>(
      "save_contribution_draft",
      "Save a private contribution draft",
      'Save a new private draft on Contribute, as Save private draft does. It stays private until the student submits it. Pass `inventedOnly` as "yes" when the text uses only invented or sample information; a site that doesn\'t take ordinary contributions accepts only those. To propose an improvement to a workflow, give its id and current version.',
      {
        ...DRAFT,
        inventedOnly: {
          type: "string",
          description:
            '"yes" when the text uses only invented or sample information.',
          enum: ["yes"],
        },
        workflowId: {
          type: "string",
          description: "Optional: a workflow this improves.",
        },
        workflowVersion: {
          type: "integer",
          description: "That workflow's current version, with workflowId.",
        },
      },
      ["title", "text", "sources"],
      { twoStep: false },
      async (community, _token, args) => {
        const value = {
            title: args.title as string,
            body: args.text as string,
            sources: args.sources as string,
          },
          linked =
            args.workflowId !== undefined || args.workflowVersion !== undefined;
        if (
          !validProposal(value) ||
          (args.inventedOnly !== undefined && args.inventedOnly !== "yes") ||
          (linked && (!ref(args.workflowId) || !whole(args.workflowVersion, 1)))
        )
          return says(NOT_SAVED);
        if (!community.proposals) return refused("not-set-up");
        return {
          summary: {},
          bound: {
            value,
            sample: args.inventedOnly === "yes",
            ...(linked
              ? {
                  workflow: {
                    id: args.workflowId as string,
                    version: args.workflowVersion as number,
                  },
                }
              : {}),
          },
        };
      },
      async (community, token, { value, sample, workflow }) => {
        const id = await community.proposals!.createDraft(
          token,
          value,
          sample,
          workflow,
        );
        return id
          ? ready({ contributionId: id })
          : explained(
              "Nothing was saved: use sample information and complete every field. If this was a workflow improvement, read its current version first (get_workflow).",
            );
      },
    ),
    define<{
      id: string;
      value: { title: string; body: string; sources: string };
      revision: number;
    }>(
      "edit_contribution_draft",
      "Correct a contribution draft",
      "Save corrections to one of the student's drafts, or to one a reviewer asked changes on, as Save corrections does. Send all three fields and the `revision` get_my_contribution gave as `expectedRevision`. Rights are confirmed again when it is next submitted.",
      {
        contributionId: CONTRIBUTION,
        expectedRevision: {
          type: "integer",
          description: "The draft's `revision` as get_my_contribution gave it.",
        },
        ...DRAFT,
      },
      ["contributionId", "expectedRevision", "title", "text", "sources"],
      { twoStep: false },
      async (community, _token, args) => {
        const value = {
          title: args.title as string,
          body: args.text as string,
          sources: args.sources as string,
        };
        if (!ref(args.contributionId) || !whole(args.expectedRevision, 1))
          return refused("invalid");
        if (!validProposal(value)) return says(NOT_SAVED);
        if (!community.proposals) return refused("not-set-up");
        return {
          summary: {},
          bound: {
            id: args.contributionId,
            value,
            revision: args.expectedRevision,
          },
        };
      },
      async (community, token, { id, value, revision }) => {
        const result = await community.proposals!.editDraft(
          token,
          id,
          value,
          revision,
        );
        return result === "saved"
          ? ready({ contributionId: id })
          : result === "denied"
            ? explained(
                "Nothing was saved: only your own draft, or one with changes requested, can be corrected, and only while any workflow it improves is at the same version.",
              )
            : { kind: result };
      },
    ),
    define<{ id: string; revision: number }>(
      "submit_contribution",
      "Submit a contribution for review",
      "Submit one of the student's drafts to private moderation, as Submit to private moderation does. The student confirms their rights to the exact saved revision.",
      { contributionId: CONTRIBUTION },
      ["contributionId"],
      { twoStep: true },
      async (community, token, args) => {
        if (!ref(args.contributionId)) return refused("invalid");
        if (!community.proposals) return refused("not-set-up");
        const found = await community.proposals.preview(
          token,
          args.contributionId,
        );
        if (!found) return says(NO_CONTRIBUTION);
        if (found.state !== "draft" && found.state !== "changes_requested")
          return says(
            `Nothing was changed: this contribution is ${found.state.replaceAll("_", " ")}, so it can't be submitted.`,
          );
        return {
          summary: {
            contributionId: found.id,
            title: found.title,
            revision: found.revision,
            confirms: `I created this ${found.origin === "member" ? "contribution" : "sample"} or have the rights to submit it for private moderation. No public license is granted.`,
          },
          bound: { id: found.id, revision: found.revision },
        };
      },
      async (community, token, { id, revision }) => {
        const result = await community.proposals!.submit(
          token,
          id,
          true,
          revision,
        );
        return result === "submitted" || result === "replayed"
          ? ready({ contributionId: id, revision, state: "submitted" })
          : result === "conflict"
            ? { kind: "conflict" }
            : explained(
                "Nothing was submitted: check the contribution's current state (get_my_contribution).",
              );
      },
    ),
    define<{ id: string }>(
      "withdraw_contribution",
      "Withdraw a contribution",
      "Withdraw one of the student's contributions, as Withdraw and redact does. Its title, text and sources are erased and moderation stops.",
      { contributionId: CONTRIBUTION },
      ["contributionId"],
      { twoStep: true, erases: true },
      async (community, token, args) => {
        if (!ref(args.contributionId)) return refused("invalid");
        if (!community.proposals) return refused("not-set-up");
        const found = await community.proposals.preview(
          token,
          args.contributionId,
        );
        if (!found) return says(NO_CONTRIBUTION);
        if (found.state === "withdrawn")
          return data({
            changed: false,
            alreadyWithdrawn: true,
            contributionId: found.id,
          });
        return {
          summary: {
            contributionId: found.id,
            title: found.title,
            erases:
              "Remove the proposal text and stop moderation. The text can't be restored.",
          },
          bound: { id: found.id },
        };
      },
      async (community, token, { id }) =>
        (await community.proposals!.withdraw(token, id))
          ? ready({ contributionId: id, state: "withdrawn" })
          : explained(
              "Nothing was withdrawn: check the contribution's current state (get_my_contribution).",
            ),
    ),
    define<{
      operationId: string;
      proposalId: string;
      revision: number;
      attribution: string;
    }>(
      "share_contribution",
      "Share an accepted contribution with members",
      "Share the revision a reviewer accepted with signed-in members under an attribution the student chooses, as Share this accepted revision does. Members' agents can read it too.",
      {
        contributionId: CONTRIBUTION,
        attribution: {
          type: "string",
          description:
            "The display attribution members see, up to 80 characters.",
        },
      },
      ["contributionId", "attribution"],
      { twoStep: true },
      async (community, token, args) => {
        if (!ref(args.contributionId) || !words(args.attribution, 80))
          return refused("invalid");
        if (!community.publications) return says(SHARING_OFF);
        const owner = publication(
          await community.publications.owner(token, args.contributionId),
        );
        if ("content" in owner) return owner;
        const { receipt, source } = owner.value;
        if (receipt?.state === "published")
          return data({
            changed: false,
            alreadyShared: true,
            sharedContributionId: receipt.id,
          });
        if (receipt?.state !== "accepted")
          return says(
            "Nothing was changed: a contribution can be shared only after a reviewer has accepted that exact revision.",
          );
        return {
          summary: {
            contributionId: source.id,
            title: source.title,
            revision: receipt.revision,
            attribution: args.attribution,
            audience: "members",
            confirms:
              "I permit this platform to display this exact accepted revision and chosen attribution to signed-in members until I withdraw it. This does not grant external reuse rights.",
          },
          bound: {
            operationId: randomUUID(),
            proposalId: source.id,
            revision: receipt.revision,
            attribution: args.attribution,
          },
        };
      },
      async (community, token, bound) =>
        published(
          await community.publications!.publish(token, {
            ...bound,
            audience: "members",
            permissionVersion: DISPLAY_PERMISSION,
            confirmed: true,
          }),
          (receipt) => ({
            contributionId: bound.proposalId,
            sharedContributionId: receipt.id,
            state: receipt.state,
          }),
        ),
    ),
    define<{ id: string; revision: number }>(
      "unshare_contribution",
      "Stop sharing a contribution",
      "Withdraw display permission for a contribution the student shared with members, as its sharing page does. The private contribution is kept.",
      { contributionId: CONTRIBUTION },
      ["contributionId"],
      { twoStep: true },
      async (community, token, args) => {
        if (!ref(args.contributionId)) return refused("invalid");
        if (!community.publications) return says(SHARING_OFF);
        const owner = publication(
          await community.publications.owner(token, args.contributionId),
        );
        if ("content" in owner) return owner;
        const { receipt, source } = owner.value;
        if (receipt?.state !== "published")
          return says("Nothing was changed: this contribution isn't shared.");
        return {
          summary: {
            contributionId: source.id,
            title: source.title,
            revision: receipt.revision,
            confirms:
              "Withdraw display permission for this revision. Keep my private proposal.",
          },
          bound: { id: source.id, revision: receipt.revision },
        };
      },
      async (community, token, { id, revision }) =>
        published(
          await community.publications!.withdraw(token, id, revision),
          (receipt) => ({ contributionId: id, state: receipt.state }),
        ),
    ),
    define<{ id: string; version: number; note: string; revision: number }>(
      "save_workflow_note",
      "Save a private workflow note",
      "Save the student's private feedback note on a workflow's current version, as Save private feedback does. Only the student sees it. For a new note send `expectedRevision` 0; to replace one, the `revision` list_my_workflow_notes gave.",
      {
        ...WORKFLOW,
        note: {
          type: "string",
          description: "The note, 1 to 1,000 characters.",
        },
        expectedRevision: {
          type: "integer",
          description:
            "0 for a new note, or the note's `revision` from list_my_workflow_notes.",
        },
      },
      ["workflowId", "workflowVersion", "note", "expectedRevision"],
      { twoStep: false },
      async (community, _token, args) => {
        const note = parseWorkflowFeedback(args.note);
        if (
          !ref(args.workflowId) ||
          !whole(args.workflowVersion, 1) ||
          !whole(args.expectedRevision, 0) ||
          note === null
        )
          return refused("invalid");
        if (!community.workflowFeedback) return refused("not-set-up");
        return {
          summary: {},
          bound: {
            id: args.workflowId,
            version: args.workflowVersion,
            note,
            revision: args.expectedRevision,
          },
        };
      },
      async (community, token, { id, version, note, revision }) =>
        noted(
          await community.workflowFeedback!.save(
            token,
            id,
            version,
            note,
            revision,
          ),
          "saved",
        ),
    ),
    define<{ id: string; version: number; revision: number }>(
      "withdraw_workflow_note",
      "Withdraw a private workflow note",
      "Remove the student's private note on one workflow version, as Withdraw feedback does. The note is erased and can't be restored.",
      WORKFLOW,
      ["workflowId", "workflowVersion"],
      { twoStep: true, erases: true },
      async (community, token, args) => {
        if (!ref(args.workflowId) || !whole(args.workflowVersion, 1))
          return refused("invalid");
        if (!community.workflowFeedback) return refused("not-set-up");
        const notes = await community.workflowFeedback.list(token);
        if (!notes) return says(NO_NOTES);
        const found = notes.find(
          (note) =>
            note.workflowId === args.workflowId &&
            note.workflowVersion === args.workflowVersion,
        );
        if (!found)
          return says(
            "Nothing was changed: you have no note on that workflow version.",
          );
        return {
          summary: {
            workflowId: found.workflowId,
            workflowVersion: found.workflowVersion,
            note: found.note,
            erases: "The note is removed and can't be restored.",
          },
          bound: {
            id: found.workflowId,
            version: found.workflowVersion,
            revision: found.revision,
          },
        };
      },
      async (community, token, { id, version, revision }) =>
        noted(
          await community.workflowFeedback!.withdraw(
            token,
            id,
            version,
            revision,
          ),
          "withdrawn",
        ),
    ),
  ];
}
