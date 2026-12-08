import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { agentKeyStore } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import {
  CIRCLE_DISCUSSION_POLICY,
  circleDiscussionStore,
  type CircleResult,
} from "../../src/circle-discussion.ts";
import { circleStore } from "../../src/circles.ts";
import { eventCatalogReader } from "../../src/event-catalog.ts";
import { eventEnrollmentStore } from "../../src/event-enrollments.ts";
import { MCP_TOOL_NAMES } from "../../src/mcp-tools.ts";
import { memberEventCatalog } from "../../src/member-event-catalog.ts";
import { memberExportStore } from "../../src/member-export.ts";
import {
  DISPLAY_PERMISSION,
  publicationStore,
} from "../../src/proposal-publication.ts";
import { proposalStore } from "../../src/proposals.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { migrate, store } from "../../src/store.ts";
import { workflowFeedbackStore } from "../../src/workflow-feedback.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #962 MCPCOM-01..06 on real PostgreSQL through the real community stores: a
// student's agent key reads what the student's own community pages show.
// Invented people, posts, events and contributions only.
const pool = testPool(),
  members = store(pool),
  secret = "mcp-community-integration-test",
  circles = circleStore(pool),
  discussion = circleDiscussionStore(pool, secret, true),
  reader = eventCatalogReader(),
  enrollments = eventEnrollmentStore(pool, {
    mode: "test",
    enabled: true,
    catalogReader: reader,
  }),
  proposals = proposalStore(pool, undefined, { ordinaryEnabled: true }),
  publications = publicationStore(pool, { enabled: true }),
  feedback = workflowFeedbackStore(pool),
  keys = agentKeyStore(pool, Buffer.alloc(32, 11)),
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000",
  application = app(members, {
    origin,
    secret,
    mode: "test" as const,
    memberExport: memberExportStore(pool),
    circles,
    circleDiscussion: discussion,
    circleDiscussionEnabled: true,
    memberEvents: memberEventCatalog(pool, "test", reader),
    eventEnrollments: enrollments,
    eventRegistration: true,
    proposals,
    publications,
    memberContributions: true,
    workflowFeedback: feedback,
    agentKeys: keys,
  });
const CIRCLE = "everyday-ai",
  EVENT = "local-registration-rehearsal";

