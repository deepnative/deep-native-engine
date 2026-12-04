import { expect, it, vi } from "vitest";
import type { AgentChanges } from "../../src/agent-changes.ts";
import {
  LEARNING_WORKSPACE_CONTENT,
  learningWorkspacePack,
} from "../../src/learning-workspace-pack.ts";
import { agentServer } from "../../src/mcp-admin-tools.ts";
import { confirmations } from "../../src/mcp-confirmations.ts";
import type { NotebookStores } from "../../src/mcp-notebook-tools.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";
import { WRITE_TOOL_NAMES } from "../../src/mcp-write-tools.ts";

// #939 MCPNOTE-01..04: a student's learning notebooks through their agent
// key, with an invented store. tests/integration/mcp-notebooks.test.ts runs
// the same tools on the real one.
const token = "d".repeat(64),
  keyId = "22222222-2222-4222-8222-222222222222",
  notebookId = "99999999-9999-4999-8999-999999999999",
  when = new Date("2026-12-01T15:00:00.000Z");

const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const ok = (value: unknown) => gives({ kind: "ok", value });
const summary = (over: Record<string, unknown> = {}) => ({
  id: notebookId,
  contentId: "LRN-001",
  contentVersion: 1,
  contentHash: "h".repeat(64),
  variant: "everyday",
  revision: 3,
  decisionSequence: 1,
  draftRevision: 2,
  draftBasedOnDecisionSequence: 1,
  savedAt: when,
  createdAt: when,
  deletedAt: null,
  ...over,
});
const listed = {
  notebookId,
  course: "LRN-001",
  courseVersion: 1,
  route: "everyday",
  revision: 3,
  decisionSequence: 1,
  createdAt: when.toISOString(),
  savedAt: when.toISOString(),
};
const state = { lesson: 1, step: 0, lessons: [], final: [] };
const decision = {
  id: 2,
  commentVersion: 1,
  fromVersion: 1,
  toVersion: 2,
  decision: "revise",
  text: "Invented revised text",
  reason: "Invented reason",
  question: "",
  proposedText: "Invented revised text",
};
const saved = {
  kind: "saved",
  notebookId,
  revision: 4,
  decisionSequence: 1,
  savedAt: when,
};
function stores() {
  const read = {
    ...summary(),
    state,
    availability: "available",
    currentArtifact: { id: 1, text: "Invented feedback text" },
  };
  return {
    list: ok({ items: [summary()], nextCursor: "next" }),
    read: ok(read),
    find: ok(read),
    history: ok({
      items: [{ ...decision, id: 1, acceptedAt: when }],
      nextSequence: null,
    }),
    create: gives({ ...saved, revision: 1 }),
    save: gives(saved),
    append: gives({ ...saved, decisionSequence: 2 }),
    remove: gives(saved),
  };
}
type Fakes = ReturnType<typeof stores>;
function setup(canChange: boolean, fakes: Fakes | null = stores()) {
  const notebooks = (fakes ??
      undefined) as unknown as NotebookStores["notebooks"],
    changes = {
      begin: vi.fn(async () => ({ kind: "ready", id: "own" }) as never),
      finish: vi.fn(async () => undefined),
    },
    base = {
      members: { session: vi.fn() },
      memberExport: {},
      notebooks,
      changes: { notebooks },
    } as unknown as McpStores,
    server = agentServer(
      base,
      {},
      token,
      undefined,
      canChange
        ? {
            keyId,
            log: changes as unknown as AgentChanges,
            confirmations: confirmations(),
          }
        : undefined,
    );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await server.call(name, args)) as ToolResult | null;
  return { fakes: fakes!, changes, server, call };
}
const text = (result: ToolResult | null) =>
  (result!.content[0] as { text: string }).text;
const body = (result: ToolResult | null) =>
  result!.structuredContent as Record<string, unknown>;
const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/);
const READS = ["list_notebooks", "get_notebook", "get_notebook_history"],
  WRITES = [
    "create_notebook",
    "save_notebook",
    "record_feedback_decision",
    "delete_notebook",
  ];

