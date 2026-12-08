import { expect, it, vi } from "vitest";
import {
  communityWrites,
  type CommunityChangeStores,
} from "../../src/mcp-community-write-tools.ts";
import { confirmations } from "../../src/mcp-confirmations.ts";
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

// #964 MCPCOMW-01..07 against fakes: a student's key that can make changes
// changes the community pages. Invented people, posts and events only.
const token = "a".repeat(64),
  circleId = "everyday-ai",
  postId = "11111111-1111-4111-8111-111111111111",
  requestId = "22222222-2222-4222-8222-222222222222",
  registrationId = "33333333-3333-4333-8333-333333333333",
  contributionId = "44444444-4444-4444-8444-444444444444",
  sharedId = "55555555-5555-4555-8555-555555555555",
  UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NAMES = [
  "join_circle",
  "leave_circle",
  "enable_circle_sharing",
  "withdraw_circle_sharing",
  "post_circle_question",
  "post_circle_reply",
  "withdraw_circle_post",
  "report_circle_post",
  "request_circle_post_review",
  "withdraw_circle_post_review",
  "register_for_event",
  "withdraw_event_registration",
  "save_contribution_draft",
  "edit_contribution_draft",
  "submit_contribution",
  "withdraw_contribution",
  "share_contribution",
  "unshare_contribution",
  "save_workflow_note",
  "withdraw_workflow_note",
];
const TWO_STEP = NAMES.filter(
  (name) =>
    ![
      "join_circle",
      "report_circle_post",
      "save_contribution_draft",
      "edit_contribution_draft",
      "save_workflow_note",
    ].includes(name),
);
const INVALID = /isn't valid|aren't accepted/;
const tools = communityWrites({ data, refused, CODE, TWO_CALLS, changing });
type Community = NonNullable<CommunityChangeStores["community"]>;
type Args = Record<string, unknown>;

const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const ready = (value: unknown) => ({ kind: "ready", value });
const fresh = (value: unknown) => ({
  kind: "ready",
  value,
  deadline: performance.now() + 60_000,
});
const circle = (joined: boolean) => ({
  id: circleId,
  title: "Everyday AI practice",
  goal: "everyday",
  description: "Invented circle.",
  capacity: 12,
  joined,
  seatsRemaining: 5,
});
const event = {
  id: "local-registration-rehearsal",
  version: 1,
  title: "Invented rehearsal",
  startsAt: "2027-01-10T15:00:00.000Z",
  endsAt: "2027-01-10T16:00:00.000Z",
  localRegistration: true,
};
const draft = {
  origin: "member",
  id: contributionId,
  title: "Invented method",
  state: "draft",
  revision: 2,
};
const source = { id: contributionId, title: "Invented method" };
const receipt = (state: string) => ({ id: sharedId, revision: 2, state });
const note = {
  workflowId: "WF-001",
  workflowVersion: 3,
  note: "Invented note.",
  revision: 4,
};
const text = { title: "Invented method", text: "Two checks.", sources: "Own." };

/** Stores that accept everything, with any part replaced. */
const stores = (
  over: { [K in keyof Community]?: Record<string, unknown> } = {},
) => {
  const community = {
    circles: {
      list: gives([circle(false)]),
      join: gives("joined"),
      leave: gives(true),
      ...over.circles,
    },
    discussion: {
      choice: gives(ready({ generation: "7", active: false })),
      choose: gives(ready({ id: "c" })),
      withdrawChoice: gives(ready({ id: "c" })),
      thread: gives(
        ready({ root: { id: postId, body: "Invented question?" } }),
      ),
      post: gives(ready({ id: postId })),
      withdraw: gives(ready({ id: postId })),
      report: gives(ready({ id: requestId })),
      moderationNotice: gives(ready({ postState: "visible" })),
      appeals: gives(ready({ canRequest: true, decisionRevision: 3 })),
      appealReceipt: gives(ready({ state: "pending", postId })),
      requestAppeal: gives(ready({ id: requestId })),
      withdrawAppeal: gives(ready({ id: requestId })),
      ...over.discussion,
    },
    enrollments: {
      preview: gives({
        event,
        canEnroll: true,
        remaining: 4,
        activeReceiptId: null,
      }),
      enroll: vi.fn(async (..._args: unknown[]) => ({
        kind: "enrolled",
        receiptId: registrationId,
      })),
      receipt: gives({
        id: registrationId,
        eventId: event.id,
        title: event.title,
        withdrawnAt: null,
      }),
      withdraw: gives("withdrawn"),
      ...over.enrollments,
    },
    proposals: {
      preview: gives(draft),
      createDraft: gives(contributionId),
      editDraft: gives("saved"),
      submit: gives("submitted"),
      withdraw: gives(true),
      ...over.proposals,
    },
    publications: {
      owner: gives(fresh({ source, receipt: receipt("accepted") })),
      publish: gives(fresh(receipt("published"))),
      withdraw: gives(fresh(receipt("withdrawn"))),
      ...over.publications,
    },
    workflowFeedback: {
      list: gives([note]),
      save: gives(true),
      withdraw: gives(true),
      ...over.workflowFeedback,
    },
  };
  return {
    community: community as unknown as Community,
    fakes: community,
  };
};
const without = (part: keyof Community) => {
  const made = stores();
  delete made.community[part];
  return made;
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
  made: CommunityChangeStores,
  name: string,
  args: Args,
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
const twice = async (made: CommunityChangeStores, name: string, args: Args) => {
  const held = context();
  const first = body(await call(made, name, args, held));
  expect(first.changed).toBe(false);
  const second = await call(
    made,
    name,
    { ...args, confirmationCode: first.confirmationCode },
    held,
  );
  return { willChange: first.willChange, second, held };
};

it("AC2 AC3 lists the twenty community changes last, and marks which take two calls", () => {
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
  ).toEqual([
    "leave_circle",
    "withdraw_circle_sharing",
    "withdraw_circle_post",
    "withdraw_contribution",
    "withdraw_workflow_note",
  ]);
});

