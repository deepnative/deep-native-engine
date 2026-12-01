import { readableRange } from "../../src/display-time.ts";
import { it, expect } from "vitest";
import type { OwnedEvidence } from "../../src/evidence.ts";
import {
  PREPARED_SAMPLES,
  PROVIDED_SAMPLE_LABEL,
} from "../../src/prepared-sample-values.ts";
import {
  escape,
  page,
  notice,
  welcome,
  accountPage,
  dashboard,
  lesson,
  exerciseWriteRecoveryPage,
  errorPage,
  contentPreview,
  libraryPage,
  expertRegistryPage,
  proposalListPage,
  proposalPreviewPage,
  moderationPage,
  milestonesPage,
  careerPage,
  assignmentAttemptsPage,
  assignmentAttemptPage,
  assignmentComparisonPage,
  assignmentReadinessPage,
  evidencePage,
  memberExportPage,
  localAiConsentPage,
  localAiControlPage,
  availabilityPage,
  privateProgressPage,
  privatePracticePage,
  privatePracticeHistoryPage,
  manualObservationPage,
  eventDiscoveryPage,
  eventDetailPage,
} from "../../src/views.ts";
import { EVENT_PREVIEWS } from "../../src/events.ts";
import type { ManualObservation } from "../../src/manual-observations.ts";
import type { AssignmentAttempt } from "../../src/attempts.ts";
import { compareResponses } from "../../src/attempt-compare.ts";
import type { AssignmentReadiness } from "../../src/assignment-readiness.ts";
import type { ContentVersion } from "../../src/catalog.ts";
import type { Milestone } from "../../src/store.ts";
import type { CareerSnapshot } from "../../src/career.ts";
import type { ExpertRecord } from "../../src/track-readiness.ts";
import type { OwnerProposal } from "../../src/proposals.ts";
import { workflowBundle } from "../../src/workflow-registry.ts";
import { profileEdit } from "../../src/validation.ts";
import { learningWorkspacePack } from "../../src/learning-workspace-pack.ts";
const learner = {
  id: "a",
  background: "explorer" as const,
  goal: "everyday" as const,
};
const draft = {
  instruction: "<script>\"x\" & 'y'</script>",
  verification: "Check original notes",
  completed_at: null,
};
it("PREPARED-01/06 distinguishes fixed provided copies from legacy uploads and separately edited pending sources", () => {
  const template = PREPARED_SAMPLES[0]!;
  const item: OwnedEvidence = {
    id: "11111111-1111-4111-8111-111111111111",
    name: template.name,
    mediaType: "text/plain",
    quarantineState: "clean" as const,
    privateReviewAllowed: true,
    privateReviewRevokedAt: null,
    submissionStatus: null,
    createdAt: new Date(),
    revisionNumber: 1,
    revisionParentId: null,
    revisionParentStatus: "none" as const,
    hasRevision: false,
    origin: {
      kind: "platform-provided-invented" as const,
      templateId: template.id,
      templateVersion: 1,
      templateDigest: template.digest,
      acknowledgedAt: new Date(),
      label: PROVIDED_SAMPLE_LABEL,
    },
  };
  const html = evidencePage([item], "csrf", [], undefined, true);
  expect(html).toContain("Use a prepared invented sample");
  expect(html).toContain(PROVIDED_SAMPLE_LABEL);
  expect(html).toContain(template.digest);
  expect(html).toContain("trusted local synthetic source, no live scan");
  expect(html).not.toContain("Safety check passed in this local preview");
  const uploaded = { ...item };
  delete uploaded.origin;
  const edited = evidencePage(
    [{ ...uploaded, quarantineState: "pending" }],
    "csrf",
  );
  expect(edited).toContain(
    "Pending safety check; no live scanner is connected",
  );
  expect(edited).not.toContain(PROVIDED_SAMPLE_LABEL);
  expect(edited).not.toContain("Queue for local review consideration");
  const blocked = evidencePage(
    [{ ...item, quarantineState: "rejected" }],
    "csrf",
  );
  expect(blocked).toContain("Rejected by safety check");
  expect(blocked).not.toContain("trusted local synthetic source, no live scan");
});
it("offers exact-version withdrawal and preserves a text-free completion state", () => {
  const saved = {
    instruction: "Invented <private> instruction",
    verification: "Invented <private> verification",
    completed_at: new Date("2026-09-29T00:00:00Z"),
    withdrawn_at: null,
  };
  const active = lesson(learner, saved, "csrf");
  expect(active).toContain('action="/exercise/clear-instructions/1/withdraw"');
  expect(active).toContain("Withdraw both saved text fields for version 1");
  expect(active).toContain("Invented &lt;private&gt; instruction");
  expect(active).not.toContain("Invented <private> instruction");
  const withdrawn = lesson(
    learner,
    {
      ...saved,
      instruction: null,
      verification: null,
      withdrawn_at: new Date("2026-09-29T01:00:00Z"),
    },
    "csrf",
  );
  expect(withdrawn).toContain("Saved exercise text withdrawn");
  expect(withdrawn).toContain(
    "self-reported completion, date and version remain",
  );
  expect(withdrawn).not.toContain("Invented &lt;private&gt;");
  expect(withdrawn).not.toContain("Withdraw completed exercise text");
});
it("keeps older completed exercise versions withdrawable after a source change", () => {
  const html = lesson(
    learner,
    undefined,
    "csrf",
    [],
    [
      {
        lessonId: "clear-instructions",
        version: 2,
        instruction: "Older invented instruction",
        verification: "Older invented check",
        completedAt: new Date("2026-09-29T00:00:00Z"),
        withdrawnAt: null,
        goalAtStart: "work",
      },
    ],
  );
  expect(html).toContain("Earlier starter exercise · version 2");
  // #543: a fragment link to the record moves focus there, not to <body>.
  expect(html).toContain('<li id="starter-version-2-work" tabindex="-1">');
  expect(html).toContain('action="/exercise/clear-instructions/2/withdraw"');
  expect(html).toContain("Older invented instruction");
  const withdrawn = lesson(
    learner,
    undefined,
    "csrf",
    [],
    [
      {
        lessonId: "clear-instructions",
        version: 2,
        instruction: null,
        verification: null,
        completedAt: new Date("2026-09-29T00:00:00Z"),
        withdrawnAt: new Date("2026-09-29T01:00:00Z"),
        goalAtStart: "work",
      },
    ],
  );
  expect(withdrawn).toContain("Earlier starter exercise · version 2");
  expect(withdrawn).toContain("Your self-reported completion remains");
  expect(withdrawn).not.toContain("Older invented instruction");
  expect(withdrawn).not.toContain(
    'action="/exercise/clear-instructions/2/withdraw"',
  );
});
it("PARTNAV-01 exposes existing private participation without promising live services across learner backgrounds", () => {
  for (const [background, goal] of [
    ["explorer", "everyday"],
    ["professional", "work"],
    ["technical", "build"],
  ] as const) {
    const html = dashboard(
      { ...learner, background, goal },
      undefined,
      "token",
    );
    expect(html).toContain('aria-label="Private local participation"');
    expect(html).toContain('href="/circles">Explore local circles</a>');
    expect(html).toContain(
      'href="/workflows">Read workflow demonstrations</a>',
    );
    expect(html).toContain(
      'href="/contribute">Draft a private contribution</a>',
    );
    expect(html).toContain(
      "Joining does not share your private evidence or grant staff access.",
    );
    expect(html).toContain(
      "Optional courses are under My courses, and coaching under Coaching in the header.",
    );
    expect(html).toContain(
      "Live community services and reviewed publication remain pending.",
    );
    expect(html).not.toContain("paid coaching");
    expect(html).not.toContain(
      "Community and coaching features are not yet available.",
    );
  }
});

it("PRACTICE-RETURN keeps saved work discoverable before assignment lists and separate from completion", () => {
  for (const [background, goal] of [
    ["explorer", "everyday"],
    ["professional", "work"],
    ["technical", "build"],
  ] as const) {
    const html = dashboard(
      { ...learner, background, goal },
      undefined,
      "token",
    );
    const history = html.indexOf('aria-label="Saved private practice"');
    expect(history).toBeGreaterThan(-1);
    expect(history).toBeLessThan(
      html.indexOf('aria-labelledby="assignment-options-title"'),
    );
    expect(html).toContain(
      "Opening history creates no practice or completion record.",
    );
    expect(html).toContain(
      'href="/practice-sessions">Saved practice sessions</a>',
    );
    expect(html).toContain('href="/practice">Saved practice notes</a>');
  }
  const activity = privateProgressPage([]);
  expect(activity).toContain("No learning activity has been saved");
  expect(activity).toContain(
    'href="/practice-sessions">Saved practice sessions</a>',
  );
  expect(activity).toContain('href="/practice">Saved practice notes</a>');
  expect(activity).not.toContain('aria-label="Exercises completed"');
});

it("keeps blocked synthetic assignments separate from selectable choices and escapes their titles", () => {
  const blocked: AssignmentReadiness = {
    contentId: "SYN-831",
    contentVersion: 2,
    title: "Invented <practice>",
    eligible: false,
    requirements: [],
  };
  const html = dashboard(learner, undefined, "token", [], [], null, null, [
    blocked,
  ]);
  expect(html).toContain("Prepare a future assignment");
  expect(html).toContain("Prepare Invented &lt;practice&gt;");
  expect(html).toContain("/assignments/readiness/SYN-831?version=2");
  expect(html).not.toContain("Invented <practice>");
  expect(
    dashboard(learner, undefined, "token", [], [], null, null, [
      { ...blocked, eligible: true },
    ]),
  ).not.toContain("Prepare a future assignment");
});

