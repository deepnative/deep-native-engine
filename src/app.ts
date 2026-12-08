import type { StudentAccounts } from "./student-accounts.ts";
import type { CoachingTermsStore } from "./coaching-terms.ts";
import type { CoachingAgreedChangesStore } from "./coaching-agreed-changes.ts";
import { termsPage } from "./demo-terms.ts";
import { mountAdministratorDiagnostics } from "./administrator-diagnostics-routes.ts";
import { OUTSIDE_MARKET_MESSAGE, servedCountry } from "./customer-market.ts";
import { workQueueTools } from "./administrator-work-waiting-views.ts";
import type { AdministratorDiagnostics } from "./administrator-diagnostics.ts";
import {
  invoiceResumeTarget,
  mountInvoiceSelection,
} from "./invoice-selection.ts";
import type { BillingProfileStore } from "./billing-profile.ts";
import { mountCoachingRoutes } from "./coaching-routes.ts";
import { mountCoachingAttention } from "./coaching-attention.ts";
import { mountAccountViews } from "./account-view-routes.ts";
import { mountCoachView } from "./coach-view-routes.ts";
import type { MemberSharing } from "./member-sharing.ts";
import { mountMemberSharing } from "./member-sharing-routes.ts";
import { mountMemberRecordAccess } from "./member-record-access-routes.ts";
import type { AgentChanges } from "./agent-changes.ts";
import type { AgentKeys } from "./agent-keys.ts";
import { mountAgentKeys } from "./agent-key-routes.ts";
import { mountMcp } from "./mcp-routes.ts";
import type { MemberRecordAccess } from "./member-record-access.ts";
import { mountAccountRoleAdmin } from "./account-role-admin-routes.ts";
import type { AccountRoleAdmin } from "./account-role-admin.ts";
import type { CoachView } from "./coach-view.ts";
import { mountAdministratorEntry } from "./administrator-entry-routes.ts";
import type { AdministratorEntry } from "./administrator-entry.ts";
import {
  mountSimpleInvoiceRoutes,
  type InvoiceSender,
} from "./simple-invoice-routes.ts";
import type { SimpleInvoiceStore } from "./simple-invoice-store.ts";
import {
  mountTestProviderEvents,
  type TestProviderEvents,
} from "./test-provider-events.ts";
import { mountLearningWorkspaceRoutes } from "./learning-workspace-routes.ts";
import { mountLearningWorkspaceAssets } from "./learning-workspace-assets.ts";
import { mountLearningWorkspacePages } from "./learning-workspace-pages.ts";
import { mountLearningWorkspaceRecords } from "./learning-workspace-records.ts";
import type { LearningWorkspaceStore } from "./learning-workspace-store.ts";
import type { LearningWorkspacePublicationStore } from "./learning-workspace-publication.ts";
import {
  mountPublicationRoutes,
  mountPublicationStaffRoutes,
} from "./proposal-publication-routes.ts";
import type { PublicationStore } from "./proposal-publication.ts";
import { mountWorkflowReviewStaffRoutes } from "./workflow-review-staff-routes.ts";
import type { WorkflowReviewStaffStore } from "./workflow-review-staff.ts";
import type { StaffEntryStore } from "./staff-entry.ts";
import { mountStaffEntryRoutes } from "./staff-entry-routes.ts";
import { mountSupportAssignmentRoutes } from "./support-assignment-routes.ts";
import type { SupportAssignmentStore } from "./support-assignment.ts";
import { mountSampleAssignmentRoutes } from "./sample-assignment-routes.ts";
import { preparedSamplesEnabled } from "./prepared-samples.ts";
import type { AssignmentEvidenceStore } from "./assignment-evidence.ts";
import {
  holdLease,
  refusal,
  underLease,
  type AdmitCopy,
  type UploadAdmissionStore,
} from "./upload-admission.ts";
import { mountAssignmentEvidenceRoutes } from "./assignment-evidence-routes.ts";
import { mountPreparedSampleRoutes } from "./prepared-sample-routes.ts";
import type { PreparedSampleStore } from "./prepared-samples.ts";
import type { SampleAssignmentStore } from "./sample-assignment-values.ts";
import { mountEventCancellationRoutes } from "./event-cancellation-routes.ts";
import { mountEventAttendanceRoutes } from "./event-attendance-routes.ts";
import type { EventAttendanceRuntimeStore } from "./event-attendance.ts";
import type { EventCancellationStore } from "./event-cancellation-values.ts";
import { mountCircleGrantRoutes } from "./circle-grant-routes.ts";
import type { CircleGrantAdminStore } from "./circle-grant-values.ts";
import {
  SIGNED_OUT,
  STAFF_COOKIE,
  selectedStaffToken,
  staffCookie,
  staffFamily,
} from "./staff-entry-selection.ts";
import { setLandingNotice, takeLandingNotice } from "./landing-notice.ts";
import { mountReviewerWorklistRoutes } from "./reviewer-worklist-routes.ts";
import type { ReviewerWorklistStore } from "./reviewer-worklist.ts";
import { mountReviewTimeGrantRoutes } from "./review-time-grant-routes.ts";
import { mountSupportTimeGrantRoutes } from "./support-time-grant-routes.ts";
import type { supportTimeGrantAdminStore } from "./support-time-grant-admin.ts";
import type { SupportGrantAdministration } from "./support-time-grant-values.ts";
import type { reviewTimeGrantAdminStore } from "./review-time-grant-admin.ts";
import type { ReviewGrantAdministration } from "./review-time-grant-values.ts";
import { mountReviewTimeRoutes } from "./review-time-routes.ts";
import type { reviewTimeStore } from "./review-time-store.ts";
import { mountSampleFeedbackRoutes } from "./sample-feedback-routes.ts";
import type { SampleFeedbackStore } from "./sample-feedback.ts";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import {
  withHosting,
  withDemoSite,
  withMemberContributions,
  hostingText,
  inventedInputOnly,
} from "./hosting-presentation.ts";
import {
  adminMenuOnEveryPage,
  administrationClosedBody,
  administrationEndedBody,
  withAdministration,
} from "./administration-presentation.ts";
import { withCurrentPath } from "./navigation-presentation.ts";
import { NOT_OFFERED_BODY, hiddenOnHostedSite } from "./hosted-staff-flows.ts";
import {
  sharingHeaderSession,
  knownSignedIn,
  withMembership,
} from "./membership-presentation.ts";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { COOKIE, cookieOptions, token, csrf, validCsrf } from "./session.ts";
import {
  normalizedEmail,
  type MemberEmailAccess,
} from "./member-email-access.ts";
import { mountMemberEmailRoutes } from "./member-email-routes.ts";
import { mountMemberPasswordRoutes } from "./member-password-routes.ts";
import {
  anonymousWriteRefusal,
  type AnonymousWriteAdmissionStore,
  type AnonymousWriteKind,
} from "./anonymous-write-admission.ts";
import { visitorAddress } from "./visitor-address.ts";
import {
  acceptablePassword,
  type MemberPasswordAccess,
} from "./member-password-access.ts";
import { mountStarterGuidanceRoutes } from "./starter-guidance-routes.ts";
import {
  disabledSupportRequestStore,
  type SupportRequestStore,
} from "./support-requests.ts";
import { mountSupportRequestRoutes } from "./support-request-routes.ts";
import {
  profileStart,
  profileEdit,
  submission,
  type Fields,
  type ProfileEditResult,
} from "./validation.ts";
import {
  welcome,
  accountPage,
  deleteAccountPage,
  deleteConfirmed,
  billingOutcome,
  attemptOperationRecoveryPage,
  dashboard,
  privateProgressPage,
  evidencePage,
  evidenceExportPage,
  memberExportPage,
  localAiConsentPage,
  localAiControlPage,
  withPrerequisiteTitles,
  evidenceRevisionPage,
  lesson,
  readinessPage,
  offerHypothesesPage,
  libraryPage,
  workflowRegistryPage,
  workflowDetailPage,
  workflowUnavailablePage,
  workflowFeedbackPage,
  circlesPage,
  eventDiscoveryPage,
  eventDetailPage,
  contentPreview,
  studyReflectionPage,
  privatePracticePage,
  privatePracticeHistoryPage,
  practiceSessionStartPage,
  practiceSessionHistoryPage,
  practiceSessionPage,
  practiceSessionRecoveryPage,
  practiceSessionAllowanceNeededPage,
  staffLibraryPage,
  trackReadinessPage,
  tailoredReviewRequestPage,
  tailoredReviewUnavailablePage,
  expertRegistryPage,
  proposalListPage,
  proposalPreviewPage,
  proposalEditRecoveryPage,
  proposalChangesRecoveryPage,
  proposalSubmissionRecoveryPage,
  proposalOperationRecoveryPage,
  moderationPage,
  milestonesPage,
  careerPage,
  errorPage,
  page,
  localAiLimitPage,
  localAiCeilingPage,
  circleMembershipRecoveryPage,
  usefulnessRecoveryPage,
  assignmentAttemptsPage,
  assignmentAttemptPage as assignmentAttemptView,
  assignmentComparisonPage,
  assignmentPortfolioStatement,
  assignmentWriteRecoveryPage,
  assignmentReflectionRecoveryPage,
  exerciseWriteRecoveryPage,
  starterRecordPage,
  assignmentReadinessPage,
  availabilityPage,
  sampleHoldReceiptPage,
  sampleHoldRecoveryPage,
  manualObservationPage,
} from "./views.ts";
import {
  LessonActivityUnavailable,
  type Store,
  type Learner,
  type Exercise,
  type ExerciseHistory,
} from "./store.ts";
import { eligibleAssignments, recommendLesson } from "./assignment-choice.ts";
import {
  validPrerequisiteSpec,
  type PrerequisiteSpec,
} from "./prerequisites.ts";
import { activityItems } from "./progress.ts";
import { parseMilestone, validMilestoneId } from "./milestones.ts";
import {
  disabledCareerStore,
  parseCareerEntry,
  parseCareerDraft,
  validCareerId,
  type CareerStore,
} from "./career.ts";
import {
  adapterReadiness,
  type AdapterReadiness,
  type ApplicationMode,
} from "./adapters.ts";
import {
  disabledAuthorizationStore,
  type AuthorizationStore,
} from "./authorization.ts";
import {
  disabledEvidenceStore,
  EVIDENCE_NAME_HELP,
  validEvidenceName,
  MAX_EVIDENCE_BYTES,
  type EvidenceStore,
} from "./evidence.ts";
import {
  disabledLocalAiConsentStore,
  type LocalAiConsentStore,
} from "./local-ai-consent.ts";
import type { LocalAiControlStore } from "./local-ai-control.ts";
import { FOUNDATION_ACCESS, COACHING_OFFERS } from "./offers.ts";
import type { FoundationImportStore } from "./foundation-import.ts";
import {
  disabledCatalogStore,
  type CatalogStore,
  type DraftContent,
} from "./catalog.ts";
import { disabledTrackStore, type TrackStore } from "./track-readiness.ts";
import { BACKGROUNDS, DOMAINS, GOALS, LESSON, type Domain } from "./content.ts";
import {
  disabledProposalStore,
  validProposal,
  type ProposalStore,
} from "./proposals.ts";
import { proposalNotSavedPage } from "./member-record-admission-views.ts";
import {
  retiredWorkflows,
  workflowBundle,
  workflowRegistry,
} from "./workflow-registry.ts";
import {
  disabledWorkflowFeedbackStore,
  parseWorkflowFeedback,
  type WorkflowFeedbackStore,
} from "./workflow-feedback.ts";
import type { WorkflowReviewStore } from "./workflow-review.ts";
import { mountWorkflowReviewRoutes } from "./workflow-review-routes.ts";
import {
  circleReplySummaries,
  registerCircleDiscussion,
} from "./circle-discussion-routes.ts";
import { disabledProgramStore, type ProgramStore } from "./program-values.ts";
import { mountProgramRoutes } from "./program-routes.ts";
import type { InvoiceRetention } from "./invoice-retention.ts";
import { programResumeTarget } from "./program-selection.ts";
import {
  disabledCircleDiscussionStore,
  type CircleDiscussionStore,
} from "./circle-discussion.ts";
import { disabledCircleStore, type CircleStore } from "./circles.ts";
import { mountEventEnrollmentRoutes } from "./event-enrollment-routes.ts";
import {
  disabledEventEnrollmentStore,
  type EventEnrollmentStore,
} from "./event-enrollments.ts";
import { eventPreviewDetail, listEventPreviews } from "./events.ts";
import type { MemberEventCatalog } from "./member-event-catalog.ts";
import type { EventRehearsalStore } from "./event-rehearsal-values.ts";
import { mountEventRehearsalRoutes } from "./event-rehearsal-routes.ts";
import {
  AttemptOperationUnconfirmed,
  disabledAttemptStore,
  type AttemptStore,
} from "./attempts.ts";
import { compareResponses } from "./attempt-compare.ts";
import { disabledMetricsStore, type MetricsStore } from "./metrics.ts";
import { registerMetricsReportRoutes } from "./metrics-report-routes.ts";
import {
  disabledLedgerReconciliationStore,
  type LedgerReconciliationStore,
} from "./ledger-reconciliation.ts";
import { registerLedgerReconciliationRoutes } from "./ledger-reconciliation-routes.ts";
import {
  disabledInvoiceReconciliationStore,
  type InvoiceReconciliationStore,
} from "./invoice-reconciliation.ts";
import { registerInvoiceReconciliationRoutes } from "./invoice-reconciliation-routes.ts";
import {
  disabledStaffCapacityStore,
  type StaffCapacityStore,
} from "./staff-capacity.ts";
import { registerStaffCapacityRoutes } from "./staff-capacity-routes.ts";
import {
  disabledMyStaffTimeStore,
  type MyStaffTimeStore,
} from "./my-staff-time.ts";
import { registerMyStaffTimeRoutes } from "./my-staff-time-routes.ts";
import {
  disabledAgreementOutcomesStore,
  type AgreementOutcomesStore,
} from "./agreement-outcomes.ts";
import { registerAgreementOutcomesRoutes } from "./agreement-outcomes-routes.ts";
import {
  disabledLocalAiHoldInspectionStore,
  type LocalAiHoldInspectionStore,
} from "./local-ai-hold-inspection.ts";
import { registerLocalAiHoldInspectionRoutes } from "./local-ai-hold-inspection-routes.ts";
import {
  disabledLocalAiHoldDecisionStore,
  type LocalAiHoldDecisionStore,
} from "./local-ai-hold-decisions.ts";
import { registerLocalAiHoldDecisionRoutes } from "./local-ai-hold-decision-routes.ts";
import {
  disabledSampleHoldCancellationStore,
  type SampleHoldCancellationStore,
} from "./sample-hold-cancellations.ts";
import { registerSampleHoldCancellationRoutes } from "./sample-hold-cancellation-routes.ts";
import {
  disabledMemberTestUnitsStore,
  type MemberTestUnitsStore,
} from "./member-test-units.ts";
import { registerMemberTestUnitsRoutes } from "./member-test-units-routes.ts";
import { mountStudyAllowanceRoutes } from "./study-allowance-routes.ts";
import { mountStudyQuestionRoutes } from "./study-question-routes.ts";
import type { StudyAllowanceStore } from "./study-allowances.ts";
import type { StudyUnitFixtureStore } from "./study-unit-fixtures.ts";
import { mountStudyUnitFixtureRoutes } from "./study-unit-fixture-routes.ts";
import { disabledPracticeStore, type PracticeStore } from "./practice.ts";
import {
  disabledPracticeSessionStore,
  type PracticeSessionStore,
} from "./practice-sessions.ts";
import {
  disabledUsefulnessStore,
  type UsefulnessChoice,
  type UsefulnessStore,
} from "./usefulness.ts";
import {
  disabledMemberExportStore,
  MAX_MEMBER_EXPORT_BYTES,
  MAX_MEMBER_EXPORT_RECORDS,
  type MemberExportStore,
} from "./member-export.ts";
import {
  disabledAvailabilityStore,
  type AvailabilityStore,
} from "./availability.ts";
import {
  disabledManualObservationStore,
  parseManualObservation,
  type ManualObservationStore,
} from "./manual-observations.ts";
import {
  disabledAssignmentReadinessStore,
  type AssignmentReadinessStore,
} from "./assignment-readiness.ts";
import { coachPracticeState } from "./coach-practice-views.ts";
import {
  disabledMemberSlotHolds,
  SlotHoldFailure,
  type MemberSlotHolds,
} from "./slot-holds.ts";
const attemptWritePath =
  /^\/assignments\/attempts\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/(save|submit|revise)$/i;
const attemptReflectionWritePath =
  /^\/assignments\/attempts\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/reflections\/(?:[1-9]|10)\/(save|delete)$/i;
const proposalEditPath = /^\/contribute\/([^/]+)\/edit$/;
const proposalChangesPath = /^\/moderate\/proposals\/([^/]+)\/request-changes$/;
/** #861: a form posted to administration (`/operator`). */
const administrationForm = (req: { method: string; path: string }) =>
  req.method === "POST" && /^\/operator(?:\/|$)/i.test(req.path);
/** #861 ADMINEXP-03/04: the session ended; nothing was changed. */
const administrationEnded = () =>
  page("Administrator session ended", administrationEndedBody);
function proposalFeedback(body: unknown) {
  const value = (body as Fields | undefined)?.feedback;
  return typeof value === "string" ? value.slice(0, 1000) : "";
}
function proposalAttempt(body: unknown) {
  const fields = (body ?? {}) as Fields;
  const text = (name: string, max: number) =>
    typeof fields[name] === "string"
      ? (fields[name] as string).slice(0, max)
      : "";
  return {
    title: text("title", 160),
    body: text("body", 4000),
    sources: text("sources", 1000),
  };
}
function proposalRevision(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value))
    return undefined;
  const revision = Number(value);
  return Number.isSafeInteger(revision) && revision <= 2147483647
    ? revision
    : undefined;
}
function attemptedResponse(body: unknown, action: string) {
  const fields = (body ?? {}) as Fields;
  const value =
    action === "save"
      ? fields.response
      : action === "submit"
        ? fields.response_snapshot
        : "";
  return typeof value === "string" ? value : "";
}
function attemptedReflection(body: unknown) {
  const fields = (body ?? {}) as Fields;
  const value = (name: string) =>
    typeof fields[name] === "string" ? fields[name] : "";
  return {
    evidence: value("evidence"),
    gaps: value("gaps"),
    intention: value("intention"),
  };
}
function currentStarter(
  rows: ExerciseHistory[],
  goal: Learner["goal"],
): Exercise | undefined {
  const row = rows.find(
    (item) =>
      item.lessonId === LESSON.id &&
      item.version === LESSON.version &&
      item.goalAtStart === goal,
  );
  return row
    ? {
        revision: row.revision,
        instruction: row.instruction,
        verification: row.verification,
        completed_at: row.completedAt,
        withdrawn_at: row.withdrawnAt,
        goal_at_start: row.goalAtStart,
      }
    : undefined;
}