it("AC1 every tool says the site isn't set up when the community stores aren't there", async () => {
  for (const name of NAMES)
    expect(said(await call({}, name, {}))).toContain("isn't set up");
});

it("MCPCOMW-01 joins a circle once, and says when it is full, unknown or unavailable", async () => {
  const made = stores();
  const held = context();
  expect(body(await call(made, "join_circle", { circleId }, held))).toEqual({
    changed: true,
    circleId,
    joined: true,
  });
  expect(made.fakes.circles.join).toHaveBeenCalledWith(token, circleId);
  expect(held.log.begin).toHaveBeenCalledWith("key", "join_circle");
  expect(held.log.finish).toHaveBeenCalledWith("change", "changed");

  const joined = stores({ circles: { list: gives([circle(true)]) } });
  expect(body(await call(joined, "join_circle", { circleId }))).toEqual({
    changed: false,
    alreadyJoined: true,
    circleId,
  });
  expect(joined.fakes.circles.join).not.toHaveBeenCalled();

  expect(
    said(
      await call(stores({ circles: { join: gives("full") } }), "join_circle", {
        circleId,
      }),
    ),
  ).toContain("the circle is full");
  expect(
    said(
      await call(
        stores({ circles: { join: gives("denied") } }),
        "join_circle",
        {
          circleId,
        },
      ),
    ),
  ).toMatch(/othing was found/);
  expect(
    said(await call(made, "join_circle", { circleId: "no-such-circle" })),
  ).toMatch(/othing was found/);
  expect(
    said(
      await call(stores({ circles: { list: gives(null) } }), "join_circle", {
        circleId,
      }),
    ),
  ).toContain("circles are unavailable");
  expect(said(await call(made, "join_circle", { circleId: "" }))).toMatch(
    INVALID,
  );
  expect(said(await call(made, "join_circle", { circleId: 7 }))).toMatch(
    INVALID,
  );
  expect(
    said(await call(without("circles"), "join_circle", { circleId })),
  ).toContain("isn't set up");
});

it("MCPCOMW-01 leaves a circle in two calls, after saying what leaving removes", async () => {
  const made = stores({ circles: { list: gives([circle(true)]) } });
  const { willChange, second } = await twice(made, "leave_circle", {
    circleId,
  });
  expect(willChange).toMatchObject({ circleId, title: "Everyday AI practice" });
  expect(willChange.ends).toContain("does not republish");
  expect(body(second)).toEqual({ changed: true, circleId, left: true });
  expect(made.fakes.circles.leave).toHaveBeenCalledTimes(1);

  expect(said(await call(stores(), "leave_circle", { circleId }))).toContain(
    "you aren't in this circle",
  );
  const gone = stores({
    circles: { list: gives([circle(true)]), leave: gives(false) },
  });
  expect(
    said((await twice(gone, "leave_circle", { circleId })).second),
  ).toContain("already have left");
});

