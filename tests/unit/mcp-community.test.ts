import { expect, it, vi } from "vitest";
import { termsPage } from "../../src/demo-terms.ts";
import { agentServer } from "../../src/mcp-admin-tools.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";
import * as registry from "../../src/workflow-registry.ts";

vi.mock("../../src/workflow-registry.ts", () => ({
  workflowRegistry: vi.fn(),
  retiredWorkflows: vi.fn(),
  workflowBundle: vi.fn(),
}));

// #962 MCPCOM-01..06 against fakes: a student's key reads the community
// pages. Invented people, posts, events and contributions only.
const token = "a".repeat(64),
  circleId = "everyday-ai",
  postId = "11111111-1111-4111-8111-111111111111",
  reportId = "22222222-2222-4222-8222-222222222222",
  registrationId = "33333333-3333-4333-8333-333333333333",
  contributionId = "44444444-4444-4444-8444-444444444444",
  sharedId = "55555555-5555-4555-8555-555555555555",
  when = new Date("2026-12-08T15:00:00Z"),
  at = when.toISOString();
const NAMES = [
  "list_circles",
  "get_circle_sharing_choice",
  "list_circle_questions",
  "get_circle_thread",
  "list_my_circle_posts",
  "list_my_circle_reports",
  "get_my_circle_report",
  "get_my_circle_post_decision",
  "list_my_circle_appeals",
  "list_events",
  "get_event",
  "list_event_registrations",
  "get_event_registration",
  "list_my_contributions",
  "get_my_contribution",
  "list_shared_contributions",
  "get_shared_contribution",
  "list_workflows",
  "get_workflow",
  "list_my_workflow_notes",
];
const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const ready = (value: unknown) => ({ kind: "ready", value });
const fresh = (value: unknown) => ({
  kind: "ready",
  value,
  observedAt: when,
  deadline: performance.now() + 60_000,
});
const stale = (value: unknown) => ({ ...fresh(value), deadline: 0 });
const question = {
  id: postId,
  body: "Invented question?",
  pseudonym: "Peer 0123456789abcdef",
  state: "visible",
  revision: 1,
  createdAt: at,
  rootId: null,
  replyCount: 1,
  latestReplyAt: at,
};
const reply = {
  ...question,
  id: "66666666-6666-4666-8666-666666666666",
  body: "Invented reply.",
  pseudonym: "Peer fedcba9876543210",
  rootId: postId,
};
const report = {
  id: reportId,
  category: "off_topic",
  status: "hidden",
  createdAt: at,
};
const decision = {
  action: "hidden",
  reason: "off_topic",
  oldRevision: 1,
  newRevision: 2,
  occurredAt: at,
};
const appeal = {
  id: "77777777-7777-4777-8777-777777777777",
  postId,
  state: "pending",
};
const upcoming = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  version: 1,
  status: "current",
  title: `Invented ${id}`,
  description: "An invented sample event.",
  agenda: ["Invented agenda item"],
  goals: ["everyday"],
  domainTags: [],
  itRoles: [],
  startsAt: "2099-01-02T15:00:00.000Z",
  endsAt: "2099-01-02T16:00:00.000Z",
  fixtureCapacity: 5,
  ...over,
});
const receipt = {
  id: registrationId,
  eventId: "invented-rehearsal",
  eventVersion: 1,
  title: "Invented invented-rehearsal",
  startsAt: when,
  endsAt: when,
  createdAt: when,
  withdrawnAt: null,
  cancelledAt: null,
};
const draft = {
  origin: "member",
  id: contributionId,
  title: "Invented title",
  body: "Invented contribution text",
  sources: "Invented sources",
  workflowId: "WF-001",
  workflowVersion: 3,
  state: "changes_requested",
  revision: 2,
  createdAt: when,
  submittedAt: when,
  feedback: {
    text: "Please shorten it.",
    reviewedRevision: 2,
    requestedAt: when,
  },
  rightsAttestedRevision: 2,
  rightsAttestedAt: when,
};
const publication = {
  id: sharedId,
  proposalId: contributionId,
  revision: 2,
  state: "published",
  acceptedAt: when,
  operationId: "88888888-8888-4888-8888-888888888888",
  attribution: "An invented member",
  audience: "members",
  permissionVersion: "member-display-v1",
  publishedAt: when,
  withdrawnAt: null,
};
const source = {
  id: contributionId,
  memberId: "99999999-9999-4999-8999-999999999999",
  workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  title: "Invented shared title",
  body: "Invented shared text",
  sources: "Invented sources",
  origin: "member",
  state: "submitted",
  revision: 2,
  rightsRevision: 2,
};
const bundle = {
  id: "WF-001",
  title: "Invented workflow",
  version: 3,
  goal: "An invented goal",
  backgrounds: "Anyone",
  prerequisites: "None",
  setup: "None",
  supportedEnvironment: "Any",
  estimatedCost: "None",
  permissions: "None",
  license: "Invented",
  owner: "Invented owner",
  sources: "Invented",
  rights: "Invented",
  reviewer: "Invented reviewer",
  reviewedOn: "2026-11-01",
  lastVerification: "2026-11-01",
  nextReview: "2027-02-01",
  readiness: "Ready",
  limitations: "None",
  body: "Invented steps",
  download: "# Invented workflow\n",
  verification: "maintained",
  nextReviewDate: "2027-02-01",
};
const note = (workflowId: string) => ({
  workflowId,
  workflowVersion: 3,
  note: "Invented private note",
  revision: 1,
  createdAt: when,
  updatedAt: when,
});
function stores() {
  return {
    discussionEnabled: true,
    eventRegistration: true,
    circles: {
      list: gives([
        {
          id: circleId,
          title: "Everyday AI practice",
          goal: "everyday",
          description: "Invented",
          capacity: 8,
          joined: true,
          seatsRemaining: 6,
        },
        {
          id: "professional-work",
          title: "Clearer professional work",
          goal: "work",
          description: "Invented",
          capacity: 8,
          joined: false,
          seatsRemaining: 8,
        },
      ]),
    },
    discussion: {
      activity: gives(ready({ questions: 1, replies: 1, latestReplyAt: at })),
      choice: gives(ready({ generation: "3", active: true })),
      list: gives(ready({ items: [question], nextCursor: "next" })),
      thread: gives(
        ready({
          root: question,
          replies: { items: [reply], nextCursor: null },
        }),
      ),
      owned: gives(ready({ items: [question], nextCursor: null })),
      reports: gives(ready({ items: [report], nextCursor: null })),
      reportReceipt: gives(ready(report)),
      reportDisposition: gives(
        ready({
          reportDispositionVersion: 1,
          circleId,
          reportId,
          category: "off_topic",
          reportedAt: at,
          disposition: "closed",
          revision: 2,
          history: [{ action: "closed", reason: "handled", occurredAt: at }],
        }),
      ),
      reportModerationNotice: gives(ready({ reportId, decision })),
      moderationNotice: gives(
        ready({
          noticeVersion: 1,
          circleId,
          postId,
          postState: "hidden",
          postRevision: 2,
          decision,
        }),
      ),
      appeals: gives(
        ready({
          postId,
          postState: "hidden",
          postRevision: 2,
          decisionRevision: 2,
          canRequest: false,
          items: [appeal],
        }),
      ),
      appealHistory: gives(
        ready({ appealsVersion: 1, circleId, items: [appeal] }),
      ),
    },
    events: {
      list: gives(
        fresh([
          upcoming("invented-rehearsal", { localRegistration: true }),
          upcoming("invented-work", { goals: ["work"] }),
        ]),
      ),
      find: gives(
        fresh(upcoming("invented-rehearsal", { localRegistration: true })),
      ),
    },
    enrollments: {
      cancellations: gives([
        { eventId: "invented-rehearsal", eventVersion: 1, cancelledAt: when },
      ]),
      preview: gives({
        event: upcoming("invented-rehearsal"),
        canEnroll: false,
        remaining: 4,
        activeReceiptId: registrationId,
        cancelledAt: null,
      }),
      receipt: gives(receipt),
      history: gives({ items: [receipt], nextCursor: null }),
    },
    proposals: {
      owned: gives([
        draft,
        {
          ...draft,
          origin: undefined,
          workflowId: undefined,
          workflowVersion: undefined,
        },
      ]),
      preview: gives(draft),
    },
    publications: {
      owner: gives(fresh({ source, receipt: publication })),
      list: gives(
        fresh({ items: [{ receipt: publication, source }], older: "older" }),
      ),
      detail: gives(
        fresh({
          receipt: publication,
          source: { ...source, origin: "sample" },
        }),
      ),
    },
    workflowFeedback: { list: gives([note("WF-001"), note("WF-002")]) },
  };
}
type Fakes = ReturnType<typeof stores>;
const learner = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  background: "explorer",
  goal: "everyday",
};
function setup(fakes: Partial<Fakes> = stores(), profile: object = learner) {
  const session = gives({ kind: "active", learner: profile, expiresAt: when });
  const base = {
      members: { session },
      memberExport: {},
      community: fakes,
    } as unknown as McpStores,
    server = agentServer(base, {}, token, undefined);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await server.call(name, args)) as ToolResult;
  return { fakes: fakes as Fakes, server, call, session };
}
const text = (result: ToolResult) =>
  (result.content[0] as { text: string }).text;
