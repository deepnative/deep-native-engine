import { studentAccounts } from "./student-accounts.ts";
import {
  invoiceRetention,
  RETENTION_FIRST_SWEEP_MS,
  RETENTION_SWEEP_INTERVAL_MS,
} from "./invoice-retention.ts";
import { coachingTermsStore } from "./coaching-terms.ts";
import { coachingAgreedChangesStore } from "./coaching-agreed-changes.ts";
import { billingProfileStore } from "./billing-profile.ts";
import { workflowTestRoot } from "./workflow-registry.ts";
import { administratorEntry } from "./administrator-entry.ts";
import { coachViewStore } from "./coach-view.ts";
import { memberSharingStore } from "./member-sharing.ts";
import { memberRecordAccessStore } from "./member-record-access.ts";
import { agentChangeLog } from "./agent-changes.ts";
import { agentKeyStore } from "./agent-keys.ts";
import { accountRoleAdmin } from "./account-role-admin.ts";
import { administratorDiagnostics } from "./administrator-diagnostics.ts";
import {
  simpleInvoiceSettings,
  testProviderEventKey,
} from "./simple-invoice-config.ts";
import { testProviderEventStore } from "./test-provider-events.ts";
import { simpleInvoiceStore } from "./simple-invoice-store.ts";
import { learningWorkspaceStore } from "./learning-workspace-store.ts";
import { learningWorkspacePublicationStore } from "./learning-workspace-publication.ts";
import { resolveLearningWorkspaceBundle } from "./learning-workspace-pack.ts";
import { workflowReviewStaffStore } from "./workflow-review-staff.ts";
import { staffEntryStore } from "./staff-entry.ts";
import { supportAssignmentStore } from "./support-assignment.ts";
import { sampleAssignmentStore } from "./sample-assignment.ts";
import { workflowReviewStore } from "./workflow-review.ts";
import { reviewerWorklistStore } from "./reviewer-worklist.ts";
import { reviewTimeGrantAdminStore } from "./review-time-grant-admin.ts";
import { supportTimeGrantAdminStore } from "./support-time-grant-admin.ts";
import { reviewTimeStore } from "./review-time-store.ts";
import { eventCancellationStore } from "./event-cancellations.ts";
import { eventEnrollmentStore } from "./event-enrollments.ts";
import { eventAttendanceStore } from "./event-attendance.ts";
import { eventCatalogReader } from "./event-catalog.ts";
import { memberEventCatalog } from "./member-event-catalog.ts";
import { eventRehearsalStore } from "./event-rehearsals.ts";
import { sampleFeedbackStore } from "./sample-feedback.ts";
import { Pool } from "pg";
import { databaseConnection } from "./database-connection.ts";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import { memberEmailAccess, signOutMember } from "./member-email-access.ts";
import { memberPasswordAccess } from "./member-password-access.ts";
import { azureEmailSender, azureInvoiceSender } from "./azure-email-sender.ts";
import { azureObjectStorage } from "./azure-object-storage.ts";
import { launchCleanupAtStart } from "./launch-cleanup.ts";
import { migrate, store } from "./store.ts";
import { app } from "./app.ts";
import { authorizationStore } from "./authorization.ts";
import { evidenceStore, fileObjectStorage } from "./evidence.ts";
import { uploadAdmissionStore } from "./upload-admission.ts";
import { anonymousWriteAdmissionStore } from "./anonymous-write-admission.ts";
import { preparedObjectStorage } from "./prepared-sample-storage.ts";
import { preparedSampleStore } from "./prepared-samples.ts";
import { assignmentEvidenceStore } from "./assignment-evidence.ts";
import { assignmentObjectStorage } from "./assignment-evidence-storage.ts";
import { deterministicRegistry, testAiFaults } from "./adapters.ts";
import { localAiConsentStore } from "./local-ai-consent.ts";
import { localAiControlStore } from "./local-ai-control.ts";
import { catalogStore, seedDraftPack } from "./catalog.ts";
import { reviewedAssignmentImportStore } from "./reviewed-assignments.ts";
import { foundationImportStore } from "./foundation-import.ts";
import { programEnrollmentStore } from "./program-enrollments.ts";
import { trackStore } from "./track-readiness.ts";
import { publicationStore } from "./proposal-publication.ts";
import { proposalStore } from "./proposals.ts";
import { careerStore } from "./career.ts";
import { circleDiscussionStore } from "./circle-discussion.ts";
import { circleGrantAdminStore } from "./circle-grant-admin.ts";
import { circleStore } from "./circles.ts";
import { metricsStore } from "./metrics.ts";
import { ledgerReconciliationStore } from "./ledger-reconciliation.ts";
import { invoiceReconciliationStore } from "./invoice-reconciliation.ts";
import { staffCapacityStore } from "./staff-capacity.ts";
import { myStaffTimeStore } from "./my-staff-time.ts";
import { agreementOutcomesStore } from "./agreement-outcomes.ts";
import { localAiHoldInspectionStore } from "./local-ai-hold-inspection.ts";
import { localAiHoldDecisionStore } from "./local-ai-hold-decisions.ts";
import { memberTestUnitsStore } from "./member-test-units.ts";
import { studyUnitFixtureStore } from "./study-unit-fixtures.ts";
import { studyAllowanceStore } from "./study-allowances.ts";
import { attemptStore } from "./attempts.ts";
import { practiceStore } from "./practice.ts";
import { practiceSessionStore } from "./practice-sessions.ts";
import { supportRequestStore } from "./support-requests.ts";
import { memberExportStore } from "./member-export.ts";
import { usefulnessStore } from "./usefulness.ts";
import { workflowFeedbackStore } from "./workflow-feedback.ts";
import { memberSlotHolds } from "./slot-holds.ts";
import { sampleHoldCancellationStore } from "./sample-hold-cancellations.ts";
import { availabilityStore } from "./availability.ts";
import { manualObservationStore } from "./manual-observations.ts";
import { assignmentReadinessStore } from "./assignment-readiness.ts";
import { recoverPendingMemberDeletions } from "./deletion-recovery.ts";
import { unstartedConnections } from "./listener-shutdown.ts";

