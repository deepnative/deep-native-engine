import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { deterministicRegistry } from "../../src/adapters.ts";
import { agentChangeLog } from "../../src/agent-changes.ts";
import { agentKeyStore } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import { assignmentReadinessStore } from "../../src/assignment-readiness.ts";
import { attemptStore } from "../../src/attempts.ts";
import { careerStore } from "../../src/career.ts";
import { catalogStore, type DraftContent } from "../../src/catalog.ts";
import { fileObjectStorage } from "../../src/evidence.ts";
import { localAiConsentStore } from "../../src/local-ai-consent.ts";
import { MCP_TOOL_NAMES } from "../../src/mcp-tools.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { practiceSessionStore } from "../../src/practice-sessions.ts";
import { practiceStore } from "../../src/practice.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { migrate, store } from "../../src/store.ts";
import { usefulnessStore } from "../../src/usefulness.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #969 MCPLEARNW-01..08 on real PostgreSQL through the real learning stores: a
// student's agent, with a key that can make changes, does what the student's
// older learning pages do. Invented people, lessons, notes and plans only.
const pool = testPool(),
  members = store(pool),
  secret = "mcp-learning-write-integration-test",
  catalog = catalogStore(pool),
  attempts = attemptStore(pool),
  practice = practiceStore(pool),
  sessions = practiceSessionStore(pool, { suggestions: { mode: "test" } }),
  career = careerStore(pool),
  usefulness = usefulnessStore(pool),
  readiness = assignmentReadinessStore(pool),
  keys = agentKeyStore(pool, Buffer.alloc(32, 13)),
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000";
let storage = "",
  application: ReturnType<typeof app>,
  simulations: ReturnType<typeof localAiConsentStore>;
const LESSON = "SYN-971",
  OTHER = "SYN-972",
  ASSIGNMENT = "SYN-973";
const token = () => randomBytes(32).toString("hex");