export function app(
  memberStore: Store,
  options: {
    // #769: test-mode fixture release for the /workflows pages only.
    workflowRoot?: URL;
    administratorEntry?: AdministratorEntry;
    coachView?: CoachView;
    memberSharing?: MemberSharing;
    memberRecordAccess?: MemberRecordAccess;
    /** #916: agent keys and the MCP endpoint; absent unless configured. */
    agentKeys?: AgentKeys;
    /** #929: the record of changes made with agent keys. */
    agentChanges?: AgentChanges;
    roleAdmin?: AccountRoleAdmin;
    administratorDiagnostics?: AdministratorDiagnostics;
    localStaffEntry?: boolean;
    staffEntry?: StaffEntryStore;
    localHoldInspectionReads?: boolean;
    reviewerWorklistReads?: boolean;
    origin: string;
    hostedOrigin?: string;
    /**
     * #874: browser tests only. Gives a server on http loopback the hosted
     * site's presentation and hidden flows, which `hostedOrigin` cannot reach
     * without https. The runtime never sets it.
     */
    hostedPresentation?: boolean;
    secret: string;
    mode?: ApplicationMode;
    adapters?: AdapterReadiness[];
    authorization?: AuthorizationStore;
    evidence?: EvidenceStore;
    preparedSamples?: PreparedSampleStore;
    preparedReviewSamples?: boolean;
    assignmentEvidence?: AssignmentEvidenceStore;
    assignmentHandoff?: boolean;
    localAiConsent?: LocalAiConsentStore;
    localAiControl?: LocalAiControlStore;
    catalog?: CatalogStore;
    learningWorkspace?: LearningWorkspaceStore;
    learningWorkspacePublication?: LearningWorkspacePublicationStore;
    programs?: ProgramStore;
    simpleInvoices?: SimpleInvoiceStore;
    coachingTerms?: CoachingTermsStore;
    agreedChanges?: CoachingAgreedChangesStore;
    /** #881: an administrator archives, unarchives or deletes a student. */
    studentAccounts?: StudentAccounts;
    invoiceRetention?: Pick<InvoiceRetention, "retainedUntil"> &
      Partial<Pick<InvoiceRetention, "unpaidCount">>;
    testProviderEvents?: TestProviderEvents;
    billingProfiles?: BillingProfileStore;
    invoiceSender?: InvoiceSender;
    foundationImport?: FoundationImportStore;
    assignmentImport?: FoundationImportStore;
    tracks?: TrackStore;
    proposals?: ProposalStore;
    publications?: PublicationStore;
    memberContributions?: boolean;
    /** LAUNCH-02 (#892): DNE_DEMO_SITE; only the demo site says it is one. */
    demoSite?: boolean;
    career?: CareerStore;
    circles?: CircleStore;
    circleDiscussion?: CircleDiscussionStore;
    circleDiscussionEnabled?: boolean;
    circleGrantAdmin?: CircleGrantAdminStore;
    localCircleAdmin?: boolean;
    metrics?: MetricsStore;
    ledgerReconciliation?: LedgerReconciliationStore;
    invoiceReconciliation?: InvoiceReconciliationStore;
    staffCapacity?: StaffCapacityStore;
    myStaffTime?: MyStaffTimeStore;
    agreementOutcomes?: AgreementOutcomesStore;
    localHoldInspection?: LocalAiHoldInspectionStore;
    localHoldDecisions?: LocalAiHoldDecisionStore;
    sampleHoldCancellations?: SampleHoldCancellationStore;
    memberTestUnits?: MemberTestUnitsStore;
    studyUnitFixtures?: StudyUnitFixtureStore;
    studyAllowances?: StudyAllowanceStore;
    localTestUnitIssuance?: boolean;
    attempts?: AttemptStore;
    practice?: PracticeStore;
    practiceSessions?: PracticeSessionStore;
    practiceSessionAllowance?: boolean;
    supportRequests?: SupportRequestStore;
    privateSupportIntake?: boolean;
    supportAssignment?: SupportAssignmentStore;
    localSupportAssignment?: boolean;
    sampleAssignments?: SampleAssignmentStore;
    sampleAssignmentAdministration?: boolean;
    sampleFeedback?: SampleFeedbackStore;
    reviewerWorklist?: ReviewerWorklistStore;
    reviewTime?: ReturnType<typeof reviewTimeStore>;
    reviewTimeWrites?: boolean;
    reviewTimeGrantAdmin?: ReturnType<typeof reviewTimeGrantAdminStore>;
    reviewTimeGrantAdministration?: ReviewGrantAdministration;
    supportTimeGrantAdmin?: ReturnType<typeof supportTimeGrantAdminStore>;
    supportTimeGrantAdministration?: SupportGrantAdministration;
    eventEnrollments?: EventEnrollmentStore;
    eventAttendance?: EventAttendanceRuntimeStore;
    memberEvents?: MemberEventCatalog;
    eventRehearsals?: EventRehearsalStore;
    eventCancellations?: EventCancellationStore;
    localEventAdmin?: boolean;
    eventRegistration?: boolean;
    usefulness?: UsefulnessStore;
    workflowFeedback?: WorkflowFeedbackStore;
    workflowReviewStaff?: WorkflowReviewStaffStore;
    workflowReviews?: WorkflowReviewStore;
    workflowReviewRequests?: boolean;
    memberExport?: MemberExportStore;
    availability?: AvailabilityStore;
    memberSlotHolds?: MemberSlotHolds;
    manualObservations?: ManualObservationStore;
    assignmentReadiness?: AssignmentReadinessStore;
    memberEmail?: MemberEmailAccess;
    memberPassword?: MemberPasswordAccess;
    memberSignOut?: MemberEmailAccess["signOut"];
    uploadAdmission?: UploadAdmissionStore;
    anonymousWrites?: AnonymousWriteAdmissionStore;
  },
) {
  const store = sharingHeaderSession(memberStore);
  const app = express();
  const assignmentAttemptPage = (
    ...args: Parameters<typeof assignmentAttemptView>
  ) => {
    args[6] = Boolean(options.assignmentHandoff && options.assignmentEvidence);
    return assignmentAttemptView(...args);
  };
  const mode = options.mode ?? "demo";
  const adapters = options.adapters ?? adapterReadiness({}, mode);
  const authorization = options.authorization ?? disabledAuthorizationStore();
  const evidence = options.evidence ?? disabledEvidenceStore();
  // #971: an agent copies a provided example only where the page offers it.
  const agentPreparedSamples =
    options.preparedSamples &&
    preparedSamplesEnabled({
      enabled: options.preparedReviewSamples,
      mode: options.mode,
      origin: options.origin,
      hostedOrigin: options.hostedOrigin,
    })
      ? options.preparedSamples
      : undefined;
  const localAiConsent =
    options.localAiConsent ?? disabledLocalAiConsentStore();
  const localAiControl: LocalAiControlStore = options.localAiControl ?? {
    current: async () => "unavailable",
    read: async () => null,
    set: async () => false,
  };
  const catalog = options.catalog ?? disabledCatalogStore();
  const tracks = options.tracks ?? disabledTrackStore();
  const proposals = options.proposals ?? disabledProposalStore();
  const career = options.career ?? disabledCareerStore();
  const circles = options.circles ?? disabledCircleStore();
  const metrics = options.metrics ?? disabledMetricsStore();
  const ledgerReconciliation =
    options.ledgerReconciliation ?? disabledLedgerReconciliationStore();
  const attempts = options.attempts ?? disabledAttemptStore();
  const practice = options.practice ?? disabledPracticeStore();
  const practiceSessions =
    options.practiceSessions ?? disabledPracticeSessionStore();
  const usefulness = options.usefulness ?? disabledUsefulnessStore();
  const workflowFeedback =
    options.workflowFeedback ?? disabledWorkflowFeedbackStore();
  const memberExport = options.memberExport ?? disabledMemberExportStore();
  const availability = options.availability ?? disabledAvailabilityStore();
  const memberHolds = options.memberSlotHolds ?? disabledMemberSlotHolds();
  const manualObservations =
    options.manualObservations ?? disabledManualObservationStore();
  const assignmentReadiness =
    options.assignmentReadiness ?? disabledAssignmentReadinessStore();
  app.disable("x-powered-by");
  app.use((req, _res, next) => withCurrentPath(req.path, next));
  app.use((_req, _res, next) =>
    // Hidden until mountAccountViews reads a stored admin role.
    withAdministration(false, next),
  );
  // MENUALL-01 (#850): administrator pages built elsewhere get the menu too.
  app.use(adminMenuOnEveryPage);
  app.use((_req, _res, next) =>
    withMemberContributions(options.memberContributions === true, next),
  );
  const hosted =
    options.hostedPresentation === true ||
    (options.hostedOrigin === options.origin &&
      options.origin.startsWith("https://"));
  app.use((_req, _res, next) => withDemoSite(options.demoSite === true, next));
  app.use((_req, _res, next) => withHosting(hosted, next));
  // #860 STAFFHIDE-01: these flows answer not found on the hosted site,
  // before anything is read.
  if (hosted)
    app.use((req, res, next) =>
      hiddenOnHostedSite(req.path)
        ? void res
            .status(404)
            .send(page("Not offered on this site", NOT_OFFERED_BODY))
        : next(),
    );
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { "upgrade-insecure-requests": null },
      },
      strictTransportSecurity: false,
      referrerPolicy: { policy: "same-origin" },
    }),
  );
  app.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use((req, res, next) => {
    if (req.get("host") !== new URL(options.origin).host) {
      res
        .status(403)
        .send(
          errorPage(
            "Unrecognized address",
            hostingText(
              "Open this preview using its configured loopback address.",
              "Open this service using its configured HTTPS address.",
            ),
          ),
        );
      return;
    }
    next();
  });
  if (options.testProviderEvents)
    mountTestProviderEvents(app, options.testProviderEvents);
  // #916: before cookies and the form checks; it reads only its own key.
  // #937: the Support pages' stores. A student's requests are always
  // theirs to read; the desk is offered only where the browser has the
  // assignment pages, the one place an administrator takes a request.
  const agentSupport = {
      requests: options.supportRequests,
      privateIntake: options.privateSupportIntake,
    },
    agentDesk =
      options.localSupportAssignment &&
      options.localStaffEntry &&
      options.mode !== "live"
        ? { ...agentSupport, assignment: options.supportAssignment }
        : undefined;
  if (options.agentKeys)
    mountMcp(app, {
      keys: options.agentKeys,
      changes: options.agentChanges,
      // Runtime fills the actual bound origin after listen.
      get origin() {
        return options.origin;
      },
      stores: {
        members: memberStore,
        billingProfiles: options.billingProfiles,
        invoices: options.simpleInvoices,
        coachingTerms: options.coachingTerms,
        agreedChanges: options.agreedChanges,
        programs: options.programs,
        memberExport,
        support: agentSupport,
        // #939: the notebook pages' store.
        notebooks: options.learningWorkspace,
        // #941: the sharing and operator-download pages' stores.
        sharing: options.memberSharing,
        recordAccess: options.memberRecordAccess,
        // #950: the Private evidence page's store, for reading only.
        evidence,
        // #962: the community pages' stores, for reading only.
        community: {
          circles: options.circles,
          discussion: options.circleDiscussion,
          discussionEnabled: options.circleDiscussionEnabled,
          events: options.memberEvents,
          enrollments: options.eventEnrollments,
          eventRegistration: options.eventRegistration,
          proposals: options.proposals,
          publications: options.publications,
          workflowRoot: options.workflowRoot,
          workflowFeedback: options.workflowFeedback,
        },
        // #967: the older learning pages' stores, for reading only.
        learning: {
          activity: memberStore,
          catalog,
          usefulness,
          practice,
          practiceSessions,
          attempts,
          readiness: assignmentReadiness,
          career,
          simulations: localAiConsent,
        },
        // #929: called only for a key its owner made able to make changes.
        changes: {
          support: agentSupport,
          // #964: the same community stores, for a key that can make changes.
          community: {
            circles: options.circles,
            discussion: options.circleDiscussion,
            enrollments: options.eventEnrollments,
            proposals: options.proposals,
            publications: options.publications,
            workflowFeedback: options.workflowFeedback,
          },
          // #971: Private evidence, with the copies only where switched on.
          privateEvidence: {
            evidence,
            uploadAdmission: options.uploadAdmission,
            simulations: localAiConsent,
            preparedSamples: agentPreparedSamples,
            assignmentEvidence:
              options.assignmentHandoff === true
                ? options.assignmentEvidence
                : undefined,
          },
          // #969: the older learning pages' stores, for a changing key.
          learning: {
            activity: memberStore,
            catalog,
            usefulness,
            practice,
            practiceSessions,
            attempts,
            career,
          },
          notebooks: options.learningWorkspace,
          recordAccess: options.memberRecordAccess,
          profiles: memberStore,
          billingProfiles: options.billingProfiles,
          invoices: options.simpleInvoices,
          programs: options.programs,
        },
        // #932: called only while a key's allowance includes changes.
        adminChanges: {
          support: agentDesk,
          invoices: options.simpleInvoices,
          studentAccounts: options.studentAccounts,
          roles: options.roleAdmin,
          invoiceSender: options.invoiceSender,
          // #935: the package page's stores.
          coachingTerms: options.coachingTerms,
          agreedChanges: options.agreedChanges,
        },
        // #920: read only by a key its owner allowed from administration.
        admin: {
          support: agentDesk,
          administration: options.administratorEntry,
          invoices: options.simpleInvoices,
          coachingTerms: options.coachingTerms,
          agreedChanges: options.agreedChanges,
          roles: options.roleAdmin,
          // #950: the operator's download of records a member allowed.
          memberRecords: options.memberRecordAccess,
          // #961: the reports and diagnostics under Staff tools.
          reports: {
            live: mode === "live",
            reconciliation: options.invoiceReconciliation,
            agreements: options.agreementOutcomes,
            capacity: options.staffCapacity,
            metrics: options.metrics,
            diagnostics: options.localStaffEntry
              ? options.administratorDiagnostics
              : undefined,
          },
        },
      },
    });
  app.use(
    "/assets",
    express.static(fileURLToPath(new URL("../public", import.meta.url))),
  );
  const accountViews = mountAccountViews(
    app,
    options.administratorEntry,
    options,
    mode,
  );
  // #865 STUNOTE-01: the student's Coaching link shows periods needing them.
  mountCoachingAttention(app, options.simpleInvoices);
  // Signup and password sign-in spend scrypt and email for anyone; bound them
  // per visitor and for the whole service before doing that work (#728).
  const anonymousRefusal = async (
    kind: AnonymousWriteKind,
    req: express.Request,
  ) => {
    if (!options.anonymousWrites) return null;
    const result = await options.anonymousWrites.admit(
      kind,
      visitorAddress(req.socket.remoteAddress, req.get("x-forwarded-for")),
    );
    return result.kind === "admitted"
      ? null
      : anonymousWriteRefusal(kind, result);
  };
  // A new private text record is counted like the anonymous writes above (#42),
  // after it is well formed and before anything is saved.
  const memberRecordRefusal = async (
    req: express.Request,
    res: express.Response,
  ) => {
    const refused = await anonymousRefusal("member_record", req);
    if (refused)
      res
        .status(refused.status)
        .set("Cache-Control", "no-store")
        .set("Retry-After", String(refused.retryAfterSeconds));
    return refused?.message ?? null;
  };
  // Admit evidence creation against the shared budget before reading its body.
  const uploadAdmission = options.uploadAdmission;
  if (uploadAdmission) {
    const parseCookies = cookieParser();
    app.post("/api/evidence", (req, res, next) =>
      parseCookies(req, res, async () => {
        const member = token(req.cookies[COOKIE]);
        await store.browserSession?.(member);
        const result = await uploadAdmission.admit(member);
        if (result.kind === "admitted") {
          await holdLease(req, res, result.release, next);
          return;
        }
        const refused = refusal(result);
        res
          .status(refused.status)
          .set("Cache-Control", "no-store")
          .set("Retry-After", String(refused.retryAfterSeconds))
          .set("Connection", "close")
          .json({
            error: refused.error,
            retryAfterSeconds: refused.retryAfterSeconds,
            action: refused.action,
          });
      }),
    );
  }
  // Form uploads are admitted after their small body is parsed so a refused
  // member keeps the title and text they typed.
  async function admitFormUpload(
    req: express.Request,
    res: express.Response,
    render: (errors: string[]) => Promise<string> | string,
  ) {
    if (!uploadAdmission) return true;
    const result = await uploadAdmission.admit(res.locals.token as string);
    if (result.kind === "admitted") return holdLease(req, res, result.release);
    const refused = refusal(result);
    // The refusal must not depend on the database that may be unavailable.
    const body = await Promise.resolve()
      .then(() => render([refused.action]))
      .catch(() => errorPage("Upload not saved", refused.action));
    res
      .status(refused.status)
      .set("Cache-Control", "no-store")
      .set("Retry-After", String(refused.retryAfterSeconds))
      .send(body);
    return false;
  }
  app.use(
    "/api/evidence",
    express.raw({ type: "*/*", limit: MAX_EVIDENCE_BYTES }),
  );
  app.use(
    ["/support", "/operator/support"],
    express.urlencoded({ extended: false, limit: "32kb" }),
  );
  app.use(
    "/contribute",
    express.urlencoded({ extended: false, limit: "64kb" }),
  );
  const ordinaryForm = express.urlencoded({ extended: false, limit: "16kb" });
  app.use((req, res, next) => {
    if (
      options.learningWorkspace &&
      (req.path === "/api/learning-workspace" ||
        req.path.startsWith("/api/learning-workspace/"))
    )
      return next();
    return ordinaryForm(req, res, next);
  });
  app.use(cookieParser());
  // #695 MULTISESSION: find which account this browser's own sign-in opens.
  app.use((req, _res, next) => {
    const member: unknown = req.cookies[COOKIE];
    if (
      !store.browserSession ||
      typeof member !== "string" ||
      !/^[a-f0-9]{64}$/.test(member)
    )
      return next();
    void store.browserSession(member).then(() => next());
  });
  // FRICTION-06: staff and administration pages render before member state is
  // read. A visitor with no staff cookie and no active member session is signed
  // out, even with the anonymous cookie the home page gives every visitor.
  app.use((req, _res, next) => {
    if (
      !["GET", "HEAD"].includes(req.method) ||
      !(
        /^\/(?:admin|staff)(?:\/|$)/i.test(req.path) || staffFamily(req.path)
      ) ||
      staffCookie(req.headers.cookie).kind !== "absent"
    )
      return next();
    const signInAvailable = Boolean(
      options.memberEmail || options.memberPassword,
    );
    const member: unknown = req.cookies[COOKIE];
    if (typeof member !== "string" || !/^[a-f0-9]{64}$/.test(member))
      return withMembership({ signedIn: false, signInAvailable }, next);
    // Other staff pages may hold a credential in this cookie and never read
    // member state; only these two can be opened by an ordinary visitor.
    if (!/^\/(?:admin(?:\/|$)|staff\/sign-in\/?$)/i.test(req.path))
      return next();
    Promise.resolve()
      .then(() => memberStore.session(member))
      .then(
        (current) =>
          withMembership(
            { signedIn: current?.kind === "active", signInAvailable },
            next,
          ),
        () => next(),
      );
  });
  mountAdministratorEntry(
    app,
    options.administratorEntry,
    options,
    workQueueTools(options),
  );
  mountAdministratorDiagnostics(app, options.administratorDiagnostics, options);
  mountStaffEntryRoutes(app, options.staffEntry, options, {
    library: Boolean(options.catalog),
    worklist:
      Boolean(options.reviewerWorklist) &&
      options.reviewerWorklistReads !== false,
    support: Boolean(options.supportRequests),
    supportTime: Boolean(options.supportRequests?.time),
    assignments:
      Boolean(options.supportAssignment) &&
      options.localSupportAssignment === true,
    reviewTimeGrants:
      Boolean(options.reviewTimeGrantAdmin) &&
      options.reviewTimeGrantAdministration !== undefined &&
      options.reviewTimeGrantAdministration !== "disabled",
    supportTimeGrants:
      Boolean(options.supportTimeGrantAdmin) &&
      options.supportTimeGrantAdministration !== undefined &&
      options.supportTimeGrantAdministration !== "disabled",
    reviewTimeGrantReference:
      Boolean(options.reviewTimeGrantAdmin) &&
      options.reviewTimeGrantAdministration === "enabled",
    sampleAssignments:
      Boolean(options.sampleAssignments) &&
      options.sampleAssignmentAdministration === true,
    experts: Boolean(options.tracks),
    metrics: Boolean(options.metrics),
    ledger: Boolean(options.ledgerReconciliation),
    holds:
      Boolean(options.localHoldInspection) &&
      options.localHoldInspectionReads === true,
    proposals: Boolean(options.proposals),
    console: Boolean(options.administratorEntry),
    diagnostics: Boolean(options.administratorDiagnostics),
    circles:
      Boolean(options.circleDiscussion) &&
      options.circleDiscussionEnabled === true,
    circleGrants: Boolean(options.circleGrantAdmin),
    eventCancellations: Boolean(options.eventCancellations),
    eventAttendance: Boolean(options.eventAttendance),
    studyUnits:
      Boolean(options.studyUnitFixtures) &&
      options.localTestUnitIssuance === true,
    eventRehearsals: Boolean(options.eventRehearsals),
    workflowReviews: Boolean(options.workflowReviewStaff),
    invoices: Boolean(options.simpleInvoices),
    capacity: Boolean(options.staffCapacity),
    recordAccess: Boolean(options.memberRecordAccess),
    sampleHolds: Boolean(options.sampleHoldCancellations),
    myTime: Boolean(options.myStaffTime),
    agreements: Boolean(options.agreementOutcomes),
    localAi: Boolean(options.localAiControl),
    receipts: Boolean(options.manualObservations),
  });
  // The staff cookie selects staff pages' credential only here.
  const staffSelection = options.localStaffEntry === true && mode !== "live";
  app.use((req, res, next) => {
    const session = selectedStaffToken(
      req.path,
      req.headers.cookie,
      token(req.cookies[COOKIE]),
      staffSelection,
    );
    if (session === null) {
      // #872 ADMINNAV-03: after End administration (or a broken cookie) an
      // administration page points to Enter administration, not staff sign-in.
      if (/^\/operator(?:\/|$)/i.test(req.path)) {
        res
          .status(403)
          .send(
            req.method === "POST"
              ? administrationEnded()
              : page("Enter administration", administrationClosedBody),
          );
        return;
      }
      res
        .status(403)
        .send(
          errorPage(
            "Staff access unavailable",
            hostingText(
              "Open staff sign-in to establish current local staff access. Your learning access is unchanged.",
              "Open staff sign-in to establish current staff access. Your learning access is unchanged.",
            ),
          ),
        );
      return;
    }
    res.locals.token = session;
    res.locals.csrf = csrf(session, options.secret);
    next();
  });
  // NAV-08: the shared header offers member links only to signed-in members.
  // Staff pages keep their own access and never load member state for it.
  app.use((req, _res, next) => {
    const signInAvailable = Boolean(
      options.memberEmail || options.memberPassword,
    );
    const member: unknown = req.cookies[COOKIE];
    if (
      !["GET", "HEAD", "POST"].includes(req.method) ||
      req.path.startsWith("/api/") ||
      /^\/admin(?:\/|$)/i.test(req.path) ||
      staffFamily(req.path)
    )
      // ROLES-NAV-01: keep what FRICTION-06 already established for staff pages.
      return withMembership(
        { signedIn: knownSignedIn(), signInAvailable },
        next,
      );
    if (typeof member !== "string" || !/^[a-f0-9]{64}$/.test(member))
      return withMembership({ signedIn: false, signInAvailable }, next);
    const result = Promise.resolve().then(() => memberStore.session(member));
    const lookup = { token: member, result, used: false };
    result.then(
      (current) =>
        withMembership(
          { signedIn: current?.kind === "active", signInAvailable, lookup },
          next,
        ),
      () =>
        withMembership({ signedIn: undefined, signInAvailable, lookup }, next),
    );
  });
  if (options.learningWorkspace)
    mountLearningWorkspaceRoutes(app, options.learningWorkspace, options);
  app.use((req, res, next) => {
    const session = res.locals.token as string;
    const write = attemptWritePath.exec(req.originalUrl.split("?")[0]!);
    const reflectionWrite = attemptReflectionWritePath.exec(
      req.originalUrl.split("?")[0]!,
    );
    const proposalWrite = proposalEditPath.exec(req.originalUrl.split("?")[0]!);
    // The emailed one-use code is the confirmation capability; an email app's
    // first cross-site GET may not carry this site's Strict session cookie.
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) &&
      (req.get("origin") !== options.origin ||
        (req.path !== "/email/confirm" &&
          !validCsrf(
            req.get("x-csrf-token") ?? (req.body as Fields | undefined)?.csrf,
            session,
            options.secret,
          )))
    ) {
      if (req.get("origin") === options.origin && write) {
        res
          .status(403)
          .send(
            assignmentWriteRecoveryPage(
              "Form needs a refresh",
              "This form was not accepted. Copy your response, reopen the attempt and use the refreshed form.",
              attemptedResponse(req.body, write[2]!),
              write[1]!,
            ),
          );
        return;
      }
      if (req.get("origin") === options.origin && reflectionWrite) {
        res
          .status(403)
          .send(
            assignmentReflectionRecoveryPage(
              "Form needs a refresh",
              "This self-reflection form was not accepted. Copy your text, inspect the current attempt and use a refreshed form.",
              reflectionWrite[1]!,
              attemptedReflection(req.body),
            ),
          );
        return;
      }
      if (req.get("origin") === options.origin && proposalWrite) {
        res
          .status(403)
          .send(
            proposalEditRecoveryPage(
              proposalWrite[1]!,
              res.locals.csrf as string,
              "This form was not accepted. Copy your attempted text, then open the current private preview and use a refreshed form.",
              proposalAttempt(req.body),
            ),
          );
        return;
      }
      if (
        req.get("origin") === options.origin &&
        proposalChangesPath.test(req.path)
      ) {
        res
          .status(403)
          .send(
            proposalChangesRecoveryPage(
              "This form was not accepted. Reopen the queue and use a refreshed form before deciding.",
              proposalFeedback(req.body),
            ),
          );
        return;
      }
      // #861 ADMINEXP-03: an administration form posted after the session
      // ended; its cookie expired with it, so no administration token is here.
      if (
        req.get("origin") === options.origin &&
        staffSelection &&
        administrationForm(req) &&
        staffCookie(req.headers.cookie).kind === "absent"
      ) {
        res.status(403).send(administrationEnded());
        return;
      }
      res
        .status(403)
        .send(
          errorPage(
            "Your form needs a refresh",
            "Open your learning path again, then retry. Your saved work is unchanged.",
          ),
        );
      return;
    }
    next();
  });
  // #861 ADMINEXP-04: the cookie is still here but the session it names was
  // ended or has expired. Say so before any form checks its own fields.
  app.use((req, res, next) => {
    if (
      !options.staffEntry ||
      !staffSelection ||
      !administrationForm(req) ||
      staffCookie(req.headers.cookie).kind !== "value"
    )
      return next();
    options.staffEntry.admit(res.locals.token as string).then(
      (admitted) => {
        if (admitted.kind !== "denied") return next();
        // The dead cookie goes too, so Administration offers Enter again.
        res.cookie(STAFF_COOKIE, SIGNED_OUT, cookieOptions(options.origin));
        res.status(403).send(administrationEnded());
      },
      () => next(),
    );
  });
  app.get("/readiness", (_req, res) => res.send(readinessPage(mode, adapters)));
  app.get("/terms", (_req, res) => res.send(termsPage()));
  const resumeSelection = (raw: string | undefined) =>
    invoiceResumeTarget(raw, options.secret) ??
    programResumeTarget(raw, options.secret);
  mountInvoiceSelection(app, store, options);
  // ROLES-02: without a resumed selection, sign-in lands on the account's view.
  const signInLanding = (raw: string | undefined) =>
    resumeSelection(raw) ?? (accountViews ? "/home" : null);
  mountMemberEmailRoutes(
    app,
    store,
    options.memberEmail,
    options.origin,
    signInLanding,
    options.memberSignOut,
    options.memberPassword,
    anonymousRefusal,
  );
  if (options.memberPassword)
    mountMemberPasswordRoutes(
      app,
      store,
      options.memberPassword,
      options.origin,
      signInLanding,
      (memberToken, address) =>
        void options.memberEmail
          ?.requestAttach(memberToken, address)
          .catch(() => undefined),
      (req) => anonymousRefusal("password_sign_in", req),
      (req) => anonymousRefusal("password_change", req),
    );
  mountProgramRoutes(
    app,
    store,
    options.programs ?? disabledProgramStore(),
    options.origin,
    options.secret,
    options.coachingTerms,
  );
  app.get("/readiness/offers", (_req, res) => res.send(offerHypothesesPage()));
  app.get("/readiness/tracks", async (_req, res) =>
    res.send(trackReadinessPage(await tracks.snapshot())),
  );
  registerLedgerReconciliationRoutes(app, ledgerReconciliation, mode);
  registerInvoiceReconciliationRoutes(
    app,
    options.invoiceReconciliation ?? disabledInvoiceReconciliationStore(),
    mode,
  );
  registerStaffCapacityRoutes(
    app,
    options.staffCapacity ?? disabledStaffCapacityStore(),
    mode,
  );
  registerMyStaffTimeRoutes(
    app,
    options.myStaffTime ?? disabledMyStaffTimeStore(),
    mode,
  );
  registerAgreementOutcomesRoutes(
    app,
    options.agreementOutcomes ?? disabledAgreementOutcomesStore(),
    mode,
  );
  registerLocalAiHoldInspectionRoutes(
    app,
    options.localHoldInspection ?? disabledLocalAiHoldInspectionStore(),
    mode,
  );
  registerLocalAiHoldDecisionRoutes(
    app,
    options.localHoldDecisions ?? disabledLocalAiHoldDecisionStore(),
    mode,
  );
  registerSampleHoldCancellationRoutes(
    app,
    options.sampleHoldCancellations ?? disabledSampleHoldCancellationStore(),
    mode,
  );
  registerMemberTestUnitsRoutes(
    app,
    options.memberTestUnits ?? disabledMemberTestUnitsStore(),
    mode,
    Boolean(options.studyUnitFixtures),
    Boolean(options.studyAllowances) && options.localTestUnitIssuance === true,
  );
  mountStudyAllowanceRoutes(app, options.studyAllowances, mode);
  mountStudyUnitFixtureRoutes(app, options.studyUnitFixtures, options);
  app.get("/operator/experts", async (_req, res) => {
    const records = await tracks.registry(res.locals.token as string);
    if (!records) {
      res
        .status(403)
        .send(
          errorPage("Registry unavailable", "Operator access is required."),
        );
      return;
    }
    res.send(expertRegistryPage(records));
  });
  registerMetricsReportRoutes(app, metrics);
  app.get("/operator/metrics", async (_req, res) => {
    const token = res.locals.token as string;
    const snapshot = await metrics.snapshot(token);
    // Logged before it leaves: a failed log write sends no data.
    if (!snapshot || !(await metrics.logExport(token))) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    res.json(snapshot);
  });
  app.get("/operator/local-ai", async (_req, res) => {
    if (mode === "live") {
      res
        .status(404)
        .send(errorPage("Unavailable", "This preview is disabled."));
      return;
    }
    const state = await localAiControl.read(res.locals.token as string);
    if (!state) {
      res
        .status(403)
        .send(
          errorPage(
            "Control unavailable",
            "Platform administrator access is required.",
          ),
        );
      return;
    }
    const spending =
      (await localAiControl.spending?.(res.locals.token as string)) ?? null;
    const history =
      (await localAiControl.ceilingHistory?.(res.locals.token as string)) ??
      null;
    res.send(
      localAiControlPage(
        state.paused,
        res.locals.csrf as string,
        spending,
        history,
      ),
    );
  });
  app.post("/operator/local-ai/ceiling", async (req, res) => {
    if (mode === "live") {
      res
        .status(404)
        .send(errorPage("Unavailable", "This preview is disabled."));
      return;
    }
    const fields = req.body as Fields;
    const whole = (value: unknown) =>
      typeof value === "string" && /^[0-9]{1,13}$/.test(value)
        ? Number(value)
        : NaN;
    const outcome =
      fields.confirm === "yes" && localAiControl.setCeiling
        ? await localAiControl.setCeiling(res.locals.token as string, {
            expectedPoints: whole(fields.expected),
            ceilingPoints: whole(fields.ceiling),
            key: typeof fields.key === "string" ? fields.key : "",
          })
        : { kind: "invalid" as const };
    if (outcome.kind === "changed" || outcome.kind === "replayed") {
      res.redirect(303, "/operator/local-ai");
      return;
    }
    const [status, title, text] =
      outcome.kind === "denied"
        ? [
            403,
            "Control unavailable",
            "Platform administrator access is required.",
          ]
        : outcome.kind === "stale"
          ? [
              409,
              "Ceiling unchanged",
              "The test ceiling changed after you opened the page. Reload it and check the current value before changing it again.",
            ]
          : outcome.kind === "conflict"
            ? [
                409,
                "Ceiling unchanged",
                "This form was already used for a different value. Reload the page to make a new change.",
              ]
            : [
                422,
                "Ceiling unchanged",
                "Enter a different whole number from 0 to 1000000000000 and confirm the change.",
              ];
    res.status(status).send(errorPage(title, text));
  });
  app.post("/operator/local-ai", async (req, res) => {
    if (mode === "live") {
      res
        .status(404)
        .send(errorPage("Unavailable", "This preview is disabled."));
      return;
    }
    const fields = req.body as Fields;
    if (
      (fields.state !== "paused" && fields.state !== "enabled") ||
      fields.confirm !== "yes"
    ) {
      res
        .status(422)
        .send(
          errorPage(
            "Control unchanged",
            hostingText(
              "Choose and confirm an explicit local simulation state.",
              "Choose and confirm an explicit simulation state.",
            ),
          ),
        );
      return;
    }
    if (
      !(await localAiControl.set(
        res.locals.token as string,
        fields.state === "paused",
      ))
    ) {
      res
        .status(403)
        .send(
          errorPage(
            "Control unavailable",
            "Platform administrator access is required.",
          ),
        );
      return;
    }
    res.redirect(303, "/operator/local-ai");
  });
  app.get("/operator/test-receipts", async (_req, res) => {
    if (mode === "live") {
      res
        .status(404)
        .send(errorPage("Unavailable", "This preview is disabled."));
      return;
    }
    const rows = await manualObservations.list(res.locals.token as string);
    if (!rows) {
      res
        .status(403)
        .send(
          errorPage(
            "Register unavailable",
            "Platform administrator access is required.",
          ),
        );
      return;
    }
    res.send(
      manualObservationPage(rows, res.locals.csrf as string, randomUUID()),
    );
  });
  app.post("/operator/test-receipts", async (req, res) => {
    if (mode === "live") {
      res
        .status(404)
        .send(errorPage("Unavailable", "This preview is disabled."));
      return;
    }
    const input = parseManualObservation(req.body);
    if (!input) {
      res
        .status(422)
        .send(
          errorPage(
            "Observation unchanged",
            hostingText(
              "Use invented SYN- evidence, a valid local member ID and positive integer CAD cents, then confirm the test-only action.",
              "Use invented SYN- evidence, a valid member ID and positive integer CAD cents, then confirm the test-only action.",
            ),
          ),
        );
      return;
    }
    const result = await manualObservations.record(
      res.locals.token as string,
      input,
    );
    if (result.kind === "denied") {
      res
        .status(403)
        .send(
          errorPage(
            "Register unavailable",
            "Platform administrator access is required.",
          ),
        );
      return;
    }
    if (result.kind === "invalid" || result.kind === "member_missing") {
      res
        .status(422)
        .send(
          errorPage(
            "Observation unchanged",
            hostingText(
              "The local member or invented observation details are unavailable.",
              "The member or invented observation details are unavailable.",
            ),
          ),
        );
      return;
    }
    if (result.kind === "conflict") {
      res
        .status(409)
        .send(
          errorPage(
            "Observation unchanged",
            "This test request key has already been used for different details.",
          ),
        );
      return;
    }
    res.redirect(303, "/operator/test-receipts");
  });
  mountPublicationStaffRoutes(app, options.publications);
  app.get("/moderate/proposals", async (req, res) => {
    const continuation = req.query.after;
    const queue = await proposals.moderationPage(
      res.locals.token as string,
      continuation,
    );
    if (!queue) {
      res
        .status(403)
        .send(
          errorPage("Moderation unavailable", "Moderator access is required."),
        );
      return;
    }
    res.send(
      moderationPage(queue.items, res.locals.csrf as string, new Date(), {
        nextCursor: queue.nextCursor,
        continued: continuation !== undefined,
        memberContributions: options.memberContributions === true,
      }),
    );
  });
  app.post("/moderate/proposals/:id/request-changes", async (req, res) => {
    const fields = (req.body ?? {}) as Fields;
    const revision = proposalRevision(fields.revision);
    const attempted = proposalFeedback(fields);
    if (
      Object.keys(req.query).length ||
      Object.keys(fields).some(
        (key) => !["csrf", "revision", "feedback", "confirm"].includes(key),
      ) ||
      revision === undefined ||
      fields.confirm !== "yes" ||
      typeof fields.feedback !== "string" ||
      fields.feedback.length > 1000 ||
      !fields.feedback.trim() ||
      /[\0\uD800-\uDFFF]/u.test(fields.feedback)
    ) {
      res
        .status(422)
        .send(
          proposalChangesRecoveryPage(
            "Use one valid submitted revision, 1–1,000 characters of sample feedback and explicit confirmation. No changes were requested.",
            attempted,
          ),
        );
      return;
    }
    let result: Awaited<ReturnType<ProposalStore["requestChanges"]>>;
    try {
      result = await proposals.requestChanges(
        res.locals.token as string,
        req.params.id as string,
        { expectedRevision: revision, feedback: fields.feedback },
      );
    } catch {
      res
        .status(503)
        .send(
          proposalChangesRecoveryPage(
            "The decision could not be confirmed. Inspect the current queue before any further action.",
            attempted,
            true,
          ),
        );
      return;
    }
    if (result === "requested" || result === "replayed") {
      res.redirect(303, "/moderate/proposals");
      return;
    }
    if (result === "denied") {
      res
        .status(403)
        .send(
          errorPage(
            "Moderation unavailable",
            "Current moderator access to this submitted revision is required.",
          ),
        );
      return;
    }
    res
      .status(result === "invalid" ? 422 : 409)
      .send(
        proposalChangesRecoveryPage(
          result === "invalid"
            ? "The feedback or revision was not accepted. No changes were requested."
            : "The submitted revision or decision changed. Nothing new was saved. Reopen the queue before deciding.",
          attempted,
        ),
      );
  });
  app.post("/moderate/proposals/:id/:action", async (req, res) => {
    const action = req.params.action;
    let moderated = false;
    try {
      if (action === "quarantine" || action === "reject") {
        moderated = await proposals.moderate(
          res.locals.token as string,
          req.params.id as string,
          action,
        );
      }
    } catch {
      res.status(503).send(proposalOperationRecoveryPage("moderation"));
      return;
    }
    if (!moderated) {
      res
        .status(409)
        .send(
          errorPage(
            "Proposal unchanged",
            "Check moderation access and current state.",
          ),
        );
      return;
    }
    res.redirect(303, "/moderate/proposals");
  });
  app.get("/api/offer-hypotheses", (_req, res) =>
    res.json({
      foundation: FOUNDATION_ACCESS,
      coaching: COACHING_OFFERS,
    }),
  );
  app.get("/api/workspaces/:workspaceId/private", async (req, res) => {
    const purpose =
      typeof req.query.purpose === "string" ? req.query.purpose : undefined;
    const access = await authorization.readWorkspace(
      res.locals.token as string,
      req.params.workspaceId as string,
      purpose,
    );
    if (access.kind === "denied") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    res.json(access);
  });
  app.get("/api/cohorts/:cohortId/content/:contentId", async (req, res) => {
    const access = await authorization.readCohort(
      res.locals.token as string,
      req.params.cohortId as string,
      req.params.contentId as string,
    );
    if (access.kind === "denied") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    res.json(access);
  });
  app.get(["/api/evidence/export", "/evidence/export"], async (req, res) => {
    res.set("Referrer-Policy", "no-referrer");
    const html = req.path === "/evidence/export";
    const fail = (status: number, error: string, message: string) => {
      if (html)
        res.status(status).send(errorPage("Export unavailable", message));
      else res.status(status).json({ error });
    };
    const cursor = req.query.cursor;
    if (cursor !== undefined && typeof cursor !== "string") {
      fail(
        403,
        "forbidden",
        "Export access or continuation is unavailable. Return to your private evidence and start again.",
      );
      return;
    }
    const result = await evidence.exportOwned(
      res.locals.token as string,
      cursor,
    );
    if (result.kind === "denied") {
      fail(
        403,
        "forbidden",
        "Export access or continuation is unavailable. Return to your private evidence and start again.",
      );
      return;
    }
    if (result.kind === "unavailable") {
      fail(
        503,
        "export_unavailable",
        "This live page could not be read safely. Return to your private evidence and start again.",
      );
      return;
    }
    if (html) {
      res.send(evidenceExportPage(result.page.number, cursor));
      return;
    }
    res
      .type("application/json")
      .set(
        "Content-Disposition",
        `attachment; filename="deep-native-evidence-page-${result.page.number}.json"`,
      )
      .json(result);
  });
  app.get(["/api/member/export", "/member/export"], async (req, res) => {
    res.set("Referrer-Policy", "no-referrer");
    const html = req.path === "/member/export";
    const fail = (status: number, error: string, message: string) => {
      if (html)
        res.status(status).send(errorPage("Export unavailable", message));
      else
        res
          .status(status)
          .json(status === 413 ? { error, message } : { error });
    };
    const cursor = req.query.cursor;
    if (cursor !== undefined && typeof cursor !== "string") {
      fail(
        403,
        "forbidden",
        "Export access or continuation is unavailable. Return to your learning space and start again.",
      );
      return;
    }
    const result = await memberExport.exportOwned(
      res.locals.token as string,
      cursor,
    );
    if (result.kind === "denied") {
      fail(
        403,
        "forbidden",
        "Export access or continuation is unavailable. Return to your learning space and start again.",
      );
      return;
    }
    if (result.kind === "limit") {
      fail(
        413,
        "export_limit",
        `A single record cannot fit within ${hostingText("this preview's", "the")} ${MAX_MEMBER_EXPORT_RECORDS} records and ${MAX_MEMBER_EXPORT_BYTES / 1024} KiB per-page bounds. No records from this page were returned.`,
      );
      return;
    }
    if (result.kind === "unavailable") {
      fail(
        503,
        "export_unavailable",
        "This live page could not be read safely. Return to your learning space and start again.",
      );
      return;
    }
    if (html) {
      res.send(memberExportPage(result.payload, cursor));
      return;
    }
    res
      .type("application/json")
      .set(
        "Content-Disposition",
        `attachment; filename="deep-native-member-records-page-${result.payload.page.number}.json"`,
      )
      .json(result.payload);
  });
  app.post("/api/evidence", async (req, res) => {
    const scopes = (req.get("x-evidence-scopes") ?? "")
      .split(",")
      .map((scope) => scope.trim())
      .filter(Boolean);
    const learningCircle = scopes.includes("learning-circle")
      ? (req.get("x-learning-circle-id") ?? "")
      : undefined;
    const result = await underLease(res, () =>
      evidence.upload(res.locals.token as string, {
        name: req.get("x-evidence-name") ?? "",
        mediaType: (req.get("content-type") ?? "").split(";", 1)[0]!,
        consent: {
          rightsConfirmed: req.get("x-evidence-rights") === "confirmed",
          privateReview: scopes.includes("private-review"),
          communityPublication: scopes.includes("community-publication"),
          learningCircleId: learningCircle,
        },
        data: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
      }),
    );
    if (result.kind === "denied") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    if (result.kind === "invalid") {
      res.status(422).json({ error: "invalid_evidence" });
      return;
    }
    res.status(201).json(result);
  });
  app.post("/api/evidence/:evidenceId/review", async (req, res) => {
    if (
      !(await evidence.submitForReview(
        res.locals.token as string,
        req.params.evidenceId as string,
      ))
    ) {
      res.status(409).json({ error: "evidence_not_ready" });
      return;
    }
    res.status(204).end();
  });
  app.post(
    "/api/evidence/:evidenceId/revoke-private-review",
    async (req, res) => {
      if (
        !(await evidence.revokePrivateReview(
          res.locals.token as string,
          req.params.evidenceId as string,
        ))
      ) {
        res.status(403).json({ error: "forbidden" });
        return;
      }
      res.status(204).end();
    },
  );
  app.post("/api/evidence/:evidenceId/download-link", async (req, res) => {
    const result = await evidence.issueDownload(
      res.locals.token as string,
      req.params.evidenceId as string,
    );
    if (result.kind === "denied") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    res.json({
      href: `/api/evidence/${req.params.evidenceId as string}/download?capability=${result.capability}`,
      expiresAt: result.expiresAt.toISOString(),
    });
  });
  app.get("/api/evidence/:evidenceId/download", async (req, res) => {
    const result = await evidence.download(
      res.locals.token as string,
      req.params.evidenceId as string,
      typeof req.query.capability === "string" ? req.query.capability : "",
    );
    if (result.kind === "denied") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    if (result.origin) {
      res
        .set(
          "X-Evidence-Origin",
          "platform-provided-invented; local-synthetic; unreviewed",
        )
        .set("X-Evidence-Template", result.origin.templateId)
        .set(
          "X-Evidence-Template-Version",
          String(result.origin.templateVersion),
        )
        .set("X-Evidence-Template-Digest", result.origin.templateDigest);
    }
    res
      .type(result.mediaType)
      .set("Content-Disposition", `attachment; filename="${result.name}"`)
      .send(result.data);
  });
  app.delete("/api/evidence/:evidenceId", async (req, res) => {
    if (
      !(await evidence.remove(
        res.locals.token as string,
        req.params.evidenceId as string,
      ))
    ) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    res.status(204).end();
  });
  app.get("/", async (req, res) => {
    const session = await store.session(res.locals.token as string);
    if (session.kind === "active") {
      if (req.method === "GET" && cookieOptions(options.origin).secure)
        res.cookie(
          COOKIE,
          res.locals.token as string,
          cookieOptions(options.origin, session.expiresAt),
        );
      res.redirect(303, resumeSelection(req.headers.cookie) ?? "/learn");
      return;
    }
    const fresh =
      session.kind === "expired"
        ? token(undefined)
        : (res.locals.token as string);
    res.cookie(COOKIE, fresh, cookieOptions(options.origin));
    res.send(
      welcome(
        csrf(fresh, options.secret),
        [],
        undefined,
        Boolean(options.memberEmail),
        options.memberPassword ? { email: "" } : undefined,
        takeLandingNotice(req, res, options.origin),
      ),
    );
  });
  app.post("/start", async (req, res) => {
    const body = req.body as Fields;
    const start = profileStart(body);
    // SIGNUP-01/03/05: where passwords are offered, a new account signs in
    // with an email and password at once; the email is verified later.
    const signup = options.memberPassword;
    const signupEmail =
      typeof body.signup_email === "string" && body.signup_email.length <= 254
        ? body.signup_email
        : "";
    const signupPassword = body.signup_password;
    const signupCountry =
      body.signup_country === "other" || servedCountry(body.signup_country)
        ? (body.signup_country as string)
        : "";
    if (signup) {
      const problems: { field: string; message: string }[] = [];
      // #12 D02: Canada first. Refused before any lookup, admission or save.
      if (!servedCountry(body.signup_country))
        problems.push({
          field: "signup_country",
          message: OUTSIDE_MARKET_MESSAGE,
        });
      if (!normalizedEmail(signupEmail))
        problems.push({
          field: "signup_email",
          message: "Email address: Enter a valid email address.",
        });
      if (!acceptablePassword(signupPassword))
        problems.push({
          field: "signup_password",
          message: "Password: use 12 to 128 characters.",
        });
      start.errors.push(...(problems as typeof start.errors));
    }
    if (start.input && !start.errors.length) {
      // A well-formed request is admitted before the address is looked up, so
      // asking whether an email is registered is bounded like signing up.
      const refused = await anonymousRefusal("signup", req);
      if (refused) {
        res
          .status(refused.status)
          .set("Cache-Control", "no-store")
          .set("Retry-After", String(refused.retryAfterSeconds))
          .send(
            welcome(
              res.locals.csrf as string,
              [refused.message],
              start,
              Boolean(options.memberEmail),
              signup
                ? { email: signupEmail, country: signupCountry }
                : undefined,
            ),
          );
        return;
      }
      if (signup && !(await signup.emailAvailable(signupEmail)))
        start.errors.push(
          ...([
            {
              field: "signup_email",
              message:
                "Email address: this email is already used for sign-in. Sign in instead, or use another email.",
            },
          ] as { field: string; message: string }[] as typeof start.errors),
        );
    }
    if (!start.input || start.errors.length) {
      res
        .status(422)
        .send(
          welcome(
            res.locals.csrf as string,
            [],
            start,
            Boolean(options.memberEmail),
            signup ? { email: signupEmail, country: signupCountry } : undefined,
          ),
        );
      return;
    }
    const memberToken = res.locals.token as string;
    await store.create(memberToken, start.input);
    if (
      signup &&
      (await signup
        .register(memberToken, signupEmail, signupPassword as string)
        .catch(() => "unavailable")) === "saved"
    )
      // Delivery can take minutes; the new member does not wait for it.
      void options.memberEmail
        ?.requestAttach(memberToken, signupEmail)
        .catch(() => undefined);
    res.redirect(303, resumeSelection(req.headers.cookie) ?? "/learn");
  });
  app.use(
    [
      "/learn",
      "/account",
      "/progress",
      "/lesson",
      "/exercise",
      "/profile",
      "/delete",
      "/library",
      "/practice",
      "/practice-sessions",
      "/support",
      "/review-minutes",
      "/assignments",
      "/milestones",
      "/career",
      "/contribute",
      "/contributions",
      "/contribution-requests",
      "/evidence",
      "/circles",
      "/events",
      "/tailored-review",
      "/availability",
      "/workflow-feedback",
    ],
    async (req, res, next) => {
      const session =
        req.baseUrl === "/account"
          ? await store.session(res.locals.token as string, "account")
          : await store.session(res.locals.token as string);
      if (session.kind !== "active") {
        const write =
          req.method === "POST"
            ? attemptWritePath.exec(req.originalUrl.split("?")[0]!)
            : null;
        const reflectionWrite =
          req.method === "POST"
            ? attemptReflectionWritePath.exec(req.originalUrl.split("?")[0]!)
            : null;
        const proposalWrite =
          req.method === "POST"
            ? proposalEditPath.exec(req.originalUrl.split("?")[0]!)
            : null;
        if (write) {
          res
            .status(401)
            .send(
              assignmentWriteRecoveryPage(
                session.kind === "expired"
                  ? "Session expired"
                  : "Session unavailable",
                "No write was accepted. Copy your response before starting a fresh preview session; the previous private attempt cannot be reopened from a new session.",
                attemptedResponse(req.body, write[2]!),
                write[1]!,
              ),
            );
          return;
        }
        if (reflectionWrite) {
          res
            .status(401)
            .send(
              assignmentReflectionRecoveryPage(
                session.kind === "expired"
                  ? "Session expired"
                  : "Session unavailable",
                "No reflection write was accepted. Copy your text before starting a fresh preview session.",
                reflectionWrite[1]!,
                attemptedReflection(req.body),
              ),
            );
          return;
        }
        if (proposalWrite) {
          res
            .status(401)
            .send(
              proposalEditRecoveryPage(
                proposalWrite[1]!,
                res.locals.csrf as string,
                "No correction was saved. Copy your attempted text before starting a fresh preview session; an expired session cannot reopen the earlier draft.",
                proposalAttempt(req.body),
              ),
            );
          return;
        }
        if (req.method === "GET")
          setLandingNotice(res, "signed-out", options.origin);
        res.redirect(303, "/");
        return;
      }
      res.locals.learner = session.learner;
      res.locals.memberDeadline = session.deadline;
      if (req.method === "GET" && cookieOptions(options.origin).secure)
        res.cookie(
          COOKIE,
          res.locals.token as string,
          cookieOptions(options.origin, session.expiresAt),
        );
      next();
    },
  );
  if (options.learningWorkspace) {
    mountLearningWorkspaceRecords(app, options.learningWorkspace, options);
    if (options.learningWorkspacePublication) {
      mountLearningWorkspaceAssets(
        app,
        options.learningWorkspace,
        options.learningWorkspacePublication,
        options,
      );
      mountLearningWorkspacePages(
        app,
        options.learningWorkspace,
        options.learningWorkspacePublication,
      );
    }
  }
  mountSimpleInvoiceRoutes(app, options.simpleInvoices, options);
  // #850: a student's coaches and course records show on their coaching
  // page wherever the administrator pages that used to hold them are on.
  const studentAdmin = options.localStaffEntry && mode !== "live";
  mountCoachingRoutes(
    app,
    options.simpleInvoices,
    studentAdmin ? options : { ...options, studentAccounts: undefined },
    studentAdmin
      ? {
          roleAdmin: options.roleAdmin,
          administratorEntry: options.administratorEntry,
        }
      : {},
  );
  mountCoachView(app, options.coachView);
  mountAccountRoleAdmin(
    app,
    options.localStaffEntry && mode !== "live" ? options.roleAdmin : undefined,
    options,
  );
  mountStarterGuidanceRoutes(app);
  if (options.sampleFeedback && options.reviewTime)
    mountReviewTimeRoutes(
      app,
      options.reviewTime,
      options.sampleFeedback,
      options.reviewTimeWrites ?? false,
    );
  if (options.reviewerWorklist)
    mountReviewerWorklistRoutes(app, options.reviewerWorklist);
  if (options.sampleFeedback)
    mountSampleFeedbackRoutes(
      app,
      options.sampleFeedback,
      Boolean(options.reviewTime) && options.reviewTimeWrites === true,
    );
  mountWorkflowReviewStaffRoutes(app, options.workflowReviewStaff, options);
  mountSupportAssignmentRoutes(app, options.supportAssignment, options);
  mountSupportTimeGrantRoutes(app, options.supportTimeGrantAdmin, {
    get origin() {
      return options.origin;
    },
    secret: options.secret,
    mode: options.mode,
    administration: options.supportTimeGrantAdministration,
    localStaffEntry: options.localStaffEntry,
  });
  mountCircleGrantRoutes(app, options.circleGrantAdmin, options);
  mountEventCancellationRoutes(app, options.eventCancellations, options);
  mountEventAttendanceRoutes(app, options.eventAttendance, options);
  mountEventRehearsalRoutes(app, options.eventRehearsals, options);
  mountReviewTimeGrantRoutes(app, options.reviewTimeGrantAdmin, {
    get origin() {
      return options.origin;
    },
    secret: options.secret,
    mode: options.mode,
    administration: options.reviewTimeGrantAdministration,
    localStaffEntry: options.localStaffEntry,
  });
  mountSampleAssignmentRoutes(app, options.sampleAssignments, {
    // Runtime and owned port0 previews fill the actual bound origin after listen.
    get origin() {
      return options.origin;
    },
    secret: options.secret,
    mode: options.mode,
    enabled: options.sampleAssignmentAdministration,
    localStaffEntry: options.localStaffEntry,
  });
  mountSupportRequestRoutes(
    app,
    options.supportRequests ?? disabledSupportRequestStore(),
    options.privateSupportIntake,
  );
  app.get("/availability", async (_req, res) => {
    const member = res.locals.learner as Learner;
    const [windows, snapshot] = await Promise.allSettled([
      availability.list(),
      memberHolds.snapshot(res.locals.token as string),
    ]);
    if (
      snapshot.status === "rejected" &&
      snapshot.reason instanceof SlotHoldFailure &&
      snapshot.reason.code === "unavailable"
    ) {
      res
        .status(403)
        .send(
          errorPage(
            "Availability unavailable",
            "Sample availability and receipts are not available to this session.",
          ),
        );
      return;
    }
    const slots = windows.status === "fulfilled" ? windows.value : [];
    const failed =
      windows.status === "rejected" || snapshot.status === "rejected";
    res.status(failed ? 503 : 200).send(
      availabilityPage(
        slots,
        member.timezone ?? undefined,
        failed
          ? "Availability or receipts could not be checked completely. Inspect your receipts again before trying a new sample request."
          : undefined,
        {
          csrf: res.locals.csrf as string,
          requestIds: Object.fromEntries(
            slots.map((slot) => [slot.id, randomUUID()]),
          ),
          snapshot:
            snapshot.status === "fulfilled"
              ? snapshot.value
              : { grants: [], receipts: [] },
        },
      ),
    );
  });
  app.post("/availability/holds", async (req, res) => {
    const fields = (req.body ?? {}) as Fields;
    if (
      Object.keys(fields).some(
        (key) => !["csrf", "slotId", "grantId", "requestId"].includes(key),
      ) ||
      typeof fields.slotId !== "string" ||
      typeof fields.grantId !== "string" ||
      typeof fields.requestId !== "string"
    ) {
      res
        .status(422)
        .send(
          sampleHoldRecoveryPage(
            null,
            "This form was not accepted. Reopen sample availability and use its current form.",
          ),
        );
      return;
    }
    try {
      const id = await memberHolds.request(
        res.locals.token as string,
        fields.slotId,
        fields.grantId,
        fields.requestId,
      );
      res.redirect(303, `/availability/holds/${id}`);
    } catch (error) {
      const uncertain =
        !(error instanceof SlotHoldFailure) || error.code === "uncertain";
      res
        .status(uncertain ? 503 : 409)
        .send(
          sampleHoldRecoveryPage(
            /^[0-9a-f-]{36}$/i.test(fields.requestId) ? fields.requestId : null,
            uncertain
              ? "The sample hold outcome could not be confirmed. Do not assume success or failure; inspect this request's receipt and your current receipts before trying a new request."
              : "No new sample hold was created by this request. The slot, session or matching test allowance may be unavailable, or this request may conflict with an earlier one.",
          ),
        );
    }
  });
  app.post("/availability/holds/:requestId/withdraw", async (req, res) => {
    const requestId = req.params.requestId as string;
    const receiptId = /^[0-9a-f-]{36}$/i.test(requestId) ? requestId : null;
    if (Object.keys(req.body ?? {}).some((key) => key !== "csrf")) {
      res
        .status(422)
        .send(
          sampleHoldRecoveryPage(
            receiptId,
            "This withdrawal form was not accepted. Inspect your receipt and use its current withdrawal action.",
          ),
        );
      return;
    }
    try {
      const id = await memberHolds.withdraw(
        res.locals.token as string,
        requestId,
      );
      res.redirect(303, `/availability/holds/${id}`);
    } catch (error) {
      const uncertain =
        !(error instanceof SlotHoldFailure) || error.code === "uncertain";
      res
        .status(uncertain ? 503 : 409)
        .send(
          sampleHoldRecoveryPage(
            receiptId,
            uncertain
              ? "The withdrawal outcome could not be confirmed. Do not assume success or failure; inspect this request's receipt before trying the withdrawal again."
              : "This withdrawal was not accepted. Inspect your current receipt; it may already be settled or unavailable to this session.",
          ),
        );
    }
  });
  app.get("/availability/holds/:requestId", async (req, res) => {
    const member = res.locals.learner as Learner;
    try {
      const receipt = await memberHolds.get(
        res.locals.token as string,
        req.params.requestId as string,
      );
      if (!receipt) {
        res
          .status(404)
          .send(
            sampleHoldRecoveryPage(
              null,
              "No receipt is currently visible for this request and session. An unavailable receipt alone does not confirm the outcome of an earlier write.",
            ),
          );
        return;
      }
      res.send(
        sampleHoldReceiptPage(
          receipt,
          member.timezone ?? undefined,
          res.locals.csrf as string,
        ),
      );
    } catch {
      res
        .status(503)
        .send(
          sampleHoldRecoveryPage(
            null,
            "Your receipt could not be checked. Inspect your current receipts again before trying a new request.",
          ),
        );
    }
  });
  app.get("/tailored-review", (_req, res) => {
    res.send(tailoredReviewRequestPage(res.locals.csrf as string));
  });
  app.post("/tailored-review", async (req, res) => {
    const domain = (req.body as Fields).domain;
    if (typeof domain !== "string" || !Object.hasOwn(DOMAINS, domain)) {
      res
        .status(422)
        .send(
          tailoredReviewRequestPage(res.locals.csrf as string, [
            "Choose a listed domain before checking availability. No request was accepted.",
          ]),
        );
      return;
    }
    const service = (await tracks.snapshot()).specialties.find(
      (item) => item.domain === domain && item.serviceType === "formal-review",
    );
    if (!service) {
      res
        .status(503)
        .send(
          errorPage(
            "Availability unavailable",
            hostingText(
              "No request was accepted. Please try the local preview later.",
              "No request was accepted. Please try the hosted service later.",
            ),
          ),
        );
      return;
    }
    res
      .status(409)
      .send(tailoredReviewUnavailablePage(service, domain as Domain));
  });
  const preparedSampleChoice =
    Boolean(options.preparedSamples) &&
    preparedSamplesEnabled({
      enabled: options.preparedReviewSamples,
      mode: options.mode,
      origin: options.origin,
      hostedOrigin: options.hostedOrigin,
    });
  app.get("/evidence", async (_req, res) => {
    res.send(
      evidencePage(
        await evidence.owned(res.locals.token as string),
        res.locals.csrf as string,
        [],
        undefined,
        preparedSampleChoice,
      ),
    );
  });
  app.post("/evidence", async (req, res) => {
    const fields = req.body as Fields;
    const name = typeof fields.name === "string" ? fields.name : "";
    const sample = typeof fields.sample === "string" ? fields.sample : "";
    const errors: string[] = [];
    if (!validEvidenceName(name))
      errors.push(`Check the sample title. ${EVIDENCE_NAME_HELP}`);
    if (
      !sample.trim() ||
      sample.length > 4000 ||
      fields.rights_confirmed !== "yes" ||
      fields.private_review_consent !== "yes"
    )
      errors.push(
        "Enter invented text, then confirm your rights and private-review consent.",
      );
    if (errors.length) {
      res
        .status(422)
        .send(
          evidencePage(
            await evidence.owned(res.locals.token as string),
            res.locals.csrf as string,
            errors,
            { name, sample },
            preparedSampleChoice,
          ),
        );
      return;
    }
    if (
      !(await admitFormUpload(req, res, async (errors) =>
        evidencePage(
          await evidence.owned(res.locals.token as string),
          res.locals.csrf as string,
          errors,
          { name, sample },
          preparedSampleChoice,
        ),
      ))
    )
      return;
    const result = await underLease(res, () =>
      evidence.upload(res.locals.token as string, {
        name,
        mediaType: "text/plain",
        data: Buffer.from(sample),
        consent: {
          rightsConfirmed: true,
          privateReview: true,
          communityPublication: false,
        },
      }),
    );
    if (result.kind === "denied") {
      res
        .status(403)
        .send(errorPage("Evidence unavailable", "Refresh your session."));
      return;
    }
    if (result.kind === "invalid") {
      res
        .status(422)
        .send(
          evidencePage(
            await evidence.owned(res.locals.token as string),
            res.locals.csrf as string,
            [
              "This text sample could not be saved. Check its title and contents.",
            ],
            { name, sample },
            preparedSampleChoice,
          ),
        );
      return;
    }
    res.redirect(303, "/evidence");
  });
  app.get("/evidence/local-ai", async (_req, res) => {
    res.send(
      localAiConsentPage(
        await localAiConsent.list(res.locals.token as string),
        res.locals.csrf as string,
        [],
        await localAiControl.current(),
      ),
    );
  });
  app.post("/evidence/local-ai/:evidenceId/grant", async (req, res) => {
    if ((req.body as Fields).confirm !== "yes") {
      res
        .status(422)
        .send(
          errorPage(
            "Confirmation needed",
            hostingText(
              "Choose the local-only permission before continuing.",
              "Choose the simulation permission before continuing.",
            ),
          ),
        );
      return;
    }
    const outcome = await localAiConsent.grant(
      res.locals.token as string,
      req.params.evidenceId as string,
    );
    if (outcome.kind !== "granted") {
      res
        .status(403)
        .send(
          errorPage(
            hostingText(
              "Local simulation unavailable",
              "Simulation unavailable",
            ),
            "Refresh your evidence and check the current version and safety state.",
          ),
        );
      return;
    }
    res.redirect(303, "/evidence/local-ai");
  });
  app.post("/evidence/local-ai/:receiptId/withdraw", async (req, res) => {
    if ((req.body as Fields).confirm !== "yes") {
      res
        .status(422)
        .send(
          errorPage(
            "Confirmation needed",
            "Confirm withdrawal before continuing.",
          ),
        );
      return;
    }
    if (
      !(await localAiConsent.withdraw(
        res.locals.token as string,
        req.params.receiptId as string,
      ))
    ) {
      res
        .status(403)
        .send(
          errorPage(
            "Permission unavailable",
            hostingText(
              "This local permission is no longer available.",
              "This simulation permission is no longer available.",
            ),
          ),
        );
      return;
    }
    res.redirect(303, "/evidence/local-ai");
  });
  app.post("/evidence/local-ai/:receiptId/queue", async (req, res) => {
    const receiptId = req.params.receiptId as string;
    const outcome = await localAiConsent.enqueue(
      res.locals.token as string,
      receiptId,
      receiptId,
    );
    if (outcome.kind === "limit_reached") {
      res.status(409).send(localAiLimitPage());
      return;
    }
    if (outcome.kind !== "queued") {
      const paused = (await localAiControl.current()) === "paused";
      res
        .status(outcome.kind === "conflict" ? 409 : 403)
        .send(
          errorPage(
            hostingText(
              "Local simulation unavailable",
              "Simulation unavailable",
            ),
            paused
              ? hostingText(
                  "Local simulations are paused. No new local job was queued.",
                  "Simulations are paused. No new simulation was queued.",
                )
              : "Refresh the page and check the exact-source permission.",
          ),
        );
      return;
    }
    res.redirect(303, "/evidence/local-ai");
  });
  app.post("/evidence/local-ai/:receiptId/queue-metered", async (req, res) => {
    const fields = req.body as Fields;
    if (fields.confirm !== "yes" || typeof fields.key !== "string") {
      res
        .status(422)
        .send(
          errorPage(
            "Confirmation needed",
            hostingText(
              "Confirm use of one existing local test request before continuing.",
              "Confirm use of one existing test request before continuing.",
            ),
          ),
        );
      return;
    }
    const outcome = await localAiConsent.enqueueMetered(
      res.locals.token as string,
      req.params.receiptId as string,
      fields.key,
    );
    if (outcome.kind === "limit_reached") {
      res.status(409).send(localAiLimitPage());
      return;
    }
    if (outcome.kind === "ceiling_reached") {
      res
        .status(409)
        .send(
          localAiCeilingPage(
            "The test spending ceiling has no room for this request. No test request was held and no provider was contacted.",
          ),
        );
      return;
    }
    if (outcome.kind !== "queued") {
      res
        .status(outcome.kind === "conflict" ? 409 : 403)
        .send(
          errorPage(
            hostingText(
              "Local test request unavailable",
              "Test request unavailable",
            ),
            hostingText(
              "Check current permission, the local pause state and your existing test units. No allowance was granted and no live provider was contacted.",
              "Check current permission, whether simulations are paused and your existing test units. No allowance was granted and no live provider was contacted.",
            ),
          ),
        );
      return;
    }
    res.redirect(303, "/evidence/local-ai");
  });
  app.post("/evidence/local-ai/:jobId/run", async (req, res) => {
    const outcome = await localAiConsent.run(
      res.locals.token as string,
      req.params.jobId as string,
    );
    if (outcome.kind === "ceiling_reached") {
      res
        .status(409)
        .send(
          localAiCeilingPage(
            "Nothing was sent to the provider. Your test request stays reserved and can run when there is room, or withdraw permission to get it back.",
          ),
        );
      return;
    }
    if (outcome.kind !== "completed") {
      const paused = (await localAiControl.current()) === "paused";
      res.status(outcome.kind === "unavailable" ? 409 : 403).send(
        errorPage(
          hostingText("Local simulation unavailable", "Simulation unavailable"),
          paused
            ? hostingText(
                "Local simulations are paused. This attempt will not retry automatically.",
                "Simulations are paused. This attempt will not retry automatically.",
              )
            : outcome.status === "needs_reconciliation" ||
                outcome.status === "failed"
              ? // #190 AIFAULT: the page names the real failure.
                "This attempt did not finish normally and will not retry automatically. Go back to your AI simulation page to see what happened. No live AI provider was contacted."
              : "Refresh the page. No live AI provider was contacted.",
        ),
      );
      return;
    }
    res.redirect(303, "/evidence/local-ai");
  });
  const revisionParent = async (token: string, id: string) =>
    (await evidence.owned(token)).find(
      (item) =>
        item.id === id &&
        item.mediaType === "text/plain" &&
        item.quarantineState === "clean" &&
        item.privateReviewAllowed &&
        (item.submissionStatus === "queued" ||
          item.submissionStatus === "reviewed") &&
        !item.hasRevision &&
        item.revisionNumber < 20,
    );
  app.get("/evidence/:evidenceId/revise", async (req, res) => {
    const parent = await revisionParent(
      res.locals.token as string,
      req.params.evidenceId as string,
    );
    if (!parent) {
      res
        .status(403)
        .send(
          errorPage("Revision unavailable", "This sample cannot be revised."),
        );
      return;
    }
    res.send(evidenceRevisionPage(parent, res.locals.csrf as string));
  });
  app.post("/evidence/:evidenceId/revise", async (req, res) => {
    const fields = req.body as Fields;
    const name = typeof fields.name === "string" ? fields.name : "";
    const sample = typeof fields.sample === "string" ? fields.sample : "";
    const attempted = { name, sample };
    const parent = await revisionParent(
      res.locals.token as string,
      req.params.evidenceId as string,
    );
    if (!parent) {
      res
        .status(403)
        .send(
          errorPage("Revision unavailable", "This sample cannot be revised."),
        );
      return;
    }
    const errors: string[] = [];
    if (!validEvidenceName(name))
      errors.push(`Check the sample title. ${EVIDENCE_NAME_HELP}`);
    if (
      !sample.trim() ||
      sample.length > 4000 ||
      fields.rights_confirmed !== "yes" ||
      fields.private_review_consent !== "yes"
    )
      errors.push(
        "Enter invented text and confirm fresh rights and review consent. Nothing was saved.",
      );
    if (errors.length) {
      res
        .status(422)
        .send(
          evidenceRevisionPage(
            parent,
            res.locals.csrf as string,
            errors,
            attempted,
          ),
        );
      return;
    }
    if (
      !(await admitFormUpload(req, res, (errors) =>
        evidenceRevisionPage(
          parent,
          res.locals.csrf as string,
          errors,
          attempted,
        ),
      ))
    )
      return;
    const result = await underLease(res, () =>
      evidence.upload(res.locals.token as string, {
        name,
        mediaType: "text/plain",
        data: Buffer.from(sample),
        revisesId: parent.id,
        consent: {
          rightsConfirmed: true,
          privateReview: true,
          communityPublication: false,
        },
      }),
    );
    if (result.kind !== "created") {
      res
        .status(result.kind === "invalid" ? 422 : 409)
        .send(
          evidenceRevisionPage(
            parent,
            res.locals.csrf as string,
            [
              "Revision not saved. The original or its eligibility may have changed; refresh your evidence before retrying.",
            ],
            attempted,
          ),
        );
      return;
    }
    res.redirect(303, "/evidence");
  });
  mountPublicationRoutes(
    app,
    options.publications,
    options.memberContributions === true,
  );
  // Copy routes create evidence too, so they share the same upload budget.
  const admitCopy: AdmitCopy = (req, res, render) =>
    admitFormUpload(req, res, ([action]) => render(action!));
  mountPreparedSampleRoutes(app, options.preparedSamples, {
    ...options,
    admit: admitCopy,
  });
  mountAssignmentEvidenceRoutes(
    app,
    options.assignmentEvidence,
    options.assignmentHandoff === true,
    admitCopy,
  );
  app.post("/evidence/:evidenceId/download", async (req, res) => {
    const result = await evidence.issueDownload(
      res.locals.token as string,
      req.params.evidenceId as string,
    );
    if (result.kind === "denied") {
      res
        .status(403)
        .send(errorPage("Download unavailable", "This sample is unavailable."));
      return;
    }
    res.redirect(
      303,
      `/api/evidence/${encodeURIComponent(req.params.evidenceId as string)}/download?capability=${encodeURIComponent(result.capability)}`,
    );
  });
  app.post("/evidence/:evidenceId/queue", async (req, res) => {
    if ((req.body as Fields).acknowledge !== "yes") {
      res
        .status(422)
        .send(
          evidencePage(
            await evidence.owned(res.locals.token as string),
            res.locals.csrf as string,
            [
              hostingText(
                "Acknowledge that no qualified reviewer or response time is available in this preview.",
                "Acknowledge that no qualified reviewer or response time is available here.",
              ),
            ],
          ),
        );
      return;
    }
    if (
      !(await evidence.submitForReview(
        res.locals.token as string,
        req.params.evidenceId as string,
      ))
    ) {
      res
        .status(409)
        .send(
          evidencePage(
            await evidence.owned(res.locals.token as string),
            res.locals.csrf as string,
            [
              hostingText(
                "This sample is not eligible for the local review queue. Refresh and check its current safety, consent and submission state.",
                "This sample is not eligible for the review queue. Refresh and check its current safety, consent and submission state.",
              ),
            ],
          ),
        );
      return;
    }
    res.redirect(303, "/evidence");
  });
  app.post("/evidence/:evidenceId/revoke-private-review", async (req, res) => {
    if ((req.body as Fields).confirm !== "yes") {
      res
        .status(422)
        .send(
          errorPage(
            "Confirmation needed",
            "Confirm the consent change, then retry.",
          ),
        );
      return;
    }
    if (
      !(await evidence.revokePrivateReview(
        res.locals.token as string,
        req.params.evidenceId as string,
      ))
    ) {
      res
        .status(403)
        .send(errorPage("Evidence unavailable", "This sample is unavailable."));
      return;
    }
    res.redirect(303, "/evidence");
  });
  app.post("/evidence/:evidenceId/delete", async (req, res) => {
    if ((req.body as Fields).confirm !== "yes") {
      res
        .status(422)
        .send(
          errorPage("Confirmation needed", "Confirm deletion, then retry."),
        );
      return;
    }
    if (
      !(await evidence.remove(
        res.locals.token as string,
        req.params.evidenceId as string,
      ))
    ) {
      res
        .status(403)
        .send(errorPage("Evidence unavailable", "This sample is unavailable."));
      return;
    }
    res.redirect(303, "/evidence");
  });
  registerCircleDiscussion(
    app,
    options.circleDiscussion ?? disabledCircleDiscussionStore(),
  );
  app.get("/circles", async (_req, res) => {
    const items = await circles.list(res.locals.token as string);
    if (!items) {
      res
        .status(403)
        .send(errorPage("Circles unavailable", "Refresh your session."));
      return;
    }
    res.send(
      circlesPage(
        items,
        (res.locals.learner as Learner).goal,
        res.locals.csrf as string,
        options.circleDiscussionEnabled ?? false,
        await circleReplySummaries(
          options.circleDiscussion ?? disabledCircleDiscussionStore(),
          res.locals.token as string,
          options.circleDiscussionEnabled
            ? items.filter((item) => item.joined).map((item) => item.id)
            : [],
        ),
      ),
    );
  });
  mountEventEnrollmentRoutes(
    app,
    options.eventEnrollments ?? disabledEventEnrollmentStore(),
    Boolean(options.eventAttendance) && options.mode !== "live",
  );
  app.get("/events", async (req, res) => {
    const member = res.locals.learner as Learner;
    const allTopics = req.query.all === "1";
    try {
      const catalog = options.memberEvents
        ? await options.memberEvents.list(res.locals.token)
        : undefined;
      if (
        catalog &&
        (catalog.kind !== "ready" ||
          !Number.isFinite(catalog.deadline) ||
          performance.now() >= catalog.deadline)
      )
        throw Error("Event catalog unavailable");
      const items = listEventPreviews(
        {
          goal: member.goal,
          domainTags: member.domainTags ?? [],
          itRoles: member.itRoles ?? [],
        },
        {
          allTopics,
          ...(catalog?.kind === "ready" ? { catalog: catalog.value } : {}),
        },
      );
      const cancellations = await (
        options.eventEnrollments ?? disabledEventEnrollmentStore()
      ).cancellations(
        res.locals.token,
        items.map((event) => ({
          eventId: event.id,
          eventVersion: event.version,
        })),
      );
      if (!cancellations) throw Error("Event cancellation status unavailable");
      if (
        catalog?.kind === "ready" &&
        (!Number.isFinite(catalog.deadline) ||
          performance.now() >= catalog.deadline)
      )
        throw Error("Event catalog read expired");
      const html = eventDiscoveryPage(
        items,
        member.timezone,
        allTopics,
        options.eventRegistration ?? false,
        cancellations,
      );
      if (
        catalog?.kind === "ready" &&
        (!Number.isFinite(catalog.deadline) ||
          performance.now() >= catalog.deadline)
      )
        throw Error("Event catalog render expired");
      res.send(html);
    } catch {
      res
        .status(503)
        .send(
          errorPage(
            "Event status unavailable",
            "Current event cancellation state could not be checked. No availability or registration is confirmed. Inspect your saved registration history separately.",
          ),
        );
    }
  });
  app.get("/events/:id/:version", async (req, res) => {
    const rawVersion = req.params.version as string;
    const version = /^[1-9][0-9]*$/.test(rawVersion) ? Number(rawVersion) : NaN;
    try {
      const catalog = options.memberEvents
        ? await options.memberEvents.find(
            res.locals.token,
            req.params.id as string,
            version,
          )
        : undefined;
      if (catalog && catalog.kind !== "ready" && catalog.kind !== "invalid")
        throw Error("Event catalog unavailable");
      if (
        catalog?.kind === "ready" &&
        (!Number.isFinite(catalog.deadline) ||
          performance.now() >= catalog.deadline)
      )
        throw Error("Event catalog read expired");
      const detail = eventPreviewDetail(
        req.params.id as string,
        version,
        new Date(),
        catalog
          ? catalog.kind === "ready" && catalog.value
            ? [catalog.value]
            : []
          : undefined,
      );
      if (detail.status === "missing") {
        res
          .status(404)
          .send(
            errorPage(
              "Event version unavailable",
              hostingText(
                "This exact event version is not in the local preview. Browse current sample events separately.",
                "This exact event version is not available. Browse current sample events separately.",
              ),
            ),
          );
        return;
      }
      const cancellations = await (
        options.eventEnrollments ?? disabledEventEnrollmentStore()
      ).cancellations(res.locals.token, [
        { eventId: detail.event.id, eventVersion: detail.event.version },
      ]);
      if (!cancellations) throw Error("Event cancellation status unavailable");
      if (
        catalog?.kind === "ready" &&
        (!Number.isFinite(catalog.deadline) ||
          performance.now() >= catalog.deadline)
      )
        throw Error("Event catalog read expired");
      const html = eventDetailPage(
        detail,
        (res.locals.learner as Learner).timezone,
        options.eventRegistration ?? false,
        cancellations[0]?.cancelledAt ?? null,
      );
      if (
        catalog?.kind === "ready" &&
        (!Number.isFinite(catalog.deadline) ||
          performance.now() >= catalog.deadline)
      )
        throw Error("Event catalog render expired");
      res.status(detail.status === "current" ? 200 : 410).send(html);
    } catch {
      res
        .status(503)
        .send(
          errorPage(
            "Event status unavailable",
            "Current event cancellation state could not be checked. No availability or registration is confirmed. Inspect your saved registration history separately.",
          ),
        );
    }
  });
  app.post("/circles/:id/join", async (req, res) => {
    let result;
    try {
      result = await circles.join(
        res.locals.token as string,
        req.params.id as string,
      );
    } catch {
      res.status(503).send(circleMembershipRecoveryPage());
      return;
    }
    if (result !== "joined") {
      res
        .status(result === "full" ? 409 : 404)
        .send(
          errorPage(
            result === "full" ? "Circle is full" : "Circle unavailable",
            "Your membership was not changed. Return to the circle list for current availability.",
          ),
        );
      return;
    }
    res.redirect(303, "/circles");
  });
  app.post("/circles/:id/leave", async (req, res) => {
    let left;
    try {
      left = await circles.leave(
        res.locals.token as string,
        req.params.id as string,
      );
    } catch {
      res.status(503).send(circleMembershipRecoveryPage());
      return;
    }
    if (!left) {
      res
        .status(409)
        .send(
          errorPage(
            "Membership unchanged",
            "You may already have left this circle. Refresh the list to check.",
          ),
        );
      return;
    }
    res.redirect(303, "/circles");
  });
  app.get("/contribute", async (req, res) => {
    const workflowId = req.query.workflow;
    const workflow =
      typeof workflowId === "string" ? await workflowBundle(workflowId) : null;
    if (workflowId !== undefined && !workflow) {
      res
        .status(404)
        .send(
          errorPage(
            "Workflow unavailable",
            "Choose a current sample workflow.",
          ),
        );
      return;
    }
    const owned = await proposals.owned(res.locals.token as string);
    if (!owned) {
      res
        .status(403)
        .send(
          errorPage(
            "Proposals unavailable",
            "Reopen your private session before checking current proposals.",
          ),
        );
      return;
    }
    res.send(
      proposalListPage(
        owned,
        res.locals.csrf as string,
        workflow,
        options.memberContributions === true,
      ),
    );
  });
  app.post("/contribute", async (req, res) => {
    const fields = (req.body ?? {}) as Fields;
    if (
      Object.keys(req.query).length ||
      Object.keys(fields).some(
        (key) =>
          ![
            "csrf",
            "title",
            "body",
            "sources",
            "sample_confirmed",
            "workflow_id",
            "workflow_version",
          ].includes(key),
      )
    ) {
      res
        .status(422)
        .send(
          errorPage(
            "Proposal not saved",
            "Use only the contribution form fields. Nothing was saved.",
          ),
        );
      return;
    }
    const value = (name: string) =>
      typeof fields[name] === "string" ? (fields[name] as string) : "";
    const workflow =
      Object.hasOwn(fields, "workflow_id") ||
      Object.hasOwn(fields, "workflow_version")
        ? {
            id: value("workflow_id"),
            version: /^[1-9][0-9]*$/.test(value("workflow_version"))
              ? Number(value("workflow_version"))
              : Number.NaN,
          }
        : undefined;
    const proposal = {
      title: value("title"),
      body: value("body"),
      sources: value("sources"),
    };
    if (validProposal(proposal)) {
      const refused = await memberRecordRefusal(req, res);
      if (refused) {
        res.send(
          proposalNotSavedPage(
            refused,
            res.locals.csrf as string,
            Object.fromEntries(
              Object.entries(fields).filter(
                (entry): entry is [string, string] =>
                  entry[0] !== "csrf" && typeof entry[1] === "string",
              ),
            ),
          ),
        );
        return;
      }
    }
    let id: string | null;
    try {
      id = await proposals.createDraft(
        res.locals.token as string,
        proposal,
        fields.sample_confirmed === "yes",
        workflow,
      );
    } catch {
      res.status(503).send(proposalOperationRecoveryPage("creation"));
      return;
    }
    if (!id) {
      res
        .status(422)
        .send(
          errorPage(
            "Proposal not saved",
            "Use sample information and complete every field. If this was a workflow improvement, reopen its current version before saving.",
          ),
        );
      return;
    }
    res.redirect(303, `/contribute/${id}`);
  });
  app.get("/contribute/:id", async (req, res) => {
    const proposal = await proposals.preview(
      res.locals.token as string,
      req.params.id as string,
    );
    if (!proposal) {
      res
        .status(404)
        .send(
          errorPage(
            "Proposal unavailable",
            "Only your own proposal can be opened.",
          ),
        );
      return;
    }
    const current = proposal.workflowId
      ? await workflowBundle(proposal.workflowId)
      : null;
    res.send(
      proposalPreviewPage(
        proposal,
        res.locals.csrf as string,
        !proposal.workflowId || current?.version === proposal.workflowVersion,
        Boolean(options.publications),
      ),
    );
  });
  // WFB-LABEL (#115): a refused correction is worded for the owner's own
  // proposal. Anything else (not theirs, unreadable) yields nothing. An
  // unconfirmed save (503) is not followed by another read of a failing store.
  const ownProposalOrigin = async (token: string, id: string) => {
    try {
      const proposal = await proposals.preview(token, id);
      return proposal ? (proposal.origin ?? "sample") : undefined;
    } catch {
      return undefined;
    }
  };
  app.post("/contribute/:id/edit", async (req, res) => {
    const fields = (req.body ?? {}) as Fields;
    const attempted = proposalAttempt(fields);
    const revision = proposalRevision(fields.revision);
    const proposalOrigin = () =>
      ownProposalOrigin(res.locals.token as string, req.params.id as string);
    const permitted = new Set(["csrf", "revision", "title", "body", "sources"]);
    const malformed =
      Object.keys(req.query).length > 0 ||
      Object.keys(fields).some((key) => !permitted.has(key));
    const textValid = [
      [fields.title, 160],
      [fields.body, 4000],
      [fields.sources, 1000],
    ].every(
      ([value, max]) =>
        typeof value === "string" &&
        value.trim().length > 0 &&
        value.length <= (max as number) &&
        !/[\0\uD800-\uDFFF]/u.test(value),
    );
    if (revision === undefined || malformed || !textValid) {
      const origin = await proposalOrigin();
      res
        .status(422)
        .send(
          proposalEditRecoveryPage(
            req.params.id as string,
            res.locals.csrf as string,
            `Complete the title, original ${origin === "member" ? "contribution" : "sample"} and sources notes within their limits. Use one value per field and reopen the current preview if its revision is missing or changed. No correction was saved.`,
            attempted,
            revision,
            false,
            origin,
          ),
        );
      return;
    }
    let result: Awaited<ReturnType<ProposalStore["editDraft"]>>;
    try {
      result = await proposals.editDraft(
        res.locals.token as string,
        req.params.id as string,
        attempted,
        revision,
      );
    } catch {
      res
        .status(503)
        .send(
          proposalEditRecoveryPage(
            req.params.id as string,
            res.locals.csrf as string,
            "Saving could not be confirmed. Copy your attempted text and open the current preview to check the saved revision before trying again.",
            attempted,
            undefined,
            true,
          ),
        );
      return;
    }
    if (result === "saved") {
      res.redirect(303, `/contribute/${req.params.id}`);
      return;
    }
    if (result === "denied") {
      res
        .status(404)
        .send(
          errorPage(
            "Proposal unavailable",
            "Only an active owner can correct an eligible current private proposal.",
          ),
        );
      return;
    }
    res
      .status(result === "invalid" ? 422 : 409)
      .send(
        proposalEditRecoveryPage(
          req.params.id as string,
          res.locals.csrf as string,
          result === "conflict"
            ? "The saved draft changed after this form opened. Nothing was saved. Open the current private preview before choosing what to keep."
            : "The correction fields or revision could not be accepted, or this workflow version is no longer current. Nothing was saved. Check the field limits and open the current private preview before trying again.",
          attempted,
          undefined,
          false,
          await proposalOrigin(),
        ),
      );
  });
  app.post("/contribute/:id/submit", async (req, res) => {
    const fields = (req.body ?? {}) as Fields;
    const revision = proposalRevision(fields.revision);
    if (
      Object.keys(req.query).length > 0 ||
      revision === undefined ||
      Object.keys(fields).some(
        (key) => !["csrf", "revision", "rights_confirmed"].includes(key),
      ) ||
      (fields.rights_confirmed !== undefined &&
        fields.rights_confirmed !== "yes")
    ) {
      res
        .status(409)
        .send(
          proposalEditRecoveryPage(
            req.params.id as string,
            res.locals.csrf as string,
            "Submission needs one valid saved revision and explicit rights confirmation. Nothing was submitted.",
            { title: "", body: "", sources: "" },
            undefined,
            false,
            await ownProposalOrigin(
              res.locals.token as string,
              req.params.id as string,
            ),
          ),
        );
      return;
    }
    let result: Awaited<ReturnType<ProposalStore["submit"]>>;
    try {
      result = await proposals.submit(
        res.locals.token as string,
        req.params.id as string,
        fields.rights_confirmed === "yes",
        revision,
      );
    } catch {
      res
        .status(503)
        .send(proposalSubmissionRecoveryPage(req.params.id as string));
      return;
    }
    if (result !== "submitted" && result !== "replayed") {
      res
        .status(409)
        .send(
          proposalEditRecoveryPage(
            req.params.id as string,
            res.locals.csrf as string,
            result === "conflict"
              ? "The saved draft changed after this submission form opened. Nothing was submitted. Review the current private preview and confirm rights for its revision."
              : "Confirm original rights and check the current draft state. Nothing was submitted.",
            { title: "", body: "", sources: "" },
            undefined,
            false,
            await ownProposalOrigin(
              res.locals.token as string,
              req.params.id as string,
            ),
          ),
        );
      return;
    }
    res.redirect(303, `/contribute/${req.params.id}`);
  });
  app.post("/contribute/:id/withdraw", async (req, res) => {
    const fields = (req.body ?? {}) as Fields;
    let withdrawn: boolean;
    try {
      if (
        Object.keys(req.query).length > 0 ||
        Object.keys(fields).some((key) => !["csrf", "confirm"].includes(key)) ||
        fields.confirm !== "yes"
      ) {
        withdrawn = false;
      } else {
        withdrawn = await proposals.withdraw(
          res.locals.token as string,
          req.params.id as string,
        );
      }
    } catch {
      res
        .status(503)
        .send(
          proposalOperationRecoveryPage("withdrawal", req.params.id as string),
        );
      return;
    }
    if (!withdrawn) {
      res
        .status(409)
        .send(
          errorPage(
            "Proposal not withdrawn",
            "Confirm withdrawal and check the current state.",
          ),
        );
      return;
    }
    res.redirect(303, `/contribute/${req.params.id}`);
  });
  app.get("/workflows", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const [items, retired] = await Promise.all([
      workflowRegistry(q, options.workflowRoot),
      retiredWorkflows(options.workflowRoot),
    ]);
    res.send(workflowRegistryPage(items, q.slice(0, 100), retired));
  });
  const workflowPage =
    (download: boolean): express.RequestHandler =>
    async (req, res) => {
      const item = await workflowBundle(
        req.params.id as string,
        options.workflowRoot,
      );
      if (!item) {
        res
          .status(404)
          .send(
            workflowUnavailablePage(
              "Workflow unavailable",
              "This workflow does not exist or is not currently available.",
            ),
          );
        return;
      }
      const query = req.query;
      const version = query.version;
      const malformedShape = Object.keys(query).some((key) =>
        /^version(?:\[|\.)/.test(key),
      );
      if (
        malformedShape ||
        ((download || version !== undefined) &&
          (typeof version !== "string" ||
            !/^[1-9][0-9]*$/.test(version) ||
            !Number.isSafeInteger(Number(version))))
      ) {
        res
          .status(400)
          .send(
            workflowUnavailablePage(
              "Workflow version required",
              "Choose a current workflow, then use its versioned link to read or download it.",
            ),
          );
        return;
      }
      if (version !== undefined && Number(version) !== item.version) {
        res
          .status(409)
          .send(
            workflowUnavailablePage(
              "Workflow version unavailable",
              "The requested workflow version is unavailable here. Choose the current version from the workflow list to continue.",
            ),
          );
        return;
      }
      if (!download) {
        res.send(workflowDetailPage(item));
        return;
      }
      res.type("text/markdown; charset=utf-8");
      res.attachment(`${item.id}-v${item.version}.md`);
      res.send(item.download);
    };
  app.get("/workflows/:id", workflowPage(false));
  app.get("/workflows/:id/download", workflowPage(true));
  mountWorkflowReviewRoutes(app, options.workflowReviews);
  app.get("/workflow-feedback/:id", async (req, res) => {
    const id = req.params.id as string;
    const [item, reports] = await Promise.all([
      workflowBundle(id),
      workflowFeedback.list(res.locals.token as string),
    ]);
    if (reports === null) {
      res
        .status(403)
        .send(
          errorPage(
            "Feedback unavailable",
            "Your private feedback is unavailable.",
          ),
        );
      return;
    }
    const own = reports.filter((report) => report.workflowId === id);
    if (!item && own.length === 0) {
      res
        .status(404)
        .send(
          errorPage(
            "Workflow unavailable",
            "This demonstration does not exist.",
          ),
        );
      return;
    }
    res.send(
      workflowFeedbackPage(item, own, res.locals.csrf as string, id, {
        configured: Boolean(options.workflowReviews),
        enabled:
          Boolean(options.workflowReviews) &&
          options.workflowReviewRequests === true &&
          options.mode !== "live",
      }),
    );
  });
  app.post("/workflow-feedback/:id/save", async (req, res) => {
    const fields = req.body as Fields;
    const version = Number(fields.workflow_version);
    const revision = Number(fields.revision);
    const note = parseWorkflowFeedback(fields.note);
    if (
      fields.confirm !== "yes" ||
      !note ||
      !Number.isSafeInteger(version) ||
      version < 1 ||
      !Number.isSafeInteger(revision) ||
      revision < 0
    ) {
      res
        .status(422)
        .send(
          errorPage(
            "Feedback not saved",
            "Enter 1–1,000 characters of private feedback and confirm your intent.",
          ),
        );
      return;
    }
    const saved = await workflowFeedback.save(
      res.locals.token as string,
      req.params.id as string,
      version,
      note,
      revision,
    );
    if (saved === "uncertain") {
      res
        .status(503)
        .send(
          errorPage(
            "Feedback save unconfirmed",
            "We could not confirm whether your note was saved. Reopen the workflow and check your current note before trying again.",
          ),
        );
      return;
    }
    if (!saved) {
      res
        .status(409)
        .send(
          errorPage(
            "Feedback unchanged",
            "Nothing was saved. Reopen the workflow and check its current version and your note before trying again.",
          ),
        );
      return;
    }
    res.redirect(303, `/workflow-feedback/${req.params.id}`);
  });
  app.post("/workflow-feedback/:id/withdraw", async (req, res) => {
    const fields = req.body as Fields;
    const version = Number(fields.workflow_version);
    const revision = Number(fields.revision);
    if (
      fields.confirm !== "yes" ||
      !Number.isSafeInteger(version) ||
      version < 1 ||
      !Number.isSafeInteger(revision) ||
      revision < 1
    ) {
      res
        .status(422)
        .send(
          errorPage(
            "Feedback unchanged",
            "Confirm withdrawal from your private note.",
          ),
        );
      return;
    }
    const withdrawn = await workflowFeedback.withdraw(
      res.locals.token as string,
      req.params.id as string,
      version,
      revision,
    );
    if (withdrawn === "uncertain") {
      res
        .status(503)
        .send(
          errorPage(
            "Feedback withdrawal unconfirmed",
            "We could not confirm whether your note was removed. Reopen the workflow and check your current note before trying again.",
          ),
        );
      return;
    }
    if (!withdrawn) {
      res
        .status(409)
        .send(
          errorPage(
            "Feedback unchanged",
            "Nothing was removed. Reopen your private note to check its current state.",
          ),
        );
      return;
    }
    res.redirect(303, `/workflow-feedback/${req.params.id}`);
  });
  app.get("/library", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const goal =
      typeof req.query.goal === "string" ? req.query.goal : undefined;
    const background =
      typeof req.query.background === "string"
        ? req.query.background
        : undefined;
    const domain =
      typeof req.query.domain === "string" ? req.query.domain : undefined;
    res.send(
      libraryPage(
        await catalog.search({ q, goal, background, domain }),
        { q, goal, background, domain },
        await store.lessonActivities(res.locals.token as string),
      ),
    );
  });
  app.get("/library/:id", async (req, res) => {
    const item = await catalog.published(req.params.id as string);
    if (!item) {
      res
        .status(404)
        .send(
          errorPage(
            "Content unavailable",
            "Only published versions appear in the learning library.",
          ),
        );
      return;
    }
    const requestedVersion = req.query.version;
    if (
      requestedVersion !== undefined &&
      (typeof requestedVersion !== "string" ||
        !/^[1-9][0-9]*$/.test(requestedVersion) ||
        Number(requestedVersion) !== item.version)
    ) {
      res
        .status(409)
        .send(
          errorPage(
            "Content version unavailable",
            "That exact published version is no longer current. Return to your learning path to check its prerequisites again.",
          ),
        );
      return;
    }
    if (item.kind === "lesson") {
      if (
        !(await store.openLesson(
          res.locals.token as string,
          item.id,
          item.version,
        ))
      ) {
        res
          .status(409)
          .send(
            errorPage(
              "Lesson changed",
              "Return to the library for the current published version.",
            ),
          );
        return;
      }
    }
    const activity =
      item.kind === "lesson"
        ? (await store.lessonActivities(res.locals.token as string)).find(
            (entry) =>
              entry.contentId === item.id &&
              entry.contentVersion === item.version,
          )
        : undefined;
    res.send(
      contentPreview(
        item.structuredPrerequisites
          ? withPrerequisiteTitles([item], await catalog.search({}))[0]!
          : item,
        false,
        res.locals.csrf as string,
        activity,
      ),
    );
  });
  app.get("/library/:id/practice-session", async (req, res) => {
    const source = await practiceSessions.source(
      res.locals.token as string,
      req.params.id as string,
    );
    if (!source) {
      res
        .status(404)
        .send(
          practiceSessionRecoveryPage(
            "Practice source unavailable",
            "This source is not currently eligible for your goal. Retained sessions remain in your private history.",
          ),
        );
      return;
    }
    res.send(
      practiceSessionStartPage(
        source,
        res.locals.csrf as string,
        options.practiceSessionAllowance === true,
      ),
    );
  });
  app.post("/library/:id/practice-session/start", async (req, res) => {
    const fields = (req.body ?? {}) as Fields;
    const version = Number(fields.content_version);
    if (
      typeof fields.csrf !== "string" ||
      Object.keys(fields).some(
        (key) =>
          ![
            "csrf",
            "content_version",
            "goal",
            "prompt_version",
            "synthetic",
          ].includes(key),
      ) ||
      typeof fields.content_version !== "string" ||
      !/^[1-9][0-9]*$/.test(fields.content_version) ||
      !Number.isSafeInteger(version) ||
      version > 2_147_483_647 ||
      typeof fields.goal !== "string" ||
      !Object.hasOwn(GOALS, fields.goal) ||
      typeof fields.prompt_version !== "string" ||
      fields.prompt_version.length === 0 ||
      fields.prompt_version.length > 80 ||
      (inventedInputOnly() && fields.synthetic !== "yes")
    ) {
      res
        .status(422)
        .send(
          practiceSessionRecoveryPage(
            hostingText(
              "Confirm sample practice",
              "Check your practice request",
            ),
            hostingText(
              hostingText(
                "Open an eligible source and confirm invented or sample-only practice using its exact version, goal and prompt.",
                "Open an eligible source using its exact version, goal and prompt.",
              ),
              "Open an eligible source and start practice using its exact version, goal and prompt.",
            ),
          ),
        );
      return;
    }
    const result = await practiceSessions.start(res.locals.token as string, {
      contentId: req.params.id as string,
      contentVersion: version,
      goal: fields.goal as keyof typeof GOALS,
      promptVersion: fields.prompt_version,
    });
    if (result.kind === "allowance-needed") {
      res.status(409).send(practiceSessionAllowanceNeededPage());
      return;
    }
    if (!("sessionId" in result)) {
      res
        .status(409)
        .send(
          practiceSessionRecoveryPage(
            "Session not started",
            "This exact practice slot is unavailable or withdrawn. Inspect saved history before opening a current eligible source.",
          ),
        );
      return;
    }
    res.redirect(
      303,
      `/practice-sessions/${encodeURIComponent(result.sessionId)}`,
    );
  });
  app.get("/practice-sessions", async (req, res) => {
    if (
      Object.keys(req.query).some((key) => key !== "after") ||
      (req.query.after !== undefined && typeof req.query.after !== "string")
    ) {
      res
        .status(400)
        .send(
          practiceSessionRecoveryPage(
            "History page unavailable",
            "Open private session history from its first page.",
          ),
        );
      return;
    }
    const result = await practiceSessions.history(
      res.locals.token as string,
      req.query.after as string | undefined,
    );
    if (!result) {
      res
        .status(404)
        .send(
          practiceSessionRecoveryPage(
            "History page unavailable",
            "This private history page is unavailable. Open the first page using your current member session.",
          ),
        );
      return;
    }
    // COACHMOCK-05: only the first page carries the coach section, and a
    // failed check never hides the member's own history.
    const coach =
      req.query.after === undefined
        ? await memberHolds
            .snapshot(res.locals.token as string)
            .then(coachPracticeState, () => ({ kind: "failed" as const }))
        : undefined;
    res.send(practiceSessionHistoryPage(result, coach));
  });
  app.get("/practice-sessions/:sessionId", async (req, res) => {
    const detail = await practiceSessions.detail(
      res.locals.token as string,
      req.params.sessionId as string,
    );
    if (!detail) {
      res
        .status(404)
        .send(
          practiceSessionRecoveryPage(
            "Practice session unavailable",
            "No owned practice session is available at this address.",
          ),
        );
      return;
    }
    res.send(practiceSessionPage(detail, res.locals.csrf as string));
  });
  app.post("/practice-sessions/:sessionId/responses", async (req, res) => {
    const fields = (req.body ?? {}) as Fields;
    const expectedSequence = Number(fields.expected_sequence);
    if (
      typeof fields.csrf !== "string" ||
      Object.keys(fields).some(
        (key) =>
          !["csrf", "expected_sequence", "response", "synthetic"].includes(key),
      ) ||
      typeof fields.expected_sequence !== "string" ||
      !/^[1-9][0-9]*$/.test(fields.expected_sequence) ||
      !Number.isSafeInteger(expectedSequence) ||
      expectedSequence > 51 ||
      typeof fields.response !== "string" ||
      !fields.response.trim() ||
      fields.response.length > 1000 ||
      (inventedInputOnly() && fields.synthetic !== "yes")
    ) {
      res
        .status(422)
        .send(
          practiceSessionRecoveryPage(
            "Response not accepted",
            hostingText(
              hostingText(
                "Write 1 to 1,000 characters using only invented or sample information, confirm saving, and use the next sequence from the saved session.",
                "Write 1 to 1,000 characters and use the next sequence from the saved session.",
              ),
              "Write 1 to 1,000 characters and use the next sequence from the saved session.",
            ),
          ),
        );
      return;
    }
    const result = await practiceSessions.append(
      res.locals.token as string,
      req.params.sessionId as string,
      { expectedSequence, response: fields.response },
    );
    if (result !== "saved" && result !== "replayed") {
      res
        .status(409)
        .send(
          practiceSessionRecoveryPage(
            "Response not accepted",
            "The session or sequence is unavailable, changed, full or withdrawn. Inspect its saved history before trying again; no comparison is generated on this page.",
          ),
        );
      return;
    }
    res.redirect(
      303,
      `/practice-sessions/${encodeURIComponent(req.params.sessionId as string)}`,
    );
  });
  // #200 PRACTICE-AI: ask for one simulated suggestion on a saved pair.
  app.post(
    "/practice-sessions/:sessionId/pairs/:sequence/suggestion",
    async (req, res) => {
      const fields = (req.body ?? {}) as Fields;
      const raw = req.params.sequence as string;
      const sequence = Number(raw);
      if (
        typeof fields.csrf !== "string" ||
        Object.keys(fields).some((key) => key !== "csrf") ||
        !/^[1-9][0-9]?$/.test(raw) ||
        !practiceSessions.suggest
      ) {
        res
          .status(404)
          .send(
            practiceSessionRecoveryPage(
              "Suggestion not requested",
              "Open the exact saved session and choose the pair again. Nothing was requested.",
            ),
          );
        return;
      }
      const result = await practiceSessions.suggest(
        res.locals.token as string,
        req.params.sessionId as string,
        sequence,
      );
      if (
        result === "paused" ||
        result === "limit" ||
        result === "ceiling" ||
        result === "unavailable"
      ) {
        res.status(result === "unavailable" ? 404 : 409).send(
          practiceSessionRecoveryPage(
            "Suggestion not requested",
            {
              paused:
                "Simulated AI suggestions are paused on this service. Nothing was requested.",
              limit:
                "You already have 3 unfinished AI requests. Nothing was requested; try again once one finishes.",
              ceiling:
                "The test spending ceiling for simulated AI on this service has no room for this suggestion. Nothing was requested and no provider was contacted.",
              unavailable:
                "This pair, its session or its exact source version is unavailable for a suggestion. Nothing was requested.",
            }[result],
          ),
        );
        return;
      }
      res.redirect(
        303,
        `/practice-sessions/${encodeURIComponent(req.params.sessionId as string)}#pair-${sequence}`,
      );
    },
  );
  app.post("/practice-sessions/:sessionId/withdraw", async (req, res) => {
    const fields = (req.body ?? {}) as Fields;
    if (
      typeof fields.csrf !== "string" ||
      fields.confirm !== "yes" ||
      Object.keys(fields).some((key) => key !== "csrf" && key !== "confirm")
    ) {
      res
        .status(422)
        .send(
          practiceSessionRecoveryPage(
            "Confirm session withdrawal",
            "Open the exact saved session and confirm removal of all its response, comparison and source-excerpt text.",
          ),
        );
      return;
    }
    const result = await practiceSessions.withdraw(
      res.locals.token as string,
      req.params.sessionId as string,
    );
    if (result === "unavailable") {
      res
        .status(404)
        .send(
          practiceSessionRecoveryPage(
            "Practice session unavailable",
            "No owned practice session is available at this address.",
          ),
        );
      return;
    }
    res.redirect(
      303,
      `/practice-sessions/${encodeURIComponent(req.params.sessionId as string)}`,
    );
  });
  app.get("/practice", async (_req, res) => {
    res.send(
      privatePracticeHistoryPage(
        await practice.history(res.locals.token as string),
        res.locals.csrf as string,
      ),
    );
  });
  app.post("/practice/:id/:version/withdraw", async (req, res) => {
    const id = req.params.id as string;
    const rawVersion = req.params.version as string;
    const version = Number(rawVersion);
    if (
      !/^[A-Z]{2,5}-[0-9]{3}$/.test(id) ||
      !/^[1-9][0-9]*$/.test(rawVersion) ||
      !Number.isSafeInteger(version) ||
      version > 2_147_483_647
    ) {
      res
        .status(404)
        .send(
          errorPage(
            "Practice note unavailable",
            "No owned note matches that exact version.",
          ),
        );
      return;
    }
    const fields = (req.body ?? {}) as Fields;
    if (
      typeof fields.csrf !== "string" ||
      fields.confirm !== "yes" ||
      Object.keys(fields).some((key) => key !== "csrf" && key !== "confirm")
    ) {
      res
        .status(422)
        .send(
          errorPage(
            "Confirm withdrawal",
            "Open private practice history and confirm the exact note you want to withdraw.",
          ),
        );
      return;
    }
    try {
      const result = await practice.withdraw(
        res.locals.token as string,
        id,
        version,
      );
      if (result === "unavailable") {
        res
          .status(404)
          .send(
            errorPage(
              "Practice note unavailable",
              "No owned note matches that exact version.",
            ),
          );
        return;
      }
      res.redirect(303, "/practice");
    } catch {
      res
        .status(503)
        .send(
          errorPage(
            "Withdrawal outcome unknown",
            "The storage result could not be confirmed. Open private practice history and inspect this exact version before trying again.",
          ),
        );
    }
  });
  app.get("/library/:id/practice", async (req, res) => {
    const source = await practice.current(
      res.locals.token as string,
      req.params.id as string,
    );
    if (!source) {
      res
        .status(404)
        .send(
          errorPage(
            "Practice source unavailable",
            "This lesson is not currently eligible for your goal. Your saved notes, if any, remain in private practice history.",
          ),
        );
      return;
    }
    res.send(privatePracticePage(source, res.locals.csrf as string));
  });
  app.post("/library/:id/practice", async (req, res) => {
    const fields = req.body as Fields;
    const source = await practice.current(
      res.locals.token as string,
      req.params.id as string,
    );
    if (!source) {
      res
        .status(409)
        .send(
          errorPage(
            "Practice source unavailable",
            "Return to your private practice history. This lesson is not currently eligible for a new note or feedback.",
          ),
        );
      return;
    }
    const version = Number(fields.content_version);
    if (!Number.isSafeInteger(version) || version !== source.version) {
      res
        .status(409)
        .send(
          errorPage(
            "Practice source changed",
            "Reopen the current lesson before saving a note. Your earlier version was not overwritten.",
          ),
        );
      return;
    }
    const response = fields.response;
    if (
      typeof response !== "string" ||
      response.trim().length === 0 ||
      response.length > 1000 ||
      (inventedInputOnly() && fields.synthetic !== "yes")
    ) {
      res
        .status(422)
        .send(
          privatePracticePage(
            source,
            res.locals.csrf as string,
            hostingText(
              hostingText(
                "Write 1 to 1,000 characters using only invented or sample information, then confirm the saving checkbox.",
                "Write 1 to 1,000 characters.",
              ),
              "Write 1 to 1,000 characters.",
            ),
            typeof response === "string" ? response.slice(0, 1000) : "",
          ),
        );
      return;
    }
    const result = await practice.save(
      res.locals.token as string,
      source.id,
      version,
      response.trim(),
    );
    if (result === "unavailable") {
      res
        .status(409)
        .send(
          errorPage(
            "Practice source changed",
            "The source changed before your note was saved. Return to private practice history or reopen the current lesson.",
          ),
        );
      return;
    }
    if (result === "conflict") {
      res
        .status(409)
        .send(
          errorPage(
            "A note already exists",
            "This lesson version accepts one private note. Return to the practice page to see the saved response; it was not overwritten.",
          ),
        );
      return;
    }
    if (result === "withdrawn") {
      res
        .status(409)
        .send(
          errorPage(
            "Practice note withdrawn",
            "This lesson version has a withdrawn marker and cannot accept another note. Inspect private practice history before trying another version.",
          ),
        );
      return;
    }
    res.redirect(303, `/library/${encodeURIComponent(source.id)}/practice`);
  });
  // #202: ask about the exact lesson version under the reader's eligibility.
  mountStudyQuestionRoutes(app, async (token, id) => {
    const item = await catalog.published(id);
    return item &&
      item.kind === "lesson" &&
      item.state === "published" &&
      !item.requiresQualifiedSignoff &&
      (await store.openLesson(token, item.id, item.version))
      ? item
      : null;
  });
  app.get("/library/:id/study", async (req, res) => {
    const item = await catalog.published(req.params.id as string);
    if (
      !item ||
      item.kind !== "lesson" ||
      item.state !== "published" ||
      item.requiresQualifiedSignoff ||
      !(await store.openLesson(
        res.locals.token as string,
        item.id,
        item.version,
      ))
    ) {
      res
        .status(404)
        .send(
          errorPage(
            "Study source unavailable",
            "Return to the learning library for a current published sample lesson.",
          ),
        );
      return;
    }
    const member = res.locals.learner as Learner;
    res.send(studyReflectionPage(item, member.goal, res.locals.csrf as string));
  });
  app.post("/library/:id/study", async (req, res) => {
    const fields = req.body as Fields;
    const version = Number(fields.content_version);
    if (!Number.isSafeInteger(version) || version < 1) {
      res
        .status(422)
        .send(
          errorPage(
            "Invalid study reflection",
            "Return to the current lesson and reopen the study reflection form.",
          ),
        );
      return;
    }
    const item = await catalog.published(req.params.id as string);
    if (
      !item ||
      item.kind !== "lesson" ||
      item.state !== "published" ||
      item.requiresQualifiedSignoff ||
      item.version !== version ||
      !(await store.openLesson(res.locals.token as string, item.id, version))
    ) {
      res
        .status(409)
        .send(
          errorPage(
            "Study source changed",
            "This lesson version is unavailable. Return to the learning library and open the current published version.",
          ),
        );
      return;
    }
    const member = res.locals.learner as Learner;
    const reflection = fields.reflection;
    if (
      typeof reflection !== "string" ||
      reflection.trim().length === 0 ||
      reflection.length > 1000 ||
      (inventedInputOnly() && fields.synthetic !== "yes")
    ) {
      res
        .status(422)
        .send(
          studyReflectionPage(
            item,
            member.goal,
            res.locals.csrf as string,
            null,
            hostingText(
              hostingText(
                "Write a reflection of at most 1,000 characters using only invented or sample information, then confirm the sample-information checkbox.",
                "Write a reflection of at most 1,000 characters.",
              ),
              "Write a reflection of at most 1,000 characters.",
            ),
          ),
        );
      return;
    }
    res.send(
      studyReflectionPage(
        item,
        member.goal,
        res.locals.csrf as string,
        reflection.trim(),
      ),
    );
  });
  app.post("/library/:id/progress", async (req, res) => {
    const fields = req.body as Fields;
    const version = Number(fields.content_version);
    const action = fields.intent;
    if (
      !Number.isSafeInteger(version) ||
      version < 1 ||
      (action !== "start" && action !== "complete") ||
      (action === "complete" && fields.confirm !== "yes")
    ) {
      res
        .status(422)
        .send(
          errorPage(
            "Invalid lesson action",
            "Return to the current lesson and choose an available action.",
          ),
        );
      return;
    }
    if (
      !(await store.advanceLesson(
        res.locals.token as string,
        req.params.id as string,
        version,
        action,
      ))
    ) {
      res
        .status(409)
        .send(
          errorPage(
            "Lesson action unavailable",
            "This lesson version changed, is unavailable, or has not been started. Return to the library and check your saved history.",
          ),
        );
      return;
    }
    res.redirect(
      303,
      `/library/${encodeURIComponent(req.params.id as string)}?version=${version}`,
    );
  });
  app.get("/editor/library", async (_req, res) => {
    const items = await catalog.staffList(res.locals.token as string);
    if (items === null) {
      res
        .status(403)
        .send(
          errorPage(
            "Staff workflow unavailable",
            "A current editor or reviewer identity is required.",
          ),
        );
      return;
    }
    const html = staffLibraryPage(items, res.locals.csrf as string);
    res.send(
      options.learningWorkspacePublication
        ? html.replace(
            "</main>",
            '<p><a href="/editor/library/learning-workspace">Review the learning workspace</a></p></main>',
          )
        : html,
    );
  });
  for (const [path, label, pack, importer] of [
    [
      "foundation",
      "Foundation",
      "the six reviewed lesson drafts",
      options.foundationImport,
    ],
    [
      "assignments",
      "Assignment",
      "the two reviewed assignment drafts",
      options.assignmentImport,
    ],
  ] as const) {
    app.post(`/editor/library/${path}`, async (req, res) => {
      if (req.body.confirm !== "yes") {
        res
          .status(422)
          .send(
            errorPage(
              "Import not requested",
              `Confirm ${pack} before importing. Nothing was imported by this request.`,
            ),
          );
        return;
      }
      let result;
      try {
        result =
          (await importer?.import(res.locals.token as string)) ?? "unavailable";
      } catch {
        result = "unavailable";
      }
      if (result === "imported" || result === "existing") {
        res.redirect(303, "/editor/library");
        return;
      }
      res
        .status(result === "denied" ? 403 : result === "conflict" ? 409 : 503)
        .send(
          errorPage(
            `${label} import unconfirmed`,
            result === "conflict"
              ? "Existing versions differ or have been retired. Inspect the staff library before making another change."
              : "Current editor access and the reviewed pack are required. The request may have completed; inspect the staff library before trying again.",
          ),
        );
    });
  }
  app.get("/editor/library/:id/:version", async (req, res) => {
    const item = await catalog.preview(
      res.locals.token as string,
      req.params.id as string,
      Number(req.params.version),
    );
    if (!item) {
      res
        .status(403)
        .send(
          errorPage(
            "Staff preview unavailable",
            "A current editor or reviewer identity is required.",
          ),
        );
      return;
    }
    res.send(contentPreview(item, true, res.locals.csrf as string));
  });
  app.post("/editor/library", async (req, res) => {
    const fields = req.body as Fields;
    const value = (name: string) =>
      typeof fields[name] === "string" ? (fields[name] as string) : "";
    const reject = async (message: string) => {
      const items = await catalog.staffList(res.locals.token as string);
      if (items === null) {
        res
          .status(422)
          .send(
            errorPage(
              "Draft not saved",
              "A current editor identity is required to create synthetic content.",
            ),
          );
        return;
      }
      res
        .status(422)
        .send(
          staffLibraryPage(items, res.locals.csrf as string, fields, [message]),
        );
    };
    const tags = (name: string, choices: object): string[] | null => {
      const raw = fields[name];
      if (raw === undefined) return [];
      const values = Array.isArray(raw) ? raw : [raw];
      if (
        values.length > Object.keys(choices).length ||
        values.some(
          (item) => typeof item !== "string" || !Object.hasOwn(choices, item),
        ) ||
        new Set(values).size !== values.length
      )
        return null;
      return values as string[];
    };
    const malformedTagKey = Object.keys(fields).some((name) =>
      /^(?:goals|backgrounds|domains)(?:\[|\.)/.test(name),
    );
    const goals = tags("goals", GOALS);
    const backgrounds = tags("backgrounds", BACKGROUNDS);
    const domains = tags("domains", DOMAINS);
    if (malformedTagKey || !goals || !backgrounds || !domains) {
      await reject(
        "Choose unique, listed audience tags. Remove unknown or repeated values and try again.",
      );
      return;
    }
    let structuredPrerequisites: PrerequisiteSpec | undefined;
    if (value("structured_prerequisites").trim()) {
      try {
        const parsed: unknown = JSON.parse(value("structured_prerequisites"));
        if (!validPrerequisiteSpec(parsed))
          throw new Error("Invalid prerequisite contract");
        structuredPrerequisites = parsed;
      } catch {
        await reject(
          "Use valid versioned prerequisite JSON with published synthetic references.",
        );
        return;
      }
    }
    const draft: DraftContent = {
      id: value("id"),
      version: Number(value("version")),
      kind: value("kind") as DraftContent["kind"],
      origin: "curated",
      title: value("title"),
      body: value("body"),
      owner: value("owner"),
      sources: value("sources"),
      rights: value("rights"),
      goals,
      backgrounds,
      domains,
      prerequisites: value("prerequisites"),
      structuredPrerequisites,
      minimumExperience: (value("minimum_experience") ||
        "new") as DraftContent["minimumExperience"],
      rubric: value("rubric").trim() ? value("rubric") : null,
      rubricVersion: value("rubric_version").trim()
        ? Number(value("rubric_version"))
        : null,
    };
    if (!(await catalog.createDraft(res.locals.token as string, draft))) {
      await reject(
        "Check the fields, rubric and its positive whole-number version, prerequisite references, next version and editor access.",
      );
      return;
    }
    res.redirect(303, `/editor/library/${draft.id}/${draft.version}`);
  });
  app.post("/editor/library/:id/:version/:action", async (req, res) => {
    const credential = res.locals.token as string;
    const id = req.params.id as string;
    const version = Number(req.params.version);
    const action = req.params.action;
    const changed =
      action === "submit"
        ? await catalog.submit(credential, id, version)
        : action === "approve"
          ? await catalog.approve(
              credential,
              id,
              version,
              req.body.rights_confirmed === "yes",
            )
          : action === "publish"
            ? await catalog.publish(credential, id, version)
            : false;
    if (!changed) {
      res
        .status(409)
        .send(
          errorPage(
            "Content state unchanged",
            "Check your staff role and the current review state.",
          ),
        );
      return;
    }
    res.redirect(303, `/editor/library/${id}/${version}`);
  });
  app.post("/editor/library/:id/retire", async (req, res) => {
    if (
      !(await catalog.retire(
        res.locals.token as string,
        req.params.id as string,
      ))
    ) {
      res
        .status(409)
        .send(
          errorPage(
            "Content state unchanged",
            "Only a published version can be retired by an editor.",
          ),
        );
      return;
    }
    res.redirect(303, "/editor/library");
  });
  mountMemberSharing(app, options.memberSharing, {
    contributions: options.memberContributions === true,
  });
  mountMemberRecordAccess(app, options.memberRecordAccess);
  mountAgentKeys(app, options.agentKeys, options);
  // #846: My account, also shown again by a profile save that needs fixing.
  async function sendAccount(
    req: express.Request,
    res: express.Response,
    profileState?: ProfileEditResult,
  ) {
    const memberToken = res.locals.token as string;
    const memberId = (res.locals.learner as Learner).id;
    // A profile save arrives outside the account pages, so its time limit
    // comes only from the account check below.
    let deadline = profileState
      ? Number.MAX_VALUE
      : (res.locals.memberDeadline as number);
    if (!Number.isFinite(deadline) || performance.now() >= deadline)
      return res.redirect(303, "/");
    const status = options.memberEmail
      ? await options.memberEmail.ownedStatus(memberToken)
      : "unavailable";
    let current: Awaited<ReturnType<Store["session"]>>;
    try {
      current = await store.session(memberToken, "account");
    } catch {
      return res
        .status(503)
        .send(
          errorPage(
            "Account unavailable",
            "Your account could not be checked. Try again later; your saved work is unchanged.",
          ),
        );
    }
    if (current.kind !== "active" || current.learner.id !== memberId)
      return res.redirect(303, "/");
    deadline = Math.min(deadline, current.deadline as number);
    if (!Number.isFinite(deadline) || performance.now() >= deadline)
      return res.redirect(303, "/");
    const passwordSet =
      status === "unlinked" && options.memberPassword
        ? (await options.memberPassword.status(memberToken)) === "set"
        : false;
    // FOLD-02: billing details are edited here; without them the page stays.
    const billing = options.billingProfiles
      ? await options.billingProfiles.suggest(memberToken)
      : undefined;
    const html = accountPage(
      current.learner,
      res.locals.csrf as string,
      status,
      passwordSet,
      Boolean(options.memberSharing),
      {
        billing:
          billing?.kind === "ready"
            ? {
                profile: billing.value,
                outcome: billingOutcome(req.query.billing),
              }
            : undefined,
        profileState,
        agentKeys: Boolean(options.agentKeys),
      },
    );
    if (performance.now() >= deadline) return res.redirect(303, "/");
    return res.status(profileState ? 422 : 200).send(html);
  }
  app.get("/account", (req, res) => sendAccount(req, res));
  // #911 DELCONF-01/02: a separate page; opening it deletes nothing.
  const unpaidInvoices = async (ownerId: string) =>
    options.invoiceRetention?.unpaidCount
      ? options.invoiceRetention.unpaidCount(ownerId)
      : 0;
  app.get("/account/delete", async (_req, res) => {
    res.send(
      deleteAccountPage(
        res.locals.csrf as string,
        await unpaidInvoices((res.locals.learner as Learner).id),
      ),
    );
  });
  app.get("/learn", async (_req, res) => {
    const member = res.locals.learner as Learner;
    const [progress, published, choice, activity, readiness] =
      await Promise.all([
        store.progress(member.id),
        catalog.search({}),
        store.assignmentChoice(member.id),
        store.lessonActivities(res.locals.token as string),
        assignmentReadiness.list(res.locals.token as string),
      ]);
    if (readiness === null) {
      res
        .status(503)
        .send(
          errorPage(
            "Learning path unavailable",
            "Your prerequisite status could not be checked. Try opening your learning path again; nothing was changed.",
          ),
        );
      return;
    }
    let html = dashboard(
      member,
      progress,
      res.locals.csrf as string,
      [],
      withPrerequisiteTitles(
        eligibleAssignments(published, member, progress, activity),
        published,
      ),
      choice,
      recommendLesson(published, member, progress, activity),
      readiness,
    );
    if (options.learningWorkspace)
      html = html.replace(
        "</main>",
        '<p><a href="/learn">Open learning workspace</a> · <a href="/learn/notebooks">Saved notebooks</a></p></main>',
      );
    res.send(
      options.memberEmail
        ? html.replace(
            "</main>",
            '<p><a class="button secondary" href="/email/attach">Email access</a></p></main>',
          )
        : html,
    );
  });
  app.get("/assignments/readiness/:id", async (req, res) => {
    const rawVersion = req.query.version;
    if (
      typeof rawVersion !== "string" ||
      !/^[1-9][0-9]*$/.test(rawVersion) ||
      !Number.isSafeInteger(Number(rawVersion))
    ) {
      res
        .status(404)
        .send(
          errorPage(
            "Assignment unavailable",
            "Open a current sample assignment from your learning path.",
          ),
        );
      return;
    }
    const readiness = await assignmentReadiness.get(
      res.locals.token as string,
      req.params.id as string,
      Number(rawVersion),
    );
    if (!readiness) {
      res
        .status(404)
        .send(
          errorPage(
            "Assignment unavailable",
            "This exact sample assignment is not available for your current direction.",
          ),
        );
      return;
    }
    res.send(assignmentReadinessPage(readiness, res.locals.csrf as string));
  });
  app.get("/progress", async (_req, res) => {
    const member = res.locals.learner as Learner;
    const [lessons, memberAttempts, reports] = await Promise.all([
      store.lessonActivities(res.locals.token as string),
      attempts.list(res.locals.token as string),
      usefulness.list(res.locals.token as string),
    ]);
    if (memberAttempts === null) {
      res
        .status(403)
        .send(
          errorPage("Progress unavailable", "Open your learning path again."),
        );
      return;
    }
    const html = await store.withExerciseRead(
      res.locals.token as string,
      (rows) =>
        privateProgressPage(
          activityItems(
            currentStarter(rows, member.goal),
            lessons,
            memberAttempts,
            rows,
          ),
          reports,
          res.locals.csrf as string,
        ),
    );
    if (html === null) {
      res
        .status(403)
        .send(
          errorPage("Progress unavailable", "Open your learning path again."),
        );
      return;
    }
    res.send(html);
  });
  app.post("/library/:id/usefulness", async (req, res) => {
    const fields = req.body as Fields;
    const contentVersion = Number(fields.content_version);
    const revision = Number(fields.revision);
    const action = fields.intent;
    const choice = fields.choice;
    if (
      !Number.isSafeInteger(contentVersion) ||
      contentVersion < 1 ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      fields.confirm !== "yes" ||
      (action !== "save" && action !== "withdraw") ||
      (action === "save" && choice !== "helpful" && choice !== "not_yet") ||
      (action === "withdraw" && revision < 1)
    ) {
      res
        .status(422)
        .send(
          errorPage(
            "Usefulness response not saved",
            hostingText(
              hostingText(
                "Choose a response and confirm it uses only sample information, or reopen your private activity to withdraw a saved answer.",
                "Choose a response, or reopen your private activity to withdraw a saved answer.",
              ),
              "Choose a response and confirm it, or reopen your private activity to withdraw a saved answer.",
            ),
          ),
        );
      return;
    }
    let saved;
    try {
      saved =
        action === "save"
          ? await usefulness.save(
              res.locals.token as string,
              req.params.id as string,
              contentVersion,
              choice as UsefulnessChoice,
              revision,
            )
          : await usefulness.withdraw(
              res.locals.token as string,
              req.params.id as string,
              contentVersion,
              revision,
            );
    } catch {
      res.status(503).send(usefulnessRecoveryPage());
      return;
    }
    if (saved === null) {
      res
        .status(403)
        .send(
          errorPage(
            "Usefulness response unavailable",
            "This private action is not available.",
          ),
        );
      return;
    }
    if (!saved) {
      res
        .status(409)
        .send(
          errorPage(
            "Usefulness response changed",
            "Nothing was saved. This lesson or answer may have changed. Reopen your private learning activity to see the current state.",
          ),
        );
      return;
    }
    res.redirect(303, "/progress");
  });
  app.post("/assignments/select", async (req, res) => {
    const member = res.locals.learner as Learner;
    const fields = req.body as Fields;
    const id = typeof fields.content_id === "string" ? fields.content_id : "";
    const version = Number(fields.content_version);
    const [progress, activity] = await Promise.all([
      store.progress(member.id),
      store.lessonActivities(res.locals.token as string),
    ]);
    const options = eligibleAssignments(
      await catalog.search({}),
      member,
      progress,
      activity,
    );
    const selected =
      Number.isSafeInteger(version) &&
      options.some((item) => item.id === id && item.version === version)
        ? await store.chooseAssignment(res.locals.token as string, id, version)
        : false;
    if (selected === null) {
      res
        .status(403)
        .send(
          errorPage(
            "Assignment choice unavailable",
            "This private action is not available.",
          ),
        );
      return;
    }
    if (!selected) {
      res
        .status(409)
        .send(
          errorPage(
            "Assignment choice unavailable",
            "The published assignment or its prerequisites changed. Return to your learning path and choose an available sample.",
          ),
        );
      return;
    }
    // FRICTION-01: return to the chosen assignment, not the top of the page.
    res.redirect(303, "/learn#assignment-options");
  });
  app.get("/assignments/attempts", async (_req, res) => {
    const items = await attempts.list(res.locals.token as string);
    if (items === null) {
      res
        .status(403)
        .send(
          errorPage(
            "Assignment history unavailable",
            "Open your learning path again.",
          ),
        );
      return;
    }
    res.send(assignmentAttemptsPage(items));
  });
  app.post("/assignments/attempts/start", async (_req, res) => {
    const id = await attempts.start(res.locals.token as string);
    if (!id) {
      res
        .status(409)
        .send(
          errorPage(
            "Attempt unavailable",
            "Choose an eligible, current published sample from your learning path.",
          ),
        );
      return;
    }
    res.redirect(303, `/assignments/attempts/${id}`);
  });
  const attemptId = (value: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  const attemptRevision = (value: unknown) => {
    const revision =
      typeof value === "string" && /^\d+$/.test(value) ? Number(value) : 0;
    return Number.isSafeInteger(revision) && revision > 0 ? revision : null;
  };
  const reflectionRevision = (value: unknown) => {
    const revision =
      typeof value === "string" && /^(?:0|[1-9]\d*)$/.test(value)
        ? Number(value)
        : null;
    return revision !== null && Number.isSafeInteger(revision)
      ? revision
      : null;
  };
  const reflectionSequence = (value: string) =>
    /^(?:[1-9]|10)$/.test(value) ? Number(value) : null;
  app.get("/assignments/attempts/:id", async (req, res) => {
    const id = req.params.id as string;
    const item = attemptId(id)
      ? await attempts.detail(res.locals.token as string, id)
      : null;
    const linkedSubmission =
      req.query.version !== undefined || req.query.submission !== undefined;
    const validLink =
      !linkedSubmission ||
      (req.query.version === String(item?.contentVersion) &&
        typeof req.query.submission === "string" &&
        /^(?:[1-9]|10)$/.test(req.query.submission) &&
        item?.submissions?.some(
          (entry) => entry.sequence === Number(req.query.submission),
        ));
    if (!item || !validLink) {
      res
        .status(404)
        .send(
          errorPage(
            "Attempt unavailable",
            "Open one of your own saved attempts.",
          ),
        );
      return;
    }
    res.send(assignmentAttemptPage(item, res.locals.csrf as string));
  });
  app.post(
    "/assignments/attempts/:id/reflections/:sequence/save",
    async (req, res) => {
      const id = req.params.id as string;
      const sequence = reflectionSequence(req.params.sequence as string);
      const item = attemptId(id)
        ? await attempts.detail(res.locals.token as string, id)
        : null;
      const entry = item?.submissions?.find(
        (candidate) => candidate.sequence === sequence,
      );
      const values = attemptedReflection(req.body);
      if (!item || !entry || sequence === null) {
        res
          .status(404)
          .send(
            errorPage(
              "Reflection unavailable",
              "Open an owned submitted version from your private attempts.",
            ),
          );
        return;
      }
      const fields = req.body as Fields;
      const revision = reflectionRevision(fields.reflection_revision);
      const validText =
        Object.values(values).every((value) => value.length <= 1000) &&
        Object.values(values).some((value) => value.trim().length > 0);
      if (
        revision === null ||
        !validText ||
        (inventedInputOnly() && fields.sample_confirmed !== "yes")
      ) {
        res
          .status(422)
          .send(
            assignmentAttemptPage(
              item,
              res.locals.csrf as string,
              hostingText(
                hostingText(
                  "Enter at least one self-reflection field, keep each field within 1,000 characters and confirm sample information. Nothing was saved.",
                  "Enter at least one self-reflection field and keep each field within 1,000 characters. Nothing was saved.",
                ),
                "Enter at least one self-reflection field and keep each field within 1,000 characters. Nothing was saved.",
              ),
              undefined,
              false,
              { sequence, ...values },
            ),
          );
        return;
      }
      if (
        !(await attempts.saveReflection(
          res.locals.token as string,
          id,
          sequence,
          revision,
          values,
        ))
      ) {
        const latest = await attempts.detail(res.locals.token as string, id);
        if (!latest) {
          res
            .status(409)
            .send(
              assignmentReflectionRecoveryPage(
                "Reflection unavailable",
                "The attempt or session is no longer available. Copy your text before leaving.",
                id,
                values,
              ),
            );
          return;
        }
        res
          .status(409)
          .send(
            assignmentAttemptPage(
              latest,
              res.locals.csrf as string,
              "This reflection changed in another tab or was deleted. Nothing was saved. Copy your attempted text, then reload the current state.",
              undefined,
              false,
              { sequence, ...values, conflict: true },
            ),
          );
        return;
      }
      res.redirect(303, `/assignments/attempts/${id}#submission-${sequence}`);
    },
  );
  app.post(
    "/assignments/attempts/:id/reflections/:sequence/delete",
    async (req, res) => {
      const id = req.params.id as string;
      const sequence = reflectionSequence(req.params.sequence as string);
      const item = attemptId(id)
        ? await attempts.detail(res.locals.token as string, id)
        : null;
      const entry = item?.submissions?.find(
        (candidate) => candidate.sequence === sequence,
      );
      if (!item || !entry || sequence === null) {
        res
          .status(404)
          .send(
            errorPage(
              "Reflection unavailable",
              "Open an owned submitted version from your private attempts.",
            ),
          );
        return;
      }
      const fields = req.body as Fields;
      const revision = reflectionRevision(fields.reflection_revision);
      if (fields.confirm !== "yes" || revision === null || revision === 0) {
        res
          .status(422)
          .send(
            assignmentAttemptPage(
              item,
              res.locals.csrf as string,
              "Confirm deletion of the current reflection version. Nothing was deleted.",
            ),
          );
        return;
      }
      if (
        !(await attempts.deleteReflection(
          res.locals.token as string,
          id,
          sequence,
          revision,
        ))
      ) {
        const latest = await attempts.detail(res.locals.token as string, id);
        res
          .status(409)
          .send(
            latest
              ? assignmentAttemptPage(
                  latest,
                  res.locals.csrf as string,
                  "The reflection changed or was already deleted. Reload the current state before trying again.",
                )
              : errorPage(
                  "Deletion not confirmed",
                  "Inspect your private attempts to check whether the record remains.",
                ),
          );
        return;
      }
      res.redirect(303, `/assignments/attempts/${id}#submission-${sequence}`);
    },
  );
  app.get("/assignments/attempts/:id/portfolio/:sequence", async (req, res) => {
    const id = req.params.id as string;
    const sequence = req.params.sequence as string;
    const item =
      attemptId(id) && /^(?:[1-9]|10)$/.test(sequence)
        ? await attempts.detail(res.locals.token as string, id)
        : null;
    const entry = item?.submissions?.find(
      (saved) => saved.sequence === Number(sequence),
    );
    if (!item || !entry) {
      res
        .status(404)
        .send(
          errorPage(
            "Statement unavailable",
            "Choose a retained submitted version from one of your own private attempts.",
          ),
        );
      return;
    }
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="simulated-portfolio-submission-${entry.sequence}.html"`,
    );
    res.type("html").send(assignmentPortfolioStatement(item, entry));
  });
  app.get("/assignments/attempts/:id/compare", async (req, res) => {
    const id = req.params.id as string;
    const item = attemptId(id)
      ? await attempts.detail(res.locals.token as string, id)
      : null;
    if (!item) {
      res
        .status(404)
        .send(
          errorPage(
            "Attempt unavailable",
            "Open one of your own saved attempts.",
          ),
        );
      return;
    }
    const selector = (value: unknown) =>
      typeof value === "string" && /^(?:[1-9]|10)$/.test(value)
        ? Number(value)
        : null;
    const from = selector(req.query.from);
    const to = selector(req.query.to);
    const submissions = item.submissions ?? [];
    if (
      from === null ||
      to === null ||
      from === to ||
      !submissions.some((entry) => entry.sequence === from) ||
      !submissions.some((entry) => entry.sequence === to)
    ) {
      res
        .status(422)
        .send(
          errorPage(
            "Choose two submissions",
            "Choose two different saved submission versions from your private attempt, then compare again.",
          ),
        );
      return;
    }
    const first = submissions.find((entry) => entry.sequence === from)!;
    const second = submissions.find((entry) => entry.sequence === to)!;
    res.send(
      assignmentComparisonPage(
        item,
        from,
        to,
        compareResponses(first.response, second.response),
      ),
    );
  });
  app.post("/assignments/attempts/:id/save", async (req, res) => {
    const id = req.params.id as string;
    const fields = req.body as Fields;
    const response = typeof fields.response === "string" ? fields.response : "";
    const revision = attemptRevision(fields.revision);
    const item = attemptId(id)
      ? await attempts.detail(res.locals.token as string, id)
      : null;
    if (!item) {
      res
        .status(409)
        .send(
          assignmentWriteRecoveryPage(
            "Attempt unavailable",
            "The attempt or session is no longer available. Copy your response before returning to your learning path.",
            response,
            id,
          ),
        );
      return;
    }
    if (
      revision === null ||
      response.length > 4000 ||
      (inventedInputOnly() && fields.sample_confirmed !== "yes")
    ) {
      res
        .status(422)
        .send(
          assignmentAttemptPage(
            item,
            res.locals.csrf as string,
            hostingText(
              hostingText(
                "Use a valid revision, at most 4,000 characters, and confirm sample information. Nothing was saved.",
                "Use a valid revision and at most 4,000 characters. Nothing was saved.",
              ),
              "Use a valid revision and at most 4,000 characters. Nothing was saved.",
            ),
            response,
          ),
        );
      return;
    }
    if (
      !(await attempts.save(res.locals.token as string, id, revision, response))
    ) {
      const latest = await attempts.detail(res.locals.token as string, id);
      if (!latest) {
        res
          .status(409)
          .send(
            assignmentWriteRecoveryPage(
              "Attempt unavailable",
              "The attempt or session is no longer available. Copy your response before returning to your learning path.",
              response,
              id,
            ),
          );
        return;
      }
      const reason = latest.submittedAt
        ? "This attempt was already submitted. Your newer text was not saved."
        : !latest.currentEligible
          ? "The assignment or your learning direction changed. Your newer text was not saved."
          : latest.revision !== revision
            ? "Another tab saved a newer revision. Your text was not saved."
            : "The attempt could not be changed. Your text was not saved.";
      res
        .status(409)
        .send(
          assignmentAttemptPage(
            latest,
            res.locals.csrf as string,
            reason,
            response,
            true,
          ),
        );
      return;
    }
    res.redirect(303, `/assignments/attempts/${id}`);
  });
  app.post("/assignments/attempts/:id/submit", async (req, res) => {
    const id = req.params.id as string;
    const fields = req.body as Fields;
    const revision = attemptRevision(fields.revision);
    const item = attemptId(id)
      ? await attempts.detail(res.locals.token as string, id)
      : null;
    if (!item) {
      res
        .status(409)
        .send(
          errorPage(
            "Attempt unchanged",
            "Open one of your own saved attempts.",
          ),
        );
      return;
    }
    if (revision === null || fields.confirm !== "yes") {
      res
        .status(422)
        .send(
          assignmentAttemptPage(
            item,
            res.locals.csrf as string,
            "Confirm the current saved version before submitting. Nothing was submitted.",
          ),
        );
      return;
    }
    if (!item.savedAt || item.response.trim().length < 20) {
      res
        .status(422)
        .send(
          assignmentAttemptPage(
            item,
            res.locals.csrf as string,
            "Save at least 20 characters before submitting. Nothing was submitted.",
          ),
        );
      return;
    }
    if (!(await attempts.submit(res.locals.token as string, id, revision))) {
      const latest = await attempts.detail(res.locals.token as string, id);
      if (!latest) {
        res
          .status(409)
          .send(
            assignmentWriteRecoveryPage(
              "Attempt unavailable",
              "The attempt or session is no longer available. Check the current state before trying again.",
              attemptedResponse(fields, "submit"),
              id,
            ),
          );
        return;
      }
      const reason = latest.submittedAt
        ? hostingText(
            "This saved version was already submitted locally. No second submission was created.",
            "This saved version was already submitted. No second submission was created.",
          )
        : !latest.currentEligible
          ? "The assignment or your learning direction changed. Nothing was submitted."
          : latest.revision !== revision
            ? "Another tab saved a newer revision. Nothing was submitted."
            : "Save at least 20 characters before submitting. Nothing was submitted.";
      res
        .status(409)
        .send(
          assignmentAttemptPage(
            latest,
            res.locals.csrf as string,
            reason,
            undefined,
            true,
          ),
        );
      return;
    }
    res.redirect(303, `/assignments/attempts/${id}`);
  });
  app.post("/assignments/attempts/:id/revise", async (req, res) => {
    const id = req.params.id as string;
    const item = attemptId(id)
      ? await attempts.detail(res.locals.token as string, id)
      : null;
    if (!item) {
      res
        .status(409)
        .send(errorPage("Attempt unchanged", "Open one of your own attempts."));
      return;
    }
    if ((req.body as Fields).confirm !== "yes") {
      res
        .status(422)
        .send(
          assignmentAttemptPage(
            item,
            res.locals.csrf as string,
            "Confirm that you want a new private draft. Nothing was changed.",
          ),
        );
      return;
    }
    if (!(await attempts.revise(res.locals.token as string, id))) {
      const latest = await attempts.detail(res.locals.token as string, id);
      if (!latest) {
        res
          .status(409)
          .send(
            errorPage("Attempt unavailable", "Open one of your own attempts."),
          );
        return;
      }
      const reason = !latest.currentEligible
        ? "This assignment or your direction changed. No revision was started."
        : (latest.submissionCount ?? 0) >= 10
          ? hostingText(
              "This local preview reached its ten-submission limit. Earlier work remains private and readable.",
              "This sample reached its ten-submission limit. Earlier work remains private and readable.",
            )
          : "This attempt changed in another tab. Reload it before starting another revision.";
      res
        .status(409)
        .send(
          assignmentAttemptPage(
            latest,
            res.locals.csrf as string,
            reason,
            undefined,
            true,
          ),
        );
      return;
    }
    res.redirect(303, `/assignments/attempts/${id}`);
  });
  app.post("/assignments/attempts/:id/delete", async (req, res) => {
    const id = req.params.id as string;
    if (!attemptId(id) || (req.body as Fields).confirm !== "yes") {
      res
        .status(409)
        .send(
          errorPage(
            "Attempt unchanged",
            "Confirm deletion of one of your own attempts.",
          ),
        );
      return;
    }
    if (!(await attempts.remove(res.locals.token as string, id))) {
      res
        .status(409)
        .send(
          errorPage(
            "Deletion not confirmed",
            "Open your attempts to check whether this record remains before trying again.",
          ),
        );
      return;
    }
    res.redirect(303, "/assignments/attempts");
  });
  const milestoneDenied = (res: express.Response) =>
    res
      .status(403)
      .send(
        errorPage(
          "Milestones unavailable",
          "Your private milestones are unavailable. Return to your learning space.",
        ),
      );
  app.get("/milestones", async (_req, res) => {
    const member = res.locals.learner as Learner;
    const rows = await store.milestones(res.locals.token as string);
    if (rows === null) {
      milestoneDenied(res);
      return;
    }
    res.send(milestonesPage(member, rows, res.locals.csrf as string));
  });
  app.post("/milestones", async (req, res) => {
    const member = res.locals.learner as Learner;
    const parsed = parseMilestone(req.body as Fields, member.timezone);
    if (parsed.errors.length) {
      const rows = await store.milestones(res.locals.token as string);
      if (rows === null) {
        milestoneDenied(res);
        return;
      }
      res
        .status(422)
        .send(
          milestonesPage(
            member,
            rows,
            res.locals.csrf as string,
            parsed.errors,
            parsed.input,
          ),
        );
      return;
    }
    const refused = await memberRecordRefusal(req, res);
    if (refused) {
      const rows = await store.milestones(res.locals.token as string);
      if (rows === null) {
        milestoneDenied(res);
        return;
      }
      res.send(
        milestonesPage(
          member,
          rows,
          res.locals.csrf as string,
          [refused],
          parsed.input,
        ),
      );
      return;
    }
    const result = await store.createMilestone(
      res.locals.token as string,
      parsed.input,
    );
    if (result === null) {
      milestoneDenied(res);
      return;
    }
    if (!result) {
      res
        .status(409)
        .send(
          errorPage(
            "Milestone unchanged",
            "Refresh your learning space and try again.",
          ),
        );
      return;
    }
    res.redirect(303, "/milestones");
  });
  app.post("/milestones/:id/update", async (req, res) => {
    const member = res.locals.learner as Learner;
    const id = req.params.id as string;
    const version = Number((req.body as Fields).version);
    if (
      !validMilestoneId(id) ||
      !Number.isSafeInteger(version) ||
      version < 1
    ) {
      res
        .status(409)
        .send(
          errorPage(
            "Milestone unchanged",
            "Open your current milestone list and try again.",
          ),
        );
      return;
    }
    const parsed = parseMilestone(req.body as Fields, member.timezone);
    if (parsed.errors.length) {
      const rows = await store.milestones(res.locals.token as string);
      if (rows === null) {
        milestoneDenied(res);
        return;
      }
      res
        .status(422)
        .send(
          milestonesPage(
            member,
            rows,
            res.locals.csrf as string,
            parsed.errors,
            parsed.input,
            id,
          ),
        );
      return;
    }
    const result = await store.updateMilestone(
      res.locals.token as string,
      id,
      version,
      parsed.input,
    );
    if (result === null) {
      milestoneDenied(res);
      return;
    }
    if (!result) {
      res
        .status(409)
        .send(
          errorPage(
            "Milestone unchanged",
            "It may have changed in another tab. Open your current milestone list and try again.",
          ),
        );
      return;
    }
    res.redirect(303, "/milestones");
  });
  app.post("/milestones/:id/delete", async (req, res) => {
    const id = req.params.id as string;
    const fields = req.body as Fields;
    const version = Number(fields.version);
    const valid = !(
      fields.confirm !== "yes" ||
      !validMilestoneId(id) ||
      !Number.isSafeInteger(version) ||
      version < 1
    );
    const result = valid
      ? await store.deleteMilestone(res.locals.token as string, id, version)
      : false;
    if (result === null) {
      milestoneDenied(res);
      return;
    }
    if (!result) {
      res
        .status(409)
        .send(
          errorPage(
            "Milestone unchanged",
            "Confirm deletion on your current milestone list and try again.",
          ),
        );
      return;
    }
    res.redirect(303, "/milestones");
  });
  const careerConflict = (res: express.Response) =>
    res
      .status(409)
      .send(
        errorPage(
          "Career planning unchanged",
          "Open your current private planning page and try again.",
        ),
      );
  const careerVersion = (id: string, fields: Fields) => {
    const version = Number(fields.version);
    return validCareerId(id) && Number.isSafeInteger(version) && version > 0
      ? version
      : null;
  };
  const careerDenied = (res: express.Response) =>
    res
      .status(403)
      .send(
        errorPage(
          "Career planning unavailable",
          "Your private career planning is unavailable. Return to your learning path.",
        ),
      );
  app.get("/career", async (_req, res) => {
    const snapshot = await career.snapshot(res.locals.token as string);
    if (!snapshot) {
      careerDenied(res);
      return;
    }
    res.send(careerPage(snapshot, res.locals.csrf as string));
  });
  const careerChanged = (res: express.Response, result: boolean | null) => {
    if (result === null) {
      careerDenied(res);
      return false;
    }
    if (!result) {
      careerConflict(res);
      return false;
    }
    return true;
  };
  app.post("/career/enable", async (req, res) => {
    if ((req.body as Fields).confirm !== "yes") {
      careerConflict(res);
      return;
    }
    if (!careerChanged(res, await career.enable(res.locals.token as string)))
      return;
    res.redirect(303, "/career");
  });
  app.post("/career/disable", async (req, res) => {
    if ((req.body as Fields).confirm !== "yes") {
      careerConflict(res);
      return;
    }
    if (!careerChanged(res, await career.disable(res.locals.token as string)))
      return;
    res.redirect(303, "/career");
  });
  app.post("/career/entries", async (req, res) => {
    const parsed = parseCareerEntry(req.body as Fields);
    if (parsed.errors.length) {
      const snapshot = await career.snapshot(res.locals.token as string);
      if (!snapshot) {
        careerDenied(res);
        return;
      }
      res.status(422).send(
        careerPage(snapshot, res.locals.csrf as string, parsed.errors, {
          entry: parsed.input,
        }),
      );
      return;
    }
    const refused = await memberRecordRefusal(req, res);
    if (refused) {
      const snapshot = await career.snapshot(res.locals.token as string);
      if (!snapshot) {
        careerDenied(res);
        return;
      }
      res.send(
        careerPage(snapshot, res.locals.csrf as string, [refused], {
          entry: parsed.input,
        }),
      );
      return;
    }
    if (
      !careerChanged(
        res,
        await career.createEntry(res.locals.token as string, parsed.input),
      )
    )
      return;
    res.redirect(303, "/career");
  });
  app.post("/career/entries/:id/update", async (req, res) => {
    const id = req.params.id as string;
    const version = careerVersion(id, req.body as Fields);
    if (version === null) {
      careerConflict(res);
      return;
    }
    const parsed = parseCareerEntry(req.body as Fields);
    if (parsed.errors.length) {
      const snapshot = await career.snapshot(res.locals.token as string);
      if (!snapshot) {
        careerDenied(res);
        return;
      }
      res.status(422).send(
        careerPage(snapshot, res.locals.csrf as string, parsed.errors, {
          entry: parsed.input,
          editEntryId: id,
        }),
      );
      return;
    }
    if (
      !careerChanged(
        res,
        await career.updateEntry(
          res.locals.token as string,
          id,
          version,
          parsed.input,
        ),
      )
    )
      return;
    res.redirect(303, "/career");
  });
  app.post("/career/entries/:id/delete", async (req, res) => {
    const id = req.params.id as string;
    const version = careerVersion(id, req.body as Fields);
    if ((req.body as Fields).confirm !== "yes" || version === null) {
      careerConflict(res);
      return;
    }
    if (
      !careerChanged(
        res,
        await career.deleteEntry(res.locals.token as string, id, version),
      )
    )
      return;
    res.redirect(303, "/career");
  });
  app.post("/career/drafts", async (req, res) => {
    const parsed = parseCareerDraft(req.body as Fields);
    if (parsed.errors.length) {
      const snapshot = await career.snapshot(res.locals.token as string);
      if (!snapshot) {
        careerDenied(res);
        return;
      }
      res.status(422).send(
        careerPage(snapshot, res.locals.csrf as string, parsed.errors, {
          professional: parsed.input,
        }),
      );
      return;
    }
    const refused = await memberRecordRefusal(req, res);
    if (refused) {
      const snapshot = await career.snapshot(res.locals.token as string);
      if (!snapshot) {
        careerDenied(res);
        return;
      }
      res.send(
        careerPage(snapshot, res.locals.csrf as string, [refused], {
          professional: parsed.input,
        }),
      );
      return;
    }
    if (
      !careerChanged(
        res,
        await career.createDraft(res.locals.token as string, parsed.input),
      )
    )
      return;
    res.redirect(303, "/career");
  });
  app.post("/career/drafts/:id/update", async (req, res) => {
    const id = req.params.id as string;
    const version = careerVersion(id, req.body as Fields);
    if (version === null) {
      careerConflict(res);
      return;
    }
    const parsed = parseCareerDraft(req.body as Fields);
    if (parsed.errors.length) {
      const snapshot = await career.snapshot(res.locals.token as string);
      if (!snapshot) {
        careerDenied(res);
        return;
      }
      res.status(422).send(
        careerPage(snapshot, res.locals.csrf as string, parsed.errors, {
          professional: parsed.input,
          editDraftId: id,
        }),
      );
      return;
    }
    if (
      !careerChanged(
        res,
        await career.updateDraft(
          res.locals.token as string,
          id,
          version,
          parsed.input,
        ),
      )
    )
      return;
    res.redirect(303, "/career");
  });
  app.post("/career/drafts/:id/approve", async (req, res) => {
    const id = req.params.id as string;
    const version = careerVersion(id, req.body as Fields);
    if ((req.body as Fields).confirm !== "yes" || version === null) {
      careerConflict(res);
      return;
    }
    if (
      !careerChanged(
        res,
        await career.approveDraft(res.locals.token as string, id, version),
      )
    )
      return;
    res.redirect(303, "/career");
  });
  app.post("/career/drafts/:id/revoke", async (req, res) => {
    const id = req.params.id as string;
    const version = careerVersion(id, req.body as Fields);
    if ((req.body as Fields).confirm !== "yes" || version === null) {
      careerConflict(res);
      return;
    }
    if (
      !careerChanged(
        res,
        await career.revokeDraft(res.locals.token as string, id, version),
      )
    )
      return;
    res.redirect(303, "/career");
  });
  app.post("/career/drafts/:id/delete", async (req, res) => {
    const id = req.params.id as string;
    const version = careerVersion(id, req.body as Fields);
    if ((req.body as Fields).confirm !== "yes" || version === null) {
      careerConflict(res);
      return;
    }
    if (
      !careerChanged(
        res,
        await career.deleteDraft(res.locals.token as string, id, version),
      )
    )
      return;
    res.redirect(303, "/career");
  });
  app.post("/profile", async (req, res) => {
    const edit = profileEdit(req.body as Fields);
    // PROFILE-01 (#846): the form lives on My account, so its errors do too.
    if (!edit.input) return sendAccount(req, res, edit);
    if (!(await store.updateProfile(res.locals.token as string, edit.input))) {
      res
        .status(403)
        .send(
          errorPage(
            "Profile unavailable",
            "This profile cannot be changed by this session.",
          ),
        );
      return;
    }
    res.redirect(303, "/account#profile");
  });
  app.get("/lesson", async (req, res) => {
    const member = res.locals.learner as Learner;
    const requested = req.query.version;
    const version =
      typeof requested === "string" && /^[1-9]\d*$/.test(requested)
        ? Number(requested)
        : null;
    if (
      requested !== undefined &&
      (!version || !Number.isSafeInteger(version) || version > 2147483647)
    ) {
      res
        .status(404)
        .send(
          errorPage(
            "Exercise version unavailable",
            "Open your private activity to find a retained version.",
          ),
        );
      return;
    }
    const goal = req.query.goal;
    if (
      goal !== undefined &&
      (typeof goal !== "string" ||
        !["everyday", "work", "build", "unattributed"].includes(goal) ||
        version === null)
    ) {
      res
        .status(404)
        .send(
          errorPage(
            "Exercise version unavailable",
            "Open your private activity to find an exact retained record.",
          ),
        );
      return;
    }
    const html = await store.withExerciseRead(
      res.locals.token as string,
      (rows) => {
        if (version !== null) {
          const matches = rows.filter(
            (row) =>
              row.lessonId === LESSON.id &&
              row.version === version &&
              (goal === undefined ||
                (row.goalAtStart ?? "unattributed") === goal),
          );
          return matches.length === 1
            ? starterRecordPage(matches[0]!, res.locals.csrf as string)
            : null;
        }
        return lesson(
          member,
          currentStarter(rows, member.goal),
          res.locals.csrf as string,
          [],
          rows,
        );
      },
    );
    if (html === null) {
      res
        .status(version === null ? 403 : 404)
        .send(
          errorPage(
            version === null
              ? "Lesson unavailable"
              : "Exercise version unavailable",
            version === null
              ? "Open your learning path again."
              : "That exact retained version is unavailable. Open your private activity to inspect what remains.",
          ),
        );
      return;
    }
    res.send(html);
  });
  app.post("/exercise", async (req, res) => {
    const member = res.locals.learner as Learner;
    const form = req.body as Fields;
    if (
      form.lesson_id !== LESSON.id ||
      form.lesson_version !== String(LESSON.version) ||
      form.goal !== member.goal
    ) {
      res
        .status(409)
        .send(
          errorPage(
            "Exercise form out of date",
            "Open the current lesson before saving. An older form cannot be moved to a new version or a different goal.",
          ),
        );
      return;
    }
    const revision =
      typeof form.revision === "string" &&
      /^(0|[1-9][0-9]*)$/.test(form.revision)
        ? Number(form.revision)
        : NaN;
    if (!Number.isInteger(revision) || revision < 0 || revision >= 2147483647) {
      res
        .status(409)
        .send(
          errorPage(
            "Exercise form out of date",
            "Open the current lesson before saving. This form has no valid saved draft revision.",
          ),
        );
      return;
    }
    const input = submission(form);
    if (input.errors.length) {
      const html = await store.withExerciseRead(
        res.locals.token as string,
        (rows) =>
          currentStarter(rows, member.goal)?.withdrawn_at
            ? null
            : lesson(
                member,
                { ...input, revision, completed_at: null },
                res.locals.csrf as string,
                input.errors,
                rows,
              ),
      );
      if (html === null) {
        res
          .status(409)
          .send(
            errorPage(
              "Exercise text withdrawn",
              "The saved text cannot be restored. Open your lesson to inspect the retained completion.",
            ),
          );
        return;
      }
      res.status(422).send(html);
      return;
    }
    try {
      const outcome = await store.save(res.locals.token as string, {
        ...input,
        revision,
        goal: member.goal,
      });
      if (outcome === "stale-goal" || outcome === "unavailable") {
        res
          .status(409)
          .send(
            errorPage(
              "Exercise form out of date",
              "Your direction or session changed. Open your learning path and the current lesson before saving.",
            ),
          );
        return;
      }
      if (outcome === "conflict") {
        const recovery = await store.withExerciseRead(
          res.locals.token as string,
          (rows) =>
            currentStarter(rows, member.goal)?.withdrawn_at
              ? null
              : exerciseWriteRecoveryPage(
                  input.instruction,
                  input.verification,
                  member.goal,
                  true,
                ),
        );
        res
          .status(409)
          .send(
            recovery ??
              errorPage(
                "Exercise unavailable",
                "Open your current lesson before saving.",
              ),
          );
        return;
      }
      if (outcome === "withdrawn") {
        res
          .status(409)
          .send(
            errorPage(
              "Exercise text withdrawn",
              "The saved text cannot be restored. Open your lesson to inspect the retained completion.",
            ),
          );
        return;
      }
    } catch {
      let recovery: string | null = null;
      try {
        recovery = await store.withExerciseRead(
          res.locals.token as string,
          (rows) =>
            currentStarter(rows, member.goal)?.withdrawn_at
              ? null
              : exerciseWriteRecoveryPage(
                  input.instruction,
                  input.verification,
                  member.goal,
                ),
        );
      } catch {
        // The write outcome is uncertain and private state could not be read.
      }
      res
        .status(503)
        .send(
          recovery ??
            errorPage(
              "Save outcome unknown",
              "The storage result could not be confirmed. Open your lesson to inspect the current state before trying again.",
            ),
        );
      return;
    }
    // FRICTION-01: land on the saved confirmation below the form.
    res.redirect(303, "/lesson#exercise-status");
  });
  app.post("/exercise/:lessonId/:version/withdraw", async (req, res) => {
    const { lessonId, version } = req.params;
    const parsedVersion = Number(version);
    if (
      lessonId !== LESSON.id ||
      !/^[1-9]\d*$/.test(version) ||
      !Number.isSafeInteger(parsedVersion) ||
      parsedVersion > 2147483647
    ) {
      res
        .status(404)
        .send(
          errorPage(
            "Exercise unavailable",
            "Open your lesson to find saved work.",
          ),
        );
      return;
    }
    const fields = req.body as Fields;
    if (
      fields.confirm !== "yes" ||
      Object.keys(fields).some(
        (key) => key !== "csrf" && key !== "confirm" && key !== "goal",
      ) ||
      (fields.goal !== undefined &&
        (typeof fields.goal !== "string" ||
          !["everyday", "work", "build", "unattributed"].includes(fields.goal)))
    ) {
      res
        .status(422)
        .send(
          errorPage(
            "Confirm withdrawal",
            "Check the confirmation box on your lesson before withdrawing saved text.",
          ),
        );
      return;
    }
    let outcome: Awaited<ReturnType<Store["withdrawExercise"]>>;
    try {
      outcome = await store.withdrawExercise(
        res.locals.token as string,
        lessonId,
        parsedVersion,
        fields.goal as import("./store.ts").ExerciseGoal | undefined,
      );
    } catch {
      res
        .status(503)
        .send(
          errorPage(
            "Withdrawal outcome unknown",
            "The storage result could not be confirmed. Open your lesson to inspect the current state.",
          ),
        );
      return;
    }
    if (outcome === "unavailable") {
      res
        .status(404)
        .send(
          errorPage(
            "Exercise unavailable",
            "Open your lesson to find saved work.",
          ),
        );
      return;
    }
    res.redirect(303, "/lesson");
  });
  app.post("/delete", async (req, res) => {
    // #911 DELCONF-03/05: only the typed word DELETE deletes; anything else,
    // or nothing, re-shows the confirmation page and deletes nothing.
    if (!deleteConfirmed(req.body.confirm)) {
      res
        .status(422)
        .send(
          deleteAccountPage(
            res.locals.csrf as string,
            await unpaidInvoices((res.locals.learner as Learner).id),
            true,
          ),
        );
      return;
    }
    // RETEXP-02 (#12 D08): read the kept invoices' date before they are unlinked.
    const until = await options.invoiceRetention?.retainedUntil(
      (res.locals.learner as Learner).id,
    );
    await evidence.removeWorkspace(res.locals.token as string);
    await store.remove((res.locals.learner as Learner).id);
    res.clearCookie(COOKIE, {
      httpOnly: true,
      sameSite: "strict",
      path: "/",
      secure: cookieOptions(options.origin).secure,
    });
    setLandingNotice(
      res,
      until ? `deleted-until-${until}` : "deleted",
      options.origin,
    );
    res.redirect(303, "/");
  });
  app.use((_req, res) =>
    res
      .status(404)
      .send(
        errorPage(
          "This page is not here",
          "Use your learning path to find the lesson and saved work.",
        ),
      ),
  );
  const failure: ErrorRequestHandler = (error, req, res, _next) => {
    const write =
      req.method === "POST"
        ? attemptWritePath.exec(req.originalUrl.split("?")[0]!)
        : null;
    const reflectionWrite =
      req.method === "POST"
        ? attemptReflectionWritePath.exec(req.originalUrl.split("?")[0]!)
        : null;
    // Preserve the existing copy aid for current POST input only. Read errors
    // and actions without attempted text must never echo retained store data.
    if (
      error instanceof AttemptOperationUnconfirmed &&
      !write &&
      !reflectionWrite
    ) {
      res.status(503).send(attemptOperationRecoveryPage());
      return;
    }
    if (error instanceof LessonActivityUnavailable) {
      res
        .status(403)
        .send(
          errorPage(
            req.path === "/progress"
              ? "Progress unavailable"
              : "Lesson history unavailable",
            "This private learning history is not available for the current session.",
          ),
        );
      return;
    }
    if ((error as { type?: string }).type === "entity.too.large") {
      res.status(413).json({ error: "invalid_evidence" });
      return;
    }
    if (req.method === "POST" && req.path === "/delete") {
      res
        .status(503)
        .send(
          errorPage(
            "Deletion status unconfirmed",
            hostingText(
              "We could not confirm completion. If the request was accepted, local cleanup will retry; this page is not a deletion receipt.",
              "We could not confirm completion. If the request was accepted, cleanup will retry; this page is not a deletion receipt.",
            ),
          ),
        );
      return;
    }
    if (write) {
      res
        .status(503)
        .send(
          assignmentWriteRecoveryPage(
            write[2] === "save"
              ? "Save outcome unknown"
              : write[2] === "submit"
                ? "Submission outcome unknown"
                : "Revision outcome unknown",
            "The storage result could not be confirmed. Copy your response, then reload this attempt and check its current state before trying again.",
            attemptedResponse(req.body, write[2]!),
            write[1]!,
          ),
        );
      return;
    }
    if (reflectionWrite) {
      res
        .status(503)
        .send(
          assignmentReflectionRecoveryPage(
            "Reflection outcome unknown",
            "The storage result could not be confirmed. Copy your text, then inspect the current saved attempt before trying again.",
            reflectionWrite[1]!,
            attemptedReflection(req.body),
          ),
        );
      return;
    }
    res
      .status(503)
      .send(
        errorPage(
          "We could not save or load that",
          "We could not confirm the result. Return to your learning path to check saved work before trying again.",
        ),
      );
  };
  app.use(failure);
  return app;
}
