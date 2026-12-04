import { randomBytes } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { agentChangeLog } from "../../src/agent-changes.ts";
import { agentKeyStore } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import { catalogStore } from "../../src/catalog.ts";
import {
  LEARNING_WORKSPACE_CONTENT,
  resolveLearningWorkspaceBundle,
} from "../../src/learning-workspace-pack.ts";
import { learningWorkspacePublicationStore } from "../../src/learning-workspace-publication.ts";
import { learningWorkspaceStore } from "../../src/learning-workspace-store.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { hash, migrate, store } from "../../src/store.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #939 MCPNOTE-01..04 on real PostgreSQL through the real notebook store: a
// student's agent key reads, starts, saves and deletes their notebooks.
// Invented people and writing only.
const pool = testPool(),
  members = store(pool),
  workspace = learningWorkspaceStore(pool, resolveLearningWorkspaceBundle),
  keys = agentKeyStore(pool, Buffer.alloc(32, 9)),
  secret = "mcp-notebooks-integration-test",
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000",
  application = app(members, {
    origin,
    secret,
    mode: "test" as const,
    memberExport: memberExportStore(pool),
    learningWorkspace: workspace,
    agentKeys: keys,
    agentChanges: agentChangeLog(pool),
  });

async function member() {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  return token;
}
async function createKey(token: string, name: string, canChange: boolean) {
  const created = await withLoopback(application, (s) =>
    request(s)
      .post("/account/agent-keys")
      .set("Host", host)
      .set("Origin", origin)
      .set("Cookie", `${COOKIE}=${token}`)
      .type("form")
      .send({
        csrf: csrf(token, secret),
        name,
        ...(canChange ? { changes: "yes" } : {}),
      }),
  );
  expect(created.status).toBe(200);
  const key = /dne_agent_[a-f0-9]{64}/.exec(created.text)?.[0];
  if (!key) throw Error("No key on the page");
  const id = (
    await pool.query<{ id: string }>(
      "SELECT k.id FROM agent_keys k JOIN principals p ON p.id=k.principal_id WHERE k.name=$1 AND p.token_hash=$2",
      [name, hash(token)],
    )
  ).rows[0]!.id;
  return { key, id };
}
type Answer = {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
};
const call = (key: string, name: string, args: Record<string, unknown> = {}) =>
  withLoopback(application, (s) =>
    request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer ${key}`)
      .send({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
  );
const tool = async (
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const answered = await call(key, name, args);
  expect(answered.status).toBe(200);
  if (!answered.body.result) throw Error(JSON.stringify(answered.body.error));
  return answered.body.result as Answer;
};
const says = (answer: Answer) => answer.content[0]!.text!;
type Notebook = {
  notebookId: string;
  revision: number;
  decisionSequence: number;
  feedbackCommentVersion: number;
  currentFeedback: { id: number; text: string };
  state: { lessons: { work: string }[] } & Record<string, unknown>;
};
const opened = async (key: string, args: Record<string, unknown>) =>
  (await tool(key, "get_notebook", args)).structuredContent!
    .notebook as Notebook | null;

beforeAll(async () => {
  await migrate(pool);
  await pool.query(
    "TRUNCATE adapter_jobs,principals,cohorts,content_versions CASCADE",
  );
  // The notebook's course is published, as a member finds it.
  const auth = authorizationStore(pool),
    catalog = catalogStore(pool),
    staff = async (role: "editor" | "reviewer") => {
      const token = randomBytes(32).toString("hex");
      await auth.provisionStaff(token, role, new Date(Date.now() + 3_600_000));
      return token;
    },
    editor = await staff("editor"),
    reviewer = await staff("reviewer"),
    id = LEARNING_WORKSPACE_CONTENT.id;
  expect(await learningWorkspacePublicationStore(pool).import(editor)).toEqual({
    kind: "imported",
  });
  expect(await catalog.submit(editor, id, 1)).toBe(true);
  expect(await catalog.approve(reviewer, id, 1, true)).toBe(true);
  expect(await catalog.publish(editor, id, 1)).toBe(true);
});
afterAll(async () => {
  await pool.end();
});

it("MCPNOTE-01 MCPNOTE-02 an agent starts a notebook, saves writing with the revision it read, and a read-only or another student's key can't", async () => {
  const owner = await member(),
    reader = await createKey(owner, "Reader", false),
    helper = await createKey(owner, "Helper", true),
    stranger = await createKey(await member(), "Stranger", true);
  expect((await tool(reader.key, "list_notebooks")).structuredContent).toEqual({
    notebooks: [],
    nextCursor: null,
  });
  expect(await opened(reader.key, { route: "everyday" })).toBeNull();
  // A read-only key has no tool that starts one.
  expect(
    (await call(reader.key, "create_notebook", { route: "everyday" })).body
      .error.code,
  ).toBe(-32602);
  const started = await tool(helper.key, "create_notebook", {
    route: "everyday",
  });
  expect(started.structuredContent).toMatchObject({
    changed: true,
    revision: 1,
  });
  const notebookId = started.structuredContent!.notebookId as string;
  // Starting it again makes no second notebook.
  expect(
    (await tool(helper.key, "create_notebook", { route: "everyday" }))
      .structuredContent,
  ).toEqual({ changed: false, alreadyStarted: true, notebookId, revision: 1 });
  const list = (await tool(reader.key, "list_notebooks")).structuredContent!
    .notebooks as { notebookId: string }[];
  expect(list.map((item) => item.notebookId)).toEqual([notebookId]);
  const first = (await opened(reader.key, { notebookId }))!;
  expect(first).toMatchObject({ notebookId, revision: 1 });
  expect((await opened(reader.key, { route: "everyday" }))!.notebookId).toBe(
    notebookId,
  );
  // Saved with the revision that was read.
  const state = structuredClone(first.state);
  state.lessons[0]!.work = "Invented writing from the agent";
  const saving = {
    notebookId,
    expectedRevision: first.revision,
    basedOnDecisionSequence: first.decisionSequence,
    state,
  };
  const saved = await tool(helper.key, "save_notebook", saving);
  expect(saved.isError, says(saved)).toBeUndefined();
  const stored = await workspace.read(owner, notebookId);
  if (stored.kind !== "ok") throw Error("Notebook unread");
  expect(stored.value.state.lessons[0]!.work).toBe(
    "Invented writing from the agent",
  );
  // The same revision again is stale; a state the store rejects is invalid.
  state.lessons[0]!.work = "Invented second writing";
  expect(
    says(await tool(helper.key, "save_notebook", { ...saving, state })),
  ).toContain("changed since it was read");
  expect(
    says(
      await tool(helper.key, "save_notebook", {
        ...saving,
        expectedRevision: stored.value.revision,
        state: { lesson: 99 },
      }),
    ),
  ).toContain("aren't accepted");
  const after = await workspace.read(owner, notebookId);
  if (after.kind !== "ok") throw Error("Notebook unread");
  expect(after.value.state.lessons[0]!.work).toBe(
    "Invented writing from the agent",
  );
  // Another student's key finds nothing, and can't save over it.
  // Each of their tools answers as for a notebook that doesn't exist.
  for (const [name, args] of [
    ["get_notebook", { notebookId }],
    ["get_notebook_history", { notebookId }],
    ["delete_notebook", { notebookId }],
  ] as const)
    expect(says(await tool(stranger.key, name, args)), name).toBe(
      "Nothing was found with that reference.",
    );
  expect(
    (
      await tool(stranger.key, "record_feedback_decision", {
        notebookId,
        expectedRevision: after.value.revision,
        decision: { id: 1 },
      })
    ).isError,
  ).toBe(true);
  expect(
    (
      await tool(stranger.key, "save_notebook", {
        ...saving,
        expectedRevision: after.value.revision,
      })
    ).isError,
  ).toBe(true);
  expect(
    (
      await pool.query<{ tool: string; outcome: string }>(
        "SELECT tool,outcome FROM agent_change_events WHERE key_id=$1 ORDER BY occurred_at,id",
        [helper.id],
      )
    ).rows.map((row) => `${row.tool}:${row.outcome}`),
  ).toEqual([
    "create_notebook:changed",
    "save_notebook:changed",
    "save_notebook:refused",
    "save_notebook:refused",
  ]);
});

it("MCPNOTE-03 MCPNOTE-04 an agent records a feedback decision, then deletes the notebook in two calls; its writing is erased and a later save is refused", async () => {
  const owner = await member(),
    { key } = await createKey(owner, "Helper", true);
  const notebookId = (await tool(key, "create_notebook", { route: "work" }))
    .structuredContent!.notebookId as string;
  const before = (await opened(key, { notebookId }))!;
  const decision = {
    id: before.decisionSequence + 1,
    commentVersion: before.feedbackCommentVersion,
    fromVersion: before.currentFeedback.id,
    toVersion: before.currentFeedback.id + 1,
    decision: "revise",
    text: "Invented revised feedback text",
    reason: "Invented reason",
    question: "",
    proposedText: "Invented revised feedback text",
  };
  const decided = await tool(key, "record_feedback_decision", {
    notebookId,
    expectedRevision: before.revision,
    decision,
  });
  expect(decided.isError, says(decided)).toBeUndefined();
  expect(
    (await tool(key, "get_notebook_history", { notebookId })).structuredContent,
  ).toMatchObject({
    decisions: [
      { id: decision.id, decision: "revise", reason: "Invented reason" },
    ],
    nextSequence: null,
  });
  // The same decision again doesn't follow the history.
  expect(
    (
      await tool(key, "record_feedback_decision", {
        notebookId,
        expectedRevision: decided.structuredContent!.revision,
        decision,
      })
    ).isError,
  ).toBe(true);
  // A delete previewed before a save is not carried out after it.
  const early = await tool(key, "delete_notebook", { notebookId });
  const current = (await opened(key, { notebookId }))!;
  expect(
    (
      await tool(key, "save_notebook", {
        notebookId,
        expectedRevision: current.revision,
        basedOnDecisionSequence: current.decisionSequence,
        state: current.state,
      })
    ).isError,
  ).toBeUndefined();
  expect(
    says(
      await tool(key, "delete_notebook", {
        notebookId,
        confirmationCode: early.structuredContent!.confirmationCode,
      }),
    ),
  ).toContain("changed since it was read");
  expect((await workspace.read(owner, notebookId)).kind).toBe("ok");
  // Deleting: the first call erases nothing.
  const preview = await tool(key, "delete_notebook", { notebookId });
  expect(preview.structuredContent).toMatchObject({
    changed: false,
    willChange: { notebookId, erases: expect.stringContaining("erased") },
  });
  const kept = await workspace.read(owner, notebookId);
  expect(kept.kind).toBe("ok");
  const deleted = await tool(key, "delete_notebook", {
    notebookId,
    confirmationCode: preview.structuredContent!.confirmationCode,
  });
  expect(deleted.isError, says(deleted)).toBeUndefined();
  expect(
    (
      await pool.query(
        "SELECT (SELECT count(*) FROM learning_workspace_fields WHERE notebook_id=$1)::int AS fields,(SELECT count(*) FROM learning_workspace_decisions WHERE notebook_id=$1)::int AS decisions",
        [notebookId],
      )
    ).rows[0],
  ).toEqual({ fields: 0, decisions: 0 });
  expect(says(await tool(key, "get_notebook", { notebookId }))).toContain(
    "was deleted",
  );
  // A deleted notebook is not listed.
  expect((await tool(key, "list_notebooks")).structuredContent).toEqual({
    notebooks: [],
    nextCursor: null,
  });
  expect(
    says(
      await tool(key, "save_notebook", {
        notebookId,
        expectedRevision: deleted.structuredContent!.revision,
        basedOnDecisionSequence: 1,
        state: before.state,
      }),
    ),
  ).toContain("was deleted");
  expect(says(await tool(key, "delete_notebook", { notebookId }))).toContain(
    "was deleted",
  );
});