it("MCPCOMW-01 enables sharing in two calls with the generation it read and the page's policy", async () => {
  const made = stores();
  const { willChange, second, held } = await twice(
    made,
    "enable_circle_sharing",
    { circleId },
  );
  expect(willChange.policy).toBe("circle-discussion-test-v1");
  expect(willChange.confirms).toContain("under this exact policy");
  expect(willChange.confirms).toContain("AI service another member uses");
  expect(body(second)).toEqual({ changed: true, circleId, sharing: "enabled" });
  expect(made.fakes.discussion.choose).toHaveBeenCalledWith(
    token,
    circleId,
    expect.stringMatching(UUID),
    "7",
    "circle-discussion-test-v1",
    true,
  );
  // AC2: recorded before the store is called.
  expect(held.log.begin.mock.invocationCallOrder[0]).toBeLessThan(
    made.fakes.discussion.choose.mock.invocationCallOrder[0]!,
  );

  const active = stores({
    discussion: { choice: gives(ready({ generation: "7", active: true })) },
  });
  expect(
    body(await call(active, "enable_circle_sharing", { circleId })),
  ).toEqual({ changed: false, alreadyEnabled: true, circleId });
  for (const [kind, words] of [
    ["denied", "haven't joined this circle"],
    ["invalid", "isn't valid"],
  ] as const)
    expect(
      said(
        await call(
          stores({ discussion: { choice: gives({ kind }) } }),
          "enable_circle_sharing",
          { circleId },
        ),
      ),
    ).toContain(words);
  for (const [kind, words] of [
    ["denied", "haven't joined this circle"],
    ["limit", "limit for that has been reached"],
    ["conflict", "changed since it was read"],
    ["invalid", "aren't accepted"],
  ] as const)
    expect(
      said(
        (
          await twice(
            stores({ discussion: { choose: gives({ kind }) } }),
            "enable_circle_sharing",
            { circleId },
          )
        ).second,
      ),
    ).toContain(words);
  expect(
    said(await call(made, "enable_circle_sharing", { circleId: "" })),
  ).toMatch(INVALID);
  expect(
    said(
      await call(without("discussion"), "enable_circle_sharing", { circleId }),
    ),
  ).toContain("isn't set up");
});

it("MCPCOMW-01 withdraws sharing in two calls, and says when there is no choice to withdraw", async () => {
  const made = stores();
  const { willChange, second } = await twice(made, "withdraw_circle_sharing", {
    circleId,
  });
  expect(willChange.confirms).toContain("removed from peer views");
  expect(body(second)).toEqual({
    changed: true,
    circleId,
    sharing: "withdrawn",
  });
  expect(made.fakes.discussion.withdrawChoice).toHaveBeenCalledWith(
    token,
    circleId,
    true,
  );
  const none = stores({
    discussion: { withdrawChoice: gives({ kind: "conflict" }) },
  });
  expect(
    said((await twice(none, "withdraw_circle_sharing", { circleId })).second),
  ).toContain("no active sharing choice");
  expect(
    said(
      await call(made, "withdraw_circle_sharing", {
        circleId: "x".repeat(101),
      }),
    ),
  ).toMatch(INVALID);
});

it("MCPCOMW-01 MCPCOMW-02 posts a question only with the sharing choice and both calls, once", async () => {
  const sharing = {
    choice: gives(ready({ generation: "7", active: true })),
  };
  const made = stores({ discussion: sharing });
  const args = { circleId, text: "Invented question?" };
  const held = context();
  const first = body(await call(made, "post_circle_question", args, held));
  expect(first.willChange).toMatchObject({ question: "Invented question?" });
  expect(first.willChange.confirms).toContain("never your name");
  expect(made.fakes.discussion.post).not.toHaveBeenCalled();
  // A code given for other words posts nothing.
  expect(
    said(
      await call(
        made,
        "post_circle_question",
        {
          circleId,
          text: "Other words?",
          confirmationCode: first.confirmationCode,
        },
        held,
      ),
    ),
  ).toContain("confirmation code isn't valid");
  expect(made.fakes.discussion.post).not.toHaveBeenCalled();
  const code = { ...args, confirmationCode: first.confirmationCode };
  expect(body(await call(made, "post_circle_question", code, held))).toEqual({
    changed: true,
    circleId,
    postId,
  });
  expect(made.fakes.discussion.post).toHaveBeenCalledWith(
    token,
    circleId,
    expect.stringMatching(UUID),
    "Invented question?",
    true,
  );
  // AC5: the code is spent, so the same call again posts nothing more.
  expect(said(await call(made, "post_circle_question", code, held))).toContain(
    "confirmation code isn't valid",
  );
  expect(made.fakes.discussion.post).toHaveBeenCalledTimes(1);

  for (const choice of [
    ready({ generation: "7", active: false }),
    { kind: "denied" },
  ])
    expect(
      said(
        await call(
          stores({ discussion: { choice: gives(choice) } }),
          "post_circle_question",
          args,
        ),
      ),
    ).toContain("enable_circle_sharing");
  for (const text of ["   ", "x".repeat(2001), 7, undefined])
    expect(
      said(await call(made, "post_circle_question", { circleId, text })),
    ).toMatch(INVALID);
  expect(
    said(await call(made, "post_circle_question", { circleId: "", text: "?" })),
  ).toMatch(INVALID);
});

