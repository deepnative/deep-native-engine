import type {
  CircleDiscussionStore,
  CircleResult,
} from "./circle-discussion.ts";
import type { CircleStore } from "./circles.ts";
import type { EventEnrollmentStore } from "./event-enrollments.ts";
import {
  eventPreviewDetail,
  listEventPreviews,
  type EventPreview,
} from "./events.ts";
import type { ToolDescription, ToolResult } from "./mcp-protocol.ts";
import type * as Reads from "./mcp-tools.ts";
import type { MemberEventCatalog } from "./member-event-catalog.ts";
import type {
  PublicationReceipt,
  PublicationSource,
  PublicationStore,
} from "./proposal-publication.ts";
import type { ProposalStore } from "./proposals.ts";
import type { Store } from "./store.ts";
import type { WorkflowFeedbackStore } from "./workflow-feedback.ts";
import {
  retiredWorkflows,
  workflowBundle,
  workflowRegistry,
} from "./workflow-registry.ts";

/**
 * #962 (slice 16 of #915; owner, 8 December 2026): what a student's agent
 * reads on the community pages: circles and their discussion, events and
 * registrations, contributions, and workflows. Each tool calls the store
 * method its page calls with the value the stores find the key's owner by,
 * so membership, the per-circle sharing choice, ownership, the feature
 * switches and the mode are the stores' own checks. Other members appear
 * only as the pages show them: a circle pseudonym, or the attribution an
 * author chose. Nothing here changes a record.
 *
 * As with the other tool modules, the module that lists these hands in the
 * helpers they share, so this module loads none of them.
 */
export interface CommunityStores {
  members: Pick<Store, "session">;
  community?: {
    circles?: Pick<CircleStore, "list">;
    discussion?: Pick<
      CircleDiscussionStore,
      | "activity"
      | "choice"
      | "list"
      | "thread"
      | "owned"
      | "reports"
      | "reportReceipt"
      | "reportDisposition"
      | "reportModerationNotice"
      | "moderationNotice"
      | "appeals"
      | "appealHistory"
    >;
    /** The site's switch for circle discussion. */
    discussionEnabled?: boolean;
    events?: Pick<MemberEventCatalog, "list" | "find">;
    enrollments?: Pick<
      EventEnrollmentStore,
      "cancellations" | "preview" | "receipt" | "history"
    >;
    /** The site's switch for practice registration. */
    eventRegistration?: boolean;
    proposals?: Pick<ProposalStore, "owned" | "preview">;
    publications?: Pick<PublicationStore, "owner" | "list" | "detail">;
    /** Tests point the library at a fixture release. */
    workflowRoot?: URL;
    workflowFeedback?: Pick<WorkflowFeedbackStore, "list">;
  };
}
export type CommunityKit = Pick<
  typeof Reads,
  "data" | "exactly" | "refused" | "READ_ONLY"
>;
type Args = Record<string, unknown>;
type Shape = Parameters<CommunityKit["exactly"]>[1];
interface ReadTool extends ToolDescription {
  run(stores: CommunityStores, token: string, args: Args): Promise<ToolResult>;
}

const says = (text: string): ToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});
/** Dates as text, so the text and the structured answer are the same value. */
const plain = <T>(value: T) =>
  JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
/** A store's ready answer has to be used before its own deadline. */
const current = (result: { deadline: number }) =>
  Number.isFinite(result.deadline) && performance.now() < result.deadline;
/** The longest reference any of these pages takes. */
const REFERENCE_MAX = 100;

const NO_CIRCLE =
  "Nothing was returned. Either you haven't joined this circle, you haven't enabled sharing for it (Choose circle sharing on the circle's page), that reference isn't one of yours, or circle discussion is switched off on this site.";
const NO_EVENT =
  "This exact event version is not available. list_events gives the current sample events.";
const NO_REGISTRATION = "This registration is unavailable to this account.";
const NO_CONTRIBUTION = "Only your own contribution can be opened.";
const NO_SHARED =
  "This shared contribution is unavailable. It may have been unshared or withdrawn.";
const NO_WORKFLOW =
  "This workflow does not exist or is not currently available.";
const OLD_WORKFLOW =
  "The requested workflow version is unavailable here. list_workflows gives the current version.";

