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
import { assignmentEvidenceStore } from "../../src/assignment-evidence.ts";
import { assignmentReadinessStore } from "../../src/assignment-readiness.ts";
import { attemptStore } from "../../src/attempts.ts";
import { catalogStore, type DraftContent } from "../../src/catalog.ts";
import { evidenceStore, fileObjectStorage } from "../../src/evidence.ts";
import { localAiConsentStore } from "../../src/local-ai-consent.ts";
import { MCP_TOOL_NAMES } from "../../src/mcp-tools.ts";
import { PREPARED_SAMPLES } from "../../src/prepared-sample-values.ts";
import { preparedSampleStore } from "../../src/prepared-samples.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { migrate, store } from "../../src/store.ts";
import { uploadAdmissionStore } from "../../src/upload-admission.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #971 MCPEVW-01..06 on real PostgreSQL through the real evidence stores: a
// student's agent, with a key that can make changes, does what Private
// evidence does. Invented people and samples only. No scanner runs here, so
// the test marks a saved sample clean the way the scanner's result would.
const pool = testPool(),
  members = store(pool),
  secret = "mcp-evidence-write-integration-test",
  catalog = catalogStore(pool),
  attempts = attemptStore(pool),
  keys = agentKeyStore(pool, Buffer.alloc(32, 14)),
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000";
let storage = "",
  application: ReturnType<typeof app>,
  evidence: ReturnType<typeof evidenceStore>,
  simulations: ReturnType<typeof localAiConsentStore>;
const ASSIGNMENT = "SYN-981";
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
const written = {
  name: "Invented sample.txt",
  text: "Invented sample text for private review.",
  rightsConfirmed: "yes",
  privateReview: "yes",
};
const outcomes = async (id: string) =>
  (
    await pool.query<{ tool: string; outcome: string }>(
      "SELECT tool,outcome FROM agent_change_events WHERE principal_id=$1 ORDER BY occurred_at,tool",
      [id],
    )
  ).rows;

beforeAll(async () => {
  await migrate(pool);
  await pool.query(
    "TRUNCATE adapter_jobs, principals, cohorts, content_versions CASCADE",
  );
  storage = await mkdtemp(join(tmpdir(), "dne-mcp-evidence-w-"));
  evidence = evidenceStore(pool, fileObjectStorage(storage), secret);
  simulations = localAiConsentStore(
    pool,
    fileObjectStorage(storage),
    deterministicRegistry({}, "test"),
  );
  application = app(members, {
    origin,
    secret,
    mode: "test" as const,
    catalog,
    attempts,
    assignmentReadiness: assignmentReadinessStore(pool),
    evidence,
    uploadAdmission: uploadAdmissionStore(pool),
    localAiConsent: simulations,
    preparedSamples: preparedSampleStore(pool, {
      mode: "test",
      enabled: true,
      origin,
    }),
    preparedReviewSamples: true,
    assignmentEvidence: assignmentEvidenceStore(pool, { enabled: true }),
    assignmentHandoff: true,
    agentKeys: keys,
    agentChanges: agentChangeLog(pool),
  });
  const editor = token(),
    reviewer = token(),
    auth = authorizationStore(pool),
    until = new Date(Date.now() + 86_400_000);
  await auth.provisionStaff(editor, "editor", until);
  await auth.provisionStaff(reviewer, "reviewer", until);
  const draft: DraftContent = {
    id: ASSIGNMENT,
    version: 1,
    kind: "assignment",
    origin: "curated",
    title: "Invented private assignment",
    body: "An invented brief",
    owner: "Invented editor",
    sources: "Original invented work",
    rights: "Owned invented work",
    goals: [],
    backgrounds: [],
    domains: [],
    prerequisites: "None",
    rubric: "Invented rubric: name one claim and one check.",
    rubricVersion: 1,
  };
  expect(await catalog.createDraft(editor, draft)).toBe(true);
  expect(await catalog.submit(editor, draft.id, 1)).toBe(true);
  expect(await catalog.approve(reviewer, draft.id, 1, true)).toBe(true);
  expect(await catalog.publish(editor, draft.id, 1)).toBe(true);
});
afterAll(async () => {
  await pool.end();
  await rm(storage, { recursive: true, force: true });
});