it("MCPCOMW-01 replies to a question it can read, in two calls", async () => {
  const made = stores();
  const args = { circleId, postId, text: "Invented reply." };
  const { willChange, second } = await twice(made, "post_circle_reply", args);
  expect(willChange).toMatchObject({
    question: "Invented question?",
    reply: "Invented reply.",
  });
  expect(body(second)).toEqual({
    changed: true,
    circleId,
    postId,
    questionId: postId,
  });
  expect(made.fakes.discussion.post).toHaveBeenCalledWith(
    token,
    circleId,
    expect.stringMatching(UUID),
    "Invented reply.",
    true,
    postId,
  );
  expect(
    said(
      await call(
        stores({ discussion: { thread: gives({ kind: "denied" }) } }),
        "post_circle_reply",
        args,
      ),
    ),
  ).toContain("haven't joined this circle");
  expect(
    said(await call(made, "post_circle_reply", { ...args, postId: "" })),
  ).toMatch(INVALID);
  expect(
    said(await call(made, "post_circle_reply", { ...args, text: "" })),
  ).toMatch(INVALID);
});

it("MCPCOMW-03 withdraws the student's own post in two calls, and only theirs", async () => {
  const made = stores();
  const args = { circleId, postId };
  const { willChange, second } = await twice(
    made,
    "withdraw_circle_post",
    args,
  );
  expect(willChange.erases).toContain("can't be restored");
  expect(body(second)).toEqual({
    changed: true,
    circleId,
    postId,
    withdrawn: true,
  });
  expect(made.fakes.discussion.withdraw).toHaveBeenCalledWith(
    token,
    circleId,
    postId,
    true,
  );
  expect(
    body(
      await call(
        stores({
          discussion: {
            moderationNotice: gives(ready({ postState: "withdrawn" })),
          },
        }),
        "withdraw_circle_post",
        args,
      ),
    ),
  ).toEqual({ changed: false, alreadyWithdrawn: true, postId });
  // A peer's post has no notice for this student.
  const peers = stores({
    discussion: { moderationNotice: gives({ kind: "denied" }) },
  });
  expect(said(await call(peers, "withdraw_circle_post", args))).toContain(
    "isn't one you can act on",
  );
  expect(peers.fakes.discussion.withdraw).not.toHaveBeenCalled();
  expect(
    said(await call(made, "withdraw_circle_post", { circleId, postId: 4 })),
  ).toMatch(INVALID);
});

it("MCPCOMW-03 reports a post in one call, and says when it was already reported otherwise", async () => {
  const made = stores();
  const args = { circleId, postId, category: "off_topic" };
  expect(body(await call(made, "report_circle_post", args))).toEqual({
    changed: true,
    circleId,
    reportId: requestId,
  });
  expect(made.fakes.discussion.report).toHaveBeenCalledWith(
    token,
    circleId,
    postId,
    expect.stringMatching(UUID),
    "off_topic",
  );
  expect(
    said(
      await call(
        stores({ discussion: { report: gives({ kind: "conflict" }) } }),
        "report_circle_post",
        args,
      ),
    ),
  ).toContain("already reported this post under another category");
  expect(
    said(await call(made, "report_circle_post", { ...args, category: "rude" })),
  ).toMatch(INVALID);
  expect(
    said(await call(made, "report_circle_post", { ...args, postId: "" })),
  ).toMatch(INVALID);
});

