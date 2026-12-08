import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { deterministicRegistry } from "../../src/adapters.ts";
import { agentKeyStore } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import { assignmentReadinessStore } from "../../src/assignment-readiness.ts";
import { attemptStore } from "../../src/attempts.ts";
import { careerStore } from "../../src/career.ts";
import { catalogStore, type DraftContent } from "../../src/catalog.ts";
import { evidenceStore, fileObjectStorage } from "../../src/evidence.ts";
import { localAiConsentStore } from "../../src/local-ai-consent.ts";
import { MCP_TOOL_NAMES } from "../../src/mcp-tools.ts";
import { signOutMember } from "../../src/member-email-access.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { practiceSessionStore } from "../../src/practice-sessions.ts";
import { practiceStore } from "../../src/practice.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { migrate, store } from "../../src/store.ts";
import { usefulnessStore } from "../../src/usefulness.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #967 MCPLEARN-01..06 on real PostgreSQL through the real learning stores: a
// student's agent key reads what the student's own older learning pages show,
// and reading never records that a lesson was opened. Invented people,
// lessons, notes and plans only.
const pool = testPool(),
  members = store(pool),
  secret = "mcp-learning-integration-test",
  catalog = catalogStore(pool),
  attempts = attemptStore(pool),
  practice = practiceStore(pool),
  sessions = practiceSessionStore(pool),
  career = careerStore(pool),
  usefulness = usefulnessStore(pool),
  readiness = assignmentReadinessStore(pool),
  keys = agentKeyStore(pool, Buffer.alloc(32, 12)),
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000";
let storage = "",
  application: ReturnType<typeof app>,
  simulations: ReturnType<typeof localAiConsentStore>;
const LESSON = "SYN-967",
  UNOPENED = "SYN-968",
  ASSIGNMENT = "SYN-969";
const token = () => randomBytes(32).toString("hex");
/** Dates as text, as the tools answer them. */
const plain = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T;