export function evidenceCapabilityClock(
  mode: string,
  privateStorageRoot: string,
  enabled: string | undefined,
): () => number {
  if (mode !== "test" || enabled !== "1") return Date.now;
  const file = join(privateStorageRoot, ".test-evidence-clock");
  return () => {
    let raw: string;
    try {
      raw = readFileSync(file, "utf8").trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return Date.now();
      throw error;
    }
    const instant = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(instant))
      throw new Error("Invalid test evidence clock.");
    return instant;
  };
}

export async function start(env: NodeJS.ProcessEnv) {
  const settings = config(env);
  const pool = new Pool({
    ...databaseConnection(settings),
    application_name: settings.hosted
      ? "deep-native-engine"
      : "deep-native-preview",
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  });
  pool.on("error", () =>
    console.error("Database connection interrupted; retry the request."),
  );
  let ownedServer: Server | undefined;
  try {
    await migrate(pool);
    await seedDraftPack(pool);
    const objects = assignmentObjectStorage(
      pool,
      preparedObjectStorage(
        pool,
        settings.hosted
          ? azureObjectStorage(settings.hosted)
          : fileObjectStorage(settings.privateStorageRoot),
      ),
    );
    // #892 LAUNCH-12: the launch release removes demo-era data once.
    if (settings.launchCleanup) await launchCleanupAtStart(pool, objects);
    const eventReader = eventCatalogReader();
    const invoiceSettings = simpleInvoiceSettings(
      env,
      Boolean(settings.hosted),
    );
    const invoiceSender = !invoiceSettings
      ? undefined
      : invoiceSettings.sample
        ? { send: async () => {} }
        : settings.emailEndpoint && settings.emailSender && settings.hosted
          ? azureInvoiceSender(
              settings.emailEndpoint,
              settings.emailSender,
              settings.hosted.managedIdentityClientId,
            )
          : undefined;
    // #910: with no invoice email, overdue counts from the due date alone.
    const invoices = invoiceSettings
      ? simpleInvoiceStore(pool, {
          ...invoiceSettings,
          emailOff: !invoiceSender,
        })
      : undefined;
    const testEventKey = testProviderEventKey(
      env,
      Boolean(settings.hosted),
      invoiceSettings,
    );
    const retention = invoiceRetention(pool);
    const options = {
      invoiceRetention: retention,
      simpleInvoices: invoices,
      coachingTerms: coachingTermsStore(pool),
      agreedChanges: coachingAgreedChangesStore(pool),
      studentAccounts: studentAccounts(pool, objects),
      testProviderEvents: testEventKey
        ? { key: testEventKey, store: testProviderEventStore(pool) }
        : undefined,
      billingProfiles: billingProfileStore(pool),
      invoiceSender,
      ...settings,
      workflowRoot: workflowTestRoot(settings.mode, env.DNE_WORKFLOW_ROOT),
      assignmentEvidence: assignmentEvidenceStore(pool, {
        enabled: settings.assignmentHandoff,
      }),
      hostedOrigin: settings.hosted?.origin,
      memberSignOut: (token: string, acknowledgeAccessLoss?: boolean) =>
        signOutMember(pool, token, acknowledgeAccessLoss),
      // Passwords need a verified email; offer them wherever email sign-in is.
      memberPassword:
        settings.emailEndpoint && settings.emailSender && settings.hosted
          ? memberPasswordAccess(pool)
          : undefined,
      memberEmail:
        settings.emailEndpoint && settings.emailSender && settings.hosted
          ? memberEmailAccess(
              pool,
              azureEmailSender(
                settings.emailEndpoint,
                settings.emailSender,
                settings.hosted.managedIdentityClientId,
              ),
              settings.origin,
            )
          : undefined,
      preparedSamples: preparedSampleStore(pool, {
        mode: settings.mode,
        enabled: settings.preparedReviewSamples,
        origin: settings.origin,
        hostedOrigin: settings.hosted?.origin,
      }),
      studyUnitFixtures: studyUnitFixtureStore(pool, {
        mode: settings.mode,
        enabled: settings.localTestUnitIssuance,
      }),
      studyAllowances: studyAllowanceStore(pool, {
        mode: settings.mode,
        enabled: settings.localTestUnitIssuance,
        practiceUnits: settings.practiceSessionAllowance,
      }),
      staffEntry: staffEntryStore(pool),
      administratorEntry: administratorEntry(pool),
      coachView: coachViewStore(pool),
      memberSharing: memberSharingStore(pool),
      memberRecordAccess: memberRecordAccessStore(pool),
      agentKeys: settings.mcp ? agentKeyStore(pool) : undefined,
      agentChanges: settings.mcp ? agentChangeLog(pool) : undefined,
      roleAdmin: accountRoleAdmin(pool),
      administratorDiagnostics: administratorDiagnostics(pool),
      workflowReviewStaff: workflowReviewStaffStore(
        pool,
        { enabled: settings.workflowReviewRequests, mode: settings.mode },
        settings.secret,
      ),
      workflowReviews: workflowReviewStore(
        pool,
        {
          enabled: settings.workflowReviewRequests,
          mode: settings.mode,
        },
        settings.secret,
      ),
      eventCancellations: eventCancellationStore(pool, {
        mode: settings.mode,
        writes: settings.localEventAdmin,
        registration: settings.eventRegistration,
        catalogReader: eventReader,
      }),
      supportAssignment: supportAssignmentStore(pool, settings.secret),
      supportTimeGrantAdmin: supportTimeGrantAdminStore(pool, {
        mode: settings.mode,
        administration: settings.supportTimeGrantAdministration,
        writes: settings.supportTimeWrites,
      }),
      sampleAssignments: sampleAssignmentStore(pool, {
        enabled: settings.sampleAssignmentAdministration,
        mode: settings.mode,
      }),
      authorization: authorizationStore(pool),
      catalog: catalogStore(pool),
      learningWorkspace: learningWorkspaceStore(
        pool,
        resolveLearningWorkspaceBundle,
      ),
      learningWorkspacePublication: learningWorkspacePublicationStore(pool),
      programs: programEnrollmentStore(pool, settings.mode),
      foundationImport: foundationImportStore(pool),
      assignmentImport: reviewedAssignmentImportStore(pool),
      tracks: trackStore(pool),
      proposals: proposalStore(pool, undefined, {
        ordinaryEnabled: settings.memberContributions,
      }),
      publications: publicationStore(pool, {
        enabled: settings.memberContributions,
      }),
      career: careerStore(pool),
      circles: circleStore(pool),
      circleDiscussionEnabled: settings.circleDiscussion,
      circleGrantAdmin: circleGrantAdminStore(pool, settings.secret, {
        mode: settings.mode,
        writes: settings.localCircleAdmin,
        discussion: settings.circleDiscussion,
      }),
      circleDiscussion: circleDiscussionStore(
        pool,
        settings.secret,
        settings.circleDiscussion,
      ),
      metrics: metricsStore(pool, { demoSite: settings.demoSite }),
      ledgerReconciliation: ledgerReconciliationStore(pool),
      invoiceReconciliation: invoiceReconciliationStore(pool),
      staffCapacity: staffCapacityStore(pool),
      myStaffTime: myStaffTimeStore(pool),
      agreementOutcomes: agreementOutcomesStore(pool),
      localHoldInspection: localAiHoldInspectionStore(pool, {
        mode: settings.mode,
        enabled: settings.localHoldInspectionReads,
        secret: Buffer.from(settings.secret, "hex"),
      }),
      // HOLDDEC-11: decisions share the inspection switch, off by default.
      localHoldDecisions: localAiHoldDecisionStore(pool, {
        mode: settings.mode,
        enabled: settings.localHoldInspectionReads,
      }),
      sampleHoldCancellations: sampleHoldCancellationStore(pool, {
        mode: settings.mode,
      }),
      memberTestUnits: memberTestUnitsStore(pool),
      attempts: attemptStore(pool),
      practice: practiceStore(pool),
      practiceSessions: practiceSessionStore(pool, {
        allowance: settings.practiceSessionAllowance,
        // #200: local deterministic suggestions; config() rejects live hosting.
        suggestions: { mode: settings.mode as "demo" | "test" },
      }),
      practiceSessionAllowance: settings.practiceSessionAllowance,
      reviewTimeGrantAdmin: reviewTimeGrantAdminStore(
        pool,
        {
          mode: settings.mode,
          administration: settings.reviewTimeGrantAdministration,
        },
        Buffer.from(settings.secret, "hex"),
      ),
      reviewTime: reviewTimeStore(pool, {
        enabled: settings.reviewTimeWrites,
        mode: settings.mode,
      }),
      reviewTimeWrites: settings.reviewTimeWrites,
      reviewerWorklist: reviewerWorklistStore(
        pool,
        undefined,
        settings.reviewerWorklistReads,
      ),
      sampleFeedback: sampleFeedbackStore(pool, objects, {
        reviewTimeWrites: settings.reviewTimeWrites,
        mode: settings.mode,
      }),
      eventEnrollments: eventEnrollmentStore(pool, {
        mode: settings.mode,
        enabled: settings.eventRegistration,
        catalogReader: eventReader,
      }),
      eventAttendance: eventAttendanceStore(
        pool,
        {
          mode: settings.mode,
          enabled: settings.eventAttendance && settings.localStaffEntry,
          registration: settings.eventRegistration,
        },
        settings.secret,
      ),
      memberEvents: memberEventCatalog(pool, settings.mode, eventReader),
      eventRehearsals: eventRehearsalStore(pool, {
        mode: settings.mode,
        writes: settings.eventScheduling,
        registration: settings.eventRegistration,
      }),
      supportRequests: supportRequestStore(pool, undefined, {
        timeWrites: settings.supportTimeWrites,
      }),
      memberExport: memberExportStore(pool),
      usefulness: usefulnessStore(pool),
      workflowFeedback: workflowFeedbackStore(pool),
      availability: availabilityStore(pool),
      memberSlotHolds: memberSlotHolds(pool),
      manualObservations: manualObservationStore(pool),
      assignmentReadiness: assignmentReadinessStore(pool),
      // config() rejects live hosting before reaching this local runtime.
      localAiConsent: localAiConsentStore(
        pool,
        objects,
        deterministicRegistry(env, settings.mode as "demo" | "test", {
          aiFaults: testAiFaults(env, settings.mode, Boolean(settings.hosted)),
        }),
      ),
      localAiControl: localAiControlStore(pool),
      uploadAdmission: uploadAdmissionStore(pool),
      anonymousWrites: anonymousWriteAdmissionStore(pool, {
        secret: settings.secret,
        publicOnly: !settings.hosted,
      }),
      evidence: evidenceStore(
        pool,
        objects,
        settings.secret,
        evidenceCapabilityClock(
          settings.mode,
          settings.privateStorageRoot,
          env.DNE_TEST_EVIDENCE_CLOCK,
        ),
      ),
    };
    const server = app(
      store(pool, { demoSite: settings.demoSite }),
      options,
    ).listen(settings.port, "127.0.0.1");
    ownedServer = server;
    const closeUnstarted = unstartedConnections(server);
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    if (!address || typeof address === "string" || address.port < 1)
      throw new Error("The local listener has no bound TCP address.");
    // app() reads this shared options object for every Host/Origin check.
    // Publish the bound address synchronously before recovery or another await.
    options.port = address.port;
    if (!settings.hosted)
      options.origin = new URL("http://127.0.0.1:" + address.port).origin;
    let cursor: string | null = null;
    let objectWriteCursor: string | null = null;
    let evidenceCursor: string | null = null;
    let activeRecovery: Promise<void> | undefined;
    // The first sweep runs a minute after start, then every few hours.
    let lastRetentionSweep =
      Date.now() - RETENTION_SWEEP_INTERVAL_MS + RETENTION_FIRST_SWEEP_MS;
    const recover = () => {
      if (activeRecovery) return;
      activeRecovery = (async () => {
        try {
          const result = await recoverPendingMemberDeletions(
            pool,
            objects,
            cursor,
            10,
            objectWriteCursor,
            evidenceCursor,
          );
          cursor = result.nextCursor;
          objectWriteCursor = result.objectWrites?.nextCursor ?? null;
          evidenceCursor = result.evidenceDeletions?.nextCursor ?? null;
          if (result.objectWrites?.failed)
            console.error("Private object cleanup remains unconfirmed.");
          if (result.failed || result.evidenceDeletions?.failed)
            console.error("A pending local deletion will be retried.");
        } catch {
          console.error("Pending local deletion recovery is unavailable.");
        }
        if (invoices) {
          const billing = await invoices.generateScheduled();
          if (billing.kind !== "ready")
            console.error("Recurring invoice generation remains unconfirmed.");
        }
        // RETEXP-01 (#12 D08): kept invoices past their date, a few times a day.
        if (Date.now() - lastRetentionSweep >= RETENTION_SWEEP_INTERVAL_MS) {
          lastRetentionSweep = Date.now();
          if ((await retention.removeExpired()) === null)
            console.error("Expired invoice removal will be retried.");
        }
      })().finally(() => {
        activeRecovery = undefined;
      });
    };
    const recoveryTimer = setInterval(recover, 5_000);
    recoveryTimer.unref();
    recover();
    return {
      server,
      port: options.port,
      origin: options.origin,
      close: async () => {
        clearInterval(recoveryTimer);
        try {
          await new Promise<void>((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
            // A browser preconnect would otherwise hold close() open (L189).
            closeUnstarted();
          });
        } finally {
          await activeRecovery;
          await pool.end();
        }
      },
    };
  } catch (error) {
    try {
      if (ownedServer?.listening)
        await new Promise<void>((resolve, reject) =>
          ownedServer!.close((failure) =>
            failure ? reject(failure) : resolve(),
          ),
        );
    } finally {
      await pool.end();
    }
    throw error;
  }
}