it("MCPCOMW-03 requests reconsideration of the decision it read, and withdraws a pending request", async () => {
  const made = stores();
  const args = { circleId, postId, reason: "missing_context" };
  const asked = await twice(made, "request_circle_post_review", args);
  expect(asked.willChange.confirms).toContain("not a promise of response");
  expect(body(asked.second)).toEqual({ changed: true, circleId, requestId });
  expect(made.fakes.discussion.requestAppeal).toHaveBeenCalledWith(
    token,
    circleId,
    postId,
    expect.stringMatching(UUID),
    3,
    "missing_context",
    true,
  );
  for (const page of [
    { canRequest: false, decisionRevision: 3 },
    { canRequest: true, decisionRevision: null },
  ])
    expect(
      said(
        await call(
          stores({ discussion: { appeals: gives(ready(page)) } }),
          "request_circle_post_review",
          args,
        ),
      ),
    ).toContain("can't be requested for this post now");
  expect(
    said(
      await call(
        stores({ discussion: { appeals: gives({ kind: "denied" }) } }),
        "request_circle_post_review",
        args,
      ),
    ),
  ).toContain("haven't joined this circle");
  expect(
    said(
      await call(made, "request_circle_post_review", { ...args, reason: "x" }),
    ),
  ).toMatch(INVALID);
  expect(
    said(
      await call(made, "request_circle_post_review", { ...args, postId: "" }),
    ),
  ).toMatch(INVALID);

  const back = await twice(made, "withdraw_circle_post_review", {
    circleId,
    requestId,
  });
  expect(back.willChange).toMatchObject({ requestId, postId });
  expect(body(back.second)).toEqual({
    changed: true,
    circleId,
    requestId,
    withdrawn: true,
  });
  expect(made.fakes.discussion.withdrawAppeal).toHaveBeenCalledWith(
    token,
    circleId,
    requestId,
    true,
  );
  expect(
    said(
      await call(
        stores({
          discussion: { appealReceipt: gives(ready({ state: "upheld" })) },
        }),
        "withdraw_circle_post_review",
        { circleId, requestId },
      ),
    ),
  ).toContain("this request is upheld, not pending");
  expect(
    said(
      await call(
        stores({ discussion: { appealReceipt: gives({ kind: "denied" }) } }),
        "withdraw_circle_post_review",
        { circleId, requestId },
      ),
    ),
  ).toContain("isn't one you can act on");
  expect(
    said(
      await call(made, "withdraw_circle_post_review", {
        circleId,
        requestId: "",
      }),
    ),
  ).toMatch(INVALID);
});

it("MCPCOMW-04 registers for a practice event in two calls with one request key, or says why not", async () => {
  const made = stores();
  const args = { eventId: event.id, version: 1 };
  const { willChange, second } = await twice(made, "register_for_event", args);
  expect(willChange).toMatchObject({
    title: "Invented rehearsal",
    seatsRemaining: 4,
    confirms:
      "I want to save an invented-data registration; this is not a real appointment.",
  });
  expect(body(second)).toEqual({
    changed: true,
    registrationId,
    eventId: event.id,
    version: 1,
  });
  expect(made.fakes.enrollments.enroll).toHaveBeenCalledWith(
    token,
    event.id,
    1,
    expect.stringMatching(UUID),
  );

  const preview = (over: object) => ({
    enrollments: {
      preview: gives({
        event,
        canEnroll: true,
        remaining: 4,
        activeReceiptId: null,
        ...over,
      }),
    },
  });
  expect(
    body(
      await call(
        stores(preview({ activeReceiptId: registrationId })),
        "register_for_event",
        args,
      ),
    ),
  ).toEqual({ changed: false, alreadyRegistered: true, registrationId });
  expect(
    said(
      await call(
        stores(preview({ canEnroll: false })),
        "register_for_event",
        args,
      ),
    ),
  ).toContain("isn't open");
  for (const found of [null, { event: { ...event, localRegistration: false } }])
    expect(
      said(
        await call(
          stores({ enrollments: { preview: gives(found) } }),
          "register_for_event",
          args,
        ),
      ),
    ).toContain("practice registration is unavailable");
  for (const [outcome, words] of [
    ["full", "No seat was reserved"],
    ["conflict", "changed since it was read"],
    ["unavailable", "new registration is unavailable"],
  ] as const)
    expect(
      said(
        (
          await twice(
            stores({ enrollments: { enroll: gives({ kind: outcome }) } }),
            "register_for_event",
            args,
          )
        ).second,
      ),
    ).toContain(words);
  for (const bad of [
    { eventId: "", version: 1 },
    { eventId: event.id, version: 0 },
    { eventId: event.id, version: 2147483648 },
    { eventId: event.id },
  ])
    expect(said(await call(made, "register_for_event", bad))).toMatch(INVALID);
  expect(
    said(await call(without("enrollments"), "register_for_event", args)),
  ).toContain("isn't set up");
});

it("MCPCOMW-04 withdraws the student's own registration in two calls", async () => {
  const made = stores();
  const args = { registrationId };
  const { willChange, second } = await twice(
    made,
    "withdraw_event_registration",
    args,
  );
  expect(willChange.confirms).toBe(
    "Withdraw this exact sample registration and release its seat.",
  );
  expect(body(second)).toEqual({
    changed: true,
    registrationId,
    withdrawn: true,
  });
  expect(made.fakes.enrollments.withdraw).toHaveBeenCalledWith(
    token,
    registrationId,
  );
  expect(
    said(
      await call(
        stores({ enrollments: { receipt: gives(null) } }),
        "withdraw_event_registration",
        args,
      ),
    ),
  ).toContain("unavailable to this account");
  expect(
    body(
      await call(
        stores({
          enrollments: {
            receipt: gives({ id: registrationId, withdrawnAt: new Date() }),
          },
        }),
        "withdraw_event_registration",
        args,
      ),
    ),
  ).toEqual({ changed: false, alreadyWithdrawn: true, registrationId });
  expect(
    said(
      (
        await twice(
          stores({ enrollments: { withdraw: gives("unavailable") } }),
          "withdraw_event_registration",
          args,
        )
      ).second,
    ),
  ).toContain("unavailable to this account");
  expect(said(await call(made, "withdraw_event_registration", {}))).toMatch(
    INVALID,
  );
  expect(
    said(
      await call(without("enrollments"), "withdraw_event_registration", args),
    ),
  ).toContain("isn't set up");
});