const body = (result: ToolResult) =>
  result.structuredContent as ReturnType<typeof JSON.parse>;
const circle = { circleId };

it("MCPCOM-01 a student's key lists circles and reads a discussion as the pages show it, peers under a pseudonym", async () => {
  const { fakes, server, call } = setup();
  // After the other student reads; every one of them read-only.
  const first = MCP_TOOL_NAMES.indexOf(NAMES[0]!);
  expect(MCP_TOOL_NAMES.slice(first, first + NAMES.length)).toEqual(NAMES);
  for (const name of NAMES)
    expect(
      server.tools.find((tool) => tool.name === name)!.annotations,
      name,
    ).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  expect(body(await call("list_circles"))).toEqual({
    discussionEnabled: true,
    circles: [
      {
        circleId,
        title: "Everyday AI practice",
        goal: "everyday",
        description: "Invented",
        capacity: 8,
        seatsRemaining: 6,
        joined: true,
        myActivity: { questions: 1, replies: 1, latestReplyAt: at },
      },
      expect.objectContaining({
        circleId: "professional-work",
        joined: false,
        myActivity: null,
      }),
    ],
  });
  // Only a joined circle's activity is asked for, as on the page.
  expect(fakes.discussion.activity).toHaveBeenCalledExactlyOnceWith(
    token,
    circleId,
  );
  expect(body(await call("get_circle_sharing_choice", circle))).toEqual({
    circleId,
    sharingEnabled: true,
    membershipGeneration: "3",
  });
  expect(
    body(await call("list_circle_questions", { ...circle, cursor: "c1" })),
  ).toEqual({ questions: [question], nextCursor: "next" });
  expect(fakes.discussion.list).toHaveBeenCalledWith(token, circleId, "c1");
  const thread = body(await call("get_circle_thread", { ...circle, postId }));
  expect(thread).toEqual({
    question,
    replies: [reply],
    nextCursor: null,
  });
  expect(fakes.discussion.thread).toHaveBeenCalledWith(
    token,
    circleId,
    postId,
    undefined,
  );
  expect(JSON.stringify(thread)).not.toMatch(/memberId|displayName/);
  expect(body(await call("list_my_circle_posts", circle))).toEqual({
    posts: [question],
    nextCursor: null,
  });
});

