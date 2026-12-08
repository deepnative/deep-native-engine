import { expect, it, vi } from "vitest";
import { withHosting } from "../../src/hosting-presentation.ts";
import { confirmations } from "../../src/mcp-confirmations.ts";
import {
  learningWrites,
  type LearningChangeStores,
} from "../../src/mcp-learning-write-tools.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import { data, refused } from "../../src/mcp-tools.ts";
import {
  CODE,
  TWO_CALLS,
  WRITE_TOOL_NAMES,
  changing,
  run,
  type ChangeContext,
} from "../../src/mcp-write-tools.ts";

// #969 MCPLEARNW-01..08 against fakes: a student's key that can make changes
// changes the older learning pages. Invented lessons, notes and plans only.
const token = "a".repeat(64),
  contentId = "SYN-969",
  sessionId = "11111111-1111-4111-8111-111111111111",
  attemptId = "22222222-2222-4222-8222-222222222222",
  milestoneId = "33333333-3333-4333-8333-333333333333",
  recordId = "44444444-4444-4444-8444-444444444444",
  draftId = "55555555-5555-4555-8555-555555555555";
const NAMES = [
  "open_lesson",
  "start_lesson",
  "complete_lesson",
  "save_lesson_usefulness",
  "withdraw_lesson_usefulness",
  "save_practice_note",
  "withdraw_practice_note",
  "start_practice_session",
  "respond_in_practice_session",
  "request_practice_suggestion",
  "withdraw_practice_session",
  "choose_assignment",
  "start_assignment_attempt",
  "save_assignment_draft",
  "submit_assignment_attempt",
  "revise_assignment_attempt",
  "delete_assignment_attempt",
  "save_assignment_reflection",
  "delete_assignment_reflection",
  "create_milestone",
  "update_milestone",
  "delete_milestone",
  "turn_on_career_planning",
  "turn_off_career_planning",
  "add_career_record",
  "update_career_record",
  "delete_career_record",
  "add_career_draft",
  "update_career_draft",
  "approve_career_draft",
  "revoke_career_draft_approval",
  "delete_career_draft",
  "save_starter_exercise",
  "withdraw_starter_exercise",
];
const TWO_STEP = [
  "complete_lesson",
  "withdraw_lesson_usefulness",
  "save_practice_note",
  "withdraw_practice_note",
  "start_practice_session",
  "request_practice_suggestion",
  "withdraw_practice_session",
  "submit_assignment_attempt",
  "revise_assignment_attempt",
  "delete_assignment_attempt",
  "delete_assignment_reflection",
  "delete_milestone",
  "turn_off_career_planning",
  "delete_career_record",
  "delete_career_draft",
  "withdraw_starter_exercise",
];
const ERASES = TWO_STEP.filter(
  (name) =>
    ![
      "complete_lesson",
      "save_practice_note",
      "start_practice_session",
      "request_practice_suggestion",
      "submit_assignment_attempt",
      "revise_assignment_attempt",
    ].includes(name),
);
const INVALID = /isn't valid/;
/** The same arguments without the sample-only confirmation. */
const unticked = ({ inventedOnly: _omitted, ...rest }: Args) => rest;
const tools = learningWrites({ data, refused, CODE, TWO_CALLS, changing });
type Learning = NonNullable<LearningChangeStores["learning"]>;
type Args = Record<string, unknown>;

const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const at = { contentId, version: 1 };
const sample = { inventedOnly: "yes" };
const learner = {
  id: "member",
  goal: "everyday",
  background: "explorer",
  timezone: "America/Toronto",
};
const activity = (over: Args = {}) => ({
  contentId,
  contentVersion: 1,
  title: "Invented lesson",
  openedAt: new Date(),
  startedAt: new Date(),
  selfAssessedAt: null,
  available: true,
  ...over,
});
const published = (kind: string, over: Args = {}) => ({
  id: contentId,
  version: 1,
  kind,
  origin: "curated",
  title: "Invented item",
  body: "Invented text.",
  owner: "Invented editor",
  sources: "Own",
  rights: "Own",
  goals: [],
  backgrounds: [],
  domains: [],
  prerequisites: "None",
  rubric: null,
  rubricVersion: null,
  state: "published",
  requiresQualifiedSignoff: false,
  reviewedAt: new Date(),
  publishedAt: new Date(),
  ...over,
});
const report = {
  contentId,
  contentVersion: 1,
  choice: "helpful",
  revision: 2,
};
const practiceSource = (over: Args = {}) => ({
  id: contentId,
  version: 1,
  title: "Invented lesson",
  body: "Invented text.",
  goal: "everyday",
  response: null,
  withdrawnAt: null,
  ...over,
});
const noteRow = (over: Args = {}) => ({
  id: contentId,
  version: 1,
  title: "Invented lesson",
  response: "Invented note",
  withdrawnAt: null,
  savedAt: new Date(),
  available: true,
  ...over,
});
const sessionSource = {
  contentId,
  contentVersion: 1,
  title: "Invented lesson",
  goal: "everyday",
  promptVersion: "practice-v1",
  prompt: "Invented practice prompt",
  sourceExcerpt: "Invented text.",
  interview: { promptVersion: "interview-v1", prompt: "Invented interview" },
};
const session = (over: Args = {}) => ({
  id: sessionId,
  title: "Invented lesson",
  withdrawnAt: null,
  nextSequence: 2,
  exchanges: [
    {
      sequence: 1,
      response: "Invented response",
      comparison: "Invented comparison",
      suggestion: null,
    },
  ],
  ...over,
});
const attempt = (over: Args = {}) => ({
  id: attemptId,
  title: "Invented assignment",
  response: "Invented answer of more than twenty characters.",
  revision: 3,
  savedAt: new Date(),
  submittedAt: null,
  submissionCount: 1,
  submissions: [
    {
      sequence: 1,
      response: "Invented earlier answer",
      reflection: { evidence: "E", gaps: "G", intention: "I", revision: 2 },
    },
  ],
  ...over,
});
const milestone = {
  id: milestoneId,
  version: 4,
  goalTitle: "Invented goal",
  milestoneTitle: "Invented milestone",
};
const milestoneArgs = {
  goalTitle: "Invented goal",
  milestoneTitle: "Invented milestone",
  nextAction: "Invented action",
  ...sample,
};
const plan = (enabled = true) => ({
  enabled,
  entries: [{ id: recordId, version: 2, kind: "career", title: "Invented" }],
  drafts: [{ id: draftId, version: 3, kind: "proposal", title: "Invented" }],
});
const recordArgs = {
  kind: "career",
  title: "Invented plan",
  nextAction: "Compare invented paths",
  ...sample,
};
const draftArgs = {
  kind: "proposal",
  title: "Invented proposal",
  text: "Invented proposal text of more than twenty characters.",
  ...sample,
};
const exercise = (over: Args = {}) => ({
  lessonId: "clear-instructions",
  version: 1,
  instruction: "Invented instruction",
  verification: "Invented check",
  completedAt: null,
  withdrawnAt: null,
  goalAtStart: "everyday",
  ...over,
});

