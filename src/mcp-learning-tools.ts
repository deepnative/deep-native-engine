import type { AssignmentReadinessStore } from "./assignment-readiness.ts";
import type { AttemptStore } from "./attempts.ts";
import type { CareerStore } from "./career.ts";
import type { CatalogStore, ContentVersion } from "./catalog.ts";
import type { LocalAiConsentStore } from "./local-ai-consent.ts";
import type { ToolDescription, ToolResult } from "./mcp-protocol.ts";
import type * as Reads from "./mcp-tools.ts";
import type { PracticeSessionStore } from "./practice-sessions.ts";
import type { PracticeStore } from "./practice.ts";
import type { Store } from "./store.ts";
import type { UsefulnessStore } from "./usefulness.ts";

/**
 * #967 (slice 18 of #915; owner, 8 December 2026): what a student's agent
 * reads on the older learning pages: private activity, the library, practice
 * notes and sessions, assignment attempts and readiness, milestones, the
 * career plan and simulation permissions. Each tool calls the store method
 * its page calls with the value the stores find the key's owner by.
 *
 * Nothing here changes a record. The library item page records that the
 * member opened a lesson, and that record is how it decides the member may
 * read it; this module never writes it, so a lesson's text is returned only
 * for a version the member has already opened.
 */
export interface LearningStores {
  members: Pick<Store, "session">;
  learning?: {
    activity: Pick<
      Store,
      | "lessonActivities"
      | "withExerciseRead"
      | "assignmentChoice"
      | "milestones"
    >;
    catalog: Pick<CatalogStore, "search" | "published">;
    usefulness: Pick<UsefulnessStore, "list">;
    practice: Pick<PracticeStore, "history">;
    practiceSessions: Pick<PracticeSessionStore, "history" | "detail">;
    attempts: Pick<AttemptStore, "list" | "detail">;
    readiness: Pick<AssignmentReadinessStore, "list">;
    career: Pick<CareerStore, "snapshot">;
    simulations: Pick<LocalAiConsentStore, "list">;
  };
}
export type LearningKit = Pick<
  typeof Reads,
  "data" | "exactly" | "refused" | "READ_ONLY"
>;
type Args = Record<string, unknown>;
type Learning = NonNullable<LearningStores["learning"]>;
interface ReadTool extends ToolDescription {
  run(stores: LearningStores, token: string, args: Args): Promise<ToolResult>;
}

const says = (text: string): ToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});
/** Dates as text, so the text and the structured answer are the same value. */
const plain = <T>(value: T) =>
  JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
const REFERENCE_MAX = 100;

const NO_ACCOUNT =
  "Nothing was returned: this account's learning records are unavailable right now. Its owner may need to sign in again.";
const NO_ITEM = "Only published versions appear in the learning library.";
const NOT_OPENED =
  "This lesson's text isn't returned because you haven't opened this version yet. Open it in the library first; reading it here doesn't record that you opened it.";
const NO_ATTEMPT = "Only one of your own saved attempts can be read.";
const NO_SESSION = "No practice session of yours has that reference.";

/** A library item as the library list shows it. */
const listed = (item: ContentVersion) => ({
  contentId: item.id,
  version: item.version,
  kind: item.kind,
  title: item.title,
  goals: item.goals,
  backgrounds: item.backgrounds,
  domains: item.domains,
  prerequisites: item.prerequisites,
});

