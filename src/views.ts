import { SERVICE_CONTACT } from "./demo-terms.ts";
import { coachingAttention } from "./coaching-attention.ts";
import {
  databaseMoment,
  readableText,
  readableDay,
  readableRange,
  readableTime,
  timeTag,
} from "./display-time.ts";
import { LEARNING_WORKSPACE_CONTENT } from "./learning-workspace-pack.ts";
import {
  coachPracticeSection,
  type CoachPracticeState,
} from "./coach-practice-views.ts";
import { isReviewedAssignment } from "./reviewed-assignments.ts";
import { isReviewedFoundation } from "./foundation-pack.ts";
import {
  demoSiteOn,
  eventText,
  hostingText,
  memberContributionsOn,
  practiceComparison,
  privateRecordsLabel,
  providedSampleLabel,
} from "./hosting-presentation.ts";
import type { LandingNotice } from "./landing-notice.ts";
import {
  BACKUP_RETENTION,
  BACKUP_RETENTION_DAYS,
  billingRetainedFields,
  BILLING_RETENTION,
  BILLING_RETENTION_YEARS,
  billingRetainedUntil,
} from "./retention.ts";
import type { BillingProfile } from "./billing-profile.ts";
import { administrationLink } from "./administration-presentation.ts";
import { accountView, viewSwitch } from "./account-view.ts";
import { navigationLink } from "./navigation-presentation.ts";
import { signedIn, signInAvailable } from "./membership-presentation.ts";
import { randomUUID } from "node:crypto";
import type { MemberExportPayload } from "./member-export.ts";
import {
  BACKGROUNDS,
  GOALS,
  DOMAINS,
  IT_ROLES,
  EXPERIENCE,
  WEEKLY_TIME,
  LESSON,
  exercise,
  type Domain,
} from "./content.ts";
import type {
  Learner,
  Exercise,
  ExerciseHistory,
  AssignmentChoice,
  Milestone,
  LessonActivity,
} from "./store.ts";
import type { MilestoneInput } from "./milestones.ts";
import type {
  CareerSnapshot,
  CareerEntryInput,
  CareerDraftInput,
} from "./career.ts";
import type { AdapterReadiness, ApplicationMode } from "./adapters.ts";
import { FOUNDATION_ACCESS, COACHING_OFFERS } from "./offers.ts";
import type { ContentVersion } from "./catalog.ts";
import { effectivePrerequisiteSpec } from "./prerequisites.ts";
import type { ExpertRecord, TrackSnapshot } from "./track-readiness.ts";
import type { Proposal, OwnerProposal } from "./proposals.ts";
import { workflowSupport, type WorkflowBundle } from "./workflow-registry.ts";
import type { WorkflowFeedback } from "./workflow-feedback.ts";
import type { ManualObservation } from "./manual-observations.ts";
import type { CircleListing } from "./circles.ts";
import type { CircleActivity } from "./circle-discussion.ts";
import type {
  AssignmentAttempt,
  AssignmentAttemptListItem,
  AssignmentSubmission,
} from "./attempts.ts";
import type { compareResponses } from "./attempt-compare.ts";
import type { ActivityItem } from "./progress.ts";
import type { UsefulnessReport } from "./usefulness.ts";
import type { PracticeHistory, PracticeSource } from "./practice.ts";
import type {
  PracticeSessionSource,
  PracticeSessionSummary,
  PracticeSessionDetail,
  PracticeSessionExchange,
  PracticeSuggestionView,
} from "./practice-sessions.ts";
import { exchangeLimitOf } from "./practice-sessions.ts";
import {
  interviewNotice,
  isInterviewPractice,
  practicePurposeLabel,
} from "./practice-session-purpose.ts";
import { EVIDENCE_NAME_HELP, type OwnedEvidence } from "./evidence.ts";
import {
  LOCAL_AI_MEMBER_OPEN_LIMIT,
  LOCAL_AI_STEP_DEADLINE_MS,
  type LocalAiChoice,
} from "./local-ai-consent.ts";
import type { CeilingChange, LocalAiSpending } from "./local-ai-control.ts";
import { localSlotTime, type AvailableSlot } from "./availability.ts";
import type { MemberHoldSnapshot, SampleHoldReceipt } from "./slot-holds.ts";
import type { EventPreview, EventPreviewDetail } from "./events.ts";
import type {
  AssignmentReadiness,
  ReadinessRequirement,
} from "./assignment-readiness.ts";
import { learningPlan } from "./learning-plan.ts";
import { CUSTOMER_COUNTRIES, OPERATOR_STATEMENT } from "./customer-market.ts";
import type {
  ProfileEditResult,
  ProfileError,
  ProfileField,
  ProfileFormState,
  ProfileStartResult,
  SubmissionError,
  SubmissionField,
} from "./validation.ts";
export function escape(value: string) {
  return value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
}
// #40 ERASE-06: the records listed in MEMBER-DELETION-RETENTION.md, in plain words.
export function deletionKept() {
  return `<div id="deletion-kept"><p>Deleting removes your profile, learning records, saved work, files and sharing choices, and signs you out on every browser.</p><p>Some records stay after deletion:</p><ul><li>${BILLING_RETENTION} ${billingRetainedFields()}</li><li>Change history entries for staff changes to your coaches or billing, with your student reference and any amount, but no name or email.</li><li>A note that an administrator looked up your email address, which keeps a fingerprint of the address, not the address.</li><li>Counts that limit repeated sign-in and email attempts, tied to a fingerprint of your email address. Later sign-in activity on the site clears them once they are a day or 30 days old.</li><li>A coach or administrator role you were given stays with your email address until an administrator removes it.</li></ul><p>${BACKUP_RETENTION}</p></div>`;
}
// ACCOUNT-01 (#846): two periods beside the control; the full list is one
// click away, still ahead of the confirmation.
function deletionSummary() {
  return `<p>This cannot be undone. Issued invoices stay for ${BILLING_RETENTION_YEARS} years for tax records, and backup copies for up to ${BACKUP_RETENTION_DAYS} days.</p><details class="deletion-details"><summary>What stays after deletion</summary>${deletionKept()}</details>`;
}
// #911 (owner, 1 December 2026): My account only links to the confirmation
// page; nothing is deleted until DELETE is typed there.
function deleteAccountLink() {
  return `<a class="button secondary" href="/account/delete">${hostingText("Delete this preview", "Delete my account")}</a>`;
}
/** #911 DELCONF-03: the word typed to confirm, case-sensitive, trimmed. */
export const DELETE_CONFIRMATION = "DELETE";
export function deleteConfirmed(value: unknown) {
  return typeof value === "string" && value.trim() === DELETE_CONFIRMATION;
}
/**
 * #911 DELCONF-01..05: the separate confirmation page. `unpaid` is the number
 * of the student's unpaid issued invoices, or null when it couldn't be read.
 */
export function deleteAccountPage(
  csrf: string,
  unpaid: number | null,
  error = false,
) {
  const heading = hostingText("Delete this preview?", "Delete your account?");
  const warning =
    unpaid === null
      ? `<div class="notice delete-unpaid" role="note"><p>If you have unpaid invoices, deleting does not cancel them: they stay owing and are kept. Contact <a href="mailto:${SERVICE_CONTACT}">${SERVICE_CONTACT}</a> about paying them.</p></div>`
      : unpaid > 0
        ? `<div class="notice delete-unpaid" role="note"><h2>You have ${unpaid === 1 ? "an unpaid invoice" : `${unpaid} unpaid invoices`}</h2><p>Deleting your account does not cancel ${unpaid === 1 ? "it" : "them"}: ${unpaid === 1 ? "it stays owing and is" : "they stay owing and are"} kept. Contact <a href="mailto:${SERVICE_CONTACT}">${SERVICE_CONTACT}</a> about paying ${unpaid === 1 ? "it" : "them"}.</p></div>`
        : "";
  const message = `Type ${DELETE_CONFIRMATION} in capital letters to delete ${hostingText("this preview", "your account")}. Nothing was deleted.`;
  return page(
    error ? "Error in your delete confirmation" : heading,
    `<section class="delete-account-page"><h1>${heading}</h1>${error ? `<div class="notice" role="alert"><p><a href="#delete_confirm">${message}</a></p></div>` : ""}<p class="lead">This cannot be undone.</p>${warning}<h2>What is deleted</h2><ul><li>Your profile and billing details</li><li>Your saved work, files and sharing choices</li><li>Your coaching hours and drafts</li></ul><p>You are signed out on every browser.</p><h2>What is kept</h2><ul><li>Issued invoices, for ${BILLING_RETENTION_YEARS} years for tax records, no longer linked to your account</li><li>Backup copies, for up to ${BACKUP_RETENTION_DAYS} days, then they expire</li></ul><details class="deletion-details"><summary>Everything that is kept</summary>${deletionKept()}</details><form class="delete-confirm-form" method="post" action="/delete">${hidden(csrf)}<label for="delete_confirm">Type ${DELETE_CONFIRMATION} to confirm</label><input type="text" id="delete_confirm" name="confirm" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="delete_confirm_help${error ? " delete_confirm_error" : ""}"${error ? ' aria-invalid="true"' : ""}><p id="delete_confirm_help" class="small">In capital letters.</p>${error ? `<p id="delete_confirm_error" class="field-error">${message}</p>` : ""}<div class="actions"><button class="button-danger" type="submit">${hostingText("Permanently delete this preview", "Permanently delete my account")}</button><a class="button secondary" href="/account#your-data">${hostingText("Keep this preview", "Keep my account")}</a></div></form></section>`,
  );
}
function landingNotice(notice?: LandingNotice) {
  if (notice === "deleted" || notice?.startsWith("deleted-until-"))
    // RETAIN-03 (#12 D08): the response names what stays and when it expires.
    // RETEXP-02: with the account's own date when it had issued invoices.
    return `<div class="notice" role="status"><p>Your account and its saved work were deleted, and you are signed out.</p><p>Not everything is erased yet. ${BILLING_RETENTION}${notice === "deleted" ? "" : ` ${billingRetainedUntil(notice.slice("deleted-until-".length))}`} ${BACKUP_RETENTION} <a href="/terms#deletion-kept">See everything that is kept</a>.</p></div>`;
  if (notice === "signed-out")
    return `<p class="notice" role="status">Sign in or create an account to open that page.${signInAvailable() ? ' <a href="/email/sign-in">Sign in</a>' : ""}</p>`;
  return "";
}
/** #865 STUNOTE-01: a marker on the student's Coaching link, with its count
 * in words for assistive technology. */
function coachingLabel() {
  const n = coachingAttention();
  return n
    ? `Coaching<span class="nav-marker" aria-hidden="true">${n}</span><span class="visually-hidden"> (${n === 1 ? "1 period needs" : `${n} periods need`} your attention)</span>`
    : "Coaching";
}
// HEADER-01 (#846): every role reads the same labels in the same order. The
// coaching link follows the view: a coach's students, else the member's hours.
const VIEW_NAMES = { student: "Student", coach: "Coach", admin: "Admin" };
function memberLinks(account: string) {
  const current = accountView();
  const view = current?.view ?? "student";
  const coaching =
    view === "coach" || (view === "admin" && current!.roles.includes("coach"))
      ? navigationLink("/coach", "Coaching")
      : navigationLink("/account/coaching", coachingLabel());
  // One closed control holds the unchanged switch form, so the header keeps
  // its height however many views the account has.
  const forms = viewSwitch();
  const menu = forms
    ? `<details class="view-menu"><summary>View: ${VIEW_NAMES[view]}</summary>${forms}</details>`
    : "";
  return `${coaching}${account}${view === "admin" ? navigationLink("/admin", "Admin") : ""}${menu}${navigationLink("/account/sign-out", "Sign out")}`;
}
export function accountActionLinks() {
  if (!signedIn())
    // CREATEACCT-01: newcomers find account creation beside sign-in.
    return signInAvailable()
      ? `${navigationLink("/email/sign-in", "Sign in")}<a class="nav-create" href="/#your-path">Create account</a>`
      : "";
  return memberLinks("");
}

// REALINPUT-01: what replaces the invented-information checkbox when hosted.
const PRIVATE_INPUT_NOTE =
  '<p class="small">This stays private to your account until you choose to share it. You can export or delete it. Leave out passwords and other people\'s private information.</p>';
function inputConfirmation(local: string) {
  return hostingText(local, PRIVATE_INPUT_NOTE);
}

export function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} · Deep Native Engine</title><link rel="stylesheet" href="/assets/style.css"></head><body><a class="skip" href="#main">Skip to content</a><header class="site-header"><a class="brand" href="/"><span class="brand-mark" aria-hidden="true">d/n</span> deep native<span class="brand-light">engine</span></a><nav class="main-navigation" aria-label="Main navigation">${signedIn() ? `${navigationLink("/learn", "Learning")}${memberLinks(navigationLink("/account", "Account"))}` : accountActionLinks()}</nav></header><main id="main">${body}</main><footer><strong>Learn something. Make something. Share what works.</strong><nav class="footer-links" aria-label="Site links"><a href="/programs">Explore programs</a>${signedIn() ? '<a href="/my-courses">My courses</a><a href="/support">Support</a>' : ""}<a href="/circles">${hostingText("Local circles", "Learning circles")}</a><a href="/workflows">Workflow demonstrations</a><a href="/readiness">Service status</a><a href="/terms">Terms and privacy</a></nav></footer></body></html>`;
}
export function memberExportPage(
  payload: MemberExportPayload,
  cursor?: string,
) {
  const query =
    cursor === undefined ? "" : `?cursor=${encodeURIComponent(cursor)}`;
  return page(
    privateRecordsLabel(),
    `<p><a href="/learn">Back to your learning space</a></p>
    <h1>${privateRecordsLabel()}</h1>
    <p>Download every page to collect the retained structured records. Each page is a live read, not one frozen snapshot. If records change during the export, start again. This excludes evidence bytes, audit, billing, provider and backup copies.</p>
    <p>Your retained ${hostingText("local ", "")}test-unit history includes grants, holds, events and recorded settlements, including expired and released units. Available quantities are stored counters, not current usable balances or paid allowances. Each downloaded page includes its database observation time.</p>
    <p>Each page contains at most 100 records and 256 KiB. Continuation expires after 15 minutes or a server restart. Access is checked again for every page and download.</p>
    <h2>Page ${payload.page.number}</h2>
    <section data-member-export data-url="/api/member/export${escape(query)}">
      <p>Download reads the current page again. The next link comes from that downloaded file.</p>
      <button type="button">Download page ${payload.page.number}</button>
      <p role="status">Download this page to reveal the next step.</p>
      <p><a data-export-next hidden>Next page</a></p>
    </section><script type="module" src="/assets/member-export.js"></script>
    <p><a href="/member/export">Start export again</a></p>`,
  );
}
export function evidenceExportPage(number: number, cursor?: string) {
  const query =
    cursor === undefined ? "" : `?cursor=${encodeURIComponent(cursor)}`;
  return page(
    "Download private evidence",
    `<p><a href="/evidence">Back to private evidence</a></p>
    <h1>Download private evidence</h1>
    <p>Download every page to collect current sample metadata and clean source bytes encoded as base64. Each page is a live read, not one frozen snapshot. If samples or consent change during export, start again. Pending, rejected, infected and deleting source bytes, derivatives and hosted copies are excluded.</p>
    <p>Each page contains at most 20 samples and 4 MiB of raw clean source data. JSON is larger because sources are encoded as base64. Continuation expires after 15 minutes. Access is checked again for every page and download.</p>
    <h2>Page ${number}</h2>
    <section data-evidence-export data-url="/api/evidence/export${escape(query)}">
      <p>Download reads the current page again. The next link comes from that downloaded file.</p>
      <button type="button">Download page ${number}</button>
      <p role="status">Download this page to reveal the next step.</p>
      <p><a data-export-next hidden>Next page</a></p>
    </section><script type="module" src="/assets/evidence-export.js"></script>
    <p><a href="/evidence/export">Start export again</a></p>`,
  );
}
export function notice(errors: string[]) {
  return errors.length
    ? `<div class="notice" role="alert"><h2>Let's fix that</h2><ul>${errors.map((e) => `<li>${escape(e)}</li>`).join("")}</ul></div>`
    : "";
}
export function hidden(csrf: string) {
  return `<input type="hidden" name="csrf" value="${csrf}">`;
}
function profileFields(
  learner?: Learner,
  attempted?: ProfileFormState,
  errors: ProfileError[] = [],
  compact = false,
) {
  const fieldError = (field: ProfileField) =>
    errors.find((error) => error.field === field)?.message;
  const errorText = (field: ProfileField) => {
    const message = fieldError(field);
    return message
      ? `<p id="${field}-error" class="field-error">${escape(message)}</p>`
      : "";
  };
  const select = (
    name: ProfileField,
    label: string,
    choices: Record<string, string>,
    selected?: string | null,
    required = false,
  ) => {
    const invalid = Boolean(fieldError(name));
    return `<label for="${name}">${label}</label><select id="${name}" name="${name}" ${required ? "required" : ""}${invalid ? ` aria-invalid="true" aria-describedby="${name}-error"` : ""}><option value=""${selected === "" ? " selected" : ""}>${required ? "Choose one" : "Not specified"}</option>${Object.entries(
      choices,
    )
      .map(
        ([key, value]) =>
          `<option value="${key}" ${selected === key ? "selected" : ""}>${value}</option>`,
      )
      .join("")}</select>${errorText(name)}`;
  };
  const checks = (
    name: ProfileField,
    label: string,
    choices: Record<string, string>,
    selected: readonly string[],
  ) => {
    const invalid = Boolean(fieldError(name));
    return `<fieldset id="${name}" tabindex="-1"${invalid ? ` aria-invalid="true" aria-describedby="${name}-error"` : ""}><legend>${label}</legend><div class="option-grid">${Object.entries(
      choices,
    )
      .map(
        ([key, value]) =>
          `<label class="check"><input type="checkbox" name="${name}" value="${key}" ${selected.includes(key) ? "checked" : ""}><span>${value}</span></label>`,
      )
      .join("")}</div></fieldset>${errorText(name)}`;
  };
  const pathDetails = {
    everyday: [
      "Everyday",
      "AI for life outside work",
      '<path d="m3 11 9-8 9 8M5 10v11h14V10M9 21v-7h6v7"/>',
    ],
    work: [
      "Work",
      "Make your next task clearer",
      '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V4h8v3M3 12h18M10 12v3h4v-3"/>',
    ],
    build: [
      "Technical",
      "Build a better workflow",
      '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="m9 9-3 3 3 3m6-6 3 3-3 3"/>',
    ],
  };
  const goal = attempted ? attempted.goal : learner?.goal;
  const goalChoices = compact
    ? `<fieldset id="goal" class="path-choices" tabindex="-1"${fieldError("goal") ? ' aria-invalid="true" aria-describedby="goal-error"' : ""}><legend>What would you like to do?</legend><div>${Object.entries(
        GOALS,
      )
        .map(([key, label]) => {
          const [title, description, drawing] =
            pathDetails[key as keyof typeof pathDetails];
          return `<label class="path-choice" data-path="${key}"><input type="radio" name="goal" value="${key}" aria-label="${label}" required${goal === key ? " checked" : ""}><span class="path-art"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawing}</svg></span><strong>${title}</strong><span class="path-description">${description}</span><span class="path-selected">Selected path</span></label>`;
        })
        .join("")}</div></fieldset>${errorText("goal")}`
    : select("goal", "What would you like to do?", GOALS, goal, true);
  const timezoneError = fieldError("timezone");
  const exploratoryError = fieldError("exploratory");
  return `<label for="display_name">Display name</label><input type="text" id="display_name" name="display_name" autocomplete="nickname" maxlength="80" value="${escape(attempted ? attempted.displayName : (learner?.displayName ?? ""))}" required aria-describedby="display-name-help${fieldError("display_name") ? " display_name-error" : ""}"${fieldError("display_name") ? ' aria-invalid="true"' : ""}><p id="display-name-help" class="small">The name you want to use here. Visible to you, your coaches and account administrators. We don’t check it, and it isn’t your billing name.</p>${errorText("display_name")}
    ${select("background", "Your starting point", BACKGROUNDS, attempted ? attempted.background : learner?.background, true)}
    ${goalChoices}
    <p class="small">You can add more interests or change your goal later. These choices never determine admission or payment.</p>
    ${compact ? `<details class="onboarding-options"${errors.length ? " open" : ""}><summary>Personalize your path (optional)</summary>` : ""}
    ${checks("background_tags", "Other starting points (optional)", BACKGROUNDS, attempted ? attempted.backgroundTags : (learner?.backgroundTags ?? []))}
    ${checks("domain_tags", "Domains of interest (optional)", DOMAINS, attempted ? attempted.domainTags : (learner?.domainTags ?? []))}
    ${checks("it_roles", "IT specialties (optional)", IT_ROLES, attempted ? attempted.itRoles : (learner?.itRoles ?? []))}
    ${select("experience", "Experience with AI (optional)", EXPERIENCE, attempted ? attempted.experience : learner?.experience)}
    <label for="timezone">Time zone (optional)</label><input type="text" id="timezone" name="timezone" value="${escape(attempted ? attempted.timezone : (learner?.timezone ?? ""))}" maxlength="64" placeholder="e.g. America/Toronto" aria-describedby="timezone-help${timezoneError ? " timezone-error" : ""}"${timezoneError ? ' aria-invalid="true"' : ""}><p id="timezone-help" class="small">Use your region and city, such as America/Toronto. ${hostingText("This preview does not schedule appointments.", "Appointments are not scheduled here.")}</p>${errorText("timezone")}
    ${select("weekly_minutes", "Weekly time available (optional)", WEEKLY_TIME, attempted ? attempted.weeklyMinutes : learner?.weeklyMinutes?.toString())}
    <label class="check"><input id="exploratory" type="checkbox" name="exploratory" value="yes" ${attempted ? (attempted.exploratory ? "checked" : "") : learner?.exploratory ? "checked" : ""}${exploratoryError ? ' aria-invalid="true" aria-describedby="exploratory-error"' : ""}><span>Keep an exploratory path open alongside my primary goal.</span></label>${errorText("exploratory")}${compact ? "</details>" : ""}`;
}
// READABLE-01..03: what each outside service means to a member. Settings names
// and engineering detail stay in the adapter readiness record.
const SERVICE_NAMES: Record<AdapterReadiness["kind"], string> = {
  ai: "AI",
  payment: "Payments",
  storage: "File storage",
  calendar: "Calendar",
  email: "Email",
  auth: "Sign-in",
  analytics: "Analytics",
};
const SERVICE_STATES: Record<AdapterReadiness["state"], string> = {
  simulated: "Simulated",
  configured: "Set up",
  disabled: "Off",
};
function simulatedServiceText(kind: AdapterReadiness["kind"]) {
  return {
    ai: "Simulated. No request goes to an AI provider.",
    payment: "Simulated. No payment is taken.",
    storage: "Simulated. No file goes to an outside storage service.",
    calendar: "Simulated. No calendar booking is made.",
    email: hostingText(
      "Simulated. No email is sent.",
      "This test connection sends nothing. Sign-in and invoice emails use a separate email service when it is turned on for this site.",
    ),
    auth: "Simulated. No outside sign-in provider is contacted.",
    analytics: "Simulated. No analytics data goes to an outside service.",
  }[kind];
}
function serviceStatusText({ kind, state }: AdapterReadiness) {
  if (state === "simulated") return simulatedServiceText(kind);
  return state === "configured"
    ? "Settings are in place. The provider connection has not been verified."
    : "Turned off. This service is not connected here.";
}
/**
 * LAUNCH-04 (#892): demo application mode means simulated services, not a demo
 * site. Only the demo site says DEMO SITE.
 */
