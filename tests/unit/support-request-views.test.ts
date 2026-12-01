import { expect, it } from "vitest";
import { withMembership } from "../../src/membership-presentation.ts";
import { page } from "../../src/views.ts";
import {
  supportIntakePage,
  supportIntakeRecoveryPage,
  supportMemberDetailPage,
  supportNoticePage,
  supportOperatorDetailPage,
  supportOperatorWorklistPage,
  supportOwnerHistoryPage,
} from "../../src/support-request-views.ts";
import type {
  SupportMemberDetail,
  SupportOperatorDetail,
} from "../../src/support-requests.ts";
import type { SupportTimeReceipt } from "../../src/support-time.ts";
const date = new Date("2026-10-02T12:00:00Z"),
  id = "11111111-1111-4111-8111-111111111111";
const member: SupportMemberDetail = {
  requestId: id,
  receivedAt: date,
  acknowledgedAt: null,
  resolvedAt: null,
  withdrawnAt: null,
  coverageState: "unverified",
  coverageReviewedAt: null,
  subject: "Invented <subject>",
  body: "  Sample <body>\n",
  replies: { items: [], nextCursor: null },
};
const operator: SupportOperatorDetail = {
  ...member,
  body: member.body!,
  grantId: "grant",
  messages: { items: [], nextCursor: null },
  operatorContext: {
    observedAt: date,
    elapsedSeconds: 0,
    grantStartsAt: date,
    grantExpiresAt: new Date("2100-01-01"),
    allowedActions: ["acknowledge", "note", "reply", "resolve"],
  },
};
const keys = {
  acknowledge: "ack-key",
  reply: "reply-key",
  note: "note-key",
  resolve: "resolve-key",
  "coverage-review": "coverage-key",
};
const minutes: SupportTimeReceipt = {
  allocationId: "allocation",
  ceiling: 20,
  state: "allocated",
  held: 20,
  consumed: 0,
  released: 0,
  supportMinutes: 0,
  preparationMinutes: 0,
};
it("SI-01 real private intake uses deliberate consent without an invented-information claim and retains escaped validation text", () => {
  const initial = supportIntakePage("nonce", "key", undefined, [], true);
  expect(initial).toContain("New private support request");
  expect(initial).toContain('name="confirm" value="yes" required');
  expect(initial).not.toContain('name="synthetic"');
  expect(initial).not.toContain(" checked");
  expect(initial).toContain("no guaranteed response time");
  const invalid = supportIntakePage(
    "nonce",
    "key",
    { subject: "<private>", body: "<body>", synthetic: false, confirm: true },
    [{ field: "confirm", message: "Confirm private sharing" }],
    true,
  );
  expect(invalid).toContain("&lt;private&gt;");
  expect(invalid).toContain('required checked aria-invalid="true"');
  expect(invalid).toContain('href="#confirm"');
  expect(invalid).toContain("Confirm private sharing");
});
it("offers an explicit bounded allocation only for available time support and eligible request states", () => {
  const available = supportMemberDetailPage(member, "csrf", null);
  expect(available).toContain("Hold support test minutes");
  expect(available).toContain('min="1" max="120" step="1" required');
  expect(available).toContain('name="confirm" value="yes" required');
  for (const state of ["completed", "cancelled"] as const)
    expect(
      supportMemberDetailPage(member, "csrf", { ...minutes, state }),
    ).toContain("Hold support test minutes");
  for (const html of [
    supportMemberDetailPage(member, "csrf"),
    supportMemberDetailPage({ ...member, resolvedAt: date }, "csrf", null),
    supportMemberDetailPage({ ...member, withdrawnAt: date }, "csrf", null),
  ])
    expect(html).not.toContain("Hold support test minutes");
});
it.each(["allocated", "begun", "needs_reconciliation"] as const)(
  "shows the saved %s hold and offers cancellation only while unstarted",
  (state) => {
    const html = supportMemberDetailPage(member, "csrf", { ...minutes, state });
    expect(html).toContain("20 support test minutes held");
    expect(html).not.toContain("Hold support test minutes");
    expect(html.includes(`/time/allocation/cancel`)).toBe(
      state === "allocated",
    );
    expect(html).toContain("not paid staff time or a service promise");
  },
);
it("preserves quantities while write pause or withdrawal removes minute mutation controls", () => {
  for (const html of [
    supportMemberDetailPage(member, "csrf", minutes, false),
    supportMemberDetailPage({ ...member, withdrawnAt: date }, "csrf", minutes),
  ]) {
    expect(html).toContain("20 support test minutes held");
    expect(html).not.toContain("/time/allocation/cancel");
    expect(html).not.toContain("Hold support test minutes");
  }
  expect(supportMemberDetailPage(member, "csrf", null, false)).not.toContain(
    "Hold support test minutes",
  );
});
it("makes intake deliberate, bounded and honest before any request exists", () => {
  const html = supportIntakePage("csrf", "receipt-key");
  expect(html).toContain('action="/support"');
  expect(html).toContain('name="idempotencyKey" value="receipt-key"');
  expect(html).toContain('maxlength="120"');
  expect(html).toContain('maxlength="2000"');
  expect(html).toContain('name="synthetic" value="yes" required');
  expect(html).not.toContain(" checked");
  expect(html).not.toContain('role="alert"');
  expect(html).toContain("does not create a paid allowance or service promise");
  expect(html).toContain("no guaranteed response time");
});
it("links every invalid field while safely preserving exact attempted text and receipt key", () => {
  const html = supportIntakePage(
    "csrf",
    'key"',
    { subject: '  <img>"', body: "\n</textarea><script>\n", synthetic: true },
    [
      { field: "subject", message: "<subject problem>" },
      { field: "body", message: "body problem" },
      { field: "synthetic", message: "consent problem" },
      { field: "support-form", message: "form problem" },
    ],
  );
  for (const field of ["subject", "body", "synthetic"]) {
    expect(html).toContain(`aria-describedby="${field}-error"`);
    expect(html).toContain(`href="#${field}"`);
  }
  expect(html).toContain('href="#support-form"');
  expect(html).toContain('id="support-form" tabindex="-1"');
  expect(html).toContain('value="  &lt;img&gt;&quot;"');
  expect(html).toContain("\n&lt;/textarea&gt;&lt;script&gt;\n</textarea>");
  expect(html).toContain('value="key&quot;"');
  expect(html).toContain(" checked");
  expect(html).not.toContain("<script>");
});
it("shows bounded empty and populated owner histories with text-free withdrawal receipts", () => {
  expect(supportOwnerHistoryPage({ items: [], nextCursor: null })).toContain(
    "No private support requests on this page",
  );
  const html = supportOwnerHistoryPage({
    items: [
      member,
      {
        ...member,
        withdrawnAt: date,
        subject: "MUST NOT LEAK",
        acknowledgedAt: date,
        resolvedAt: date,
      },
    ],
    nextCursor: "opaque+/=",
  });
  expect(html).toContain("Invented &lt;subject&gt;");
  expect(html).not.toContain("MUST NOT LEAK");
  expect(html).toContain("Withdrawn request");
  expect(html).toContain("Acknowledged");
  expect(html).toContain("Resolved");
  expect(html).toContain('datetime="2026-10-02T12:00:00.000Z"');
  expect(html).toContain("/support?after=opaque%2B%2F%3D");
  expect(html).toContain("at most 20");
});
it("renders only member-visible replies and retains independent acknowledgement and resolution", () => {
  const empty = supportMemberDetailPage(member, "csrf");
  expect(empty).toContain("No separate acknowledgement recorded");
  expect(empty).toContain("Open; no resolution recorded");
  expect(empty).toContain("No member-visible reply");
  const html = supportMemberDetailPage(
    {
      ...member,
      resolvedAt: date,
      replies: {
        items: [
          {
            id: "reply",
            body: "  <reply>\n",
            attribution: "Support operator",
            createdAt: date,
          },
        ],
        nextCursor: "cursor",
      },
    },
    "csrf",
  );
  expect(html).toContain("Support operator");
  expect(html).toContain("  &lt;reply&gt;\n</pre>");
  expect(html).toContain(`/support/${id}?after=cursor`);
  expect(html).toContain("No separate acknowledgement recorded");
  expect(html).toContain("does not establish member satisfaction");
  expect(html).toContain("Withdraw request text");
  expect(html).not.toContain("Internal note");
  expect(html).not.toContain("grantId");
});
it("suppresses all content, replies and forms for a withdrawn member receipt", () => {
  const html = supportMemberDetailPage(
    {
      ...member,
      withdrawnAt: date,
      replies: {
        items: [
          {
            id: "reply",
            body: "PRIVATE REPLY",
            attribution: "Support operator",
            createdAt: date,
          },
        ],
        nextCursor: "PRIVATE CURSOR",
      },
    },
    "csrf",
  );
  for (const text of [
    "Invented",
    "Sample",
    "PRIVATE REPLY",
    "PRIVATE CURSOR",
    "<form",
  ])
    expect(html).not.toContain(text);
  expect(html).toContain("content-free receipt remains");
  expect(html).toContain("/member/export");
});
it("provides only exact-granted operator navigation with bounded worklist pages", () => {
  expect(
    supportOperatorWorklistPage({ items: [], nextCursor: null }),
  ).toContain("No currently granted requests");
  const html = supportOperatorWorklistPage({
    items: [operator],
    nextCursor: "operator cursor",
  });
  expect(html).toContain(`/operator/support/${id}?grant=grant`);
  expect(html).toContain("after=operator%20cursor");
  expect(html).toContain("Opening a request does not acknowledge it");
});
it("keeps acknowledgement, internal notes, member replies and resolution as separate deliberate actions", () => {
  const html = supportOperatorDetailPage(operator, "csrf", keys);
  for (const path of [
    "acknowledge",
    "notes",
    "replies",
    "resolve",
    "coverage-review",
  ])
    expect(html).toContain(`action="/operator/support/${id}/${path}"`);
  for (const key of Object.values(keys))
    expect(html).toContain(`name="idempotencyKey" value="${key}"`);
  expect(html).toContain("Internal note—staff only");
  expect(html).toContain("Reply visible to member");
  expect(html).toContain("No operator messages on this page");
  expect(html).toContain("No separate acknowledgement recorded");
  const acknowledged = supportOperatorDetailPage(
    { ...operator, acknowledgedAt: date },
    "csrf",
    keys,
  );
  expect(acknowledged).not.toContain(
    `action="/operator/support/${id}/acknowledge"`,
  );
  expect(acknowledged).toContain('action="/operator/support/');
});
it.each(["reply", "note"] as const)(
  "safely preserves an invalid %s only in its own form with an accessible error",
  (kind) => {
    const html = supportOperatorDetailPage(operator, "csrf", keys, {
      kind,
      body: "\n</textarea><img>\n",
      message: "<invalid message>",
    });
    expect(html).toContain(`href="#${kind}-body"`);
    expect(html).toContain(`aria-describedby="${kind}-error"`);
    expect(html).toContain("\n&lt;/textarea&gt;&lt;img&gt;\n</textarea>");
    expect(html).not.toContain("<img>");
    const other = kind === "reply" ? "note" : "reply";
    expect(html).toContain(
      `id="${other}-body" name="body" maxlength="2000" rows="5" required></textarea>`,
    );
  },
);
it("labels mixed staff history, pages with its exact grant, and makes resolved requests read-only", () => {
  const html = supportOperatorDetailPage(
    {
      ...operator,
      resolvedAt: date,
      messages: {
        items: [
          {
            id: "1",
            kind: "reply",
            body: "Visible <reply>",
            attribution: "Support operator",
            createdAt: date,
          },
          {
            id: "2",
            kind: "internal-note",
            body: "Private <note>",
            attribution: "Support operator",
            createdAt: date,
          },
        ],
        nextCursor: "next",
      },
    },
    "csrf",
    keys,
  );
  expect(html).toContain('data-support-message="reply"');
  expect(html).toContain('data-support-message="internal-note"');
  expect(html).toContain("Private &lt;note&gt;");
  expect(html).toContain(`?grant=grant&amp;after=next`);
  expect(html).toContain("This request cannot be reopened");
  expect(html).not.toContain("<form");
  expect(html).toContain("No separate acknowledgement recorded");
});
it("makes uncertain intake recovery read-only, retains its exact receipt key, and escapes all text", () => {
  const html = supportIntakeRecoveryPage(
    "original/key",
    { subject: "<subject>", body: "</textarea><script>", synthetic: true },
    "<uncertain>",
  );
  expect(html).toContain("/support/receipts/original%2Fkey");
  expect(html).toContain("readonly");
  expect(html).toContain("&lt;/textarea&gt;&lt;script&gt;");
  expect(html).not.toContain("<form");
  expect(html).toContain("Nothing is submitted automatically");
  const error = supportNoticePage(
    "<title>",
    "<message>",
    '/support?after="',
    "<label>",
  );
  expect(error).toContain("&lt;title&gt;");
  expect(error).toContain("&lt;message&gt;");
  expect(error).toContain("&lt;label&gt;");
  expect(error).toContain("after=&quot;");
});

