import { eligibleAssignments } from "./assignment-choice.ts";
import type { AttemptStore } from "./attempts.ts";
import {
  parseCareerDraft,
  parseCareerEntry,
  type CareerStore,
} from "./career.ts";
import type { CatalogStore } from "./catalog.ts";
import { LESSON } from "./content.ts";
import { inventedInputOnly } from "./hosting-presentation.ts";
import type { ToolResult } from "./mcp-protocol.ts";
import type * as Reads from "./mcp-tools.ts";
import type * as Writes from "./mcp-write-tools.ts";
import type { Outcome, Prepared, WriteTool } from "./mcp-write-tools.ts";
import { parseMilestone } from "./milestones.ts";
import type { PracticeSessionStore } from "./practice-sessions.ts";
import type { PracticeStore } from "./practice.ts";
import type { ExerciseGoal, Store } from "./store.ts";
import type { UsefulnessStore } from "./usefulness.ts";
import { submission } from "./validation.ts";

/**
 * #969 (slice 19 of #915; owner, 8 December 2026): what a student's agent,
 * holding a key that can make changes, changes on the older learning pages:
 * lessons, usefulness answers, practice notes and sessions, assignment
 * attempts and reflections, milestones, career planning and the starter
 * exercise. Each tool reads what the form shows, then calls the store method
 * the form calls as the key's owner, so eligibility, ownership, versions and
 * limits are the stores' own checks. No tool takes a member reference.
 *
 * Where a change can't be taken back, erases the student's words, or uses
 * something up, the tool takes two calls and the first says what will happen.
 * The pages' limit on new records from one network address isn't reachable
 * here; the per-minute limit on a key's changes applies instead.
 */
export interface LearningChangeStores {
  learning?: {
    activity: Pick<
      Store,
      | "session"
      | "progress"
      | "lessonActivities"
      | "openLesson"
      | "advanceLesson"
      | "chooseAssignment"
      | "milestones"
      | "createMilestone"
      | "updateMilestone"
      | "deleteMilestone"
      | "withExerciseRead"
      | "save"
      | "withdrawExercise"
    >;
    catalog: Pick<CatalogStore, "search" | "published">;
    usefulness: Pick<UsefulnessStore, "list" | "save" | "withdraw">;
    practice: Pick<PracticeStore, "current" | "history" | "save" | "withdraw">;
    practiceSessions: Pick<
      PracticeSessionStore,
      "source" | "start" | "detail" | "append" | "withdraw" | "suggest"
    >;
    attempts: Pick<
      AttemptStore,
      | "detail"
      | "start"
      | "save"
      | "submit"
      | "revise"
      | "remove"
      | "saveReflection"
      | "deleteReflection"
    >;
    career: CareerStore;
  };
}
export type LearningWriteKit = Pick<typeof Reads, "data" | "refused"> &
  Pick<typeof Writes, "CODE" | "TWO_CALLS" | "changing">;
type Args = Record<string, unknown>;
type Write<B> = WriteTool<B, LearningChangeStores>;
type Learning = NonNullable<LearningChangeStores["learning"]>;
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
/** Optional words: absent, or within the page's limit. */
const within = (value: unknown, most: number) =>
  value === undefined || (typeof value === "string" && value.length <= most);
const whole = (value: unknown, least: number, most = 2147483647) =>
  Number.isSafeInteger(value) &&
  (value as number) >= least &&
  (value as number) <= most;
const yes = (value: unknown) => value === undefined || value === "yes";
/** The forms' sample-only tick, where this site asks for it. */
const sampleOnly = (args: Args) =>
  yes(args.inventedOnly) &&
  (!inventedInputOnly() || args.inventedOnly === "yes");
const text = (value: unknown) => (typeof value === "string" ? value : "");

const NO_ACCOUNT =
  "Nothing was changed: this account's learning records are unavailable right now. Its owner may need to sign in again.";
const NEEDS_SAMPLE =
  'Nothing was saved: this site takes invented or sample information only here. Pass `inventedOnly` as "yes" when that is what the text uses.';
const NO_LESSON =
  "Nothing was changed: this lesson version changed, is unavailable to this account, or hasn't reached that step. Read search_library for the current version and get_learning_progress for where the lesson stands.";
const NO_ANSWER =
  "Nothing was changed. The lesson or the answer may have changed, or the lesson isn't self-assessed yet (complete_lesson). Read get_learning_progress for the current answer and its revision.";
const NO_SOURCE =
  "This lesson isn't currently eligible for your goal. Saved notes and sessions stay in your private history.";
const NO_SESSION = "No practice session of yours has that reference.";
const NO_ATTEMPT = "Only one of your own saved attempts can be changed.";
const ATTEMPT_CHANGED =
  "Nothing was changed: the attempt, the assignment or your learning direction changed. Read get_assignment_attempt for its current revision.";
const NO_MILESTONE =
  "Nothing was changed: that milestone may have changed or been deleted. Read list_milestones for its current version.";
const NO_CAREER =
  "Nothing was changed: career planning is unavailable to this account right now.";
const CAREER_CHANGED =
  "Nothing was changed. Career planning may be turned off (turn_on_career_planning), or that record changed. Read get_career_plan for the current versions.";

const SAMPLE = {
  inventedOnly: {
    type: "string",
    description:
      '"yes" when the text uses only invented or sample information. A site that takes only such information needs it.',
    enum: ["yes"],
  },
};
const CONTENT = {
  contentId: {
    type: "string",
    description: "The lesson's id, from search_library.",
  },
  version: { type: "integer", description: "The lesson's version." },
};
const SESSION = {
  sessionId: {
    type: "string",
    description: "The session's id, from list_practice_sessions.",
  },
};
const ATTEMPT = {
  attemptId: {
    type: "string",
    description: "The attempt's id, from list_assignment_attempts.",
  },
};
const MILESTONE = {
  goalTitle: {
    type: "string",
    description: "The learning or project goal, 3 to 160 characters.",
  },
  milestoneTitle: {
    type: "string",
    description: "The practical milestone, 3 to 160 characters.",
  },
  evidenceNote: {
    type: "string",
    description:
      "Optional evidence note, up to 1,000 characters; at least 20 to mark the milestone complete.",
  },
  nextAction: {
    type: "string",
    description: "The next action, 3 to 500 characters.",
  },
  reminderDate: {
    type: "string",
    description:
      "Optional local reminder date, YYYY-MM-DD, with reminderTime. It is only stored: no reminder is sent.",
  },
  reminderTime: {
    type: "string",
    description: "Optional local reminder time, HH:MM, with reminderDate.",
  },
  complete: {
    type: "string",
    description:
      '"yes" to mark the milestone complete from the student\'s own evidence note.',
    enum: ["yes"],
  },
  ...SAMPLE,
};
const RECORD = {
  kind: {
    type: "string",
    description: "The planning kind.",
    enum: ["career", "opportunity", "contract"],
  },
  title: { type: "string", description: "A title, 3 to 160 characters." },
  note: {
    type: "string",
    description: "Optional note, up to 1,000 characters.",
  },
  nextAction: {
    type: "string",
    description: "The next action, 3 to 500 characters.",
  },
  selfReportedOutcome: {
    type: "string",
    description: "Optional self-reported outcome, up to 500 characters.",
  },
  ...SAMPLE,
};
const DRAFT = {
  kind: {
    type: "string",
    description: "The draft kind.",
    enum: ["professional", "proposal", "renewal"],
  },
  title: { type: "string", description: "A title, 3 to 160 characters." },
  text: {
    type: "string",
    description: "The draft's text, 20 to 4,000 characters.",
  },
  ...SAMPLE,
};
const VERSION = {
  version: {
    type: "integer",
    description: "Its current version, as last read.",
  },
};