function siteLabel(mode: ApplicationMode): string {
  if (mode === "demo" && !demoSiteOn()) return "SIMULATED SERVICES";
  return `${escape(mode.toUpperCase())} SITE`;
}
export function readinessPage(
  mode: ApplicationMode,
  adapters: AdapterReadiness[],
) {
  return page(
    "Service status",
    `<section class="error-page"><p class="eyebrow">${siteLabel(mode)}</p><h1>Service status</h1><p class="lead">This page shows how this site connects to outside services. A simulated result never means a message was sent, a payment was taken, a file was uploaded or an outside provider was contacted.</p><ul>${adapters
      .map(
        (adapter) =>
          `<li><strong>${SERVICE_NAMES[adapter.kind]}</strong> · ${SERVICE_STATES[adapter.state]}<br><span>${escape(serviceStatusText(adapter))}</span></li>`,
      )
      .join(
        "",
      )}</ul><p><a href="/readiness/offers">Foundation access and optional coaching</a> · <a href="/readiness/tracks">Learning track readiness</a></p><a class="button" href="/">${hostingText("Return to the learning preview", "Return to the home page")}</a></section>`,
  );
}
export function trackReadinessPage(snapshot: TrackSnapshot) {
  return page(
    "Learning track readiness",
    `<section class="error-page"><p class="eyebrow">${hostingText("LOCAL PREVIEW · ", "")}NO SERVICE BOOKINGS</p><h1>Learning track readiness</h1><p class="lead">Foundation lessons await qualified curriculum sign-off. Specialist services also need reviewed content and current, verified expert coverage. These states do not grant coaching, formal review or admission.</p><h2>Shared foundation</h2><ul>${snapshot.foundation.map(({ goal, state }) => `<li><strong>${escape(GOALS[goal])}</strong> · ${escape(state)}</li>`).join("")}</ul><h2>IT specialty services</h2><p>No IT specialty service has qualified content and capacity evidence ${hostingText("in this preview", "here")}.</p><ul>${snapshot.itSpecialties.map(({ role, state }) => `<li><strong>${escape(IT_ROLES[role])}</strong> · ${escape(state)}</li>`).join("")}</ul><h2>Specialist domains and services</h2><p>Each listed gap describes evidence missing from the current ${hostingText("local ", "")}registry, not a promise of an available service.</p><ul>${snapshot.specialties.map(({ domain, serviceType, state, gaps }) => `<li><strong>${escape(DOMAINS[domain])} · ${escape(serviceType.replaceAll("-", " "))}</strong> · ${escape(state)}${gaps.map((gap) => ` · ${escape(gap)}`).join("")}</li>`).join("")}</ul><p>General learners may use ${hostingText("the separate local preview exercise", "the shared learning exercise")} without a specialist fit review. Tailored service cannot be committed from this page.</p><a href="/readiness">Service status</a></section>`,
  );
}
export function tailoredReviewRequestPage(csrf: string, errors: string[] = []) {
  return page(
    "Check tailored review",
    `<nav class="breadcrumb"><a href="/learn">← Your learning path</a></nav><section class="error-page"><p class="eyebrow">${hostingText("OPTIONAL LOCAL PREVIEW", "OPTIONAL TOOLS")} · NO BOOKINGS</p><h1>Check tailored-review availability</h1><p>This check asks whether a formal review is available for a domain. It does not submit an application, save your choice, reserve a reviewer, charge you or accept a service request.</p>${notice(errors)}<form method="post" action="/tailored-review">${hidden(csrf)}<label for="review-domain">Review domain</label><select id="review-domain" name="domain" required><option value="">Choose a domain</option>${Object.entries(
      DOMAINS,
    )
      .map(([id, label]) => `<option value="${id}">${escape(label)}</option>`)
      .join(
        "",
      )}</select><button type="submit">Check tailored review</button></form><p><a href="/readiness/tracks">See all learning track readiness</a></p></section>`,
  );
}
export function availabilityPage(
  slots: AvailableSlot[],
  timezone?: string,
  error?: string,
  holds?: {
    csrf: string;
    requestIds: Record<string, string>;
    snapshot: MemberHoldSnapshot;
  },
) {
  const zone = timezone?.trim() || "";
  const display = zone ? localSlotTime(new Date(), zone) : null;
  // #823: the student's own session length; 60 when their terms don't say.
  const minutes = holds?.snapshot.sessionMinutes ?? 60;
  const slotForm = (slot: AvailableSlot) => {
    const grants =
      holds?.snapshot.grants.filter(
        (grant) =>
          grant.category ===
          (slot.serviceType === "coaching"
            ? "coach_minutes"
            : "review_minutes"),
      ) ?? [];
    if (!holds || !grants.length)
      return `<p>No matching current test allowance has ${minutes} available minutes. No allowance is created here.</p>`;
    return `<form method="post" action="/availability/holds">${hidden(holds.csrf)}<input type="hidden" name="slotId" value="${escape(slot.id)}"><input type="hidden" name="requestId" value="${escape(holds.requestIds[slot.id]!)}"><label for="grant-${escape(slot.id)}">Explicit test allowance</label><select id="grant-${escape(slot.id)}" name="grantId">${grants.map((grant, index) => `<option value="${escape(grant.id)}">${escape(grant.category)} · test allowance ${index + 1}</option>`).join("")}</select><button type="submit">Reserve sample hold</button></form>`;
  };
  return page(
    "Optional service availability",
    `<nav class="breadcrumb"><a href="/learn">← Your learning path</a></nav><section class="error-page"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · NO BOOKINGS</p><h1>Optional service availability</h1><p><a href="/member/test-units">${hostingText("View your local test units", "View your test units")}</a> before making a sample request.</p><p>This page shows sample appointment windows only. Real expert capacity, paid access, provider notification, calendar/email delivery, cancellation and service fulfillment are unavailable.</p><p>A sample hold reserves ${minutes} explicitly seeded test minutes for at most 10 minutes and always ends at least one second before the window starts. This test-only deadline creates no commercial cancellation or no-show term.</p>${error ? `<div class="notice" role="alert"><p>${escape(error)}</p></div>` : ""}${display ? `<p>Times shown for ${escape(zone)}. Each window also shows its exact UTC time.</p>` : '<p>Choose a valid time zone in your <a href="/account#timezone">profile form</a> to see local appointment times.</p>'}${slots.length && display ? `<ul>${slots.map((slot) => `<li><strong>${escape(DOMAINS[slot.domain as Domain] ?? slot.domain)} · ${escape(slot.serviceType)}</strong><br><time datetime="${slot.startsAt.toISOString()}">${escape(localSlotTime(slot.startsAt, zone) ?? readableTime(slot.startsAt))}</time> to <time datetime="${slot.endsAt.toISOString()}">${escape(localSlotTime(slot.endsAt, zone) ?? readableTime(slot.endsAt))}</time> · ${readableRange(slot.startsAt, slot.endsAt)} · sample window, not bookable${slotForm(slot)}</li>`).join("")}</ul>` : '<p role="status">No sample windows can be shown right now. Your shared learning path remains available.</p>'}<h2>Your private sample receipts</h2>${holds?.snapshot.receipts.length ? `<ul>${holds.snapshot.receipts.map((item) => `<li><a href="/availability/holds/${escape(item.id)}">Sample hold receipt · ${escape(item.state)} · ${timeTag(item.startsAt)}</a></li>`).join("")}</ul>` : "<p>No sample hold receipts are currently visible for your session.</p>"}<p>Availability may change. A listed window is never a reservation. Background, interests and shared learning membership grant no service minutes.</p><a href="/learn">Continue shared learning</a></section>`,
  );
}

// #27 STAFFCANCEL: the member's own account of a staff cancellation. The
// replacement keeps the dates of the credit it replaces.
const CANCELLED_BECAUSE: Record<string, string> = {
  "coach-unavailable": "the coach is unavailable",
  "scheduling-error": "the window was listed in error",
  "member-request": "you asked staff to cancel it",
};
function cancelledByStaff(receipt: SampleHoldReceipt) {
  const value = receipt.cancellation;
  if (!value)
    return "<p>Staff cancelled this sample hold. Its replacement credit could not be shown; inspect your test units.</p>";
  return `<p>Staff cancelled this sample hold: ${escape(CANCELLED_BECAUSE[value.reason] ?? "no reason was recorded")}. Its slot is free again. One replacement credit was added for the test minutes it held, valid for the same dates as the credit it replaces. Your earlier history is kept.</p><dl><dt>Cancelled</dt><dd>${timeTag(value.cancelledAt)}</dd><dt>Replacement credit</dt><dd>${value.replacementMinutes} test minutes</dd><dt>Replacement valid from</dt><dd>${timeTag(value.replacementStartsAt)}</dd><dt>Replacement valid until</dt><dd>${timeTag(value.replacementExpiresAt)}</dd></dl><p><a href="/member/test-units">View your test units</a></p>`;
}
// #94, owner decision of 10 November 2026: there is no cancellation or no-show
// policy for sessions. A student who wants a change asks staff. Read when a
// page is built, because demo-terms.ts imports this module.
const noSessionPolicy = () =>
  `<p>There is no cancellation or no-show policy for sessions. To ask about one, contact <a href="mailto:${SERVICE_CONTACT}">${SERVICE_CONTACT}</a>.</p>`;
export function sampleHoldReceiptPage(
  receipt: SampleHoldReceipt,
  timezone?: string,
  csrf?: string,
) {
  const local = timezone ? localSlotTime(receipt.startsAt, timezone) : null;
  const zone = local ? timezone! : "UTC";
  const windowLabel = local
    ? "Member-local window"
    : "UTC display window (no valid member time zone)";
  return page(
    "Your sample hold receipt",
    `<section class="reading"><p class="eyebrow">SAMPLE HOLD — NOT A BOOKING</p><h1>Your sample hold receipt</h1><dl><dt>State</dt><dd>${receipt.state === "cancelled" ? "cancelled by staff" : escape(receipt.state)}</dd><dt>Sample service</dt><dd>${escape(DOMAINS[receipt.domain as Domain] ?? receipt.domain)} · ${escape(receipt.serviceType)}</dd><dt>Slot</dt><dd>${escape(receipt.slotId)}</dd><dt>Exact UTC window</dt><dd>${readableRange(receipt.startsAt, receipt.endsAt)}</dd><dt>${windowLabel}</dt><dd>${escape(localSlotTime(receipt.startsAt, zone)!)} to ${escape(localSlotTime(receipt.endsAt, zone)!)}</dd><dt>Reserved test quantity</dt><dd>${receipt.quantity} minutes</dd><dt>Test-only deadline</dt><dd>${timeTag(receipt.expiresAt)} · ${escape(localSlotTime(receipt.expiresAt, zone)!)}</dd></dl>${noSessionPolicy()}${receipt.state === "cancelled" ? cancelledByStaff(receipt) : `<p>${receipt.state === "released" ? "You withdrew this sample hold. Its slot and test-minute reservation are released. Units return only while the original test grant remains current; otherwise those units stay expired." : receipt.state === "expired" ? "This temporary hold has expired. Reserved units return only while the original test grant and member access remain current; otherwise those units stay expired." : "This temporary hold lasts at most 10 minutes and ends before the sample window starts. Reload this receipt to inspect its current state."}</p>`}${receipt.state === "held" && csrf ? `<form method="post" action="/availability/holds/${escape(receipt.id)}/withdraw">${hidden(csrf)}<p>Withdraw this temporary sample hold to release its slot and test-minute reservation. Your original receipt remains available.</p><button type="submit">Withdraw sample hold</button></form>` : ""}<p>Real expert capacity, paid access, provider notification, calendar/email delivery, cancellation and service fulfillment are unavailable. This is no commercial cancellation or no-show term.</p><p><a href="/availability/holds/${escape(receipt.id)}">Reload this receipt</a> · <a href="/availability">Inspect your current sample receipts</a></p></section>`,
  );
}

export function sampleHoldRecoveryPage(
  requestId: string | null,
  message: string,
) {
  return page(
    "Inspect your sample hold",
    `<section class="error-page"><p class="eyebrow">SAMPLE HOLD — NOT A BOOKING</p><h1>Inspect your sample hold</h1><p role="alert">${escape(message)}</p>${requestId ? `<p><a href="/availability/holds/${escape(requestId)}">Inspect this request's receipt</a></p>` : ""}<p><a href="/availability">Inspect your current sample receipts</a> before trying a new request.</p></section>`,
  );
}
export function tailoredReviewUnavailablePage(
  service: TrackSnapshot["specialties"][number],
  domain: Domain,
) {
  const publicGaps = [
    "Reviewed content not verified",
    "Qualified reviewer coverage not verified",
    "Deliverable service capacity not verified",
  ].filter((gap) => service.gaps.includes(gap));
  return page(
    "Tailored review unavailable",
    `<nav class="breadcrumb"><a href="/tailored-review">← Check another domain</a></nav><section class="error-page" role="status"><p class="eyebrow">NO REQUEST ACCEPTED</p><h1>Tailored review is unavailable</h1><p>The latest readiness state for ${escape(DOMAINS[domain])} formal review is ${escape(service.state)}. Requests are not open ${hostingText("in this preview", "here")}. No request was accepted or saved, no reviewer was reserved, and no payment or paid access was granted.</p>${publicGaps.length ? `<h2>What is missing</h2><ul>${publicGaps.map((gap) => `<li>${escape(gap)}</li>`).join("")}</ul>` : `<p>Approved request terms are not available ${hostingText("in this preview", "yet")}.</p>`}<p>You can continue with the common ${hostingText("local foundation", "foundation")} without tailored review.</p><a href="/learn">Return to your learning path</a></section>`,
  );
}
export function expertRegistryPage(records: ExpertRecord[]) {
  return page(
    "Expert coverage registry",
    `<section class="error-page"><p class="eyebrow">OPERATOR VIEW · EVIDENCE PENDING</p><h1>Expert coverage registry</h1><p><a href="/operator/ledger-reconciliation">Inspect synthetic ledger reconciliation</a></p><p><a href="/operator/staff-capacity">Compare declared staff capacity</a></p><p class="lead">Roster records alone do not prove qualification or availability. Verify evidence, dates, backup and uncommitted capacity before any owner-approved service offer.</p><ul>${records.map((record) => `<li><strong>${escape(DOMAINS[record.domain])} · ${escape(record.serviceType)}</strong> · ${escape(record.staffRole)} · ${readableDay(record.startsAt)} to ${readableDay(record.endsAt)} · CAD ${(record.loadedCostCents / 100).toFixed(2)} loaded cost · ${record.capacityMinutes - record.committedMinutes} uncommitted minutes · backup ${record.backupStaffId ? "recorded" : "missing"} · ${record.verifiedAt ? "verification recorded" : "verification pending"}${record.retiredAt ? " · retired" : ""}</li>`).join("")}</ul>${records.length ? "" : "<p>No expert commitments are recorded.</p>"}</section>`,
  );
}
export function manualObservationPage(
  observations: ManualObservation[],
  csrf: string,
  idempotencyKey: string,
) {
  return page(
    "Unverified synthetic manual observations",
    `<section class="reading"><p class="eyebrow">${hostingText("INTERNAL SYNTHETIC TEST", "INTERNAL TEST")} · NO LIVE PAYMENT</p><h1>Unverified manual observations</h1><p>These invented records are not provider verification, a paid invoice, a charge, service delivery or a grant of access. Enter no card, bank, client or real payment details.</p><form method="post" action="/operator/test-receipts">${hidden(csrf)}<input type="hidden" name="idempotencyKey" value="${escape(idempotencyKey)}"><label for="manual-member">${hostingText("Existing local member ID", "Existing member ID")}</label><input id="manual-member" name="memberId" required><label for="manual-evidence">Invented evidence reference (SYN- prefix)</label><input id="manual-evidence" name="evidenceReference" required><label for="manual-cents">Invented CAD cents</label><input id="manual-cents" name="amountCents" type="number" min="1" max="10000000" step="1" required><label><input type="checkbox" name="confirm" value="yes" required> This is invented test evidence, not a payment confirmation</label><button type="submit">Record unverified observation</button></form><h2>Internal test register</h2><ul>${observations.map((item) => `<li><strong>${escape(item.evidenceReference)}</strong> · member ${escape(item.memberId)} · CAD ${(item.amountCents / 100).toFixed(2)} · ${escape(item.status)} · recorded ${timeTag(item.createdAt)} · actor ${escape(item.actorId)}</li>`).join("")}</ul>${observations.length === 100 ? hostingText("<p>Showing the newest 100 synthetic observations. Older records may be present in the local test database.</p>", "<p>Showing the newest 100 test observations. Older records may be present in the test database.</p>") : observations.length ? "" : hostingText("<p>No synthetic manual observations are recorded.</p>", "<p>No manual test observations are recorded.</p>")}</section>`,
  );
}
export function proposalListPage(
  items: Proposal[],
  csrf: string,
  workflow?: WorkflowBundle | null,
  ordinary = false,
) {
  return page(
    ordinary ? "Your private proposals" : "Your sample proposals",
    `<section class="error-page"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · ${ordinary ? "ORIGINAL CONTRIBUTIONS" : "SAMPLE INFORMATION ONLY"}</p><h1>${ordinary ? "Your private proposals" : "Your sample proposals"}</h1><p class="lead">${ordinary ? "Save original text privately. Submission offers only this proposal to the private moderation queue. Editorial acceptance does not share it; sharing requires a later separate choice of attribution and member audience." : "Draft an original example. A submitted sample stays in a private moderation queue. No contribution license, publication, expert assessment or public sharing is enabled."}</p><ul>${items.map((item) => `<li><a href="/contribute/${escape(item.id)}">${escape(item.title ?? "Redacted proposal")}</a> · ${escape(item.state.replaceAll("_", " "))}</li>`).join("")}</ul>${items.length ? "" : ordinary ? "<p>No private proposals yet.</p>" : "<p>No sample proposals yet.</p>"}<h2>${workflow ? `Private improvement for ${escape(workflow.id)} version ${workflow.version}` : "New private draft"}</h2><form method="post" action="/contribute">${hidden(csrf)}${workflow ? `<input type="hidden" name="workflow_id" value="${escape(workflow.id)}"><input type="hidden" name="workflow_version" value="${workflow.version}"><p>Reference: ${escape(workflow.title)} · version ${workflow.version}. This is only a private proposal; no public reuse rights are granted.</p>` : ""}<label for="proposal-title">Title</label><input id="proposal-title" name="title" maxlength="160" required><label for="proposal-body">${ordinary ? "Original contribution" : "Original sample"}</label><textarea id="proposal-body" name="body" maxlength="4000" required></textarea><label for="proposal-sources">Sources and rights notes</label><textarea id="proposal-sources" name="sources" maxlength="1000" required></textarea>${ordinary ? "<p>Use your own text and describe its sources and rights. Avoid private information about other people.</p>" : '<label class="check"><input type="checkbox" name="sample_confirmed" value="yes" required><span>I used only invented or sample information and understand this is private.</span></label>'}<button type="submit">Save private draft</button></form><p><a href="/contributions">Read member contributions</a> · <a href="/learn">Return to learning</a></p></section>`,
  );
}
export function proposalPreviewPage(
  item: OwnerProposal,
  csrf: string,
  referenceCurrent = true,
  publicationAvailable = false,
) {
  const editable = item.state === "draft" || item.state === "changes_requested";
  const canEdit = editable && referenceCurrent;
  const canSubmit =
    canEdit &&
    (item.state === "draft" ||
      (item.feedback !== null &&
        item.revision > item.feedback.reviewedRevision));
  const canWithdraw = [
    "draft",
    "changes_requested",
    "submitted",
    "quarantined",
  ].includes(item.state);
  const feedback = canWithdraw ? item.feedback : null;
  return page(
    "Private proposal",
    `<section class="error-page"><p class="eyebrow">${item.origin === "member" ? "PRIVATE CONTRIBUTION" : "PRIVATE SAMPLE"} · ${escape(item.state.toUpperCase().replaceAll("_", " "))}</p><h1>${escape(item.title ?? "Redacted proposal")}</h1><p class="lead">${publicationAvailable ? "This is your private source preview. Check editorial acceptance and sharing for current member-display permission. No public or external reuse license is granted." : "This is not published or licensed for public reuse."}</p>${item.workflowId ? `<p>Workflow reference: ${escape(item.workflowId)} version ${item.workflowVersion}</p>` : ""}${!referenceCurrent && editable ? '<p role="status">This workflow version is no longer current. You can read or withdraw this private proposal, but start a new version-pinned proposal before editing or submitting.</p>' : ""}${item.body ? `<h2>${item.origin === "member" ? "Original contribution" : "Sample"}</h2><p class="content-text" data-proposal-body>${escape(item.body)}</p><h2>Sources and rights notes</h2><p class="content-text">${escape(item.sources!)}</p>` : "<p>The proposal text has been removed.</p>"}${feedback ? `<section aria-label="Private requested changes"><h2>${item.state === "changes_requested" ? "Changes requested" : "Prior-cycle requested changes"}</h2><p>Private ${hostingText("local ", "")}feedback on revision ${feedback.reviewedRevision}, requested <time datetime="${feedback.requestedAt.toISOString()}">${readableTime(feedback.requestedAt)}</time>. This is not approval or qualified assessment.</p><p class="content-text" data-proposal-feedback>${escape(feedback.text)}</p><p>Only the current requested changes are retained. A later request replaces this feedback.</p></section>` : ""}${canEdit ? `<p>Saved revision ${item.revision}. Corrections stay private until you submit this exact revision.</p>${proposalEditForm(item.id, csrf, item.revision, { title: item.title!, body: item.body!, sources: item.sources! }, item.origin === "member")}` : ""}${canEdit && !canSubmit ? '<p role="status">Save a correction after the reviewed revision before resubmitting. Then confirm rights again for the corrected revision.</p>' : ""}${canSubmit ? `<form method="post" action="/contribute/${escape(item.id)}/submit">${hidden(csrf)}<input type="hidden" name="revision" value="${item.revision}"><label class="check"><input type="checkbox" name="rights_confirmed" value="yes" required><span>I created this ${item.origin === "member" ? "contribution" : "sample"} or have the rights to submit it for private moderation. No public license is granted.</span></label><p>Confirm rights now for saved revision ${item.revision}; an earlier confirmation does not cover corrected text.</p><button type="submit">${item.state === "changes_requested" ? "Resubmit to private moderation" : "Submit to private moderation"}</button></form>` : ""}${item.rightsAttestedRevision !== null && item.rightsAttestedAt !== null ? `<p>Rights confirmed for revision ${item.rightsAttestedRevision} at <time datetime="${item.rightsAttestedAt.toISOString()}">${readableTime(item.rightsAttestedAt)}</time>.</p>` : ""}${item.state === "quarantined" ? '<p role="status">This proposal is quarantined. Editing and resubmission are unavailable; you can still withdraw it.</p>' : ""}${canWithdraw ? `<form method="post" action="/contribute/${escape(item.id)}/withdraw">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Remove the proposal text and stop moderation.</span></label><button type="submit">Withdraw and redact</button></form>` : ""}${publicationAvailable ? `<p><a href="/contribute/${escape(item.id)}/publication">Inspect editorial acceptance and sharing</a></p>` : ""}<p><a href="/contribute">Your ${item.origin === "member" ? "private" : "sample"} proposals</a></p></section>`,
  );
}
type ProposalEditFields = { title: string; body: string; sources: string };
function proposalEditForm(
  id: string,
  csrf: string,
  revision: number,
  value: ProposalEditFields,
  ordinary = false,
) {
  return `<form method="post" action="/contribute/${escape(id)}/edit">${hidden(csrf)}<input type="hidden" name="revision" value="${revision}"><label for="edit-proposal-title">Title</label><input id="edit-proposal-title" name="title" maxlength="160" required value="${escape(value.title)}"><label for="edit-proposal-body">${ordinary ? "Original contribution" : "Original sample"}</label><textarea id="edit-proposal-body" name="body" maxlength="4000" required>${escape(value.body)}</textarea><label for="edit-proposal-sources">Sources and rights notes</label><textarea id="edit-proposal-sources" name="sources" maxlength="1000" required>${escape(value.sources)}</textarea><button type="submit">Save corrections</button></form>`;
}
export function proposalEditRecoveryPage(
  id: string,
  csrf: string,
  message: string,
  attempted: ProposalEditFields,
  revision?: number,
  outcomeUnknown = false,
  // WFB-LABEL (#115): the proposal's own origin when the caller could read
  // it, so the wording matches its preview page. Otherwise the site's.
  origin?: "sample" | "member",
) {
  const ordinary = origin ? origin === "member" : memberContributionsOn();
  const kind =
    origin === "member"
      ? "PRIVATE CONTRIBUTION"
      : ordinary
        ? "PRIVATE PROPOSAL"
        : "PRIVATE SAMPLE";
  const bounded = {
    title: attempted.title.slice(0, 160),
    body: attempted.body.slice(0, 4000),
    sources: attempted.sources.slice(0, 1000),
  };
  const title = outcomeUnknown
    ? "Proposal correction outcome unknown"
    : "Proposal corrections not saved";
  const status = outcomeUnknown
    ? "OUTCOME UNCONFIRMED"
    : "CORRECTIONS NOT SAVED";
  return page(
    title,
    `<section class="error-page"><p class="eyebrow">${kind} · ${status}</p><h1>${title}</h1><div class="notice" role="alert"><p>${escape(message)}</p></div>${revision !== undefined ? `<p>You were changing saved revision ${revision}. Check these fields and try again. A changed draft will require you to review the current preview first.</p>${proposalEditForm(id, csrf, revision, bounded, ordinary)}` : `<p>Copy your attempted text before opening the current preview. This page does not retry the write.</p><label for="unsaved-proposal-title">Attempted title</label><input id="unsaved-proposal-title" readonly value="${escape(bounded.title)}"><label for="unsaved-proposal-body">${ordinary ? "Attempted text" : "Attempted sample"}</label><textarea id="unsaved-proposal-body" readonly>${escape(bounded.body)}</textarea><label for="unsaved-proposal-sources">Attempted sources and rights notes</label><textarea id="unsaved-proposal-sources" readonly>${escape(bounded.sources)}</textarea>`}<p><a href="/contribute/${escape(id)}">Open the current private preview</a> to check the saved revision and submission state.</p></section>`,
  );
}
export function proposalOperationRecoveryPage(
  operation: "creation" | "withdrawal" | "moderation",
  id = "",
) {
  const href =
    operation === "moderation"
      ? "/moderate/proposals"
      : operation === "creation"
        ? "/contribute"
        : `/contribute/${encodeURIComponent(id)}`;
  return page(
    `Proposal ${operation} unconfirmed`,
    `<section class="error-page"><h1>Proposal ${operation} unconfirmed</h1><p role="alert">The operation may already have completed. Nothing is retried automatically.</p><p>${operation === "creation" ? "A draft may already exist. Inspect your private proposals before creating another; repeating creation can make a second draft." : "Inspect the current state before deciding what to do next. An unavailable item does not confirm which action occurred."}</p><p><a href="${escape(href)}">Check current private state</a></p></section>`,
  );
}
export function proposalSubmissionRecoveryPage(id: string) {
  return page(
    "Proposal submission outcome unknown",
    `<section class="error-page"><h1>Proposal submission outcome unknown</h1><p role="alert">Submission could not be confirmed. Inspect the current state and rights revision before trying again. Nothing is retried automatically.</p><p><a href="/contribute/${escape(id)}">Open the current private preview</a></p></section>`,
  );
}
export function proposalChangesRecoveryPage(
  message: string,
  attempted: string,
  outcomeUnknown = false,
) {
  return page(
    outcomeUnknown ? "Change request outcome unknown" : "Changes not requested",
    `<section class="error-page"><h1>${outcomeUnknown ? "Change request outcome unknown" : "Changes not requested"}</h1><p role="alert">${escape(message)}</p><p>Copy your attempted feedback before reopening the private moderation queue. This page does not retry the decision. A missing queue item does not confirm which action occurred.</p><label for="attempted-feedback">Attempted member-visible feedback</label><textarea id="attempted-feedback" readonly>${escape(attempted.slice(0, 1000))}</textarea><p><a href="/moderate/proposals">Open the current moderation queue</a></p></section>`,
  );
}
export function moderationPage(
  items: Proposal[],
  csrf: string,
  now: Date,
  navigation: {
    nextCursor: string | null;
    continued: boolean;
    memberContributions?: boolean;
  } = {
    nextCursor: null,
    continued: false,
  },
) {
  const entries = items
    .map(
      (item) =>
        `<li data-proposal-id="${escape(item.id)}"><strong>${escape(item.title!)}</strong> · ${escape(item.state)}${item.workflowId ? `<p>Workflow reference: ${escape(item.workflowId)} version ${item.workflowVersion}</p>` : ""}<p>Submitted: <time datetime="${item.submittedAt!.toISOString()}">${readableTime(item.submittedAt!)}</time> · Elapsed: ${((minutes) => `${minutes} minute${minutes === 1 ? "" : "s"}`)(Math.max(0, Math.floor((now.getTime() - item.submittedAt!.getTime()) / 60_000)))}</p><p>${escape(item.body!)}</p><p>Sources: ${escape(item.sources!)}</p>${item.state === "submitted" ? `<form method="post" action="/moderate/proposals/${escape(item.id)}/request-changes">${hidden(csrf)}<input type="hidden" name="revision" value="${item.revision}"><p>Reviewing submitted revision ${item.revision}.</p><label for="changes-${escape(item.id)}">Member-visible requested changes (up to 1,000 characters)</label><textarea id="changes-${escape(item.id)}" name="feedback" maxlength="1000" required></textarea><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Send these ${item.origin === "member" ? "" : "invented "}requested changes privately to the proposal owner.</span></label><button type="submit">Request changes</button></form>${navigation.memberContributions ? `<form method="post" action="/moderate/proposals/${escape(item.id)}/accept">${hidden(csrf)}<input type="hidden" name="revision" value="${item.revision}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>I reviewed this exact revision and its source and rights notes for ordinary editorial acceptance. The owner must separately choose whether to share it.</span></label><button>Accept this revision privately</button></form>` : ""}<form method="post" action="/moderate/proposals/${escape(item.id)}/quarantine">${hidden(csrf)}<button type="submit">Quarantine for review</button></form>` : ""}<form method="post" action="/moderate/proposals/${escape(item.id)}/reject">${hidden(csrf)}<button type="submit">Reject and redact</button></form></li>`,
    )
    .join("");
  const empty = items.length
    ? ""
    : navigation.nextCursor
      ? "<p>No eligible proposals remain in this page. Continue to the next page.</p>"
      : navigation.continued
        ? "<p>No later eligible proposals are currently available.</p>"
        : "<p>No submitted proposals await moderation.</p>";
  const next = navigation.nextCursor
    ? `<p>Showing up to 100 proposals. More proposals may be waiting. The next page may be empty if this was the last full page.</p><a href="/moderate/proposals?after=${escape(encodeURIComponent(navigation.nextCursor))}">Next page</a>`
    : items.length === 100 && !navigation.continued
      ? "<p>Showing the first 100 proposals. More proposals may be waiting; return to this queue to check again.</p>"
      : navigation.continued
        ? "<p>End of the current moderation worklist.</p>"
        : "";
  const back = navigation.continued
    ? '<a href="/moderate/proposals">Return to start</a>'
    : "";
  return page(
    "Private proposal moderation",
    `<section class="error-page"><p class="eyebrow">MODERATOR ONLY · NO PUBLICATION</p><h1>Private proposal moderation</h1><p class="lead">Review submitted sample text in quarantine. You can request private changes to a submitted revision, quarantine it, or reject and redact it. ${navigation.memberContributions ? "Editorial acceptance stays private; only the owner can separately share an accepted revision with members." : "New editorial acceptance and publication are unavailable."} This private worklist has no response-time promise. Elapsed age is as of page load.</p>${navigation.memberContributions ? '<p>Members are given <a href="mailto:info@deepnative.io">info@deepnative.io</a> as the contribution review contact, with no response time promised.</p>' : ""}<ul>${entries}</ul>${empty}<nav aria-label="Moderation pages">${next}${back}</nav>${navigation.continued ? "<p>This worklist can change while you browse. Return to start to check earlier submissions.</p>" : ""}</section>`,
  );
}
export function offerHypothesesPage() {
  return page(
    "Foundation access and optional coaching",
    `<section class="error-page"><p class="eyebrow">COMMON FOUNDATION · NO CHARGE</p><h1>No-charge foundation access</h1><p class="lead">Start learning, save your progress and work toward your goals. No coaching plan or payment is required. The common foundation welcomes IT, other professions and general learners.</p><p>This is initial access, not a promise of a permanent price or term. Your background and learning goals never grant staff privileges, paid-service credits or live AI allowances. Available learning spaces retain their own capacity and sharing rules.</p><p class="small">${hostingText(`Access policy: ${escape(FOUNDATION_ACCESS.policyVersion)} · `, "")}${escape(FOUNDATION_ACCESS.currency)} ${(FOUNDATION_ACCESS.priceCents / 100).toFixed(2)} for initial foundation access.</p><p><a class="button" href="/learn">Start or return to learning</a></p><h2>Optional courses and monthly coaching</h2><p>Optional courses and monthly coaching are arranged separately with course support. They are never required for foundation access and cannot be bought on this page. If you have an arrangement, find it under <a href="/account/purchases">Invoices</a> and <a href="/account/coaching">Coaching</a>.</p><details><summary>View historical coaching plans (unavailable)</summary><p>These historical prices and allowances are hypotheses, not available offers. A professional background never assigns the Professional coaching package.</p><ul>${COACHING_OFFERS.map((offer) => `<li><strong>${escape(hostingText(offer.id, `${offer.id[0]!.toUpperCase()}${offer.id.slice(1)} plan`))}</strong> · CAD ${(offer.priceCents / 100).toLocaleString("en-CA")} · ${offer.months} monthly periods · ${offer.monthly.coachMinutes} coach / ${offer.monthly.reviewMinutes} review / ${offer.monthly.supportMinutes} support minutes per period · ${hostingText(`${escape(offer.termsVersion)} · ${escape(offer.state)}`, "Not available")}</li>`).join("")}</ul><p>Planned annual prepayment does not issue future monthly credits. The pilot's internal onboarding reserve is not a purchased member allowance.</p></details><p><a href="/readiness">Service status</a></p></section>`,
  );
}
/** Names each prerequisite lesson for members; staff tools keep the record ID. */
export function withPrerequisiteTitles(
  items: ContentVersion[],
  published: ContentVersion[],
): ContentVersion[] {
  const prerequisiteTitles = new Map(
    published.map((item) => [item.id, item.title]),
  );
  return items.map((item) => ({ ...item, prerequisiteTitles }));
}
function prerequisiteDescription(
  item: ContentVersion,
  empty = "None",
  showRecordIds = false,
): string {
  if (
    item.structuredPrerequisites === null ||
    item.structuredPrerequisites === undefined
  )
    // ASSIGN-PREREQ-01: a stored "None" reads as nothing on its own.
    return item.prerequisites && !/^\s*none\s*$/i.test(item.prerequisites)
      ? item.prerequisites
      : empty;
  const spec = effectivePrerequisiteSpec(
    item.structuredPrerequisites,
    item.prerequisites,
  );
  if (!spec) return "Prerequisite unavailable";
  if (spec.all.length === 0) return empty;
  return spec.all
    .map((atom) =>
      atom.kind === "lesson"
        ? `${hostingText(
            `Lesson ${atom.id}`,
            showRecordIds
              ? `Lesson ${atom.id}`
              : item.prerequisiteTitles?.has(atom.id)
                ? `Lesson “${item.prerequisiteTitles.get(atom.id)!}”`
                : "A published lesson",
          )} version ${atom.version}: ${atom.activity}`
        : `${hostingText(`Local exercise ${atom.id}`, "Starter exercise")} version ${atom.version}: completed`,
    )
    .join("; ");
}
function assignmentSection(
  items: ContentVersion[],
  choice: AssignmentChoice | null,
  csrf: string,
) {
  const selected = items.find(
    (item) =>
      item.id === choice?.contentId && item.version === choice.contentVersion,
  );
  return `<section id="assignment-options" class="assignment-options" aria-labelledby="assignment-options-title"><p class="eyebrow">PUBLISHED SAMPLE CONTENT</p><h2 id="assignment-options-title">Choose a practice assignment</h2><p>Suggestions match your current direction and self-reported experience. ${hostingText("A completed local exercise can satisfy only the explicitly named local prerequisite;", "A completed starter exercise can satisfy only the prerequisite it names;")} it is not a skill assessment.</p>${selected ? `<p role="status">Your chosen sample: <a href="/library/${encodeURIComponent(selected.id)}">${escape(selected.title)}</a> · version ${selected.version}</p><form method="post" action="/assignments/attempts/start">${hidden(csrf)}<button type="submit">Start or return to this private attempt</button></form>` : choice ? '<p role="status">Your saved choice is no longer available for this direction or published version. Choose another sample below.</p>' : ""}<p><a href="/assignments/attempts">Your private assignment attempts</a></p>${items.length ? `<ul>${items.map((item) => `<li><strong>${escape(item.title)}</strong> · version ${item.version} · ${escape(EXPERIENCE[item.minimumExperience ?? "new"])}<p>${escape(prerequisiteDescription(item, "No prerequisite"))}</p><form method="post" action="/assignments/select">${hidden(csrf)}<input type="hidden" name="content_id" value="${escape(item.id)}"><input type="hidden" name="content_version" value="${item.version}"><button type="submit" class="secondary">Choose ${escape(item.title)}</button> <a href="/library/${encodeURIComponent(item.id)}">Read sample</a></form></li>`).join("")}</ul>` : `<p>No published assignment currently fits your goal, interests, experience and completed prerequisites. Continue with the ${hostingText("local ", "")}foundation lesson or revise your direction.</p>`}</section>`;
}
function assignmentPreparationSection(items: AssignmentReadiness[]) {
  const blocked = items.filter((item) => !item.eligible);
  if (!blocked.length) return "";
  return `<section class="assignment-options" aria-labelledby="assignment-preparation-title"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREPARATION", "PRIVATE PREPARATION")}</p><h2 id="assignment-preparation-title">Prepare a future assignment</h2><p>These published sample assignments match your current direction but are not ready to choose. Check the exact prerequisite version and your own activity before starting an attempt.</p><ul>${blocked.map((item) => `<li><strong>${escape(item.title)}</strong> · version ${item.contentVersion}<p><a href="/assignments/readiness/${encodeURIComponent(item.contentId)}?version=${item.contentVersion}">Prepare ${escape(item.title)}</a></p></li>`).join("")}</ul></section>`;
}