it("shows exact observed prerequisite states and only safe next actions", () => {
  const item: AssignmentReadiness = {
    contentId: "SYN-831",
    contentVersion: 1,
    title: "Invented <assignment>",
    eligible: false,
    requirements: [
      {
        kind: "lesson",
        contentId: "SYN-830",
        contentVersion: 3,
        title: "Invented <lesson>",
        required: "started",
        observed: "not-started",
        satisfied: false,
        action: { kind: "lesson", contentId: "SYN-830", contentVersion: 3 },
        requirements: [
          {
            kind: "exercise",
            contentId: "clear-instructions",
            contentVersion: 1,
            required: "completed",
            observed: "not-started",
            satisfied: false,
            action: {
              kind: "exercise",
              contentId: "clear-instructions",
              contentVersion: 1,
            },
            requirements: [],
          },
          {
            kind: "unavailable",
            observed: "unavailable",
            satisfied: false,
            requirements: [],
          },
        ],
      },
    ],
  };
  const html = assignmentReadinessPage(item, "token");
  expect(html).toContain("Prepare Invented &lt;assignment&gt;");
  expect(html).toContain("Not started");
  expect(html).toContain("Unavailable");
  expect(html).toContain("/library/SYN-830?version=3");
  expect(html).toContain('href="/lesson"');
  expect(html).not.toContain("Invented <lesson>");
  expect(html).not.toContain("Start or return to this private attempt");
  const ready = assignmentReadinessPage(
    {
      ...item,
      eligible: true,
      requirements: [
        {
          kind: "lesson",
          contentId: "SYN-830",
          contentVersion: 3,
          title: "Invented lesson",
          required: "self-assessed",
          observed: "self-assessed",
          satisfied: true,
          detailsLimited: true,
          requirements: [],
        },
      ],
    },
    "token",
  );
  expect(ready).toContain("Choose this sample assignment");
  expect(ready).toContain("Self-assessed");
  expect(ready).toContain("Additional prerequisite details are summarized");
  expect(ready).not.toContain("Open prerequisite lesson");
  expect(
    assignmentReadinessPage(
      { ...item, eligible: true, requirements: [] },
      "token",
    ),
  ).toContain("No additional local prerequisites");
  const incomplete = assignmentReadinessPage(
    {
      ...item,
      requirements: [
        {
          kind: "lesson",
          observed: "started",
          satisfied: false,
          requirements: [],
        },
      ],
    },
    "token",
  );
  expect(incomplete).toContain("Sample lesson");
  expect(incomplete).toContain("version unavailable");
  expect(incomplete).toContain("Check this prerequisite");
  expect(incomplete).not.toContain("Open prerequisite lesson");
});
it("shows versioned synthetic event discovery and truthful local time without fixture seats", () => {
  const event = EVENT_PREVIEWS.find(
    (item) => item.id === "everyday-ai-preview" && item.version === 2,
  )!;
  const matched = eventDiscoveryPage([event], "America/Toronto");
  expect(matched).toContain("Events matched to your saved goal or interests");
  expect(matched).toContain("/events/everyday-ai-preview/2");
  expect(matched).toContain("GMT-04:00");
  expect(matched).toContain(readableRange(event.startsAt, event.endsAt));
  expect(matched).toContain(`datetime="${event.startsAt}"`);
  expect(matched).toContain("Synthetic preview; enrollment unavailable");
  expect(matched).toContain("Access and cost: unresolved");
  expect(matched).toContain("Expert coverage: unresolved");
  expect(matched).toContain("Recording: unresolved");
  expect(matched).not.toContain(`of ${event.fixtureCapacity} seats`);
  const all = eventDiscoveryPage([event], "Mars/Olympus", true);
  expect(all).toContain("Exploring all topics");
  expect(all).toContain("Set your time zone");
  expect(all).not.toContain("Mars/Olympus:");
  const empty = eventDiscoveryPage([]);
  expect(empty).toContain("No upcoming synthetic event previews match");
  expect(empty).toContain("Explore other topics");
  expect(eventDiscoveryPage([], undefined, true)).toContain(
    "No upcoming synthetic event previews are available",
  );
  const safe = {
    ...event,
    title: "<script>Event</script>",
    description: "<unsafe> description",
    agenda: ["<unsafe> agenda"],
  };
  const detail = eventDetailPage(
    { status: "current", event: safe },
    "America/Toronto",
  );
  expect(detail).toContain("&lt;script&gt;Event&lt;/script&gt;");
  expect(detail).toContain("&lt;unsafe&gt; agenda");
  expect(detail).not.toContain("<script>Event</script>");
  expect(detail).toContain("Access and cost: unresolved");
  expect(detail).toContain("Expert coverage: unresolved");
  expect(detail).toContain("Recording: unresolved");
  expect(eventDetailPage({ status: "current", event })).toContain(
    'href="/account#timezone"',
  );
  for (const [status, message] of [
    ["past", "This event has already started"],
    ["retired", "This event version was retired"],
    ["replaced", "This event version was replaced"],
  ] as const) {
    const unavailable = eventDetailPage({ status, event });
    expect(unavailable).toContain(message);
    expect(unavailable).not.toContain("Sample agenda");
    expect(unavailable).not.toContain("Sample schedule:");
    expect(unavailable).toContain("enrollment unavailable");
  }
});
it("offers confirmed exact-version practice withdrawal and redacts the retained marker", () => {
  const saved = {
    id: "SYN-131",
    version: 2,
    title: "Invented lesson",
    response: "<private invented response>",
    savedAt: new Date("2026-09-28T11:00:00Z"),
    available: false,
    withdrawnAt: null,
  };
  const active = privatePracticeHistoryPage([saved], "csrf");
  expect(active).toContain("&lt;private invented response&gt;");
  expect(active).toContain('action="/practice/SYN-131/2/withdraw"');
  expect(active).toContain('name="confirm" value="yes" required');
  expect(active).toContain("Source unavailable; saved private note only");
  const withdrawn = privatePracticeHistoryPage(
    [
      {
        ...saved,
        response: null,
        withdrawnAt: new Date("2026-09-28T12:00:00Z"),
      },
    ],
    "csrf",
  );
  expect(withdrawn).toContain("Withdrawn <time");
  expect(withdrawn).toContain("September 28, 2026, 12:00 p.m. UTC");
  expect(withdrawn).toContain("Source unavailable");
  expect(withdrawn).not.toContain("private invented response");
  expect(withdrawn).not.toContain("Your saved words");
  expect(withdrawn).not.toContain("Withdraw private note");
  expect(withdrawn).not.toContain("Current source and saved comparison");
  const source = {
    id: saved.id,
    version: saved.version,
    title: saved.title,
    body: "<synthetic source>",
    goal: "everyday" as const,
    response: null,
    withdrawnAt: new Date("2026-09-28T12:00:00Z"),
  };
  const current = privatePracticePage(source, "csrf");
  expect(current).toContain("note was withdrawn");
  expect(current).not.toContain("Save private practice");
  expect(current).not.toContain("Your saved sample and source comparison");
  expect(current).not.toContain("private invented response");
});
it("shows a private workflow improvement with an exact version and a stale-safe draft", async () => {
  const workflow = await workflowBundle("WF-001");
  expect(workflow).not.toBeNull();
  const form = proposalListPage([], "csrf", workflow);
  expect(form).toContain('name="workflow_id" value="WF-001"');
  expect(form).toContain('name="workflow_version" value="3"');
  expect(form).toContain("no public reuse rights are granted");
  const proposal: OwnerProposal = {
    feedback: null,
    rightsAttestedRevision: null,
    rightsAttestedAt: null,
    id: "sample",
    revision: 1,
    title: "Invented improvement",
    body: "Add an invented check",
    sources: "Original sample",
    workflowId: "WF-001",
    workflowVersion: 1,
    state: "draft",
    createdAt: new Date("2026-09-28T12:00:00Z"),
    submittedAt: null,
  };
  expect(proposalPreviewPage(proposal, "csrf")).toContain(
    "Workflow reference: WF-001 version 1",
  );
  const stale = proposalPreviewPage(proposal, "csrf", false);
  expect(stale).toContain("no longer current");
  expect(stale).not.toContain("Submit to private moderation");
  expect(stale).not.toContain("Save corrections");
  expect(stale).toContain("Withdraw and redact");
  expect(
    moderationPage(
      [
        {
          ...proposal,
          state: "submitted",
          submittedAt: new Date("2026-09-28T12:01:00Z"),
        },
      ],
      "csrf",
      new Date("2026-09-28T12:02:00Z"),
    ),
  ).toContain("Workflow reference: WF-001 version 1");
});
it("labels a capped internal synthetic register without rendering forged markup", () => {
  const record: ManualObservation = {
    id: "11111111-1111-4111-8111-111111111111",
    memberId: "22222222-2222-4222-8222-222222222222",
    actorId: "33333333-3333-4333-8333-333333333333",
    idempotencyKey: "44444444-4444-4444-8444-444444444444",
    evidenceReference: "SYN-<script>",
    amountCents: 1234,
    status: "unverified_manual",
    createdAt: new Date("2026-09-27T12:00:00Z"),
  };
  const html = manualObservationPage(
    Array(100).fill(record),
    "csrf",
    record.id,
  );
  expect(html).toContain("newest 100");
  expect(html).toContain("SYN-&lt;script&gt;");
  expect(html).not.toContain("SYN-<script>");
  expect(html).toContain("not provider verification");
});
it("shows private usefulness choices only for self-assessed exact lesson versions", () => {
  const sample = {
    kind: "lesson" as const,
    title: "Invented <reading>",
    version: 1,
    state: "Self-reported complete",
    availability: "Current published sample",
    href: "/library/SYN-971",
    contentId: "SYN-971",
    reportable: true,
  };
  const empty = privateProgressPage([sample], [], "csrf");
  expect(empty).toContain("Save my usefulness answer");
  expect(empty).toContain("not a skill test");
  expect(empty).toContain("Invented &lt;reading&gt;");
  expect(empty).not.toContain("Your current answer");
  const saved = privateProgressPage(
    [sample],
    [
      {
        contentId: "SYN-971",
        contentVersion: 1,
        choice: "not_yet",
        revision: 2,
        reportedAt: new Date("2026-09-27T10:00:00Z"),
        updatedAt: new Date("2026-09-27T12:00:00Z"),
      },
    ],
    "csrf",
  );
  expect(saved).toContain("Not helpful yet");
  expect(saved).toContain("Correct my usefulness answer");
  expect(saved).toContain("Withdraw my usefulness answer");
  expect(saved).toContain('name="revision" value="2"');
  const historical = privateProgressPage(
    [{ ...sample, href: null, reportable: false }],
    [
      {
        contentId: "SYN-971",
        contentVersion: 1,
        choice: "helpful",
        revision: 1,
        reportedAt: new Date("2026-09-27T10:00:00Z"),
        updatedAt: new Date("2026-09-27T10:00:00Z"),
      },
    ],
    "csrf",
  );
  expect(historical).toContain("historical version cannot receive");
  expect(historical).not.toContain("Correct my usefulness answer");
  expect(historical).toContain("Withdraw my usefulness answer");
  const currentHelpful = privateProgressPage(
    [sample],
    [
      {
        contentId: "SYN-971",
        contentVersion: 1,
        choice: "helpful",
        revision: 1,
        reportedAt: new Date("2026-09-27T10:00:00Z"),
        updatedAt: new Date("2026-09-27T10:00:00Z"),
      },
    ],
    "csrf",
  );
  expect(currentHelpful).toContain('<option value="helpful" selected>');
  expect(saved).toContain('<option value="not_yet" selected>');
  expect(privateProgressPage([{ ...sample, reportable: false }])).not.toContain(
    "Private lesson usefulness",
  );
});
it("keeps optional availability labelled, escaped and timezone-explicit", () => {
  const slot = {
    id: "slot",
    domain: "<script>",
    serviceType: "coaching" as const,
    startsAt: new Date("2026-11-01T05:30:00.000Z"),
    endsAt: new Date("2026-11-01T06:30:00.000Z"),
  };
  const shown = availabilityPage([slot], "America/Toronto");
  expect(shown).toContain("GMT-04:00");
  expect(shown).toContain("GMT-05:00");
  expect(shown).toContain(readableRange(slot.startsAt, slot.endsAt));
  expect(shown).toContain("&lt;script&gt;");
  expect(shown).not.toContain("<script>");
  expect(shown).not.toContain("Book now");
  expect(availabilityPage([], "America/Toronto")).toContain(
    "No sample windows can be shown",
  );
  expect(availabilityPage([slot], "invalid/zone")).toContain(
    "Choose a valid time zone",
  );
  expect(availabilityPage([slot], undefined, "Private <failure>")).toContain(
    "Private &lt;failure&gt;",
  );
  // LIMITS823-04: a student sees the minutes their own session hold reserves.
  const own = availabilityPage([slot], "America/Toronto", undefined, {
    csrf: "csrf",
    requestIds: { slot: "request" },
    snapshot: { grants: [], receipts: [], sessionMinutes: 45 },
  });
  expect(own).toContain(
    "A sample hold reserves 45 explicitly seeded test minutes",
  );
  expect(own).toContain(
    "No matching current test allowance has 45 available minutes.",
  );
  expect(shown).toContain(
    "A sample hold reserves 60 explicitly seeded test minutes",
  );
});
it("does not call a surviving second evidence version an original", () => {
  const parentId = "11111111-1111-4111-8111-111111111111";
  const revised = {
    id: "22222222-2222-4222-8222-222222222222",
    name: "revised.txt",
    mediaType: "text/plain" as const,
    quarantineState: "pending" as const,
    privateReviewAllowed: true,
    privateReviewRevokedAt: null,
    submissionStatus: null,
    createdAt: new Date(),
    revisionParentId: parentId,
    revisionParentStatus: "current" as const,
    revisionNumber: 2,
    hasRevision: false,
  };
  const active = evidencePage([revised], "csrf");
  expect(active).toContain(`version 2 · revises ${parentId}`);
  expect(active).not.toContain("prior version deleted");
  const deleted = evidencePage(
    [{ ...revised, revisionParentStatus: "deleted" }],
    "csrf",
  );
  expect(deleted).toContain(
    `version 2 · prior version deleted · revises ${parentId}`,
  );
  expect(deleted).not.toContain("version 2 · original");
  const pending = evidencePage(
    [{ ...revised, revisionParentStatus: "deleting" }],
    "csrf",
  );
  expect(pending).toContain(
    `version 2 · prior version deletion pending · revises ${parentId}`,
  );
  expect(pending).not.toContain("prior version deleted");
  const legacy = evidencePage(
    [{ ...revised, revisionParentId: null, revisionParentStatus: "deleted" }],
    "csrf",
  );
  expect(legacy).toContain(
    "version 2 · prior version deleted · parent ID unavailable",
  );
});
it("describes local AI permission and every job state without leaking sample text", () => {
  const empty = localAiConsentPage([], "csrf");
  expect(empty).toContain("No clean current invented text sample is available");
  const grant = localAiConsentPage(
    [
      {
        evidenceId: "sample-id",
        name: "Invented <draft>.txt",
        revisionNumber: 2,
        receiptId: null,
        grantedAt: null,
        withdrawnAt: null,
        estimate: {
          inputTokens: 11,
          outputTokens: 256,
          costPoints: 157,
          modelVersion: "simulated-model-v1",
          rateVersion: "simulated-rates-v1",
        },
        jobs: [],
      },
    ],
    "csrf",
    ["Sample <unavailable>"],
  );
  expect(grant).toContain("Invented &lt;draft&gt;.txt");
  expect(grant).toContain("Sample &lt;unavailable&gt;");
  expect(grant).toContain("Grant local simulation permission");
  expect(grant).not.toContain("Withdraw permission");
  const active = localAiConsentPage(
    [
      {
        evidenceId: "sample-id",
        name: "Invented sample.txt",
        revisionNumber: 2,
        receiptId: "receipt-id",
        grantedAt: new Date(),
        withdrawnAt: null,
        estimate: {
          inputTokens: 11,
          outputTokens: 256,
          costPoints: 157,
          modelVersion: "simulated-model-v1",
          rateVersion: "simulated-rates-v1",
        },
        jobs: [
          { id: "pending", status: "pending" },
          { id: "done", status: "succeeded" },
          { id: "running", status: "running" },
          { id: "held", status: "needs_reconciliation" },
          {
            id: "held-ran",
            status: "needs_reconciliation",
            testOutcome: {
              outcome: "test-executed",
              reason: "matching-test-record",
              decidedAt: new Date("2026-11-08T10:00:00Z"),
            },
          },
          {
            id: "held-not-run",
            status: "needs_reconciliation",
            testOutcome: {
              outcome: "test-not-executed",
              reason: "operator-test-exercise",
              decidedAt: new Date("2026-11-07T23:59:59Z"),
            },
          },
          { id: "failed", status: "failed" },
          {
            id: "timed-out",
            status: "needs_reconciliation",
            failure: "timeout",
          },
          {
            id: "garbled",
            status: "failed",
            failure: "malformed",
            canRetry: true,
          },
          { id: "garbled-last", status: "failed", failure: "malformed" },
        ],
      },
    ],
    "csrf",
  );
  // Unfinished requests on this version: no new one is offered (#44 walk).
  expect(active).not.toContain("Queue local simulation");
  expect(active).toContain("already has a request that is not finished");
  expect(active).toContain("Withdraw permission");
  expect(active).toContain("Run local simulation");
  expect(active).toContain("Simulated locally. No provider request");
  expect(active).toContain("Outcome needs local reconciliation");
  expect(active).toContain("Local simulation unavailable or failed");
  // #189 HOLDDEC: a recorded test outcome is labelled, dated, and never resolves the hold.
  expect(active).toContain(
    "recorded for this held request on 2026-11-08: it ran, matched to an invented test record.",
  );
  expect(active).toContain(
    "on 2026-11-07: it did not run, recorded as an operator test exercise.",
  );
  expect(active.match(/A test outcome was recorded/g)).toHaveLength(2);
  // #190 AIFAULT: the real failure is named, and a retry is offered only
  // while tries remain.
  expect(active).toContain(
    "The AI step did not answer within 5 seconds, so it timed out.",
  );
  expect(active).toContain(
    "The AI step answered, but not in the expected form, so nothing was shown or saved. Nothing was charged. You can try again.",
  );
  expect(active).toContain("Nothing was charged. It has used all its tries.");
  expect(active.match(/Try the local simulation again/g)).toHaveLength(1);
  expect(active).toContain('action="/evidence/local-ai/garbled/run"');
  expect(active).not.toContain('action="/evidence/local-ai/garbled-last/run"');
  const paused = localAiConsentPage(
    [
      {
        evidenceId: "sample-id",
        name: "Invented sample.txt",
        revisionNumber: 2,
        receiptId: "receipt-id",
        grantedAt: new Date(),
        withdrawnAt: null,
        estimate: {
          inputTokens: 11,
          outputTokens: 256,
          costPoints: 157,
          modelVersion: "simulated-model-v1",
          rateVersion: "simulated-rates-v1",
        },
        jobs: [
          { id: "pending", status: "pending" },
          {
            id: "garbled",
            status: "failed",
            failure: "malformed",
            canRetry: true,
          },
        ],
      },
    ],
    "csrf",
    [],
    "paused",
  );
  expect(paused).not.toContain("Try the local simulation again");
  expect(paused).toContain("Local simulations are paused");
  expect(paused).not.toContain("Queue local simulation</button>");
  expect(paused).not.toContain("Run local simulation</button>");
  expect(paused).toContain("Withdraw permission");
  expect(localAiConsentPage([], "csrf", [], "unavailable")).toContain(
    "Local simulations are unavailable",
  );
  expect(localAiConsentPage([], "csrf")).toContain(
    "You can have up to 3 unfinished requests at a time",
  );
  expect(localAiControlPage(false, "csrf")).toContain("Pause local simulation");
  expect(localAiControlPage(true, "csrf")).toContain("Resume local simulation");
  expect(localAiControlPage(true, "csrf")).toContain(
    "Test spending ceiling unavailable. Metered test requests cannot run.",
  );
  const readout = localAiControlPage(false, "csrf", {
    rateVersion: "simulated-<rates>",
    ceilingPoints: 100000,
    committedPoints: 199,
    remainingPoints: 99801,
  });
  expect(readout).toContain(
    "Simulated points at test rates simulated-&lt;rates&gt;, not money: ceiling 100000, committed 199, remaining 99801.",
  );
  expect(readout).toContain("no provider is called");
  expect(readout).toContain('name="expected" value="100000"');
  expect(readout).toContain("Change history unavailable.");
  expect(readout).not.toContain("The test ceiling is full");
  const full = localAiControlPage(
    false,
    "csrf",
    {
      rateVersion: "simulated-rates-v1",
      ceilingPoints: 0,
      committedPoints: 42,
      remainingPoints: 0,
    },
    [
      {
        changedAt: new Date("2026-11-08T12:34:56Z"),
        rateVersion: "simulated-<rates>",
        previousPoints: 1000,
        ceilingPoints: 0,
        committedPoints: 42,
      },
    ],
  );
  expect(full).toContain("The test ceiling is full");
  expect(full).toContain(
    "2026-11-08 12:34 UTC: 1000 to 0 points (test rates simulated-&lt;rates&gt;), with 42 committed at the time.",
  );
  expect(
    localAiControlPage(
      false,
      "csrf",
      {
        rateVersion: "simulated-rates-v1",
        ceilingPoints: 10,
        committedPoints: 0,
        remainingPoints: 10,
      },
      [],
    ),
  ).toContain("No changes recorded yet.");
});
it("AICANCEL-01/02 a request cancelled by withdrawal reads as cancelled, and a real failure still reads as failed", () => {
  const withdrawn = (status: string) =>
    localAiConsentPage(
      [
        {
          evidenceId: "sample-id",
          name: "Invented sample.txt",
          revisionNumber: 1,
          receiptId: null,
          grantedAt: new Date(),
          withdrawnAt: new Date(),
          estimate: {
            inputTokens: 11,
            outputTokens: 256,
            costPoints: 157,
            modelVersion: "simulated-model-v1",
            rateVersion: "simulated-rates-v1",
          },
          jobs: [{ id: "job-id", status, testUnitState: "released" }],
        },
      ],
      "csrf",
    );
  const cancelled = withdrawn("cancelled");
  expect(cancelled).toContain(
    "Cancelled when you withdrew permission. It never started.",
  );
  expect(cancelled).toContain(
    "One local test request: released subject to expiry.",
  );
  expect(cancelled).not.toContain("unavailable or failed");
  expect(withdrawn("exhausted")).toContain(
    "Local simulation unavailable or failed",
  );
});
it("WALK-01 a version with an unfinished request offers no new request until it finishes", () => {
  const granted = (status: string) =>
    localAiConsentPage(
      [
        {
          evidenceId: "sample-id",
          name: "Invented sample.txt",
          revisionNumber: 1,
          receiptId: "receipt-id",
          grantedAt: new Date(),
          withdrawnAt: null,
          estimate: {
            inputTokens: 11,
            outputTokens: 256,
            costPoints: 157,
            modelVersion: "simulated-model-v1",
            rateVersion: "simulated-rates-v1",
          },
          jobs: [{ id: "job-id", status }],
        },
      ],
      "csrf",
    );
  for (const status of [
    "pending",
    "running",
    "failed",
    "needs_reconciliation",
  ]) {
    const page = granted(status);
    expect(page).not.toContain('action="/evidence/local-ai/receipt-id/queue"');
    expect(page).not.toContain(
      'action="/evidence/local-ai/receipt-id/queue-metered"',
    );
    expect(page).toContain(
      "This version already has a request that is not finished, so a new one can't be queued for it yet.",
    );
    // Withdrawing stays available.
    expect(page).toContain('action="/evidence/local-ai/receipt-id/withdraw"');
  }
  for (const status of ["succeeded", "cancelled", "exhausted"]) {
    const page = granted(status);
    expect(page).toContain('action="/evidence/local-ai/receipt-id/queue"');
    expect(page).toContain(
      'action="/evidence/local-ai/receipt-id/queue-metered"',
    );
    expect(page).not.toContain("already has a request that is not finished");
  }
});
it("keeps optional planning gated and renders escaped, unsent per-version drafts", () => {
  const off = careerPage({ enabled: false, entries: [], drafts: [] }, "csrf");
  expect(off).toContain("records are off");
  expect(off).not.toContain('name="self_reported_outcome"');
  const snapshot: CareerSnapshot = {
    enabled: true,
    entries: [
      {
        id: "entry-id",
        kind: "opportunity",
        title: "Sample <role>",
        note: "<script>private</script>",
        nextAction: "Review sample",
        selfReportedOutcome: "Maybe later",
        version: 2,
      },
    ],
    drafts: [
      {
        id: "draft-id",
        kind: "proposal",
        title: "Sample proposal",
        body: "<script>unsent</script>",
        approved: false,
        version: 3,
      },
    ],
  };
  const html = careerPage(snapshot, "csrf", ["Fix <draft>"], {
    entry: { ...snapshot.entries[0]!, title: "Edited <role>" },
    professional: { ...snapshot.drafts[0]!, body: "Revised <sample>" },
    editEntryId: "entry-id",
    editDraftId: "draft-id",
  });
  expect(html).toContain("Fix &lt;draft&gt;");
  expect(html).toContain("Sample &lt;role&gt;");
  expect(html).toContain("&lt;script&gt;private&lt;/script&gt;");
  expect(html).toContain("&lt;script&gt;unsent&lt;/script&gt;");
  expect(html).toContain("Revised &lt;sample&gt;");
  expect(html).not.toContain("<script>");
  expect(html).toContain("Maybe later · self-reported, not verified");
  expect(html).toContain("unapproved · unsent");
  expect(html).toContain('name="version" value="3"');
  expect(
    careerPage(
      {
        ...snapshot,
        entries: [
          { ...snapshot.entries[0]!, note: "", selfReportedOutcome: "" },
        ],
        drafts: [{ ...snapshot.drafts[0]!, approved: true }],
      },
      "csrf",
    ),
  ).toContain("member approved · unsent");
  expect(
    careerPage({ enabled: true, entries: [], drafts: [] }, "csrf"),
  ).toContain("No optional planning records yet");
});
it("renders private goals, unsent reminders and escaped editable milestone notes", () => {
  expect(milestonesPage(learner, [], "token")).toContain("No milestones yet");
  expect(milestonesPage(learner, [], "token")).toContain("Not set");
  const item: Milestone = {
    id: "a4ff1471-0226-4d5b-8677-99c0a94cdf40",
    goalTitle: "Learn <AI>",
    milestoneTitle: "Test invented answers",
    evidenceNote: "<script>private</script>",
    nextAction: "Compare sources",
    reminderDate: "2028-02-29",
    reminderTime: "14:30",
    reminderTimezone: "America/Toronto",
    selfReportedComplete: true,
    version: 2,
    createdAt: new Date("2026-09-23"),
    updatedAt: new Date("2026-09-23"),
  };
  const html = milestonesPage(
    { ...learner, timezone: "America/Toronto" },
    [item],
    "token",
    ["Fix <note>"],
    { ...item, nextAction: "Try <again>" },
    item.id,
  );
  expect(html).toContain("Fix &lt;note&gt;");
  expect(html).toContain("Learn &lt;AI&gt;");
  expect(html).toContain("&lt;script&gt;private&lt;/script&gt;");
  expect(html).not.toContain("<script>private</script>");
  expect(html).toContain("Try &lt;again&gt;");
  expect(html).toContain("complete · self-reported");
  expect(html).toContain("shown here only");
  expect(html).toContain('name="version" value="2"');
  expect(html).toContain('href="/learn"');
  const planned = milestonesPage(
    learner,
    [
      {
        ...item,
        evidenceNote: "",
        reminderDate: null,
        reminderTime: null,
        reminderTimezone: null,
        selfReportedComplete: false,
      },
    ],
    "token",
  );
  expect(planned).toContain("planned or in progress");
  expect(planned).toContain("Evidence note: None yet");
  expect(planned).not.toContain("Local reminder: ");
  expect(
    milestonesPage(learner, [item], "token", [], undefined, item.id),
  ).toContain("Edit this milestone");
});
it("escapes private proposal text and never renders a publish action", () => {
  const item: OwnerProposal = {
    feedback: null,
    rightsAttestedRevision: null,
    rightsAttestedAt: null,
    id: "test-id",
    revision: 3,
    title: "<sample>",
    body: "<script>unsafe</script>",
    sources: "Original & invented",
    state: "draft",
    createdAt: new Date("2026-09-23"),
    submittedAt: null,
  };
  expect(proposalListPage([], "csrf")).toContain("No sample proposals yet");
  expect(proposalListPage([item], "csrf")).toContain("&lt;sample&gt;");
  expect(
    proposalListPage([{ ...item, title: null, state: "withdrawn" }], "csrf"),
  ).toContain("Redacted proposal");
  const preview = proposalPreviewPage(item, "csrf");
  expect(preview).toContain("&lt;script&gt;unsafe&lt;/script&gt;");
  expect(preview).toContain("Original &amp; invented");
  expect(preview).toContain("Submit to private moderation");
  expect(preview).toContain("Saved revision 3");
  expect(preview).toContain('name="revision" value="3"');
  expect(preview).toContain("Save corrections");
  expect(preview).not.toContain('name="rights_confirmed" value="yes" checked');
  expect(preview).not.toContain("<script>unsafe</script>");
  expect(preview).toContain("Withdraw and redact");
  expect(preview).not.toContain("Publish proposal");
  expect(
    proposalPreviewPage({ ...item, state: "submitted" }, "csrf"),
  ).not.toContain("Submit to private moderation");
  expect(
    proposalPreviewPage(
      { ...item, state: "withdrawn", title: null, body: null, sources: null },
      "csrf",
    ),
  ).toContain("The proposal text has been removed");
  expect(
    moderationPage([], "csrf", new Date("2026-09-25T12:00:00Z")),
  ).toContain("No submitted proposals");
  // CONTRIB-CONTACT-01: moderators see the review contact members are given.
  expect(
    moderationPage([], "csrf", new Date("2026-09-25T12:00:00Z"), {
      nextCursor: null,
      continued: false,
      memberContributions: true,
    }),
  ).toContain(
    'Members are given <a href="mailto:info@deepnative.io">info@deepnative.io</a> as the contribution review contact',
  );
  expect(
    moderationPage([], "csrf", new Date("2026-09-25T12:00:00Z")),
  ).not.toContain("info@deepnative.io");
  expect(
    moderationPage(
      [
        {
          ...item,
          state: "submitted",
          submittedAt: new Date("2026-09-25T11:00:00Z"),
        },
      ],
      "csrf",
      new Date("2026-09-25T12:00:00Z"),
    ),
  ).toContain("Quarantine for review");
  const worklist = moderationPage(
    [
      {
        ...item,
        state: "submitted",
        submittedAt: new Date("2026-09-25T11:00:00Z"),
      },
    ],
    "csrf",
    new Date("2026-09-25T12:00:00Z"),
  );
  expect(worklist).toContain('datetime="2026-09-25T11:00:00.000Z"');
  expect(worklist).toContain("60 minutes");
  expect(worklist).toContain("as of page load");
  expect(worklist).toContain("no response-time promise");
  expect(worklist).not.toContain("expert availability");
  expect(
    moderationPage(
      [
        {
          ...item,
          state: "submitted",
          submittedAt: new Date("2026-09-25T13:00:00Z"),
        },
      ],
      "csrf",
      new Date("2026-09-25T12:00:00Z"),
    ),
  ).toContain("0 minutes");
  expect(
    moderationPage(
      Array.from({ length: 100 }, () => ({
        ...item,
        state: "submitted",
        submittedAt: new Date("2026-09-25T11:00:00Z"),
      })),
      "csrf",
      new Date("2026-09-25T12:00:00Z"),
    ),
  ).toContain("More proposals may be waiting");
  expect(
    moderationPage(
      [
        {
          ...item,
          state: "quarantined",
          submittedAt: new Date("2026-09-25T11:00:00Z"),
        },
      ],
      "csrf",
      new Date("2026-09-25T12:00:00Z"),
    ),
  ).not.toContain("Quarantine for review");
});
it("offers accessible moderation continuation and honest empty/end states", () => {
  const now = new Date("2026-09-25T12:00:00Z");
  const first = moderationPage([], "csrf", now, {
    nextCursor: "opaque-cursor",
    continued: false,
  });
  expect(first).toContain('aria-label="Moderation pages"');
  expect(first).toContain('href="/moderate/proposals?after=opaque-cursor"');
  expect(first).toContain("Next page");
  expect(first).toContain("The next page may be empty");
  expect(first).toContain("No eligible proposals remain in this page");
  expect(first).not.toContain("No submitted proposals await moderation");
  expect(first).not.toContain("Return to start");

  const last = moderationPage([], "csrf", now, {
    nextCursor: null,
    continued: true,
  });
  expect(last).toContain("No later eligible proposals are currently available");
  expect(last).toContain('href="/moderate/proposals">Return to start');
  expect(last).not.toContain("Next page");
  expect(last).not.toContain("No submitted proposals await moderation");
});
it("shows a private plan for known time and time zone without a paid action", () => {
  const html = dashboard(
    {
      ...learner,
      goal: "work",
      experience: "some",
      weeklyMinutes: 60,
      timezone: "America/Toronto",
      exploratory: true,
    },
    undefined,
    "token",
  );
  expect(html).toContain("Your starter plan");
  expect(html).toContain("About 1 hour");
  expect(html).toContain("America/Toronto");
  expect(html).toContain("Turn meeting notes into next steps");
  expect(html).toContain("another direction later");
  expect(html).not.toContain("Next session: try");
});
it("shows evidence state without exposing registry details to the public track page", () => {
  const record: ExpertRecord = {
    id: "synthetic",
    staffId: "reviewer",
    staffRole: "reviewer",
    domain: "education",
    serviceType: "formal-review",
    startsAt: new Date("2026-09-01"),
    endsAt: new Date("2026-10-01"),
    loadedCostCents: 12345,
    capacityMinutes: 90,
    committedMinutes: 30,
    backupStaffId: null,
    qualificationRef: "sample",
    agreementRef: "sample",
    conflictReviewRef: "sample",
    verifiedBy: null,
    verifiedAt: null,
    retiredAt: null,
  };
  const html = expertRegistryPage([
    record,
    {
      ...record,
      backupStaffId: "backup",
      verifiedAt: new Date("2026-09-20"),
      retiredAt: new Date("2026-09-21"),
    },
  ]);
  expect(html).toContain("CAD 123.45");
  expect(html).toContain("backup missing");
  expect(html).toContain("backup recorded");
  expect(html).toContain("verification pending");
  expect(html).toContain("verification recorded");
  expect(html).toContain("retired");
});
it("escapes every HTML-sensitive character in submitted content and page titles", () => {
  expect(escape("&<>\"'")).toBe("&amp;&lt;&gt;&quot;&#39;");
  expect(page("<unsafe>", "safe")).toContain("&lt;unsafe&gt;");
  expect(lesson(learner, draft, "token")).not.toContain(draft.instruction);
  expect(
    lesson(learner, { ...draft, completed_at: new Date() }, "token"),
  ).toContain("&lt;script&gt;");
});
it("renders an accessible plain-text content preview when filters and prerequisites are universal", () => {
  const html = contentPreview(
    {
      id: "SYN-001",
      version: 1,
      kind: "lesson",
      origin: "curated",
      title: "Sample",
      body: "Text",
      owner: "Editor",
      sources: "Original",
      rights: "Owned",
      goals: [],
      backgrounds: [],
      domains: [],
      prerequisites: "",
      rubric: null,
      rubricVersion: null,
      state: "published",
      requiresQualifiedSignoff: false,
      reviewedAt: new Date("2026-09-23"),
      publishedAt: new Date("2026-09-23"),
    },
    false,
  );
  expect(html).toContain("<dt>Goals</dt><dd>All</dd>");
  expect(html).toContain("<dt>Backgrounds</dt><dd>All</dd>");
  expect(html).toContain("<dt>Prerequisites</dt><dd>None</dd>");
  expect(html).toContain("Suggested experience");
});
it("explains versioned synthetic lesson and local exercise requirements to staff", () => {
  const item: ContentVersion = {
    id: "SYN-806",
    version: 1,
    kind: "assignment",
    origin: "curated",
    title: "Invented sample",
    body: "Check a sample result.",
    owner: "Editor",
    sources: "Original synthetic task",
    rights: "Owned synthetic text",
    goals: [],
    backgrounds: [],
    domains: [],
    prerequisites: "",
    structuredPrerequisites: {
      schemaVersion: 1,
      all: [
        {
          kind: "lesson",
          id: "SYN-805",
          version: 2,
          activity: "self-assessed",
        },
        {
          kind: "exercise",
          id: "clear-instructions",
          version: 1,
          activity: "completed",
        },
      ],
    },
    minimumExperience: "new",
    rubric: null,
    rubricVersion: null,
    state: "draft",
    requiresQualifiedSignoff: false,
    reviewedAt: null,
    publishedAt: null,
  };
  const staff = contentPreview(item, true, "csrf");
  expect(staff).toContain("Lesson SYN-805 version 2: self-assessed");
  expect(staff).toContain(
    "Local exercise clear-instructions version 1: completed",
  );
  expect(
    contentPreview(
      { ...item, structuredPrerequisites: { schemaVersion: 1, all: [] } },
      true,
    ),
  ).toContain("<dt>Prerequisites</dt><dd>None</dd>");
  expect(
    contentPreview(
      {
        ...item,
        structuredPrerequisites: {
          schemaVersion: 2,
        } as unknown as ContentVersion["structuredPrerequisites"],
      },
      true,
    ),
  ).toContain("Prerequisite unavailable");
  expect(
    contentPreview(
      { ...item, structuredPrerequisites: null, prerequisites: "Legacy note" },
      true,
    ),
  ).toContain("Legacy note");
});
it("labels exact private lesson activity without turning a page opening into achievement", () => {
  const item = {
    id: "SYN-105",
    version: 2,
    kind: "lesson" as const,
    origin: "curated" as const,
    title: "Invented sample",
    body: "Read this sample.",
    owner: "Editor",
    sources: "Invented",
    rights: "Owned",
    goals: [],
    backgrounds: [],
    domains: [],
    prerequisites: "",
    rubric: null,
    rubricVersion: null,
    state: "published" as const,
    requiresQualifiedSignoff: false,
    reviewedAt: new Date(),
    publishedAt: new Date(),
  };
  const opened = {
    contentId: item.id,
    contentVersion: 2,
    openedAt: new Date(),
    startedAt: null,
    selfAssessedAt: null,
    available: true,
  };
  const reader = contentPreview(item, false, "csrf", opened);
  expect(reader).toContain("Opened in reader · version 2");
  expect(reader).toContain("Start this lesson");
  expect(reader).not.toContain("Mark self-assessed complete");
  expect(
    contentPreview(item, false, "csrf", { ...opened, startedAt: new Date() }),
  ).toContain("Mark self-assessed complete");
  expect(
    contentPreview(item, false, "csrf", {
      ...opened,
      startedAt: new Date(),
      selfAssessedAt: new Date(),
    }),
  ).toContain("Self-assessed complete");
  expect(contentPreview(item, true, "csrf")).not.toContain(
    "Your private reading activity",
  );
  const history = libraryPage([item], { q: "" }, [
    opened,
    { ...opened, contentVersion: 1, available: false, startedAt: new Date() },
  ]);
  expect(history).toContain("Current lesson available");
  expect(history).toContain(
    "This version is unavailable; your history remains saved",
  );
  expect(history).toContain("Started");
  expect(libraryPage([], { q: "" })).toContain("No lesson has been opened");
});
it("shows only current assignment choices, escapes titles and gives stale-choice recovery", () => {
  const item = {
    id: "SYN-920",
    version: 1,
    kind: "assignment" as const,
    origin: "curated" as const,
    title: "Invented <event>",
    body: "Sample",
    owner: "Editor",
    sources: "Original",
    rights: "Owned",
    goals: ["everyday"],
    backgrounds: ["explorer"],
    domains: [],
    prerequisites: "None",
    minimumExperience: "new" as const,
    rubric: null,
    rubricVersion: null,
    state: "published" as const,
    requiresQualifiedSignoff: false,
    reviewedAt: new Date("2026-09-23"),
    publishedAt: new Date("2026-09-23"),
  };
  expect(dashboard(learner, undefined, "token")).toContain(
    "No published assignment currently fits",
  );
  const available = dashboard(learner, undefined, "token", [], [item], {
    contentId: item.id,
    contentVersion: 1,
  });
  expect(available).toContain("Your chosen sample");
  expect(available).toContain("Choose Invented &lt;event&gt;");
  expect(available).not.toContain("Invented <event>");
  const defaults = dashboard(
    learner,
    undefined,
    "token",
    [],
    [{ ...item, minimumExperience: undefined, prerequisites: "" }],
  );
  expect(defaults).toContain("No prerequisite");
  expect(defaults).toContain("Just starting");
  const stale = dashboard(learner, undefined, "token", [], [], {
    contentId: item.id,
    contentVersion: 1,
  });
  expect(stale).toContain("no longer available");
  expect(stale).not.toContain(item.title);
});
it("shows a labelled optional sample lesson without inventing a duration or assessment", () => {
  const lesson: ContentVersion = {
    id: "SYN-996",
    version: 2,
    kind: "lesson",
    origin: "curated",
    title: "Invented <lesson>",
    body: "Sample",
    owner: "Editor",
    sources: "Original",
    rights: "Owned",
    goals: ["everyday"],
    backgrounds: ["explorer"],
    domains: [],
    prerequisites: "None",
    minimumExperience: "new",
    rubric: null,
    rubricVersion: null,
    state: "published",
    requiresQualifiedSignoff: false,
    reviewedAt: new Date("2026-09-23"),
    publishedAt: new Date("2026-09-23"),
  };
  const empty = dashboard(learner, undefined, "token");
  expect(empty).toContain("No additional published sample lesson");
  const html = dashboard(learner, undefined, "token", [], [], null, lesson);
  expect(html).toContain("Invented &lt;lesson&gt; · version 2");
  expect(html).not.toContain("Invented <lesson>");
  expect(html).toContain('href="/library/SYN-996"');
  expect(html).toContain(
    "no scheduled duration or qualified curriculum sign-off",
  );
});
it("renders all accessible entry choices and actionable validation", () => {
  expect(welcome("token")).toContain("Working in another field");
  expect(welcome("token", ["Fix <field>"])).toContain("Fix &lt;field&gt;");
  expect(notice([])).toBe("");
  expect(errorPage("Oops", "Try <again>")).toContain("Try &lt;again&gt;");
});
it("keeps uncertain exercise text copyable and private without claiming a save", () => {
  const html = exerciseWriteRecoveryPage(
    "<script>window.leak=true</script> sample task",
    "Compare the invented notes\nwith the original.",
  );
  expect(html).toContain('role="alert"');
  expect(html).toContain("may or may not have been saved");
  expect(html).toContain('for="attempted-instruction"');
  expect(html).toContain('for="attempted-verification"');
  expect(html).toContain("readonly");
  expect(html).toContain("&lt;script&gt;window.leak=true&lt;/script&gt;");
  expect(html).not.toContain("<script>window.leak=true</script>");
  expect(html).toContain(
    'href="/lesson" target="_blank" rel="noopener noreferrer"',
  );
  expect(html).not.toContain("Your draft is saved");
  expect(html).not.toContain('<form method="post"');
});
it("distinguishes unsaved, draft and self-assessed completion without inventing progress", () => {
  expect(dashboard(learner, undefined, "token")).toContain(
    "Ready when you are",
  );
  expect(dashboard(learner, undefined, "token")).toContain('href="/library"');
  expect(dashboard(learner, undefined, "token")).toContain(
    'href="/contribute"',
  );
  expect(dashboard(learner, draft, "token")).toContain("Draft saved");
  const completed = { ...draft, completed_at: new Date() };
  expect(dashboard(learner, completed, "token")).toContain(
    "Completed · self-assessed",
  );
  expect(lesson(learner, undefined, "token")).not.toContain(
    "Your draft is saved",
  );
  expect(lesson(learner, draft, "token")).toContain("Your draft is saved");
  expect(
    lesson(learner, draft, "token", [{ field: null, message: "Invalid" }]),
  ).not.toContain("Your draft is saved");
  expect(lesson(learner, completed, "token")).toContain(
    "No AI or qualified reviewer",
  );
  expect(lesson(learner, completed, "token")).not.toContain(
    'name="instruction"',
  );
});

