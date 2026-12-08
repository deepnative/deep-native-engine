import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { agentChangeLog } from "../../src/agent-changes.ts";
import { agentKeyStore } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import { circleDiscussionStore } from "../../src/circle-discussion.ts";
import { circleStore } from "../../src/circles.ts";
import { eventCatalogReader } from "../../src/event-catalog.ts";
import { eventEnrollmentStore } from "../../src/event-enrollments.ts";
import { MCP_TOOL_NAMES } from "../../src/mcp-tools.ts";
import { WRITE_TOOL_NAMES } from "../../src/mcp-write-tools.ts";
import { memberEventCatalog } from "../../src/member-event-catalog.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { publicationStore } from "../../src/proposal-publication.ts";
import { proposalStore } from "../../src/proposals.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { migrate, store } from "../../src/store.ts";
import { workflowFeedbackStore } from "../../src/workflow-feedback.ts";
import { workflowBundle } from "../../src/workflow-registry.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #964 MCPCOMW-01..07 on real PostgreSQL through the real community stores: a
// student's agent key that can make changes does what the student's own
// community pages do. Invented people, posts, events and contributions only.
const pool = testPool(),
  members = store(pool),
  secret = "mcp-community-write-integration-test",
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
  keys = agentKeyStore(pool, Buffer.alloc(32, 12)),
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
    agentChanges: agentChangeLog(pool),
  });
const CIRCLE = "everyday-ai",
  EVENT = "local-registration-rehearsal";