it("MCPNOTE-01 the notebook tools are listed for the key that may use them: three read-only, four that change, only delete taking two calls", () => {
  expect(MCP_TOOL_NAMES).toEqual(expect.arrayContaining(READS));
  expect(WRITE_TOOL_NAMES).toEqual(expect.arrayContaining(WRITES));
  const names = (canChange: boolean) =>
    setup(canChange)
      .server.tools.map((tool) => tool.name)
      .filter((name) => name.includes("notebook") || name.includes("feedback"));
  expect(names(false)).toEqual(READS);
  expect(names(true)).toEqual([...READS, ...WRITES]);
  const tools = setup(true).server.tools;
  for (const name of [...READS, ...WRITES]) {
    const tool = tools.find((item) => item.name === name)!;
    expect(tool.title, name).toBeTruthy();
    expect(tool.annotations?.readOnlyHint, name).toBe(READS.includes(name));
    expect(tool.description.includes("Takes two calls"), name).toBe(
      name === "delete_notebook",
    );
  }
  expect(
    tools.find((tool) => tool.name === "delete_notebook")!.annotations
      ?.destructiveHint,
  ).toBe(true);
});

it("MCPNOTE-01 a student's key lists their notebooks, opens one by id or by course route, and reads its feedback decisions", async () => {
  const { fakes, call } = setup(false);
  expect(body(await call("list_notebooks"))).toEqual({
    notebooks: [listed],
    nextCursor: "next",
  });
  expect(fakes.list).toHaveBeenCalledWith(token, undefined);
  await call("list_notebooks", { cursor: "next" });
  expect(fakes.list).toHaveBeenLastCalledWith(token, "next");
  const opened = {
    notebook: {
      ...listed,
      draftRevision: 2,
      draftBasedOnDecisionSequence: 1,
      availability: "available",
      currentFeedback: { id: 1, text: "Invented feedback text" },
      // The course's own number, which a feedback decision must carry.
      feedbackCommentVersion: (await learningWorkspacePack()).routes.everyday
        .feedback.commentVersion,
      state,
    },
  };
  expect(body(await call("get_notebook", { notebookId }))).toEqual(opened);
  // A retained notebook whose course is gone, or is another course or
  // version, has no such number.
  for (const other of [
    { availability: "source-unavailable" },
    { contentId: "LRN-999" },
    { contentVersion: 2 },
  ]) {
    fakes.read.mockResolvedValueOnce({
      kind: "ok",
      value: {
        ...summary(),
        state,
        availability: "available",
        currentArtifact: null,
        ...other,
      },
    } as never);
    expect(body(await call("get_notebook", { notebookId }))).toMatchObject({
      notebook: { feedbackCommentVersion: null, currentFeedback: null },
    });
  }
  expect(fakes.read).toHaveBeenCalledWith(token, notebookId);
  expect(body(await call("get_notebook", { route: "everyday" }))).toEqual(
    opened,
  );
  expect(fakes.find).toHaveBeenCalledWith(token, {
    contentId: LEARNING_WORKSPACE_CONTENT.id,
    contentVersion: LEARNING_WORKSPACE_CONTENT.version,
    contentHash: LEARNING_WORKSPACE_CONTENT.contentHash,
    variant: "everyday",
  });
  expect(body(await call("get_notebook_history", { notebookId }))).toEqual({
    decisions: [{ ...decision, id: 1, acceptedAt: when.toISOString() }],
    nextSequence: null,
  });
  expect(fakes.history).toHaveBeenCalledWith(token, notebookId, undefined);
  await call("get_notebook_history", { notebookId, afterSequence: 1 });
  expect(fakes.history).toHaveBeenLastCalledWith(token, notebookId, 1);
  // Refused before the store is asked.
  const asked = fakes.read.mock.calls.length + fakes.find.mock.calls.length;
  for (const [name, args] of [
    ["list_notebooks", { cursor: 1 }],
    ["get_notebook", {}],
    ["get_notebook", { notebookId, route: "everyday" }],
    ["get_notebook", { notebookId: "nope" }],
    ["get_notebook", { route: "other" }],
    ["get_notebook", { notebookId, extra: 1 }],
    ["get_notebook_history", {}],
    ["get_notebook_history", { notebookId: "nope" }],
    ["get_notebook_history", { notebookId, afterSequence: -1 }],
    ["get_notebook_history", { notebookId, afterSequence: "1" }],
  ] as const)
    expect((await call(name, args))!.isError, JSON.stringify(args)).toBe(true);
  expect(fakes.read.mock.calls.length + fakes.find.mock.calls.length).toBe(
    asked,
  );
  // What the store refuses, in words.
  for (const [kind, says] of [
    ["not-found", "Nothing was found"],
    ["deleted", "was deleted"],
    ["source-unavailable", "course material"],
    ["denied", "can't read this account"],
    ["invalid", "isn't valid"],
    ["unavailable", "can't be read right now"],
  ] as const) {
    fakes.read.mockResolvedValueOnce({ kind } as never);
    expect(text(await call("get_notebook", { notebookId })), kind).toContain(
      says,
    );
  }
  // No notebook started for that route yet.
  fakes.find.mockResolvedValueOnce({ kind: "not-found" } as never);
  expect(body(await call("get_notebook", { route: "work" }))).toEqual({
    notebook: null,
  });
  fakes.list.mockResolvedValueOnce({ kind: "denied" } as never);
  expect((await call("list_notebooks"))!.isError).toBe(true);
  fakes.history.mockResolvedValueOnce({ kind: "deleted" } as never);
  expect(text(await call("get_notebook_history", { notebookId }))).toContain(
    "was deleted",
  );
  // A read-only key has no tool that changes a notebook.
  for (const name of WRITES)
    expect(await call(name, { notebookId })).toBe(null);
  // A site without notebooks.
  const bare = setup(false, null);
  expect(text(await bare.call("list_notebooks"))).toContain("isn't set up");
  expect(text(await bare.call("get_notebook", { notebookId }))).toContain(
    "isn't set up",
  );
  expect(
    text(await bare.call("get_notebook_history", { notebookId })),
  ).toContain("isn't set up");
});