/** Stores that accept everything, with any part replaced. */
const stores = (
  over: { [K in keyof Learning]?: Record<string, unknown> } = {},
) => {
  const learning = {
    activity: {
      session: gives({ kind: "active", learner }),
      progress: gives(undefined),
      lessonActivities: gives([activity()]),
      openLesson: gives(true),
      advanceLesson: gives(true),
      chooseAssignment: gives(true),
      milestones: gives([milestone]),
      createMilestone: gives(milestoneId),
      updateMilestone: gives(true),
      deleteMilestone: gives(true),
      withExerciseRead: vi.fn(
        async (_token: string, render: (rows: unknown[]) => unknown) =>
          render([exercise()]),
      ),
      save: gives("saved"),
      withdrawExercise: gives("withdrawn"),
      ...over.activity,
    },
    catalog: {
      search: gives([published("assignment")]),
      published: gives(published("lesson")),
      ...over.catalog,
    },
    usefulness: {
      list: gives([report]),
      save: gives(true),
      withdraw: gives(true),
      ...over.usefulness,
    },
    practice: {
      current: gives(practiceSource()),
      history: gives([noteRow()]),
      save: gives("saved"),
      withdraw: gives("withdrawn"),
      ...over.practice,
    },
    practiceSessions: {
      source: gives(sessionSource),
      start: gives({ kind: "started", sessionId }),
      detail: gives(session()),
      append: gives("saved"),
      withdraw: gives("withdrawn"),
      suggest: gives("ready"),
      ...over.practiceSessions,
    },
    attempts: {
      detail: gives(attempt()),
      start: gives(attemptId),
      save: gives(true),
      submit: gives(true),
      revise: gives(true),
      remove: gives(true),
      saveReflection: gives(true),
      deleteReflection: gives(true),
      ...over.attempts,
    },
    career: {
      snapshot: gives(plan()),
      enable: gives(true),
      disable: gives(true),
      createEntry: gives(true),
      updateEntry: gives(true),
      deleteEntry: gives(true),
      createDraft: gives(true),
      updateDraft: gives(true),
      approveDraft: gives(true),
      revokeDraft: gives(true),
      deleteDraft: gives(true),
      ...over.career,
    },
  };
  return { learning: learning as unknown as Learning, fakes: learning };
};
const context = () => ({
  keyId: "key",
  log: {
    begin: vi.fn(async () => ({ kind: "ready", id: "change" })),
    finish: vi.fn(async () => undefined),
  },
  confirmations: confirmations(),
});
const call = (
  made: LearningChangeStores,
  name: string,
  args: Args = {},
  held = context(),
) =>
  run(
    tools.find((item) => item.name === name)!,
    made,
    token,
    args,
    held as unknown as ChangeContext,
  );
const body = (result: ToolResult) =>
  result.structuredContent as Record<string, ReturnType<typeof JSON.parse>>;
const said = (result: ToolResult) => {
  expect(result.isError).toBe(true);
  const [first] = result.content;
  return first && "text" in first ? first.text : "";
};
/** Both calls of a two-step tool: what the first said, and the second's answer. */
const twice = async (
  made: LearningChangeStores,
  name: string,
  args: Args = {},
) => {
  const held = context();
  const first = body(await call(made, name, args, held));
  expect(first.changed, name).toBe(false);
  const second = await call(
    made,
    name,
    { ...args, confirmationCode: first.confirmationCode },
    held,
  );
  return { willChange: first.willChange, second, held };
};
/** A two-step tool's answer when the store refuses on the second call. */
const refusedTwice = async (
  over: Parameters<typeof stores>[0],
  name: string,
  args: Args = {},
) => said((await twice(stores(over), name, args)).second);
const refusedOnce = async (
  over: Parameters<typeof stores>[0],
  name: string,
  args: Args = {},
) => said(await call(stores(over), name, args));
const invalid = async (name: string, ...each: Args[]) => {
  for (const args of each)
    expect(
      said(await call(stores(), name, args)),
      JSON.stringify(args),
    ).toMatch(INVALID);
};

it("AC2 AC3 lists the thirty-four learning changes last, and marks which take two calls", () => {
  expect(tools.map((item) => item.name)).toEqual(NAMES);
  const first = WRITE_TOOL_NAMES.indexOf(NAMES[0]!);
  expect(WRITE_TOOL_NAMES.slice(first, first + NAMES.length)).toEqual(NAMES);
  expect(tools.filter((item) => item.twoStep).map((item) => item.name)).toEqual(
    TWO_STEP,
  );
  for (const item of tools) {
    expect(item.annotations).toMatchObject({ readOnlyHint: false });
    expect(item.description.includes("Takes two calls")).toBe(item.twoStep);
    expect("confirmationCode" in item.inputSchema.properties).toBe(
      item.twoStep,
    );
    expect(Object.keys(item.inputSchema.properties)).toEqual(
      expect.arrayContaining(item.inputSchema.required as string[]),
    );
  }
  expect(
    tools
      .filter((item) => item.annotations?.destructiveHint)
      .map((i) => i.name),
  ).toEqual(ERASES);
});

it("AC1 every tool says the site isn't set up when the learning stores aren't there", async () => {
  for (const name of NAMES)
    expect(said(await call({}, name, {}))).toContain("isn't set up");
});

