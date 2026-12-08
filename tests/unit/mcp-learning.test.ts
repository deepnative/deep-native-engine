import { expect, it, vi } from "vitest";
import {
  learningReads,
  type LearningStores,
} from "../../src/mcp-learning-tools.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import {
  MCP_TOOL_NAMES,
  READ_ONLY,
  data,
  exactly,
  refused,
} from "../../src/mcp-tools.ts";

// #967 MCPLEARN-01..06 against fakes: a student's key reads the older
// learning pages. Invented people, lessons and records only.
const token = "a".repeat(64),
  when = new Date("2026-12-08T15:00:00Z"),
  at = when.toISOString(),
  attemptId = "11111111-1111-4111-8111-111111111111",
  sessionId = "22222222-2222-4222-8222-222222222222";
const NAMES = [
  "get_learning_progress",
  "search_library",
  "get_library_item",
  "list_practice_notes",
  "list_practice_sessions",
  "get_practice_session",
  "list_assignment_attempts",
  "get_assignment_attempt",
  "list_assignment_readiness",
  "list_milestones",
  "get_career_plan",
  "list_ai_simulations",
];
const tools = learningReads({ data, exactly, refused, READ_ONLY });
type Learning = NonNullable<LearningStores["learning"]>;
const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const item = (id: string, kind: string) => ({
  id,
  version: 2,
  kind,
  title: `Invented ${kind} ${id}`,
  body: `Invented text of ${id}.`,
  owner: "Invented owner",
  sources: "Invented sources.",
  rights: "Invented rights.",
  goals: ["everyday"],
  backgrounds: ["explorer"],
  domains: [],
  prerequisites: "None.",
  rubric: null,
  rubricVersion: null,
  state: "published",
});
const opened = {
  contentId: "SYN-101",
  contentVersion: 2,
  openedAt: when,
  startedAt: when,
  selfAssessedAt: null,
  available: true,
};
const exercise = {
  lessonId: "clear-instructions",
  version: 1,
  instruction: "Invented instruction.",
  verification: null,
  completedAt: null,
  withdrawnAt: null,
  goalAtStart: "everyday",
};
const attempt = { id: attemptId, title: "Invented assignment", revision: 3 };

const stores = (
  over: { [K in keyof Learning]?: Record<string, unknown> } = {},
  session: unknown = { kind: "active", learner: { id: "member-1" } },
) => {
  const learning = {
    activity: {
      lessonActivities: gives([opened]),
      withExerciseRead: vi.fn(
        async (_token: string, render: (rows: unknown[]) => unknown) =>
          render([exercise]),
      ),
      assignmentChoice: gives({ contentId: "SYN-900", contentVersion: 1 }),
      milestones: gives([{ id: "m", goalTitle: "Invented goal", version: 1 }]),
      ...over.activity,
    },
    catalog: {
      search: gives([item("SYN-101", "lesson"), item("SYN-102", "lesson")]),
      published: vi.fn(async (id: string) =>
        id === "SYN-900"
          ? item(id, "assignment")
          : id.startsWith("SYN-10")
            ? item(id, "lesson")
            : null,
      ),
      ...over.catalog,
    },
    usefulness: { list: gives([{ contentId: "SYN-101", choice: "helpful" }]) },
    practice: {
      history: gives([{ id: "SYN-101", response: "Invented note." }]),
    },
    practiceSessions: {
      history: gives({ items: [{ id: sessionId }], nextCursor: "next" }),
      detail: gives({ id: sessionId, exchanges: [{ sequence: 1 }] }),
      ...over.practiceSessions,
    },
    attempts: {
      list: gives([attempt]),
      detail: gives({ ...attempt, response: "Invented draft." }),
      ...over.attempts,
    },
    readiness: {
      list: gives([{ contentId: "SYN-900", eligible: true, requirements: [] }]),
      ...over.readiness,
    },
    career: {
      snapshot: gives({ enabled: true, entries: [], drafts: [] }),
      ...over.career,
    },
    simulations: { list: gives([{ evidenceId: "e", jobs: [] }]) },
  };
  return {
    members: { session: gives(session) },
    learning: learning as unknown as Learning,
    fakes: learning,
  };
};
const call = (made: LearningStores, name: string, args = {}) =>
  tools.find((tool) => tool.name === name)!.run(made, token, args);