it("MCPCOM-02 without membership, a sharing choice or the site's switch nothing of a discussion is returned, and the tool says what is needed", async () => {
  const { fakes, call } = setup();
  const reads: [string, Record<string, unknown>, keyof Fakes["discussion"]][] =
    [
      ["get_circle_sharing_choice", circle, "choice"],
      ["list_circle_questions", circle, "list"],
      ["get_circle_thread", { ...circle, postId }, "thread"],
      ["list_my_circle_posts", circle, "owned"],
      ["list_my_circle_reports", circle, "reports"],
      ["get_my_circle_report", { ...circle, reportId }, "reportReceipt"],
      [
        "get_my_circle_post_decision",
        { ...circle, postId },
        "moderationNotice",
      ],
      ["list_my_circle_appeals", circle, "appealHistory"],
    ];
  for (const [name, args, method] of reads) {
    fakes.discussion[method].mockResolvedValueOnce({ kind: "denied" } as never);
    const denied = await call(name, args);
    expect(denied.isError, name).toBe(true);
    expect(denied.structuredContent, name).toBeUndefined();
    expect(text(denied), name).toContain("enabled sharing");
    for (const [kind, said] of [
      ["invalid", "isn't valid"],
      ["conflict", "changed while"],
      ["limit", "too much"],
    ] as const) {
      fakes.discussion[method].mockResolvedValueOnce({ kind } as never);
      expect(text(await call(name, args)), `${name} ${kind}`).toContain(said);
    }
    // A store that throws is unavailable, never its error.
    fakes.discussion[method].mockRejectedValueOnce(Error("invented failure"));
    const thrown = text(await call(name, args));
    expect(thrown, name).toContain("right now");
    expect(thrown, name).not.toContain("invented failure");
    // The form's own checks, before the store is asked.
    const calls = fakes.discussion[method].mock.calls.length;
    for (const bad of [
      {},
      { ...args, circleId: "" },
      { ...args, circleId: "c".repeat(101) },
      { ...args, circleId: 7 },
      { ...args, extra: "x" },
    ])
      expect(text(await call(name, bad)), name).toContain("isn't valid");
    expect(fakes.discussion[method]).toHaveBeenCalledTimes(calls);
    expect(text(await setup({}).call(name, args)), name).toContain(
      "isn't set up",
    );
  }
  // The site's switch off: circles are still listed, with no activity read.
  const off = setup({ ...stores(), discussionEnabled: false });
  const listed = body(await off.call("list_circles"));
  expect(listed.discussionEnabled).toBe(false);
  expect(listed.circles[0].myActivity).toBeNull();
  expect(off.fakes.discussion.activity).not.toHaveBeenCalled();
  // Activity that can't be read, or fails, shows none and lists the circle.
  fakes.discussion.activity.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(body(await call("list_circles")).circles[0].myActivity).toBeNull();
  fakes.discussion.activity.mockRejectedValueOnce(Error("invented failure"));
  expect(body(await call("list_circles")).circles[0].myActivity).toBeNull();
  fakes.circles.list.mockResolvedValueOnce(null as never);
  expect(text(await call("list_circles"))).toContain("can't read");
  expect(text(await setup({}).call("list_circles"))).toContain("isn't set up");
  expect(text(await call("list_circles", { page: 2 }))).toContain(
    "isn't valid",
  );
});