it("MCPLEARNW-01 opens, starts and completes a lesson, completing in two calls", async () => {
  const made = stores();
  const held = context();
  expect(body(await call(made, "open_lesson", at, held))).toEqual({
    changed: true,
    ...at,
    opened: true,
  });
  expect(made.fakes.activity.openLesson).toHaveBeenCalledWith(
    token,
    contentId,
    1,
  );
  expect(held.log.begin).toHaveBeenCalledWith("key", "open_lesson");
  for (const over of [
    { catalog: { published: gives(null) } },
    { catalog: { published: gives(published("assignment")) } },
    { catalog: { published: gives(published("lesson", { version: 2 })) } },
    { activity: { openLesson: gives(false) } },
  ])
    expect(await refusedOnce(over, "open_lesson", at)).toContain(
      "this lesson version changed",
    );
  await invalid("open_lesson", {}, { contentId, version: 0 });

  expect(body(await call(made, "start_lesson", at))).toMatchObject({
    started: true,
  });
  expect(made.fakes.activity.advanceLesson).toHaveBeenCalledWith(
    token,
    contentId,
    1,
    "start",
  );
  expect(
    await refusedOnce(
      { activity: { advanceLesson: gives(false) } },
      "start_lesson",
      at,
    ),
  ).toContain("this lesson version changed");

  const done = await twice(made, "complete_lesson", at);
  expect(done.willChange).toMatchObject({
    ...at,
    title: "Invented lesson",
  });
  expect(done.willChange.confirms).toContain("can't be unmarked");
  expect(body(done.second)).toEqual({ changed: true, ...at, completed: true });
  expect(made.fakes.activity.advanceLesson).toHaveBeenLastCalledWith(
    token,
    contentId,
    1,
    "complete",
  );
  for (const rows of [[], [activity({ startedAt: null })]])
    expect(
      await refusedOnce(
        { activity: { lessonActivities: gives(rows) } },
        "complete_lesson",
        at,
      ),
    ).toContain("hasn't been started");
  const untitled = await twice(
    stores({
      activity: {
        lessonActivities: gives([activity({ title: undefined })]),
        advanceLesson: gives(false),
      },
    }),
    "complete_lesson",
    at,
  );
  expect(untitled.willChange.title).toBeNull();
  expect(said(untitled.second)).toContain("this lesson version changed");
  expect(
    body(
      await call(
        stores({
          activity: {
            lessonActivities: gives([activity({ selfAssessedAt: new Date() })]),
          },
        }),
        "complete_lesson",
        at,
      ),
    ),
  ).toEqual({ changed: false, alreadyComplete: true, ...at });
  await invalid("complete_lesson", { contentId });
});

it("MCPLEARNW-01 saves and withdraws a usefulness answer", async () => {
  const made = stores();
  const answer = { ...at, choice: "not_yet", expectedRevision: 0 };
  expect(body(await call(made, "save_lesson_usefulness", answer))).toEqual({
    changed: true,
    ...at,
    choice: "not_yet",
    revision: 1,
  });
  expect(made.fakes.usefulness.save).toHaveBeenCalledWith(
    token,
    contentId,
    1,
    "not_yet",
    0,
  );
  expect(
    await refusedOnce(
      { usefulness: { save: gives(null) } },
      "save_lesson_usefulness",
      { ...answer, choice: "helpful" },
    ),
  ).toContain("unavailable right now");
  expect(
    await refusedOnce(
      { usefulness: { save: gives(false) } },
      "save_lesson_usefulness",
      answer,
    ),
  ).toContain("complete_lesson");
  await invalid(
    "save_lesson_usefulness",
    { ...answer, choice: "maybe" },
    { ...answer, expectedRevision: -1 },
    { ...answer, version: 0 },
  );

  const gone = { ...at, expectedRevision: 2 };
  const withdrawn = await twice(made, "withdraw_lesson_usefulness", gone);
  expect(withdrawn.willChange).toMatchObject({ ...at, choice: "helpful" });
  expect(body(withdrawn.second)).toEqual({
    changed: true,
    ...at,
    withdrawn: true,
  });
  expect(made.fakes.usefulness.withdraw).toHaveBeenCalledWith(
    token,
    contentId,
    1,
    2,
  );
  expect(
    await refusedOnce({}, "withdraw_lesson_usefulness", {
      ...at,
      expectedRevision: 3,
    }),
  ).toContain("Nothing was changed");
  expect(
    await refusedOnce(
      { usefulness: { list: gives([]) } },
      "withdraw_lesson_usefulness",
      gone,
    ),
  ).toContain("Nothing was changed");
  expect(
    await refusedTwice(
      { usefulness: { withdraw: gives(null) } },
      "withdraw_lesson_usefulness",
      gone,
    ),
  ).toContain("unavailable right now");
  expect(
    await refusedTwice(
      { usefulness: { withdraw: gives(false) } },
      "withdraw_lesson_usefulness",
      gone,
    ),
  ).toContain("Nothing was changed");
  await invalid(
    "withdraw_lesson_usefulness",
    { ...at, expectedRevision: 0 },
    { contentId, expectedRevision: 1 },
  );
});

it("MCPLEARNW-02 saves the one practice note in two calls and withdraws it", async () => {
  const made = stores();
  const note = { ...at, text: "  Invented note  ", ...sample };
  const saved = await twice(made, "save_practice_note", note);
  expect(saved.willChange).toMatchObject({ ...at, text: "Invented note" });
  expect(saved.willChange.confirms).toContain("can't be edited");
  expect(body(saved.second)).toEqual({ changed: true, ...at, saved: true });
  expect(made.fakes.practice.save).toHaveBeenCalledWith(
    token,
    contentId,
    1,
    "Invented note",
  );
  // The local site takes sample information only; the hosted one doesn't ask.
  expect(
    said(await call(made, "save_practice_note", { ...at, text: "Note" })),
  ).toContain("inventedOnly");
  expect(
    body(
      await withHosting(true, () =>
        call(stores(), "save_practice_note", { ...at, text: "Note" }),
      ),
    ).changed,
  ).toBe(false);
  for (const [over, words] of [
    [{ practice: { current: gives(null) } }, "isn't currently eligible"],
    [
      { practice: { current: gives(practiceSource({ version: 2 })) } },
      "the lesson changed",
    ],
    [
      {
        practice: {
          current: gives(practiceSource({ withdrawnAt: new Date() })),
        },
      },
      "withdrawn note",
    ],
    [
      { practice: { current: gives(practiceSource({ response: "Old" })) } },
      "already has its one private note",
    ],
  ] as const)
    expect(await refusedOnce(over, "save_practice_note", note)).toContain(
      words,
    );
  for (const [outcome, words] of [
    ["conflict", "already has its one private note"],
    ["withdrawn", "withdrawn note"],
    ["unavailable", "changed before the note was saved"],
  ])
    expect(
      await refusedTwice(
        { practice: { save: gives(outcome) } },
        "save_practice_note",
        note,
      ),
    ).toContain(words);
  expect(
    body(
      (
        await twice(
          stores({ practice: { save: gives("replayed") } }),
          "save_practice_note",
          note,
        )
      ).second,
    ).saved,
  ).toBe(true);
  await invalid(
    "save_practice_note",
    { ...note, text: " " },
    { ...note, text: "x".repeat(1001) },
    { ...note, inventedOnly: "no" },
    { ...note, version: 0 },
  );

  const withdrawn = await twice(made, "withdraw_practice_note", at);
  expect(withdrawn.willChange).toMatchObject({ text: "Invented note" });
  expect(body(withdrawn.second)).toEqual({
    changed: true,
    ...at,
    withdrawn: true,
  });
  expect(
    await refusedOnce(
      { practice: { history: gives([]) } },
      "withdraw_practice_note",
      at,
    ),
  ).toMatch(/othing was found/);
  expect(
    body(
      await call(
        stores({
          practice: { history: gives([noteRow({ withdrawnAt: new Date() })]) },
        }),
        "withdraw_practice_note",
        at,
      ),
    ),
  ).toEqual({ changed: false, alreadyWithdrawn: true, ...at });
  expect(
    await refusedTwice(
      { practice: { withdraw: gives("unavailable") } },
      "withdraw_practice_note",
      at,
    ),
  ).toContain("no note of yours");
  await invalid("withdraw_practice_note", { contentId });
});