it("MCPCOMW-05 saves a draft as the form does, with the sample tick and workflow only when given", async () => {
  const made = stores();
  expect(body(await call(made, "save_contribution_draft", text))).toEqual({
    changed: true,
    contributionId,
  });
  expect(made.fakes.proposals.createDraft).toHaveBeenLastCalledWith(
    token,
    { title: "Invented method", body: "Two checks.", sources: "Own." },
    false,
    undefined,
  );
  await call(made, "save_contribution_draft", {
    ...text,
    inventedOnly: "yes",
    workflowId: "WF-001",
    workflowVersion: 3,
  });
  expect(made.fakes.proposals.createDraft).toHaveBeenLastCalledWith(
    token,
    expect.anything(),
    true,
    { id: "WF-001", version: 3 },
  );
  expect(
    said(
      await call(
        stores({ proposals: { createDraft: gives(null) } }),
        "save_contribution_draft",
        text,
      ),
    ),
  ).toContain("use sample information and complete every field");
  for (const bad of [
    { ...text, title: " " },
    { ...text, text: "x".repeat(4001) },
    { title: "Only a title" },
    { ...text, inventedOnly: "no" },
    { ...text, workflowId: "WF-001" },
    { ...text, workflowVersion: 3 },
    { ...text, workflowId: "WF-001", workflowVersion: 0 },
  ])
    expect(said(await call(made, "save_contribution_draft", bad))).toContain(
      "Nothing was saved",
    );
  expect(
    said(await call(without("proposals"), "save_contribution_draft", text)),
  ).toContain("isn't set up");
});

it("MCPCOMW-05 corrects a draft with the revision it was given, and a stale one changes nothing", async () => {
  const made = stores();
  const args = { contributionId, expectedRevision: 2, ...text };
  expect(body(await call(made, "edit_contribution_draft", args))).toEqual({
    changed: true,
    contributionId,
  });
  expect(made.fakes.proposals.editDraft).toHaveBeenCalledWith(
    token,
    contributionId,
    { title: "Invented method", body: "Two checks.", sources: "Own." },
    2,
  );
  for (const [outcome, words] of [
    ["conflict", "changed since it was read"],
    ["denied", "only your own draft"],
    ["invalid", "aren't accepted"],
  ] as const)
    expect(
      said(
        await call(
          stores({ proposals: { editDraft: gives(outcome) } }),
          "edit_contribution_draft",
          args,
        ),
      ),
    ).toContain(words);
  expect(
    said(
      await call(made, "edit_contribution_draft", {
        ...args,
        contributionId: "",
      }),
    ),
  ).toMatch(INVALID);
  expect(
    said(
      await call(made, "edit_contribution_draft", {
        ...args,
        expectedRevision: 0,
      }),
    ),
  ).toMatch(INVALID);
  expect(
    said(await call(made, "edit_contribution_draft", { ...args, sources: "" })),
  ).toContain("Nothing was saved");
  expect(
    said(await call(without("proposals"), "edit_contribution_draft", args)),
  ).toContain("isn't set up");
});

it("MCPCOMW-05 submits the revision it read in two calls, stating the rights the student confirms", async () => {
  const made = stores();
  const args = { contributionId };
  const { willChange, second } = await twice(made, "submit_contribution", args);
  expect(willChange).toMatchObject({ title: "Invented method", revision: 2 });
  expect(willChange.confirms).toBe(
    "I created this contribution or have the rights to submit it for private moderation. No public license is granted.",
  );
  expect(body(second)).toEqual({
    changed: true,
    contributionId,
    revision: 2,
    state: "submitted",
  });
  expect(made.fakes.proposals.submit).toHaveBeenCalledWith(
    token,
    contributionId,
    true,
    2,
  );
  const sample = stores({
    proposals: {
      preview: gives({
        ...draft,
        origin: "sample",
        state: "changes_requested",
      }),
      submit: gives("replayed"),
    },
  });
  const again = await twice(sample, "submit_contribution", args);
  expect(again.willChange.confirms).toContain("I created this sample");
  expect(body(again.second).state).toBe("submitted");
  for (const [outcome, words] of [
    ["conflict", "changed since it was read"],
    ["denied", "Nothing was submitted"],
  ] as const)
    expect(
      said(
        (
          await twice(
            stores({ proposals: { submit: gives(outcome) } }),
            "submit_contribution",
            args,
          )
        ).second,
      ),
    ).toContain(words);
  expect(
    said(
      await call(
        stores({ proposals: { preview: gives(null) } }),
        "submit_contribution",
        args,
      ),
    ),
  ).toContain("Only your own contribution");
  expect(
    said(
      await call(
        stores({
          proposals: {
            preview: gives({ ...draft, state: "changes_requested_x" }),
          },
        }),
        "submit_contribution",
        args,
      ),
    ),
  ).toContain("this contribution is changes requested x");
  expect(said(await call(made, "submit_contribution", {}))).toMatch(INVALID);
  expect(
    said(await call(without("proposals"), "submit_contribution", args)),
  ).toContain("isn't set up");
});