it("MCPCOM-03 a student's key reads their own reports, the decision on their post and their reconsideration requests, with nobody identified", async () => {
  const { fakes, call } = setup();
  expect(body(await call("list_my_circle_reports", circle))).toEqual({
    reports: [
      { reportId, category: "off_topic", status: "hidden", createdAt: at },
    ],
    nextCursor: null,
  });
  const one = body(await call("get_my_circle_report", { ...circle, reportId }));
  expect(one).toEqual({
    reportId,
    category: "off_topic",
    status: "hidden",
    createdAt: at,
    disposition: {
      disposition: "closed",
      revision: 2,
      history: [{ action: "closed", reason: "handled", occurredAt: at }],
    },
    decision,
  });
  for (const method of ["reportDisposition", "reportModerationNotice"] as const)
    expect(fakes.discussion[method]).toHaveBeenCalledWith(
      token,
      circleId,
      reportId,
    );
  // A report nothing has happened to yet.
  fakes.discussion.reportDisposition.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  fakes.discussion.reportModerationNotice.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  expect(
    body(await call("get_my_circle_report", { ...circle, reportId })),
  ).toMatchObject({ reportId, disposition: null, decision: null });
  expect(
    body(await call("get_my_circle_post_decision", { ...circle, postId })),
  ).toEqual({
    postId,
    postState: "hidden",
    postRevision: 2,
    decision,
    reconsideration: {
      canRequest: false,
      decisionRevision: 2,
      requests: [appeal],
    },
  });
  fakes.discussion.appeals.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(
    body(await call("get_my_circle_post_decision", { ...circle, postId }))
      .reconsideration,
  ).toBeNull();
  expect(body(await call("list_my_circle_appeals", circle))).toEqual({
    circleId,
    requests: [appeal],
  });
  expect(JSON.stringify(one)).not.toMatch(/staff|moderator|memberId/i);
});