it("MCPLEARNW-03 starts a practice session in two calls, saves a response, requests its one suggestion and withdraws", async () => {
  const made = stores();
  const started = await twice(made, "start_practice_session", {
    contentId,
    ...sample,
  });
  expect(started.willChange).toMatchObject({
    contentId,
    contentVersion: 1,
    prompt: "Invented practice prompt",
  });
  expect(body(started.second)).toEqual({
    changed: true,
    sessionId,
    returnedToOpenSession: false,
  });
  expect(made.fakes.practiceSessions.start).toHaveBeenCalledWith(token, {
    contentId,
    contentVersion: 1,
    goal: "everyday",
    promptVersion: "practice-v1",
  });
  const interview = stores({
    practiceSessions: { start: gives({ kind: "replayed", sessionId }) },
  });
  const again = await twice(interview, "start_practice_session", {
    contentId,
    kind: "interview",
    ...sample,
  });
  expect(again.willChange.prompt).toBe("Invented interview");
  expect(body(again.second).returnedToOpenSession).toBe(true);
  expect(interview.fakes.practiceSessions.start).toHaveBeenCalledWith(
    token,
    expect.objectContaining({ promptVersion: "interview-v1" }),
  );
  expect(
    said(await call(made, "start_practice_session", { contentId })),
  ).toContain("inventedOnly");
  expect(
    await refusedOnce(
      { practiceSessions: { source: gives(null) } },
      "start_practice_session",
      { contentId, kind: "practice", ...sample },
    ),
  ).toContain("isn't currently eligible");
  for (const [kind, words] of [
    ["allowance-needed", "study allowance unit"],
    ["unavailable", "unavailable or withdrawn"],
  ])
    expect(
      await refusedTwice(
        { practiceSessions: { start: gives({ kind }) } },
        "start_practice_session",
        { contentId, ...sample },
      ),
    ).toContain(words);
  await invalid(
    "start_practice_session",
    { contentId: "" },
    { contentId, kind: "exam" },
    { contentId, inventedOnly: "no" },
  );

  const response = {
    sessionId,
    expectedSequence: 1,
    response: "Invented response",
    ...sample,
  };
  expect(
    body(await call(made, "respond_in_practice_session", response)),
  ).toEqual({
    changed: true,
    sessionId,
    sequence: 1,
    comparison: "Invented comparison",
    nextSequence: 2,
  });
  expect(made.fakes.practiceSessions.append).toHaveBeenCalledWith(
    token,
    sessionId,
    { expectedSequence: 1, response: "Invented response" },
  );
  expect(
    body(
      await call(
        stores({
          practiceSessions: { append: gives("replayed"), detail: gives(null) },
        }),
        "respond_in_practice_session",
        response,
      ),
    ),
  ).toMatchObject({ comparison: null, nextSequence: null });
  expect(
    body(
      await call(
        stores({
          practiceSessions: { detail: gives(session({ exchanges: [] })) },
        }),
        "respond_in_practice_session",
        response,
      ),
    ).comparison,
  ).toBeNull();
  expect(
    await refusedOnce(
      { practiceSessions: { append: gives("full") } },
      "respond_in_practice_session",
      response,
    ),
  ).toContain("full or withdrawn");
  expect(
    said(await call(made, "respond_in_practice_session", unticked(response))),
  ).toContain("inventedOnly");
  await invalid(
    "respond_in_practice_session",
    { ...response, expectedSequence: 52 },
    { ...response, response: " " },
    { ...response, sessionId: "" },
    { ...response, inventedOnly: "no" },
  );

  const pair = { sessionId, sequence: 1 };
  const ready = {
    state: "ready",
    text: "Invented suggestion",
    requestedAt: new Date(),
  };
  const suggested = vi
    .fn()
    .mockResolvedValueOnce(session())
    .mockResolvedValue(
      session({
        exchanges: [{ ...session().exchanges[0], suggestion: ready }],
      }),
    );
  const asking = stores({ practiceSessions: { detail: suggested } });
  const asked = await twice(asking, "request_practice_suggestion", pair);
  expect(asked.willChange).toMatchObject({ response: "Invented response" });
  expect(asked.willChange.confirms).toContain("No live AI provider");
  expect(body(asked.second)).toEqual({
    changed: true,
    ...pair,
    state: "ready",
    text: "Invented suggestion",
  });
  expect(asking.fakes.practiceSessions.suggest).toHaveBeenCalledWith(
    token,
    sessionId,
    1,
  );
  expect(
    body(
      (
        await twice(
          stores({ practiceSessions: { suggest: gives("unknown") } }),
          "request_practice_suggestion",
          pair,
        )
      ).second,
    ),
  ).toMatchObject({ state: "unknown", text: null });
  expect(
    body(
      await call(
        stores({ practiceSessions: { detail: suggested } }),
        "request_practice_suggestion",
        pair,
      ),
    ),
  ).toEqual({
    changed: false,
    alreadyRequested: true,
    suggestion: { state: "ready", text: "Invented suggestion" },
  });
  for (const [outcome, words] of [
    ["paused", "paused on this site"],
    ["limit", "3 unfinished AI requests"],
    ["ceiling", "spending ceiling"],
    ["unavailable", "unavailable for a suggestion"],
    ["withdrawn", "was withdrawn"],
  ])
    expect(
      await refusedTwice(
        { practiceSessions: { suggest: gives(outcome) } },
        "request_practice_suggestion",
        pair,
      ),
    ).toContain(words);
  expect(
    await refusedOnce(
      { practiceSessions: { suggest: undefined } },
      "request_practice_suggestion",
      pair,
    ),
  ).toContain("isn't set up");
  expect(
    await refusedOnce(
      { practiceSessions: { detail: gives(null) } },
      "request_practice_suggestion",
      pair,
    ),
  ).toContain("No practice session of yours");
  expect(
    await refusedOnce({}, "request_practice_suggestion", {
      sessionId,
      sequence: 9,
    }),
  ).toMatch(/othing was found/);
  await invalid("request_practice_suggestion", { sessionId, sequence: 0 });

  const withdrawn = await twice(made, "withdraw_practice_session", {
    sessionId,
  });
  expect(withdrawn.willChange).toMatchObject({ sessionId, responses: 1 });
  expect(body(withdrawn.second)).toEqual({
    changed: true,
    sessionId,
    withdrawn: true,
  });
  expect(
    await refusedOnce(
      { practiceSessions: { detail: gives(null) } },
      "withdraw_practice_session",
      { sessionId },
    ),
  ).toContain("No practice session of yours");
  expect(
    body(
      await call(
        stores({
          practiceSessions: {
            detail: gives(session({ withdrawnAt: new Date() })),
          },
        }),
        "withdraw_practice_session",
        { sessionId },
      ),
    ),
  ).toEqual({ changed: false, alreadyWithdrawn: true, sessionId });
  expect(
    await refusedTwice(
      { practiceSessions: { withdraw: gives("unavailable") } },
      "withdraw_practice_session",
      { sessionId },
    ),
  ).toContain("No practice session of yours");
  await invalid("withdraw_practice_session", { sessionId: "" });
});