const milestoneFields = (args: Args) => ({
  goal_title: text(args.goalTitle),
  milestone_title: text(args.milestoneTitle),
  evidence_note: text(args.evidenceNote),
  next_action: text(args.nextAction),
  reminder_date: text(args.reminderDate),
  reminder_time: text(args.reminderTime),
  ...(args.complete === undefined ? {} : { complete: text(args.complete) }),
  ...(args.inventedOnly === "yes" ? { sample_only: "yes" } : {}),
});
const recordFields = (args: Args) => ({
  kind: text(args.kind),
  title: text(args.title),
  note: text(args.note),
  next_action: text(args.nextAction),
  self_reported_outcome: text(args.selfReportedOutcome),
  ...(args.inventedOnly === "yes" ? { sample_only: "yes" } : {}),
});
const draftFields = (args: Args) => ({
  kind: text(args.kind),
  title: text(args.title),
  body: text(args.text),
  ...(args.inventedOnly === "yes" ? { sample_only: "yes" } : {}),
});
const unsaved = (errors: string[]) =>
  says(`Nothing was saved. ${errors.join(" ")}`);

/** What a student's key that can make changes may do on the older learning pages. */
export function learningWrites({
  data,
  refused,
  CODE,
  TWO_CALLS,
  changing,
}: LearningWriteKit): Write<unknown>[] {
  /** One tool: its schema and its types come from the same properties. */
  const define = <B>(
    name: string,
    title: string,
    description: string,
    properties: Record<string, Property>,
    required: string[],
    how: { twoStep: boolean; erases?: boolean },
    prepare: (
      learning: Learning,
      token: string,
      args: Args,
    ) => Promise<Prepared<B>>,
    apply: (learning: Learning, token: string, bound: B) => Promise<Outcome>,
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
        stores.learning
          ? prepare(stores.learning, token, args)
          : refused("not-set-up"),
      apply: (stores, token, bound) => apply(stores.learning!, token, bound),
    };
    return item as unknown as Write<unknown>;
  };
  const member = async (learning: Learning, token: string) => {
    const session = await learning.activity.session(token);
    return session.kind === "active" ? session.learner : null;
  };
  type Lesson = { contentId: string; version: number };
  const lesson = (args: Args): Lesson | null =>
    ref(args.contentId) && whole(args.version, 1)
      ? { contentId: args.contentId, version: args.version as number }
      : null;
  /** A lesson step that needs no reading first. */
  const lessonStep = (
    name: string,
    title: string,
    description: string,
    apply: (learning: Learning, token: string, at: Lesson) => Promise<Outcome>,
  ) =>
    define<Lesson>(
      name,
      title,
      description,
      CONTENT,
      ["contentId", "version"],
      { twoStep: false },
      async (_learning, _token, args) => {
        const at = lesson(args);
        return at ? { summary: {}, bound: at } : refused("invalid");
      },
      apply,
    );
  const attempt = async (learning: Learning, token: string, args: Args) =>
    ref(args.attemptId)
      ? ((await learning.attempts.detail(token, args.attemptId)) ??
        says(NO_ATTEMPT))
      : refused("invalid");
  const plan = async (learning: Learning, token: string) =>
    (await learning.career.snapshot(token)) ?? says(NO_CAREER);
  /** A career store answer: null is no access, false is no change. */
  const career = (result: boolean | null, done: string): Outcome =>
    result === null
      ? explained(NO_CAREER)
      : result
        ? ready({ [done]: true })
        : explained(CAREER_CHANGED);
  const versioned = (args: Args, key: string) =>
    ref(args[key]) && whole(args.version, 1)
      ? { id: args[key] as string, version: args.version as number }
      : null;

  return [
    lessonStep(
      "open_lesson",
      "Open a lesson",
      "Record that the student opened a published lesson, as opening its Library page does. After it get_library_item returns the lesson's text.",
      async (learning, token, { contentId, version }) => {
        const item = await learning.catalog.published(contentId);
        return item?.kind === "lesson" &&
          item.version === version &&
          (await learning.activity.openLesson(token, contentId, version))
          ? ready({ contentId, version, opened: true })
          : explained(NO_LESSON);
      },
    ),
    lessonStep(
      "start_lesson",
      "Start a lesson",
      "Mark a lesson the student opened as started, as Start on its Library page does.",
      async (learning, token, { contentId, version }) =>
        (await learning.activity.advanceLesson(
          token,
          contentId,
          version,
          "start",
        ))
          ? ready({ contentId, version, started: true })
          : explained(NO_LESSON),
    ),
    define<Lesson>(
      "complete_lesson",
      "Mark a lesson complete",
      "Mark a lesson the student started as complete from their own self-assessment, as its Library page does. It is the student's own mark, not a grade, and can't be unmarked.",
      CONTENT,
      ["contentId", "version"],
      { twoStep: true },
      async (learning, token, args) => {
        const at = lesson(args);
        if (!at) return refused("invalid");
        const found = (await learning.activity.lessonActivities(token)).find(
          (entry) =>
            entry.contentId === at.contentId &&
            entry.contentVersion === at.version,
        );
        if (!found?.startedAt)
          return says(
            "Nothing was changed: this lesson version hasn't been started (open_lesson, then start_lesson).",
          );
        if (found.selfAssessedAt)
          return data({ changed: false, alreadyComplete: true, ...at });
        return {
          summary: {
            ...at,
            title: found.title ?? null,
            confirms:
              "I mark this lesson complete from my own self-assessment. It is my own mark, not a grade, and it can't be unmarked.",
          },
          bound: at,
        };
      },
      async (learning, token, { contentId, version }) =>
        (await learning.activity.advanceLesson(
          token,
          contentId,
          version,
          "complete",
        ))
          ? ready({ contentId, version, completed: true })
          : explained(NO_LESSON),
    ),
    define<Lesson & { choice: "helpful" | "not_yet"; revision: number }>(
      "save_lesson_usefulness",
      "Say whether a lesson was useful",
      "Save or change the student's private answer on whether a self-assessed lesson was helpful, as Private activity does. Pass expectedRevision 0 for a first answer, or the answer's current revision to change it.",
      {
        ...CONTENT,
        choice: {
          type: "string",
          description: "The answer.",
          enum: ["helpful", "not_yet"],
        },
        expectedRevision: {
          type: "integer",
          description: "0 for a first answer, else the answer's revision.",
        },
      },
      ["contentId", "version", "choice", "expectedRevision"],
      { twoStep: false },
      async (_learning, _token, args) => {
        const at = lesson(args);
        return at &&
          (args.choice === "helpful" || args.choice === "not_yet") &&
          whole(args.expectedRevision, 0)
          ? {
              summary: {},
              bound: {
                ...at,
                choice: args.choice,
                revision: args.expectedRevision as number,
              },
            }
          : refused("invalid");
      },
      async (learning, token, { contentId, version, choice, revision }) => {
        const saved = await learning.usefulness.save(
          token,
          contentId,
          version,
          choice,
          revision,
        );
        return saved === null
          ? explained(NO_ACCOUNT)
          : saved
            ? ready({ contentId, version, choice, revision: revision + 1 })
            : explained(NO_ANSWER);
      },
    ),
    define<Lesson & { revision: number }>(
      "withdraw_lesson_usefulness",
      "Withdraw a usefulness answer",
      "Withdraw the student's answer on whether a lesson was helpful, as Private activity does.",
      {
        ...CONTENT,
        expectedRevision: {
          type: "integer",
          description: "The answer's current revision.",
        },
      },
      ["contentId", "version", "expectedRevision"],
      { twoStep: true, erases: true },
      async (learning, token, args) => {
        const at = lesson(args);
        if (!at || !whole(args.expectedRevision, 1)) return refused("invalid");
        const found = (await learning.usefulness.list(token)).find(
          (report) =>
            report.contentId === at.contentId &&
            report.contentVersion === at.version,
        );
        if (!found || found.revision !== args.expectedRevision)
          return says(NO_ANSWER);
        return {
          summary: {
            ...at,
            choice: found.choice,
            ends: "The answer is removed from your private activity.",
          },
          bound: { ...at, revision: found.revision },
        };
      },
      async (learning, token, { contentId, version, revision }) => {
        const gone = await learning.usefulness.withdraw(
          token,
          contentId,
          version,
          revision,
        );
        return gone === null
          ? explained(NO_ACCOUNT)
          : gone
            ? ready({ contentId, version, withdrawn: true })
            : explained(NO_ANSWER);
      },
    ),

    define<Lesson & { note: string }>(
      "save_practice_note",
      "Save a private practice note",
      "Save the student's one private note on a lesson version, as Save on the lesson's practice page does. A lesson version takes one note: it can't be edited afterwards, only withdrawn.",
      {
        ...CONTENT,
        text: {
          type: "string",
          description: "The note, 1 to 1,000 characters.",
        },
        ...SAMPLE,
      },
      ["contentId", "version", "text"],
      { twoStep: true },
      async (learning, token, args) => {
        const at = lesson(args);
        if (!at || !words(args.text, 1000) || !yes(args.inventedOnly))
          return refused("invalid");
        if (!sampleOnly(args)) return says(NEEDS_SAMPLE);
        const source = await learning.practice.current(token, at.contentId);
        if (!source) return says(NO_SOURCE);
        if (source.version !== at.version)
          return says(
            "Nothing was saved: the lesson changed. Read search_library for its current version; your earlier note was not overwritten.",
          );
        if (source.withdrawnAt)
          return says(
            "Nothing was saved: this lesson version has a withdrawn note and takes no other.",
          );
        if (source.response !== null)
          return says(
            "Nothing was saved: this lesson version already has its one private note (list_practice_notes). It was not overwritten.",
          );
        const note = args.text.trim();
        return {
          summary: {
            ...at,
            title: source.title,
            text: note,
            confirms:
              "Save this as my one private note on this lesson version. It can't be edited afterwards, only withdrawn, and a withdrawn version takes no other note.",
          },
          bound: { ...at, note },
        };
      },
      async (learning, token, { contentId, version, note }) => {
        const saved = await learning.practice.save(
          token,
          contentId,
          version,
          note,
        );
        return saved === "saved" || saved === "replayed"
          ? ready({ contentId, version, saved: true })
          : explained(
              saved === "conflict"
                ? "Nothing was saved: this lesson version already has its one private note. It was not overwritten."
                : saved === "withdrawn"
                  ? "Nothing was saved: this lesson version has a withdrawn note and takes no other."
                  : "Nothing was saved: the lesson changed before the note was saved. Read search_library for its current version.",
            );
      },
    ),
    define<Lesson>(
      "withdraw_practice_note",
      "Withdraw a private practice note",
      "Withdraw the student's private note on a lesson version, as Private practice does. The note's text is erased, and that lesson version takes no other note.",
      CONTENT,
      ["contentId", "version"],
      { twoStep: true, erases: true },
      async (learning, token, args) => {
        const at = lesson(args);
        if (!at) return refused("invalid");
        const found = (await learning.practice.history(token)).find(
          (note) => note.id === at.contentId && note.version === at.version,
        );
        if (!found) return refused("not-found");
        if (found.withdrawnAt)
          return data({ changed: false, alreadyWithdrawn: true, ...at });
        return {
          summary: {
            ...at,
            title: found.title,
            text: found.response,
            ends: "The note's text is erased. This lesson version takes no other note.",
          },
          bound: at,
        };
      },
      async (learning, token, { contentId, version }) =>
        (await learning.practice.withdraw(token, contentId, version)) ===
        "unavailable"
          ? explained(
              "Nothing was changed: no note of yours matches that exact version.",
            )
          : ready({ contentId, version, withdrawn: true }),
    ),

    define<{
      contentId: string;
      contentVersion: number;
      goal: "everyday" | "work" | "build";
      promptVersion: string;
    }>(
      "start_practice_session",
      "Start a practice session",
      "Start a private practice session on a lesson, or return to the one already open for it, as Start or return to private session does. The comparison text a session gives is generated by the site from a fixed template. Where the site meters practice sessions, starting one uses one of the student's study allowance units.",
      {
        contentId: CONTENT.contentId,
        kind: {
          type: "string",
          description: "The session's purpose; practice when omitted.",
          enum: ["practice", "interview"],
        },
        ...SAMPLE,
      },
      ["contentId"],
      { twoStep: true },
      async (learning, token, args) => {
        if (
          !ref(args.contentId) ||
          !yes(args.inventedOnly) ||
          (args.kind !== undefined &&
            args.kind !== "practice" &&
            args.kind !== "interview")
        )
          return refused("invalid");
        if (!sampleOnly(args)) return says(NEEDS_SAMPLE);
        const source = await learning.practiceSessions.source(
          token,
          args.contentId,
        );
        if (!source) return says(NO_SOURCE);
        const purpose = args.kind === "interview" ? source.interview : source;
        return {
          summary: {
            contentId: source.contentId,
            contentVersion: source.contentVersion,
            title: source.title,
            goal: source.goal,
            prompt: purpose.prompt,
            confirms:
              "I want to start private practice on this lesson. Where practice sessions are metered, this uses one study allowance unit.",
          },
          bound: {
            contentId: source.contentId,
            contentVersion: source.contentVersion,
            goal: source.goal,
            promptVersion: purpose.promptVersion,
          },
        };
      },
      async (learning, token, bound) => {
        const started = await learning.practiceSessions.start(token, bound);
        return "sessionId" in started
          ? ready({
              sessionId: started.sessionId,
              returnedToOpenSession: started.kind === "replayed",
            })
          : explained(
              started.kind === "allowance-needed"
                ? "Nothing was started: a practice session needs a study allowance unit and this account has none to use. The student can claim one on their study allowance page in the browser."
                : "Nothing was started: this exact practice slot is unavailable or withdrawn. Read list_practice_sessions for saved sessions.",
            );
      },
    ),
    define<{ sessionId: string; expectedSequence: number; response: string }>(
      "respond_in_practice_session",
      "Save a practice response",
      "Save the student's next response in a practice session and get the comparison text, as Save response and compare does. The comparison is generated by the site from a fixed template; no AI provider is contacted.",
      {
        ...SESSION,
        expectedSequence: {
          type: "integer",
          description: "`nextSequence` from get_practice_session.",
        },
        response: {
          type: "string",
          description: "The response, 1 to 1,000 characters.",
        },
        ...SAMPLE,
      },
      ["sessionId", "expectedSequence", "response"],
      { twoStep: false },
      async (_learning, _token, args) => {
        if (
          !ref(args.sessionId) ||
          !whole(args.expectedSequence, 1, 51) ||
          !words(args.response, 1000) ||
          !yes(args.inventedOnly)
        )
          return refused("invalid");
        if (!sampleOnly(args)) return says(NEEDS_SAMPLE);
        return {
          summary: {},
          bound: {
            sessionId: args.sessionId,
            expectedSequence: args.expectedSequence as number,
            response: args.response,
          },
        };
      },
      async (learning, token, { sessionId, expectedSequence, response }) => {
        const saved = await learning.practiceSessions.append(token, sessionId, {
          expectedSequence,
          response,
        });
        if (saved !== "saved" && saved !== "replayed")
          return explained(
            "Nothing was saved: the session or sequence is unavailable, changed, full or withdrawn. Read get_practice_session for its next sequence.",
          );
        const session = await learning.practiceSessions.detail(
          token,
          sessionId,
        );
        return ready({
          sessionId,
          sequence: expectedSequence,
          comparison:
            session?.exchanges.find(
              (exchange) => exchange.sequence === expectedSequence,
            )?.comparison ?? null,
          nextSequence: session?.nextSequence ?? null,
        });
      },
    ),
    define<{ sessionId: string; sequence: number }>(
      "request_practice_suggestion",
      "Request a simulated AI suggestion",
      "Request the one simulated AI suggestion a saved practice response can have, as Request a suggestion does. It is a simulation: no live AI provider is contacted. It counts toward the student's 3 unfinished AI requests and the site's test spending ceiling.",
      {
        ...SESSION,
        sequence: {
          type: "integer",
          description: "The saved response's sequence in the session.",
        },
      },
      ["sessionId", "sequence"],
      { twoStep: true },
      async (learning, token, args) => {
        if (!ref(args.sessionId) || !whole(args.sequence, 1, 99))
          return refused("invalid");
        if (!learning.practiceSessions.suggest) return refused("not-set-up");
        const session = await learning.practiceSessions.detail(
          token,
          args.sessionId,
        );
        if (!session) return says(NO_SESSION);
        const pair = session.exchanges.find(
          (exchange) => exchange.sequence === args.sequence,
        );
        if (!pair) return refused("not-found");
        if (pair.suggestion)
          return data({
            changed: false,
            alreadyRequested: true,
            suggestion: {
              state: pair.suggestion.state,
              text: pair.suggestion.text,
            },
          });
        return {
          summary: {
            sessionId: session.id,
            sequence: pair.sequence,
            response: pair.response,
            confirms:
              "Request one simulated AI suggestion for this saved response. A response can have only one, ever. No live AI provider is contacted.",
          },
          bound: { sessionId: session.id, sequence: pair.sequence },
        };
      },
      async (learning, token, { sessionId, sequence }) => {
        const outcome = await learning.practiceSessions.suggest!(
          token,
          sessionId,
          sequence,
        );
        const refusals: Partial<Record<typeof outcome, string>> = {
          paused:
            "Nothing was requested: simulated AI suggestions are paused on this site.",
          limit:
            "Nothing was requested: you already have 3 unfinished AI requests. Try again once one finishes.",
          ceiling:
            "Nothing was requested and no provider was contacted: the test spending ceiling for simulated AI has no room for this suggestion.",
          unavailable:
            "Nothing was requested: this response, its session or its exact lesson version is unavailable for a suggestion.",
          withdrawn: "Nothing was requested: this session was withdrawn.",
        };
        const refusal = refusals[outcome];
        if (refusal) return explained(refusal);
        const suggestion = (
          await learning.practiceSessions.detail(token, sessionId)
        )?.exchanges.find(
          (exchange) => exchange.sequence === sequence,
        )?.suggestion;
        return ready({
          sessionId,
          sequence,
          state: suggestion?.state ?? outcome,
          text: suggestion?.text ?? null,
        });
      },
    ),
    define<{ sessionId: string }>(
      "withdraw_practice_session",
      "Withdraw a practice session",
      "Withdraw one of the student's practice sessions, as Withdraw session does. Every response and comparison in it is erased; the session stays listed as withdrawn.",
      SESSION,
      ["sessionId"],
      { twoStep: true, erases: true },
      async (learning, token, args) => {
        if (!ref(args.sessionId)) return refused("invalid");
        const session = await learning.practiceSessions.detail(
          token,
          args.sessionId,
        );
        if (!session) return says(NO_SESSION);
        if (session.withdrawnAt)
          return data({
            changed: false,
            alreadyWithdrawn: true,
            sessionId: session.id,
          });
        return {
          summary: {
            sessionId: session.id,
            title: session.title,
            responses: session.exchanges.length,
            ends: "Every response and comparison in this session is erased. The session stays listed as withdrawn.",
          },
          bound: { sessionId: session.id },
        };
      },
      async (learning, token, { sessionId }) =>
        (await learning.practiceSessions.withdraw(token, sessionId)) ===
        "unavailable"
          ? explained(`Nothing was changed. ${NO_SESSION}`)
          : ready({ sessionId, withdrawn: true }),
    ),

    define<Lesson>(
      "choose_assignment",
      "Choose an assignment",
      "Choose the one assignment the student works on next, as Choose on the learning path does. Only an assignment the student is ready for can be chosen (list_assignment_readiness).",
      {
        contentId: {
          type: "string",
          description: "The assignment's id, from list_assignment_readiness.",
        },
        version: { type: "integer", description: "The assignment's version." },
      },
      ["contentId", "version"],
      { twoStep: false },
      async (_learning, _token, args) => {
        const at = lesson(args);
        return at ? { summary: {}, bound: at } : refused("invalid");
      },
      async (learning, token, { contentId, version }) => {
        const learner = await member(learning, token);
        if (!learner) return explained(NO_ACCOUNT);
        const [progress, activity, items] = await Promise.all([
          learning.activity.progress(learner.id),
          learning.activity.lessonActivities(token),
          learning.catalog.search({}),
        ]);
        const chosen = eligibleAssignments(
          items,
          learner,
          progress,
          activity,
        ).some((item) => item.id === contentId && item.version === version)
          ? await learning.activity.chooseAssignment(token, contentId, version)
          : false;
        return chosen === null
          ? explained(NO_ACCOUNT)
          : chosen
            ? ready({ contentId, version, chosen: true })
            : explained(
                "Nothing was changed: that isn't a published assignment you are ready for now. Read list_assignment_readiness for what each one still needs.",
              );
      },
    ),
    define<Record<string, never>>(
      "start_assignment_attempt",
      "Start an assignment attempt",
      "Start the student's private attempt at the assignment they chose, or return to the one already started, as Start or return to this private attempt does.",
      {},
      [],
      { twoStep: false },
      async () => ({ summary: {}, bound: {} }),
      async (learning, token) => {
        const attemptId = await learning.attempts.start(token);
        return attemptId
          ? ready({ attemptId })
          : explained(
              "Nothing was started: choose a published assignment you are ready for first (choose_assignment).",
            );
      },
    ),
    define<{ attemptId: string; revision: number; response: string }>(
      "save_assignment_draft",
      "Save an assignment draft",
      "Save the student's private draft answer in an attempt, as Save private draft does.",
      {
        ...ATTEMPT,
        revision: {
          type: "integer",
          description:
            "The attempt's current revision, from get_assignment_attempt.",
        },
        text: {
          type: "string",
          description: "The draft answer, up to 4,000 characters.",
        },
        ...SAMPLE,
      },
      ["attemptId", "revision", "text"],
      { twoStep: false },
      async (_learning, _token, args) => {
        if (
          !ref(args.attemptId) ||
          !whole(args.revision, 1) ||
          typeof args.text !== "string" ||
          args.text.length > 4000 ||
          !yes(args.inventedOnly)
        )
          return refused("invalid");
        if (!sampleOnly(args)) return says(NEEDS_SAMPLE);
        return {
          summary: {},
          bound: {
            attemptId: args.attemptId,
            revision: args.revision as number,
            response: args.text,
          },
        };
      },
      async (learning, token, { attemptId, revision, response }) => {
        const found = await learning.attempts.detail(token, attemptId);
        if (!found) return explained(NO_ATTEMPT);
        if (await learning.attempts.save(token, attemptId, revision, response))
          return ready({ attemptId, revision: revision + 1 });
        return explained(
          found.submittedAt
            ? "Nothing was saved: this attempt was already submitted. Open a new draft first (revise_assignment_attempt)."
            : ATTEMPT_CHANGED,
        );
      },
    ),
    define<{ attemptId: string; revision: number }>(
      "submit_assignment_attempt",
      "Submit an assignment attempt",
      "Submit the saved version of an attempt, as Submit saved version does. A submission is a private saved copy: it goes to no reviewer. An attempt takes up to ten.",
      {
        ...ATTEMPT,
        revision: {
          type: "integer",
          description: "The attempt's current revision.",
        },
      },
      ["attemptId", "revision"],
      { twoStep: true },
      async (learning, token, args) => {
        if (!whole(args.revision, 1)) return refused("invalid");
        const found = await attempt(learning, token, args);
        if ("content" in found) return found;
        if (found.submittedAt)
          return says(
            "Nothing was submitted: this saved version was already submitted. No second submission was created.",
          );
        if (found.revision !== args.revision) return says(ATTEMPT_CHANGED);
        if (!found.savedAt || found.response.trim().length < 20)
          return says(
            "Nothing was submitted: save at least 20 characters first (save_assignment_draft).",
          );
        return {
          summary: {
            attemptId: found.id,
            title: found.title,
            revision: found.revision,
            text: found.response,
            confirms:
              "Submit this saved version. It becomes a private saved copy that can't be edited; it goes to no reviewer.",
          },
          bound: { attemptId: found.id, revision: found.revision },
        };
      },
      async (learning, token, { attemptId, revision }) =>
        (await learning.attempts.submit(token, attemptId, revision))
          ? ready({ attemptId, submitted: true })
          : explained(ATTEMPT_CHANGED),
    ),
    define<{ attemptId: string }>(
      "revise_assignment_attempt",
      "Open a new draft after submitting",
      "Open a new private draft in an attempt that was submitted, as Start a revision does. The new draft starts empty; submitted versions stay readable.",
      ATTEMPT,
      ["attemptId"],
      { twoStep: true },
      async (learning, token, args) => {
        const found = await attempt(learning, token, args);
        if ("content" in found) return found;
        if (!found.submittedAt)
          return says(
            "Nothing was changed: a new draft opens only after the current one is submitted.",
          );
        return {
          summary: {
            attemptId: found.id,
            title: found.title,
            submissions: found.submissionCount ?? null,
            confirms:
              "Open a new private draft. It starts empty; the submitted versions stay readable. An attempt takes up to ten submissions.",
          },
          bound: { attemptId: found.id },
        };
      },
      async (learning, token, { attemptId }) =>
        (await learning.attempts.revise(token, attemptId))
          ? ready({ attemptId, revising: true })
          : explained(
              "Nothing was changed: the attempt, the assignment or your direction changed, or this attempt reached its ten submissions. Earlier work stays private and readable.",
            ),
    ),
    define<{ attemptId: string }>(
      "delete_assignment_attempt",
      "Delete an assignment attempt",
      "Delete one of the student's attempts, as Delete attempt does: its draft, its submitted versions, their reflections and any private feedback copies made from it.",
      ATTEMPT,
      ["attemptId"],
      { twoStep: true, erases: true },
      async (learning, token, args) => {
        const found = await attempt(learning, token, args);
        if ("content" in found) return found;
        return {
          summary: {
            attemptId: found.id,
            title: found.title,
            submissions: found.submissionCount ?? null,
            ends: "The attempt, its draft, its submitted versions, their reflections and any private feedback copies made from it are deleted.",
          },
          bound: { attemptId: found.id },
        };
      },
      async (learning, token, { attemptId }) =>
        (await learning.attempts.remove(token, attemptId))
          ? ready({ attemptId, deleted: true })
          : explained(
              "The deletion wasn't confirmed. Read list_assignment_attempts to check whether this attempt remains before trying again.",
            ),
    ),
    define<{
      attemptId: string;
      sequence: number;
      revision: number;
      input: { evidence: string; gaps: string; intention: string };
    }>(
      "save_assignment_reflection",
      "Save a reflection on a submission",
      "Save or change the student's own private reflection on one submitted version, as Save reflection does. Give at least one of the three fields. Pass expectedRevision 0 for a first reflection.",
      {
        ...ATTEMPT,
        sequence: {
          type: "integer",
          description: "The submission's number in the attempt, 1 to 10.",
        },
        expectedRevision: {
          type: "integer",
          description: "0 for a first reflection, else its revision.",
        },
        evidence: {
          type: "string",
          description: "What the work shows, up to 1,000 characters.",
        },
        gaps: {
          type: "string",
          description: "What is missing, up to 1,000 characters.",
        },
        intention: {
          type: "string",
          description: "What to do next, up to 1,000 characters.",
        },
        ...SAMPLE,
      },
      ["attemptId", "sequence", "expectedRevision"],
      { twoStep: false },
      async (_learning, _token, args) => {
        const input = {
          evidence: text(args.evidence),
          gaps: text(args.gaps),
          intention: text(args.intention),
        };
        if (
          !ref(args.attemptId) ||
          !whole(args.sequence, 1, 10) ||
          !whole(args.expectedRevision, 0) ||
          !within(args.evidence, 1000) ||
          !within(args.gaps, 1000) ||
          !within(args.intention, 1000) ||
          !Object.values(input).some((value) => value.trim()) ||
          !yes(args.inventedOnly)
        )
          return refused("invalid");
        if (!sampleOnly(args)) return says(NEEDS_SAMPLE);
        return {
          summary: {},
          bound: {
            attemptId: args.attemptId,
            sequence: args.sequence as number,
            revision: args.expectedRevision as number,
            input,
          },
        };
      },
      async (learning, token, { attemptId, sequence, revision, input }) =>
        (await learning.attempts.saveReflection(
          token,
          attemptId,
          sequence,
          revision,
          input,
        ))
          ? ready({ attemptId, sequence, revision: revision + 1 })
          : explained(
              "Nothing was saved: that isn't a submitted version of yours, or its reflection changed or was deleted. Read get_assignment_attempt for the current state.",
            ),
    ),
    define<{ attemptId: string; sequence: number; revision: number }>(
      "delete_assignment_reflection",
      "Delete a reflection",
      "Delete the student's reflection on one submitted version, as Delete reflection does.",
      {
        ...ATTEMPT,
        sequence: {
          type: "integer",
          description: "The submission's number in the attempt, 1 to 10.",
        },
        expectedRevision: {
          type: "integer",
          description: "The reflection's current revision.",
        },
      },
      ["attemptId", "sequence", "expectedRevision"],
      { twoStep: true, erases: true },
      async (learning, token, args) => {
        if (!whole(args.sequence, 1, 10) || !whole(args.expectedRevision, 1))
          return refused("invalid");
        const found = await attempt(learning, token, args);
        if ("content" in found) return found;
        const reflection = found.submissions?.find(
          (submission) => submission.sequence === args.sequence,
        )?.reflection;
        if (!reflection || reflection.revision !== args.expectedRevision)
          return says(
            "Nothing was deleted: the reflection changed or was already deleted. Read get_assignment_attempt for the current state.",
          );
        return {
          summary: {
            attemptId: found.id,
            title: found.title,
            sequence: args.sequence,
            reflection: {
              evidence: reflection.evidence,
              gaps: reflection.gaps,
              intention: reflection.intention,
            },
            ends: "This reflection is deleted. The submitted version stays.",
          },
          bound: {
            attemptId: found.id,
            sequence: args.sequence as number,
            revision: reflection.revision,
          },
        };
      },
      async (learning, token, { attemptId, sequence, revision }) =>
        (await learning.attempts.deleteReflection(
          token,
          attemptId,
          sequence,
          revision,
        ))
          ? ready({ attemptId, sequence, deleted: true })
          : explained(
              "Nothing was deleted: the reflection changed or was already deleted.",
            ),
    ),

    define<{ input: ReturnType<typeof parseMilestone>["input"] }>(
      "create_milestone",
      "Save a private milestone",
      "Save a new private goal and milestone, as Save private milestone does. Completion is the student's own mark, and a reminder date is only stored: no reminder is sent.",
      MILESTONE,
      ["goalTitle", "milestoneTitle", "nextAction"],
      { twoStep: false },
      async (learning, token, args) => {
        if (!yes(args.complete) || !yes(args.inventedOnly))
          return refused("invalid");
        const learner = await member(learning, token);
        if (!learner) return says(NO_ACCOUNT);
        const { input, errors } = parseMilestone(
          milestoneFields(args),
          learner.timezone,
        );
        return errors.length
          ? unsaved(errors)
          : { summary: {}, bound: { input } };
      },
      async (learning, token, { input }) => {
        const milestoneId = await learning.activity.createMilestone(
          token,
          input,
        );
        return milestoneId
          ? ready({ milestoneId, version: 1 })
          : explained(NO_ACCOUNT);
      },
    ),
    define<{
      id: string;
      version: number;
      input: ReturnType<typeof parseMilestone>["input"];
    }>(
      "update_milestone",
      "Change a private milestone",
      "Change one of the student's milestones, as Save changes does. Every field is replaced: send the whole milestone, as list_milestones returned it, with the changes.",
      {
        milestoneId: {
          type: "string",
          description: "The milestone's id, from list_milestones.",
        },
        ...VERSION,
        ...MILESTONE,
      },
      ["milestoneId", "version", "goalTitle", "milestoneTitle", "nextAction"],
      { twoStep: false },
      async (learning, token, args) => {
        const at = versioned(args, "milestoneId");
        if (!at || !yes(args.complete) || !yes(args.inventedOnly))
          return refused("invalid");
        const learner = await member(learning, token);
        if (!learner) return says(NO_ACCOUNT);
        const { input, errors } = parseMilestone(
          milestoneFields(args),
          learner.timezone,
        );
        return errors.length
          ? unsaved(errors)
          : { summary: {}, bound: { ...at, input } };
      },
      async (learning, token, { id, version, input }) => {
        const saved = await learning.activity.updateMilestone(
          token,
          id,
          version,
          input,
        );
        return saved === null
          ? explained(NO_ACCOUNT)
          : saved
            ? ready({ milestoneId: id, version: version + 1 })
            : explained(NO_MILESTONE);
      },
    ),
    define<{ id: string; version: number }>(
      "delete_milestone",
      "Delete a private milestone",
      "Delete one of the student's milestones and its note, as Delete milestone does.",
      {
        milestoneId: {
          type: "string",
          description: "The milestone's id, from list_milestones.",
        },
        ...VERSION,
      },
      ["milestoneId", "version"],
      { twoStep: true, erases: true },
      async (learning, token, args) => {
        const at = versioned(args, "milestoneId");
        if (!at) return refused("invalid");
        const all = await learning.activity.milestones(token);
        if (!all) return says(NO_ACCOUNT);
        const found = all.find((milestone) => milestone.id === at.id);
        if (found?.version !== at.version) return says(NO_MILESTONE);
        return {
          summary: {
            milestoneId: found.id,
            goalTitle: found.goalTitle,
            milestoneTitle: found.milestoneTitle,
            ends: "This milestone and its evidence note are deleted.",
          },
          bound: at,
        };
      },
      async (learning, token, { id, version }) => {
        const gone = await learning.activity.deleteMilestone(
          token,
          id,
          version,
        );
        return gone === null
          ? explained(NO_ACCOUNT)
          : gone
            ? ready({ milestoneId: id, deleted: true })
            : explained(NO_MILESTONE);
      },
    ),

    define<Record<string, never>>(
      "turn_on_career_planning",
      "Turn on career planning",
      "Turn on the student's optional private career planning, as Turn on career planning does. It only makes room for private records and unsent drafts.",
      {},
      [],
      { twoStep: false },
      async (learning, token) => {
        const found = await plan(learning, token);
        if ("content" in found) return found;
        return found.enabled
          ? data({ changed: false, alreadyOn: true })
          : { summary: {}, bound: {} };
      },
      async (learning, token) =>
        career(await learning.career.enable(token), "on"),
    ),
    define<Record<string, never>>(
      "turn_off_career_planning",
      "Turn off career planning",
      "Turn off the student's career planning, as Turn off and delete career planning does. Every planning record and draft is deleted.",
      {},
      [],
      { twoStep: true, erases: true },
      async (learning, token) => {
        const found = await plan(learning, token);
        if ("content" in found) return found;
        if (!found.enabled) return data({ changed: false, alreadyOff: true });
        return {
          summary: {
            records: found.entries.length,
            drafts: found.drafts.length,
            ends: "Career planning is turned off and every planning record and draft is deleted.",
          },
          bound: {},
        };
      },
      async (learning, token) =>
        career(await learning.career.disable(token), "off"),
    ),
    define<{ input: ReturnType<typeof parseCareerEntry>["input"] }>(
      "add_career_record",
      "Save a career planning record",
      "Save a new private planning record, as Save planning record does. Career planning has to be turned on. The new record's id is in get_career_plan.",
      RECORD,
      ["kind", "title", "nextAction"],
      { twoStep: false },
      async (_learning, _token, args) => {
        if (!yes(args.inventedOnly)) return refused("invalid");
        const { input, errors } = parseCareerEntry(recordFields(args));
        return errors.length
          ? unsaved(errors)
          : { summary: {}, bound: { input } };
      },
      async (learning, token, { input }) =>
        career(await learning.career.createEntry(token, input), "added"),
    ),
    define<{
      id: string;
      version: number;
      input: ReturnType<typeof parseCareerEntry>["input"];
    }>(
      "update_career_record",
      "Change a career planning record",
      "Change one of the student's planning records. Every field is replaced: send the whole record with the changes.",
      {
        recordId: {
          type: "string",
          description: "The record's id, from get_career_plan.",
        },
        ...VERSION,
        ...RECORD,
      },
      ["recordId", "version", "kind", "title", "nextAction"],
      { twoStep: false },
      async (_learning, _token, args) => {
        const at = versioned(args, "recordId");
        if (!at || !yes(args.inventedOnly)) return refused("invalid");
        const { input, errors } = parseCareerEntry(recordFields(args));
        return errors.length
          ? unsaved(errors)
          : { summary: {}, bound: { ...at, input } };
      },
      async (learning, token, { id, version, input }) =>
        career(
          await learning.career.updateEntry(token, id, version, input),
          "saved",
        ),
    ),
    define<{ id: string; version: number }>(
      "delete_career_record",
      "Delete a career planning record",
      "Delete one of the student's planning records.",
      {
        recordId: {
          type: "string",
          description: "The record's id, from get_career_plan.",
        },
        ...VERSION,
      },
      ["recordId", "version"],
      { twoStep: true, erases: true },
      async (learning, token, args) => {
        const at = versioned(args, "recordId");
        if (!at) return refused("invalid");
        const found = await plan(learning, token);
        if ("content" in found) return found;
        const entry = found.entries.find((item) => item.id === at.id);
        if (entry?.version !== at.version) return says(CAREER_CHANGED);
        return {
          summary: {
            recordId: entry.id,
            kind: entry.kind,
            title: entry.title,
            ends: "This planning record is deleted.",
          },
          bound: at,
        };
      },
      async (learning, token, { id, version }) =>
        career(
          await learning.career.deleteEntry(token, id, version),
          "deleted",
        ),
    ),
    define<{ input: ReturnType<typeof parseCareerDraft>["input"] }>(
      "add_career_draft",
      "Save an unsent career draft",
      "Save a new private unsent draft, as Save unsent draft does. Nothing is sent anywhere. Career planning has to be turned on. The new draft's id is in get_career_plan.",
      DRAFT,
      ["kind", "title", "text"],
      { twoStep: false },
      async (_learning, _token, args) => {
        if (!yes(args.inventedOnly)) return refused("invalid");
        const { input, errors } = parseCareerDraft(draftFields(args));
        return errors.length
          ? unsaved(errors)
          : { summary: {}, bound: { input } };
      },
      async (learning, token, { input }) =>
        career(await learning.career.createDraft(token, input), "added"),
    ),
    define<{
      id: string;
      version: number;
      input: ReturnType<typeof parseCareerDraft>["input"];
    }>(
      "update_career_draft",
      "Change an unsent career draft",
      "Change one of the student's unsent drafts, as Save draft changes does. Every field is replaced, and a changed draft is no longer marked approved.",
      {
        draftId: {
          type: "string",
          description: "The draft's id, from get_career_plan.",
        },
        ...VERSION,
        ...DRAFT,
      },
      ["draftId", "version", "kind", "title", "text"],
      { twoStep: false },
      async (_learning, _token, args) => {
        const at = versioned(args, "draftId");
        if (!at || !yes(args.inventedOnly)) return refused("invalid");
        const { input, errors } = parseCareerDraft(draftFields(args));
        return errors.length
          ? unsaved(errors)
          : { summary: {}, bound: { ...at, input } };
      },
      async (learning, token, { id, version, input }) =>
        career(
          await learning.career.updateDraft(token, id, version, input),
          "saved",
        ),
    ),
    ...(
      [
        [
          "approve_career_draft",
          "Approve a career draft",
          "Mark one exact version of an unsent draft as approved by the student, as Approve private draft does. It is the student's own mark and sends nothing.",
          "approveDraft",
          "approved",
        ],
        [
          "revoke_career_draft_approval",
          "Take back a career draft's approval",
          "Remove the student's approved mark from an unsent draft, as Revoke approval does.",
          "revokeDraft",
          "revoked",
        ],
      ] as const
    ).map(([name, title, description, method, done]) =>
      define<{ id: string; version: number }>(
        name,
        title,
        description,
        {
          draftId: {
            type: "string",
            description: "The draft's id, from get_career_plan.",
          },
          ...VERSION,
        },
        ["draftId", "version"],
        { twoStep: false },
        async (_learning, _token, args) => {
          const at = versioned(args, "draftId");
          return at ? { summary: {}, bound: at } : refused("invalid");
        },
        async (learning, token, { id, version }) =>
          career(await learning.career[method](token, id, version), done),
      ),
    ),
    define<{ id: string; version: number }>(
      "delete_career_draft",
      "Delete an unsent career draft",
      "Delete one of the student's unsent drafts.",
      {
        draftId: {
          type: "string",
          description: "The draft's id, from get_career_plan.",
        },
        ...VERSION,
      },
      ["draftId", "version"],
      { twoStep: true, erases: true },
      async (learning, token, args) => {
        const at = versioned(args, "draftId");
        if (!at) return refused("invalid");
        const found = await plan(learning, token);
        if ("content" in found) return found;
        const draft = found.drafts.find((item) => item.id === at.id);
        if (draft?.version !== at.version) return says(CAREER_CHANGED);
        return {
          summary: {
            draftId: draft.id,
            kind: draft.kind,
            title: draft.title,
            ends: "This unsent draft is deleted.",
          },
          bound: at,
        };
      },
      async (learning, token, { id, version }) =>
        career(
          await learning.career.deleteDraft(token, id, version),
          "deleted",
        ),
    ),

    define<{
      instruction: string;
      verification: string;
      complete: boolean;
      revision: number;
      goal: "everyday" | "work" | "build";
    }>(
      "save_starter_exercise",
      "Save the starter exercise",
      "Save the student's draft of the starter exercise, or complete it, as Save draft and Complete exercise do on the starter lesson. Completing it is what other lessons and assignments count as the exercise being done.",
      {
        instruction: {
          type: "string",
          description:
            "The instruction to AI, up to 2,000 characters; at least 20 to complete.",
        },
        verification: {
          type: "string",
          description:
            "How the result will be checked, up to 1,000 characters; at least 20 to complete.",
        },
        revision: {
          type: "integer",
          description:
            "The draft's current revision from get_learning_progress, or 0 when there is none.",
        },
        complete: {
          type: "string",
          description:
            '"yes" to complete the exercise instead of saving a draft.',
          enum: ["yes"],
        },
        checked: {
          type: "string",
          description:
            '"yes" to confirm the student checked the instruction and used only sample information. Completing needs it.',
          enum: ["yes"],
        },
      },
      ["revision"],
      { twoStep: false },
      async (learning, token, args) => {
        if (
          !whole(args.revision, 0, 2147483646) ||
          !yes(args.complete) ||
          !yes(args.checked) ||
          !within(args.instruction, 100000) ||
          !within(args.verification, 100000)
        )
          return refused("invalid");
        const learner = await member(learning, token);
        if (!learner) return says(NO_ACCOUNT);
        const input = submission({
          intent: args.complete === "yes" ? "complete" : "draft",
          instruction: text(args.instruction),
          verification: text(args.verification),
          ...(args.checked === "yes" ? { checked: "yes" } : {}),
        });
        if (input.errors.length)
          return unsaved(input.errors.map((error) => error.message));
        return {
          summary: {},
          bound: {
            instruction: input.instruction,
            verification: input.verification,
            complete: input.complete,
            revision: args.revision as number,
            goal: learner.goal,
          },
        };
      },
      async (learning, token, bound) => {
        const outcome = await learning.activity.save(token, bound);
        return outcome === "saved" || outcome === "unchanged"
          ? ready({
              lessonId: LESSON.id,
              version: LESSON.version,
              completed: bound.complete,
              saved: true,
            })
          : explained(
              outcome === "withdrawn"
                ? "Nothing was saved: this exercise's text was withdrawn and can't be restored."
                : outcome === "conflict"
                  ? "Nothing was saved: the draft changed since that revision. Read get_learning_progress for its current revision."
                  : "Nothing was saved: your learning direction or session changed. Read whoami and get_learning_progress, then try again.",
            );
      },
    ),
    define<{ version: number; goal?: ExerciseGoal }>(
      "withdraw_starter_exercise",
      "Withdraw the starter exercise text",
      "Withdraw what the student wrote in the starter exercise, as Withdraw exercise text does. The text is erased and can't be restored; a completion stays recorded.",
      {
        version: {
          type: "integer",
          description:
            "The starter lesson's version, from get_learning_progress.",
        },
        goal: {
          type: "string",
          description:
            "The learning goal the record was started under (`goalAtStart`), when the student has more than one record for that version.",
          enum: ["everyday", "work", "build", "unattributed"],
        },
      },
      ["version"],
      { twoStep: true, erases: true },
      async (learning, token, args) => {
        if (
          !whole(args.version, 1) ||
          (args.goal !== undefined &&
            !["everyday", "work", "build", "unattributed"].includes(
              args.goal as string,
            ))
        )
          return refused("invalid");
        const rows = await learning.activity.withExerciseRead(
          token,
          (records) =>
            records.filter(
              (record) =>
                record.lessonId === LESSON.id &&
                record.version === args.version &&
                (args.goal === undefined ||
                  (record.goalAtStart ?? "unattributed") === args.goal),
            ),
        );
        if (rows === null) return says(NO_ACCOUNT);
        const [found] = rows;
        if (!found) return refused("not-found");
        if (found.withdrawnAt)
          return data({ changed: false, alreadyWithdrawn: true });
        return {
          summary: {
            lesson: LESSON.title,
            version: found.version,
            instruction: found.instruction,
            verification: found.verification,
            ends: "The instruction and the check you wrote are erased and can't be restored. A completion stays recorded.",
          },
          bound: {
            version: found.version,
            ...(args.goal === undefined
              ? {}
              : { goal: args.goal as ExerciseGoal }),
          },
        };
      },
      async (learning, token, { version, goal }) =>
        (await learning.activity.withdrawExercise(
          token,
          LESSON.id,
          version,
          goal,
        )) === "unavailable"
          ? explained(
              "Nothing was changed: no starter exercise record of yours matches that version.",
            )
          : ready({ lessonId: LESSON.id, version, withdrawn: true }),
    ),
  ];
}