it("MCPCOM-04 a student's key reads events with their cancellations and its owner's registrations, and nothing where the page shows nothing", async () => {
  const { fakes, call, session } = setup();
  const listed = body(await call("list_events"));
  expect(listed).toEqual({
    timezone: null,
    events: [
      {
        eventId: "invented-rehearsal",
        version: 1,
        title: "Invented invented-rehearsal",
        description: "An invented sample event.",
        agenda: ["Invented agenda item"],
        startsAt: "2099-01-02T15:00:00.000Z",
        endsAt: "2099-01-02T16:00:00.000Z",
        goals: ["everyday"],
        domainTags: [],
        itRoles: [],
        practiceRegistration: true,
        cancelledAt: at,
      },
    ],
  });
  expect(session).toHaveBeenCalledWith(token);
  expect(fakes.enrollments.cancellations).toHaveBeenCalledWith(token, [
    { eventId: "invented-rehearsal", eventVersion: 1 },
  ]);
  // Every topic, for a learner with a time zone and tags of their own.
  const tagged = setup(stores(), {
    ...learner,
    domainTags: ["writing"],
    itRoles: ["developer"],
    timezone: "America/Toronto",
  });
  const all = body(await tagged.call("list_events", { allTopics: true }));
  expect(all.timezone).toBe("America/Toronto");
  expect(all.events.map((e: { eventId: string }) => e.eventId)).toEqual([
    "invented-rehearsal",
    "invented-work",
  ]);
  expect(all.events[1]).toMatchObject({
    practiceRegistration: false,
    cancelledAt: null,
  });
  // The page's refusals: no session, no catalog, a catalog read too late,
  // cancellations that can't be checked.
  session.mockResolvedValueOnce({ kind: "expired" } as never);
  expect(text(await call("list_events"))).toContain("can't read");
  fakes.events.list.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(text(await call("list_events"))).toContain("right now");
  fakes.events.list.mockResolvedValueOnce(stale([]) as never);
  expect(text(await call("list_events"))).toContain("right now");
  fakes.enrollments.cancellations.mockResolvedValueOnce(null as never);
  expect(text(await call("list_events"))).toContain("right now");
  expect(text(await call("list_events", { allTopics: "yes" }))).toContain(
    "isn't valid",
  );
  // A site with only the built-in sample catalog and no registration.
  const bare = setup({});
  expect(Array.isArray(body(await bare.call("list_events")).events)).toBe(true);
  expect(
    body(
      await bare.call("get_event", {
        eventId: "retired-learning-preview",
        version: 1,
      }),
    ),
  ).toMatchObject({
    status: "retired",
    practiceRegistration: false,
    cancelledAt: null,
    registration: null,
  });

  const one = { eventId: "invented-rehearsal", version: 1 };
  expect(body(await call("get_event", one))).toMatchObject({
    status: "current",
    eventId: "invented-rehearsal",
    practiceRegistration: true,
    cancelledAt: at,
    registration: {
      registrationOpen: false,
      seatsRemaining: 4,
      myRegistrationId: registrationId,
    },
  });
  expect(fakes.events.find).toHaveBeenCalledWith(
    token,
    "invented-rehearsal",
    1,
  );
  expect(fakes.enrollments.preview).toHaveBeenCalledExactlyOnceWith(
    token,
    "invented-rehearsal",
    1,
  );
  // No practice registration for this event, or none on this site.
  fakes.events.find.mockResolvedValueOnce(
    fresh(upcoming("invented-work")) as never,
  );
  fakes.enrollments.cancellations.mockResolvedValueOnce([] as never);
  expect(
    body(await call("get_event", { eventId: "invented-work", version: 1 })),
  ).toMatchObject({ cancelledAt: null, registration: null });
  expect(
    body(
      await setup({ ...stores(), eventRegistration: false }).call(
        "get_event",
        one,
      ),
    ),
  ).toMatchObject({ practiceRegistration: false, registration: null });
  expect(fakes.enrollments.preview).toHaveBeenCalledTimes(1);
  // An unknown version, in each way the catalog says so.
  for (const answer of [fresh(undefined), { kind: "invalid" }]) {
    fakes.events.find.mockResolvedValueOnce(answer as never);
    const missing = await call("get_event", one);
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain("not available");
  }
  for (const answer of [{ kind: "denied" }, stale(upcoming("x"))]) {
    fakes.events.find.mockResolvedValueOnce(answer as never);
    expect(text(await call("get_event", one))).toContain("right now");
  }
  fakes.enrollments.cancellations.mockResolvedValueOnce(null as never);
  expect(text(await call("get_event", one))).toContain("right now");
  for (const bad of [
    {},
    { eventId: "invented-rehearsal" },
    { ...one, version: 0 },
    { ...one, version: "1" },
  ])
    expect(text(await call("get_event", bad))).toContain("isn't valid");

  expect(body(await call("list_event_registrations", { after: "a1" }))).toEqual(
    {
      registrations: [
        {
          registrationId,
          eventId: "invented-rehearsal",
          eventVersion: 1,
          title: "Invented invented-rehearsal",
          startsAt: at,
          endsAt: at,
          createdAt: at,
          withdrawnAt: null,
          cancelledAt: null,
        },
      ],
      nextCursor: null,
    },
  );
  expect(fakes.enrollments.history).toHaveBeenCalledWith(token, "a1");
  expect(
    body(await call("get_event_registration", { registrationId })),
  ).toMatchObject({ registrationId, eventId: "invented-rehearsal" });
  // Another member's registration, or live mode: the page's one answer.
  fakes.enrollments.history.mockResolvedValueOnce(null as never);
  expect(text(await call("list_event_registrations"))).toContain(
    "unavailable to this account",
  );
  fakes.enrollments.receipt.mockResolvedValueOnce(null as never);
  expect(
    text(await call("get_event_registration", { registrationId })),
  ).toContain("unavailable to this account");
  for (const [name, args] of [
    ["list_event_registrations", {}],
    ["get_event_registration", { registrationId }],
  ] as const)
    expect(text(await bare.call(name, args)), name).toContain("isn't set up");
});