/** What a student's key reads on the older learning pages. */
export function learningReads({
  data,
  exactly,
  refused,
  READ_ONLY,
}: LearningKit): ReadTool[] {
  const tool = (
    name: string,
    title: string,
    description: string,
    properties: Record<string, { type: string; description: string }>,
    required: string[],
    run: (
      learning: Learning,
      token: string,
      args: Record<string, string | undefined>,
      stores: LearningStores,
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
    run: async (stores, token, args) => {
      if (
        !exactly(
          args,
          Object.fromEntries(
            Object.keys(properties).map((key) => [key, "string"]),
          ),
        ) ||
        !required.every((key) => args[key] !== undefined) ||
        !Object.values(args).every(
          (value) =>
            (value as string).length > 0 &&
            (value as string).length <= REFERENCE_MAX,
        )
      )
        return refused("invalid");
      if (!stores.learning) return refused("not-set-up");
      try {
        return await run(
          stores.learning,
          token,
          args as Record<string, string | undefined>,
          stores,
        );
      } catch {
        return refused("unavailable");
      }
    },
  });
  /** The catalog takes no session value, so the key's owner is checked here. */
  const member = async (stores: LearningStores, token: string) => {
    const session = await stores.members.session(token);
    return session.kind === "active" ? session.learner : null;
  };

  return [
    tool(
      "get_learning_progress",
      "My private learning activity",
      "The student's private activity, as Private activity shows it: library lessons they opened, started and self-assessed, their starter exercise records, their assignment attempts, and their usefulness answers. Self-assessment is the student's own mark, not a grade.",
      {},
      [],
      async (learning, token) => {
        const [lessons, attempts, usefulness] = await Promise.all([
          learning.activity.lessonActivities(token),
          learning.attempts.list(token),
          learning.usefulness.list(token),
        ]);
        const exercises = await learning.activity.withExerciseRead(
          token,
          (rows) => rows,
        );
        if (attempts === null || exercises === null) return says(NO_ACCOUNT);
        return data(
          plain({
            lessons,
            starterExercise: exercises,
            attempts,
            usefulness,
          }),
        );
      },
    ),
    tool(
      "search_library",
      "Search the learning library",
      "Published lessons, assignments and other items in the learning library, as the Library page lists them, with which lessons the student has opened. Every filter is optional. Text is returned by get_library_item.",
      {
        q: { type: "string", description: "Words to look for." },
        goal: {
          type: "string",
          description: "A learning goal: everyday, work or build.",
        },
        background: { type: "string", description: "A starting point." },
        domain: { type: "string", description: "A subject area." },
      },
      [],
      async (learning, token, args, stores) => {
        if (!(await member(stores, token))) return says(NO_ACCOUNT);
        const [items, activity] = await Promise.all([
          learning.catalog.search({
            q: args.q ?? "",
            goal: args.goal,
            background: args.background,
            domain: args.domain,
          }),
          learning.activity.lessonActivities(token),
        ]);
        return data(
          plain({
            items: items.map((item) => ({
              ...listed(item),
              opened: activity.some(
                (entry) =>
                  entry.contentId === item.id &&
                  entry.contentVersion === item.version,
              ),
            })),
          }),
        );
      },
    ),
    tool(
      "get_library_item",
      "A library item",
      "One published library item with its text, sources and rights notes, as its Library page shows it. A lesson's text is returned only for a version the student has already opened in the library; this tool never records an opening.",
      {
        contentId: {
          type: "string",
          description: "The item's id, from search_library.",
        },
      },
      ["contentId"],
      async (learning, token, args, stores) => {
        if (!(await member(stores, token))) return says(NO_ACCOUNT);
        const item = await learning.catalog.published(args.contentId!);
        if (!item) return says(NO_ITEM);
        const activity =
          item.kind === "lesson"
            ? (await learning.activity.lessonActivities(token)).find(
                (entry) =>
                  entry.contentId === item.id &&
                  entry.contentVersion === item.version &&
                  entry.available,
              )
            : undefined;
        if (item.kind === "lesson" && !activity) return says(NOT_OPENED);
        return data(
          plain({
            ...listed(item),
            text: item.body,
            owner: item.owner,
            sources: item.sources,
            rights: item.rights,
            rubric: item.rubric,
            rubricVersion: item.rubricVersion,
            activity: activity ?? null,
          }),
        );
      },
    ),
    tool(
      "list_practice_notes",
      "My private practice notes",
      "The student's private practice notes, one per lesson version, as Private practice lists them. A withdrawn note has no text.",
      {},
      [],
      async (learning, token) =>
        data(plain({ notes: await learning.practice.history(token) })),
    ),
    tool(
      "list_practice_sessions",
      "My practice sessions",
      "The student's practice sessions, newest first, as Practice sessions lists them. Pass `nextCursor` back as `after` to read on.",
      {
        after: {
          type: "string",
          description: "`nextCursor` from the previous page.",
        },
      },
      [],
      async (learning, token, args) => {
        const page = await learning.practiceSessions.history(token, args.after);
        if (!page)
          return says(
            "Nothing was returned: that page of practice sessions is unavailable. Start again without `after`.",
          );
        return data(
          plain({ sessions: page.items, nextCursor: page.nextCursor }),
        );
      },
    ),
    tool(
      "get_practice_session",
      "A practice session",
      "One of the student's practice sessions with its prompt and saved exchanges: each response, the comparison text the site generated from a fixed template, and any simulated AI suggestion. A withdrawn session has no exchanges.",
      {
        sessionId: {
          type: "string",
          description: "The session's id, from list_practice_sessions.",
        },
      },
      ["sessionId"],
      async (learning, token, args) => {
        const session = await learning.practiceSessions.detail(
          token,
          args.sessionId!,
        );
        return session ? data(plain(session)) : says(NO_SESSION);
      },
    ),
    tool(
      "list_assignment_attempts",
      "My assignment attempts",
      "The student's private assignment attempts, as Assignment attempts lists them, without their text. A submission is a private saved version; it goes to no reviewer.",
      {},
      [],
      async (learning, token) => {
        const attempts = await learning.attempts.list(token);
        return attempts ? data(plain({ attempts })) : says(NO_ACCOUNT);
      },
    ),
    tool(
      "get_assignment_attempt",
      "An assignment attempt",
      "One of the student's assignment attempts: the brief and rubric, the current draft, each submitted version and the student's own reflection on it.",
      {
        attemptId: {
          type: "string",
          description: "The attempt's id, from list_assignment_attempts.",
        },
      },
      ["attemptId"],
      async (learning, token, args) => {
        const attempt = await learning.attempts.detail(token, args.attemptId!);
        return attempt ? data(plain(attempt)) : says(NO_ATTEMPT);
      },
    ),
    tool(
      "list_assignment_readiness",
      "Which assignments I'm ready for",
      "Each published assignment for the student's direction, whether they are ready for it and what each requirement still needs, as the learning path and its readiness pages explain it, with the assignment the student has chosen.",
      {},
      [],
      async (learning, token, _args, stores) => {
        const learner = await member(stores, token);
        const assignments = await learning.readiness.list(token);
        if (!learner || !assignments) return says(NO_ACCOUNT);
        return data(
          plain({
            assignments,
            chosen: await learning.activity.assignmentChoice(learner.id),
          }),
        );
      },
    ),
    tool(
      "list_milestones",
      "My goals and milestones",
      "The student's private goals and milestones, as Milestones lists them. Completion is self-reported, and a reminder date is only stored: no reminder is sent.",
      {},
      [],
      async (learning, token) => {
        const milestones = await learning.activity.milestones(token);
        return milestones ? data(plain({ milestones })) : says(NO_ACCOUNT);
      },
    ),
    tool(
      "get_career_plan",
      "My career planning",
      "The student's optional private career planning, as Career planning shows it: whether it is turned on, their planning records and their unsent drafts. Approving a draft is the student's own mark and sends nothing.",
      {},
      [],
      async (learning, token) => {
        const plan = await learning.career.snapshot(token);
        return plan ? data(plain(plan)) : says(NO_ACCOUNT);
      },
    ),
    tool(
      "list_ai_simulations",
      "My AI simulation permissions",
      "The permissions the student gave for a simulated AI run on an exact evidence version, and each run's state, as the simulation page lists them. The runs are simulations; no live AI provider is contacted.",
      {},
      [],
      async (learning, token) =>
        data(plain({ permissions: await learning.simulations.list(token) })),
    ),
  ];
}