async function member(displayName: string) {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const session = await members.session(token);
  if (session.kind !== "active") throw Error("Invented member missing");
  await pool.query("UPDATE learners SET display_name=$2 WHERE id=$1", [
    session.learner.id,
    displayName,
  ]);
  const created = await withLoopback(application, (s) =>
    request(s)
      .post("/account/agent-keys")
      .set("Host", host)
      .set("Origin", origin)
      .set("Cookie", `${COOKIE}=${token}`)
      .type("form")
      .send({ csrf: csrf(token, secret), name: "Laptop" }),
  );
  const key = /dne_agent_[a-f0-9]{64}/.exec(created.text)?.[0];
  if (!key) throw Error("No key on the page");
  return { token, key, id: session.learner.id, displayName };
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
function ok<T>(result: CircleResult<T>): T {
  if (result.kind !== "ready") throw Error(`Expected ready: ${result.kind}`);
  return result.value;
}
/** Joins the circle and enables sharing in it, as the two pages do. */
async function share(token: string) {
  expect(await circles.join(token, CIRCLE)).toBe("joined");
  const choice = ok(await discussion.choice(token, CIRCLE));
  ok(
    await discussion.choose(
      token,
      CIRCLE,
      randomUUID(),
      choice.generation,
      CIRCLE_DISCUSSION_POLICY,
      true,
    ),
  );
}

beforeAll(async () => {
  await migrate(pool);
  await pool.query("TRUNCATE principals,private_event_inventory CASCADE");
});
afterAll(async () => {
  await pool.end();
});

it("MCPCOM-01 MCPCOM-02 MCPCOM-03 a student's key reads its owner's circles and a discussion with the peer under a pseudonym, and nothing without membership and a sharing choice", async () => {
  const asker = await member("Invented Asker Ada"),
    peer = await member("Invented Peer Bo"),
    outsider = await member("Invented Outsider Cy");
  // A key that can't make changes has every one of these tools.
  const names = (
    (await rpc(asker.key, "tools/list", {})).body.result.tools as {
      name: string;
    }[]
  ).map((t) => t.name);
  expect(names).toEqual(MCP_TOOL_NAMES);
  expect(names).toContain("list_circle_questions");

  await share(asker.token);
  await share(peer.token);
  const questionId = ok(
    await discussion.post(
      asker.token,
      CIRCLE,
      randomUUID(),
      "Invented question about a sample prompt?",
      true,
    ),
  ).id;
  ok(
    await discussion.post(
      peer.token,
      CIRCLE,
      randomUUID(),
      "Invented reply with one suggestion.",
      true,
      questionId,
    ),
  );

  const listed = await read(asker.key, "list_circles");
  expect(listed.discussionEnabled).toBe(true);
  const mine = listed.circles.find(
    (c: { circleId: string }) => c.circleId === CIRCLE,
  );
  expect(mine).toMatchObject({
    joined: true,
    myActivity: { questions: 1, replies: 1 },
  });
  expect(
    listed.circles.filter((c: { joined: boolean }) => !c.joined).length,
  ).toBeGreaterThan(0);
  expect(
    await read(asker.key, "get_circle_sharing_choice", { circleId: CIRCLE }),
  ).toMatchObject({ circleId: CIRCLE, sharingEnabled: true });

  // The same page the store gives the discussion page for this member.
  const questions = await read(peer.key, "list_circle_questions", {
    circleId: CIRCLE,
  });
  expect(questions).toEqual({
    questions: ok(await discussion.list(peer.token, CIRCLE)).items,
    nextCursor: null,
  });
  expect(questions.questions[0]).toMatchObject({
    id: questionId,
    body: "Invented question about a sample prompt?",
    state: "visible",
    replyCount: 1,
  });
  const thread = await read(asker.key, "get_circle_thread", {
    circleId: CIRCLE,
    postId: questionId,
  });
  expect(thread.replies).toHaveLength(1);
  expect(thread.replies[0]).toMatchObject({
    body: "Invented reply with one suggestion.",
    pseudonym: expect.stringMatching(/^Peer [0-9a-f]{16}$/),
  });
  // AC2: a pseudonym, never a name or an account reference.
  const seen = JSON.stringify([questions, thread]);
  for (const person of [asker, peer]) {
    expect(seen).not.toContain(person.displayName);
    expect(seen).not.toContain(person.id);
  }
  expect(thread.question.pseudonym).not.toBe(thread.replies[0].pseudonym);
  expect(
    (await read(asker.key, "list_my_circle_posts", { circleId: CIRCLE })).posts,
  ).toMatchObject([{ id: questionId }]);

  // MCPCOM-02: not a member, and a member who has not enabled sharing.
  expect(
    await refusal(outsider.key, "list_circle_questions", { circleId: CIRCLE }),
  ).toContain("haven't joined this circle");
  // Their own retained posts stay readable, as on the page: there are none.
  expect(
    (await read(outsider.key, "list_my_circle_posts", { circleId: CIRCLE }))
      .posts,
  ).toEqual([]);
  expect(await circles.join(outsider.token, CIRCLE)).toBe("joined");
  expect(
    await refusal(outsider.key, "get_circle_thread", {
      circleId: CIRCLE,
      postId: questionId,
    }),
  ).toContain("enabled sharing");
  expect(
    await read(outsider.key, "get_circle_sharing_choice", { circleId: CIRCLE }),
  ).toMatchObject({ sharingEnabled: false });
  expect(
    await refusal(asker.key, "list_circle_questions", {
      circleId: "no-such-circle",
    }),
  ).toContain("Nothing was returned");

  // MCPCOM-03: the peer reports the question; only the reporter reads it.
  const reportId = ok(
    await discussion.report(
      peer.token,
      CIRCLE,
      questionId,
      randomUUID(),
      "off_topic",
    ),
  ).id;
  expect(
    (await read(peer.key, "list_my_circle_reports", { circleId: CIRCLE }))
      .reports,
  ).toMatchObject([{ reportId, category: "off_topic", status: "reported" }]);
  const report = await read(peer.key, "get_my_circle_report", {
    circleId: CIRCLE,
    reportId,
  });
  expect(report).toMatchObject({
    reportId,
    category: "off_topic",
    decision: null,
  });
  expect(JSON.stringify(report)).not.toContain(asker.id);
  expect(
    await refusal(asker.key, "get_my_circle_report", {
      circleId: CIRCLE,
      reportId,
    }),
  ).toContain("isn't one of yours");
  expect(
    (await read(asker.key, "list_my_circle_reports", { circleId: CIRCLE }))
      .reports,
  ).toEqual([]);
  // Nothing has been decided about the asker's post.
  expect(
    await read(asker.key, "get_my_circle_post_decision", {
      circleId: CIRCLE,
      postId: questionId,
    }),
  ).toMatchObject({
    postId: questionId,
    postState: "visible",
    decision: null,
    reconsideration: { canRequest: false, requests: [] },
  });
  expect(
    await read(asker.key, "list_my_circle_appeals", { circleId: CIRCLE }),
  ).toEqual({ circleId: CIRCLE, requests: [] });
});

it("MCPCOM-04 a student's key reads sample events and only its owner's registrations", async () => {
  const owner = await member("Invented Registrant Dee"),
    other = await member("Invented Other Eli");
  const listed = await read(owner.key, "list_events");
  const rehearsal = listed.events.find(
    (e: { eventId: string }) => e.eventId === EVENT,
  );
  expect(rehearsal).toMatchObject({
    version: 1,
    practiceRegistration: true,
    cancelledAt: null,
  });
  const everything = await read(owner.key, "list_events", { allTopics: true });
  expect(everything.events.length).toBeGreaterThanOrEqual(listed.events.length);
  const before = await read(owner.key, "get_event", {
    eventId: EVENT,
    version: 1,
  });
  expect(before).toMatchObject({
    status: "current",
    registration: {
      registrationOpen: true,
      seatsRemaining: 1,
      myRegistrationId: null,
    },
  });
  const operationId = randomUUID();
  expect(
    await enrollments.enroll(owner.token, EVENT, 1, operationId),
  ).toMatchObject({ kind: "enrolled" });
  expect(
    (await read(owner.key, "get_event", { eventId: EVENT, version: 1 }))
      .registration,
  ).toMatchObject({ seatsRemaining: 0, myRegistrationId: operationId });
  expect(await read(owner.key, "list_event_registrations")).toMatchObject({
    registrations: [
      {
        registrationId: operationId,
        eventId: EVENT,
        eventVersion: 1,
        withdrawnAt: null,
      },
    ],
    nextCursor: null,
  });
  expect(
    await read(owner.key, "get_event_registration", {
      registrationId: operationId,
    }),
  ).toMatchObject({ registrationId: operationId, eventId: EVENT });
  // Another member sees a full event and none of the owner's registration.
  expect(
    (await read(other.key, "get_event", { eventId: EVENT, version: 1 }))
      .registration,
  ).toMatchObject({ seatsRemaining: 0, myRegistrationId: null });
  expect(
    await refusal(other.key, "get_event_registration", {
      registrationId: operationId,
    }),
  ).toContain("unavailable to this account");
  expect(
    (await read(other.key, "list_event_registrations")).registrations,
  ).toEqual([]);
  // A replaced version says so; an unknown one is not available.
  expect(
    await read(owner.key, "get_event", {
      eventId: "everyday-ai-preview",
      version: 1,
    }),
  ).toMatchObject({ status: "replaced", registration: null });
  expect(
    await refusal(owner.key, "get_event", { eventId: EVENT, version: 9 }),
  ).toContain("not available");
});

it("MCPCOM-05 a student's key reads its owner's contributions in full and what members shared, with no author reference", async () => {
  const author = await member("Invented Author Fay"),
    reader = await member("Invented Reader Gus");
  const moderator = randomBytes(32).toString("hex");
  await authorizationStore(pool).provisionStaff(
    moderator,
    "moderator",
    new Date(Date.now() + 3_600_000),
  );
  const value = {
    title: "Invented member method",
    body: "Original invented text with two source checks.",
    sources: "Original fixture text only.",
  };
  const contributionId = (await proposals.createDraft(
    author.token,
    value,
    false,
  ))!;
  expect(await read(author.key, "list_my_contributions")).toMatchObject({
    contributions: [
      {
        contributionId,
        title: value.title,
        state: "draft",
        revision: 1,
        origin: "member",
      },
    ],
  });
  expect(
    await read(author.key, "get_my_contribution", { contributionId }),
  ).toMatchObject({
    contributionId,
    text: value.body,
    sources: value.sources,
    state: "draft",
    feedback: null,
    sharing: null,
  });
  // Another member's draft is not found, and their list is their own.
  expect(
    await refusal(reader.key, "get_my_contribution", { contributionId }),
  ).toContain("Only your own contribution");
  expect(
    (await read(reader.key, "list_my_contributions")).contributions,
  ).toEqual([]);
  expect(
    (await read(reader.key, "list_shared_contributions")).contributions,
  ).toEqual([]);

  expect(await proposals.submit(author.token, contributionId, true, 1)).toBe(
    "submitted",
  );
  expect(
    (await publications.accept(moderator, contributionId, 1, true)).kind,
  ).toBe("ready");
  expect(
    (await read(author.key, "get_my_contribution", { contributionId })).sharing,
  ).toMatchObject({ sharedId: null, state: "accepted", revision: 1 });
  const published = await publications.publish(author.token, {
    operationId: randomUUID(),
    proposalId: contributionId,
    revision: 1,
    attribution: "An invented pseudonym",
    audience: "members",
    permissionVersion: DISPLAY_PERMISSION,
    confirmed: true,
  });
  if (published.kind !== "ready") throw Error(published.kind);
  const sharedId = published.value.id;
  expect(
    (await read(author.key, "get_my_contribution", { contributionId })).sharing,
  ).toMatchObject({
    sharedId,
    state: "published",
    attribution: "An invented pseudonym",
  });
  const page = await read(reader.key, "list_shared_contributions");
  expect(page).toMatchObject({
    contributions: [
      {
        sharedId,
        title: value.title,
        text: value.body,
        sources: value.sources,
        attribution: "An invented pseudonym",
        originallySample: false,
      },
    ],
    older: null,
  });
  const one = await read(reader.key, "get_shared_contribution", { sharedId });
  expect(one).toEqual(page.contributions[0]);
  // AC2: nothing identifies the author's account.
  const seen = JSON.stringify([page, one]);
  expect(seen).not.toContain(author.id);
  expect(seen).not.toContain(author.displayName);
  expect(seen).not.toMatch(/memberId|workspaceId/);
  // Unshared: gone for the reader at once.
  expect(
    (await publications.withdraw(author.token, contributionId, 1)).kind,
  ).toBe("ready");
  expect(
    await refusal(reader.key, "get_shared_contribution", { sharedId }),
  ).toContain("unshared or withdrawn");
  expect(
    (await read(reader.key, "list_shared_contributions")).contributions,
  ).toEqual([]);
});

it("MCPCOM-06 a student's key reads the workflow library and only its owner's feedback notes", async () => {
  const owner = await member("Invented Noter Hal"),
    other = await member("Invented Other Ivy");
  const library = await read(owner.key, "list_workflows");
  const first = library.workflows.find(
    (w: { workflowId: string }) => w.workflowId === "WF-001",
  );
  expect(first).toMatchObject({ title: expect.any(String) });
  const narrowed = await read(owner.key, "list_workflows", {
    search: "zz-invented-no-such-workflow",
  });
  expect(narrowed.workflows).toEqual([]);
  const workflow = await read(owner.key, "get_workflow", {
    workflowId: "WF-001",
    version: first.version,
  });
  expect(workflow).toMatchObject({
    workflowId: "WF-001",
    version: first.version,
    downloadName: `WF-001-v${first.version}.md`,
  });
  expect(workflow.download.length).toBeGreaterThan(100);
  expect(
    await refusal(owner.key, "get_workflow", {
      workflowId: "WF-001",
      version: first.version + 1,
    }),
  ).toContain("version is unavailable");
  expect(
    await refusal(owner.key, "get_workflow", { workflowId: "WF-404" }),
  ).toContain("does not exist");

  expect(
    await feedback.save(
      owner.token,
      "WF-001",
      first.version,
      "Invented private note about step two.",
      0,
    ),
  ).toBe(true);
  expect(await read(owner.key, "list_my_workflow_notes")).toMatchObject({
    notes: [
      {
        workflowId: "WF-001",
        workflowVersion: first.version,
        note: "Invented private note about step two.",
        revision: 1,
      },
    ],
  });
  expect(
    (await read(owner.key, "list_my_workflow_notes", { workflowId: "WF-002" }))
      .notes,
  ).toEqual([]);
  expect((await read(other.key, "list_my_workflow_notes")).notes).toEqual([]);
});