it("announces completed starter status and a reachable next action in the plan", () => {
  const html = dashboard(
    { ...learner, weeklyMinutes: 15 },
    { ...draft, completed_at: new Date(), goal_at_start: "everyday" },
    "token",
  );
  const plan = html
    .split('<section class="learning-plan"')[1]
    ?.split("</section>")[0];
  expect(plan).toContain('role="status"');
  expect(plan).toContain("completed for your current goal");
  expect(plan).toContain('href="/lesson"');
  expect(plan).not.toContain("try the sample exercise");
  expect(plan).toContain("Review saved starter exercise");
  const withdrawn = dashboard(
    { ...learner, weeklyMinutes: 15 },
    {
      ...draft,
      instruction: null,
      verification: null,
      completed_at: new Date(),
      goal_at_start: "everyday",
      withdrawn_at: new Date(),
    },
    "token",
  );
  const withdrawnPlan = withdrawn
    .split('<section class="learning-plan"')[1]
    ?.split("</section>")[0];
  expect(withdrawnPlan).toContain("saved answers withdrawn");
  expect(withdrawnPlan).toContain('href="/library"');
  expect(withdrawnPlan).not.toContain("review your saved starter exercise");
  expect(withdrawn).toContain("View completion");
  expect(withdrawn).not.toContain("Review your work");
});
it("links each exercise error to only its affected field and clears error state after correction", () => {
  const invalid = lesson(learner, draft, "token", [
    {
      field: "verification",
      message: "How will you check the result? Write at least 20 characters.",
    },
  ]);
  expect(invalid).toContain("<title>Error in your exercise");
  expect(invalid).toContain('role="alert" data-exercise-errors');
  expect(invalid).toContain(
    '<script type="module" src="/assets/exercise-error-focus.js"></script>',
  );
  expect(invalid).toContain('href="#verification"');
  expect(invalid).toContain('id="verification" name="verification"');
  expect(invalid).toContain('aria-invalid="true"');
  expect(invalid).toContain(
    'aria-describedby="verification-help verification-error"',
  );
  expect(invalid).toContain('id="verification-error"');
  expect(invalid).toContain('id="verification-help"');
  expect(invalid).not.toContain('href="#instruction"');
  expect(invalid).not.toContain('id="instruction-error"');
  expect(invalid).toContain('aria-describedby="answer-help"');
  const corrected = lesson(learner, draft, "token");
  expect(corrected).not.toContain('aria-invalid="true"');
  expect(corrected).not.toContain('id="verification-error"');
  expect(corrected).not.toContain("<title>Error in your exercise");
  expect(corrected).not.toContain("data-exercise-errors");
  expect(corrected).not.toContain("/assets/exercise-error-focus.js");
});
it("shows optional profile choices and retains the exercise context after a goal change", () => {
  const profile = {
    ...learner,
    goal: "build" as const,
    backgroundTags: ["technical" as const],
    domainTags: ["education" as const],
    itRoles: ["security" as const],
    experience: "some" as const,
    exploratory: true,
  };
  // #846 PROFILE-01: the choices are edited on My account only.
  const learn = dashboard(profile, undefined, "token", ["Invalid choice"]);
  expect(learn).toContain("Invalid choice");
  expect(learn).not.toContain('name="it_roles"');
  const path = accountPage(profile, "token", "linked");
  expect(path).toContain('value="security" checked');
  expect(path).toContain('name="exploratory" value="yes" checked');
  const previous = lesson(
    profile,
    { ...draft, goal_at_start: "everyday" },
    "token",
  );
  expect(previous).toContain("Plan a small community event");
  expect(previous).toContain(
    "saved practice remains tied to your earlier goal",
  );
});
it("renders unsaved profile edits with an actionable field error while keeping the saved plan", () => {
  const saved = {
    ...learner,
    backgroundTags: ["explorer" as const],
    domainTags: ["education" as const],
    experience: "new" as const,
    timezone: "UTC",
    weeklyMinutes: 15,
  };
  const edit = profileEdit({
    display_name: "Sample learner",
    background: "professional",
    goal: "work",
    domain_tags: "finance",
    exploratory: "yes",
    timezone: "Mars/Olympus",
    weekly_minutes: "60",
  });
  const html = accountPage(saved, "token", "linked", false, false, {
    profileState: edit,
  });
  expect(html).toContain("<title>Error in your profile");
  expect(html).toContain("Your changes were not saved");
  expect(html).toContain('href="#timezone"');
  expect(html).toContain('id="timezone" name="timezone" value="Mars/Olympus"');
  expect(html).toContain('aria-describedby="timezone-help timezone-error"');
  expect(html).toContain('aria-invalid="true"');
  expect(html).toContain('id="timezone-error"');
  expect(html).toContain('<option value="work" selected>');
  expect(html).toContain('<option value="professional" selected>');
  expect(html).toContain('name="domain_tags" value="finance" checked');
  expect(html).toContain('name="exploratory" value="yes" checked');
  expect(html).not.toContain('name="domain_tags" value="education" checked');
  expect(html).toContain('<option value="60" selected>');
  expect(html).toContain('<option value="" selected>Not specified</option>');
  // The summary sits inside the profile form, above its fields.
  expect(html.indexOf('action="/profile"')).toBeLessThan(
    html.indexOf('href="#timezone"'),
  );
  expect(html.indexOf('href="#timezone"')).toBeLessThan(
    html.indexOf('id="display_name"'),
  );
});
it("links multiple profile errors and escapes attempted text without reflecting forged options", () => {
  const edit = profileEdit({
    display_name: "Sample learner",
    background: "technical",
    goal: "admin",
    domain_tags: ["finance", "finance"],
    timezone: '<img src=x onerror="alert(1)">',
    weekly_minutes: ["15", "60"],
    exploratory: "no",
  });
  const html = accountPage(learner, "token", "linked", false, false, {
    profileState: edit,
  });
  expect(html).toContain('href="#goal"');
  expect(html).toContain('href="#domain_tags"');
  expect(html).toContain('href="#timezone"');
  expect(html).toContain('href="#weekly_minutes"');
  expect(html).toContain('href="#exploratory"');
  expect(html).toContain('id="domain_tags" tabindex="-1" aria-invalid="true"');
  expect(html).toContain('id="domain_tags-error"');
  expect(html).toContain(
    'value="&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"',
  );
  expect(html).not.toContain('<img src=x onerror="alert(1)">');
  expect(html).not.toContain('<option value="admin"');
  expect(html).toContain('name="domain_tags" value="finance" checked');
  expect(html).toContain('id="weekly_minutes" name="weekly_minutes"');
  expect(html).toContain('id="exploratory" type="checkbox"');
  expect(html).toContain('aria-describedby="exploratory-error"');
});
it("[LAND-01] offers an unsaved native example before compact onboarding", () => {
  const html = welcome("token");
  expect(html).toContain('class="path-choices"');
  for (const goal of ["everyday", "work", "build"]) {
    expect(html).toContain(`type="radio" name="goal" value="${goal}"`);
  }
  expect(html.match(/class="path-art"/g)).toHaveLength(3);

  expect(html).toMatch(/class="[^"]*\bwelcome-page\b[^"]*"/);
  const examples = [
    ...html.matchAll(
      /<details\b[^>]*\bname="landing-example"[^>]*>([\s\S]*?)<\/details>/g,
    ),
  ];
  expect(examples).toHaveLength(2);
  for (const example of examples) {
    expect(example[1]).toMatch(/<summary\b[^>]*>[\s\S]*?\S[\s\S]*?<\/summary>/);
    expect(example[1]?.split("</summary>")[1]).toMatch(/\S/);
    expect(example[0]).not.toMatch(/<(?:form|input)\b/);
  }
  expect(html).toMatch(/nothing is saved/i);
  const optional = html.match(
    /<details\b[^>]*\bclass="onboarding-options"[^>]*>/,
  );
  expect(optional).not.toBeNull();
  expect(optional?.[0]).not.toMatch(/\sopen(?:\s|=|>)/);
  expect(html).toContain("Personalize your path (optional)</summary>");
});
it("[LAND-02] expands optional onboarding fields after an error without losing the attempt", () => {
  const edit = profileEdit({
    display_name: "Sample learner",
    background: "technical",
    goal: "build",
    it_roles: "security",
    timezone: "Mars/Olympus",
    weekly_minutes: "30",
  });
  const html = welcome("token", [], edit);
  const optional = html.match(
    /<details\b[^>]*\bclass="onboarding-options"[^>]*>/,
  );
  expect(optional).not.toBeNull();
  expect(optional?.[0]).toMatch(/\sopen(?:\s|=|>)/);
  expect(html).toContain('<option value="technical" selected>');
  expect(html).toMatch(/type="radio" name="goal" value="build"[^>]* checked/);
  expect(html).toContain('name="it_roles" value="security" checked');
  expect(html).toContain('<option value="30" selected>');
  expect(html).toContain('value="Mars/Olympus"');
  expect(html).toContain('href="#timezone"');
  expect(html).toContain('id="timezone-error"');
  expect(html).toContain('aria-describedby="timezone-help timezone-error"');
});
it("renders a failed onboarding attempt for correction without a saved member", () => {
  const edit = profileEdit({
    display_name: "Sample learner",
    background: "technical",
    goal: "build",
    it_roles: "security",
    timezone: "Mars/Olympus",
    weekly_minutes: "30",
  });
  const html = welcome("token", [], edit);
  expect(html).toContain("<title>Error in your onboarding");
  expect(html).toContain("Your changes were not saved");
  expect(html).toContain('href="#timezone"');
  expect(html).toContain('<option value="technical" selected>');
  expect(html).toMatch(/type="radio" name="goal" value="build"[^>]* checked/);
  expect(html).toContain('name="it_roles" value="security" checked');
  expect(html).toContain('<option value="30" selected>');
  expect(html).not.toContain('name="synthetic"');
  expect(html).toContain('id="timezone-error"');
  expect(html).toContain('aria-describedby="timezone-help timezone-error"');
});