it("MCPLEARNW-04 chooses an assignment the student is ready for and starts an attempt", async () => {
  const made = stores();
  expect(body(await call(made, "choose_assignment", at))).toEqual({
    changed: true,
    ...at,
    chosen: true,
  });
  expect(made.fakes.activity.chooseAssignment).toHaveBeenCalledWith(
    token,
    contentId,
    1,
  );
  expect(made.fakes.activity.progress).toHaveBeenCalledWith("member");
  // Not in the list the learning path offers: the store is never asked.
  const other = stores();
  expect(
    said(await call(other, "choose_assignment", { contentId, version: 2 })),
  ).toContain("ready for now");
  expect(other.fakes.activity.chooseAssignment).not.toHaveBeenCalled();
  expect(
    await refusedOnce(
      { activity: { chooseAssignment: gives(false) } },
      "choose_assignment",
      at,
    ),
  ).toContain("ready for now");
  expect(
    await refusedOnce(
      { activity: { chooseAssignment: gives(null) } },
      "choose_assignment",
      at,
    ),
  ).toContain("unavailable right now");
  expect(
    await refusedOnce(
      { activity: { session: gives({ kind: "ended" }) } },
      "choose_assignment",
      at,
    ),
  ).toContain("unavailable right now");
  await invalid("choose_assignment", { contentId });

  expect(body(await call(made, "start_assignment_attempt"))).toEqual({
    changed: true,
    attemptId,
  });
  expect(
    await refusedOnce(
      { attempts: { start: gives(null) } },
      "start_assignment_attempt",
    ),
  ).toContain("choose_assignment");
});

it("MCPLEARNW-04 saves a draft, submits in two calls, opens a new draft and deletes an attempt", async () => {
  const made = stores();
  const draft = { attemptId, revision: 3, text: "Invented answer", ...sample };
  expect(body(await call(made, "save_assignment_draft", draft))).toEqual({
    changed: true,
    attemptId,
    revision: 4,
  });
  expect(made.fakes.attempts.save).toHaveBeenCalledWith(
    token,
    attemptId,
    3,
    "Invented answer",
  );
  expect(
    await refusedOnce(
      { attempts: { detail: gives(null) } },
      "save_assignment_draft",
      draft,
    ),
  ).toContain("Only one of your own");
  expect(
    await refusedOnce(
      {
        attempts: {
          save: gives(false),
          detail: gives(attempt({ submittedAt: new Date() })),
        },
      },
      "save_assignment_draft",
      draft,
    ),
  ).toContain("already submitted");
  expect(
    await refusedOnce(
      { attempts: { save: gives(false) } },
      "save_assignment_draft",
      draft,
    ),
  ).toContain("current revision");
  expect(
    said(await call(made, "save_assignment_draft", unticked(draft))),
  ).toContain("inventedOnly");
  await invalid(
    "save_assignment_draft",
    { ...draft, revision: 0 },
    { ...draft, text: "x".repeat(4001) },
    { ...draft, attemptId: "" },
    { ...draft, inventedOnly: "no" },
  );

  const version = { attemptId, revision: 3 };
  const submitted = await twice(made, "submit_assignment_attempt", version);
  expect(submitted.willChange).toMatchObject({
    title: "Invented assignment",
    revision: 3,
  });
  expect(submitted.willChange.confirms).toContain("no reviewer");
  expect(body(submitted.second)).toEqual({
    changed: true,
    attemptId,
    submitted: true,
  });
  expect(made.fakes.attempts.submit).toHaveBeenCalledWith(token, attemptId, 3);
  for (const [found, words] of [
    [attempt({ submittedAt: new Date() }), "already submitted"],
    [attempt({ revision: 9 }), "current revision"],
    [attempt({ savedAt: null }), "at least 20 characters"],
    [attempt({ response: "Short" }), "at least 20 characters"],
    [null, "Only one of your own"],
  ] as const)
    expect(
      await refusedOnce(
        { attempts: { detail: gives(found) } },
        "submit_assignment_attempt",
        version,
      ),
    ).toContain(words);
  expect(
    await refusedTwice(
      { attempts: { submit: gives(false) } },
      "submit_assignment_attempt",
      version,
    ),
  ).toContain("current revision");
  await invalid(
    "submit_assignment_attempt",
    { attemptId, revision: 0 },
    { attemptId: "", revision: 1 },
  );

  const sent = {
    attempts: { detail: gives(attempt({ submittedAt: new Date() })) },
  };
  const revised = await twice(stores(sent), "revise_assignment_attempt", {
    attemptId,
  });
  expect(revised.willChange).toMatchObject({ submissions: 1 });
  expect(body(revised.second)).toEqual({
    changed: true,
    attemptId,
    revising: true,
  });
  expect(
    await refusedOnce({}, "revise_assignment_attempt", { attemptId }),
  ).toContain("only after the current one is submitted");
  expect(
    await refusedTwice(
      { attempts: { ...sent.attempts, revise: gives(false) } },
      "revise_assignment_attempt",
      { attemptId },
    ),
  ).toContain("ten submissions");
  expect(
    (
      await twice(
        stores({
          attempts: {
            detail: gives(
              attempt({ submittedAt: new Date(), submissionCount: undefined }),
            ),
          },
        }),
        "revise_assignment_attempt",
        { attemptId },
      )
    ).willChange.submissions,
  ).toBeNull();
  await invalid("revise_assignment_attempt", {});

  const deleted = await twice(made, "delete_assignment_attempt", { attemptId });
  expect(deleted.willChange.ends).toContain("private feedback copies");
  expect(body(deleted.second)).toEqual({
    changed: true,
    attemptId,
    deleted: true,
  });
  expect(
    await refusedTwice(
      { attempts: { remove: gives(false) } },
      "delete_assignment_attempt",
      { attemptId },
    ),
  ).toContain("wasn't confirmed");
  expect(
    (
      await twice(
        stores({
          attempts: { detail: gives(attempt({ submissionCount: undefined })) },
        }),
        "delete_assignment_attempt",
        { attemptId },
      )
    ).willChange.submissions,
  ).toBeNull();
  expect(
    await refusedOnce(
      { attempts: { detail: gives(null) } },
      "delete_assignment_attempt",
      { attemptId },
    ),
  ).toContain("Only one of your own");
});