function readinessRequirement(item: ReadinessRequirement): string {
  if (item.kind === "unavailable")
    return "<li><strong>Unavailable</strong> · This exact prerequisite is not currently safe to use. Return later or choose another sample; earlier private activity is unchanged.</li>";
  const observed = {
    "not-started": "Not started",
    started: "Started",
    "self-assessed": "Self-assessed",
    completed: "Completed",
    unavailable: "Unavailable",
  }[item.observed];
  const required = item.required
    ? {
        started: "Start this lesson",
        "self-assessed": "Self-assess this lesson after reading",
        completed: `Complete the ${hostingText("local ", "")}foundation exercise`,
      }[item.required]
    : "Check this prerequisite";
  const label =
    item.kind === "exercise"
      ? hostingText(
          "Local clear-instructions exercise",
          "Clear instructions exercise",
        )
      : (item.title ?? "Sample lesson");
  const link =
    !item.satisfied && item.action?.kind === "lesson"
      ? `<p><a href="/library/${encodeURIComponent(item.action.contentId)}?version=${item.action.contentVersion}">Open prerequisite lesson: ${escape(label)}</a></p>`
      : !item.satisfied && item.action?.kind === "exercise"
        ? `<p><a href="/lesson">Complete the ${hostingText("local ", "")}foundation exercise</a></p>`
        : "";
  return `<li><strong>${escape(label)}</strong>${item.contentVersion === undefined ? " · version unavailable" : ` · version ${item.contentVersion}`}<p>Needed: ${required}. Your exact-version activity: <span>${observed}</span>${item.satisfied ? " · requirement met" : " · requirement not yet met"}.</p>${item.detailsLimited ? "<p>Additional prerequisite details are summarized here; this status reflects your saved activity and current eligibility check.</p>" : ""}${link}${item.requirements.length ? `<ul>${item.requirements.map(readinessRequirement).join("")}</ul>` : ""}</li>`;
}