it("ATTEMPT-BRIEF-01 shows the pinned assignment brief above the response", () => {
  const item: AssignmentAttempt = {
    id: "11111111-1111-4111-8111-111111111111",
    contentId: "SYN-960",
    contentVersion: 3,
    title: "Invented assignment",
    brief: "Check the <invented> plan and name one missing owner.",
    rubric: null,
    rubricVersion: null,
    goalAtStart: "everyday",
    response: "",
    revision: 1,
    startedAt: new Date("2026-09-24T00:00:00Z"),
    savedAt: null,
    submittedAt: null,
    currentPublished: false,
    currentEligible: true,
  };
  const page = assignmentAttemptPage(item, "csrf");
  expect(page).toContain("<h2>Assignment brief</h2>");
  expect(page).toContain(
    "From the exact assignment version this attempt keeps.",
  );
  expect(page).toContain(
    "Check the &lt;invented&gt; plan and name one missing owner.",
  );
  expect(page.indexOf("Assignment brief")).toBeLessThan(
    page.indexOf("Your response"),
  );
  expect(
    assignmentAttemptPage({ ...item, brief: undefined }, "csrf"),
  ).not.toContain("Assignment brief");
});

it("renders private attempt states without treating a local submission as reviewed work", () => {
  const item: AssignmentAttempt = {
    id: "11111111-1111-4111-8111-111111111111",
    contentId: "SYN-960",
    contentVersion: 1,
    title: "Invented <private> assignment",
    rubric: null,
    rubricVersion: null,
    goalAtStart: "everyday",
    response: "Safe <sample> text",
    revision: 1,
    startedAt: new Date("2026-09-24T00:00:00Z"),
    savedAt: null,
    submittedAt: null,
    currentPublished: true,
    currentEligible: true,
  };
  expect(assignmentAttemptsPage([])).toContain(
    "No private assignment attempts yet",
  );
  expect(assignmentAttemptsPage([item])).toContain("started only");
  expect(assignmentAttemptsPage([item])).toContain(
    "Invented &lt;private&gt; assignment",
  );
  expect(assignmentAttemptPage(item, "csrf")).toContain("Save private draft");
  expect(assignmentAttemptPage(item, "csrf")).not.toContain(
    "Submit saved version locally",
  );
  const saved = { ...item, savedAt: new Date("2026-09-24T00:01:00Z") };
  expect(assignmentAttemptsPage([saved])).toContain("private draft saved");
  expect(assignmentAttemptPage(saved, "csrf")).toContain(
    "Submit saved version locally",
  );
  expect(
    assignmentAttemptPage(saved, "csrf", "Invalid <draft>", "Unsaved <text>"),
  ).toContain("Unsaved &lt;text&gt;");
  const conflict = assignmentAttemptPage(
    saved,
    "csrf",
    "Changed",
    "Unsaved text",
    true,
  );
  expect(conflict).toContain("Copy your unsaved text");
  expect(conflict).not.toContain("Save private draft");
  const unavailable = {
    ...saved,
    currentPublished: false,
    currentEligible: false,
  };
  expect(assignmentAttemptsPage([unavailable])).toContain(
    "no longer available for editing",
  );
  expect(assignmentAttemptPage(unavailable, "csrf")).toContain(
    "cannot be edited",
  );
  expect(assignmentAttemptPage(unavailable, "csrf")).not.toContain(
    "Save private draft",
  );
  const submitted = { ...saved, submittedAt: new Date("2026-09-24T00:02:00Z") };
  expect(assignmentAttemptsPage([submitted])).toContain(
    "submitted locally · awaiting future review path",
  );
  expect(assignmentAttemptPage(submitted, "csrf")).toContain(
    "submitted locally",
  );
  expect(assignmentAttemptPage(submitted, "csrf")).not.toContain(
    "Save private draft",
  );
  const withHistory = {
    ...submitted,
    submissionCount: 1,
    submissions: [
      {
        sequence: 1,
        response: "Invented <first> answer",
        submittedAt: "2026-09-24T00:02:00Z",
      },
    ],
  };
  const history = assignmentAttemptPage(withHistory, "csrf");
  expect(history).toContain("Submission 1");
  expect(history).toContain("Invented &lt;first&gt; answer");
  expect(history).not.toContain("Invented <first> answer");
  expect(history).toContain("Revise privately");
  expect(history).not.toContain("Compare private submissions");
  const twoVersions = {
    ...withHistory,
    submissions: [
      ...withHistory.submissions,
      {
        sequence: 2,
        response: "Invented <second> answer",
        submittedAt: "2026-09-24T00:03:00Z",
      },
    ],
  };
  expect(assignmentAttemptPage(twoVersions, "csrf")).toContain(
    `/assignments/attempts/${item.id}/compare?from=1&amp;to=2`,
  );
  const compared = assignmentComparisonPage(
    twoVersions,
    1,
    2,
    compareResponses(
      twoVersions.submissions[0]!.response,
      twoVersions.submissions[1]!.response,
    ),
  );
  expect(compared).toContain("Compare private submissions");
  expect(compared).toContain("From submission 1");
  expect(compared).toContain("To submission 2");
  expect(compared).toContain("Invented &lt;first&gt; answer");
  expect(compared).toContain("Invented &lt;second&gt; answer");
  expect(compared).not.toContain("Invented <first> answer");
  expect(compared).not.toContain("Saved private draft");
  const multiline = {
    ...twoVersions,
    submissions: [
      { ...twoVersions.submissions[0]!, response: "Shared line\nOld line\n" },
      { ...twoVersions.submissions[1]!, response: "Shared line\nNew line\n" },
    ],
  };
  const lines = assignmentComparisonPage(
    multiline,
    1,
    2,
    compareResponses(
      multiline.submissions[0]!.response,
      multiline.submissions[1]!.response,
    ),
  );
  expect(lines).toContain("Line comparison");
  expect(lines).toContain("Unchanged");
  expect(lines).toContain("Removed");
  expect(lines).toContain("Added");
  const same = {
    ...multiline,
    submissions: [
      multiline.submissions[0]!,
      {
        ...multiline.submissions[1]!,
        response: multiline.submissions[0]!.response,
      },
    ],
  };
  expect(
    assignmentComparisonPage(
      same,
      1,
      2,
      compareResponses(
        same.submissions[0]!.response,
        same.submissions[1]!.response,
      ),
    ),
  ).toContain("No text changed");
  const long = {
    ...multiline,
    submissions: [
      {
        ...multiline.submissions[0]!,
        response: "Shared\n" + "Old\n".repeat(501),
      },
      {
        ...multiline.submissions[1]!,
        response: "Shared\n" + "New\n".repeat(501),
      },
    ],
  };
  expect(
    assignmentComparisonPage(
      long,
      1,
      2,
      compareResponses(
        long.submissions[0]!.response,
        long.submissions[1]!.response,
      ),
    ),
  ).toContain("Section comparison");
  const mixed = {
    ...multiline,
    submissions: [
      { ...multiline.submissions[0]!, response: "A\rB\r\nC" },
      { ...multiline.submissions[1]!, response: "A\rB\r\nD" },
    ],
  };
  const mixedHtml = assignmentComparisonPage(
    mixed,
    1,
    2,
    compareResponses(
      mixed.submissions[0]!.response,
      mixed.submissions[1]!.response,
    ),
  );
  expect(mixedHtml).toContain("A&#13;B&#13;\nC");
  expect(mixedHtml).not.toContain("A\rB");
  expect(assignmentAttemptsPage([withHistory])).toContain(
    "1 private local submission",
  );
  expect(
    assignmentAttemptsPage([{ ...withHistory, submissionCount: 2 }]),
  ).toContain("2 private local submissions");
  const newDraft = {
    ...withHistory,
    response: "",
    savedAt: null,
    submittedAt: null,
  };
  expect(assignmentAttemptsPage([newDraft])).toContain(
    "private revision started",
  );
  expect(assignmentAttemptPage(newDraft, "csrf")).toContain(
    "Private sample response",
  );
  const savedRevision = { ...newDraft, savedAt: new Date() };
  expect(assignmentAttemptsPage([savedRevision])).toContain(
    "private revision draft saved",
  );
  expect(assignmentAttemptPage(savedRevision, "csrf")).toContain(
    "private revision draft saved",
  );
  const limit = assignmentAttemptPage(
    { ...withHistory, submissionCount: 10 },
    "csrf",
  );
  expect(limit).toContain("ten-submission local preview limit");
  expect(limit).not.toContain("Revise privately");
  expect(
    assignmentAttemptPage({ ...withHistory, currentEligible: false }, "csrf"),
  ).not.toContain("Revise privately");
});