it("MCPCOMW-05 withdraws a contribution in two calls, after saying its text is erased", async () => {
  const made = stores();
  const args = { contributionId };
  const { willChange, second } = await twice(
    made,
    "withdraw_contribution",
    args,
  );
  expect(willChange.erases).toContain("Remove the proposal text");
  expect(body(second)).toEqual({
    changed: true,
    contributionId,
    state: "withdrawn",
  });
  expect(
    body(
      await call(
        stores({
          proposals: { preview: gives({ ...draft, state: "withdrawn" }) },
        }),
        "withdraw_contribution",
        args,
      ),
    ),
  ).toEqual({ changed: false, alreadyWithdrawn: true, contributionId });
  expect(
    said(
      (
        await twice(
          stores({ proposals: { withdraw: gives(false) } }),
          "withdraw_contribution",
          args,
        )
      ).second,
    ),
  ).toContain("Nothing was withdrawn");
  expect(
    said(
      await call(
        stores({ proposals: { preview: gives(null) } }),
        "withdraw_contribution",
        args,
      ),
    ),
  ).toContain("Only your own contribution");
  expect(said(await call(made, "withdraw_contribution", {}))).toMatch(INVALID);
  expect(
    said(await call(without("proposals"), "withdraw_contribution", args)),
  ).toContain("isn't set up");
});

it("MCPCOMW-05 shares only an accepted revision, in two calls, under the chosen attribution", async () => {
  const made = stores();
  const args = { contributionId, attribution: "An invented member" };
  const { willChange, second } = await twice(made, "share_contribution", args);
  expect(willChange).toMatchObject({
    revision: 2,
    attribution: "An invented member",
    audience: "members",
  });
  expect(willChange.confirms).toContain("does not grant external reuse rights");
  expect(body(second)).toEqual({
    changed: true,
    contributionId,
    sharedContributionId: sharedId,
    state: "published",
  });
  expect(made.fakes.publications.publish).toHaveBeenCalledWith(token, {
    operationId: expect.stringMatching(UUID),
    proposalId: contributionId,
    revision: 2,
    attribution: "An invented member",
    audience: "members",
    permissionVersion: "member-display-v1",
    confirmed: true,
  });

  const owner = (found: unknown) =>
    stores({ publications: { owner: gives(found) } });
  expect(
    body(
      await call(
        owner(fresh({ source, receipt: receipt("published") })),
        "share_contribution",
        args,
      ),
    ),
  ).toEqual({
    changed: false,
    alreadyShared: true,
    sharedContributionId: sharedId,
  });
  for (const [found, words] of [
    [fresh({ source, receipt: null }), "only after a reviewer has accepted"],
    [fresh({ source, receipt: receipt("withdrawn") }), "only after a reviewer"],
    [{ kind: "denied" }, "Only your own contribution"],
    [{ kind: "disabled" }, "sharing are unavailable"],
    [{ kind: "invalid" }, "isn't valid"],
    [{ ...fresh({ source, receipt: null }), deadline: 0 }, "right now"],
    [{ ...fresh({ source, receipt: null }), deadline: Infinity }, "right now"],
  ] as const)
    expect(
      said(await call(owner(found), "share_contribution", args)),
    ).toContain(words);
  for (const [result, words] of [
    [{ kind: "denied" }, "switched off on this site"],
    [{ kind: "disabled" }, "sharing are unavailable"],
    [{ kind: "conflict" }, "changed since it was read"],
    [{ ...fresh(receipt("published")), deadline: 0 }, "outcome is uncertain"],
  ] as const)
    expect(
      said(
        (
          await twice(
            stores({ publications: { publish: gives(result) } }),
            "share_contribution",
            args,
          )
        ).second,
      ),
    ).toContain(words);
  for (const bad of [
    { contributionId: "", attribution: "x" },
    { contributionId, attribution: " " },
    { contributionId, attribution: "x".repeat(81) },
  ])
    expect(said(await call(made, "share_contribution", bad))).toMatch(INVALID);
  expect(
    said(await call(without("publications"), "share_contribution", args)),
  ).toContain("sharing are unavailable");
});