it("shows calendar observation and exact request scope without exposing absent effort", () => {
  const html = supportOperatorDetailPage(
    {
      ...operator,
      operatorContext: { ...operator.operatorContext, elapsedSeconds: 123 },
    },
    "csrf",
    keys,
  );
  expect(html).toContain(
    "123 seconds at this observation; not a staffed or business-day SLA",
  );
  expect(html).toContain("Current request grant");
  expect(html).toContain("No separately authorized test effort shown");
  expect(html).not.toContain("/operator/support-time/");
});
it("links one separately authorized allocation with quantities and escaped exact identifiers on both pages", () => {
  const value = {
    ...operator,
    authorizedEffort: {
      ...minutes,
      requestId: id,
      grantId: 'grant"',
      allocationId: 'allocation<"',
    },
  };
  for (const html of [
    supportOperatorDetailPage(value, "csrf", keys),
    supportOperatorWorklistPage({ items: [value], nextCursor: null }),
  ]) {
    expect(html).toContain("Allocation-specific test effort");
    expect(html).toContain(
      "20 support test minutes held; 0 consumed; 0 released",
    );
    expect(html).toContain("?allocation=allocation%3C%22&amp;grant=grant%22");
    expect(html).toContain("allocation&lt;&quot;");
    expect(html).not.toContain("Begin support test effort");
    expect(html).not.toContain("Record support test effort");
  }
});
it("presents resolved permission context without advertising further request actions", () => {
  const html = supportOperatorDetailPage(
    {
      ...operator,
      resolvedAt: date,
      operatorContext: { ...operator.operatorContext, allowedActions: [] },
    },
    "csrf",
    keys,
  );
  expect(html).toContain("None; request resolved");
  expect(html).not.toContain("Save internal note");
});
it("FRICTION-03 offers no hold to a member without support minutes", () => {
  const without = supportMemberDetailPage(
    { ...member, supportMinutesAvailable: false },
    "csrf",
    null,
  );
  expect(without).not.toContain("Hold support test minutes");
  expect(
    supportMemberDetailPage(
      { ...member, supportMinutesAvailable: true },
      "csrf",
      null,
    ),
  ).toContain("Hold support test minutes");
});
it("#195 AC3 shows outside-current-support without an entitlement and offers it once", () => {
  const reviewed = { ...operator, coverageReviewedAt: date };
  const open = supportOperatorDetailPage(operator, "csrf", keys);
  expect(open).toContain("Mark outside current support");
  expect(open).toContain("grants no entitlement, booking, price");
  const done = supportOperatorDetailPage(reviewed, "csrf", keys);
  expect(done).not.toContain(
    `action="/operator/support/${id}/coverage-review"`,
  );
  expect(done).toContain("Outside current support · recorded");
  const context = supportOperatorDetailPage(
    {
      ...operator,
      operatorContext: {
        ...operator.operatorContext,
        allowedActions: ["coverage-review"],
      },
    },
    "csrf",
    keys,
  );
  expect(context).toContain(
    "<dt>Allowed request-purpose actions</dt><dd>Outside current support</dd>",
  );
  const receipt = supportMemberDetailPage(
    { ...member, coverageReviewedAt: date },
    "csrf",
  );
  expect(receipt).toContain("Outside current support · recorded");
  expect(receipt).toContain(
    "No booking, price, entitlement or completion is promised",
  );
  expect(supportMemberDetailPage(member, "csrf")).not.toContain(
    "Outside current support",
  );
});