it("shows an exact-version rubric and private reflection beside its submitted response", () => {
  const item: AssignmentAttempt = {
    id: "11111111-1111-4111-8111-111111111111",
    contentId: "SYN-REFLECT",
    contentVersion: 1,
    title: "Invented assignment",
    rubric: "Find evidence in the <original> brief",
    rubricVersion: 1,
    goalAtStart: "everyday",
    response: "New draft",
    revision: 3,
    startedAt: new Date("2026-09-30T00:00:00Z"),
    savedAt: null,
    submittedAt: null,
    submissionCount: 1,
    submissions: [
      {
        sequence: 1,
        response: "Original submitted response",
        submittedAt: "2026-09-30T00:01:00Z",
        reflectionRevision: 2,
        reflection: {
          evidence: "Evidence <here>",
          gaps: "Unknown result",
          intention: "Check the source again",
          revision: 2,
        },
      },
    ],
    currentPublished: true,
    currentEligible: true,
  };
  const html = assignmentAttemptPage(item, "csrf");
  expect(html).toContain("SYN-REFLECT");
  expect(html).toContain("rubric version 1");
  expect(html).toContain("Find evidence in the &lt;original&gt; brief");
  expect(html).toContain("Original submitted response");
  expect(html).toContain("Evidence &lt;here&gt;");
  expect(html).toContain("Check the source again");
  expect(html).toContain("SELF-REPORTED · SIMULATED · UNREVIEWED");
  expect(html).toContain('name="reflection_revision" value="2"');
  expect(html).not.toContain("Evidence <here>");
  const revisionDraft = assignmentAttemptPage(
    { ...item, submissionCount: 1 },
    "csrf",
  );
  expect(revisionDraft).toContain(
    "Earlier revision intention beside this draft",
  );
  expect(
    assignmentAttemptPage(
      { ...item, submittedAt: new Date("2026-09-30T00:01:00Z") },
      "csrf",
    ),
  ).not.toContain("Earlier revision intention beside this draft");
  const deleted = assignmentAttemptPage(
    {
      ...item,
      submissions: [
        {
          ...item.submissions![0]!,
          reflection: null,
          reflectionRevision: 3,
        },
      ],
    },
    "csrf",
  );
  expect(deleted).toContain("This private reflection was deleted");
  expect(deleted).not.toContain("Evidence &lt;here&gt;");
  expect(deleted).not.toContain("Save private reflection for submission 1");
  const noRubric = assignmentAttemptPage(
    { ...item, rubric: null, rubricVersion: null },
    "csrf",
  );
  expect(noRubric).toContain("No rubric was retained");
});