const body = (result: ToolResult) => {
  expect(result.isError).toBe(undefined);
  return result.structuredContent as Record<
    string,
    ReturnType<typeof JSON.parse>
  >;
};
const said = (result: ToolResult) => {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
  const [first] = result.content;
  return first && "text" in first ? first.text : "";
};

it("AC2 lists the twelve learning tools last, each read-only", () => {
  expect(tools.map((tool) => tool.name)).toEqual(NAMES);
  expect(MCP_TOOL_NAMES.slice(-NAMES.length)).toEqual(NAMES);
  for (const tool of tools) {
    expect(tool.annotations).toBe(READ_ONLY);
    expect(tool.inputSchema.additionalProperties).toBe(false);
  }
});

it("AC3 refuses arguments the pages wouldn't take, a site without these stores, and a store that fails", async () => {
  const made = stores();
  for (const args of [
    { other: "x" },
    { contentId: 7 },
    { contentId: "" },
    { contentId: "x".repeat(101) },
    {},
  ])
    expect(said(await call(made, "get_library_item", args))).toContain(
      "isn't valid",
    );
  for (const name of NAMES)
    expect(
      said(
        await call(
          { members: made.members },
          name,
          Object.fromEntries(
            (
              tools.find((tool) => tool.name === name)!.inputSchema.required ??
              []
            ).map((key: string) => [key, "x"]),
          ),
        ),
      ),
    ).toContain("isn't set up");
  const failing = stores({
    activity: {
      lessonActivities: vi.fn(async () => {
        throw Error("Lesson activity unavailable");
      }),
    },
  });
  expect(said(await call(failing, "get_learning_progress"))).toContain(
    "can't be read right now",
  );
});

it("MCPLEARN-01 reads private activity as the page shows it, or nothing without the account", async () => {
  const made = stores();
  expect(body(await call(made, "get_learning_progress"))).toEqual({
    lessons: [{ ...opened, openedAt: at, startedAt: at }],
    starterExercise: [exercise],
    attempts: [attempt],
    usefulness: [{ contentId: "SYN-101", choice: "helpful" }],
  });
  expect(made.fakes.activity.lessonActivities).toHaveBeenCalledWith(token);
  for (const over of [
    { attempts: { list: gives(null) } },
    { activity: { withExerciseRead: gives(null) } },
  ])
    expect(said(await call(stores(over), "get_learning_progress"))).toContain(
      "learning records are unavailable",
    );
});

it("MCPLEARN-02 MCPLEARN-06 searches the library and returns a lesson's text only once its owner opened it, recording nothing", async () => {
  const made = stores();
  const found = body(
    await call(made, "search_library", { q: "invented", goal: "everyday" }),
  );
  expect(made.fakes.catalog.search).toHaveBeenCalledWith({
    q: "invented",
    goal: "everyday",
    background: undefined,
    domain: undefined,
  });
  expect(
    found.items.map((entry: { contentId: string; opened: boolean }) => [
      entry.contentId,
      entry.opened,
    ]),
  ).toEqual([
    ["SYN-101", true],
    ["SYN-102", false],
  ]);
  expect(JSON.stringify(found)).not.toContain("Invented text");
  await call(made, "search_library");
  expect(made.fakes.catalog.search).toHaveBeenLastCalledWith({
    q: "",
    goal: undefined,
    background: undefined,
    domain: undefined,
  });

  expect(
    body(await call(made, "get_library_item", { contentId: "SYN-101" })),
  ).toMatchObject({
    contentId: "SYN-101",
    version: 2,
    text: "Invented text of SYN-101.",
    sources: "Invented sources.",
    activity: { openedAt: at },
  });
  expect(
    said(await call(made, "get_library_item", { contentId: "SYN-102" })),
  ).toContain("haven't opened this version yet");
  // An older opened version, or one no longer available, isn't an opening.
  for (const entry of [
    { ...opened, contentVersion: 1 },
    { ...opened, available: false },
  ])
    expect(
      said(
        await call(
          stores({ activity: { lessonActivities: gives([entry]) } }),
          "get_library_item",
          { contentId: "SYN-101" },
        ),
      ),
    ).toContain("haven't opened this version yet");
  // Other published items are shown as their page shows them.
  expect(
    body(await call(made, "get_library_item", { contentId: "SYN-900" })),
  ).toMatchObject({ kind: "assignment", activity: null });
  expect(
    said(await call(made, "get_library_item", { contentId: "NOPE-1" })),
  ).toContain("Only published versions");
  // The keys of the fake show there is nothing to record an opening with.
  expect(Object.keys(made.fakes.activity)).not.toContain("openLesson");

  const ended = stores({}, { kind: "expired" });
  for (const [name, args] of [
    ["search_library", {}],
    ["get_library_item", { contentId: "SYN-101" }],
    ["list_assignment_readiness", {}],
  ] as const)
    expect(said(await call(ended, name, args))).toContain(
      "learning records are unavailable",
    );
  expect(ended.fakes.catalog.search).not.toHaveBeenCalled();
  expect(ended.fakes.catalog.published).not.toHaveBeenCalled();
});