it("MCPCOMW-05 stops sharing a shared contribution in two calls and keeps the private one", async () => {
  const shared = () =>
    stores({
      publications: {
        owner: gives(fresh({ source, receipt: receipt("published") })),
      },
    });
  const made = shared();
  const args = { contributionId };
  const { willChange, second } = await twice(
    made,
    "unshare_contribution",
    args,
  );
  expect(willChange.confirms).toBe(
    "Withdraw display permission for this revision. Keep my private proposal.",
  );
  expect(body(second)).toEqual({
    changed: true,
    contributionId,
    state: "withdrawn",
  });
  expect(made.fakes.publications.withdraw).toHaveBeenCalledWith(
    token,
    contributionId,
    2,
  );
  expect(said(await call(stores(), "unshare_contribution", args))).toContain(
    "isn't shared",
  );
  expect(
    said(
      await call(
        stores({ publications: { owner: gives({ kind: "denied" }) } }),
        "unshare_contribution",
        args,
      ),
    ),
  ).toContain("Only your own contribution");
  expect(said(await call(made, "unshare_contribution", {}))).toMatch(INVALID);
  expect(
    said(await call(without("publications"), "unshare_contribution", args)),
  ).toContain("sharing are unavailable");
});

it("MCPCOMW-06 saves a private workflow note in one call and withdraws it in two", async () => {
  const made = stores();
  const args = {
    workflowId: "WF-001",
    workflowVersion: 3,
    note: "  Invented note.  ",
    expectedRevision: 0,
  };
  expect(body(await call(made, "save_workflow_note", args))).toEqual({
    changed: true,
    saved: true,
  });
  expect(made.fakes.workflowFeedback.save).toHaveBeenCalledWith(
    token,
    "WF-001",
    3,
    "Invented note.",
    0,
  );
  expect(
    said(
      await call(
        stores({ workflowFeedback: { save: gives(false) } }),
        "save_workflow_note",
        args,
      ),
    ),
  ).toContain("list_my_workflow_notes");
  const unsure = context();
  expect(
    said(
      await call(
        stores({ workflowFeedback: { save: gives("uncertain") } }),
        "save_workflow_note",
        args,
        unsure,
      ),
    ),
  ).toContain("outcome is uncertain");
  expect(unsure.log.finish).toHaveBeenCalledWith("change", "uncertain");
  for (const bad of [
    { ...args, workflowId: "" },
    { ...args, workflowVersion: 0 },
    { ...args, expectedRevision: -1 },
    { ...args, note: " " },
    { ...args, note: "x".repeat(1001) },
  ])
    expect(said(await call(made, "save_workflow_note", bad))).toMatch(INVALID);
  expect(
    said(await call(without("workflowFeedback"), "save_workflow_note", args)),
  ).toContain("isn't set up");

  const on = { workflowId: "WF-001", workflowVersion: 3 };
  const { willChange, second } = await twice(
    made,
    "withdraw_workflow_note",
    on,
  );
  expect(willChange).toMatchObject({ note: "Invented note." });
  expect(body(second)).toEqual({ changed: true, withdrawn: true });
  expect(made.fakes.workflowFeedback.withdraw).toHaveBeenCalledWith(
    token,
    "WF-001",
    3,
    4,
  );
  for (const other of [
    { workflowId: "WF-002", workflowVersion: 3 },
    { workflowId: "WF-001", workflowVersion: 2 },
  ])
    expect(said(await call(made, "withdraw_workflow_note", other))).toContain(
      "no note on that workflow version",
    );
  expect(
    said(
      await call(
        stores({ workflowFeedback: { list: gives(null) } }),
        "withdraw_workflow_note",
        on,
      ),
    ),
  ).toContain("notes are unavailable");
  expect(
    said(await call(made, "withdraw_workflow_note", { workflowId: "WF-001" })),
  ).toMatch(INVALID);
  expect(
    said(await call(without("workflowFeedback"), "withdraw_workflow_note", on)),
  ).toContain("isn't set up");
});

it("AC2 a change that can't be recorded isn't made", async () => {
  const made = stores();
  const held = context();
  held.log.begin.mockResolvedValue({ kind: "unavailable", id: "" });
  expect(said(await call(made, "join_circle", { circleId }, held))).toContain(
    "could not be recorded",
  );
  expect(made.fakes.circles.join).not.toHaveBeenCalled();
});