it("explains live bounded export pages without embedding private records and offers a restart", () => {
  const payload = {
    kind: "ready" as const,
    version: "local-member-records-v55" as const,
    testUnitHistory: {
      scope: "private-local-test-units" as const,
      snapshotStartedAt: new Date("2026-10-03T00:00:00Z"),
      observedAt: new Date("2026-10-03T00:00:01Z"),
      availableMeaning: "stored-counter-not-usable-balance" as const,
    },
    profile: { id: "owned" },
    records: { milestones: [{ title: "private <script>never show</script>" }] },
    page: {
      number: 1,
      recordCount: 1,
      consistency: "live-pages" as const,
      complete: true,
      nextCursor: null,
    },
  };
  const complete = memberExportPage(payload);
  expect(complete).toContain("live read, not one frozen snapshot");
  expect(complete).toContain("including expired and released units");
  expect(complete).toContain("stored counters, not current usable balances");
  expect(complete).toContain("Download this page to reveal the next step");
  expect(complete).toContain('data-url="/api/member/export"');
  expect(complete).toContain("data-export-next hidden");
  expect(complete).not.toContain("never show");
  const partial = memberExportPage(
    {
      ...payload,
      page: {
        ...payload.page,
        number: 2,
        complete: false,
        nextCursor: 'signed<&"',
      },
    },
    'old<&"',
  );
  expect(partial).toContain("Download page 2");
  expect(partial).toContain("Next page");
  expect(partial).not.toContain('signed<&"');
  expect(partial).toContain("Start export again");
});