it("MCPNOTE-02 MCPNOTE-03 a key that can make changes starts a notebook, saves it and records a feedback decision in one call each, with the revision it read", async () => {
  const { fakes, changes, call } = setup(true);
  // One is already started: nothing is changed or recorded.
  const started = await fakes.find();
  fakes.find.mockResolvedValue({ kind: "not-found" } as never);
  fakes.find.mockResolvedValueOnce(started);
  expect(body(await call("create_notebook", { route: "work" }))).toEqual({
    changed: false,
    alreadyStarted: true,
    notebookId,
    revision: 3,
  });
  fakes.find.mockResolvedValueOnce({ kind: "source-unavailable" } as never);
  expect(text(await call("create_notebook", { route: "work" }))).toContain(
    "isn't available to this account",
  );
  expect(changes.begin).not.toHaveBeenCalled();
  expect(fakes.create).not.toHaveBeenCalled();
  expect(body(await call("create_notebook", { route: "work" }))).toEqual({
    changed: true,
    notebookId,
    revision: 1,
    decisionSequence: 1,
    savedAt: when.toISOString(),
  });
  expect(changes.begin).toHaveBeenLastCalledWith(keyId, "create_notebook");
  expect(fakes.create).toHaveBeenCalledWith(token, {
    contentId: LEARNING_WORKSPACE_CONTENT.id,
    contentVersion: LEARNING_WORKSPACE_CONTENT.version,
    contentHash: LEARNING_WORKSPACE_CONTENT.contentHash,
    variant: "work",
    operationId: uuid,
  });
  const saving = {
    notebookId,
    expectedRevision: 3,
    basedOnDecisionSequence: 1,
    state,
  };
  expect(body(await call("save_notebook", saving))).toMatchObject({
    changed: true,
    notebookId,
    revision: 4,
  });
  expect(changes.begin).toHaveBeenLastCalledWith(keyId, "save_notebook");
  expect(fakes.save).toHaveBeenCalledWith(token, notebookId, {
    operationId: uuid,
    expectedRevision: 3,
    basedOnDecisionSequence: 1,
    state,
  });
  const deciding = { notebookId, expectedRevision: 4, decision };
  expect(body(await call("record_feedback_decision", deciding))).toMatchObject({
    changed: true,
    decisionSequence: 2,
  });
  expect(fakes.append).toHaveBeenCalledWith(token, notebookId, {
    operationId: uuid,
    expectedRevision: 4,
    decision,
  });
  // A replay of the same operation is still the saved notebook.
  fakes.save.mockResolvedValueOnce({ ...saved, kind: "replayed" } as never);
  expect(body(await call("save_notebook", saving))).toMatchObject({
    changed: true,
  });
  // Refused before anything is recorded. Nothing a notebook holds is nested
  // as deeply as `deep`.
  let deep: unknown = "x";
  for (let level = 0; level < 20; level++) deep = [deep];
  changes.begin.mockClear();
  for (const [name, args] of [
    ["create_notebook", {}],
    ["create_notebook", { route: "other" }],
    ["create_notebook", { route: "work", extra: 1 }],
    ["save_notebook", { ...saving, notebookId: "nope" }],
    ["save_notebook", { ...saving, expectedRevision: 0 }],
    ["save_notebook", { ...saving, basedOnDecisionSequence: -1 }],
    ["save_notebook", { ...saving, state: "text" }],
    ["save_notebook", { ...saving, state: [] }],
    ["save_notebook", { ...saving, state: null }],
    ["save_notebook", { ...saving, state: { deep } }],
    ["record_feedback_decision", { ...deciding, decision: { deep } }],
    ["save_notebook", { notebookId, expectedRevision: 3, state }],
    ["save_notebook", { ...saving, extra: 1 }],
    ["record_feedback_decision", { ...deciding, decision: "revise" }],
    ["record_feedback_decision", { ...deciding, expectedRevision: 1.5 }],
    ["record_feedback_decision", { notebookId, expectedRevision: 4 }],
    ["record_feedback_decision", { ...deciding, notebookId: 1 }],
  ] as const)
    expect((await call(name, args))!.isError, JSON.stringify(args)).toBe(true);
  expect(changes.begin).not.toHaveBeenCalled();
  // What the store refuses is recorded as refused, in words that say why.
  for (const [kind, says] of [
    ["conflict", "changed since it was read"],
    ["invalid", "aren't accepted"],
    ["deleted", "was deleted"],
    ["source-unavailable", "course material"],
    ["not-found", "nothing was found"],
    ["denied", "can't change this account"],
    ["unavailable", "outcome is uncertain"],
  ] as const) {
    fakes.save.mockResolvedValueOnce({ kind } as never);
    const refused = await call("save_notebook", saving);
    expect(refused!.isError, kind).toBe(true);
    expect(text(refused), kind).toContain(says);
  }
  expect(changes.finish).toHaveBeenLastCalledWith("own", "uncertain");
  for (const [name, args, fake] of [
    ["create_notebook", { route: "work" }, fakes.create],
    ["record_feedback_decision", deciding, fakes.append],
  ] as const) {
    fake.mockResolvedValueOnce({ kind: "conflict" } as never);
    expect((await call(name, args))!.isError, name).toBe(true);
  }
  const bare = setup(true, null);
  for (const [name, args] of [
    ["create_notebook", { route: "work" }],
    ["save_notebook", saving],
    ["record_feedback_decision", deciding],
    ["delete_notebook", { notebookId }],
  ] as const)
    expect(text(await bare.call(name, args)), name).toContain("isn't set up");
});