it("MCPEVW-01 MCPEVW-06 a changing key saves a text sample in two calls; a reading key has none of these tools", async () => {
  const owner = await member(),
    reader = await member(false);
  const names = (
    (await rpc(reader.key, "tools/list", {})).body.result.tools as {
      name: string;
    }[]
  ).map((t) => t.name);
  expect(names).toEqual(MCP_TOOL_NAMES);
  const unknown = await rpc(reader.key, "tools/call", {
    name: "save_evidence_text",
    arguments: written,
  });
  expect(unknown.body.error.message).toBe("Unknown tool: save_evidence_text");
  expect(await evidence.owned(reader.token)).toEqual([]);

  // The first call stores nothing.
  const first = await done(owner.key, "save_evidence_text", written);
  expect(first.changed).toBe(false);
  expect(first.willChange).toMatchObject({
    name: written.name,
    text: written.text,
  });
  expect(await evidence.owned(owner.token)).toEqual([]);
  const saved = await done(owner.key, "save_evidence_text", {
    ...written,
    confirmationCode: first.confirmationCode,
  });
  expect(saved).toMatchObject({ changed: true, state: "pending" });
  expect(await evidence.owned(owner.token)).toMatchObject([
    {
      id: saved.evidenceId,
      name: written.name,
      mediaType: "text/plain",
      quarantineState: "pending",
      privateReviewAllowed: true,
      submissionStatus: null,
    },
  ]);
  // The code works once.
  expect(
    await refusal(owner.key, "save_evidence_text", {
      ...written,
      confirmationCode: first.confirmationCode,
    }),
  ).toMatch(/code/i);
  expect(await evidence.owned(owner.token)).toHaveLength(1);
  // The form's own checks.
  expect(
    await refusal(owner.key, "save_evidence_text", {
      ...written,
      name: "../Invented sample.txt",
    }),
  ).toContain("Check the sample title");
  const unticked = {
    name: written.name,
    text: written.text,
    privateReview: "yes",
  };
  expect(await refusal(owner.key, "save_evidence_text", unticked)).toContain(
    "rightsConfirmed",
  );
  // The reading agent sees it, still waiting.
  const listed = await done(owner.key, "list_evidence");
  expect(JSON.stringify(listed)).toContain(written.name);
  expect(await outcomes(owner.id)).toEqual([
    { tool: "save_evidence_text", outcome: "changed" },
  ]);
});

it("MCPEVW-02 MCPEVW-03 a changing key sends a clean sample for review, revises it, stops review access and deletes it, and never another member's", async () => {
  const owner = await member(),
    other = await member();
  const { evidenceId } = await confirmed(
    owner.key,
    "save_evidence_text",
    written,
  );
  // Waiting for the safety check: not yet for review or revision.
  expect(
    await refusal(owner.key, "send_evidence_for_review", { evidenceId }),
  ).toContain("not eligible for the review queue");
  const revision = {
    evidenceId,
    ...written,
    name: "Invented revision.txt",
    text: "Invented revised text.",
  };
  expect(await refusal(owner.key, "revise_evidence", revision)).toContain(
    "cannot be revised",
  );
  await evidence.transitionQuarantine(evidenceId, "clean");

  // Another member's key finds nothing to change.
  for (const name of [
    "send_evidence_for_review",
    "stop_evidence_review_access",
    "delete_evidence",
    "permit_ai_simulation",
  ])
    expect(await refusal(other.key, name, { evidenceId }), name).toMatch(
      /Only one of your own|only a current, clean sample/,
    );
  expect(await refusal(other.key, "revise_evidence", revision)).toContain(
    "Only one of your own",
  );

  const sent = await confirmed(owner.key, "send_evidence_for_review", {
    evidenceId,
  });
  expect(sent).toMatchObject({ evidenceId, queued: true });
  expect((await evidence.owned(owner.token))[0]).toMatchObject({
    submissionStatus: "queued",
  });
  expect(
    await done(owner.key, "send_evidence_for_review", { evidenceId }),
  ).toMatchObject({ changed: false, alreadyQueued: true });

  const revised = await confirmed(owner.key, "revise_evidence", revision);
  expect(revised.willChange.revises).toMatchObject({ evidenceId });
  const after = await evidence.owned(owner.token);
  expect(after).toHaveLength(2);
  expect(after.find((item) => item.id === revised.evidenceId)).toMatchObject({
    name: "Invented revision.txt",
    revisionParentId: evidenceId,
    revisionNumber: 2,
    quarantineState: "pending",
  });
  // The original now has a revision, so it can't be revised again.
  expect(await refusal(owner.key, "revise_evidence", revision)).toContain(
    "cannot be revised",
  );

  const stopped = await confirmed(owner.key, "stop_evidence_review_access", {
    evidenceId,
  });
  expect(stopped.reviewAccessStopped).toBe(true);
  expect(
    (await evidence.owned(owner.token)).find((item) => item.id === evidenceId),
  ).toMatchObject({ privateReviewAllowed: false });
  expect(
    await done(owner.key, "stop_evidence_review_access", { evidenceId }),
  ).toMatchObject({ changed: false, alreadyStopped: true });

  // Deleting: the first call alone deletes nothing.
  const asked = await done(owner.key, "delete_evidence", {
    evidenceId: revised.evidenceId,
  });
  expect(asked.changed).toBe(false);
  expect(await evidence.owned(owner.token)).toHaveLength(2);
  await done(owner.key, "delete_evidence", {
    evidenceId: revised.evidenceId,
    confirmationCode: asked.confirmationCode,
  });
  expect((await evidence.owned(owner.token)).map((item) => item.id)).toEqual([
    evidenceId,
  ]);
  expect(
    await refusal(owner.key, "delete_evidence", {
      evidenceId: revised.evidenceId,
    }),
  ).toContain("Only one of your own");
  const record = await outcomes(owner.id);
  expect(record.filter((row) => row.outcome === "refused").length).toBe(0);
  expect(record.map((row) => row.tool).sort()).toEqual(
    [
      "delete_evidence",
      "revise_evidence",
      "save_evidence_text",
      "send_evidence_for_review",
      "stop_evidence_review_access",
    ].sort(),
  );
});