it("MCPCOM-05 a student's key reads its owner's contributions in full and what members shared, without any author reference", async () => {
  const { fakes, call } = setup();
  expect(body(await call("list_my_contributions"))).toEqual({
    contributions: [
      {
        contributionId,
        title: "Invented title",
        state: "changes_requested",
        revision: 2,
        origin: "member",
        workflowId: "WF-001",
        workflowVersion: 3,
        createdAt: at,
        submittedAt: at,
      },
      expect.objectContaining({
        origin: "sample",
        workflowId: null,
        workflowVersion: null,
      }),
    ],
  });
  expect(body(await call("get_my_contribution", { contributionId }))).toEqual({
    contributionId,
    title: "Invented title",
    text: "Invented contribution text",
    sources: "Invented sources",
    state: "changes_requested",
    revision: 2,
    origin: "member",
    workflowId: "WF-001",
    workflowVersion: 3,
    createdAt: at,
    submittedAt: at,
    feedback: {
      text: "Please shorten it.",
      reviewedRevision: 2,
      requestedAt: at,
    },
    rightsAttestedRevision: 2,
    rightsAttestedAt: at,
    sharing: {
      sharedId,
      state: "published",
      revision: 2,
      attribution: "An invented member",
      acceptedAt: at,
      sharedAt: at,
      unsharedAt: null,
    },
  });
  expect(fakes.publications.owner).toHaveBeenCalledWith(token, contributionId);
  // Accepted and not shared; nothing accepted; a read too late; no sharing.
  fakes.publications.owner.mockResolvedValueOnce(
    fresh({
      source,
      receipt: { ...publication, state: "accepted", publishedAt: null },
    }) as never,
  );
  fakes.proposals.preview.mockResolvedValueOnce({
    ...draft,
    origin: undefined,
    workflowId: undefined,
    workflowVersion: undefined,
  } as never);
  expect(
    body(await call("get_my_contribution", { contributionId })),
  ).toMatchObject({
    origin: "sample",
    workflowId: null,
    sharing: { sharedId: null, state: "accepted" },
  });
  for (const answer of [
    fresh({ source, receipt: null }),
    stale({ source, receipt: publication }),
    { kind: "denied" },
  ]) {
    fakes.publications.owner.mockResolvedValueOnce(answer as never);
    expect(
      body(await call("get_my_contribution", { contributionId })).sharing,
    ).toBeNull();
  }
  const unshared: Partial<Fakes> = stores();
  delete unshared.publications;
  expect(
    body(await setup(unshared).call("get_my_contribution", { contributionId }))
      .sharing,
  ).toBeNull();
  // Another member's draft is not found, in the page's words.
  fakes.proposals.preview.mockResolvedValueOnce(null as never);
  const foreign = await call("get_my_contribution", { contributionId });
  expect(foreign.isError).toBe(true);
  expect(text(foreign)).toContain("Only your own contribution");
  fakes.proposals.owned.mockResolvedValueOnce(null as never);
  expect(text(await call("list_my_contributions"))).toContain("can't read");

  const page = body(await call("list_shared_contributions", { before: "b1" }));
  expect(page).toEqual({
    contributions: [
      {
        sharedId,
        title: "Invented shared title",
        text: "Invented shared text",
        sources: "Invented sources",
        attribution: "An invented member",
        revision: 2,
        sharedAt: at,
        originallySample: false,
      },
    ],
    older: "older",
  });
  expect(fakes.publications.list).toHaveBeenCalledWith(token, "b1");
  const one = body(await call("get_shared_contribution", { sharedId }));
  expect(one).toMatchObject({ sharedId, originallySample: true });
  // AC2: the author's account and workspace never leave.
  expect(JSON.stringify([page, one])).not.toMatch(
    /99999999|aaaaaaaa|memberId|workspaceId/,
  );
  for (const [name, args, method] of [
    ["list_shared_contributions", {}, "list"],
    ["get_shared_contribution", { sharedId }, "detail"],
  ] as const) {
    for (const [answer, said] of [
      [{ kind: "disabled" }, "isn't set up"],
      [{ kind: "invalid" }, "isn't valid"],
      [{ kind: "unavailable" }, "right now"],
      [stale({ items: [], older: null }), "right now"],
    ] as const) {
      fakes.publications[method].mockResolvedValueOnce(answer as never);
      expect(text(await call(name, args)), name).toContain(said);
    }
    expect(text(await setup({}).call(name, args)), name).toContain(
      "isn't set up",
    );
  }
  fakes.publications.list.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(text(await call("list_shared_contributions"))).toContain("can't read");
  fakes.publications.detail.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(text(await call("get_shared_contribution", { sharedId }))).toContain(
    "unshared or withdrawn",
  );
  for (const [name, args] of [
    ["list_my_contributions", {}],
    ["get_my_contribution", { contributionId }],
  ] as const)
    expect(text(await setup({}).call(name, args)), name).toContain(
      "isn't set up",
    );
});