it("MCPLEARNW-04 saves and deletes a reflection on a submitted version", async () => {
  const made = stores();
  const reflection = {
    attemptId,
    sequence: 1,
    expectedRevision: 0,
    evidence: "Invented evidence",
    ...sample,
  };
  expect(
    body(await call(made, "save_assignment_reflection", reflection)),
  ).toEqual({ changed: true, attemptId, sequence: 1, revision: 1 });
  expect(made.fakes.attempts.saveReflection).toHaveBeenCalledWith(
    token,
    attemptId,
    1,
    0,
    { evidence: "Invented evidence", gaps: "", intention: "" },
  );
  expect(
    await refusedOnce(
      { attempts: { saveReflection: gives(false) } },
      "save_assignment_reflection",
      reflection,
    ),
  ).toContain("changed or was deleted");
  expect(
    said(await call(made, "save_assignment_reflection", unticked(reflection))),
  ).toContain("inventedOnly");
  await invalid(
    "save_assignment_reflection",
    { ...reflection, sequence: 11 },
    { ...reflection, expectedRevision: -1 },
    { ...reflection, evidence: " " },
    { ...reflection, evidence: "x".repeat(1001) },
    { ...reflection, gaps: "x".repeat(1001) },
    { ...reflection, intention: "x".repeat(1001) },
    { ...reflection, attemptId: "" },
    { ...reflection, inventedOnly: "no" },
  );

  const gone = { attemptId, sequence: 1, expectedRevision: 2 };
  const deleted = await twice(made, "delete_assignment_reflection", gone);
  expect(deleted.willChange).toMatchObject({
    sequence: 1,
    reflection: { evidence: "E", gaps: "G", intention: "I" },
  });
  expect(body(deleted.second)).toEqual({
    changed: true,
    attemptId,
    sequence: 1,
    deleted: true,
  });
  expect(made.fakes.attempts.deleteReflection).toHaveBeenCalledWith(
    token,
    attemptId,
    1,
    2,
  );
  for (const args of [
    { ...gone, expectedRevision: 3 },
    { ...gone, sequence: 2 },
  ])
    expect(
      await refusedOnce({}, "delete_assignment_reflection", args),
    ).toContain("changed or was already deleted");
  expect(
    await refusedOnce(
      { attempts: { detail: gives(attempt({ submissions: undefined })) } },
      "delete_assignment_reflection",
      gone,
    ),
  ).toContain("changed or was already deleted");
  expect(
    await refusedOnce(
      { attempts: { detail: gives(null) } },
      "delete_assignment_reflection",
      gone,
    ),
  ).toContain("Only one of your own");
  expect(
    await refusedTwice(
      { attempts: { deleteReflection: gives(false) } },
      "delete_assignment_reflection",
      gone,
    ),
  ).toContain("changed or was already deleted");
  await invalid(
    "delete_assignment_reflection",
    { ...gone, sequence: 0 },
    { ...gone, expectedRevision: 0 },
  );
});