it("keeps prior and unattributed starter records out of current-goal completion", () => {
  const learner = {
    id: "member",
    background: "explorer" as const,
    goal: "work" as const,
  };
  for (const goal of ["everyday", null] as const) {
    const html = dashboard(
      learner,
      {
        instruction: "Earlier private answer",
        verification: "Check",
        completed_at: new Date("2026-09-01"),
        goal_at_start: goal,
      },
      "csrf",
    );
    expect(html).toContain('value="0" max="1"');
    expect(html).not.toContain("Earlier private answer");
    expect(html).not.toContain("completed for your current goal");
  }
});
import { starterRecordPage } from "../../src/views.ts";
it("labels legacy and withdrawn exact history without editable forms or inferred goals", () => {
  const row = {
    lessonId: "clear-instructions",
    version: 1,
    instruction: null,
    verification: null,
    completedAt: null,
    withdrawnAt: null,
    goalAtStart: null,
  };
  const draft = starterRecordPage(row, "csrf");
  expect(draft).toContain(
    '<section class="reading" id="starter-version-1-unattributed" tabindex="-1">',
  );
  expect(draft).toContain("Unattributed historical goal");
  expect(draft).toContain("Draft saved; not completed");
  expect(draft).not.toContain('action="/exercise"');
  const completed = starterRecordPage(
    {
      ...row,
      completedAt: new Date("2026-09-01"),
      instruction: "Historical invented text",
    },
    "csrf",
  );
  expect(completed).toContain('name="goal" value="unattributed"');
  expect(completed).toContain("Historical invented text");
  const withdrawn = starterRecordPage(
    {
      ...row,
      completedAt: new Date("2026-09-01"),
      withdrawnAt: new Date("2026-09-02"),
    },
    "csrf",
  );
  expect(withdrawn).toContain("Saved exercise text withdrawn");
  expect(withdrawn).not.toContain("Withdraw completed exercise text");
});
it("keeps an unattributed historical draft read-only beside fresh current-goal practice", () => {
  const row = {
    lessonId: "clear-instructions",
    version: 1,
    instruction: "Unattributed invented draft",
    verification: null,
    completedAt: null,
    withdrawnAt: null,
    goalAtStart: null,
  };
  const html = lesson(learner, undefined, "csrf", [], [row]);
  expect(html).toContain("Unattributed historical goal");
  expect(html).toContain("Unattributed invented draft");
  expect(html).toContain('name="goal" value="everyday"');
  expect(html).not.toContain('value="unattributed"');
});

it("AIHOLD-06/07 shows a held request as unknown, unrunnable and never as erased", () => {
  const estimate = {
    inputTokens: 11,
    outputTokens: 256,
    costPoints: 157,
    modelVersion: "simulated-model-v1",
    rateVersion: "simulated-rates-v1",
  };
  const base = {
    evidenceId: "sample",
    name: "Invented.txt",
    revisionNumber: 1,
    receiptId: null,
    grantedAt: null,
    withdrawnAt: null,
    estimate,
    jobs: [{ id: "held", status: "needs_reconciliation" }],
  };
  const retired = localAiConsentPage([{ ...base, retired: true }], "csrf");
  expect(retired).toContain("so it cannot be used again");
  expect(retired).toContain("its outcome is unknown and it stays held");
  expect(retired).toContain("or confirm that anything was erased");
  expect(retired).not.toContain("/grant");
  expect(retired).not.toContain("/withdraw");
  expect(retired).not.toContain("/evidence/local-ai/held/run");
  const withdrawn = localAiConsentPage(
    [{ ...base, withdrawnAt: new Date() }],
    "csrf",
  );
  expect(withdrawn).toContain("/evidence/local-ai/sample/grant");
  expect(withdrawn).toContain("its outcome is unknown and it stays held");
  expect(withdrawn).not.toContain("/evidence/local-ai/held/run");
  const cancelled = localAiConsentPage(
    [{ ...base, jobs: [{ id: "closed", status: "exhausted" }] }],
    "csrf",
  );
  expect(cancelled).not.toContain("its outcome is unknown");
});