// #866 (owner, 30 November 2026): one question and one answer; after a staff
// reply the student opens a new request, and the page says who acts next.
it("#866 SUPREPLY-02 an open request without a reply says it is waiting for staff", () => {
  const html = supportMemberDetailPage(member, "csrf");
  expect(html).toContain(
    '<p class="notice support-next" role="status">Waiting for staff to reply. You don’t need to do anything; the reply will appear on this page. There is no guaranteed response time.</p>',
  );
  expect(html).not.toContain("Open a new request");
});
it("#866 SUPREPLY-01 after a staff reply the student is offered a new request, not a thread", () => {
  const replies = {
    items: [
      {
        id: "reply",
        body: "Invented answer",
        attribution: "Support operator" as const,
        createdAt: date,
      },
    ],
    nextCursor: null,
  };
  const open = supportMemberDetailPage({ ...member, replies }, "csrf");
  expect(open).toContain(
    "Staff replied below. Each request has one answer: to reply or ask something else, open a new request.",
  );
  expect(open).toContain(
    '<p class="support-answer">Each request is one question and its answer. To reply or ask something else: <a class="button secondary" href="/support/new">Open a new request</a></p>',
  );
  // There is still no way to post an answer on this request.
  expect(open).not.toMatch(/<textarea|action="[^"]*\/replies"/);
  const closed = supportMemberDetailPage(
    { ...member, resolvedAt: date, replies },
    "csrf",
  );
  expect(closed).toContain(
    "This request is closed, so nothing more happens on it. To ask something else, open a new request.",
  );
  expect(closed).toContain('href="/support/new">Open a new request</a>');
  const closedSilent = supportMemberDetailPage(
    { ...member, resolvedAt: date },
    "csrf",
  );
  expect(closedSilent).toContain("This request is closed");
  // A withdrawn request says nothing about who acts next.
  expect(
    supportMemberDetailPage({ ...member, withdrawnAt: date }, "csrf"),
  ).not.toContain("support-next");
});
it("#866 SUPREPLY-03 Support is in the standard footer for a signed-in member, not for a visitor", () => {
  const footer = (html: string) =>
    html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));
  expect(
    footer(
      withMembership({ signedIn: true, signInAvailable: true }, () =>
        page("x", ""),
      ),
    ),
  ).toContain(
    '<a href="/my-courses">My courses</a><a href="/support">Support</a>',
  );
  expect(
    footer(
      withMembership({ signedIn: false, signInAvailable: true }, () =>
        page("x", ""),
      ),
    ),
  ).not.toContain('href="/support"');
});