it("MCPLEARN-03 reads practice notes and sessions, and only the owner's session", async () => {
  const made = stores();
  expect(body(await call(made, "list_practice_notes"))).toEqual({
    notes: [{ id: "SYN-101", response: "Invented note." }],
  });
  expect(body(await call(made, "list_practice_sessions"))).toEqual({
    sessions: [{ id: sessionId }],
    nextCursor: "next",
  });
  expect(made.fakes.practiceSessions.history).toHaveBeenLastCalledWith(
    token,
    undefined,
  );
  await call(made, "list_practice_sessions", { after: "next" });
  expect(made.fakes.practiceSessions.history).toHaveBeenLastCalledWith(
    token,
    "next",
  );
  expect(body(await call(made, "get_practice_session", { sessionId }))).toEqual(
    { id: sessionId, exchanges: [{ sequence: 1 }] },
  );
  expect(made.fakes.practiceSessions.detail).toHaveBeenCalledWith(
    token,
    sessionId,
  );
  const none = stores({
    practiceSessions: { history: gives(null), detail: gives(null) },
  });
  expect(said(await call(none, "list_practice_sessions"))).toContain(
    "Start again without `after`",
  );
  expect(
    said(await call(none, "get_practice_session", { sessionId })),
  ).toContain("No practice session of yours");
});

it("MCPLEARN-04 reads attempts and readiness with the chosen assignment", async () => {
  const made = stores();
  expect(body(await call(made, "list_assignment_attempts"))).toEqual({
    attempts: [attempt],
  });
  expect(
    body(await call(made, "get_assignment_attempt", { attemptId })),
  ).toEqual({ ...attempt, response: "Invented draft." });
  expect(made.fakes.attempts.detail).toHaveBeenCalledWith(token, attemptId);
  expect(body(await call(made, "list_assignment_readiness"))).toEqual({
    assignments: [{ contentId: "SYN-900", eligible: true, requirements: [] }],
    chosen: { contentId: "SYN-900", contentVersion: 1 },
  });
  expect(made.fakes.activity.assignmentChoice).toHaveBeenCalledWith("member-1");
  const none = stores({
    attempts: { list: gives(null), detail: gives(null) },
    readiness: { list: gives(null) },
  });
  expect(said(await call(none, "list_assignment_attempts"))).toContain(
    "learning records are unavailable",
  );
  expect(
    said(await call(none, "get_assignment_attempt", { attemptId })),
  ).toContain("Only one of your own saved attempts");
  expect(said(await call(none, "list_assignment_readiness"))).toContain(
    "learning records are unavailable",
  );
});

it("MCPLEARN-05 reads milestones, the career plan and simulation permissions", async () => {
  const made = stores();
  expect(body(await call(made, "list_milestones"))).toEqual({
    milestones: [{ id: "m", goalTitle: "Invented goal", version: 1 }],
  });
  expect(body(await call(made, "get_career_plan"))).toEqual({
    enabled: true,
    entries: [],
    drafts: [],
  });
  expect(body(await call(made, "list_ai_simulations"))).toEqual({
    permissions: [{ evidenceId: "e", jobs: [] }],
  });
  const none = stores({
    activity: { milestones: gives(null) },
    career: { snapshot: gives(null) },
  });
  for (const name of ["list_milestones", "get_career_plan"])
    expect(said(await call(none, name))).toContain(
      "learning records are unavailable",
    );
});