async function member() {
  const value = token();
  await members.create(value, { background: "explorer", goal: "everyday" });
  const session = await members.session(value);
  if (session.kind !== "active") throw Error("Invented member missing");
  const created = await withLoopback(application, (s) =>
    request(s)
      .post("/account/agent-keys")
      .set("Host", host)
      .set("Origin", origin)
      .set("Cookie", `${COOKIE}=${value}`)
      .type("form")
      .send({ csrf: csrf(value, secret), name: "Laptop" }),
  );
  const key = /dne_agent_[a-f0-9]{64}/.exec(created.text)?.[0];
  if (!key) throw Error("No key on the page");
  return { token: value, key, id: session.learner.id };
}
type Answer = {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: ReturnType<typeof JSON.parse>;
};
const rpc = (key: string, method: string, params: object) =>
  withLoopback(application, (s) =>
    request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer ${key}`)
      .send({ jsonrpc: "2.0", id: 1, method, params }),
  );
const tool = async (
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const answered = await rpc(key, "tools/call", { name, arguments: args });
  expect(answered.status).toBe(200);
  if (!answered.body.result) throw Error(JSON.stringify(answered.body.error));
  return answered.body.result as Answer;
};
const read = async (
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const answer = await tool(key, name, args);
  expect(answer.isError, `${name}: ${answer.content[0]!.text}`).toBe(undefined);
  return answer.structuredContent;
};
const refusal = async (
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const answer = await tool(key, name, args);
  expect(answer.isError, name).toBe(true);
  expect(answer.structuredContent, name).toBeUndefined();
  return answer.content[0]!.text!;
};
const opened = async (memberId: string) =>
  (
    await pool.query(
      "SELECT content_id FROM lesson_activity WHERE member_id=$1 ORDER BY 1",
      [memberId],
    )
  ).rows.map((row: { content_id: string }) => row.content_id);

beforeAll(async () => {
  await migrate(pool);
  await pool.query(
    "TRUNCATE adapter_jobs, principals, cohorts, content_versions CASCADE",
  );
  storage = await mkdtemp(join(tmpdir(), "dne-mcp-learning-"));
  simulations = localAiConsentStore(
    pool,
    fileObjectStorage(storage),
    deterministicRegistry({}, "test"),
  );
  application = app(members, {
    origin,
    secret,
    mode: "test" as const,
    memberExport: memberExportStore(pool),
    catalog,
    attempts,
    practice,
    practiceSessions: sessions,
    career,
    usefulness,
    assignmentReadiness: readiness,
    localAiConsent: simulations,
    agentKeys: keys,
  });
  const editor = token(),
    reviewer = token(),
    auth = authorizationStore(pool),
    until = new Date(Date.now() + 86_400_000);
  await auth.provisionStaff(editor, "editor", until);
  await auth.provisionStaff(reviewer, "reviewer", until);
  const lesson: DraftContent = {
    id: LESSON,
    version: 1,
    kind: "lesson",
    origin: "curated",
    title: "Invented lesson on checking a claim",
    body: "Compare only invented examples. Check every claim against this exact source.",
    owner: "Invented editor",
    sources: "Original invented work",
    rights: "Owned invented work",
    goals: [],
    backgrounds: [],
    domains: [],
    prerequisites: "None",
    rubric: null,
    rubricVersion: null,
  };
  for (const draft of [
    lesson,
    {
      ...lesson,
      id: UNOPENED,
      title: "Invented lesson nobody opened",
      body: "Invented text that only an opened lesson shows.",
    },
    {
      ...lesson,
      id: ASSIGNMENT,
      kind: "assignment" as const,
      title: "Invented private assignment",
      body: "An invented brief",
    },
  ]) {
    expect(await catalog.createDraft(editor, draft)).toBe(true);
    expect(await catalog.submit(editor, draft.id, 1)).toBe(true);
    expect(await catalog.approve(reviewer, draft.id, 1, true)).toBe(true);
    expect(await catalog.publish(editor, draft.id, 1)).toBe(true);
  }
});
afterAll(async () => {
  await pool.end();
  await rm(storage, { recursive: true, force: true });
});

it("MCPLEARN-01 MCPLEARN-02 a student's key reads its owner's private activity and the library, and a lesson's text only for a version the owner opened, without recording an opening", async () => {
  const owner = await member(),
    other = await member();
  // A key that can't make changes has every one of these tools.
  const names = (
    (await rpc(owner.key, "tools/list", {})).body.result.tools as {
      name: string;
    }[]
  ).map((t) => t.name);
  expect(names).toEqual(MCP_TOOL_NAMES);
  expect(names).toContain("get_learning_progress");

  expect(
    (await members.openLesson(owner.token, LESSON, 1)) && true,
  ).toBeTruthy();
  for (const action of ["start", "complete"] as const)
    expect(await members.advanceLesson(owner.token, LESSON, 1, action)).toBe(
      true,
    );
  expect(await usefulness.save(owner.token, LESSON, 1, "helpful", 0)).toBe(
    true,
  );

  expect(
    await members.save(owner.token, {
      instruction: "Invented instruction for the starter exercise.",
      verification: "Invented check against the sample.",
      complete: false,
      revision: 0,
      goal: "everyday",
    }),
  ).toBe("saved");

  const progress = await read(owner.key, "get_learning_progress");
  expect(progress.lessons).toEqual(
    plain(await members.lessonActivities(owner.token)),
  );
  expect(progress.lessons).toHaveLength(1);
  expect(progress.lessons[0]).toMatchObject({
    contentId: LESSON,
    contentVersion: 1,
  });
  expect(progress.usefulness).toEqual(
    plain(await usefulness.list(owner.token)),
  );
  expect(progress.usefulness[0]).toMatchObject({ choice: "helpful" });
  expect(progress.starterExercise).toMatchObject([
    { instruction: "Invented instruction for the starter exercise." },
  ]);
  expect(progress.attempts).toEqual([]);
  // The other member's activity is their own: nothing of the owner's.
  expect((await read(other.key, "get_learning_progress")).lessons).toEqual([]);

  const found = await read(owner.key, "search_library", { q: "checking" });
  expect(found.items).toEqual([
    expect.objectContaining({
      contentId: LESSON,
      version: 1,
      kind: "lesson",
      title: "Invented lesson on checking a claim",
      opened: true,
    }),
  ]);
  expect(JSON.stringify(found)).not.toContain("Compare only invented");
  const all = await read(other.key, "search_library");
  expect(
    all.items.map((item: { contentId: string; opened: boolean }) => [
      item.contentId,
      item.opened,
    ]),
  ).toEqual(
    expect.arrayContaining([
      [LESSON, false],
      [UNOPENED, false],
      [ASSIGNMENT, false],
    ]),
  );

  const item = await read(owner.key, "get_library_item", { contentId: LESSON });
  expect(item).toMatchObject({
    contentId: LESSON,
    version: 1,
    text: "Compare only invented examples. Check every claim against this exact source.",
    sources: "Original invented work",
    rights: "Owned invented work",
    activity: { contentId: LESSON, contentVersion: 1 },
  });
  // An assignment's brief needs no opening record.
  expect(
    await read(other.key, "get_library_item", { contentId: ASSIGNMENT }),
  ).toMatchObject({ kind: "assignment", text: "An invented brief" });

  // A lesson nobody opened: no text, and reading records no opening.
  for (const [who, contentId] of [
    [owner, UNOPENED],
    [other, LESSON],
  ] as const) {
    const said = await refusal(who.key, "get_library_item", { contentId });
    expect(said).toContain("haven't opened this version yet");
    expect(said).not.toContain("Invented text");
  }
  expect(await opened(owner.id)).toEqual([LESSON]);
  expect(await opened(other.id)).toEqual([]);
  expect(
    await refusal(owner.key, "get_library_item", { contentId: "SYN-000" }),
  ).toBe("Only published versions appear in the learning library.");
});

it("MCPLEARN-03 MCPLEARN-04 a student's key reads its owner's practice notes and sessions and assignment attempts, and none of another member's", async () => {
  const owner = await member(),
    other = await member();
  await members.openLesson(owner.token, LESSON, 1);
  expect(
    await practice.save(owner.token, LESSON, 1, "Invented private note"),
  ).toBeTruthy();
  const started = await sessions.start(owner.token, {
    contentId: LESSON,
    contentVersion: 1,
    goal: "everyday",
    promptVersion: "practice-v1",
  });
  if (started.kind !== "started") throw Error("Invented session not started");
  await sessions.append(owner.token, started.sessionId, {
    expectedSequence: 1,
    response: "Invented practice response",
  });

  const notes = await read(owner.key, "list_practice_notes");
  expect(notes.notes).toEqual(plain(await practice.history(owner.token)));
  expect(JSON.stringify(notes)).toContain("Invented private note");
  expect((await read(other.key, "list_practice_notes")).notes).toEqual([]);

  const page = await read(owner.key, "list_practice_sessions");
  expect(page).toEqual(
    plain(
      await sessions.history(owner.token).then((history) => ({
        sessions: history!.items,
        nextCursor: history!.nextCursor,
      })),
    ),
  );
  expect(page.sessions).toHaveLength(1);
  const session = await read(owner.key, "get_practice_session", {
    sessionId: started.sessionId,
  });
  expect(session).toEqual(
    plain(await sessions.detail(owner.token, started.sessionId)),
  );
  expect(JSON.stringify(session)).toContain("Invented practice response");
  expect((await read(other.key, "list_practice_sessions")).sessions).toEqual(
    [],
  );
  expect(
    await refusal(other.key, "get_practice_session", {
      sessionId: started.sessionId,
    }),
  ).toBe("No practice session of yours has that reference.");
  expect(
    await refusal(owner.key, "list_practice_sessions", { after: "invented" }),
  ).toContain("Start again without `after`");

  expect(await members.chooseAssignment(owner.token, ASSIGNMENT, 1)).toBe(true);
  const attemptId = (await attempts.start(owner.token))!;
  expect(
    await attempts.save(owner.token, attemptId, 1, "Invented private answer"),
  ).toBe(true);
  expect(await attempts.submit(owner.token, attemptId, 2)).toBe(true);
  expect(
    await attempts.saveReflection(owner.token, attemptId, 1, 0, {
      evidence: "Invented private reflection",
      gaps: "",
      intention: "",
    }),
  ).toBe(true);

  const list = await read(owner.key, "list_assignment_attempts");
  expect(list.attempts).toEqual(plain(await attempts.list(owner.token)));
  expect(list.attempts).toHaveLength(1);
  expect(JSON.stringify(list)).not.toContain("Invented private answer");
  const attempt = await read(owner.key, "get_assignment_attempt", {
    attemptId,
  });
  expect(attempt).toEqual(plain(await attempts.detail(owner.token, attemptId)));
  expect(JSON.stringify(attempt)).toContain("Invented private answer");
  expect(attempt.submissions[0].reflection).toMatchObject({
    evidence: "Invented private reflection",
  });
  expect((await read(other.key, "list_assignment_attempts")).attempts).toEqual(
    [],
  );
  expect(
    await refusal(other.key, "get_assignment_attempt", { attemptId }),
  ).toBe("Only one of your own saved attempts can be read.");

  const ready = await read(owner.key, "list_assignment_readiness");
  expect(ready.assignments).toEqual(plain(await readiness.list(owner.token)));
  expect(ready.chosen).toEqual(plain(await members.assignmentChoice(owner.id)));
  expect(ready.chosen).toMatchObject({ contentId: ASSIGNMENT });
  expect((await read(other.key, "list_assignment_readiness")).chosen).toBe(
    null,
  );
  expect(
    (await read(owner.key, "get_learning_progress")).attempts,
  ).toHaveLength(1);
});

it("MCPLEARN-05 MCPLEARN-06 a student's key reads its owner's milestones, career planning and simulation permissions, and nothing once the owner's session ends", async () => {
  const owner = await member(),
    other = await member();
  await members.createMilestone(owner.token, {
    goalTitle: "Invented private goal",
    milestoneTitle: "Invented private milestone",
    evidenceNote: "Invented private evidence",
    nextAction: "Invented private action",
    reminderDate: null,
    reminderTime: null,
    reminderTimezone: null,
    selfReportedComplete: false,
  });
  await career.enable(owner.token);
  await career.createEntry(owner.token, {
    kind: "career",
    title: "Invented career plan",
    note: "Private invented note",
    nextAction: "Compare invented paths",
    selfReportedOutcome: "Private invented outcome",
  });
  await career.createDraft(owner.token, {
    kind: "proposal",
    title: "Invented private proposal",
    body: "Private invented proposal details for an unsent practice draft.",
  });
  // A simulation permission on one clean invented evidence version.
  const evidence = evidenceStore(pool, fileObjectStorage(storage), secret);
  const uploaded = await evidence.upload(owner.token, {
    name: "Invented source.txt",
    mediaType: "text/plain",
    data: Buffer.from("Invented source text for a simulation"),
    consent: {
      rightsConfirmed: true,
      privateReview: true,
      communityPublication: false,
    },
  });
  if (uploaded.kind !== "created") throw Error("Invented upload failed");
  await evidence.transitionQuarantine(uploaded.id, "clean");
  expect((await simulations.grant(owner.token, uploaded.id)).kind).toBe(
    "granted",
  );

  const milestones = await read(owner.key, "list_milestones");
  expect(milestones.milestones).toEqual(
    plain(await members.milestones(owner.token)),
  );
  expect(milestones.milestones[0]).toMatchObject({
    goalTitle: "Invented private goal",
  });
  expect((await read(other.key, "list_milestones")).milestones).toEqual([]);

  const plan = await read(owner.key, "get_career_plan");
  expect(plan).toEqual(plain(await career.snapshot(owner.token)));
  expect(JSON.stringify(plan)).toContain("Invented career plan");
  expect(plan.drafts).toMatchObject([
    { title: "Invented private proposal", approved: false },
  ]);
  expect(
    JSON.stringify(await read(other.key, "get_career_plan")),
  ).not.toContain("Invented career plan");

  const permitted = await read(owner.key, "list_ai_simulations");
  expect(permitted).toEqual({
    permissions: plain(await simulations.list(owner.token)),
  });
  expect(permitted.permissions).toMatchObject([
    { evidenceId: uploaded.id, name: "Invented source.txt", withdrawnAt: null },
  ]);
  expect((await read(other.key, "list_ai_simulations")).permissions).toEqual(
    [],
  );

  // Reading changed nothing of the owner's.
  expect(plain(await members.milestones(owner.token))).toEqual(
    milestones.milestones,
  );

  // Invalid arguments are refused before any store is asked.
  expect(await refusal(owner.key, "list_milestones", { extra: "x" })).toBe(
    "That request isn't valid. Check the arguments and try again.",
  );
  expect(await refusal(owner.key, "get_library_item", {})).toBe(
    "That request isn't valid. Check the arguments and try again.",
  );

  // MCPLEARN-06: the owner's session ends, and the key reads nothing more.
  await signOutMember(pool, owner.token, true);
  for (const name of [
    "get_learning_progress",
    "search_library",
    "list_practice_notes",
    "list_assignment_attempts",
    "list_milestones",
    "get_career_plan",
  ]) {
    const answered = await rpc(owner.key, "tools/call", {
      name,
      arguments: {},
    });
    expect(JSON.stringify(answered.body), name).not.toContain(
      "Invented private",
    );
    expect(
      answered.body.error ?? answered.body.result.isError,
      name,
    ).toBeTruthy();
  }
});
