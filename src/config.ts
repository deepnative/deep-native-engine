import { randomBytes } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { hostedConfig } from "./hosted-config.ts";
import {
  adapterReadiness,
  applicationMode,
  demoImpersonation,
  validateDatabaseIsolation,
} from "./adapters.ts";

function canonicalCandidate(value: string) {
  let current = resolve(value);
  const missing: string[] = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    missing.unshift(basename(current));
    current = parent;
  }
  return resolve(realpathSync(current), ...missing);
}

export function config(env: NodeJS.ProcessEnv) {
  const databaseUrl = env.DNE_DATABASE_URL;
  if (!databaseUrl)
    throw new Error("Set DNE_DATABASE_URL to the local preview database.");
  const url = new URL(databaseUrl);
  const mode = applicationMode(env.DNE_APP_MODE);
  const hosted = hostedConfig(env, url, mode);
  const emailEndpoint = env.DNE_EMAIL_ENDPOINT;
  const emailSender = env.DNE_EMAIL_SENDER;
  if ((emailEndpoint === undefined) !== (emailSender === undefined))
    throw new Error(
      "Email delivery requires both endpoint and sender address.",
    );
  if (emailEndpoint !== undefined) {
    if (
      !hosted ||
      !/^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)?\.communication\.azure\.com$/.test(
        emailEndpoint,
      ) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailSender ?? "")
    )
      throw new Error(
        "Email delivery requires a hosted Azure email configuration.",
      );
  }
  if (
    !hosted &&
    (url.search !== "" ||
      url.hash !== "" ||
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
  )
    throw new Error("The preview requires a loopback PostgreSQL database.");
  if (mode === "live")
    throw new Error(
      "Live application hosting requires a separately authorized configuration.",
    );
  if (!hosted) validateDatabaseIsolation(mode, url);
  const demoSite = env.DNE_DEMO_SITE ?? "disabled";
  if (!["enabled", "disabled"].includes(demoSite))
    throw new Error("DNE_DEMO_SITE must be enabled or disabled.");
  // #892 LAUNCH-12: only the launch release sets this, and the launch
  // cleanup it starts deletes accounts, so it never runs locally, in tests
  // or on the demo site.
  const launchCleanup = env.DNE_LAUNCH_CLEANUP;
  if (
    launchCleanup !== undefined &&
    (launchCleanup !== "892" || !hosted || env.DNE_DEMO_SITE !== "disabled")
  )
    throw new Error(
      "DNE_LAUNCH_CLEANUP=892 runs only on the hosted site with DNE_DEMO_SITE=disabled.",
    );
  const port = Number(env.DNE_PORT ?? 3000);
  const ephemeralTestPort = mode === "test" && env.DNE_PORT === "0";
  if (
    !Number.isInteger(port) ||
    port > 65535 ||
    (port < 1 && !ephemeralTestPort)
  )
    throw new Error("DNE_PORT must be a valid port.");
  if (env.DNE_PRIVATE_STORAGE_ROOT === "")
    throw new Error("DNE_PRIVATE_STORAGE_ROOT must name a private directory.");
  const privateStorageRoot = canonicalCandidate(
      env.DNE_PRIVATE_STORAGE_ROOT ?? ".dne-private/evidence",
    ),
    publicRoot = realpathSync(
      fileURLToPath(new URL("../public", import.meta.url)),
    );
  if (
    privateStorageRoot === publicRoot ||
    privateStorageRoot.startsWith(`${publicRoot}${sep}`)
  )
    throw new Error("Private evidence storage cannot be served publicly.");
  const localStaffEntry = env.DNE_LOCAL_STAFF_ENTRY ?? "disabled";
  const preparedReviewSamples = env.DNE_PREPARED_REVIEW_SAMPLES ?? "disabled";
  const memberContributions = env.DNE_MEMBER_CONTRIBUTIONS ?? "disabled";
  if (!["enabled", "disabled"].includes(memberContributions))
    throw Error("DNE_MEMBER_CONTRIBUTIONS must be enabled or disabled.");
  const assignmentHandoff = env.DNE_ASSIGNMENT_HANDOFF ?? "disabled";
  if (!["enabled", "disabled"].includes(assignmentHandoff))
    throw Error("DNE_ASSIGNMENT_HANDOFF must be enabled or disabled.");
  if (!["enabled", "disabled"].includes(preparedReviewSamples))
    throw Error("DNE_PREPARED_REVIEW_SAMPLES must be enabled or disabled.");
  if (!["enabled", "disabled"].includes(localStaffEntry))
    throw Error("DNE_LOCAL_STAFF_ENTRY must be enabled or disabled.");
  const localTestUnitIssuance = env.DNE_LOCAL_TEST_UNIT_ISSUANCE ?? "disabled";
  if (!["enabled", "disabled"].includes(localTestUnitIssuance))
    throw Error("DNE_LOCAL_TEST_UNIT_ISSUANCE must be enabled or disabled.");
  const practiceSessionAllowance =
    env.DNE_PRACTICE_SESSION_ALLOWANCE ?? "disabled";
  if (!["enabled", "disabled"].includes(practiceSessionAllowance))
    throw Error("DNE_PRACTICE_SESSION_ALLOWANCE must be enabled or disabled.");
  const localSupportAssignment = env.DNE_LOCAL_SUPPORT_ASSIGNMENT ?? "disabled";
  const privateSupportIntake = env.DNE_PRIVATE_SUPPORT_INTAKE ?? "disabled";
  if (!["enabled", "disabled"].includes(privateSupportIntake))
    throw Error("DNE_PRIVATE_SUPPORT_INTAKE must be enabled or disabled.");
  if (!["enabled", "disabled"].includes(localSupportAssignment))
    throw Error("DNE_LOCAL_SUPPORT_ASSIGNMENT must be enabled or disabled.");
  const sampleAssignmentAdministration =
    env.DNE_SAMPLE_ASSIGNMENT_ADMINISTRATION ?? "disabled";
  if (!["enabled", "disabled"].includes(sampleAssignmentAdministration))
    throw Error(
      "DNE_SAMPLE_ASSIGNMENT_ADMINISTRATION must be enabled or disabled.",
    );
  const reviewerWorklistReads = env.DNE_REVIEWER_WORKLIST_READS ?? "enabled";
  const workflowReviewRequests = env.DNE_WORKFLOW_REVIEW_REQUESTS ?? "disabled";
  if (!["enabled", "disabled"].includes(workflowReviewRequests))
    throw Error("DNE_WORKFLOW_REVIEW_REQUESTS must be enabled or disabled.");
  if (!["enabled", "disabled"].includes(reviewerWorklistReads))
    throw Error("DNE_REVIEWER_WORKLIST_READS must be enabled or disabled.");
  const reviewTimeGrantAdministration =
    env.DNE_REVIEW_TIME_GRANT_ADMINISTRATION ?? "disabled";
  if (
    !["disabled", "enabled", "recovery-only"].includes(
      reviewTimeGrantAdministration,
    )
  )
    throw Error(
      "DNE_REVIEW_TIME_GRANT_ADMINISTRATION must be disabled, enabled or recovery-only.",
    );
  const reviewTimeWrites = env.DNE_REVIEW_TIME_WRITES ?? "disabled";
  const supportTimeGrantAdministration =
    env.DNE_SUPPORT_TIME_GRANT_ADMINISTRATION ?? "disabled";
  if (
    !["disabled", "enabled", "recovery-only"].includes(
      supportTimeGrantAdministration,
    )
  )
    throw Error(
      "DNE_SUPPORT_TIME_GRANT_ADMINISTRATION must be disabled, enabled or recovery-only.",
    );
  if (!["enabled", "disabled"].includes(reviewTimeWrites))
    throw Error("DNE_REVIEW_TIME_WRITES must be enabled or disabled.");
  const supportTimeWrites = env.DNE_SUPPORT_TIME_WRITES ?? "enabled";
  if (!["enabled", "disabled"].includes(supportTimeWrites))
    throw Error("DNE_SUPPORT_TIME_WRITES must be enabled or disabled.");
  const circleDiscussion = env.DNE_CIRCLE_DISCUSSION ?? "disabled";
  if (!["enabled", "disabled"].includes(circleDiscussion))
    throw Error("DNE_CIRCLE_DISCUSSION must be enabled or disabled.");
  const localCircleAdmin = env.DNE_LOCAL_CIRCLE_ADMIN ?? "disabled";
  if (!["enabled", "disabled"].includes(localCircleAdmin))
    throw Error("DNE_LOCAL_CIRCLE_ADMIN must be enabled or disabled.");
  const localHoldInspectionReads =
    env.DNE_LOCAL_AI_HOLD_INSPECTION ?? "disabled";
  if (!["enabled", "disabled"].includes(localHoldInspectionReads))
    throw Error("DNE_LOCAL_AI_HOLD_INSPECTION must be enabled or disabled.");
  const localEventAdmin = env.DNE_LOCAL_EVENT_ADMIN ?? "disabled";
  if (!["enabled", "disabled"].includes(localEventAdmin))
    throw Error("DNE_LOCAL_EVENT_ADMIN must be enabled or disabled.");
  const eventRegistration = env.DNE_EVENT_REGISTRATION ?? "disabled";
  if (!["enabled", "disabled"].includes(eventRegistration))
    throw Error("DNE_EVENT_REGISTRATION must be enabled or disabled.");
  const eventScheduling = env.DNE_LOCAL_EVENT_SCHEDULING ?? "disabled";
  if (!["enabled", "disabled"].includes(eventScheduling))
    throw Error("DNE_LOCAL_EVENT_SCHEDULING must be enabled or disabled.");
  const eventAttendance = env.DNE_EVENT_ATTENDANCE ?? "disabled";
  if (!["enabled", "disabled"].includes(eventAttendance))
    throw Error("DNE_EVENT_ATTENDANCE must be enabled or disabled.");
  // #916: agent keys and the MCP endpoint are absent unless enabled.
  const mcp = env.DNE_MCP ?? "disabled";
  if (!["enabled", "disabled"].includes(mcp))
    throw Error("DNE_MCP must be enabled or disabled.");
  return {
    mcp: mcp === "enabled",
    memberContributions: memberContributions === "enabled",
    assignmentHandoff: assignmentHandoff === "enabled",
    preparedReviewSamples: preparedReviewSamples === "enabled",
    localStaffEntry: localStaffEntry === "enabled",
    localTestUnitIssuance: localTestUnitIssuance === "enabled",
    practiceSessionAllowance: practiceSessionAllowance === "enabled",
    workflowReviewRequests: workflowReviewRequests === "enabled",
    localSupportAssignment: localSupportAssignment === "enabled",
    privateSupportIntake: privateSupportIntake === "enabled",
    sampleAssignmentAdministration:
      sampleAssignmentAdministration === "enabled",
    localHoldInspectionReads: localHoldInspectionReads === "enabled",
    reviewerWorklistReads: reviewerWorklistReads === "enabled",
    reviewTimeGrantAdministration:
      reviewTimeGrantAdministration as import("./review-time-grant-values.ts").ReviewGrantAdministration,
    supportTimeGrantAdministration:
      supportTimeGrantAdministration as import("./support-time-grant-values.ts").SupportGrantAdministration,
    reviewTimeWrites: reviewTimeWrites === "enabled",
    eventRegistration: eventRegistration === "enabled",
    eventAttendance: eventAttendance === "enabled",
    eventScheduling: eventScheduling === "enabled",
    localEventAdmin: localEventAdmin === "enabled",
    circleDiscussion: circleDiscussion === "enabled",
    localCircleAdmin: localCircleAdmin === "enabled",
    supportTimeWrites: supportTimeWrites === "enabled",
    databaseUrl,
    port,
    origin: hosted?.origin ?? new URL(`http://127.0.0.1:${port}`).origin,
    hosted,
    emailEndpoint,
    emailSender,
    secret: randomBytes(32).toString("hex"),
    mode,
    adapters: adapterReadiness(env, mode),
    demoImpersonation: demoImpersonation(env.DNE_DEMO_IMPERSONATION, mode),
    demoSite: demoSite === "enabled",
    launchCleanup: launchCleanup === "892",
    privateStorageRoot,
  };
}