const CIRCLE = {
  type: "string",
  description: "The circle's id, from list_circles.",
};
const CURSOR = {
  type: "string",
  description: "`nextCursor` from the previous page of the same list.",
};

/** What a student's key reads on the community pages. */
export function communityReads({
  data,
  exactly,
  refused,
  READ_ONLY,
}: CommunityKit): ReadTool[] {
  const circleRefusal = (kind: string) =>
    kind === "denied"
      ? says(NO_CIRCLE)
      : refused(kind as "invalid" | "conflict" | "limit");
  const circleRead = <T>(
    result: CircleResult<T>,
    shape: (value: T) => unknown,
  ) =>
    result.kind === "ready"
      ? data(plain(shape(result.value)))
      : circleRefusal(result.kind);
  /** Every text argument short and not empty, and the required ones given. */
  const valid = (args: Args, shape: Shape, required: string[]) =>
    exactly(args, shape) &&
    required.every((key) => args[key] !== undefined) &&
    Object.values(args).every(
      (value) =>
        typeof value !== "string" ||
        (value.length > 0 && value.length <= REFERENCE_MAX),
    );
  const tool = (
    name: string,
    title: string,
    description: string,
    properties: Record<string, { type: string; description: string }>,
    required: string[],
    run: (
      community: NonNullable<CommunityStores["community"]>,
      token: string,
      args: Record<string, string | undefined>,
      stores: CommunityStores,
    ) => Promise<ToolResult>,
  ): ReadTool => ({
    name,
    title,
    description,
    inputSchema: {
      type: "object",
      properties,
      ...(required.length ? { required } : {}),
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    run: async (stores, token, args) =>
      valid(
        args,
        Object.fromEntries(
          Object.entries(properties).map(([key, value]) => [key, value.type]),
        ) as Shape,
        required,
      )
        ? // A store that fails is unavailable, never a crash or a stack trace.
          run(
            stores.community ?? {},
            token,
            args as Record<string, string | undefined>,
            stores,
          ).catch(() => refused("unavailable"))
        : refused("invalid"),
  });
  const event = (item: EventPreview, registration: boolean) => ({
    eventId: item.id,
    version: item.version,
    title: item.title,
    description: item.description,
    agenda: item.agenda,
    startsAt: item.startsAt,
    endsAt: item.endsAt,
    goals: item.goals,
    domainTags: item.domainTags,
    itRoles: item.itRoles,
    practiceRegistration: registration && item.localRegistration === true,
  });
  /** A shared contribution as its page shows it: no author reference. */
  const shared = (item: {
    receipt: PublicationReceipt;
    source: PublicationSource;
  }) => ({
    sharedId: item.receipt.id,
    title: item.source.title,
    text: item.source.body,
    sources: item.source.sources,
    attribution: item.receipt.attribution,
    revision: item.receipt.revision,
    sharedAt: item.receipt.publishedAt,
    originallySample: item.source.origin === "sample",
  });

  return [
    tool(
      "list_circles",
      "Circles",
      "The practice circles, as the Circles page lists them: each circle's title, description, seats remaining and whether the student has joined it, and for a joined circle the number of the student's questions and the replies to them. No other member is named.",
      {},
      [],
      async ({ circles, discussion, discussionEnabled }, token) => {
        if (!circles) return refused("not-set-up");
        const items = await circles.list(token);
        if (!items) return refused("denied");
        const activities = discussionEnabled === true ? discussion : undefined;
        return data(
          plain({
            discussionEnabled: activities !== undefined,
            circles: await Promise.all(
              items.map(async (circle) => {
                // As the page: a circle whose activity can't be read shows none.
                const activity =
                  activities && circle.joined
                    ? await activities
                        .activity(token, circle.id)
                        .catch(() => undefined)
                    : undefined;
                return {
                  circleId: circle.id,
                  title: circle.title,
                  goal: circle.goal,
                  description: circle.description,
                  capacity: circle.capacity,
                  seatsRemaining: circle.seatsRemaining,
                  joined: circle.joined,
                  myActivity:
                    activity?.kind === "ready" ? activity.value : null,
                };
              }),
            ),
          }),
        );
      },
    ),
    tool(
      "get_circle_sharing_choice",
      "Circle sharing choice",
      "Whether the student has enabled sharing in one circle they joined, as Choose circle sharing shows. Reading or posting in a circle's discussion needs an active choice; joining alone does not give it.",
      { circleId: CIRCLE },
      ["circleId"],
      async ({ discussion }, token, { circleId }) =>
        discussion
          ? circleRead(await discussion.choice(token, circleId!), (choice) => ({
              circleId,
              sharingEnabled: choice.active,
              membershipGeneration: choice.generation,
            }))
          : refused("not-set-up"),
    ),
    tool(
      "list_circle_questions",
      "Circle questions",
      "One page of 20 questions in a circle the student joined and enabled sharing in, as the circle's discussion page lists them. Other members appear only under a circle pseudonym, never a name.",
      { circleId: CIRCLE, cursor: CURSOR },
      ["circleId"],
      async ({ discussion }, token, { circleId, cursor }) =>
        discussion
          ? circleRead(
              await discussion.list(token, circleId!, cursor),
              (page) => ({
                questions: page.items,
                nextCursor: page.nextCursor,
              }),
            )
          : refused("not-set-up"),
    ),
    tool(
      "get_circle_thread",
      "Circle question and replies",
      "One question in a circle with a page of 20 of its replies, as its thread page shows. Other members appear only under a circle pseudonym. A hidden or withdrawn post has no text.",
      {
        circleId: CIRCLE,
        postId: {
          type: "string",
          description: "The question's id, from list_circle_questions.",
        },
        cursor: CURSOR,
      },
      ["circleId", "postId"],
      async ({ discussion }, token, { circleId, postId, cursor }) =>
        discussion
          ? circleRead(
              await discussion.thread(token, circleId!, postId!, cursor),
              (thread) => ({
                question: thread.root,
                replies: thread.replies.items,
                nextCursor: thread.replies.nextCursor,
              }),
            )
          : refused("not-set-up"),
    ),
    tool(
      "list_my_circle_posts",
      "My circle contributions",
      "One page of the student's own questions and replies in a circle, including hidden and withdrawn ones, as Your retained circle contributions lists them.",
      { circleId: CIRCLE, cursor: CURSOR },
      ["circleId"],
      async ({ discussion }, token, { circleId, cursor }) =>
        discussion
          ? circleRead(
              await discussion.owned(token, circleId!, cursor),
              (page) => ({ posts: page.items, nextCursor: page.nextCursor }),
            )
          : refused("not-set-up"),
    ),
    tool(
      "list_my_circle_reports",
      "My circle reports",
      "One page of the reports the student made about posts in a circle, as Your private sample reports lists them: category, date and whether the reported post is still shown. The reported text and its author are not included.",
      { circleId: CIRCLE, cursor: CURSOR },
      ["circleId"],
      async ({ discussion }, token, { circleId, cursor }) =>
        discussion
          ? circleRead(
              await discussion.reports(token, circleId!, cursor),
              (page) => ({
                reports: page.items.map(({ id, ...rest }) => ({
                  reportId: id,
                  ...rest,
                })),
                nextCursor: page.nextCursor,
              }),
            )
          : refused("not-set-up"),
    ),
    tool(
      "get_my_circle_report",
      "One of my circle reports",
      "One report the student made, with what happened to it and the decision notice, as the report's receipt, What happened to your report and decision notice pages show. No staff member or other member is identified.",
      {
        circleId: CIRCLE,
        reportId: {
          type: "string",
          description: "The report's id, from list_my_circle_reports.",
        },
      },
      ["circleId", "reportId"],
      async ({ discussion }, token, { circleId, reportId }) => {
        if (!discussion) return refused("not-set-up");
        const receipt = await discussion.reportReceipt(
          token,
          circleId!,
          reportId!,
        );
        if (receipt.kind !== "ready") return circleRefusal(receipt.kind);
        const [disposition, notice] = await Promise.all([
          discussion.reportDisposition(token, circleId!, reportId!),
          discussion.reportModerationNotice(token, circleId!, reportId!),
        ]);
        const { id, ...report } = receipt.value;
        return data(
          plain({
            reportId: id,
            ...report,
            disposition:
              disposition.kind === "ready"
                ? {
                    disposition: disposition.value.disposition,
                    revision: disposition.value.revision,
                    history: disposition.value.history,
                  }
                : null,
            decision: notice.kind === "ready" ? notice.value.decision : null,
          }),
        );
      },
    ),
    tool(
      "get_my_circle_post_decision",
      "Decision on one of my circle posts",
      "The moderation decision on one of the student's own posts and the student's reconsideration requests about it, as Your private moderation decision notice and Request reconsideration of this decision show. No staff member is identified.",
      {
        circleId: CIRCLE,
        postId: {
          type: "string",
          description:
            "The student's own post's id, from list_my_circle_posts.",
        },
      },
      ["circleId", "postId"],
      async ({ discussion }, token, { circleId, postId }) => {
        if (!discussion) return refused("not-set-up");
        const notice = await discussion.moderationNotice(
          token,
          circleId!,
          postId!,
        );
        if (notice.kind !== "ready") return circleRefusal(notice.kind);
        const appeals = await discussion.appeals(token, circleId!, postId!);
        return data(
          plain({
            postId,
            postState: notice.value.postState,
            postRevision: notice.value.postRevision,
            decision: notice.value.decision,
            reconsideration:
              appeals.kind === "ready"
                ? {
                    canRequest: appeals.value.canRequest,
                    decisionRevision: appeals.value.decisionRevision,
                    requests: appeals.value.items,
                  }
                : null,
          }),
        );
      },
    ),
    tool(
      "list_my_circle_appeals",
      "My reconsideration requests",
      "Every reconsideration request the student made in a circle and how each ended, as the download on the reconsideration pages gives them.",
      { circleId: CIRCLE },
      ["circleId"],
      async ({ discussion }, token, { circleId }) =>
        discussion
          ? circleRead(
              await discussion.appealHistory(token, circleId!),
              (history) => ({ circleId, requests: history.items }),
            )
          : refused("not-set-up"),
    ),
    tool(
      "list_events",
      "Events",
      "The current sample events that match the student's learning profile, soonest first, as the Events page lists them, with any cancellation. Set allTopics to list every current event. These are sample events on a demonstration site.",
      {
        allTopics: {
          type: "boolean",
          description: "List every current event, not only matching ones.",
        },
      },
      [],
      async ({ events, enrollments, eventRegistration }, token, args, all) => {
        const session = await all.members.session(token);
        if (session.kind !== "active") return refused("denied");
        const catalog = events ? await events.list(token) : undefined;
        if (catalog && (catalog.kind !== "ready" || !current(catalog)))
          return refused("unavailable");
        const {
          goal,
          domainTags = [],
          itRoles = [],
          timezone = null,
        } = session.learner;
        const items = listEventPreviews(
          { goal, domainTags, itRoles },
          {
            allTopics: (args.allTopics as unknown) === true,
            ...(catalog ? { catalog: catalog.value } : {}),
          },
        );
        const cancellations = enrollments
          ? await enrollments.cancellations(
              token,
              items.map((item) => ({
                eventId: item.id,
                eventVersion: item.version,
              })),
            )
          : [];
        if (!cancellations) return refused("unavailable");
        return data(
          plain({
            timezone,
            events: items.map((item) => ({
              ...event(item, eventRegistration === true),
              cancelledAt:
                cancellations.find(
                  (c) =>
                    c.eventId === item.id && c.eventVersion === item.version,
                )?.cancelledAt ?? null,
            })),
          }),
        );
      },
    ),
    tool(
      "get_event",
      "One event",
      "One exact version of a sample event, as its page shows: whether it is current, past, retired or replaced, its agenda and times, any cancellation, and, where practice registration is offered, whether registration is open for this event, the seats remaining and the student's own registration.",
      {
        eventId: {
          type: "string",
          description: "The event's id, from list_events.",
        },
        version: { type: "integer", description: "The event's version." },
      },
      ["eventId", "version"],
      async ({ events, enrollments, eventRegistration }, token, args) => {
        const eventId = args.eventId!,
          version = args.version as unknown as number;
        if (version < 1) return refused("invalid");
        const found = events
          ? await events.find(token, eventId, version)
          : undefined;
        if (
          found &&
          found.kind !== "invalid" &&
          (found.kind !== "ready" || !current(found))
        )
          return refused("unavailable");
        const detail = eventPreviewDetail(
          eventId,
          version,
          new Date(),
          found && (found.kind === "ready" && found.value ? [found.value] : []),
        );
        if (detail.status === "missing") return says(NO_EVENT);
        const cancellations = enrollments
          ? await enrollments.cancellations(token, [
              { eventId, eventVersion: version },
            ])
          : [];
        if (!cancellations) return refused("unavailable");
        const preview =
          enrollments &&
          eventRegistration === true &&
          detail.event.localRegistration === true
            ? await enrollments.preview(token, eventId, version)
            : null;
        return data(
          plain({
            status: detail.status,
            ...event(detail.event, eventRegistration === true),
            cancelledAt: cancellations[0]?.cancelledAt ?? null,
            registration: preview && {
              registrationOpen: preview.canEnroll,
              seatsRemaining: preview.remaining,
              myRegistrationId: preview.activeReceiptId,
            },
          }),
        );
      },
    ),
    tool(
      "list_event_registrations",
      "My event registrations",
      "One page of 20 of the student's own practice registrations, as Registration history lists them, including withdrawn ones and ones whose event was cancelled.",
      {
        after: {
          type: "string",
          description: "`nextCursor` from the previous page.",
        },
      },
      [],
      async ({ enrollments }, token, { after }) => {
        if (!enrollments) return refused("not-set-up");
        const history = await enrollments.history(token, after);
        if (!history) return says(NO_REGISTRATION);
        return data(
          plain({
            registrations: history.items.map(({ id, ...rest }) => ({
              registrationId: id,
              ...rest,
            })),
            nextCursor: history.nextCursor,
          }),
        );
      },
    ),
    tool(
      "get_event_registration",
      "One of my event registrations",
      "One of the student's own practice registrations, as its receipt page shows: the event, its times, and when it was made, withdrawn or cancelled.",
      {
        registrationId: {
          type: "string",
          description: "The registration's id, from list_event_registrations.",
        },
      },
      ["registrationId"],
      async ({ enrollments }, token, { registrationId }) => {
        if (!enrollments) return refused("not-set-up");
        const receipt = await enrollments.receipt(token, registrationId!);
        if (!receipt) return says(NO_REGISTRATION);
        const { id, ...rest } = receipt;
        return data(plain({ registrationId: id, ...rest }));
      },
    ),
    tool(
      "list_my_contributions",
      "My contributions",
      "The student's own contribution drafts and submissions, newest first, as the Contribute page lists them: title, state, revision and dates. get_my_contribution gives one in full.",
      {},
      [],
      async ({ proposals }, token) => {
        if (!proposals) return refused("not-set-up");
        const owned = await proposals.owned(token);
        if (!owned) return refused("denied");
        return data(
          plain({
            contributions: owned.map((item) => ({
              contributionId: item.id,
              title: item.title,
              state: item.state,
              revision: item.revision,
              origin: item.origin ?? "sample",
              workflowId: item.workflowId ?? null,
              workflowVersion: item.workflowVersion ?? null,
              createdAt: item.createdAt,
              submittedAt: item.submittedAt,
            })),
          }),
        );
      },
    ),
    tool(
      "get_my_contribution",
      "One of my contributions",
      "One of the student's own contributions in full, as its private preview shows: title, text, sources, state, revision, any feedback asking for changes, the rights confirmation, and whether it has been accepted or shared with members.",
      {
        contributionId: {
          type: "string",
          description: "The contribution's id, from list_my_contributions.",
        },
      },
      ["contributionId"],
      async ({ proposals, publications }, token, { contributionId }) => {
        if (!proposals) return refused("not-set-up");
        const own = await proposals.preview(token, contributionId!);
        if (!own) return says(NO_CONTRIBUTION);
        const owner = await publications?.owner(token, contributionId!);
        const receipt =
          owner?.kind === "ready" && current(owner)
            ? owner.value.receipt
            : null;
        const { id, body, workflowId, workflowVersion, origin, ...rest } = own;
        return data(
          plain({
            contributionId: id,
            text: body,
            // The feedback names no staff member, as the page names none.
            ...rest,
            origin: origin ?? "sample",
            workflowId: workflowId ?? null,
            workflowVersion: workflowVersion ?? null,
            sharing: receipt && {
              sharedId: receipt.state === "published" ? receipt.id : null,
              state: receipt.state,
              revision: receipt.revision,
              attribution: receipt.attribution,
              acceptedAt: receipt.acceptedAt,
              sharedAt: receipt.publishedAt,
              unsharedAt: receipt.withdrawnAt,
            },
          }),
        );
      },
    ),
    tool(
      "list_shared_contributions",
      "Contributions shared with members",
      "One page of 20 contributions members have shared, newest first, as the Contributions page lists them: title, text, sources and the attribution each author chose. No author's account is identified.",
      {
        before: {
          type: "string",
          description: "`older` from the previous page.",
        },
      },
      [],
      async ({ publications }, token, { before }) => {
        if (!publications) return refused("not-set-up");
        const listed = await publications.list(token, before);
        if (listed.kind === "disabled") return refused("not-set-up");
        if (listed.kind !== "ready") return refused(listed.kind);
        if (!current(listed)) return refused("unavailable");
        return data(
          plain({
            contributions: listed.value.items.map(shared),
            older: listed.value.older,
          }),
        );
      },
    ),
    tool(
      "get_shared_contribution",
      "One shared contribution",
      "One contribution a member has shared, as its page shows: title, text, sources and the attribution its author chose. The author's account is not identified.",
      {
        sharedId: {
          type: "string",
          description:
            "The shared contribution's id, from list_shared_contributions.",
        },
      },
      ["sharedId"],
      async ({ publications }, token, { sharedId }) => {
        if (!publications) return refused("not-set-up");
        const found = await publications.detail(token, sharedId!);
        if (found.kind === "denied") return says(NO_SHARED);
        if (found.kind === "disabled") return refused("not-set-up");
        if (found.kind !== "ready") return refused(found.kind);
        if (!current(found)) return refused("unavailable");
        return data(plain(shared(found.value)));
      },
    ),
    tool(
      "list_workflows",
      "Workflows",
      "The workflow library, as the Workflows page lists it: each current workflow's title, version, goal, who it suits, cost and review state, and the retired ones. `search` narrows by title, goal or background.",
      {
        search: {
          type: "string",
          description: "Words to look for, at most 100 characters.",
        },
      },
      [],
      async ({ workflowRoot }, _token, { search }) => {
        const [items, retired] = await Promise.all([
          workflowRegistry(search, workflowRoot),
          retiredWorkflows(workflowRoot),
        ]);
        return data({
          workflows: items.map((item) => ({
            workflowId: item.id,
            title: item.title,
            version: item.version,
            goal: item.goal,
            backgrounds: item.backgrounds,
            prerequisites: item.prerequisites,
            estimatedCost: item.estimatedCost,
            readiness: item.readiness,
            verification: item.verification,
            nextReviewDate: item.nextReviewDate,
          })),
          retired: retired.map(({ id, ...rest }) => ({
            workflowId: id,
            ...rest,
          })),
        });
      },
    ),
    tool(
      "get_workflow",
      "One workflow",
      "One current workflow in full, as its page and its download give it: goal, setup, permissions, cost, limitations, review dates, the text and the downloadable Markdown. Pass `version` to be told when that version is no longer the current one.",
      {
        workflowId: {
          type: "string",
          description: "The workflow's id, from list_workflows.",
        },
        version: {
          type: "integer",
          description: "The version expected, from list_workflows.",
        },
      },
      ["workflowId"],
      async ({ workflowRoot }, _token, args) => {
        const item = await workflowBundle(args.workflowId!, workflowRoot);
        if (!item) return says(NO_WORKFLOW);
        if (args.version !== undefined && Number(args.version) !== item.version)
          return says(OLD_WORKFLOW);
        const { id, download, ...rest } = item;
        return data({
          workflowId: id,
          ...rest,
          downloadName: `${id}-v${item.version}.md`,
          download,
        });
      },
    ),
    tool(
      "list_my_workflow_notes",
      "My workflow feedback notes",
      "The student's own private feedback notes on workflows, as each workflow's feedback page shows them: the workflow and version, the note, its revision and dates. `workflowId` narrows to one workflow.",
      {
        workflowId: {
          type: "string",
          description: "Only notes on this workflow.",
        },
      },
      [],
      async ({ workflowFeedback }, token, { workflowId }) => {
        if (!workflowFeedback) return refused("not-set-up");
        const notes = await workflowFeedback.list(token);
        if (!notes) return refused("denied");
        return data(
          plain({
            notes: notes.filter(
              (note) =>
                workflowId === undefined || note.workflowId === workflowId,
            ),
          }),
        );
      },
    ),
  ];
}