it("MCPLEARNW-05 saves, changes and deletes a milestone", async () => {
  const made = stores();
  expect(
    body(
      await call(made, "create_milestone", {
        ...milestoneArgs,
        evidenceNote: "Invented evidence note of twenty characters.",
        complete: "yes",
        reminderDate: "2028-02-29",
        reminderTime: "14:30",
      }),
    ),
  ).toEqual({ changed: true, milestoneId, version: 1 });
  expect(made.fakes.activity.createMilestone).toHaveBeenCalledWith(token, {
    goalTitle: "Invented goal",
    milestoneTitle: "Invented milestone",
    evidenceNote: "Invented evidence note of twenty characters.",
    nextAction: "Invented action",
    reminderDate: "2028-02-29",
    reminderTime: "14:30",
    reminderTimezone: "America/Toronto",
    selfReportedComplete: true,
  });
  // The form's own messages, and the sample-only tick.
  expect(
    said(
      await call(made, "create_milestone", {
        ...milestoneArgs,
        goalTitle: "x",
      }),
    ),
  ).toContain("Write a goal between 3 and 160 characters.");
  expect(
    said(await call(made, "create_milestone", unticked(milestoneArgs))),
  ).toContain("Confirm that you used only invented or sample information.");
  for (const id of [null, false])
    expect(
      await refusedOnce(
        { activity: { createMilestone: gives(id) } },
        "create_milestone",
        milestoneArgs,
      ),
    ).toContain("unavailable right now");
  const ended = { activity: { session: gives({ kind: "ended" }) } };
  expect(await refusedOnce(ended, "create_milestone", milestoneArgs)).toContain(
    "unavailable right now",
  );
  await invalid(
    "create_milestone",
    { ...milestoneArgs, complete: "no" },
    { ...milestoneArgs, inventedOnly: "no" },
  );

  const change = { milestoneId, version: 4, ...milestoneArgs };
  expect(body(await call(made, "update_milestone", change))).toEqual({
    changed: true,
    milestoneId,
    version: 5,
  });
  expect(made.fakes.activity.updateMilestone).toHaveBeenCalledWith(
    token,
    milestoneId,
    4,
    expect.objectContaining({
      selfReportedComplete: false,
      reminderDate: null,
    }),
  );
  expect(
    await refusedOnce(
      { activity: { updateMilestone: gives(false) } },
      "update_milestone",
      change,
    ),
  ).toContain("list_milestones");
  expect(
    await refusedOnce(
      { activity: { updateMilestone: gives(null) } },
      "update_milestone",
      change,
    ),
  ).toContain("unavailable right now");
  expect(await refusedOnce(ended, "update_milestone", change)).toContain(
    "unavailable right now",
  );
  expect(
    said(await call(made, "update_milestone", { ...change, nextAction: "x" })),
  ).toContain("Write a next action");
  await invalid(
    "update_milestone",
    { ...change, version: 0 },
    { ...change, complete: "no" },
    { ...change, inventedOnly: "no" },
  );

  const gone = { milestoneId, version: 4 };
  const deleted = await twice(made, "delete_milestone", gone);
  expect(deleted.willChange).toMatchObject({ goalTitle: "Invented goal" });
  expect(body(deleted.second)).toEqual({
    changed: true,
    milestoneId,
    deleted: true,
  });
  expect(made.fakes.activity.deleteMilestone).toHaveBeenCalledWith(
    token,
    milestoneId,
    4,
  );
  expect(
    await refusedOnce({}, "delete_milestone", { milestoneId, version: 3 }),
  ).toContain("list_milestones");
  expect(
    await refusedOnce(
      { activity: { milestones: gives(null) } },
      "delete_milestone",
      gone,
    ),
  ).toContain("unavailable right now");
  expect(
    await refusedTwice(
      { activity: { deleteMilestone: gives(null) } },
      "delete_milestone",
      gone,
    ),
  ).toContain("unavailable right now");
  expect(
    await refusedTwice(
      { activity: { deleteMilestone: gives(false) } },
      "delete_milestone",
      gone,
    ),
  ).toContain("list_milestones");
  await invalid("delete_milestone", { milestoneId });
});

it("MCPLEARNW-06 turns career planning on and off, and keeps its records and drafts", async () => {
  const off = stores({ career: { snapshot: gives(plan(false)) } });
  expect(body(await call(off, "turn_on_career_planning"))).toEqual({
    changed: true,
    on: true,
  });
  expect(off.fakes.career.enable).toHaveBeenCalledWith(token);
  expect(body(await call(stores(), "turn_on_career_planning"))).toEqual({
    changed: false,
    alreadyOn: true,
  });
  const none = { career: { snapshot: gives(null) } };
  expect(await refusedOnce(none, "turn_on_career_planning")).toContain(
    "career planning is unavailable",
  );
  expect(
    await refusedOnce(
      { career: { snapshot: gives(plan(false)), enable: gives(null) } },
      "turn_on_career_planning",
    ),
  ).toContain("career planning is unavailable");
  expect(
    await refusedOnce(
      { career: { snapshot: gives(plan(false)), enable: gives(false) } },
      "turn_on_career_planning",
    ),
  ).toContain("get_career_plan");

  const made = stores();
  const ended = await twice(made, "turn_off_career_planning");
  expect(ended.willChange).toMatchObject({ records: 1, drafts: 1 });
  expect(ended.willChange.ends).toContain("every planning record and draft");
  expect(body(ended.second)).toEqual({ changed: true, off: true });
  expect(body(await call(off, "turn_off_career_planning"))).toEqual({
    changed: false,
    alreadyOff: true,
  });
  expect(await refusedOnce(none, "turn_off_career_planning")).toContain(
    "career planning is unavailable",
  );

  expect(body(await call(made, "add_career_record", recordArgs))).toEqual({
    changed: true,
    added: true,
  });
  expect(made.fakes.career.createEntry).toHaveBeenCalledWith(token, {
    kind: "career",
    title: "Invented plan",
    note: "",
    nextAction: "Compare invented paths",
    selfReportedOutcome: "",
  });
  expect(
    said(await call(made, "add_career_record", { ...recordArgs, kind: "job" })),
  ).toContain("Choose a valid planning kind.");
  expect(
    await refusedOnce(
      { career: { createEntry: gives(false) } },
      "add_career_record",
      recordArgs,
    ),
  ).toContain("turn_on_career_planning");
  const changedRecord = { recordId, version: 2, ...recordArgs };
  expect(body(await call(made, "update_career_record", changedRecord))).toEqual(
    { changed: true, saved: true },
  );
  expect(made.fakes.career.updateEntry).toHaveBeenCalledWith(
    token,
    recordId,
    2,
    expect.objectContaining({ title: "Invented plan" }),
  );
  expect(
    said(
      await call(made, "update_career_record", {
        ...changedRecord,
        title: "x",
      }),
    ),
  ).toContain("Write a title");
  const record = { recordId, version: 2 };
  const removed = await twice(made, "delete_career_record", record);
  expect(removed.willChange).toMatchObject({ recordId, kind: "career" });
  expect(body(removed.second)).toEqual({ changed: true, deleted: true });
  expect(made.fakes.career.deleteEntry).toHaveBeenCalledWith(
    token,
    recordId,
    2,
  );
  expect(
    await refusedOnce({}, "delete_career_record", { recordId, version: 9 }),
  ).toContain("get_career_plan");
  expect(await refusedOnce(none, "delete_career_record", record)).toContain(
    "career planning is unavailable",
  );

  expect(body(await call(made, "add_career_draft", draftArgs))).toEqual({
    changed: true,
    added: true,
  });
  expect(made.fakes.career.createDraft).toHaveBeenCalledWith(token, {
    kind: "proposal",
    title: "Invented proposal",
    body: "Invented proposal text of more than twenty characters.",
  });
  expect(
    said(await call(made, "add_career_draft", { ...draftArgs, text: "Short" })),
  ).toContain("Write a draft between 20 and 4,000 characters.");
  const changedDraft = { draftId, version: 3, ...draftArgs };
  expect(body(await call(made, "update_career_draft", changedDraft))).toEqual({
    changed: true,
    saved: true,
  });
  expect(
    said(
      await call(made, "update_career_draft", {
        ...changedDraft,
        kind: "memo",
      }),
    ),
  ).toContain("Choose a valid draft kind.");
  const exact = { draftId, version: 3 };
  expect(body(await call(made, "approve_career_draft", exact))).toEqual({
    changed: true,
    approved: true,
  });
  expect(made.fakes.career.approveDraft).toHaveBeenCalledWith(
    token,
    draftId,
    3,
  );
  expect(body(await call(made, "revoke_career_draft_approval", exact))).toEqual(
    { changed: true, revoked: true },
  );
  expect(made.fakes.career.revokeDraft).toHaveBeenCalledWith(token, draftId, 3);
  const erased = await twice(made, "delete_career_draft", exact);
  expect(erased.willChange).toMatchObject({ draftId, kind: "proposal" });
  expect(body(erased.second)).toEqual({ changed: true, deleted: true });
  expect(
    await refusedOnce({}, "delete_career_draft", { draftId, version: 9 }),
  ).toContain("get_career_plan");
  expect(await refusedOnce(none, "delete_career_draft", exact)).toContain(
    "career planning is unavailable",
  );

  await invalid("add_career_record", { ...recordArgs, inventedOnly: "no" });
  await invalid("add_career_draft", { ...draftArgs, inventedOnly: "no" });
  await invalid(
    "update_career_record",
    { ...changedRecord, version: 0 },
    { ...changedRecord, inventedOnly: "no" },
  );
  await invalid(
    "update_career_draft",
    { ...changedDraft, draftId: "" },
    { ...changedDraft, inventedOnly: "no" },
  );
  for (const name of [
    "delete_career_record",
    "delete_career_draft",
    "approve_career_draft",
    "revoke_career_draft_approval",
  ])
    await invalid(name, { version: 1 });
});