it("MCPEVW-04 a changing key permits a simulation, queues and runs it, and withdraws the permission", async () => {
  const owner = await member(),
    other = await member();
  const { evidenceId } = await confirmed(
    owner.key,
    "save_evidence_text",
    written,
  );
  expect(
    await refusal(owner.key, "permit_ai_simulation", { evidenceId }),
  ).toContain("only a current, clean sample");
  await evidence.transitionQuarantine(evidenceId, "clean");
  const permitted = await confirmed(owner.key, "permit_ai_simulation", {
    evidenceId,
  });
  expect(permitted.willChange.confirms).toContain("No live AI provider");
  const { receiptId } = permitted;
  expect(await simulations.list(owner.token)).toMatchObject([
    { evidenceId, receiptId, withdrawnAt: null, jobs: [] },
  ]);
  expect(
    await done(owner.key, "permit_ai_simulation", { evidenceId }),
  ).toMatchObject({ changed: false, alreadyPermitted: true, receiptId });

  expect(
    await refusal(other.key, "queue_ai_simulation", { receiptId }),
  ).toContain("may be paused");
  const queued = await done(owner.key, "queue_ai_simulation", { receiptId });
  expect(queued).toMatchObject({ changed: true, queued: true });
  expect((await simulations.list(owner.token))[0]!.jobs).toMatchObject([
    { id: queued.jobId },
  ]);
  expect(
    await refusal(other.key, "run_ai_simulation", { jobId: queued.jobId }),
  ).toContain("isn't a queued simulation of yours");
  const ran = await done(owner.key, "run_ai_simulation", {
    jobId: queued.jobId,
  });
  expect(ran).toMatchObject({ changed: true, jobId: queued.jobId });
  expect((await simulations.list(owner.token))[0]!.jobs[0]!.status).toBe(
    "succeeded",
  );

  const withdrawn = await confirmed(
    owner.key,
    "withdraw_ai_simulation_permission",
    { receiptId },
  );
  expect(withdrawn.withdrawn).toBe(true);
  expect((await simulations.list(owner.token))[0]!.withdrawnAt).toBeInstanceOf(
    Date,
  );
  expect(
    await refusal(owner.key, "withdraw_ai_simulation_permission", {
      receiptId,
    }),
  ).toContain("no longer available");
  expect(
    await refusal(owner.key, "queue_ai_simulation", { receiptId }),
  ).toContain("may be paused");
});

it("MCPEVW-05 a changing key copies a provided example and a submitted assignment version into Private evidence", async () => {
  const owner = await member();
  const [template] = PREPARED_SAMPLES;
  const provided = await confirmed(owner.key, "copy_provided_example", {
    templateId: template!.id,
  });
  expect(provided.willChange).toMatchObject({ text: template!.text });
  expect(provided.alreadyCopied).toBe(false);
  expect(await evidence.owned(owner.token)).toMatchObject([
    { id: provided.evidenceId, name: template!.name },
  ]);
  await done(owner.key, "choose_assignment", {
    contentId: ASSIGNMENT,
    version: 1,
  });
  const { attemptId } = await done(owner.key, "start_assignment_attempt");
  const answer = "Invented private answer of more than twenty characters.";
  await done(owner.key, "save_assignment_draft", {
    attemptId,
    revision: 1,
    text: answer,
    inventedOnly: "yes",
  });
  const version = { attemptId, sequence: 1 };
  // Not submitted yet: nothing to copy.
  expect(
    await refusal(owner.key, "copy_assignment_submission", version),
  ).toMatch(/isn't one this site accepts|isn't available to this account/);
  await confirmed(owner.key, "submit_assignment_attempt", {
    attemptId,
    revision: 2,
  });
  const copied = await confirmed(
    owner.key,
    "copy_assignment_submission",
    version,
  );
  expect(copied.willChange).toMatchObject({
    title: "Invented private assignment",
    text: answer,
  });
  const mine = await evidence.owned(owner.token);
  expect(mine.map((item) => item.id).sort()).toEqual(
    [provided.evidenceId, copied.evidenceId].sort(),
  );
  expect(
    mine.find((item) => item.id === copied.evidenceId)!.assignmentOrigin,
  ).toBeDefined();
});