it("STAFFHOLD-08 keeps a hold visible after its source is deleted, with no source action or erasure claim", () => {
  const html = localAiConsentPage(
    [
      {
        evidenceId: "",
        name: "A source you deleted",
        revisionNumber: 0,
        receiptId: null,
        grantedAt: null,
        withdrawnAt: null,
        retired: true,
        sourceDeleted: true,
        estimate: {
          inputTokens: 0,
          outputTokens: 256,
          costPoints: 128,
          modelVersion: "simulated-model-v1",
          rateVersion: "simulated-rates-v1",
        },
        jobs: [{ id: "held-reference", status: "needs_reconciliation" }],
      },
    ],
    "csrf",
  );
  expect(html).toContain("A source you deleted");
  expect(html).toContain("its text and permission are gone");
  expect(html).toContain("Deleting your account removes it");
  expect(html).toContain("Request reference: held-reference");
  expect(html).toContain("or confirm that anything was erased");
  expect(html).not.toContain("Private version");
  expect(html).not.toContain("so it cannot be used again");
  expect(html).not.toContain("/run");
  expect(html).not.toContain("/grant");
  expect(html).not.toContain("<form");
});
it("distinguishes metered local test units and blocks repeat dispatch of terminal receipts", () => {
  const choices = [
    {
      evidenceId: "sample",
      name: "Invented.txt",
      revisionNumber: 1,
      receiptId: "receipt",
      grantedAt: new Date(),
      withdrawnAt: null,
      estimate: {
        inputTokens: 11,
        outputTokens: 256,
        costPoints: 157,
        modelVersion: "simulated-model-v1",
        rateVersion: "simulated-rates-v1",
      },
      jobs: [
        {
          id: "pending",
          status: "pending",
          testUnitState: "reserved" as const,
        },
        {
          id: "consumed",
          status: "succeeded",
          testUnitState: "consumed" as const,
        },
        {
          id: "released",
          status: "exhausted",
          testUnitState: "released" as const,
        },
      ],
    },
  ];
  const html = localAiConsentPage(choices, "csrf");
  // The pending request keeps a new one from being offered (#44 walk).
  expect(html).not.toContain("Use one local test request");
  expect(html).toContain("Run local test request");
  expect(html).toContain("consumed");
  expect(html).toContain("released");
  expect(html).not.toContain('action="/evidence/local-ai/consumed/run"');
  expect(html).not.toContain('action="/evidence/local-ai/released/run"');
  expect(html).toContain(
    "This request has no cost estimate, so it cannot run.",
  );
  // The pre-queue estimate shows once nothing is unfinished on the version.
  expect(
    localAiConsentPage(
      [{ ...choices[0]!, jobs: choices[0]!.jobs.slice(1) }],
      "csrf",
    ),
  ).toContain(
    "Estimate only: about 267 tokens and 157 simulated cost points (model simulated-model-v1, test rates simulated-rates-v1).",
  );
  const estimate = choices[0]!.estimate;
  const budgeted = (costPoints: number) =>
    localAiConsentPage(
      [
        {
          ...choices[0]!,
          jobs: [
            {
              id: "settled",
              status: "succeeded",
              testUnitState: "consumed" as const,
              budget: {
                estimate,
                actual: { inputTokens: 11, outputTokens: 64, costPoints },
              },
            },
            {
              id: "held",
              status: "needs_reconciliation",
              testUnitState: "reserved" as const,
              budget: { estimate },
            },
          ],
        },
      ],
      "csrf",
    );
  const within = budgeted(42);
  expect(within).toContain(
    "Actual simulated use: 75 tokens and 42 cost points. Within the estimate.",
  );
  expect(within.match(/Actual simulated use/g)).toHaveLength(1);
  expect(budgeted(158)).toContain(
    "Over the estimate. You are still charged only one test request.",
  );
  expect(budgeted(157)).toContain("Within the estimate.");
  expect(within).not.toContain("no cost estimate");
  const paused = localAiConsentPage(choices, "csrf", [], "paused");
  expect(paused).not.toContain("Use one local test request</button>");
  expect(paused).not.toContain("Run local test request</button>");
});

it("CONPUB-01/02 ordinary proposal screens distinguish private submission from separate publication permission", () => {
  const form = proposalListPage([], "csrf", undefined, true);
  expect(form).toContain("Your private proposals");
  expect(form).toContain("Editorial acceptance does not share it");
  expect(form).toContain("Original contribution");
  expect(form).not.toContain('name="sample_confirmed"');
  expect(form).not.toContain("I used only invented");
  const proposal: OwnerProposal = {
    id: "11111111-1111-4111-8111-111111111111",
    origin: "member",
    title: "Ordinary <title>",
    body: "Private original response",
    sources: "Original author text",
    state: "draft",
    revision: 1,
    createdAt: new Date("2026-10-27T12:00:00Z"),
    submittedAt: null,
    feedback: null,
    rightsAttestedRevision: null,
    rightsAttestedAt: null,
  };
  const preview = proposalPreviewPage(proposal, "csrf", true, true);
  expect(preview).toContain("PRIVATE CONTRIBUTION");
  expect(preview).not.toContain("This is not published");
  expect(preview).toContain(
    "Check editorial acceptance and sharing for current member-display permission",
  );
  expect(preview).toContain("No public or external reuse license is granted");
  expect(preview).toContain("I created this contribution");
  expect(preview).toContain("<h2>Original contribution</h2>");
  expect(preview).toContain(
    'for="edit-proposal-body">Original contribution</label>',
  );
  expect(preview).toContain("Your private proposals");
  expect(preview).toContain("Inspect editorial acceptance and sharing");
  expect(preview).not.toContain("Share this accepted revision");
  const queue = moderationPage(
    [
      {
        ...proposal,
        state: "submitted",
        submittedAt: new Date("2026-10-27T12:00:00Z"),
      },
    ],
    "csrf",
    new Date("2026-10-27T12:01:00Z"),
    { memberContributions: true, nextCursor: null, continued: false },
  );
  expect(queue).toContain("Accept this revision privately");
  expect(queue).toContain("Editorial acceptance stays private");
  expect(queue).toContain("Send these requested changes privately");
  expect(queue).not.toContain("Send these invented requested changes");
  expect(queue).not.toContain("Share this accepted revision");
});

it("FOUND-04 library history returns to the recorded version even from a cached page", () => {
  const html = libraryPage([], { q: "" }, [
    {
      contentId: "FND-001",
      contentVersion: 2,
      title: "Foundation lesson",
      openedAt: new Date(),
      startedAt: null,
      selfAssessedAt: null,
      available: true,
    },
  ]);
  expect(html).toContain('href="/library/FND-001?version=2"');
});

it("FOUND-03 distinguishes reviewed foundation text and progress from simulated practice", async () => {
  const { reviewedFoundation } = await import("../../src/foundation-pack.ts");
  const { studyReflectionPage } = await import("../../src/views.ts");
  const item: ContentVersion = {
    ...(await reviewedFoundation())[0]!,
    state: "published",
    requiresQualifiedSignoff: false,
    reviewedAt: new Date(),
    publishedAt: new Date(),
  };
  const opened = {
    contentId: item.id,
    contentVersion: 2,
    openedAt: new Date(),
    startedAt: null,
    selfAssessedAt: null,
    available: true,
  };
  const reading = contentPreview(item, false, "csrf", opened);
  expect(reading).toContain("REVIEWED FOUNDATION");
  expect(reading).toContain("text below is the primary reading format");
  expect(reading).not.toContain("Readable sample text");
  expect(
    contentPreview(item, false, "csrf", { ...opened, startedAt: new Date() }),
  ).toContain("I have finished reading this lesson; this is my own report.");
  expect(
    contentPreview(item, false, "csrf", {
      ...opened,
      startedAt: new Date(),
      selfAssessedAt: new Date(),
    }),
  ).toContain("Report whether this lesson helped");
  const staff = contentPreview(item, true, "csrf");
  expect(staff).toContain(
    "I checked the sources and rights for this ordinary educational lesson.",
  );
  expect(staff).toContain("Approve editorial review");
  expect(staff).toContain("Publish reviewed lesson");
  expect(staff).not.toContain("Approve synthetic review");
  const recommendation = dashboard(
    learner,
    undefined,
    "csrf",
    [],
    [],
    null,
    item,
  );
  expect(recommendation).toContain("Optional foundation lesson:");
  expect(recommendation).toContain("Open current foundation lesson");
  const reflection = studyReflectionPage(item, "everyday", "csrf");
  expect(reflection).toContain(
    "ordinary editorially reviewed foundation lesson",
  );
  expect(reflection).toContain("optional reflection is simulated");
  expect(reflection).toContain("I used only invented or sample information.");
});

it("ASN103-01 distinguishes ordinary assignment publication from assessment and lesson progress", async () => {
  const { reviewedAssignments } =
    await import("../../src/reviewed-assignments.ts");
  const item: ContentVersion = {
    ...(await reviewedAssignments())[0]!,
    state: "published",
    requiresQualifiedSignoff: false,
    reviewedAt: new Date(),
    publishedAt: new Date(),
  };
  const reading = contentPreview(item, false, "csrf");
  expect(reading).toContain("REVIEWED ASSIGNMENT");
  expect(reading).toContain(
    "Ordinary reviewed assignment with an invented brief",
  );
  expect(reading).toContain("Versioned rubric 1");
  expect(reading).not.toContain("Start this lesson");
  const staff = contentPreview(item, true, "csrf");
  expect(staff).toContain("Approve editorial review");
  expect(staff).toContain("Publish reviewed assignment");
  expect(staff).toContain("ordinary educational assignment");
});

it("LWORK-05 describes the versioned catalog entry as an overview and directs complete staff review", async () => {
  const pack = await learningWorkspacePack();
  const item: ContentVersion = {
    ...pack.publication,
    state: "published",
    requiresQualifiedSignoff: false,
    reviewedAt: new Date("2026-10-29T12:00:00Z"),
    publishedAt: new Date("2026-10-29T12:00:00Z"),
  };
  const memberReading = contentPreview(item, false, "csrf");
  expect(memberReading).toContain("catalog text is an overview");
  expect(memberReading).toContain(
    'href="/learn">Open the learning workspace</a>',
  );
  expect(memberReading).not.toContain(
    "text below is the primary reading format",
  );
  const staffReading = contentPreview(item, true, "csrf");
  expect(staffReading).toContain(
    'href="/editor/library/learning-workspace/bundle"',
  );
  expect(staffReading).toContain(
    "Review the full instruction before an editorial decision.",
  );
  expect(staffReading).toContain('action="/editor/library/LRN-001/1/publish"');
});

it("COPY-597-01 pluralises the elapsed minutes in proposal moderation", () => {
  const one = moderationPage(
    [
      {
        id: "11111111-1111-4111-8111-111111111111",
        title: "Invented proposal",
        body: "Invented body",
        sources: "Invented sources",
        state: "submitted",
        submittedAt: new Date("2026-09-25T11:59:00Z"),
      } as Parameters<typeof moderationPage>[0][number],
    ],
    "csrf",
    new Date("2026-09-25T12:00:00Z"),
  );
  expect(one).toContain("Elapsed: 1 minute");
  expect(one).not.toContain("1 minutes");
});

it("UX-605-02 says the progress card counts the starter exercise and points to sample lesson activity", () => {
  const html = dashboard(learner, undefined, "token");
  expect(html).toContain("<p>starter exercise completed</p>");
  expect(html).toContain(
    'Sample lessons are saved in your <a href="/progress">private learning activity</a>.',
  );
  expect(html).toContain('aria-label="Exercises completed" value="0" max="1"');
});

it("#867 WORDING-02 the welcome page never sends a new user to a separate Email access step", () => {
  const withSignup = welcome("c", [], undefined, true, { email: "" });
  expect(withSignup).toContain(
    "Use the email you sign up with to return to your saved learning from another browser or device. If you already have an account, choose Sign in.",
  );
  const withoutSignup = welcome("c", [], undefined, true);
  expect(withoutSignup).toContain(
    "After starting, link and verify an email on My account before you clear cookies or change devices.",
  );
  for (const html of [withSignup, withoutSignup])
    expect(html).not.toContain("Email access");
});