async function member(canChange = true) {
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
      .send({
        csrf: csrf(value, secret),
        name: "Desk",
        ...(canChange ? { changes: "yes" } : {}),
      }),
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
const done = async (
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
  return answer.content[0]!.text!;
};
/** Both calls of a two-step tool; the first must change nothing. */
const confirmed = async (
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const first = await done(key, name, args);
  expect(first.changed, name).toBe(false);
  const second = await done(key, name, {
    ...args,
    confirmationCode: first.confirmationCode,
  });
  expect(second.changed, name).toBe(true);
  return { willChange: first.willChange, ...second };
};
const sample = { inventedOnly: "yes" };

beforeAll(async () => {
  await migrate(pool);
  await pool.query(
    "TRUNCATE adapter_jobs, principals, cohorts, content_versions CASCADE",
  );
  storage = await mkdtemp(join(tmpdir(), "dne-mcp-learning-w-"));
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
    agentChanges: agentChangeLog(pool),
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
      id: OTHER,
      title: "Invented second lesson",
      body: "Invented second lesson text.",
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

it("MCPLEARNW-01 MCPLEARNW-02 MCPLEARNW-08 a changing key opens, starts and completes a lesson, answers whether it was useful and keeps the one practice note; a reading key has none of these tools", async () => {
  const owner = await member(),
    reader = await member(false);
  const names = (
    (await rpc(reader.key, "tools/list", {})).body.result.tools as {
      name: string;
    }[]
  ).map((t) => t.name);
  expect(names).toEqual(MCP_TOOL_NAMES);
  const unknown = await rpc(reader.key, "tools/call", {
    name: "open_lesson",
    arguments: { contentId: LESSON, version: 1 },
  });
  expect(unknown.body.error.message).toBe("Unknown tool: open_lesson");
  expect(await members.lessonActivities(reader.token)).toEqual([]);

  const at = { contentId: LESSON, version: 1 };
  // Not opened yet: nothing to start.
  expect(await refusal(owner.key, "start_lesson", at)).toContain(
    "this lesson version changed",
  );
  expect(await done(owner.key, "open_lesson", at)).toMatchObject({
    changed: true,
    opened: true,
  });
  expect(
    await refusal(owner.key, "open_lesson", { contentId: LESSON, version: 2 }),
  ).toContain("this lesson version changed");
  expect(await refusal(owner.key, "complete_lesson", at)).toContain(
    "hasn't been started",
  );
  await done(owner.key, "start_lesson", at);
  // The first completing call alone changes nothing.
  const first = await done(owner.key, "complete_lesson", at);
  expect(first.changed).toBe(false);
  expect(
    (await members.lessonActivities(owner.token))[0]!.selfAssessedAt,
  ).toBeNull();
  await done(owner.key, "complete_lesson", {
    ...at,
    confirmationCode: first.confirmationCode,
  });
  expect(
    (await members.lessonActivities(owner.token))[0]!.selfAssessedAt,
  ).not.toBeNull();
  expect(await done(owner.key, "complete_lesson", at)).toMatchObject({
    changed: false,
    alreadyComplete: true,
  });

  const answer = { ...at, choice: "helpful", expectedRevision: 0 };
  expect(await done(owner.key, "save_lesson_usefulness", answer)).toMatchObject(
    { revision: 1 },
  );
  expect(await refusal(owner.key, "save_lesson_usefulness", answer)).toContain(
    "Nothing was changed",
  );
  await done(owner.key, "save_lesson_usefulness", {
    ...answer,
    choice: "not_yet",
    expectedRevision: 1,
  });
  expect(await usefulness.list(owner.token)).toMatchObject([
    { contentId: LESSON, choice: "not_yet", revision: 2 },
  ]);
  await confirmed(owner.key, "withdraw_lesson_usefulness", {
    ...at,
    expectedRevision: 2,
  });
  expect(await usefulness.list(owner.token)).toEqual([]);

  const note = { ...at, text: "Invented private note", ...sample };
  const saved = await confirmed(owner.key, "save_practice_note", note);
  expect(saved.willChange.confirms).toContain("can't be edited");
  expect(await refusal(owner.key, "save_practice_note", note)).toContain(
    "already has its one private note",
  );
  expect(
    await refusal(owner.key, "save_practice_note", {
      ...at,
      text: "Invented",
    }),
  ).toContain("inventedOnly");
  expect(await practice.history(owner.token)).toMatchObject([
    { id: LESSON, response: "Invented private note", withdrawnAt: null },
  ]);
  const gone = await confirmed(owner.key, "withdraw_practice_note", at);
  expect(gone.willChange.text).toBe("Invented private note");
  const [withdrawn] = await practice.history(owner.token);
  expect(withdrawn!.response).toBeNull();
  expect(withdrawn!.withdrawnAt).not.toBeNull();
  expect(await refusal(owner.key, "save_practice_note", note)).toContain(
    "withdrawn note",
  );

  // AC6: each change is recorded with the key, done or refused.
  const record = (
    await pool.query(
      "SELECT tool,outcome FROM agent_change_events WHERE principal_id=$1",
      [owner.id],
    )
  ).rows as { tool: string; outcome: string }[];
  expect(record).toEqual(
    expect.arrayContaining([
      { tool: "complete_lesson", outcome: "changed" },
      { tool: "save_practice_note", outcome: "changed" },
      { tool: "start_lesson", outcome: "refused" },
    ]),
  );
});

it("MCPLEARNW-03 a changing key runs a practice session: starts it in two calls, saves a response, requests its one simulated suggestion and withdraws it", async () => {
  const owner = await member(),
    other = await member();
  const started = await confirmed(owner.key, "start_practice_session", {
    contentId: LESSON,
    ...sample,
  });
  expect(started.willChange).toMatchObject({
    contentId: LESSON,
    contentVersion: 1,
    goal: "everyday",
  });
  const sessionId = started.sessionId as string;
  expect(started.returnedToOpenSession).toBe(false);
  // Starting again returns to the open session.
  expect(
    await confirmed(owner.key, "start_practice_session", {
      contentId: LESSON,
      ...sample,
    }),
  ).toMatchObject({ sessionId, returnedToOpenSession: true });

  const response = {
    sessionId,
    expectedSequence: 1,
    response: "Invented practice response with enough words to compare",
    ...sample,
  };
  const saved = await done(owner.key, "respond_in_practice_session", response);
  expect(saved).toMatchObject({ sequence: 1, nextSequence: 2 });
  const detail = (await sessions.detail(owner.token, sessionId))!;
  expect(detail.exchanges).toMatchObject([
    { sequence: 1, response: response.response, comparison: saved.comparison },
  ]);
  expect(
    await refusal(owner.key, "respond_in_practice_session", {
      ...response,
      expectedSequence: 5,
    }),
  ).toContain("full or withdrawn");
  // Another member's key can't write into it.
  expect(
    await refusal(other.key, "respond_in_practice_session", {
      ...response,
      expectedSequence: 2,
    }),
  ).toContain("full or withdrawn");

  const pair = { sessionId, sequence: 1 };
  const suggested = await confirmed(
    owner.key,
    "request_practice_suggestion",
    pair,
  );
  expect(suggested.willChange.confirms).toContain("No live AI provider");
  const after = (await sessions.detail(owner.token, sessionId))!;
  expect(after.exchanges[0]!.suggestion).toMatchObject({
    state: suggested.state,
    text: suggested.text,
  });
  expect(
    await done(owner.key, "request_practice_suggestion", pair),
  ).toMatchObject({ changed: false, alreadyRequested: true });
  expect(await refusal(other.key, "request_practice_suggestion", pair)).toBe(
    "No practice session of yours has that reference.",
  );

  expect(
    await refusal(other.key, "withdraw_practice_session", { sessionId }),
  ).toBe("No practice session of yours has that reference.");
  const gone = await confirmed(owner.key, "withdraw_practice_session", {
    sessionId,
  });
  expect(gone.willChange.responses).toBe(1);
  const ended = (await sessions.detail(owner.token, sessionId))!;
  expect(ended.withdrawnAt).not.toBeNull();
  expect(ended.exchanges).toEqual([]);
});

it("MCPLEARNW-04 a changing key chooses an assignment, works an attempt through a submission and a reflection, and deletes it", async () => {
  const owner = await member(),
    other = await member();
  expect(await refusal(owner.key, "start_assignment_attempt")).toContain(
    "choose_assignment",
  );
  // A lesson is not an assignment the learning path offers.
  expect(
    await refusal(owner.key, "choose_assignment", {
      contentId: LESSON,
      version: 1,
    }),
  ).toContain("ready for now");
  await done(owner.key, "choose_assignment", {
    contentId: ASSIGNMENT,
    version: 1,
  });
  expect(await members.assignmentChoice(owner.id)).toMatchObject({
    contentId: ASSIGNMENT,
  });
  const { attemptId } = await done(owner.key, "start_assignment_attempt");
  expect(await done(owner.key, "start_assignment_attempt")).toMatchObject({
    attemptId,
  });

  const draft = {
    attemptId,
    revision: 1,
    text: "Invented private answer of more than twenty characters.",
    ...sample,
  };
  expect(await done(owner.key, "save_assignment_draft", draft)).toMatchObject({
    revision: 2,
  });
  // A stale revision, and another member's key.
  expect(await refusal(owner.key, "save_assignment_draft", draft)).toContain(
    "current revision",
  );
  expect(await refusal(other.key, "save_assignment_draft", draft)).toBe(
    "Only one of your own saved attempts can be changed.",
  );
  expect(
    await refusal(owner.key, "submit_assignment_attempt", {
      attemptId,
      revision: 1,
    }),
  ).toContain("current revision");
  const submitted = await confirmed(owner.key, "submit_assignment_attempt", {
    attemptId,
    revision: 2,
  });
  expect(submitted.willChange.text).toBe(draft.text);
  expect(submitted.willChange.confirms).toContain("no reviewer");
  expect(
    await refusal(owner.key, "save_assignment_draft", {
      ...draft,
      revision: 3,
    }),
  ).toContain("already submitted");

  const reflection = {
    attemptId,
    sequence: 1,
    expectedRevision: 0,
    evidence: "Invented private reflection",
    ...sample,
  };
  await done(owner.key, "save_assignment_reflection", reflection);
  expect(
    await refusal(owner.key, "save_assignment_reflection", reflection),
  ).toContain("changed or was deleted");
  let detail = (await attempts.detail(owner.token, attemptId))!;
  expect(detail.submissions![0]!.reflection).toMatchObject({
    evidence: "Invented private reflection",
    revision: 1,
  });
  const erased = await confirmed(owner.key, "delete_assignment_reflection", {
    attemptId,
    sequence: 1,
    expectedRevision: 1,
  });
  expect(erased.willChange.reflection.evidence).toBe(
    "Invented private reflection",
  );
  detail = (await attempts.detail(owner.token, attemptId))!;
  expect(detail.submissions![0]!.reflection ?? null).toBeNull();

  await confirmed(owner.key, "revise_assignment_attempt", { attemptId });
  detail = (await attempts.detail(owner.token, attemptId))!;
  expect(detail.submittedAt).toBeNull();
  expect(detail.response).toBe("");
  expect(
    await refusal(owner.key, "revise_assignment_attempt", { attemptId }),
  ).toContain("only after the current one is submitted");

  expect(
    await refusal(other.key, "delete_assignment_attempt", { attemptId }),
  ).toBe("Only one of your own saved attempts can be changed.");
  await confirmed(owner.key, "delete_assignment_attempt", { attemptId });
  expect(await attempts.list(owner.token)).toEqual([]);
});

it("MCPLEARNW-05 MCPLEARNW-06 a changing key keeps milestones and career planning, and turning planning off deletes its records", async () => {
  const owner = await member(),
    other = await member();
  const written = {
    goalTitle: "Invented private goal",
    milestoneTitle: "Invented private milestone",
    nextAction: "Invented private action",
    ...sample,
  };
  expect(
    await refusal(owner.key, "create_milestone", {
      ...written,
      goalTitle: "x",
    }),
  ).toContain("Write a goal between 3 and 160 characters.");
  const { milestoneId } = await done(owner.key, "create_milestone", written);
  await done(owner.key, "update_milestone", {
    milestoneId,
    version: 1,
    ...written,
    evidenceNote: "Invented evidence note of more than twenty characters.",
    complete: "yes",
  });
  expect(await members.milestones(owner.token)).toMatchObject([
    { id: milestoneId, version: 2, selfReportedComplete: true },
  ]);
  const stale = { milestoneId, version: 1 };
  expect(
    await refusal(owner.key, "update_milestone", { ...stale, ...written }),
  ).toContain("list_milestones");
  expect(await refusal(owner.key, "delete_milestone", stale)).toContain(
    "list_milestones",
  );
  expect(
    await refusal(other.key, "delete_milestone", { milestoneId, version: 2 }),
  ).toContain("list_milestones");
  const deleted = await confirmed(owner.key, "delete_milestone", {
    milestoneId,
    version: 2,
  });
  expect(deleted.willChange.milestoneTitle).toBe("Invented private milestone");
  expect(await members.milestones(owner.token)).toEqual([]);

  const record = {
    kind: "career",
    title: "Invented career plan",
    nextAction: "Compare invented paths",
    ...sample,
  };
  // Planning is off: nothing is saved.
  expect(await refusal(owner.key, "add_career_record", record)).toContain(
    "turn_on_career_planning",
  );
  await done(owner.key, "turn_on_career_planning");
  expect(await done(owner.key, "turn_on_career_planning")).toMatchObject({
    changed: false,
    alreadyOn: true,
  });
  await done(owner.key, "add_career_record", record);
  await done(owner.key, "add_career_draft", {
    kind: "proposal",
    title: "Invented private proposal",
    text: "Private invented proposal details for an unsent practice draft.",
    ...sample,
  });
  let plan = (await career.snapshot(owner.token))!;
  const [entry] = plan.entries,
    [draft] = plan.drafts;
  await done(owner.key, "update_career_record", {
    recordId: entry!.id,
    version: entry!.version,
    ...record,
    title: "Invented changed plan",
  });
  const exact = { draftId: draft!.id, version: draft!.version };
  await done(owner.key, "approve_career_draft", exact);
  expect(await refusal(owner.key, "approve_career_draft", exact)).toContain(
    "get_career_plan",
  );
  plan = (await career.snapshot(owner.token))!;
  expect(plan.entries[0]).toMatchObject({ title: "Invented changed plan" });
  expect(plan.drafts[0]).toMatchObject({ approved: true });
  await done(owner.key, "revoke_career_draft_approval", {
    draftId: draft!.id,
    version: plan.drafts[0]!.version,
  });
  plan = (await career.snapshot(owner.token))!;
  expect(plan.drafts[0]).toMatchObject({ approved: false });
  await done(owner.key, "update_career_draft", {
    draftId: draft!.id,
    version: plan.drafts[0]!.version,
    kind: "renewal",
    title: "Invented private renewal",
    text: "Private invented renewal details for an unsent practice draft.",
    ...sample,
  });
  plan = (await career.snapshot(owner.token))!;
  // Another member's key deletes nothing of the owner's.
  expect(
    await refusal(other.key, "delete_career_record", {
      recordId: entry!.id,
      version: plan.entries[0]!.version,
    }),
  ).toContain("get_career_plan");
  await confirmed(owner.key, "delete_career_record", {
    recordId: entry!.id,
    version: plan.entries[0]!.version,
  });
  await done(owner.key, "add_career_record", record);
  const off = await confirmed(owner.key, "turn_off_career_planning");
  expect(off.willChange).toMatchObject({ records: 1, drafts: 1 });
  expect(await career.snapshot(owner.token)).toEqual({
    enabled: false,
    entries: [],
    drafts: [],
  });
  await done(owner.key, "turn_on_career_planning");
  await done(owner.key, "add_career_draft", {
    kind: "proposal",
    title: "Invented second proposal",
    text: "Private invented proposal details for a second practice draft.",
    ...sample,
  });
  const [second] = (await career.snapshot(owner.token))!.drafts;
  await confirmed(owner.key, "delete_career_draft", {
    draftId: second!.id,
    version: second!.version,
  });
  expect((await career.snapshot(owner.token))!.drafts).toEqual([]);
});

it("MCPLEARNW-07 a changing key saves and completes the starter exercise and withdraws its text in two calls", async () => {
  const owner = await member();
  const written = {
    instruction: "Invented instruction of more than twenty characters.",
    verification: "Invented check of more than twenty characters.",
  };
  expect(
    await done(owner.key, "save_starter_exercise", { ...written, revision: 0 }),
  ).toMatchObject({ completed: false, saved: true });
  const rows = () => members.withExerciseRead(owner.token, (found) => found);
  const [draft] = (await rows())!;
  expect(draft).toMatchObject({ ...written, completedAt: null });
  expect(
    await refusal(owner.key, "save_starter_exercise", {
      ...written,
      revision: draft!.revision,
      complete: "yes",
    }),
  ).toContain("Confirm that you checked your instruction");
  await done(owner.key, "save_starter_exercise", {
    ...written,
    revision: draft!.revision,
    complete: "yes",
    checked: "yes",
  });
  const [completed] = (await rows())!;
  expect(completed!.completedAt).not.toBeNull();
  const gone = await confirmed(owner.key, "withdraw_starter_exercise", {
    version: completed!.version,
  });
  expect(gone.willChange.instruction).toBe(written.instruction);
  const [after] = (await rows())!;
  expect(after).toMatchObject({ instruction: null, verification: null });
  expect(after!.withdrawnAt).not.toBeNull();
  expect(after!.completedAt).not.toBeNull();
  expect(
    await done(owner.key, "withdraw_starter_exercise", {
      version: completed!.version,
    }),
  ).toMatchObject({ changed: false, alreadyWithdrawn: true });
});