it("MCPNOTE-04 deleting a notebook takes two calls and says its writing is erased", async () => {
  const { fakes, changes, call } = setup(true);
  const first = await call("delete_notebook", { notebookId });
  expect(body(first)).toMatchObject({
    changed: false,
    willChange: {
      ...listed,
      erases:
        "The notebook's writing and its saved feedback decisions are erased from this site and can't be restored. Download it first if you want a copy.",
    },
  });
  expect(changes.begin).not.toHaveBeenCalled();
  expect(fakes.remove).not.toHaveBeenCalled();
  const done = await call("delete_notebook", {
    notebookId,
    confirmationCode: body(first).confirmationCode,
  });
  expect(body(done)).toMatchObject({ changed: true, notebookId, revision: 4 });
  expect(changes.begin).toHaveBeenLastCalledWith(keyId, "delete_notebook");
  expect(fakes.remove).toHaveBeenCalledWith(token, notebookId, {
    operationId: uuid,
    expectedRevision: 3,
  });
  for (const args of [{}, { notebookId: "nope" }, { notebookId, extra: 1 }])
    expect((await call("delete_notebook", args))!.isError).toBe(true);
  // Already deleted, or not theirs.
  fakes.read.mockResolvedValueOnce({ kind: "deleted" } as never);
  expect(text(await call("delete_notebook", { notebookId }))).toContain(
    "was deleted",
  );
  fakes.read.mockResolvedValueOnce({ kind: "not-found" } as never);
  expect(text(await call("delete_notebook", { notebookId }))).toContain(
    "Nothing was found",
  );
  // Saved again between the two calls: the revision moved, nothing is erased.
  fakes.remove.mockResolvedValueOnce({ kind: "conflict" } as never);
  const again = await call("delete_notebook", { notebookId });
  const refused = await call("delete_notebook", {
    notebookId,
    confirmationCode: body(again).confirmationCode,
  });
  expect(text(refused)).toContain("changed since it was read");
});