export function assignmentReadinessPage(
  item: AssignmentReadiness,
  csrf: string,
) {
  const status = item.eligible
    ? `<p role="status">The current sample is available to choose. This is based only on the existing ${hostingText("local ", "")}prerequisite checks; it is not a skill assessment.</p><form method="post" action="/assignments/select">${hidden(csrf)}<input type="hidden" name="content_id" value="${escape(item.contentId)}"><input type="hidden" name="content_version" value="${item.contentVersion}"><button type="submit">Choose this sample assignment</button></form>`
    : '<p role="status">This sample is not yet available to choose or start. Complete an available next step, then reload this checklist.</p>';
  return page(
    `Prepare ${item.title}`,
    `<section class="assignment-options assignment-preparation"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · PRACTICE ASSIGNMENT</p><h1>Prepare ${escape(item.title)}</h1><p>Assignment version ${item.contentVersion}. Your current goal and interests match this sample. Each requirement below names an exact published version; opening this checklist records no progress.</p>${status}<h2>Prerequisite checklist</h2>${item.requirements.length ? `<ul>${item.requirements.map(readinessRequirement).join("")}</ul>` : hostingText("<p>No additional local prerequisites are named.</p>", "<p>No additional prerequisites are named.</p>")}<p>Starting a lesson and reporting its completion are separate choices. A self-report is not a formal review or proof of competence.</p><p><a href="/learn">Return to your learning path</a></p></section>`,
  );
}
export function assignmentAttemptsPage(items: AssignmentAttemptListItem[]) {
  const rows = items.map((item) => {
    const prior = item.submissionCount ?? 0;
    const state = item.submittedAt
      ? hostingText(
          "submitted locally · awaiting future review path",
          "submitted privately · no review connected",
        )
      : prior > 0
        ? item.savedAt
          ? "private revision draft saved"
          : "private revision started"
        : item.savedAt
          ? "private draft saved"
          : "started only";
    return `<li><a href="/assignments/attempts/${encodeURIComponent(item.id)}">${escape(item.title)}</a> · version ${item.contentVersion} · ${state}${prior ? ` · ${prior} private ${hostingText("local ", "")}submission${prior === 1 ? "" : "s"}` : ""}${item.currentEligible ? "" : " · no longer available for editing"}</li>`;
  });
  return page(
    "Your private assignment attempts",
    `<section class="error-page"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW · SAMPLE INFORMATION ONLY", "PRIVATE LEARNING")}</p><h1>Your private assignment attempts</h1><p>${hostingText("Starting, saving, locally submitting and revising are separate states. A local submission is not reviewed work or evidence of competence.", "Starting, saving, submitting and revising are separate states. A private submission is not reviewed work or evidence of competence.")}</p>${rows.length ? `<ul>${rows.join("")}</ul>` : "<p>No private assignment attempts yet. Choose a published sample from your learning path.</p>"}<p><a href="/learn">Return to your learning path</a></p></section>`,
  );
}
export function assignmentAttemptPage(
  item: AssignmentAttempt,
  csrf: string,
  error = "",
  unsaved?: string,
  conflict = false,
  reflectionDraft?: {
    sequence: number;
    evidence: string;
    gaps: string;
    intention: string;
    conflict?: boolean;
  },
  handoffEnabled = false,
) {
  const url = `/assignments/attempts/${encodeURIComponent(item.id)}`;
  const prior = item.submissionCount ?? 0;
  const editable = item.currentEligible && !item.submittedAt && !conflict;
  const responseView = editable
    ? `<form method="post" action="${url}/save" data-attempt-save>${hidden(csrf)}<input type="hidden" name="revision" value="${item.revision}"><label for="attempt-response">${handoffEnabled ? "Your private response" : hostingText("Private sample response", "Your private response")}</label><textarea id="attempt-response" name="response" maxlength="4000" rows="8">${escape(unsaved ?? item.response)}</textarea>${inputConfirmation(`<label class="check"><input type="checkbox" name="sample_confirmed" value="yes" required><span>${handoffEnabled ? "This response is mine to use for private learning and contains no passwords or credentials." : "I used only invented or sample information."}</span></label>`)}<button type="submit">Save private draft</button><p role="status" aria-live="polite" hidden>Saving private draft… Please wait; the result is not confirmed.</p></form>`
    : unsaved !== undefined
      ? `<label for="unsaved-attempt-response">Unsaved response to copy</label><textarea id="unsaved-attempt-response" rows="8" readonly>${escape(unsaved)}</textarea>`
      : `<pre class="content-text">${escape(item.response)}</pre>`;
  const history = item.submissions ?? [];
  const reflectionFields = (
    sequence: number,
    evidence: string,
    gaps: string,
    intention: string,
  ) =>
    `<label for="reflection-evidence-${sequence}">Evidence I can point to</label><textarea id="reflection-evidence-${sequence}" name="evidence" maxlength="1000" rows="3">${escape(evidence)}</textarea><label for="reflection-gaps-${sequence}">Gaps or uncertainty</label><textarea id="reflection-gaps-${sequence}" name="gaps" maxlength="1000" rows="3">${escape(gaps)}</textarea><label for="reflection-intention-${sequence}">What I will change</label><textarea id="reflection-intention-${sequence}" name="intention" maxlength="1000" rows="3">${escape(intention)}</textarea>`;
  const reflectionView = (entry: AssignmentSubmission) => {
    const saved = entry.reflection;
    const deleted = !saved && (entry.reflectionRevision ?? 0) > 0;
    const draft =
      reflectionDraft?.sequence === entry.sequence
        ? reflectionDraft
        : undefined;
    const base = `${url}/reflections/${entry.sequence}`;
    if (deleted)
      return "<p>This private reflection was deleted. Its text is no longer retained.</p>";
    if (draft?.conflict)
      return `<p role="alert">This reflection was not saved. Copy your attempted text and reload the current version before trying again.</p>${reflectionFields(entry.sequence, draft.evidence, draft.gaps, draft.intention)}`;
    const fields = draft ?? saved ?? { evidence: "", gaps: "", intention: "" };
    return `<form method="post" action="${base}/save">${hidden(csrf)}<input type="hidden" name="reflection_revision" value="${entry.reflectionRevision ?? 0}">${reflectionFields(entry.sequence, fields.evidence, fields.gaps, fields.intention)}${inputConfirmation('<label class="check"><input type="checkbox" name="sample_confirmed" value="yes" required><span>This self-reflection contains only invented or sample information.</span></label>')}<button type="submit">Save private reflection for submission ${entry.sequence}</button></form>${saved ? `<form method="post" action="${base}/delete">${hidden(csrf)}<input type="hidden" name="reflection_revision" value="${entry.reflectionRevision ?? 0}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Delete this reflection without deleting submission ${entry.sequence}</span></label><button class="secondary" type="submit">Delete reflection ${entry.sequence}</button></form>` : ""}`;
  };
  const compareLink =
    history.length >= 2
      ? `<p><a href="${url}/compare?from=${history[0]!.sequence}&amp;to=${history.at(-1)!.sequence}">Compare private submissions</a></p>`
      : "";
  const historyTitle = handoffEnabled
    ? "Private submission history"
    : hostingText(
        "Private local submission history",
        "Private submission history",
      );
  const historyView = history.length
    ? `<section aria-label="${historyTitle}"><h2>${historyTitle}</h2><ol>${history.map((entry) => `<li id="submission-${entry.sequence}"><strong>Submission ${entry.sequence}</strong> · ${timeTag(entry.submittedAt)}<pre class="content-text">${escape(entry.response)}</pre>${handoffEnabled && item.rubric ? `<p><a href="${url}/handoff?sequence=${entry.sequence}">Prepare feedback for submission ${entry.sequence}</a></p>` : ""}<section aria-label="Reflection for submission ${entry.sequence}"><h3>Private self-reflection for submission ${entry.sequence}</h3><p>SELF-REPORTED · SIMULATED · UNREVIEWED. This note does not assess your work or go to a reviewer.</p>${entry.reflection?.intention && entry.sequence === prior && !item.submittedAt ? `<p>Earlier revision intention beside this draft: ${escape(entry.reflection.intention)}</p>` : ""}${reflectionView(entry)}</section><p><a href="${url}/portfolio/${entry.sequence}" download>Download simulated portfolio statement for submission ${entry.sequence}</a></p></li>`).join("")}</ol>${compareLink}<p>These submitted versions and their portfolio statements are simulated, self-authored and unreviewed. Downloads contain only the selected immutable submission; they are not credentials or formal assessments. Deleting this attempt deletes every stored version; it cannot erase files you already downloaded.</p></section>`
    : "";
  const revisionAction =
    item.currentEligible && item.submittedAt && prior < 10 && !conflict
      ? `<form method="post" action="${url}/revise">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Start a new private revision; keep my earlier submitted response unchanged.</span></label><button type="submit">Revise privately</button></form>`
      : prior >= 10 && item.submittedAt
        ? `<p>${hostingText("The ten-submission local preview limit is reached.", "The ten-submission limit is reached.")} Your earlier submissions remain private and readable.</p>`
        : "";
  return page(
    "Private assignment attempt",
    `<section class="error-page"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · NO FORMAL REVIEW</p><h1>${escape(item.title)}</h1><p>${hostingText(`Assignment ${escape(item.contentId)} · `, "")}Assignment version ${item.contentVersion} · goal when started: ${escape(item.goalAtStart)} · ${item.submittedAt ? (handoffEnabled ? "submitted privately" : hostingText("submitted locally", "submitted privately")) : prior > 0 ? (item.savedAt ? "private revision draft saved" : "private revision started") : item.savedAt ? "private draft saved" : "started only"}</p><p>This attempt stays pinned to its original assignment and rubric version. ${handoffEnabled ? "Submitting records your saved response. Choose a submitted version below to prepare a private feedback copy; no reviewer receives it automatically." : `Submitting only records your own saved ${hostingText("sample response", "response")}; it does not send it to a reviewer or assess your skill.`}</p>${item.brief ? `<section aria-label="Assignment brief"><h2>Assignment brief</h2><p>From the exact assignment version this attempt keeps.</p><pre class="content-text">${escape(item.brief)}</pre></section>` : ""}<section aria-label="Original assignment rubric"><h2>Original rubric</h2>${item.rubric ? `<p>Original rubric version ${item.rubricVersion}</p><pre class="content-text">${escape(item.rubric)}</pre>` : "<p>No rubric was retained for this assignment version. No criteria are inferred.</p>"}</section>${error ? `<div class="notice" role="alert"><p>${escape(error)}</p></div>` : ""}${!item.currentEligible && !item.submittedAt ? "<p>The assignment or your current direction changed. Your earlier work remains private and readable, but this version cannot be edited. Choose an available sample to start again.</p>" : ""}<h2>Your response</h2>${responseView}${conflict ? `<p>${unsaved !== undefined ? "Copy your unsaved text before reloading the saved attempt to reconcile it." : "Reload this attempt to check the current saved state before trying again."}</p>` : ""}${item.currentEligible && item.savedAt && !item.submittedAt && !conflict ? `<form method="post" action="${url}/submit">${hidden(csrf)}<input type="hidden" name="revision" value="${item.revision}"><input type="hidden" name="response_snapshot" value="${escape(item.response)}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>${handoffEnabled ? "Save this exact submitted version. I will choose whether to request feedback separately." : hostingText("Submit this saved version locally; no human review is connected.", "Submit this saved version privately; no human review is connected.")}</span></label><button type="submit">${handoffEnabled ? "Submit saved version" : hostingText("Submit saved version locally", "Submit saved version")}</button></form>` : ""}${revisionAction}${historyView}<form method="post" action="${url}/delete">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Delete this private attempt and all its submissions${handoffEnabled ? ", linked copies and feedback" : ""}</span></label><button class="secondary" type="submit">Delete attempt</button></form><p><a href="/assignments/attempts">All private attempts</a> · <a href="/learn">Your learning path</a></p></section>${editable ? '<script type="module" src="/assets/attempt-save.js"></script>' : ""}`,
  );
}
export function assignmentPortfolioStatement(
  item: AssignmentAttempt,
  entry: AssignmentSubmission,
) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Simulated portfolio statement</title></head><body><main><h1>Simulated portfolio statement</h1><p><strong>SIMULATED · SELF-AUTHORED · UNREVIEWED</strong></p><p>Private ${hostingText("local ", "")}learning sample. This is not a credential, qualification, expert assessment or paid review. No reviewer has assessed this response.</p><h2>${escape(item.title)}</h2><p>Assignment: ${escape(item.contentId)} · assignment version ${item.contentVersion}</p><p>Attempt: ${escape(item.id)} · submission ${entry.sequence}</p><p>${hostingText("Submitted locally", "Submitted")}: ${escape(entry.submittedAt)}</p><h2>${hostingText("Self-authored sample response", "Your response")}</h2><pre style="white-space:pre-wrap;overflow-wrap:anywhere"><span>${escape(entry.response).replace(/\r/g, "&#13;")}</span></pre><p>This file contains one immutable submitted snapshot, not a current draft. Keep it private. Deleting the source attempt cannot erase a downloaded copy.</p></main></body></html>`;
}

export function assignmentComparisonPage(
  item: AssignmentAttempt,
  from: number,
  to: number,
  comparison: ReturnType<typeof compareResponses>,
) {
  // HTML input-stream newline normalization would otherwise change CR/CRLF
  // snapshot text before a learner can copy it from the rendered page.
  const exactText = (value: string) => escape(value).replace(/\r/g, "&#13;");
  const base = `/assignments/attempts/${encodeURIComponent(item.id)}`;
  const submissions = item.submissions!;
  const first = submissions.find((entry) => entry.sequence === from)!;
  const second = submissions.find((entry) => entry.sequence === to)!;
  const options = (selected: number) =>
    submissions
      .map(
        (entry) =>
          `<option value="${entry.sequence}"${entry.sequence === selected ? " selected" : ""}>Submission ${entry.sequence} · ${readableTime(entry.submittedAt)}</option>`,
      )
      .join("");
  const changes =
    comparison.kind === "identical"
      ? "<p>No text changed between these two submissions.</p>"
      : `<p>${comparison.kind === "sections" ? "Section comparison: the long responses are shown in full below, while the changed middle is grouped into removed and added sections." : "Line comparison: unchanged, removed and added lines are labelled below."}</p><ol>${comparison.changes.map((change) => `<li><strong>${change.kind === "unchanged" ? "Unchanged" : change.kind === "removed" ? "Removed" : "Added"}</strong><pre class="content-text"><span>${exactText(change.text)}</span></pre></li>`).join("")}</ol>`;
  return page(
    "Compare private submissions",
    `<section class="error-page"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · NO FORMAL REVIEW</p><h1>Compare private submissions</h1><p>${escape(item.title)} · assignment version ${item.contentVersion}. These are your immutable, unreviewed ${hostingText("synthetic ", "")}submissions. This comparison does not assess your work.</p><form method="get" action="${base}/compare"><fieldset><legend>Choose two submitted versions</legend><label for="compare-from">From submission</label><select id="compare-from" name="from" required>${options(from)}</select><label for="compare-to">To submission</label><select id="compare-to" name="to" required>${options(to)}</select></fieldset><button type="submit">Compare submissions</button></form><section aria-label="Text changes"><h2>Text changes</h2>${changes}</section><section aria-label="Original submissions"><h2>Original submissions</h2><h3>From submission ${first.sequence} · ${timeTag(first.submittedAt)}</h3><pre class="content-text"><span>${exactText(first.response)}</span></pre><h3>To submission ${second.sequence} · ${timeTag(second.submittedAt)}</h3><pre class="content-text"><span>${exactText(second.response)}</span></pre></section><p><a href="${base}">Return to this private attempt</a></p></section>`,
  );
}
export function assignmentWriteRecoveryPage(
  title: string,
  message: string,
  response: string,
  id: string,
) {
  return page(
    title,
    `<section class="error-page"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · WRITE NOT CONFIRMED</p><h1>${escape(title)}</h1><div class="notice" role="alert"><p>${escape(message)}</p></div>${response ? `<label for="unsaved-attempt-response">Response to copy before leaving this page</label><textarea id="unsaved-attempt-response" rows="8" readonly>${escape(response)}</textarea>` : ""}<p><a href="/assignments/attempts/${encodeURIComponent(id)}">Reload this attempt</a> to check the saved version and submission state before trying again. This page does not send another write.</p><p><a href="/">Start a fresh preview session</a> if yours ended.</p></section>`,
  );
}
export function assignmentReflectionRecoveryPage(
  title: string,
  message: string,
  id: string,
  values: { evidence: string; gaps: string; intention: string },
) {
  return page(
    title,
    `<section class="error-page"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · REFLECTION NOT CONFIRMED</p><h1>${escape(title)}</h1><div class="notice" role="alert"><p>${escape(message)}</p></div><p>Copy your attempted self-reflection before leaving this page. No new write is sent by reloading.</p><label for="copy-evidence">Evidence I can point to, to copy</label><textarea id="copy-evidence" rows="3" readonly>${escape(values.evidence)}</textarea><label for="copy-gaps">Gaps or uncertainty, to copy</label><textarea id="copy-gaps" rows="3" readonly>${escape(values.gaps)}</textarea><label for="copy-intention">What I will change, to copy</label><textarea id="copy-intention" rows="3" readonly>${escape(values.intention)}</textarea><p><a href="/assignments/attempts/${encodeURIComponent(id)}">Inspect the current saved attempt</a> before retrying.</p><p><a href="/">Start a fresh preview session</a> if yours ended.</p></section>`,
  );
}
function milestoneFields(prefix: string, value?: MilestoneInput) {
  return `<label for="${prefix}-goal">Learning or project goal</label><input type="text" id="${prefix}-goal" name="goal_title" maxlength="160" required value="${escape(value?.goalTitle ?? "")}"><label for="${prefix}-milestone">Practical milestone</label><input type="text" id="${prefix}-milestone" name="milestone_title" maxlength="160" required value="${escape(value?.milestoneTitle ?? "")}"><label for="${prefix}-evidence">${hostingText("Evidence note (sample information only)", "Evidence note")}</label><textarea id="${prefix}-evidence" name="evidence_note" maxlength="1000">${escape(value?.evidenceNote ?? "")}</textarea><label for="${prefix}-next">Next action</label><textarea id="${prefix}-next" name="next_action" maxlength="500" required>${escape(value?.nextAction ?? "")}</textarea><div class="milestone-reminder"><label for="${prefix}-date">Local reminder date (optional)</label><input id="${prefix}-date" name="reminder_date" type="date" value="${escape(value?.reminderDate ?? "")}"><label for="${prefix}-time">Local reminder time (optional)</label><input id="${prefix}-time" name="reminder_time" type="time" value="${escape(value?.reminderTime ?? "")}"></div><label class="check"><input type="checkbox" name="complete" value="yes" ${value?.selfReportedComplete ? "checked" : ""}><span>Mark this milestone complete based on my own evidence note (self-reported)</span></label>${inputConfirmation('<label class="check"><input type="checkbox" name="sample_only" value="yes" required><span>I used only invented or sample information and understand this stays private in the local preview.</span></label>')}`;
}
export function milestonesPage(
  member: Learner,
  items: Milestone[],
  csrf: string,
  errors: string[] = [],
  draft?: MilestoneInput,
  editId?: string,
) {
  return page(
    "Your goals and milestones",
    `<section class="error-page milestone-page"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · NO OUTBOUND REMINDERS</p><h1>Your goals and milestones</h1><p class="lead">Record one practical step at a time. Evidence and completion here are your own notes, not a verified credential or commercial result.</p><p>Local reminder time zone: <strong>${escape(member.timezone ?? "Not set")}</strong>. A date and time only appear here; no email, device notification or appointment is sent. Saving an edited reminder uses your current profile time zone. <a href="/account#timezone">Change your time zone in your learning profile</a>.</p>${notice(errors)}<h2>Saved milestones</h2>${
      items.length
        ? `<ul class="milestone-list">${items
            .map((item) => {
              const value = item.id === editId ? (draft ?? item) : item;
              const url = `/milestones/${encodeURIComponent(item.id)}`;
              return `<li><h3>${escape(item.milestoneTitle)}</h3><p>Goal: ${escape(item.goalTitle)}</p><p>Status: ${item.selfReportedComplete ? "complete · self-reported" : "planned or in progress"}</p><p>Evidence note: ${escape(item.evidenceNote || "None yet")}</p><p>Next action: ${escape(item.nextAction)}</p>${item.reminderDate ? `<p>Local reminder: ${readableDay(item.reminderDate)} at ${escape(item.reminderTime!)} (${escape(item.reminderTimezone!)}) · shown here only</p>` : ""}<details ${item.id === editId ? "open" : ""}><summary>Edit this milestone</summary><form method="post" action="${url}/update">${hidden(csrf)}<input type="hidden" name="version" value="${item.version}">${milestoneFields(`edit-${item.id}`, value)}<button type="submit">Save changes</button></form></details><form method="post" action="${url}/delete">${hidden(csrf)}<input type="hidden" name="version" value="${item.version}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Delete this private milestone and its note</span></label><button class="secondary" type="submit">Delete milestone</button></form></li>`;
            })
            .join("")}</ul>`
        : "<p>No milestones yet. Start with one useful action below.</p>"
    }<h2>Plan a private milestone</h2><form method="post" action="/milestones">${hidden(csrf)}${milestoneFields("new-milestone", editId ? undefined : draft)}<button type="submit">Save private milestone</button></form><p><a href="/learn">Return to learning</a></p></section>`,
  );
}
function careerEntryFields(prefix: string, value?: CareerEntryInput) {
  const kinds = {
    career: "Career goal",
    opportunity: "Opportunity",
    contract: "Contract or renewal",
  };
  return `<label for="${prefix}-kind">Planning kind</label><select id="${prefix}-kind" name="kind" required>${Object.entries(
    kinds,
  )
    .map(
      ([key, label]) =>
        `<option value="${key}" ${value?.kind === key ? "selected" : ""}>${label}</option>`,
    )
    .join(
      "",
    )}</select><label for="${prefix}-title">Private title</label><input id="${prefix}-title" name="title" maxlength="160" required value="${escape(value?.title ?? "")}"><label for="${prefix}-note">${hostingText("Private note (sample information only)", "Private note")}</label><textarea id="${prefix}-note" name="note" maxlength="1000">${escape(value?.note ?? "")}</textarea><label for="${prefix}-next">Next action</label><textarea id="${prefix}-next" name="next_action" maxlength="500" required>${escape(value?.nextAction ?? "")}</textarea><label for="${prefix}-outcome">Self-reported outcome (optional)</label><textarea id="${prefix}-outcome" name="self_reported_outcome" maxlength="500">${escape(value?.selfReportedOutcome ?? "")}</textarea>${inputConfirmation('<label class="check"><input type="checkbox" name="sample_only" value="yes" required><span>I used only invented or sample information.</span></label>')}`;
}
function careerDraftFields(prefix: string, value?: CareerDraftInput) {
  const kinds = {
    professional: "Professional note",
    proposal: "Proposal",
    renewal: "Renewal",
  };
  return `<label for="${prefix}-kind">Draft kind</label><select id="${prefix}-kind" name="kind" required>${Object.entries(
    kinds,
  )
    .map(
      ([key, label]) =>
        `<option value="${key}" ${value?.kind === key ? "selected" : ""}>${label}</option>`,
    )
    .join(
      "",
    )}</select><label for="${prefix}-title">Draft title</label><input id="${prefix}-title" name="title" maxlength="160" required value="${escape(value?.title ?? "")}"><label for="${prefix}-body">Private draft text</label><textarea id="${prefix}-body" name="body" maxlength="4000" required>${escape(value?.body ?? "")}</textarea>${inputConfirmation('<label class="check"><input type="checkbox" name="sample_only" value="yes" required><span>I used only invented or sample information. This draft remains unsent.</span></label>')}`;
}
export function careerPage(
  snapshot: CareerSnapshot,
  csrf: string,
  errors: string[] = [],
  draft: {
    entry?: CareerEntryInput;
    professional?: CareerDraftInput;
    editEntryId?: string;
    editDraftId?: string;
  } = {},
) {
  const intro = `<p class="eyebrow">OPTIONAL ${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · NO OUTREACH</p><h1>Career and professional planning</h1><p class="lead">This path is optional. Ordinary learning and projects do not need a client, contract or job title. ${hostingText("Use invented information only.", "This draft stays with you and is never sent from here.")}</p>${notice(errors)}`;
  if (!snapshot.enabled)
    return page(
      "Optional career planning",
      `<section class="error-page career-page">${intro}<p>Career, opportunity and contract records are off. You can choose this path without changing your learning goals or milestones.</p><form method="post" action="/career/enable">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Turn on optional private career planning</span></label><button type="submit">Turn on career planning</button></form><p><a href="/learn">Return to learning</a></p></section>`,
    );
  const entries = snapshot.entries
    .map((item) => {
      const url = `/career/entries/${encodeURIComponent(item.id)}`;
      return `<li><h3>${escape(item.title)}</h3><p>${escape(item.kind)} · private</p><p>Note: ${escape(item.note || "None yet")}</p><p>Next action: ${escape(item.nextAction)}</p><p>Outcome: ${item.selfReportedOutcome ? `${escape(item.selfReportedOutcome)} · self-reported, not verified` : "None reported"}</p><details ${item.id === draft.editEntryId ? "open" : ""}><summary>Edit this planning record</summary><form method="post" action="${url}/update">${hidden(csrf)}<input type="hidden" name="version" value="${item.version}">${careerEntryFields(`entry-${item.id}`, item.id === draft.editEntryId ? draft.entry : item)}<button type="submit">Save planning record</button></form></details><form method="post" action="${url}/delete">${hidden(csrf)}<input type="hidden" name="version" value="${item.version}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Delete this planning record</span></label><button class="secondary" type="submit">Delete planning record</button></form></li>`;
    })
    .join("");
  const drafts = snapshot.drafts
    .map((item) => {
      const url = `/career/drafts/${encodeURIComponent(item.id)}`;
      return `<li><h3>${escape(item.title)}</h3><p>${escape(item.kind)} · ${item.approved ? "member approved" : "unapproved"} · unsent</p><p>${escape(item.body)}</p><details ${item.id === draft.editDraftId ? "open" : ""}><summary>Edit this private draft</summary><form method="post" action="${url}/update">${hidden(csrf)}<input type="hidden" name="version" value="${item.version}">${careerDraftFields(`draft-${item.id}`, item.id === draft.editDraftId ? draft.professional : item)}<button type="submit">Save draft changes</button></form></details><form method="post" action="${url}/${item.approved ? "revoke" : "approve"}">${hidden(csrf)}<input type="hidden" name="version" value="${item.version}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>${item.approved ? "Withdraw approval for this draft" : "Approve this exact private draft version; it remains unsent"}</span></label><button type="submit">${item.approved ? "Withdraw approval" : "Approve private draft"}</button></form><form method="post" action="${url}/delete">${hidden(csrf)}<input type="hidden" name="version" value="${item.version}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Delete this private draft</span></label><button class="secondary" type="submit">Delete private draft</button></form></li>`;
    })
    .join("");
  return page(
    "Optional career planning",
    `<section class="error-page career-page">${intro}<p>Everything here stays private and unsent. Approval marks one saved draft version for your own planning; editing resets it. Outcomes are your own reports, not verified employment or income.</p><h2>Career, opportunity and contract plans</h2>${entries ? `<ul class="career-list">${entries}</ul>` : "<p>No optional planning records yet.</p>"}<h3>Add a planning record</h3><form method="post" action="/career/entries">${hidden(csrf)}${careerEntryFields("new-entry", draft.editEntryId ? undefined : draft.entry)}<button type="submit">Save planning record</button></form><h2>Private professional drafts</h2>${drafts ? `<ul class="career-list">${drafts}</ul>` : "<p>No private professional drafts yet.</p>"}<h3>Add an unsent draft</h3><form method="post" action="/career/drafts">${hidden(csrf)}${careerDraftFields("new-draft", draft.editDraftId ? undefined : draft.professional)}<button type="submit">Save unsent draft</button></form><h2>Leave this optional path</h2><form method="post" action="/career/disable">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Delete all optional career records and drafts; keep my learning milestones</span></label><button class="secondary" type="submit">Turn off and delete career planning</button></form><p><a href="/learn">Return to learning</a></p></section>`,
  );
}
/** SIGNUP-01: the email and password that sign this new account in. */
function signupFields(
  email: string,
  errors: { field: string }[],
  country = "",
) {
  const invalid = (field: string) =>
    errors.some((error) => error.field === field) ? ' aria-invalid="true"' : "";
  const option = (value: string, label: string) =>
    `<option value="${value}"${country === value ? " selected" : ""}>${label}</option>`;
  // #12 D02: asked first, and checked before anything is looked up or saved.
  const countries = `<label for="signup_country">Country where you live</label><select id="signup_country" name="signup_country" required aria-describedby="signup_country_rule"${invalid("signup_country")}>${option("", "Choose a country")}${CUSTOMER_COUNTRIES.map((item) => option(item.code, item.name)).join("")}${option("other", "Another country")}</select><p id="signup_country_rule" class="small">${escape(OPERATOR_STATEMENT)} ${demoSiteOn() ? '<a href="/terms">Terms and privacy for this demo</a> (not legally reviewed).' : '<a href="/terms">Terms and privacy</a>.'}</p>`;
  return `<fieldset class="signup-fields"><legend>Create your account</legend><p class="small">Your email is your username. You are signed in as soon as you press Start my learning path, and you can sign in with your password from then on. We send a link to verify the email in the background.</p>${countries}<label for="signup_email">Email address</label><input id="signup_email" name="signup_email" type="email" autocomplete="username" maxlength="254" required value="${escape(email)}"${invalid("signup_email")}><label for="signup_password">Password</label><input id="signup_password" name="signup_password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required aria-describedby="signup_password_rule"${invalid("signup_password")}><p id="signup_password_rule" class="small">12 to 128 characters. A short phrase is easiest to remember.</p></fieldset>`;
}
export function welcome(
  csrf: string,
  error: string[] = [],
  onboardingState?: ProfileStartResult,
  emailRecovery = false,
  signup?: { email: string; country?: string },
  landing?: LandingNotice,
) {
  return page(
    onboardingState?.errors.length
      ? "Error in your onboarding"
      : "A practical start with AI",
    `<div class="welcome-page">${landingNotice(landing)}
      <section class="landing-hero" aria-labelledby="landing-title">
        <div class="landing-intro"><h1 id="landing-title">Make AI useful.<br><em>One small win</em><br>at a time.</h1><p class="lead">Learn a little. Try it for yourself. Turn a new idea into something you can use in everyday life or at work.</p><a class="button landing-start" href="#your-path">Start my learning path</a><p class="landing-access">No coding required. No-charge foundation access.<br><a href="/readiness/offers">View access details</a>${emailRecovery ? ' · Already started? <a href="/email/sign-in">Sign in</a>' : ""}</p></div>
        <section class="landing-example" aria-labelledby="example-title"><h2 id="example-title">Your first small win.<br>A clearer instruction.</h2><p class="example-source">The note: “Book swap. Saturday, 10 am. Community room. Bring one book.”</p><p class="example-question">You need a short invitation. Which instruction gives AI enough to work with?</p><div class="example-answers">
          <details name="landing-example"><summary><span class="answer-letter" aria-hidden="true">A</span><span>“Write a great invitation to our event.”</span></summary><div class="landing-feedback"><strong>Give it something concrete.</strong><p>“Great” leaves the details open. Include the note and ask for a short invitation, so AI has the time, place and what to bring.</p></div></details>
          <details name="landing-example"><summary><span class="answer-letter" aria-hidden="true">B</span><span>“Using this note, write a two-sentence invitation. Keep the time, place and what to bring. Add no new facts.”</span></summary><div class="landing-feedback"><strong>That's a useful starting point.</strong><p>You supplied a source, a clear task and a boundary. Next, check that the answer keeps all three details and invents nothing.</p></div></details>
        </div><p class="example-caption">Choose an answer to see why. Sample exercise. Nothing is saved.</p></section>
      </section>
      <ol class="landing-path" aria-label="How your learning path works"><li><span class="path-number" aria-hidden="true">1</span><div><h2>Learn one idea</h2><p>Start with a clear, useful example.</p></div></li><li><span class="path-number" aria-hidden="true">2</span><div><h2>Try a decision</h2><p>Make a choice. See the reasoning.</p></div></li><li><span class="path-number" aria-hidden="true">3</span><div><h2>Apply it yourself</h2><p>Build an answer and keep your work.</p></div></li></ol>
      <section id="your-path" class="onboard" aria-labelledby="onboard-title"><div><h2 id="onboard-title">A starting point<br>that feels like you.</h2><p>Exploring AI, applying it at work or building something new? Choose where you are and where you'd like to go.</p><p>Your profile and learning work stay private unless you choose to share. ${hostingText("Features labelled as simulations still require invented inputs.", "Features labelled as simulations use no live AI.")}</p><p class="small">${hostingText("Your work stays on this computer.", "Your learning work is stored on this Azure-hosted service.")} This browser stays signed in for up to 30 days. ${emailRecovery ? (signup ? "Use the email you sign up with to return to your saved learning from another browser or device. If you already have an account, choose Sign in." : "After starting, link and verify an email on My account before you clear cookies or change devices. If you already verified a linked email, choose Sign in to return to your saved learning.") : "Email recovery is unavailable here. Clearing this browser’s cookie loses access to saved work."} Use ${hostingText("Delete this preview", "Delete my account")} to remove your saved work.</p></div><form method="post" action="/start">${hidden(csrf)}${onboardingState?.errors.length ? profileErrorSummary(onboardingState, "Fix your starting choices") : notice(error)}${profileFields(undefined, onboardingState?.attempted, onboardingState?.errors, true)}${signup ? signupFields(signup.email, onboardingState?.errors ?? [], signup.country) : ""}<button type="submit">Start my learning path</button></form></section>
    </div>`,
  );
}
function usefulnessAction(
  item: ActivityItem,
  reports: UsefulnessReport[],
  csrf: string,
) {
  if (!item.contentId) return "";
  const report = reports.find(
    (entry) =>
      entry.contentId === item.contentId &&
      entry.contentVersion === item.version,
  );
  if (!item.reportable && !report) return "";
  const action = `/library/${encodeURIComponent(item.contentId)}/usefulness`;
  const common = `${hidden(csrf)}<input type="hidden" name="content_version" value="${item.version}"><input type="hidden" name="revision" value="${report?.revision ?? 0}">`;
  return `<section aria-label="Private lesson usefulness"><h3>Was this sample lesson helpful for your next practical step?</h3><p>This is your own report about usefulness, not a skill test or a reviewed outcome. It stays private in ${hostingText("this local preview", "this Azure-hosted service")}.</p>${report ? `<p role="status">Your current answer: ${report.choice === "helpful" ? "Helpful for my next step" : "Not helpful yet"} · updated ${timeTag(report.updatedAt)}.</p>` : ""}${item.reportable ? `<form method="post" action="${action}">${common}<label for="usefulness-${escape(item.contentId)}-${item.version}">Your answer</label><select id="usefulness-${escape(item.contentId)}-${item.version}" name="choice" required><option value="">Choose an answer</option><option value="helpful"${report?.choice === "helpful" ? " selected" : ""}>Helpful for my next step</option><option value="not_yet"${report?.choice === "not_yet" ? " selected" : ""}>Not helpful yet</option></select><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>${hostingText("This is my own response about sample learning, with no private client information.", "This is my own response about this lesson.")}</span></label><button type="submit" name="intent" value="save">${report ? "Correct my usefulness answer" : "Save my usefulness answer"}</button></form>` : "<p>This historical version cannot receive a new or corrected answer.</p>"}${report ? `<form method="post" action="${action}">${common}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Withdraw this private answer</span></label><button class="secondary" type="submit" name="intent" value="withdraw">Withdraw my usefulness answer</button></form>` : ""}</section>`;
}
const privatePracticeReturn = () =>
  `<section class="learning-plan" aria-label="Saved private practice"><h2>Return to your practice</h2><p>Revisit your own saved conversations and one-note responses, including earlier goals and source versions.</p><p><a class="button secondary" href="/practice-sessions">Saved practice sessions</a> <a class="button secondary" href="/practice">Saved practice notes</a></p><p>${hostingText("Local sample practice only.", "Simulated practice with no live AI.")} Opening history creates no practice or completion record. Comparisons are simulated, not live AI or qualified assessment.</p></section>`;