it("MCPLEARNW-07 saves and completes the starter exercise and withdraws its text in two calls", async () => {
  const made = stores();
  const written = {
    instruction: "Invented instruction of more than twenty characters.",
    verification: "Invented check of more than twenty characters.",
    revision: 0,
  };
  expect(body(await call(made, "save_starter_exercise", written))).toEqual({
    changed: true,
    lessonId: "clear-instructions",
    version: 1,
    completed: false,
    saved: true,
  });
  expect(made.fakes.activity.save).toHaveBeenCalledWith(token, {
    ...written,
    complete: false,
    goal: "everyday",
  });
  const finished = { ...written, revision: 1, complete: "yes", checked: "yes" };
  expect(
    body(
      await call(
        stores({ activity: { save: gives("unchanged") } }),
        "save_starter_exercise",
        finished,
      ),
    ).completed,
  ).toBe(true);
  expect(
    said(
      await call(made, "save_starter_exercise", {
        revision: 0,
        complete: "yes",
      }),
    ),
  ).toContain("write at least 20 characters to complete");
  for (const [outcome, words] of [
    ["withdrawn", "can't be restored"],
    ["conflict", "changed since that revision"],
    ["stale-goal", "direction or session changed"],
    ["unavailable", "direction or session changed"],
  ])
    expect(
      await refusedOnce(
        { activity: { save: gives(outcome) } },
        "save_starter_exercise",
        written,
      ),
    ).toContain(words);
  expect(
    await refusedOnce(
      { activity: { session: gives({ kind: "ended" }) } },
      "save_starter_exercise",
      written,
    ),
  ).toContain("unavailable right now");
  await invalid(
    "save_starter_exercise",
    { ...written, revision: -1 },
    { ...written, complete: "no" },
    { ...written, checked: "no" },
  );

  const gone = await twice(made, "withdraw_starter_exercise", { version: 1 });
  expect(gone.willChange).toMatchObject({
    version: 1,
    instruction: "Invented instruction",
  });
  expect(body(gone.second)).toEqual({
    changed: true,
    lessonId: "clear-instructions",
    version: 1,
    withdrawn: true,
  });
  expect(made.fakes.activity.withdrawExercise).toHaveBeenCalledWith(
    token,
    "clear-instructions",
    1,
    undefined,
  );
  const rows = (...found: unknown[]) => ({
    activity: {
      withExerciseRead: vi.fn(
        async (_token: string, render: (records: unknown[]) => unknown) =>
          render(found),
      ),
    },
  });
  const earlier = stores(
    rows(exercise({ goalAtStart: "work" }), exercise({ goalAtStart: null })),
  );
  const named = await twice(earlier, "withdraw_starter_exercise", {
    version: 1,
    goal: "unattributed",
  });
  expect(body(named.second).withdrawn).toBe(true);
  expect(earlier.fakes.activity.withdrawExercise).toHaveBeenCalledWith(
    token,
    "clear-instructions",
    1,
    "unattributed",
  );
  expect(
    await refusedOnce(rows(), "withdraw_starter_exercise", { version: 1 }),
  ).toMatch(/othing was found/);
  expect(
    await refusedOnce(
      rows(exercise({ lessonId: "another" }), exercise({ version: 2 })),
      "withdraw_starter_exercise",
      { version: 1, goal: "work" },
    ),
  ).toMatch(/othing was found/);
  expect(
    body(
      await call(
        stores(rows(exercise({ withdrawnAt: new Date() }))),
        "withdraw_starter_exercise",
        { version: 1 },
      ),
    ),
  ).toEqual({ changed: false, alreadyWithdrawn: true });
  expect(
    await refusedOnce(
      { activity: { withExerciseRead: gives(null) } },
      "withdraw_starter_exercise",
      { version: 1 },
    ),
  ).toContain("unavailable right now");
  expect(
    await refusedTwice(
      { activity: { withdrawExercise: gives("unavailable") } },
      "withdraw_starter_exercise",
      { version: 1 },
    ),
  ).toContain("no starter exercise record of yours");
  await invalid(
    "withdraw_starter_exercise",
    { version: 0 },
    { version: 1, goal: "play" },
  );
});