it("MCPCOM-06 a student's key searches and reads workflows and reads only its owner's feedback notes", async () => {
  const root = new URL("file:///invented-release/");
  const { fakes, call } = setup({ ...stores(), workflowRoot: root } as never);
  vi.mocked(registry.workflowRegistry).mockResolvedValue([bundle] as never);
  vi.mocked(registry.retiredWorkflows).mockResolvedValue([
    { id: "WF-009", title: "Invented retired workflow", version: 1 },
  ]);
  vi.mocked(registry.workflowBundle).mockResolvedValue(bundle as never);
  expect(body(await call("list_workflows", { search: "invented" }))).toEqual({
    workflows: [
      {
        workflowId: "WF-001",
        title: "Invented workflow",
        version: 3,
        goal: "An invented goal",
        backgrounds: "Anyone",
        prerequisites: "None",
        estimatedCost: "None",
        readiness: "Ready",
        verification: "maintained",
        nextReviewDate: "2027-02-01",
      },
    ],
    retired: [
      { workflowId: "WF-009", title: "Invented retired workflow", version: 1 },
    ],
  });
  expect(registry.workflowRegistry).toHaveBeenCalledWith("invented", root);
  expect(registry.retiredWorkflows).toHaveBeenCalledWith(root);
  await call("list_workflows");
  expect(registry.workflowRegistry).toHaveBeenLastCalledWith(undefined, root);
  const { download, ...rest } = bundle;
  for (const args of [
    { workflowId: "WF-001" },
    { workflowId: "WF-001", version: 3 },
  ])
    expect(body(await call("get_workflow", args))).toEqual({
      ...rest,
      id: undefined,
      workflowId: "WF-001",
      downloadName: "WF-001-v3.md",
      download,
    });
  expect(registry.workflowBundle).toHaveBeenCalledWith("WF-001", root);
  const old = await call("get_workflow", { workflowId: "WF-001", version: 2 });
  expect(old.isError).toBe(true);
  expect(text(old)).toContain("version is unavailable");
  vi.mocked(registry.workflowBundle).mockResolvedValueOnce(null);
  expect(text(await call("get_workflow", { workflowId: "WF-404" }))).toContain(
    "does not exist",
  );
  vi.mocked(registry.workflowBundle).mockRejectedValueOnce(Error("invented"));
  expect(text(await call("get_workflow", { workflowId: "WF-001" }))).toContain(
    "right now",
  );
  expect(text(await call("get_workflow", {}))).toContain("isn't valid");

  expect(body(await call("list_my_workflow_notes")).notes).toHaveLength(2);
  expect(
    body(await call("list_my_workflow_notes", { workflowId: "WF-002" })),
  ).toEqual({
    notes: [
      {
        workflowId: "WF-002",
        workflowVersion: 3,
        note: "Invented private note",
        revision: 1,
        createdAt: at,
        updatedAt: at,
      },
    ],
  });
  expect(fakes.workflowFeedback.list).toHaveBeenCalledWith(token);
  fakes.workflowFeedback.list.mockResolvedValueOnce(null as never);
  expect(text(await call("list_my_workflow_notes"))).toContain("can't read");
  expect(text(await setup({}).call("list_my_workflow_notes"))).toContain(
    "isn't set up",
  );
});

it("AC2 the terms tell members that another member's agent may read what they post in a circle or share", () => {
  expect(
    termsPage()
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " "),
  ).toContain(
    "A member's agent can read what that member can read in a circle discussion and among contributions shared with members, so what you post or share there may be sent to the AI service another member uses, under your circle pseudonym or the attribution you chose.",
  );
});