export function privateProgressPage(
  items: ActivityItem[],
  reports: UsefulnessReport[] = [],
  csrf = "",
) {
  return page(
    "Your private learning activity",
    `<section class="error-page learning-portal"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW · SYNTHETIC WORK", "PRIVATE LEARNING")}</p><h1>Your private learning activity</h1><p>Opening a lesson, saving a draft, reporting completion and submitting an assignment are different actions. None is a qualified assessment or proof of skill.</p>${privatePracticeReturn()}${
      items.length
        ? `<ol>${items
            .map(
              (item) =>
                `<li><h2>${escape(item.title)}</h2><p>${escape(item.kind)} · version ${item.version} · ${escape(item.state)}${item.submittedAt ? ` · ${timeTag(item.submittedAt)}` : ""}</p><p>${escape(item.availability)}</p>${item.href ? `<a href="${escape(item.href)}">Open this private activity</a>` : "<span>No current content link for this version.</span>"}${usefulnessAction(item, reports, csrf)}</li>`,
            )
            .join("")}</ol>`
        : hostingText(
            '<p>No learning activity has been saved in this preview yet. <a href="/learn">Open your starter plan</a> to begin with a sample lesson.</p>',
            '<p>No learning activity has been saved yet. <a href="/learn">Open your starter plan</a> to begin.</p>',
          )
    }<p><a href="/learn">Return to your learning path</a></p></section>`,
  );
}
function profileErrorSummary(
  edit: ProfileEditResult,
  heading = "Fix your profile before saving",
) {
  return `<div class="notice" role="alert"><h3>${escape(heading)}</h3><p>Your changes were not saved. Correct the marked fields, then save again.</p><ul>${edit.errors.map((error) => `<li><a href="#${error.field}">${escape(error.message)}</a></li>`).join("")}</ul></div>`;
}
/** FOLD-02 (#846): what the billing form on My account starts from. */
export interface AccountBilling {
  profile: BillingProfile;
  outcome?: keyof typeof BILLING_OUTCOMES;
}
const BILLING_OUTCOMES = {
  saved: "Billing details saved.",
  // #903 REQBILL-01: the company name and invoice email are required.
  invalid:
    "Billing details not saved. Enter a recipient name, a company name and a valid invoice email. A company name is one line of up to 200 characters.",
  conflict:
    "Billing details not saved because they changed in another window. Check the details below, then save again.",
};
export function billingOutcome(
  value: unknown,
): keyof typeof BILLING_OUTCOMES | undefined {
  return typeof value === "string" && Object.hasOwn(BILLING_OUTCOMES, value)
    ? (value as keyof typeof BILLING_OUTCOMES)
    : undefined;
}
function billingSection(billing: AccountBilling, csrf: string) {
  const { profile, outcome } = billing;
  const message = outcome
    ? `<p class="notice" role="${outcome === "saved" ? "status" : "alert"}">${BILLING_OUTCOMES[outcome]}</p>`
    : "";
  return `<section class="account-billing" id="billing"><h2>Billing details</h2>${message}<p>Shown on your invoices.</p><form method="post" action="/account/billing">${hidden(csrf)}<input type="hidden" name="revision" value="${profile.revision}"><label for="billing_name">Invoice recipient name</label><input type="text" id="billing_name" name="name" autocomplete="name" maxlength="200" value="${escape(profile.name)}" required><label for="billing_company">Company name</label><input type="text" id="billing_company" name="company" autocomplete="organization" maxlength="200" value="${escape(profile.company ?? "")}" required><label for="billing_email">Invoice email</label><input type="email" id="billing_email" name="email" autocomplete="email" maxlength="254" value="${escape(profile.email)}" required aria-describedby="billing-email-help"><p id="billing-email-help" class="small">${profile.revision ? "" : "This starts as your sign-in email; change it if your invoices should go to another address. "}You need a company name and invoice email to request a coaching invoice. Never enter card or bank details.</p><button type="submit">Save billing details</button></form><p><a href="/account/purchases">Invoices</a></p></section>`;
}
export function accountPage(
  learner: Learner,
  csrf: string,
  emailStatus: "linked" | "unlinked" | "unavailable",
  passwordSet = false,
  sharingPage = false,
  extra: {
    billing?: AccountBilling;
    profileState?: ProfileEditResult;
    /** #916: link Agent access when agent keys are configured. */
    agentKeys?: boolean;
  } = {},
) {
  // ACCOUNT-01: one sentence and plain links for how this person signs in.
  const recovery =
    emailStatus === "unlinked" && passwordSet
      ? '<section class="account-recovery"><h2>Email not yet verified</h2><p>You sign in with your email and password. Open the link we emailed you to verify the address.</p><p class="account-inline-links"><a href="/email/attach">Send a new verification link</a> <a href="/account/password">Password sign-in</a></p></section>'
      : emailStatus === "linked"
        ? '<section class="account-recovery"><h2>Verified email linked</h2><p>You sign in with the email you verified, by email link or password.</p><p class="account-inline-links"><a href="/account/password">Password sign-in</a> <a href="/email/sign-in">Email sign-in</a></p></section>'
        : emailStatus === "unlinked"
          ? '<section class="account-recovery"><h2>This browser only</h2><p>Link an email before you clear your browser data or change devices, so you keep this saved work.</p><p class="account-inline-links"><a href="/email/attach">Link an email</a></p></section>'
          : '<section class="account-recovery"><h2>Email recovery is unavailable</h2><p>Stay signed in on this browser to keep your saved learning. We can’t check email recovery right now.</p></section>';
  const { billing, profileState } = extra;
  return page(
    profileState ? "Error in your profile" : "My account",
    `<div class="account-page"><div class="account-intro"><h1>My account</h1>${learner.displayName ? `<p class="member-display-name">${escape(learner.displayName)}</p>` : '<p role="status"><a href="#display_name">Add your display name</a> so administrators can recognize your account.</p>'}<p class="small">Student reference: <code>${escape(learner.id)}</code>. Give this to support when arranging courses.</p>${administrationLink('<p class="account-inline-links"><a href="/admin">Administration</a></p>')}</div>${recovery}<section class="profile-form" id="profile"><h2>Your learning profile</h2><form method="post" action="/profile">${hidden(csrf)}${profileState ? profileErrorSummary(profileState) : ""}${profileFields(learner, profileState?.attempted, profileState?.errors)}<button type="submit">Save my profile</button></form></section>${billing ? billingSection(billing, csrf) : ""}${sharingPage ? '<section class="account-sharing"><p><a href="/account/sharing">Who can see my work</a></p></section>' : ""}${extra.agentKeys ? '<section class="account-agents"><p><a href="/account/agent-keys">Agent access</a></p></section>' : ""}<section class="account-data" id="your-data"><h2>Your data</h2><p><a class="button secondary" href="/member/export">${privateRecordsLabel()}</a></p><div class="account-delete"><h3>Delete your account</h3>${deletionSummary()}${deleteAccountLink()}</div></section></div>`,
  );
}
export function dashboard(
  learner: Learner,
  progress: Exercise | undefined,
  csrf: string,
  errors: string[] = [],
  assignments: ContentVersion[] = [],
  choice: AssignmentChoice | null = null,
  recommendedLesson: ContentVersion | null = null,
  readiness: AssignmentReadiness[] = [],
) {
  if (
    progress?.goal_at_start !== undefined &&
    progress.goal_at_start !== learner.goal
  )
    progress = undefined;
  const done = Boolean(progress?.completed_at);
  const status = done
    ? "Completed · self-assessed"
    : progress
      ? "Draft saved"
      : "Ready when you are";
  const plan = learningPlan(learner, progress);
  const time = learner.weeklyMinutes
    ? WEEKLY_TIME[learner.weeklyMinutes as keyof typeof WEEKLY_TIME]
    : undefined;
  const nextLesson = recommendedLesson
    ? isReviewedFoundation(recommendedLesson)
      ? `<p><strong>Optional foundation lesson:</strong> ${escape(recommendedLesson.title)} · version ${recommendedLesson.version}. <a href="/library/${encodeURIComponent(recommendedLesson.id)}">Open current foundation lesson</a>.</p><p class="small">Editorially reviewed educational text. Opening, starting and self-reported completion are separate actions; none is formal assessment.</p>`
      : `<p><strong>Optional published sample lesson:</strong> ${escape(recommendedLesson.title)} · version ${recommendedLesson.version}. <a href="/library/${encodeURIComponent(recommendedLesson.id)}">Open current sample lesson</a>.</p><p class="small">This catalog sample has no scheduled duration or qualified curriculum sign-off. Opening it records activity; it does not assess your skill.</p>`
    : '<p role="status">No additional published sample lesson currently fits your direction and completed prerequisites. Your starter lesson remains available.</p>';
  return page(
    "Your learning path",
    `<section class="dashboard-head"><div><p class="small">Signed in · <a href="/account">My account</a></p><p class="eyebrow">YOUR LEARNING SPACE</p><h1>Small steps.<br><em>Useful skills.</em></h1><p class="lead">${GOALS[learner.goal]}</p><p class="small">No-charge foundation access. <a href="/readiness/offers">Your access details</a>.</p><span class="subtle-tag">${BACKGROUNDS[learner.background]}</span></div><aside class="progress-card"><p class="eyebrow">YOUR PROGRESS</p><strong>${done ? "1" : "0"}<small> / 1</small></strong><p>starter exercise completed</p><progress aria-label="Exercises completed" value="${done ? 1 : 0}" max="1"></progress><span class="small">Completion records your own practice, not a formal assessment. Sample lessons are saved in your <a href="/progress">private learning activity</a>.</span></aside></section><section class="learning-plan" aria-labelledby="learning-plan-title"><p class="eyebrow">${hostingText("PRIVATE FOUNDATION PREVIEW", "YOUR PRIVATE PLAN")}</p><h2 id="learning-plan-title">Your starter plan</h2><p>Focus: ${escape(plan.focus)}. ${escape(plan.guidance)}</p><p>Weekly time: ${escape(time ?? "Not specified")} · Time zone: ${escape(learner.timezone ?? "Not specified")} · AI experience: self-reported ${escape(learner.experience ? EXPERIENCE[learner.experience] : "Not specified")}</p>${plan.status ? `<p role="status">${escape(plan.status)}</p>` : ""}${plan.steps.length ? `<ol>${plan.steps.map((step) => `<li>${step.minutes} minutes · ${escape(step.action)}</li>`).join("")}</ol>` : ""}${plan.nextSession ? `<p>${escape(plan.nextSession)}${plan.nextHref ? ` <a href="${plan.nextHref}">${escape(plan.nextLinkLabel!)}</a>` : ""}</p>` : ""}${plan.exploratory ? `<p>${escape(plan.exploratory)}</p>` : ""}<p>${plan.status ? "Your completed starter exercise remains private and self-assessed." : hostingText("The timed steps use only the local starter lesson.", "The timed steps use only the starter lesson.") + " Revisit or skip steps you already completed."} These suggestions do not book coaching or certify a skill.</p><section aria-label="Suggested next sample lesson"><h3>Explore another sample lesson</h3>${nextLesson}</section></section><section class="learning-grid"><article class="lesson-card"><p class="eyebrow">FOUNDATION · LESSON 01</p><span class="status">${status}</span><h2>${LESSON.title}</h2><p>Context. A clear task. A way to check the answer. Three things that make a better starting point.</p><p class="small">${LESSON.minutes} minutes · No coding · Version ${LESSON.version}</p><a class="button" href="/lesson">${done ? (progress?.withdrawn_at ? "View completion" : "Review your work") : progress ? "Continue exercise" : "Open lesson"} <span aria-hidden="true">↗</span></a></article><aside class="next-card" aria-label="${hostingText("Private local participation", "Private participation")}"><p class="eyebrow">${hostingText("PRIVATE LOCAL PARTICIPATION", "PRIVATE PARTICIPATION")}</p><h2>Explore. Practise.<br>Contribute.</h2><p>${memberContributionsOn() ? `Try ${hostingText("local ", "")}learning circles, read manual workflow examples or draft a private contribution. Contributions stay private until editorial acceptance and your separate choice to share them with signed-in members.` : `Try ${hostingText("local ", "")}learning circles, read manual workflow examples or draft a private sample contribution. Use invented information.`}</p><ul><li><a href="/circles">${hostingText("Explore local circles", "Explore learning circles")}</a></li><li><a href="/workflows">Read workflow demonstrations</a></li><li><a href="/contribute">Draft a private contribution</a></li>${memberContributionsOn() ? '<li><a href="/contributions">Read member contributions</a></li>' : ""}</ul><p>Joining does not share your private evidence or grant staff access. Circle discussion requires a separate sharing choice.</p><p>Optional courses are under My courses, and coaching under Coaching in the header. ${memberContributionsOn() ? "Live community services remain pending." : "Live community services and reviewed publication remain pending."}</p></aside></section>${privatePracticeReturn()}${assignmentSection(assignments, choice, csrf)}${assignmentPreparationSection(readiness)}<section class="learning-links" aria-label="More on your learning path"><div><h2>Learn and plan</h2><ul><li><a href="/library">Browse published learning library</a></li><li><a href="/milestones">Plan goals and milestones</a></li><li><a href="/career">Explore optional career planning</a></li></ul></div><div><h2>Your work</h2><ul><li><a href="/contribute">${memberContributionsOn() ? "Draft a private contribution" : "Draft a private sample contribution"}</a></li><li><a href="/evidence">Manage private evidence</a></li><li><a href="/evidence">Find feedback on your work</a></li><li><a href="/progress">View private learning activity</a></li></ul></div><div><h2>Support and events</h2><ul><li><a href="/tailored-review">Check tailored-review availability</a></li><li><a href="/availability">View sample appointment windows</a></li><li><a href="/events">${hostingText("Explore local events", "Explore sample events")}</a></li><li><a href="/support">Private support</a></li></ul></div></section><p><a href="/member/export">${hostingText("Download my structured preview records", "Download my structured records")}</a>. You get JSON files with your current profile, learning, plans and saved proposal records. Evidence samples download separately. Each file holds up to 100 records and 256 KiB, and shows your records as they are when you download it. It includes when staff opened your work. It leaves out other audit records, billing records, files made from your evidence, copies held by service providers and backups.</p>${notice(errors)}<p class="profile-link"><a href="/account#profile">Change your learning profile</a></p>`,
  );
}
function evidenceLineage(item: OwnedEvidence) {
  if (item.revisionNumber === 1) return " · original";
  if (!item.revisionParentId)
    return ` · prior version deleted${hostingText(" · parent ID unavailable", "")}`;
  // READABLE-06: hosted members see versions. The local preview keeps record IDs.
  const parent = hostingText(
    escape(item.revisionParentId),
    `version ${item.revisionNumber - 1}`,
  );
  if (item.revisionParentStatus === "deleting")
    return ` · prior version deletion pending · revises ${parent}`;
  if (item.revisionParentStatus === "deleted")
    return ` · prior version deleted · revises ${parent}`;
  return ` · revises ${parent}`;
}