const page = (path: string, token: string) =>
  withLoopback(application, (s) =>
    request(s).get(path).set("Host", host).set("Cookie", `${COOKIE}=${token}`),
  );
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
  const key = /dne_agent_[a-f0-9]{64}/.exec(created.text)?.[0];
  if (!key) throw Error("No key on the page");
  return key;
}
/** An invented member with a key that can make changes. */
async function member(displayName: string) {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const session = await members.session(token);
  if (session.kind !== "active") throw Error("Invented member missing");
  await pool.query("UPDATE learners SET display_name=$2 WHERE id=$1", [
    session.learner.id,
    displayName,
  ]);
  return { token, key: await createKey(token, "Desk", true), displayName };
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
  args: Record<string, unknown>,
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
const recorded = async (token: string) =>
  (
    await pool.query<{ tool: string; outcome: string }>(
      "SELECT e.tool,e.outcome FROM agent_change_events e JOIN agent_keys k ON k.id=e.key_id JOIN principals p ON p.id=k.principal_id WHERE p.token_hash=encode(sha256(convert_to($1,'utf8')),'hex') ORDER BY e.occurred_at,e.id",
      [token],
    )
  ).rows.map((row) => `${row.tool}:${row.outcome}`);

beforeAll(async () => {
  await migrate(pool);
  await pool.query("TRUNCATE principals,private_event_inventory CASCADE");
});
afterAll(async () => {
  await pool.end();
});

it("MCPCOMW-01 MCPCOMW-02 MCPCOMW-07 an agent joins a circle, enables sharing and asks a question a peer's agent answers; nothing is posted without the choice or the second call, and a read-only key has none of it", async () => {
  const asker = await member("Invented Asker Ada"),
    peer = await member("Invented Peer Bo");
  const readOnly = await createKey(asker.token, "Reader", false);
  const names = async (key: string) =>
    (
      (await rpc(key, "tools/list", {})).body.result.tools as { name: string }[]
    ).map((t) => t.name);
  expect(await names(readOnly)).toEqual(MCP_TOOL_NAMES);
  expect(await names(asker.key)).toEqual([
    ...MCP_TOOL_NAMES,
    ...WRITE_TOOL_NAMES,
  ]);
  const unknown = await rpc(readOnly, "tools/call", {
    name: "join_circle",
    arguments: { circleId: CIRCLE },
  });
  expect(unknown.body.error.message).toBe("Unknown tool: join_circle");
  expect(
    (await circles.list(asker.token))!.find((c) => c.id === CIRCLE)!.joined,
  ).toBe(false);

  expect(await done(asker.key, "join_circle", { circleId: CIRCLE })).toEqual({
    changed: true,
    circleId: CIRCLE,
    joined: true,
  });
  expect(
    await done(asker.key, "join_circle", { circleId: CIRCLE }),
  ).toMatchObject({ changed: false, alreadyJoined: true });
  expect((await page("/circles", asker.token)).text).toContain(
    "Leave Everyday AI practice",
  );

  // MCPCOMW-02: joined, but no sharing choice yet.
  const question = {
    circleId: CIRCLE,
    text: "Invented question about a sample prompt?",
  };
  expect(await refusal(asker.key, "post_circle_question", question)).toContain(
    "enable_circle_sharing",
  );
  const enabled = await confirmed(asker.key, "enable_circle_sharing", {
    circleId: CIRCLE,
  });
  expect(enabled.willChange.confirms).toContain("under this exact policy");
  expect(enabled.sharing).toBe("enabled");
  expect(
    await done(asker.key, "enable_circle_sharing", { circleId: CIRCLE }),
  ).toMatchObject({ changed: false, alreadyEnabled: true });

  // A first call alone posts nothing, and its code is no good for other words.
  const first = await done(asker.key, "post_circle_question", question);
  expect(first.changed).toBe(false);
  expect(
    (await done(asker.key, "list_my_circle_posts", { circleId: CIRCLE })).posts,
  ).toEqual([]);
  expect(
    await refusal(asker.key, "post_circle_question", {
      circleId: CIRCLE,
      text: "Other invented words?",
      confirmationCode: first.confirmationCode,
    }),
  ).toContain("confirmation code isn't valid");
  const posted = await done(asker.key, "post_circle_question", {
    ...question,
    confirmationCode: first.confirmationCode,
  });
  expect(posted.changed).toBe(true);
  // AC5: the same code again makes no second post.
  expect(
    await refusal(asker.key, "post_circle_question", {
      ...question,
      confirmationCode: first.confirmationCode,
    }),
  ).toContain("confirmation code isn't valid");

  await done(peer.key, "join_circle", { circleId: CIRCLE });
  await confirmed(peer.key, "enable_circle_sharing", { circleId: CIRCLE });
  const reply = await confirmed(peer.key, "post_circle_reply", {
    circleId: CIRCLE,
    postId: posted.postId,
    text: "Invented reply with one suggestion.",
  });
  expect(reply.willChange.question).toBe(question.text);
  expect(reply.questionId).toBe(posted.postId);

  const thread = await page(
    `/circles/${CIRCLE}/discussion/threads/${posted.postId}`,
    asker.token,
  );
  expect(thread.status).toBe(200);
  expect(thread.text).toContain("Invented question about a sample prompt?");
  expect(thread.text).toContain("Invented reply with one suggestion.");
  expect(thread.text).not.toContain(peer.displayName);
  const read = await done(asker.key, "get_circle_thread", {
    circleId: CIRCLE,
    postId: posted.postId,
  });
  expect(read.replies).toHaveLength(1);

  expect(await recorded(asker.token)).toEqual([
    "join_circle:changed",
    "enable_circle_sharing:changed",
    "post_circle_question:changed",
  ]);
  const access = await page("/account/agent-keys", asker.token);
  expect(access.text).toContain(
    "Ask a question in a circle, with key “Desk”. Done.",
  );

  // Withdrawing sharing and leaving, each in two calls.
  const withdrawn = await confirmed(peer.key, "withdraw_circle_sharing", {
    circleId: CIRCLE,
  });
  expect(withdrawn.sharing).toBe("withdrawn");
  expect(
    (
      await done(asker.key, "get_circle_thread", {
        circleId: CIRCLE,
        postId: posted.postId,
      })
    ).replies,
  ).toEqual([]);
  expect(
    (await confirmed(peer.key, "leave_circle", { circleId: CIRCLE })).left,
  ).toBe(true);
  expect(
    await refusal(peer.key, "leave_circle", { circleId: CIRCLE }),
  ).toContain("you aren't in this circle");
});

it("MCPCOMW-03 an agent withdraws its owner's post, reports a peer's, and asks for a hidden post to be reconsidered, then withdraws the request", async () => {
  const owner = await member("Invented Owner Cy"),
    peer = await member("Invented Peer Di");
  for (const m of [owner, peer]) {
    await done(m.key, "join_circle", { circleId: CIRCLE });
    await confirmed(m.key, "enable_circle_sharing", { circleId: CIRCLE });
  }
  const ask = async (key: string, text: string) =>
    (await confirmed(key, "post_circle_question", { circleId: CIRCLE, text }))
      .postId as string;
  const kept = await ask(owner.key, "Invented question to be hidden?"),
    gone = await ask(owner.key, "Invented question to withdraw?"),
    theirs = await ask(peer.key, "Invented peer question?");

  // Withdraw: only the owner's own post, and its text is erased.
  expect(
    await refusal(peer.key, "withdraw_circle_post", {
      circleId: CIRCLE,
      postId: gone,
    }),
  ).toContain("isn't one you can act on");
  const withdrawal = await confirmed(owner.key, "withdraw_circle_post", {
    circleId: CIRCLE,
    postId: gone,
  });
  expect(withdrawal.willChange.erases).toContain("can't be restored");
  const mine = (
    await done(owner.key, "list_my_circle_posts", { circleId: CIRCLE })
  ).posts as { id: string; state: string; body: string | null }[];
  expect(mine.find((p) => p.id === gone)).toMatchObject({
    state: "withdrawn",
    body: null,
  });
  expect(
    await done(owner.key, "withdraw_circle_post", {
      circleId: CIRCLE,
      postId: gone,
    }),
  ).toMatchObject({ changed: false, alreadyWithdrawn: true });

  // Report: one call, a private receipt, and a second category is refused.
  const report = await done(owner.key, "report_circle_post", {
    circleId: CIRCLE,
    postId: theirs,
    category: "off_topic",
  });
  expect(report.changed).toBe(true);
  expect(
    (await done(owner.key, "list_my_circle_reports", { circleId: CIRCLE }))
      .reports,
  ).toMatchObject([{ reportId: report.reportId, category: "off_topic" }]);
  expect(
    await refusal(owner.key, "report_circle_post", {
      circleId: CIRCLE,
      postId: theirs,
      category: "conduct",
    }),
  ).toContain("already reported this post under another category");

  // Reconsideration: not offered until a moderator has hidden the post.
  const review = { circleId: CIRCLE, postId: kept, reason: "missing_context" };
  expect(
    await refusal(owner.key, "request_circle_post_review", review),
  ).toContain("can't be requested for this post now");
  const auth = authorizationStore(pool),
    admin = randomBytes(32).toString("hex"),
    moderator = randomBytes(32).toString("hex");
  await auth.provisionStaff(
    admin,
    "platform_admin",
    new Date(Date.now() + 3_600_000),
  );
  const staffId = await auth.provisionStaff(
    moderator,
    "moderator",
    new Date(Date.now() + 3_600_000),
  );
  expect(
    (
      await discussion.grantModerator(
        admin,
        staffId,
        CIRCLE,
        randomUUID(),
        new Date(Date.now() + 1_800_000),
      )
    ).kind,
  ).toBe("ready");
  expect(
    (
      await discussion.moderate(
        moderator,
        CIRCLE,
        kept,
        randomUUID(),
        "hide",
        1,
        "off_topic",
      )
    ).kind,
  ).toBe("ready");
  const asked = await confirmed(
    owner.key,
    "request_circle_post_review",
    review,
  );
  expect(asked.willChange.confirms).toContain("not a promise of response");
  const receipt = await page(
    `/circles/${CIRCLE}/discussion/appeals/${asked.requestId}`,
    owner.token,
  );
  expect(receipt.status).toBe(200);
  expect(receipt.text).toContain("Your private reconsideration request");
  // Another member's key can't withdraw it.
  expect(
    await refusal(peer.key, "withdraw_circle_post_review", {
      circleId: CIRCLE,
      requestId: asked.requestId,
    }),
  ).toContain("isn't one you can act on");
  await confirmed(owner.key, "withdraw_circle_post_review", {
    circleId: CIRCLE,
    requestId: asked.requestId,
  });
  expect(
    await refusal(owner.key, "withdraw_circle_post_review", {
      circleId: CIRCLE,
      requestId: asked.requestId,
    }),
  ).toContain("this request is withdrawn, not pending");
});

it("MCPCOMW-04 an agent registers its owner for the practice event in two calls and withdraws; an unknown event registers nothing", async () => {
  const student = await member("Invented Student Eve"),
    other = await member("Invented Other Flo");
  const args = { eventId: EVENT, version: 1 };
  const registered = await confirmed(student.key, "register_for_event", args);
  expect(registered.willChange.confirms).toContain("not a real appointment");
  const registrationId = registered.registrationId as string;
  expect(
    (await page(`/events/registrations/${registrationId}`, student.token))
      .status,
  ).toBe(200);
  expect(await done(student.key, "register_for_event", args)).toEqual({
    changed: false,
    alreadyRegistered: true,
    registrationId,
  });
  expect(
    await refusal(student.key, "register_for_event", {
      eventId: "everyday-ai-preview",
      version: 2,
    }),
  ).toContain("practice registration is unavailable");
  // Another member's key can't withdraw it.
  expect(
    await refusal(other.key, "withdraw_event_registration", { registrationId }),
  ).toContain("unavailable to this account");
  await confirmed(student.key, "withdraw_event_registration", {
    registrationId,
  });
  expect(
    (await done(student.key, "get_event_registration", { registrationId }))
      .withdrawnAt,
  ).not.toBeNull();
  expect(
    await done(student.key, "withdraw_event_registration", { registrationId }),
  ).toMatchObject({ changed: false, alreadyWithdrawn: true });
});

it("MCPCOMW-05 an agent saves, corrects and submits a contribution, shares it once a reviewer has accepted it, and stops sharing; stale and unaccepted changes do nothing", async () => {
  const author = await member("Invented Author Gus"),
    reader = await member("Invented Reader Hal");
  const moderator = randomBytes(32).toString("hex");
  await authorizationStore(pool).provisionStaff(
    moderator,
    "moderator",
    new Date(Date.now() + 3_600_000),
  );
  const text = {
    title: "Invented member method",
    text: "Original invented text with two source checks.",
    sources: "Original fixture text only.",
  };
  const saved = await done(author.key, "save_contribution_draft", text);
  const contributionId = saved.contributionId as string;
  expect(
    await done(author.key, "get_my_contribution", { contributionId }),
  ).toMatchObject({
    text: text.text,
    state: "draft",
    revision: 1,
    origin: "member",
  });

  // Correct with the revision read; the old revision then changes nothing.
  const corrected = {
    ...text,
    text: "Corrected invented text with three checks.",
  };
  await done(author.key, "edit_contribution_draft", {
    contributionId,
    expectedRevision: 1,
    ...corrected,
  });
  expect(
    await refusal(author.key, "edit_contribution_draft", {
      contributionId,
      expectedRevision: 1,
      ...text,
    }),
  ).toContain("changed since it was read");
  expect(
    await refusal(reader.key, "edit_contribution_draft", {
      contributionId,
      expectedRevision: 2,
      ...text,
    }),
  ).toContain("only your own draft");
  expect(
    (await page(`/contribute/${contributionId}`, author.token)).text,
  ).toContain("Corrected invented text with three checks.");

  // Not yet accepted, so it can't be shared.
  const sharing = { contributionId, attribution: "An invented pseudonym" };
  expect(await refusal(author.key, "share_contribution", sharing)).toContain(
    "only after a reviewer has accepted",
  );
  expect(
    await refusal(reader.key, "submit_contribution", { contributionId }),
  ).toContain("Only your own contribution");
  const submitted = await confirmed(author.key, "submit_contribution", {
    contributionId,
  });
  expect(submitted.willChange).toMatchObject({ revision: 2 });
  expect(submitted.willChange.confirms).toContain(
    "I created this contribution",
  );
  expect(
    (await page(`/contribute/${contributionId}`, author.token)).text,
  ).toContain("Rights confirmed for revision 2");
  expect(
    await refusal(author.key, "submit_contribution", { contributionId }),
  ).toContain("this contribution is submitted");

  expect(
    (await publications.accept(moderator, contributionId, 2, true)).kind,
  ).toBe("ready");
  const shared = await confirmed(author.key, "share_contribution", sharing);
  expect(shared.willChange).toMatchObject({ revision: 2, audience: "members" });
  expect(shared.state).toBe("published");
  expect(await done(author.key, "share_contribution", sharing)).toMatchObject({
    changed: false,
    alreadyShared: true,
    sharedContributionId: shared.sharedContributionId,
  });
  const seen = await page("/contributions", reader.token);
  expect(seen.text).toContain("Invented member method");
  expect(seen.text).toContain("An invented pseudonym");
  expect(seen.text).not.toContain(author.displayName);

  expect(
    await refusal(reader.key, "unshare_contribution", { contributionId }),
  ).toContain("Only your own contribution");
  const stopped = await confirmed(author.key, "unshare_contribution", {
    contributionId,
  });
  expect(stopped.state).toBe("withdrawn");
  expect((await page("/contributions", reader.token)).text).not.toContain(
    "Invented member method",
  );
  expect(
    await refusal(author.key, "unshare_contribution", { contributionId }),
  ).toContain("isn't shared");

  // Withdrawing erases the text.
  const withdrawn = await confirmed(author.key, "withdraw_contribution", {
    contributionId,
  });
  expect(withdrawn.state).toBe("withdrawn");
  expect(
    await done(author.key, "get_my_contribution", { contributionId }),
  ).toMatchObject({ state: "withdrawn", text: null });
  expect(
    await done(author.key, "withdraw_contribution", { contributionId }),
  ).toMatchObject({ changed: false, alreadyWithdrawn: true });
});

it("MCPCOMW-06 an agent saves its owner's private workflow note, replaces it with the revision it read, and withdraws it in two calls", async () => {
  const student = await member("Invented Student Ivy"),
    other = await member("Invented Other Jo");
  const version = (await workflowBundle("WF-001"))!.version;
  const on = { workflowId: "WF-001", workflowVersion: version };
  await done(student.key, "save_workflow_note", {
    ...on,
    note: "Invented private note about step two.",
    expectedRevision: 0,
  });
  // A second new note, or an old version, saves nothing.
  expect(
    await refusal(student.key, "save_workflow_note", {
      ...on,
      note: "Another invented note.",
      expectedRevision: 0,
    }),
  ).toContain("list_my_workflow_notes");
  expect(
    await refusal(student.key, "save_workflow_note", {
      workflowId: "WF-001",
      workflowVersion: version + 1,
      note: "Invented note on a version that isn't current.",
      expectedRevision: 0,
    }),
  ).toContain("Nothing was changed");
  const [saved] = (await done(student.key, "list_my_workflow_notes")).notes;
  expect(saved).toMatchObject({
    ...on,
    note: "Invented private note about step two.",
  });
  await done(student.key, "save_workflow_note", {
    ...on,
    note: "Invented replacement note.",
    expectedRevision: saved.revision,
  });
  expect(
    (await page("/workflow-feedback/WF-001", student.token)).text,
  ).toContain("Invented replacement note.");
  expect(await refusal(other.key, "withdraw_workflow_note", on)).toContain(
    "no note on that workflow version",
  );
  const withdrawn = await confirmed(student.key, "withdraw_workflow_note", on);
  expect(withdrawn.willChange.note).toBe("Invented replacement note.");
  expect((await done(student.key, "list_my_workflow_notes")).notes).toEqual([]);
  expect(await recorded(student.token)).toEqual([
    "save_workflow_note:changed",
    "save_workflow_note:refused",
    "save_workflow_note:refused",
    "save_workflow_note:changed",
    "withdraw_workflow_note:changed",
  ]);
});