/** CONSENT125-03: which consent wording a copy was made under, and when. */
export function assignmentConsentLine(origin: {
  consentVersion?: string | null;
  acknowledgedAt: Date | string;
}) {
  return origin.consentVersion
    ? `Consent wording ${escape(origin.consentVersion)}, agreed ${timeTag(origin.acknowledgedAt)}.`
    : `Consent given ${timeTag(origin.acknowledgedAt)}, before wording versions were recorded.`;
}
export function evidencePage(
  items: OwnedEvidence[],
  csrf: string,
  errors: string[] = [],
  attempted: { name: string; sample: string } = { name: "", sample: "" },
  prepared = false,
) {
  const hasAssignments = items.some((item) => item.assignmentOrigin);
  const safety: Record<OwnedEvidence["quarantineState"], string> = {
    pending: "Pending safety check; no live scanner is connected",
    clean: hostingText(
      "Safety check passed in this local preview",
      "Safety check passed in this Azure-hosted service",
    ),
    rejected: "Rejected by safety check",
    infected: "Blocked by safety check",
  };
  const submission = {
    queued: hostingText(
      "Submitted locally; no qualified review is connected",
      "Submitted privately; no qualified review is connected",
    ),
    reviewed: hostingText(
      "Synthetic review state recorded; no qualification is claimed",
      "Sample review state recorded; no qualification is claimed",
    ),
    withdrawn: "Review submission withdrawn",
  };
  return page(
    "Your private evidence",
    `<nav class="breadcrumb"><a href="/learn">← Your learning path</a></nav><section class="reading private-evidence"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · ${hasAssignments ? "PRIVATE ASSIGNMENT COPIES" : "SAMPLE INFORMATION ONLY"}</p><h1>Your private evidence</h1>${hasAssignments ? "<p>Assignment copies retain the exact response you selected. Requesting feedback shares only that copy with its separately assigned reviewer. Delete the original attempt to remove its copies and feedback; deleting only a copy keeps the original. A copy is kept until you delete it, delete the original attempt or delete your account.</p>" : ""}<p>Save an invented text sample and control its private-review consent. A new sample stays pending until a safety check runs; no live scanner or qualified reviewer is connected. Do not upload personal, client or confidential material.</p><p><a href="/evidence/local-ai">${hostingText("Choose an invented sample for local AI simulation", "Choose an invented sample for the AI simulation")}</a></p>${prepared ? '<p><a href="/evidence/prepared">Use a prepared invented sample</a> with its own provided-origin acknowledgement and private-review permission.</p>' : ""}${notice(errors)}<h2>Saved samples</h2>${
      items.length
        ? `<ul>${items
            .map((item) => {
              const path = `/evidence/${encodeURIComponent(item.id)}`;
              return `<li><h3>${escape(item.name)}</h3><p>Private evidence version ${item.revisionNumber}${evidenceLineage(item)}${hostingText(` · ${escape(item.id)}`, "")}</p>${item.assignmentOrigin ? `<p>${escape(item.assignmentOrigin.label)} ${hostingText(`· assignment ${escape(item.assignmentOrigin.contentId)} `, "")}· version ${item.assignmentOrigin.contentVersion} · submission ${item.assignmentOrigin.sequence} · rubric ${item.assignmentOrigin.rubricVersion}</p><p>${assignmentConsentLine(item.assignmentOrigin)}</p>` : item.origin ? `<p>${escape(providedSampleLabel(item.origin.label))} · template ${escape(item.origin.templateId)} · version ${item.origin.templateVersion} · digest <code>${escape(item.origin.templateDigest)}</code></p>` : "<p>Source origin is not recorded as a provided example; no authorship or qualified review is inferred.</p>"}<p>${item.assignmentOrigin && item.quarantineState === "clean" ? "Exact saved assignment text; no file upload or live scan" : item.origin && item.quarantineState === "clean" ? hostingText("Fixed provided example; trusted local synthetic source, no live scan", "Fixed provided example; bundled invented source, no live scan") : escape(safety[item.quarantineState])} · ${item.privateReviewAllowed ? "Private-review consent active" : "Private-review consent revoked"} · ${item.submissionStatus ? escape(submission[item.submissionStatus]) : "Not submitted for review"}</p>${item.quarantineState === "clean" ? `<form method="post" action="${path}/download">${hidden(csrf)}<button type="submit">Download ${escape(item.name)}</button></form>` : ""}${item.quarantineState === "clean" && item.privateReviewAllowed && item.submissionStatus === null ? `<form method="post" action="${path}/queue">${hidden(csrf)}<label class="check"><input type="checkbox" name="acknowledge" value="yes" required><span>No qualified reviewer is assigned. This only records my intent for possible private review in ${hostingText("this local preview", "this Azure-hosted service")}; no review or response time is promised.</span></label><button class="secondary" type="submit">${hostingText("Queue for local review consideration", "Queue for review consideration")}</button></form>` : ""}${item.mediaType === "text/plain" && item.submissionStatus ? `<p><a href="${path}/feedback">Read private feedback for ${escape(item.name)}</a></p>` : ""}${!item.assignmentOrigin && item.mediaType === "text/plain" && item.quarantineState === "clean" && item.privateReviewAllowed && ["queued", "reviewed"].includes(item.submissionStatus ?? "") && !item.hasRevision && item.revisionNumber < 20 ? `<p><a href="${path}/revise">Create a new private revision of ${escape(item.name)}</a></p>` : ""}${item.privateReviewAllowed ? `<form method="post" action="${path}/revoke-private-review">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Stop private-review access to ${escape(item.name)}</span></label><button class="secondary" type="submit">Revoke review consent</button></form>` : ""}<form method="post" action="${path}/delete">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Delete ${escape(item.name)} and its configured active derivatives</span></label><button class="secondary" type="submit">Delete sample</button></form></li>`;
            })
            .join("")}</ul>`
        : "<p>No sample evidence saved yet. Add an invented text sample below.</p>"
    }<h2>${hostingText("Export these preview samples", "Export these samples")}</h2><p><a href="/evidence/export">Download my evidence JSON</a>. This includes current sample metadata and clean source bytes encoded as base64. Pending or blocked sample bytes, derivatives, assignments, milestones, career plans, billing and hosted copies are not included. Download every live page to collect the available samples. Each page contains at most 20 samples and 4 MiB of raw clean source data. These pages are not a frozen snapshot; start again if samples change.</p><h2>New private text sample</h2><form method="post" action="/evidence">${hidden(csrf)}<label for="evidence-name">Sample title</label><input id="evidence-name" name="name" maxlength="200" aria-describedby="evidence-name-help" required value="${escape(attempted.name)}"><p id="evidence-name-help">${EVIDENCE_NAME_HELP}</p><label for="evidence-sample">Invented text sample</label><textarea id="evidence-sample" name="sample" maxlength="4000" required>${escape(attempted.sample)}</textarea><label class="check"><input type="checkbox" name="rights_confirmed" value="yes" required><span>I created this invented sample and have the right to store it.</span></label><label class="check"><input type="checkbox" name="private_review_consent" value="yes" required><span>I explicitly allow this sample to be considered for private review if a safety check and authorized reviewer are later configured. I can revoke this consent.</span></label><button type="submit">Save private text sample</button></form></section>`,
  );
}
function spendingText(
  spending: LocalAiSpending | null,
  csrf: string,
  history: CeilingChange[] | null,
) {
  if (!spending)
    return "<p>Test spending ceiling unavailable. Metered test requests cannot run.</p>";
  const full = spending.committedPoints >= spending.ceilingPoints;
  return `<h2>Test spending ceiling</h2><p>Simulated points at test rates ${escape(spending.rateVersion)}, not money: ceiling ${spending.ceilingPoints}, committed ${spending.committedPoints}, remaining ${spending.remainingPoints}.</p><p>Committed includes settled actual cost and the estimate of every attempt whose outcome is unknown. When a request's estimate does not fit, no provider is called.</p>${full ? `<p role="status">The test ceiling is full, so new metered test requests are refused.</p>` : ""}<h3>Change the test ceiling</h3><p>This changes only the invented test ceiling. Lowering it stops new requests that do not fit; it never refunds, cancels or retries anything already committed. Every change is recorded.</p><form method="post" action="/operator/local-ai/ceiling">${hidden(csrf)}<input type="hidden" name="expected" value="${spending.ceilingPoints}"><input type="hidden" name="key" value="${randomUUID()}"><label for="ceiling-points">New test ceiling in simulated points</label><input id="ceiling-points" name="ceiling" inputmode="numeric" pattern="[0-9]{1,13}" maxlength="13" required aria-describedby="ceiling-points-help"><p id="ceiling-points-help">A whole number from 0 to 1000000000000. 0 stops all new metered test requests.</p><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Confirm this change to the test ceiling only</span></label><button type="submit">Change test ceiling</button></form>${ceilingHistoryText(history)}`;
}
function ceilingHistoryText(history: CeilingChange[] | null) {
  if (!history) return "<p>Change history unavailable.</p>";
  if (!history.length)
    return "<h3>Recent changes</h3><p>No changes recorded yet.</p>";
  return `<h3>Recent changes</h3><ul>${history.map((h) => `<li>${h.changedAt.toISOString().slice(0, 16).replace("T", " ")} UTC: ${h.previousPoints} to ${h.ceilingPoints} points (test rates ${escape(h.rateVersion)}), with ${h.committedPoints} committed at the time.</li>`).join("")}</ul><p>Showing up to the 10 most recent changes by platform administrators.</p>`;
}
export function localAiControlPage(
  paused: boolean,
  csrf: string,
  spending: LocalAiSpending | null = null,
  history: CeilingChange[] | null = null,
) {
  const heading = hostingText(
    "Local AI simulation control",
    "AI simulation control",
  );
  return page(
    heading,
    `<section class="reading"><p class="eyebrow">PLATFORM ADMIN · ${hostingText("LOCAL SIMULATION ONLY", "SIMULATION ONLY")}</p><h1>${heading}</h1><p role="status">${hostingText("Local simulation", "The simulation")} is ${paused ? "paused" : "available"}.</p><p>This switch affects only ${hostingText("deterministic local demo/test requests", "simulated demo and test requests")}. It grants no permission, credits, provider access or paid service. ${hostingText("A local attempt", "An attempt")} already running may complete before a pause takes effect.</p><form method="post" action="/operator/local-ai">${hidden(csrf)}<input type="hidden" name="state" value="${paused ? "enabled" : "paused"}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Confirm ${paused ? "resume" : "pause"} for ${hostingText("local simulation", "the simulation")} only</span></label><button type="submit">${paused ? "Resume" : "Pause"} ${hostingText("local simulation", "the simulation")}</button></form>${spendingText(spending, csrf, history)}</section>`,
  );
}
function estimateText(estimate: LocalAiChoice["estimate"]) {
  return `Estimate only: about ${estimate.inputTokens + estimate.outputTokens} tokens and ${estimate.costPoints} simulated cost points (model ${escape(estimate.modelVersion)}, test rates ${escape(estimate.rateVersion)}).`;
}
function budgetText(
  budget: NonNullable<LocalAiChoice["jobs"][number]["budget"]>,
) {
  const { estimate, actual } = budget;
  const line = `<p>${estimateText(estimate)}</p>`;
  if (!actual) return line;
  const comparison =
    actual.costPoints > estimate.costPoints
      ? "Over the estimate. You are still charged only one test request."
      : "Within the estimate.";
  return `${line}<p>Actual simulated use: ${actual.inputTokens + actual.outputTokens} tokens and ${actual.costPoints} cost points. ${comparison}</p>`;
}
// #44 walk: the store refuses a second request for a version that still has
// an unfinished one, so the page offers none until it finishes.
const UNFINISHED_AI_STATUSES = new Set([
  "pending",
  "running",
  "failed",
  "needs_reconciliation",
]);
function hasUnfinishedRequest(choice: LocalAiChoice) {
  return choice.jobs.some((job) => UNFINISHED_AI_STATUSES.has(job.status));
}
// #190 AIFAULT: name the real failure when it is known.
function aiStepFailure(job: LocalAiChoice["jobs"][number]) {
  if (job.failure === "timeout")
    return `<p role="status">The AI step did not answer within ${LOCAL_AI_STEP_DEADLINE_MS / 1000} seconds, so it timed out.</p>`;
  if (job.failure === "malformed")
    return `<p role="status">The AI step answered, but not in the expected form, so nothing was shown or saved. Nothing was charged.${job.canRetry ? " You can try again." : " It has used all its tries."}</p>`;
  return "";
}
export function localAiConsentPage(
  choices: LocalAiChoice[],
  csrf: string,
  errors: string[] = [],
  state: "paused" | "enabled" | "unavailable" = "enabled",
) {
  const status = (value: string) =>
    value === "succeeded"
      ? hostingText(
          "Simulated locally. No provider request or qualified review occurred.",
          "Simulated. No provider request or qualified review occurred.",
        )
      : value === "pending"
        ? hostingText(
            "Queued only in this local preview",
            "Queued only on this site",
          )
        : value === "cancelled"
          ? "Cancelled when you withdrew permission. It never started."
          : value === "running" || value === "needs_reconciliation"
            ? hostingText(
                "Outcome needs local reconciliation; it will not be retried automatically",
                "Outcome needs checking; it will not be retried automatically",
              )
            : hostingText(
                "Local simulation unavailable or failed",
                "Simulation unavailable or failed",
              );
  const stateNotice =
    state === "paused"
      ? `<p role="status">${hostingText("Local simulations", "Simulations")} are paused. You can still withdraw permission.</p>`
      : state === "unavailable"
        ? `<p role="status">${hostingText("Local simulations", "Simulations")} are unavailable. You can still withdraw permission.</p>`
        : "";
  return page(
    hostingText("Local AI simulation permission", "AI simulation permission"),
    `<nav class="breadcrumb"><a href="/evidence">← Your private evidence</a></nav><section class="reading"><p class="eyebrow">${hostingText("PRIVATE LOCAL SIMULATION", "PRIVATE SIMULATION")} · INVENTED TEXT ONLY</p><h1>Choose exactly what this ${hostingText("preview", "simulation")} may use</h1><p>${hostingText("This local prototype can use one clean version of your invented text sample for a deterministic AI simulation.", "This prototype can use one clean version of your invented text sample for a simulated AI result.")} It makes no network request to an AI provider, gives no qualified feedback, and does not establish production consent. Review or circle permission does not enable it. Do not put personal, client or confidential information here.</p><p>${hostingText("The original local simulation uses no test unit. You can separately choose to hold one already seeded study request for a local test request;", "The simulation itself uses no test unit. You can separately choose to hold one study request you already have for a test request;")} completion consumes it once. A cancelled never-started request releases its unit subject to expiry. An uncertain started outcome stays held and will not retry automatically. Token and cost figures are estimates or simulated test amounts in points. No money is charged. You can have up to ${LOCAL_AI_MEMBER_OPEN_LIMIT} unfinished requests at a time, across all your samples; a held request counts until it is checked. <a href="/member/test-units">${hostingText("See your local test units", "See your test units")}</a>.</p>${stateNotice}${notice(errors)}${choices.length ? `<ul>${choices.map((choice) => `<li><h2>${escape(choice.name)}</h2>${choice.sourceDeleted ? `<p role="status">You deleted this source, so its text and permission are gone. A record of the request with no source text stays, so the unknown outcome is not lost. Deleting your account removes it.</p>` : `<p>Private version ${choice.revisionNumber}${hostingText(` · ${escape(choice.evidenceId)}`, "")}</p>`}${choice.sourceDeleted ? "" : choice.retired ? `<p role="status">This version was replaced or is no longer available, so it cannot be used again.</p>` : choice.receiptId ? `<p role="status">${hostingText("Local simulation", "Simulation")} permission granted for this exact version.</p>${state === "enabled" && hasUnfinishedRequest(choice) ? `<p role="status">This version already has a request that is not finished, so a new one can't be queued for it yet.</p>` : state === "enabled" ? `<form method="post" action="/evidence/local-ai/${encodeURIComponent(choice.receiptId)}/queue">${hidden(csrf)}<button type="submit">${hostingText("Queue local simulation", "Queue simulation")}</button></form><form method="post" action="/evidence/local-ai/${encodeURIComponent(choice.receiptId)}/queue-metered">${hidden(csrf)}<input type="hidden" name="key" value="${randomUUID()}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Hold one existing ${hostingText("local ", "")}test request for ${escape(choice.name)}</span></label><p>${estimateText(choice.estimate)}</p><button type="submit">${hostingText("Use one local test request", "Use one test request")}</button></form>` : ""}<form method="post" action="/evidence/local-ai/${encodeURIComponent(choice.receiptId)}/withdraw">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Withdraw ${hostingText("local AI", "AI simulation")} permission for ${escape(choice.name)}</span></label><button class="secondary" type="submit">Withdraw permission</button></form>` : `${choice.withdrawnAt ? `<p role="status">${hostingText("Local AI", "AI simulation")} permission withdrawn. Future simulations need a new grant.</p>` : ""}<form method="post" action="/evidence/local-ai/${encodeURIComponent(choice.evidenceId)}/grant">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>I permit this exact invented sample version to be used for ${hostingText("local deterministic AI simulation", "the AI simulation")}. I can withdraw permission before it runs. No external AI provider is connected.</span></label><button type="submit">${hostingText("Grant local simulation permission", "Grant simulation permission")}</button></form>`}${choice.jobs.length ? `<h3>${hostingText("Local jobs", "Simulation jobs")}</h3><ul>${choice.jobs.map((job) => `<li><p>${escape(status(job.status))}</p>${aiStepFailure(job)}${job.status === "needs_reconciliation" ? `<p role="status">This request had already started, so its outcome is unknown and it stays held. Withdrawing permission or saving a new version stops further runs, but it does not undo a started request or confirm that anything was erased. Request reference: ${escape(job.id)}.</p>` : ""}${job.testOutcome ? `<p role="status">A test outcome was recorded for this held request on ${job.testOutcome.decidedAt.toISOString().slice(0, 10)}: ${job.testOutcome.outcome === "test-executed" ? "it ran" : "it did not run"}, ${job.testOutcome.reason === "matching-test-record" ? "matched to an invented test record" : "recorded as an operator test exercise"}. This is a test record only. No AI provider confirmed it, nothing was charged, released or retried, and the request stays held.</p>` : ""}${job.testUnitState ? `<p role="status">${hostingText("One local test request", "One test request")}: ${job.testUnitState === "reserved" ? "held" : job.testUnitState === "consumed" ? "consumed" : "released subject to expiry"}.</p>` : ""}${job.budget ? budgetText(job.budget) : ""}${job.testUnitState === "reserved" && job.status === "pending" && !job.budget ? `<p role="status">This request has no cost estimate, so it cannot run. Withdraw permission to release its test request.</p>` : ""}${job.status === "pending" && state === "enabled" ? `<form method="post" action="/evidence/local-ai/${encodeURIComponent(job.id)}/run">${hidden(csrf)}<button type="submit">${job.testUnitState ? hostingText("Run local test request", "Run test request") : hostingText("Run local simulation", "Run simulation")}</button></form>` : ""}${job.canRetry && state === "enabled" ? `<form method="post" action="/evidence/local-ai/${encodeURIComponent(job.id)}/run">${hidden(csrf)}<button type="submit">${hostingText("Try the local simulation again", "Try the simulation again")}</button></form>` : ""}</li>`).join("")}</ul>` : ""}</li>`).join("")}</ul>` : `<p>No clean current invented text sample is available. Save a sample, then complete its ${hostingText("local ", "")}safety check.</p>`}</section>`,
  );
}
export function evidenceRevisionPage(
  parent: OwnedEvidence,
  csrf: string,
  errors: string[] = [],
  attempted: { name: string; sample: string } = { name: "", sample: "" },
) {
  return page(
    "New private evidence revision",
    `<nav class="breadcrumb"><a href="/evidence">← Your private evidence</a></nav><section class="reading"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · SAMPLE INFORMATION ONLY</p><h1>New private evidence revision</h1><p>Revising ${escape(parent.name)} · version ${parent.revisionNumber} · ${escape(parent.id)}. The original submission and bytes stay unchanged. This new text receives its own ID and safety check; it is not submitted or assessed automatically.</p>${notice(errors)}<form method="post" action="/evidence/${encodeURIComponent(parent.id)}/revise">${hidden(csrf)}<label for="revision-name">Revised sample title</label><input id="revision-name" name="name" maxlength="200" aria-describedby="revision-name-help" required value="${escape(attempted.name)}"><p id="revision-name-help">${EVIDENCE_NAME_HELP}</p><label for="revision-sample">New invented text</label><textarea id="revision-sample" name="sample" maxlength="4000" required>${escape(attempted.sample)}</textarea><label class="check"><input type="checkbox" name="rights_confirmed" value="yes" required><span>I created this new invented text and have the right to store it.</span></label><label class="check"><input type="checkbox" name="private_review_consent" value="yes" required><span>I separately allow this revision to be considered for private review after a safety check. No prior reviewer access is copied.</span></label><button type="submit">Save new private revision</button></form></section>`,
  );
}
export function lesson(
  learner: Learner,
  progress: Exercise | undefined,
  csrf: string,
  errors: SubmissionError[] = [],
  history: ExerciseHistory[] = [],
) {
  const prompt = exercise(progress?.goal_at_start ?? learner.goal);
  const done = Boolean(progress?.completed_at);
  const fieldError = (field: SubmissionField) =>
    errors.find((error) => error.field === field)?.message;
  const instructionError = fieldError("instruction");
  const verificationError = fieldError("verification");
  const checkedError = fieldError("checked");
  const summary = errors.length
    ? `<div class="notice" role="alert" data-exercise-errors><h2>Fix the exercise form</h2><ul>${errors.map((error) => `<li>${error.field ? `<a href="#${error.field}">${escape(error.message)}</a>` : escape(error.message)}</li>`).join("")}</ul></div><script type="module" src="/assets/exercise-error-focus.js"></script>`
    : "";
  const withdrawal = (version: number, goal = learner.goal as string) =>
    starterWithdrawal(csrf, version, goal);
  const historical = history
    .filter(
      (row) =>
        row.lessonId === LESSON.id &&
        (row.version !== LESSON.version || row.goalAtStart !== learner.goal),
    )
    .map(
      (row) =>
        `<li id="starter-version-${row.version}-${row.goalAtStart ?? "unattributed"}" tabindex="-1"><h3>Earlier starter exercise · version ${row.version}</h3>${starterRecord(row, csrf)}</li>`,
    )
    .join("");
  const guidedEntry = errors.length
    ? ""
    : `<section class="starter-guidance-entry"><div><p class="eyebrow">EXAMPLE → PRACTISE → APPLY</p><h2>${progress ? "Want to sharpen your next request?" : "See it work before you try"}</h2><p>See a worked example, check a short answer and learn why a correction matters. Then return here to write your own request.</p></div><a class="button${progress ? " secondary" : ""}" href="/lesson/guide">${progress ? "Revisit the guided example" : "Start with a guided example"}</a></section>`;
  return page(
    errors.length ? "Error in your exercise" : LESSON.title,
    `<nav class="breadcrumb"><a href="/learn">← Your learning path</a><span>FOUNDATION / 01</span></nav><section class="lesson-heading"><p class="eyebrow">${LESSON.minutes} MINUTES · VERSION ${LESSON.version}</p><h1>${LESSON.title}</h1><p class="lead">AI can produce a confident answer to an unclear question. Give it something concrete to work with—and decide how you'll check the result.</p>${progress?.goal_at_start && progress.goal_at_start !== learner.goal ? '<p class="small">This saved practice remains tied to your earlier goal. Your current direction is shown on your learning path.</p>' : ""}</section>${guidedEntry}<div class="lesson-layout"><article class="reading"><section><span class="number">01</span><h2>Give it context</h2><p>Explain the situation using information you have permission to share. ${hostingText("Use sample details when practising. ", "")}Leave out names, secrets and private client information.</p></section><section><span class="number">02</span><h2>Ask for a useful outcome</h2><p>Name the task, audience and format. Set limits such as length, time or available resources. Ask it to identify missing information instead of guessing.</p></section><section><span class="number">03</span><h2>Decide how you'll check</h2><p>Compare facts against your original material or a reliable source. Check whether the answer fits the task. An AI suggestion is a starting point; you remain responsible for how you use it.</p></section><aside class="example"><p class="eyebrow">A CHECK FOR YOUR EXERCISE</p><p>${prompt.check}</p></aside></article><section id="starter-version-${LESSON.version}" class="exercise-card" aria-labelledby="exercise-title"><p class="eyebrow">PUT IT INTO PRACTICE</p><h2 id="exercise-title">${prompt.title}</h2><p>${prompt.brief}</p>${summary}${done ? `<div id="exercise-status" class="success" role="status"><strong>Exercise completed</strong><p>Self-assessed practice saved. No AI or qualified reviewer has assessed it.</p></div>${progress!.withdrawn_at ? '<p role="status">Saved exercise text withdrawn. Your text-free self-reported completion, date and version remain.</p>' : `<h3>Your instruction</h3><p class="saved-answer">${escape(progress!.instruction!)}</p><h3>Your way to check</h3><p class="saved-answer">${escape(progress!.verification!)}</p>${withdrawal(LESSON.version)}`}<a class="button" href="/learn">See your progress</a>` : `<form method="post" action="/exercise">${hidden(csrf)}<input type="hidden" name="lesson_id" value="${escape(LESSON.id)}"><input type="hidden" name="lesson_version" value="${LESSON.version}"><input type="hidden" name="goal" value="${learner.goal}"><input type="hidden" name="revision" value="${progress?.revision ?? 0}"><label for="instruction">Your instruction to AI</label><textarea id="instruction" name="instruction" maxlength="2000" rows="5" aria-describedby="answer-help${instructionError ? " instruction-error" : ""}"${instructionError ? ' aria-invalid="true"' : ""}>${escape(progress?.instruction ?? "")}</textarea><p id="answer-help" class="small">Use at least 20 characters to complete. You can save an unfinished draft.</p>${instructionError ? `<p id="instruction-error" class="field-error">${escape(instructionError)}</p>` : ""}<label for="verification">How will you check the result?</label><textarea id="verification" name="verification" maxlength="1000" rows="3" aria-describedby="verification-help${verificationError ? " verification-error" : ""}"${verificationError ? ' aria-invalid="true"' : ""}>${escape(progress?.verification ?? "")}</textarea><p id="verification-help" class="small">Use at least 20 characters to complete. You can save an unfinished draft.</p>${verificationError ? `<p id="verification-error" class="field-error">${escape(verificationError)}</p>` : ""}<label class="check"><input id="checked" type="checkbox" name="checked" value="yes"${checkedError ? ' aria-invalid="true" aria-describedby="checked-error"' : ""}><span>${hostingText("I checked the context, task and verification plan, and used only sample information.", "I checked the context, task and verification plan.")}</span></label>${checkedError ? `<p id="checked-error" class="field-error">${escape(checkedError)}</p>` : ""}<div class="actions"><button type="submit" name="intent" value="complete">Complete exercise</button><button type="submit" name="intent" value="draft" class="secondary">Save draft</button></div>${progress && !errors.length ? '<p id="exercise-status" class="saved-note" role="status">Your draft is saved. ' + hostingText("You can return in this browser.", "You can return to it from any device after you sign in.") + "</p>" : ""}</form>`}</section></div>${historical ? `<section class="reading" aria-label="Retained starter exercises"><h2>Retained starter exercises</h2><ol>${historical}</ol></section>` : ""}<p class="small">Withdrawal removes the saved text from ${hostingText("this local preview", "this Azure-hosted service")}. It does not recall previously downloaded copies or prove erasure from hosted backups.</p>`,
  );
}
function starterWithdrawal(csrf: string, version: number, goal: string) {
  return `<form method="post" action="/exercise/${escape(LESSON.id)}/${version}/withdraw">${hidden(csrf)}<input type="hidden" name="goal" value="${escape(goal)}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Withdraw both saved text fields for version ${version}. Keep my text-free self-reported completion, date and version.</span></label><button class="secondary" type="submit">Withdraw completed exercise text</button></form>`;
}
function starterRecord(row: ExerciseHistory, csrf: string) {
  const goal = row.goalAtStart;
  return `<p>Recorded goal: ${goal ? escape(GOALS[goal]) : "Unattributed historical goal"}.</p>${row.completedAt ? `<p>Self-reported complete on ${timeTag(row.completedAt)}.</p>` : "<p>Draft saved; not completed.</p>"}${row.withdrawnAt ? '<p role="status">Saved exercise text withdrawn. Your self-reported completion remains.</p>' : `<h4>Your instruction</h4><p class="saved-answer">${escape(row.instruction ?? "")}</p><h4>Your way to check</h4><p class="saved-answer">${escape(row.verification ?? "")}</p>${row.completedAt ? starterWithdrawal(csrf, row.version, goal ?? "unattributed") : ""}`}`;
}
export function starterRecordPage(row: ExerciseHistory, csrf: string) {
  const guidance =
    !row.completedAt &&
    row.version === LESSON.version &&
    row.goalAtStart !== null
      ? "To continue this draft, choose its recorded goal on your learning path and open the current lesson."
      : "This retained record is read-only. Open your current goal's lesson for current practice.";
  return page(
    "Saved starter practice",
    `<section class="reading" id="starter-version-${row.version}-${row.goalAtStart ?? "unattributed"}" tabindex="-1"><h1>Saved starter practice · version ${row.version}</h1>${starterRecord(row, csrf)}<p>This is the exact saved record. ${guidance}</p><a href="/progress">Return to private activity</a> <a href="/lesson">Open your current goal's lesson</a></section>`,
  );
}
export function exerciseWriteRecoveryPage(
  instruction: string,
  verification: string,
  goal?: string,
  conflict = false,
) {
  const title = conflict
    ? "Draft changed in another tab"
    : "Save outcome unknown";
  const message = conflict
    ? "Your draft changed after this form opened. Your attempted text was not saved. Copy it below, then open the current saved lesson to reconcile your changes. Nothing will be submitted automatically."
    : "The storage result could not be confirmed. Your exercise may or may not have been saved. Copy the attempted text below before closing this page, then inspect the saved lesson before deciding whether to try again. Nothing will be submitted automatically.";
  return page(
    title,
    `<section class="error-page"><p class="eyebrow">${hostingText("PRIVATE LOCAL RECOVERY", "PRIVATE RECOVERY")}</p><h1>${title}</h1><div class="notice" role="alert"><p>${message}</p></div><label for="attempted-instruction">Attempted instruction</label><textarea id="attempted-instruction" rows="5" readonly>${escape(instruction)}</textarea><label for="attempted-verification">Attempted way to check</label><textarea id="attempted-verification" rows="3" readonly>${escape(verification)}</textarea><p><a class="button" href="${goal ? `/lesson?version=${LESSON.version}&amp;goal=${escape(goal)}` : "/lesson"}" target="_blank" rel="noopener noreferrer">Inspect saved lesson (opens in a new tab)</a></p><p class="small">The new tab shows the current saved state. Keep this recovery page open until you have copied anything you need.</p></section>`,
  );
}
export function circleMembershipRecoveryPage() {
  return page(
    "Circle membership unconfirmed",
    `<section class="error-page"><h1>Circle membership unconfirmed</h1><p>The request may already have completed. Nothing is retried automatically.</p><p>Check your current membership before choosing to join or leave again.</p><p><a href="/circles">Check current membership</a></p></section>`,
  );
}

export function usefulnessRecoveryPage() {
  return page(
    "Usefulness response unconfirmed",
    `<section class="error-page"><h1>Usefulness response unconfirmed</h1><p>The request may already have completed. Nothing is retried automatically.</p><p>Check your current private activity before choosing to save, correct or withdraw an answer again.</p><p><a href="/progress">Check current private activity</a></p></section>`,
  );
}

export function attemptOperationRecoveryPage() {
  return page(
    "Assignment attempt unconfirmed",
    `<section class="error-page"><h1>Assignment attempt unconfirmed</h1><p>The current private result could not be confirmed. A requested change may already have completed. Nothing is retried automatically.</p><p>Check your current private attempts before choosing another action.</p><p><a href="/assignments/attempts">Check current private attempts</a></p></section>`,
  );
}

// #190: shown when a member already has the most unfinished AI requests.
export function localAiLimitPage() {
  return errorPage(
    "Too many unfinished requests",
    `You already have ${LOCAL_AI_MEMBER_OPEN_LIMIT} AI requests that are not finished. Run one, wait for a held one to be checked, or withdraw permission for one that has not started, then try again. Nothing new was queued or held, and no provider was contacted.`,
  );
}
/**
 * #94 F-ROADMAP-05-D: the spending-ceiling stop names where to go next. The
 * member's units and requests are both one click away.
 */
export function localAiCeilingPage(message: string) {
  return page(
    "Test spending ceiling reached",
    `<section class="error-page"><p class="eyebrow">A SMALL PAUSE</p><h1>Test spending ceiling reached</h1><p class="lead">${escape(message)}</p><p>Your test units are unchanged by this stop. Check them, or go back to your AI requests.</p><p><a href="/member/test-units">View your test units</a> · <a href="/evidence/local-ai">Return to your AI requests</a></p><a class="button" href="/learn">Return to your learning path</a></section>`,
  );
}
/** #867 WORDING-02: `back` names the page where the next step is. */
export function errorPage(
  title: string,
  message: string,
  back = { href: "/learn", label: "Return to your learning path" },
) {
  return page(
    title,
    `<section class="error-page"><p class="eyebrow">A SMALL PAUSE</p><h1>${escape(title)}</h1><p class="lead">${escape(message)}</p><a class="button" href="${back.href}">${back.label}</a></section>`,
  );
}
function circleReplySummary(
  circle: string,
  activity: CircleActivity | "unavailable" | undefined,
) {
  if (activity === "unavailable")
    return `<p role="status">Replies to your questions can't be checked right now. Nothing has changed in your questions.</p>`;
  if (!activity?.questions) return "";
  const link = `<a href="/circles/${escape(circle)}/discussion/owned">See your questions</a>`;
  if (!activity.replies)
    return `<p role="status">No replies to your questions yet. ${link}</p>`;
  return `<p role="status"><strong>${activity.replies} ${activity.replies === 1 ? "reply" : "replies"}</strong> to your questions · latest ${timeTag(databaseMoment(activity.latestReplyAt!))}. ${link}</p>`;
}

export function circlesPage(
  items: CircleListing[],
  goal: keyof typeof GOALS,
  csrf: string,
  discussionEnabled = false,
  activity: ReadonlyMap<string, CircleActivity | "unavailable"> = new Map(),
) {
  return page(
    hostingText("Local learning circles", "Learning circles"),
    `<section class="lesson-heading"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · NO LIVE COMMUNITY</p><h1>Explore learning circles</h1><p class="lead">Join a small, invented topic space to try the membership controls. ${discussionEnabled ? "Invented discussion is available only after a separate circle sharing choice. No staffed moderation, clinic, expert or recording is available." : "New discussion sharing is paused. No clinic, expert, recording or shared member evidence is enabled."} Your name and private learning work are not shown to other members.</p><p>Joining is optional and grants no paid service or staff role. You can leave at any time; only your own membership state and aggregate seats appear here.</p></section><section class="reading" aria-labelledby="circle-moderation-contact"><h2 id="circle-moderation-contact">Circle moderation contact</h2><p>For circle moderation, email <a href="mailto:info@deepnative.io">info@deepnative.io</a>. No response time or backup coverage is promised.</p><p>Use the report action on a specific shared contribution to save an in-app report. Emailing does not submit that report. Keep private assignments and evidence out of email.</p></section><section aria-label="Available circles"><ul>${items.map((item) => `<li><h2>${escape(item.title)}</h2><p>${escape(item.description)}</p><p>${item.goal === goal ? "Matches your current goal" : "Open to explore"} · ${escape(GOALS[item.goal])} · ${item.seatsRemaining} of ${item.capacity} seats available</p>${item.joined ? `<p role="status">You joined this ${hostingText("local ", "")}circle.</p>${circleReplySummary(item.id, activity.get(item.id))}${discussionEnabled ? `<p><a href="/circles/${escape(item.id)}/discussion/choice">Choose invented discussion sharing</a> · <a href="/circles/${escape(item.id)}/discussion">Read circle questions</a></p>` : ""}<p><a href="/circles/${escape(item.id)}/discussion/owned">Your retained circle contributions</a></p><form method="post" action="/circles/${escape(item.id)}/leave">${hidden(csrf)}<button class="secondary" type="submit">Leave ${escape(item.title)}</button></form>` : item.seatsRemaining > 0 ? `<form method="post" action="/circles/${escape(item.id)}/join">${hidden(csrf)}<button type="submit">Join ${escape(item.title)}</button></form>` : hostingText('<p role="status">This local circle is full.</p>', '<p role="status">This circle is full.</p>')}</li>`).join("")}</ul></section><p><a href="/learn">Return to your learning path</a></p>`,
  );
}
function previewEventTime(event: EventPreview, timezone?: string | null) {
  const utc = readableRange(event.startsAt, event.endsAt);
  const localStart = timezone
    ? localSlotTime(new Date(event.startsAt), timezone)
    : null;
  const localEnd = timezone
    ? localSlotTime(new Date(event.endsAt), timezone)
    : null;
  return `<p>Sample schedule: <time datetime="${escape(event.startsAt)}">${escape(utc)}</time>.</p>${localStart && localEnd ? `<p>In your saved time zone, ${escape(timezone!)}: ${escape(localStart)} to ${escape(localEnd)}.</p>` : '<p>Your local time is unavailable. <a href="/account#timezone">Set your time zone</a> in your profile to see it.</p>'}`;
}

export function eventDiscoveryPage(
  items: EventPreview[],
  timezone?: string | null,
  allTopics = false,
  registrationEnabled = false,
  cancellations: readonly {
    eventId: string;
    eventVersion: number;
    cancelledAt: Date;
  }[] = [],
) {
  const intro = allTopics
    ? "Exploring all topics"
    : "Events matched to your saved goal or interests";
  const list = items.length
    ? `<ul>${items
        .map((event) => {
          const cancelledAt = cancellations.find(
            (item) =>
              item.eventId === event.id && item.eventVersion === event.version,
          )?.cancelledAt;
          return `<li><h2><a href="/events/${encodeURIComponent(event.id)}/${event.version}">${escape(eventText(event.title))}</a></h2><p>${escape(event.description)}</p><p>Version ${event.version} · ${registrationEnabled && event.localRegistration ? hostingText("Synthetic preview; local registration rehearsal only", "Invented sample; practice registration only") : hostingText("Synthetic preview; enrollment unavailable", "Invented sample; enrollment unavailable")}</p>${previewEventTime(event, timezone)}${cancelledAt ? `<p role="status">Event cancelled · ${timeTag(cancelledAt)}. New registrations are closed.</p>` : ""}${!cancelledAt && registrationEnabled && event.localRegistration ? `<p><a href="/events/${encodeURIComponent(event.id)}/${event.version}/rehearsal">${hostingText("Try local registration rehearsal", "Try a practice registration")}</a></p>` : ""}</li>`;
        })
        .join("")}</ul>`
    : `<p role="status">${allTopics ? hostingText("No upcoming synthetic event previews are available.", "No upcoming sample events are available.") : hostingText("No upcoming synthetic event previews match your saved goal or interests.", "No upcoming sample events match your saved goal or interests.")} Nothing has been booked or reserved.</p>`;
  return page(
    "Sample events",
    `<nav class="breadcrumb"><a href="/learn">← Your learning path</a></nav><section class="reading"><p class="eyebrow">${hostingText("SYNTHETIC, UNREVIEWED LOCAL PREVIEWS", "INVENTED, UNREVIEWED SAMPLES")}</p><h1>Explore sample events</h1><p>No real clinic, qualified expert, recording or live community is available here. ${registrationEnabled ? hostingText("Explicitly labelled local registration rehearsals use invented data only.", "Explicitly labelled practice registrations use invented data only.") : "Enrollment is unavailable."} Sample times and ${hostingText("fixture capacity", "sample capacity")} are not available seats.</p><p>Access and cost: unresolved. Expert coverage: unresolved. Recording: unresolved.</p><p role="status">${intro}</p><p>${allTopics ? '<a href="/events">Show matches for my direction</a>' : '<a href="/events?all=1">Explore other topics</a>'}</p>${list}<p><a href="/events/registrations">Your registration history</a></p></section>`,
  );
}

export function eventDetailPage(
  detail: Exclude<EventPreviewDetail, { status: "missing" }>,
  timezone?: string | null,
  registrationEnabled = false,
  cancelledAt: Date | null = null,
) {
  const event = detail.event;
  const current = detail.status === "current";
  const unavailable = {
    past: "This event has already started",
    retired: "This event version was retired",
    replaced: "This event version was replaced",
  } as const;
  const agenda = current
    ? `<h2>Sample agenda</h2><ol>${event.agenda.map((item) => `<li>${escape(eventText(item))}</li>`).join("")}</ol>`
    : `<p role="status">${unavailable[detail.status as keyof typeof unavailable]}. This exact version is unavailable; nothing was booked. Browse current previews separately.</p>`;
  return page(
    eventText(event.title),
    `<nav class="breadcrumb"><a href="/events">← Sample events</a></nav><article class="reading"><p class="eyebrow">${hostingText("SYNTHETIC, UNREVIEWED LOCAL PREVIEW", "INVENTED, UNREVIEWED SAMPLE")}</p><h1>${escape(eventText(event.title))}</h1><p>Version ${event.version} · ${registrationEnabled && event.localRegistration ? hostingText("Synthetic preview; local registration rehearsal only", "Invented sample; practice registration only") : hostingText("Synthetic preview; enrollment unavailable", "Invented sample; enrollment unavailable")}</p><p>${escape(event.description)}</p>${current ? previewEventTime(event, timezone) : ""}${agenda}${cancelledAt ? `<p role="status">Event cancelled · ${timeTag(cancelledAt)}. New registrations are closed; your saved receipt remains in registration history.</p>` : ""}${current && !cancelledAt && registrationEnabled && event.localRegistration ? `<p><a href="/events/${encodeURIComponent(event.id)}/${event.version}/rehearsal">${hostingText("Try local registration rehearsal", "Try a practice registration")}</a></p>` : ""}<h2>Readiness</h2><p>Access and cost: unresolved</p><p>Expert coverage: unresolved</p><p>Recording: unresolved</p><p>No live clinic or reservation exists. A sample ${hostingText("fixture ", "")}capacity is not remaining seats.</p></article>`,
  );
}
const utcToday = () => new Date().toISOString().slice(0, 10);
// #769: support is stated from the release's own review date and marking.
function workflowSupportText(item: WorkflowBundle, today: string) {
  const support = workflowSupport(item, today);
  if (support.state === "current")
    return `Currently supported; next review by ${support.nextReview}.`;
  const reason =
    support.state === "overdue"
      ? `review overdue since ${support.since}`
      : support.state === "unverified"
        ? "unverified"
        : "no readable review date";
  return `Not currently supported: ${reason}.`;
}
export function workflowRegistryPage(
  items: WorkflowBundle[],
  q: string,
  retired: { id: string; title: string; version: number }[] = [],
  today = utcToday(),
) {
  return page(
    "Reviewed workflow demonstrations",
    `<section class="lesson-heading"><p class="eyebrow">ORDINARY REVIEWED WORKFLOWS</p><h1>Workflow demonstrations</h1><p class="lead">Explore maintained, text-only examples with invented inputs and manually checked outputs. These ordinary educational workflows do not run here or connect to an AI provider or client system. Each version states its source, rights, reviewer, supported environment and review date.</p><form method="get" action="/workflows"><label for="workflow-q">Search by title, goal or background</label><input id="workflow-q" name="q" value="${escape(q)}" maxlength="100"><button type="submit">Search</button></form></section><section aria-label="Reviewed workflows"><ul>${items.map((item) => `<li><a href="/workflows/${escape(item.id)}?version=${item.version}">${escape(item.title)}</a> · version ${item.version}<p>${escape(item.goal)} · ${escape(item.backgrounds)}</p><p>${escape(workflowSupportText(item, today))}</p></li>`).join("")}</ul>${items.length ? "" : "<p>No demonstration matches this search.</p>"}</section>${retired.length ? `<section aria-labelledby="retired-workflows"><h2 id="retired-workflows">Retired versions</h2><p>These are no longer offered or supported. They are listed so an earlier link or download can still be identified.</p><ul>${retired.map((item) => `<li>${escape(item.id)} · ${escape(item.title)} · version ${item.version}</li>`).join("")}</ul></section>` : ""}<p><a href="/learn">Return to learning</a></p>`,
  );
}
export function workflowUnavailablePage(title: string, message: string) {
  return page(
    title,
    `<section class="error-page"><h1>${escape(title)}</h1><p class="lead">${escape(message)}</p><a class="button" href="/workflows">Browse current workflows</a></section>`,
  );
}
export function workflowDetailPage(item: WorkflowBundle, today = utcToday()) {
  return page(
    item.title,
    `<nav class="breadcrumb"><a href="/workflows">← Workflow demonstrations</a></nav><article class="reading"><p class="eyebrow">ORDINARY REVIEWED WORKFLOW · VERSION ${item.version}</p><h1>${escape(item.title)}</h1><p class="lead">This file is for manual study only. Downloading it does not run a workflow, call an AI provider, or connect to any client system.</p><dl><dt>Support status</dt><dd>${escape(workflowSupportText(item, today))}${workflowSupport(item, today).state === "current" ? "" : " The environment and verification details below describe the last check, not current support."}</dd><dt>Goal</dt><dd>${readableText(escape(item.goal))}</dd><dt>Backgrounds</dt><dd>${readableText(escape(item.backgrounds))}</dd><dt>Prerequisites</dt><dd>${readableText(escape(item.prerequisites))}</dd><dt>Setup</dt><dd>${readableText(escape(item.setup))}</dd><dt>Supported environment</dt><dd>${readableText(escape(item.supportedEnvironment))}</dd><dt>Estimated cost</dt><dd>${readableText(escape(item.estimatedCost))}</dd><dt>Permissions</dt><dd>${readableText(escape(item.permissions))}</dd><dt>License</dt><dd>${readableText(escape(item.license))}</dd><dt>Owner</dt><dd>${readableText(escape(item.owner))}</dd><dt>Sources</dt><dd>${readableText(escape(item.sources))}</dd><dt>Rights</dt><dd>${readableText(escape(item.rights))}</dd><dt>Editorial reviewer</dt><dd>${readableText(escape(item.reviewer))}</dd><dt>Editorial review</dt><dd>${readableText(escape(item.reviewedOn))}</dd><dt>Last verification</dt><dd>${readableText(escape(item.lastVerification))}</dd><dt>Next review</dt><dd>${readableText(escape(item.nextReview))}</dd><dt>Readiness</dt><dd>${readableText(escape(item.readiness))}</dd><dt>Limitations</dt><dd>${readableText(escape(item.limitations))}</dd></dl><p><a class="button" href="/workflows/${escape(item.id)}/download?version=${item.version}">Download Markdown text</a></p><label for="workflow-copy">Select and copy the ${hostingText("synthetic", "sample")} workflow text</label><textarea id="workflow-copy" readonly rows="16">${escape(item.body)}</textarea><p><a href="/workflow-feedback/${escape(item.id)}">Save private feedback about this version</a></p><p class="small">${memberContributionsOn() ? `You can suggest an original improvement as a <a href="/contribute?workflow=${escape(item.id)}">private version-pinned improvement proposal</a>. It stays private until editorial acceptance and your separate choice to share it with signed-in members. Nothing in it is executed.` : `You can suggest an original improvement as a <a href="/contribute?workflow=${escape(item.id)}">private version-pinned sample proposal</a>. It will not be published or executed from this preview.`}</p></article>`,
  );
}
export function workflowFeedbackPage(
  item: WorkflowBundle | null,
  reports: WorkflowFeedback[],
  csrf: string,
  id: string,
  review: { configured: boolean; enabled: boolean } = {
    configured: false,
    enabled: false,
  },
) {
  const current = item
    ? reports.find((report) => report.workflowVersion === item.version)
    : undefined;
  const history = reports.filter(
    (report) => !item || report.workflowVersion !== item.version,
  );
  const withdraw = (report: WorkflowFeedback) =>
    `<form method="post" action="/workflow-feedback/${escape(id)}/withdraw">${hidden(csrf)}<input type="hidden" name="workflow_version" value="${report.workflowVersion}"><input type="hidden" name="revision" value="${report.revision}"><label><input type="checkbox" name="confirm" value="yes" required> Remove my private note for version ${report.workflowVersion}</label><button class="secondary" type="submit">Withdraw version ${report.workflowVersion} feedback</button></form>`;
  return page(
    "Private workflow feedback",
    `<nav class="breadcrumb"><a href="/workflows/${escape(id)}">← Workflow demonstration</a></nav><section class="reading"><p class="eyebrow">${hostingText("PRIVATE LOCAL PREVIEW", "PRIVATE LEARNING")} · SELF-REPORT ONLY</p><h1>Private feedback on ${escape(item?.title ?? id)}</h1><p class="lead">${review.configured ? "Saving this note does not share it. Only a separate unexpired request and exact moderator assignment can permit " + hostingText("local reading", "reading") + "." : "Only you can read this private note."} It is tied to one workflow version and is not a publication request, qualified review, formal assessment or workflow execution.</p>${item ? `<p>Current workflow version: ${item.version}. No AI provider or client system is connected.</p><form method="post" action="/workflow-feedback/${escape(id)}/save">${hidden(csrf)}<input type="hidden" name="workflow_version" value="${item.version}"><input type="hidden" name="revision" value="${current?.revision ?? 0}"><label for="workflow-note">Your private feedback on version ${item.version}</label><textarea id="workflow-note" name="note" maxlength="1000" required rows="6">${escape(current?.note ?? "")}</textarea><label><input type="checkbox" name="confirm" value="yes" required> I choose to save this note privately.</label><button type="submit">Save private feedback</button></form>${current ? `<p role="status">Your note for version ${item.version} is saved privately. You can correct or withdraw it.</p>${withdraw(current)}${review.enabled ? `<p><a class="button" href="/workflow-feedback/${escape(id)}/review">Request private review of this exact note</a></p>` : ""}` : ""}` : `<p role="status">This workflow version is unavailable. Your historical note remains private and can be withdrawn; nothing is migrated to a new version.</p>`}${review.configured ? `<p><a href="/workflow-feedback/review/history">My private review request history</a></p>` : ""}${history.length ? `<h2>Historical version notes</h2><ul>${history.map((report) => `<li><p>Version ${report.workflowVersion}: historical private note; it is not current or reviewed.</p><p>${escape(report.note)}</p>${withdraw(report)}</li>`).join("")}</ul>` : ""}</section>`,
  );
}
export function libraryPage(
  items: ContentVersion[],
  filters: { q: string; goal?: string; background?: string; domain?: string },
  history: LessonActivity[] = [],
) {
  const select = (
    name: string,
    label: string,
    options: object,
    chosen?: string,
  ) =>
    `<label for="library-${name}">${label}</label><select id="library-${name}" name="${name}"><option value="">All</option>${Object.entries(
      options,
    )
      .map(
        ([value, text]) =>
          `<option value="${value}"${chosen === value ? " selected" : ""}>${escape(text)}</option>`,
      )
      .join("")}</select>`;
  return page(
    "Published learning library",
    `<section class="lesson-heading"><p class="eyebrow">${hostingText("LOCAL PREVIEW · ", "")}PUBLISHED VERSIONS ONLY</p><h1>Learning library</h1><p class="lead">Search published learning content. Drafts and retired versions are hidden; completion is not formal assessment.</p><form method="get" action="/library"><label for="library-q">Search lessons and exercises</label><input id="library-q" name="q" value="${escape(filters.q)}" maxlength="100">${select("goal", "Goal", GOALS, filters.goal)}${select("background", "Background", BACKGROUNDS, filters.background)}${select("domain", "Domain", DOMAINS, filters.domain)}<button type="submit">Search</button></form></section><section aria-label="Published content"><ul>${items.map((item) => `<li><a href="/library/${escape(item.id)}">${escape(item.title)}</a> · ${escape(item.kind)} · version ${item.version} · ${escape(item.origin)}</li>`).join("")}</ul>${items.length ? "" : "<p>No published content matches. Try another search or return to your learning path.</p>"}</section><section aria-labelledby="reading-history-title"><h2 id="reading-history-title">Your private lesson history</h2><p>Opening a page records only that it opened. Starting and completing are separate actions; completion is your own report, not a skill assessment.</p>${history.length ? `<ul>${history.map((entry) => `<li>${escape(hostingText(entry.contentId, entry.title ?? "Earlier lesson"))} · version ${entry.contentVersion} · ${escape(lessonActivityStatus(entry))} · ${entry.available ? `<a href="/library/${encodeURIComponent(entry.contentId)}?version=${entry.contentVersion}">Current lesson available</a>` : "This version is unavailable; your history remains saved"}</li>`).join("")}</ul>` : "<p>No lesson has been opened for this account yet.</p>"}</section><p><a href="/learn">Return to your learning path</a></p>`,
  );
}
function lessonActivityStatus(activity: LessonActivity) {
  if (activity.selfAssessedAt) return "Self-assessed complete";
  if (activity.startedAt) return "Started";
  return "Opened in reader";
}
export function contentPreview(
  item: ContentVersion,
  staff: boolean,
  csrf = "",
  activity?: LessonActivity,
) {
  const assignment = isReviewedAssignment(item);
  const workspace =
    item.id === LEARNING_WORKSPACE_CONTENT.id &&
    item.version === LEARNING_WORKSPACE_CONTENT.version &&
    item.origin === "curated" &&
    item.sources.endsWith(
      `bundle SHA-256 ${LEARNING_WORKSPACE_CONTENT.fileHash}.`,
    );
  const reviewed = isReviewedFoundation(item) || assignment || workspace;
  const base = `/editor/library/${encodeURIComponent(item.id)}/${item.version}`;
  const learning =
    !staff && item.kind === "lesson"
      ? `<section aria-labelledby="reader-progress-title"><h2 id="reader-progress-title">Your private reading activity</h2><p role="status">${activity ? escape(lessonActivityStatus(activity)) : "Opening not confirmed"} · version ${item.version}</p><p>Opening this text does not prove it was read or understood. No qualified reviewer has assessed this lesson.</p><p><a href="/library/${encodeURIComponent(item.id)}/study">Try a ${hostingText("locally ", "")}simulated study reflection</a> · <a href="/library/${encodeURIComponent(item.id)}/practice">Open private ${hostingText("sample ", "")}practice</a> · <a href="/library/${encodeURIComponent(item.id)}/practice-session">Try a private practice session</a></p>${activity && !activity.startedAt ? `<form method="post" action="/library/${encodeURIComponent(item.id)}/progress">${hidden(csrf)}<input type="hidden" name="content_version" value="${item.version}"><button type="submit" name="intent" value="start">Start this lesson</button></form>` : ""}${activity?.startedAt && !activity.selfAssessedAt ? `<form method="post" action="/library/${encodeURIComponent(item.id)}/progress">${hidden(csrf)}<input type="hidden" name="content_version" value="${item.version}"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>${reviewed ? "I have finished reading this lesson; this is my own report." : "I have finished reading this sample lesson; this is my own report."}</span></label><button type="submit" name="intent" value="complete">Mark self-assessed complete</button></form>` : ""}${activity?.selfAssessedAt ? `<p><a href="/progress">${reviewed ? "Report whether this lesson helped your next step" : "Report whether this sample helped your next step"}</a></p>` : ""}</section>`
      : "";
  return page(
    item.title,
    `<nav class="breadcrumb"><a href="${staff ? "/editor/library" : "/library"}">← ${staff ? "Staff content" : "Learning library"}</a></nav><article class="reading"><p class="eyebrow">${staff ? "STAFF PREVIEW · " : assignment ? "REVIEWED ASSIGNMENT · " : reviewed ? "REVIEWED FOUNDATION · " : hostingText("LOCAL PUBLISHED PREVIEW · ", "PUBLISHED SAMPLE · ")}${escape(item.state.toUpperCase())} · VERSION ${item.version}</p><h1>${escape(item.title)}</h1><p>${escape(item.kind)} · ${escape(item.origin)}</p>${assignment ? "<p>Ordinary reviewed assignment with an invented brief and practice rubric. Source/editorial review is separate from feedback on your private response; no formal assessment, coding or paid plan is required.</p>" : ""}${!staff && item.kind === "lesson" ? (workspace ? "<p>This catalog text is an overview of the full instructional bundle. Open the learning workspace for the six lessons and practice. Completion is self-reported learning, not accreditation or formal assessment.</p>" : reviewed ? "<p>Ordinary foundation education · editorial/source/rights review. The text below is the primary reading format. Completion is self-reported learning, not accreditation or formal assessment.</p>" : hostingText("<p>Readable sample text · synthetic local preview. This sample is separate from the reviewed foundation lessons.</p>", "<p>Readable sample text. This sample is separate from the reviewed foundation lessons.</p>")) : ""}<dl><dt>Owner</dt><dd>${readableText(escape(item.owner))}</dd><dt>Sources</dt><dd>${readableText(escape(item.sources))}</dd><dt>Rights</dt><dd>${readableText(escape(item.rights))}</dd><dt>Goals</dt><dd>${escape(item.goals.join(", ") || "All")}</dd><dt>Backgrounds</dt><dd>${escape(item.backgrounds.join(", ") || "All")}</dd><dt>Domains</dt><dd>${escape(item.domains.join(", ") || "All")}</dd><dt>Suggested experience</dt><dd>${escape(EXPERIENCE[item.minimumExperience ?? "new"])} (self-reported)</dd><dt>Prerequisites</dt><dd>${escape(prerequisiteDescription(item, "None", staff))}</dd><dt>Review date</dt><dd>${item.reviewedAt ? readableDay(item.reviewedAt) : "Pending"}</dd></dl>${item.requiresQualifiedSignoff ? '<p role="status">Qualified curriculum and domain sign-off is pending. This draft cannot be approved or published.</p>' : ""}${workspace ? (staff ? '<p><a href="/editor/library/learning-workspace/bundle">Inspect the complete teaching bundle (JSON)</a>. Review the full instruction before an editorial decision.</p>' : '<p>This page is the course overview. <a href="/learn">Open the learning workspace</a> for all six lessons, practice and your private writing.</p>') : ""}<h2>Content text</h2><pre class="content-text">${escape(item.body)}</pre>${item.rubric ? `<h2>Versioned rubric ${item.rubricVersion}</h2><pre class="content-text">${escape(item.rubric)}</pre>` : ""}${learning}${staff ? `<section aria-label="Content workflow"><form method="post" action="${base}/submit">${hidden(csrf)}<button>Submit for review</button></form><form method="post" action="${base}/approve">${hidden(csrf)}<label class="check"><input type="checkbox" name="rights_confirmed" value="yes" required><span>${reviewed ? `I checked the sources and rights for this ordinary educational ${item.kind}.` : "I checked the source and rights statement for this synthetic item."}</span></label><button>${reviewed ? "Approve editorial review" : "Approve synthetic review"}</button></form><form method="post" action="${base}/publish">${hidden(csrf)}<button>${reviewed ? `Publish reviewed ${item.kind}` : hostingText("Publish to local library", "Publish to library")}</button></form><form method="post" action="/editor/library/${encodeURIComponent(item.id)}/retire">${hidden(csrf)}<button>Retire published versions</button></form></section>` : ""}</article>`,
  );
}
export function studyReflectionPage(
  item: ContentVersion,
  goal: Learner["goal"],
  csrf: string,
  feedback: string | null = null,
  error: string | null = null,
) {
  const source = `${item.id} · version ${item.version}`;
  return page(
    `Study reflection · ${item.title}`,
    `<nav class="breadcrumb"><a href="/library/${encodeURIComponent(item.id)}">← Current lesson</a></nav><section class="reading"><p class="eyebrow">${hostingText("LOCAL STUDY PREVIEW · LOCALLY SIMULATED", "STUDY · SIMULATED")}</p><h1>Study reflection</h1><p>${isReviewedFoundation(item) ? "This source is an ordinary editorially reviewed foundation lesson. This optional reflection is simulated; it does not assess competence." : hostingText("This published sample is synthetic and has not received qualified foundation sign-off.", "This published sample is invented and has not received qualified foundation sign-off.")} No live AI provider, paid allowance or formal reviewer is connected.${hostingText(" Use invented information only.", "")}</p><p>Your current goal: ${escape(GOALS[goal])}. No career path is required.</p><h2>Source: ${escape(source)}</h2><pre class="content-text">${escape(item.body)}</pre><p>Which idea from this source could help with your goal, and what would you check before using it?</p>${error ? notice([error]) : ""}${feedback !== null ? `<section aria-labelledby="study-feedback-title"><h2 id="study-feedback-title">Compare your reflection with the source</h2><p>Your words: ${escape(feedback)}</p><p>Return to ${escape(source)} above. Does your example rely on a fact the source did not supply? What would a person need to verify?</p><p>This ${hostingText("deterministic ", "")}prompt is not a competence assessment, generated answer or formal review. Your reflection was not saved or sent to an AI provider; opening this page again will clear it.</p></section>` : ""}<form method="post" action="/library/${encodeURIComponent(item.id)}/study">${hidden(csrf)}<input type="hidden" name="content_version" value="${item.version}"><label for="reflection">${hostingText("Your short reflection (sample information only)", "Your short reflection")}</label><textarea id="reflection" name="reflection" maxlength="1000" required></textarea>${inputConfirmation('<label class="check"><input type="checkbox" name="synthetic" value="yes" required><span>I used only invented or sample information.</span></label>')}<button type="submit">Compare with source</button></form><p>Your reflection is processed only for this response. It is not saved as lesson progress. <a href="/library/${encodeURIComponent(item.id)}/study/question">Ask a question about this lesson</a> · <a href="/library">Return to the learning library</a>.</p></section>`,
  );
}
export function practiceSessionRecoveryPage(title: string, message: string) {
  return page(
    title,
    `<section class="reading"><h1>${escape(title)}</h1><p>${escape(message)}</p><p><a href="/practice-sessions">Inspect private session history</a> · <a href="/library">Open the learning library</a></p></section>`,
  );
}
export function practiceSessionAllowanceNeededPage() {
  return page(
    "Session not started",
    `<section class="reading"><h1>Session not started</h1><p role="status">Starting a new session uses one of this month's practice sessions. You haven't claimed this month's practice sessions, or you've used them all, so no new session was created. Sessions you've already started stay open.</p><p><a href="/member/study-allowance">Check your monthly allowance</a> · <a href="/practice-sessions">Inspect private session history</a></p></section>`,
  );
}
export function practiceSessionStartPage(
  source: PracticeSessionSource,
  csrf: string,
  usesAllowance = false,
) {
  const startForm = (promptVersion: string, label: string, kind: string) =>
    `<form method="post" action="/library/${encodeURIComponent(source.contentId)}/practice-session/start" data-practice-purpose="${promptVersion === source.interview.promptVersion ? "interview" : "lesson"}">${hidden(csrf)}<input type="hidden" name="content_version" value="${source.contentVersion}"><input type="hidden" name="goal" value="${escape(source.goal)}"><input type="hidden" name="prompt_version" value="${escape(promptVersion)}">${inputConfirmation(`<label class="check"><input type="checkbox" name="synthetic" value="yes" required><span>I want to start private sample ${kind} using only invented or sample information.</span></label>`)}<button type="submit">${escape(label)}</button></form>`;
  return page(
    "Start private practice session",
    `<nav class="breadcrumb"><a href="/library/${encodeURIComponent(source.contentId)}">← Current lesson</a> · <a href="/practice-sessions">Private session history</a></nav><section class="reading"><p class="eyebrow">${hostingText("LOCAL PRACTICE · SIMULATED · UNREVIEWED · SAMPLE ONLY", "PRACTICE · SIMULATED · UNREVIEWED")}</p><h1>Start private practice session</h1><h2>${escape(source.title)}</h2><p>Source ${escape(source.contentId)} · version ${source.contentVersion}. Goal: ${escape(GOALS[source.goal])}. Prompt version: ${escape(source.promptVersion)}.</p><p>Opt into a private conversation${hostingText(" using invented or sample information only", "")}. Each saved response receives one ${hostingText("deterministic local ", "")}source comparison. No live AI provider, paid allowance or qualified reviewer is connected. This simulation cannot judge competence.</p><p>A session holds up to ${exchangeLimitOf(source)} response/comparison pairs, or ${exchangeLimitOf(source) * 2} visible turns. These initial instructions do not count. Saved pairs stay in order and cannot be overwritten. Starting again returns the same exact source, goal and prompt slot.</p>${usesAllowance ? `<p>Starting a new session uses one of <a href="/member/study-allowance">your monthly practice sessions</a>. Returning to this session doesn't use another.</p>` : ""}<h2>Permitted source excerpt</h2><pre class="content-text">${escape(source.sourceExcerpt)}</pre><h2>Practice prompt</h2><p>${escape(source.prompt)}</p>${startForm(source.promptVersion, "Start or return to private session", "practice")}<h2>Optional interview practice</h2><p>If you'd like, try the same lesson as an invented interview question instead. It's a separate session with its own prompt version (${escape(source.interview.promptVersion)}) and the same 30-turn limit. Nobody chooses this for you, and your background or goal doesn't change it. ${interviewNotice.replace("This interview practice", "It")} There's no score.</p><h3>Interview prompt</h3><p>${escape(source.interview.prompt)}</p>${startForm(source.interview.promptVersion, "Start or return to interview practice", "interview practice")}<p>Your saved responses, comparisons and excerpts remain private until withdrawal or account deletion. Withdrawal keeps a content-free marker and cannot be undone. Previously downloaded copies cannot be recalled.</p><p><a href="/library/${encodeURIComponent(source.contentId)}/practice">Open one-note practice</a></p></section>`,
  );
}
export function practiceSessionHistoryPage(
  history: {
    items: PracticeSessionSummary[];
    nextCursor: string | null;
  },
  coach?: CoachPracticeState,
) {
  return page(
    "Private session history",
    `<section class="reading"><h1>Private session history</h1><p>Only your signed-in account can read these ${hostingText("local sample", "practice")} sessions. Each page lists at most 20 sessions. Stored pairs remain tied to their exact source, goal and prompt; unavailable sources do not generate new comparisons.</p>${history.items.length ? `<ol aria-label="Saved practice sessions">${history.items.map((item) => `<li><a href="/practice-sessions/${encodeURIComponent(item.id)}">${escape(item.contentId)} · version ${item.contentVersion} · ${escape(GOALS[item.goal])}</a><p>${practicePurposeLabel(item.promptVersion)} · prompt ${escape(item.promptVersion)} · started ${timeTag(item.createdAt)}${item.withdrawnAt ? ` · Withdrawn ${timeTag(item.withdrawnAt)}; response, comparison and excerpt text removed` : " · Private retained session"}</p></li>`).join("")}</ol>` : "<p>No private sessions are saved yet. Choose a published sample lesson to opt in.</p>"}${history.nextCursor ? `<p><a href="/practice-sessions?after=${encodeURIComponent(history.nextCursor)}">Next session page</a></p>` : ""}${coach ? coachPracticeSection(coach) : ""}<p><a href="/learn">Return to learning</a> · <a href="/member/export">${privateRecordsLabel()}</a> · <a href="/practice">One-note practice history</a> · <a href="/library">Learning library</a></p></section>`,
  );
}
// #189 PRACTICE-HOLD-03: the same wording as a sample request's test outcome.
function practiceTestOutcome(
  value: NonNullable<NonNullable<PracticeSuggestionView["testOutcome"]>>,
) {
  return `<p role="status" data-practice-suggestion-test-outcome>A test outcome was recorded for this held suggestion on ${value.decidedAt.toISOString().slice(0, 10)}: ${value.outcome === "test-executed" ? "it ran" : "it did not run"}, ${value.reason === "matching-test-record" ? "matched to an invented test record" : "recorded as an operator test exercise"}. This is a test record only. No AI provider confirmed it, nothing was charged, released or retried, no suggestion was added, and the request stays held.</p>`;
}
// #200 PRACTICE-AI: one optional simulated suggestion per saved pair.
function practiceSuggestionBlock(
  detail: PracticeSessionDetail,
  pair: PracticeSessionExchange,
  base: string,
  csrf: string,
) {
  const suggestion = pair.suggestion;
  if (suggestion?.state === "ready")
    return `<section aria-label="Simulated AI suggestion for pair ${pair.sequence}"><h3>Simulated AI suggestion · not reviewed by a person</h3><p data-practice-suggestion>${escape(String(suggestion.text))}</p><p class="small">From the local test provider on this service, not a live AI service. No score. Requested ${timeTag(suggestion.requestedAt)}.</p></section>`;
  if (suggestion?.state === "rejected")
    return `<p role="status" data-practice-suggestion-state="rejected">The simulated AI suggestion for this pair was rejected. It didn't quote your words and ${escape(detail.contentId)} version ${detail.contentVersion} correctly, didn't say it was uncertain, or tried to score you. Nothing from it was kept, and it isn't requested again.</p>`;
  if (suggestion?.state === "unknown")
    return `<p role="status" data-practice-suggestion-state="unknown">The outcome of the simulated AI suggestion for this pair isn't known. It isn't requested again, and nothing was scored.</p>${suggestion.testOutcome ? practiceTestOutcome(suggestion.testOutcome) : ""}`;
  if (
    detail.suggestions !== "available" ||
    (detail.availability !== "available" && detail.availability !== "full")
  )
    return "";
  return `<form method="post" action="${base}/pairs/${pair.sequence}/suggestion">${hidden(csrf)}<p class="small">Optional. The local test provider on this service writes one suggestion that quotes your words and ${escape(detail.contentId)} version ${detail.contentVersion}. A person doesn't review it, and it gives no score. While it runs it counts as one of your 3 unfinished AI requests.</p><button type="submit" class="secondary">Ask for a simulated AI suggestion on pair ${pair.sequence}</button></form>`;
}
export function practiceSessionPage(
  detail: PracticeSessionDetail,
  csrf: string,
) {
  const status = {
    available: `You can add the next ${hostingText("invented ", "")}response.`,
    "source-unavailable":
      "This exact source or your current goal is unavailable for continuation. Saved pairs are read-only. Restore the same goal only if the pinned source is still eligible.",
    "unknown-template":
      "This pinned prompt version is unavailable. Saved pairs are read-only; no new comparison can be generated.",
    withdrawn:
      "Session withdrawn. All response, comparison and excerpt text was removed. Only content-free source, goal, version and time metadata remains. This slot cannot be restarted.",
    full: `Session complete: ${exchangeLimitOf(detail)} pairs / ${exchangeLimitOf(detail) * 2} visible turns. This session cannot accept another response.`,
  }[detail.availability];
  const base = `/practice-sessions/${encodeURIComponent(detail.id)}`;
  const withdrawn = detail.availability === "withdrawn";
  return page(
    "Private practice session",
    `<nav class="breadcrumb"><a href="/practice-sessions">← Private session history</a> · <a href="/learn">Return to learning</a> · <a href="/library">Learning library</a></nav><section class="reading"><p class="eyebrow">${hostingText("LOCAL PRACTICE · SIMULATED · UNREVIEWED · SAMPLE ONLY", "PRACTICE · SIMULATED · UNREVIEWED")}</p><h1>Private practice session</h1><p>Source ${escape(detail.contentId)} · version ${detail.contentVersion}. Goal: ${escape(GOALS[detail.goal])}. Prompt version: ${escape(detail.promptVersion)}. Started ${timeTag(detail.createdAt)}.</p><p>Purpose: ${isInterviewPractice(detail.promptVersion) ? `optional interview practice. ${interviewNotice.replace("This interview practice", "It")}` : "lesson practice."}</p><p>No live AI provider, paid allowance or qualified reviewer is connected. These ${hostingText("deterministic ", "")}comparisons cannot judge competence; there is insufficient evidence for formal assessment.</p><p role="status">${escape(status)}</p>${!withdrawn && detail.suggestions === "paused" ? "<p>Simulated AI suggestions are paused on this service. Nothing new can be requested.</p>" : ""}${withdrawn ? `<p>Withdrawn ${timeTag(detail.withdrawnAt!)}.</p>` : `<h2>${escape(detail.title)}</h2>${detail.prompt ? `<h2>Practice prompt</h2><p>${escape(detail.prompt)}</p>` : ""}<p>${detail.exchanges.length} of ${exchangeLimitOf(detail)} saved pairs · ${detail.exchanges.length * 2} of ${exchangeLimitOf(detail) * 2} visible turns. Initial instructions do not count.</p>${detail.exchanges.length ? `<ol aria-label="Saved response and comparison pairs">${detail.exchanges.map((pair) => `<li><article id="pair-${pair.sequence}" aria-label="Pair ${pair.sequence}"><h2>Pair ${pair.sequence}</h2><h3>Your response · turn ${pair.sequence * 2 - 1}</h3><pre class="content-text" data-practice-response>${escape(pair.response)}</pre><h3>${hostingText("Local comparison", "Comparison")} · turn ${pair.sequence * 2}</h3><pre class="content-text" data-practice-comparison>${escape(practiceComparison(pair.comparison))}</pre><h4>Exact source excerpt · ${escape(detail.contentId)} · version ${detail.contentVersion}</h4><pre class="content-text">${escape(pair.sourceExcerpt)}</pre><p class="small">Saved ${timeTag(pair.acceptedAt)} · simulated, unreviewed and uncertain.</p>${practiceSuggestionBlock(detail, pair, base, csrf)}</article></li>`).join("")}</ol>` : "<p>No responses saved yet.</p>"}${detail.availability === "available" && detail.nextSequence !== null ? `<form method="post" action="${base}/responses">${hidden(csrf)}<input type="hidden" name="expected_sequence" value="${detail.nextSequence}"><label for="session-response">Your next ${hostingText("sample ", "")}response (up to 1,000 characters)</label><textarea id="session-response" name="response" maxlength="1000" required></textarea>${inputConfirmation('<label class="check"><input type="checkbox" name="synthetic" value="yes" required><span>I used only invented or sample information and want to save this response.</span></label>')}<button type="submit">Save response and compare</button></form>` : ""}<form method="post" action="${base}/withdraw">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Remove all response, comparison and source-excerpt text from this exact session. Keep a content-free marker.</span></label><button type="submit" class="secondary">Withdraw session text</button></form>`}<p><a href="/member/export">${privateRecordsLabel()}</a></p><p>Withdrawal removes saved text from ${hostingText("this local preview", "this Azure-hosted service")}. Previously downloaded copies and hosted backup erasure are outside this preview.</p></section>`,
  );
}
export function privatePracticePage(
  source: PracticeSource,
  csrf: string,
  error: string | null = null,
  attempted = "",
) {
  const prompt = {
    everyday:
      "Where might this source help in an everyday situation, and what detail would you verify first?",
    work: "Where might this source help in professional work, and what detail would you verify first?",
    build:
      "How might you apply this source in a small build, and what detail would you verify first?",
  }[source.goal];
  const response = source.response;
  const withdrawn = source.withdrawnAt !== null;
  return page(
    `Private ${hostingText("sample ", "")}practice · ${source.title}`,
    `<nav class="breadcrumb"><a href="/library/${encodeURIComponent(source.id)}">← Current lesson</a> · <a href="/practice">Private practice history</a></nav><section class="reading"><p class="eyebrow">${hostingText("LOCAL PRACTICE · SIMULATED · UNREVIEWED · SAMPLE ONLY", "PRACTICE · SIMULATED · UNREVIEWED")}</p><h1>Private ${hostingText("sample ", "")}practice</h1><p><a href="/library/${encodeURIComponent(source.id)}/practice-session">Try a private practice session</a> for several saved responses and ${hostingText("local ", "")}comparisons.</p><p>Published lesson ${escape(source.id)} · version ${source.version}. No live AI provider or formal reviewer is connected.</p><p>${hostingText("Use invented or sample information only. ", "")}A saved note stays private to this exact lesson version until you withdraw it or delete your account. It is not the separate, unsaved study reflection.</p><h2>Permitted source</h2><pre class="content-text">${escape(source.body)}</pre><h2>Practice prompt</h2><p>${escape(prompt)}</p>${error ? notice([error]) : ""}${withdrawn ? `<p role="status">This version's private note was withdrawn. Its response and comparison are no longer available, and this version cannot accept another note. <a href="/practice">Inspect private practice history</a>.</p>` : response !== null ? `<section aria-labelledby="practice-feedback-title"><h2 id="practice-feedback-title">Your saved ${hostingText("sample", "note")} and source comparison</h2><p>Your words: ${escape(response)}</p><p>Compare those words with ${escape(source.id)} · version ${source.version} above. Which part is supported by the source, and which detail still needs checking?</p><p>This ${hostingText("deterministic ", "")}prompt is not an evaluation. There is insufficient evidence here to judge competence or provide formal assessment.</p><p>This version accepts one note. Reloading shows the saved note; a different response cannot overwrite it.</p></section>` : `<form method="post" action="/library/${encodeURIComponent(source.id)}/practice">${hidden(csrf)}<input type="hidden" name="content_version" value="${source.version}"><label for="practice-response">Your ${hostingText("sample ", "")}response (up to 1,000 characters)</label><textarea id="practice-response" name="response" maxlength="1000" required>${escape(attempted)}</textarea>${inputConfirmation('<label class="check"><input type="checkbox" name="synthetic" value="yes" required><span>I used only invented or sample information and want to save this private note.</span></label>')}<button type="submit">Save private practice</button></form>`}<p><a href="/library">Return to the learning library</a></p></section>`,
  );
}
export function privatePracticeHistoryPage(
  history: PracticeHistory[],
  csrf: string,
) {
  return page(
    "Private practice history",
    `<section class="reading"><h1>Private practice history</h1><p><a href="/practice-sessions">Private session history</a></p><p>These ${hostingText("sample ", "")}responses are visible only in your signed-in account. You can withdraw one response; a content-free withdrawn marker remains for that exact version until account deletion and prevents another note in that slot. A source that has changed remains tied to its original version; no new feedback is generated for an unavailable version.</p>${
      history.length
        ? `<ul>${history
            .map(
              (entry) =>
                `<li><strong>${escape(entry.title)}</strong> · ${escape(entry.id)} · version ${entry.version} · ${entry.withdrawnAt ? `<span role="status">Withdrawn ${timeTag(entry.withdrawnAt)}</span>${entry.available ? "" : " · Source unavailable"}<p>The response and source comparison were removed. This version cannot accept another note.</p>` : `${entry.available ? `<a href="/library/${encodeURIComponent(entry.id)}/practice">Current source and saved comparison</a>` : "Source unavailable; saved private note only"}<p>Your saved words: ${escape(entry.response!)}</p><form method="post" action="/practice/${encodeURIComponent(entry.id)}/${entry.version}/withdraw">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Withdraw this exact version's private note. Its response and comparison will be removed; a content-free marker remains until account deletion.</span></label><button type="submit">Withdraw private note</button></form>`}</li>`,
            )
            .join("")}</ul>`
        : "<p>No private practice is saved yet.</p>"
    }<p><a href="/learn">Return to learning</a> · <a href="/library">Learning library</a></p></section>`,
  );
}
export function staffLibraryPage(
  items: ContentVersion[],
  csrf: string,
  attempted: Record<string, unknown> = {},
  errors: string[] = [],
) {
  const value = (name: string) =>
    typeof attempted[name] === "string" ? escape(attempted[name]) : "";
  const selected = (name: string) => {
    const raw = attempted[name];
    return Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  };
  const tagChecks = (
    name: string,
    label: string,
    choices: Record<string, string>,
  ) =>
    `<fieldset><legend>${label}</legend><div class="option-grid">${Object.entries(
      choices,
    )
      .map(
        ([key, description]) =>
          `<label class="check"><input type="checkbox" name="${name}" value="${key}"${selected(name).includes(key) ? " checked" : ""}><span>${escape(description)}</span></label>`,
      )
      .join("")}</div></fieldset>`;
  const option = (name: string, key: string, label: string, fallback: string) =>
    `<option value="${key}"${(value(name) || fallback) === key ? " selected" : ""}>${label}</option>`;
  return page(
    "Staff content drafts",
    `<section class="lesson-heading"><p class="eyebrow">${hostingText("LOCAL STAFF PREVIEW", "STAFF PREVIEW")}</p><h1>Content workflow</h1><p><a href="/review/worklist">Your sample feedback worklist</a> (reviewer access required)</p><p>Original PLAN-004 version 1 drafts retain their qualified-signoff hold. Reviewed version 2 foundation lessons use ordinary editorial/source/rights review, not formal assessment.</p><section aria-label="Reviewed foundation import"><h2>Reviewed foundation lessons</h2><p>Import six version 2 lessons from the 27 October editorial pack. Importing does not publish or overwrite earlier versions. A distinct current reviewer must check sources and rights before an editor publishes.</p><form method="post" action="/editor/library/foundation">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Import the six reviewed lessons as drafts.</span></label><button type="submit">Import six reviewed foundation drafts</button></form></section><section aria-label="Reviewed assignment import"><h2>Reviewed practice assignments</h2><p>Import two version 2 assignments as drafts. Importing does not publish or overwrite earlier versions. A distinct current reviewer checks sources and rights; the preparation checklist uses FND-002 version 2 and FND-003 version 2 self-reported completion. No paid plan, coding or job is required.</p><form method="post" action="/editor/library/assignments">${hidden(csrf)}<label class="check"><input type="checkbox" name="confirm" value="yes" required><span>Import the two reviewed assignments as drafts.</span></label><button type="submit">Import two reviewed assignment drafts</button></form></section></section><ul>${items.map((item) => `<li><a href="/editor/library/${escape(item.id)}/${item.version}">${escape(item.title)}</a> · ${escape(item.state)} · version ${item.version}</li>`).join("")}</ul><section>${errors.length ? "<h2>Draft not saved</h2>" : ""}<h2>Create a synthetic draft</h2>${notice(errors)}<form method="post" action="/editor/library">${hidden(csrf)}<label for="content-id">Content ID</label><input id="content-id" name="id" value="${value("id")}" required pattern="[A-Z]{2,5}-[0-9]{3}"><label for="content-version">Version</label><input id="content-version" name="version" type="number" min="1" value="${value("version")}" required><label for="content-kind">Kind</label><select id="content-kind" name="kind">${option("kind", "lesson", "Lesson", "lesson")}${option("kind", "assignment", "Assignment", "lesson")}${option("kind", "workflow", "Workflow", "lesson")}${option("kind", "community", "Community", "lesson")}</select><label for="content-title">Title</label><input id="content-title" name="title" value="${value("title")}" required><label for="content-body">Body</label><textarea id="content-body" name="body" required>${value("body")}</textarea><label for="content-owner">Owner</label><input id="content-owner" name="owner" value="${value("owner")}" required><label for="content-sources">Sources</label><input id="content-sources" name="sources" value="${value("sources")}" required><label for="content-rights">Rights</label><input id="content-rights" name="rights" value="${value("rights")}" required><p class="small">Audience tags are optional. Leaving a group empty means any learner in that group. These labels do not grant staff or paid access.</p>${tagChecks("goals", "Goal tags (optional)", GOALS)}${tagChecks("backgrounds", "Background tags (optional)", BACKGROUNDS)}${tagChecks("domains", "Domain tags (optional)", DOMAINS)}<label for="content-minimum-experience">Suggested experience</label><select id="content-minimum-experience" name="minimum_experience">${option("minimum_experience", "new", "Just starting", "new")}${option("minimum_experience", "some", "Some practice", "new")}${option("minimum_experience", "experienced", "Experienced", "new")}</select><label for="content-prerequisites">Legacy prerequisite (optional)</label><input id="content-prerequisites" name="prerequisites" value="${value("prerequisites")}" placeholder="None or LOCAL-FIRST-EXERCISE-COMPLETE"><label for="content-structured-prerequisites">Structured prerequisites JSON (optional)</label><textarea id="content-structured-prerequisites" name="structured_prerequisites" rows="5" placeholder='{"schemaVersion":1,"all":[]}'>${value("structured_prerequisites")}</textarea><p class="small">Use one format only. Structured requirements name published synthetic lesson versions and observed started/self-assessed activity, or clear-instructions version 1 completion. Unknown or retired sources stay unavailable.</p><label for="content-rubric">Assignment rubric (optional)</label><textarea id="content-rubric" name="rubric" maxlength="10000">${value("rubric")}</textarea><label for="content-rubric-version">Rubric version (required with rubric)</label><input id="content-rubric-version" name="rubric_version" type="number" min="1" step="1" value="${value("rubric_version")}"><p class="small">Use both rubric fields for a synthetic assignment. Each new content version saves its own rubric; ${hostingText("this local sample", "this sample")} is not qualified instruction or formal human assessment.</p><button type="submit">Save draft</button></form></section>`,
  );
}
