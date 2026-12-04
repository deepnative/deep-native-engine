import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Pool, PoolClient } from "pg";
import { LESSON, type LearnerProfile } from "./content.ts";
import { accountHash, openBrowserSession } from "./member-sessions.ts";
import type { MilestoneInput } from "./milestones.ts";
export interface Learner extends Pick<LearnerProfile, "background" | "goal"> {
  // Existing accounts retain access until they supply their required name.
  displayName?: string | null;
  id: string;
  backgroundTags?: LearnerProfile["backgroundTags"];
  domainTags?: LearnerProfile["domainTags"];
  itRoles?: LearnerProfile["itRoles"];
  experience?: LearnerProfile["experience"];
  exploratory?: boolean;
  timezone?: LearnerProfile["timezone"];
  weeklyMinutes?: LearnerProfile["weeklyMinutes"];
}
export type ExerciseGoal = LearnerProfile["goal"] | "unattributed";
export interface Exercise {
  revision?: number;
  has_completed_version?: boolean;
  instruction: string | null;
  verification: string | null;
  withdrawn_at?: Date | null;
  completed_at: Date | null;
  goal_at_start?: LearnerProfile["goal"] | null;
}
export interface ExerciseHistory {
  revision?: number;
  lessonId: string;
  version: number;
  instruction: string | null;
  verification: string | null;
  completedAt: Date | null;
  withdrawnAt: Date | null;
  goalAtStart: LearnerProfile["goal"] | null;
}
export type ExerciseWithdrawal =
  "withdrawn" | "already-withdrawn" | "unavailable";
export type ExerciseSave =
  | "saved"
  | "unchanged"
  | "withdrawn"
  | "stale-goal"
  | "conflict"
  | "unavailable";
export interface AssignmentChoice {
  contentId: string;
  contentVersion: number;
}
export class LessonActivityUnavailable extends Error {
  constructor() {
    super("Lesson history unavailable");
  }
}
export interface LessonActivity {
  contentId: string;
  contentVersion: number;
  title?: string;
  openedAt: Date;
  startedAt: Date | null;
  selfAssessedAt: Date | null;
  available: boolean;
  reportable?: boolean;
}
export interface Milestone extends MilestoneInput {
  id: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}
export type Session =
  | { kind: "new" }
  | { kind: "expired" }
  | { kind: "active"; learner: Learner; expiresAt: Date; deadline?: number };
export interface Store {
  /** #695: look up this browser's own sign-in before the request reads records. */
  browserSession?(token: string): Promise<void>;
  session(token: string, scope?: "account"): Promise<Session>;
  create(
    token: string,
    profile: Pick<LearnerProfile, "background" | "goal"> &
      Partial<LearnerProfile>,
  ): Promise<void>;
  updateProfile(token: string, profile: LearnerProfile): Promise<boolean>;
  progress(
    id: string,
    lessonId?: string,
    version?: number,
  ): Promise<Exercise | undefined>;
  withExerciseRead<T>(
    token: string,
    render: (rows: ExerciseHistory[]) => T,
  ): Promise<T | null>;
  withdrawExercise(
    token: string,
    lessonId: string,
    version: number,
    goal?: ExerciseGoal,
  ): Promise<ExerciseWithdrawal>;
  lessonActivities(token: string): Promise<LessonActivity[]>;
  openLesson(
    token: string,
    contentId: string,
    version: number,
  ): Promise<boolean>;
  advanceLesson(
    token: string,
    contentId: string,
    version: number,
    action: "start" | "complete",
  ): Promise<boolean>;
  assignmentChoice(id: string): Promise<AssignmentChoice | null>;
  chooseAssignment(
    token: string,
    contentId: string,
    version: number,
  ): Promise<boolean | null>;
  // null denies access; empty reads and false mutations are authorized results.
  milestones(token: string): Promise<Milestone[] | null>;
  createMilestone(
    token: string,
    input: MilestoneInput,
  ): Promise<string | false | null>;
  updateMilestone(
    token: string,
    milestoneId: string,
    version: number,
    input: MilestoneInput,
  ): Promise<boolean | null>;
  deleteMilestone(
    token: string,
    milestoneId: string,
    version: number,
  ): Promise<boolean | null>;
  save(
    token: string,
    input: {
      instruction: string;
      verification: string;
      complete: boolean;
      revision: number;
      goal?: LearnerProfile["goal"];
    },
  ): Promise<ExerciseSave>;
  remove(id: string): Promise<void>;
}
export function hash(token: string) {
  // #695: a browser signed in to an account finds that account's record.
  return accountHash(createHash("sha256").update(token).digest("hex"));
}
export async function migrate(pool: Pool) {
  const scripts = await Promise.all(
    [
      "001-learning.sql",
      "002-adapter-jobs.sql",
      "003-workspace-authorization.sql",
      "004-private-evidence.sql",
      "005-learner-profile.sql",
      "006-content-lifecycle.sql",
      "007-expert-readiness.sql",
      "008-member-proposals.sql",
      "009-learning-plan.sql",
      "010-assignment-choice.sql",
      "011-learning-milestones.sql",
      "012-private-career-planning.sql",
      "013-lesson-activity.sql",
      "014-preview-circles.sql",
      "015-assignment-attempts.sql",
      "016-synthetic-entitlement-ledger.sql",
      "017-synthetic-entitlement-expiry.sql",
      "018-synthetic-entitlement-adjustment.sql",
      "019-ai-job-ambiguity.sql",
      "020-ai-job-provenance.sql",
      "021-private-practice.sql",
      "022-exact-evidence-review-grants.sql",
      "023-private-review-revocation.sql",
      "024-evidence-revisions.sql",
      "025-retained-evidence-lineage.sql",
      "026-structured-prerequisites.sql",
      "027-expert-availability.sql",
      "028-synthetic-slot-holds.sql",
      "029-private-assignment-submissions.sql",
      "030-member-owned-adapter-jobs.sql",
      "031-lesson-usefulness.sql",
      "032-private-workflow-feedback.sql",
      "033-synthetic-manual-observations.sql",
      "034-workflow-improvement-proposals.sql",
      "035-staff-authorization-audit.sql",
      "036-staff-evidence-access-audit.sql",
      "037-sample-slot-conflicts.sql",
      "038-proposal-moderation-audit.sql",
      "039-local-ai-consent.sql",
      "040-local-ai-control.sql",
      "041-proposal-draft-revision.sql",
      "042-private-practice-withdrawal.sql",
      "043-exercise-withdrawal.sql",
      "044-synthetic-settlement.sql",
      "045-member-sample-holds.sql",
      "046-sample-hold-withdrawal.sql",
      "047-assignment-self-reflections.sql",
      "048-goal-scoped-starter.sql",
      "049-private-practice-sessions.sql",
      "050-support-requests.sql",
      "051-proposal-feedback.sql",
      "052-ledger-event-grant-index.sql",
      "053-local-ai-test-unit-jobs.sql",
      "054-support-test-time.sql",
      "055-circle-discussion.sql",
      "056-private-sample-feedback.sql",
      "057-private-event-enrollment.sql",
      "058-private-review-time.sql",
      "059-local-ai-hold-inspection.sql",
      "060-private-sample-assignments.sql",
      "061-circle-grant-audit-scope.sql",
      "062-private-event-cancellation.sql",
      "063-private-event-rehearsal.sql",
      "064-workflow-feedback-instance.sql",
      "065-private-workflow-review.sql",
      "066-private-event-attendance.sql",
      "067-browser-study-fixtures.sql",
      "068-private-review-grant-revocations.sql",
      "069-review-owner-erasure-source-marker.sql",
      "070-provided-evidence.sql",
      "071-private-support-grant-revocations.sql",
      "072-private-object-write-intents.sql",
      "073-member-email-access.sql",
      "074-assignment-evidence.sql",
      "075-member-contribution-publication.sql",
      "076-circle-moderation-appeals.sql",
      "077-prerequisite-dag-evaluation.sql",
      "078-starter-draft-revision.sql",
      "079-local-program-enrollment.sql",
      "080-learning-workspace.sql",
      "082-simple-invoices.sql",
      "083-verified-administrator-sessions.sql",
      "084-monthly-coaching.sql",
      "085-upload-admission.sql",
      "086-billing-profiles.sql",
      "087-member-display-names.sql",
      "088-contribution-events.sql",
      "089-member-passwords.sql",
      "090-test-member-names.sql",
      "091-member-login-emails.sql",
      "092-contribution-withdrawal-events.sql",
      "093-member-email-notices.sql",
      "094-account-roles.sql",
      "095-role-admin-coach-links.sql",
      "096-administrator-email-lookups.sql",
      "097-default-coaches.sql",
      "098-member-email-notice-visitors.sql",
      "099-study-allowances.sql",
      "100-ai-usage-settlement.sql",
      "101-anonymous-write-windows.sql",
      "102-staff-change-log.sql",
      "103-role-email-hints.sql",
      "104-hold-started-local-ai-requests.sql",
      "105-mock-session-allowances.sql",
      "106-manual-invoice-events.sql",
      "107-retain-held-unmetered-local-ai.sql",
      "108-staff-read-and-export-log.sql",
      "109-outward-email-admission.sql",
      "110-signed-test-provider-events.sql",
      "111-local-ai-hold-test-decisions.sql",
      "112-member-record-admission.sql",
      "113-member-operation-keys.sql",
      "114-withdrawn-local-ai-requests.sql",
      "115-attendance-operation-keys.sql",
      "116-ai-test-spending-ceiling.sql",
      "117-ai-test-ceiling-changes.sql",
      "118-workflow-review-operation-keys.sql",
      "119-study-fixture-operation-keys.sql",
      "120-ai-test-ceiling-row-guard.sql",
      "121-practice-ai-suggestions.sql",
      "122-sample-service-states.sql",
      "123-practice-suggestion-spending.sql",
      "124-member-record-access.sql",
      "125-demo-site-accounts.sql",
      "126-student-coaching-terms.sql",
      "128-staff-sample-hold-cancellation.sql",
      "129-invoice-recipient-details.sql",
      "130-member-browser-sessions.sql",
      "131-coaching-allowance-grants.sql",
      "132-coaching-terms-invoices.sql",
      "133-support-coverage-review.sql",
      "134-circle-report-dispositions.sql",
      "135-local-program-withdrawals.sql",
      "136-invoice-retention-expiry.sql",
      "137-assignment-consent-versions.sql",
      "138-coaching-agreed-changes.sql",
      "139-student-session-practice-limits.sql",
      "140-coaching-hours-overrides.sql",
      "141-coaching-billing-periods.sql",
      "142-invoice-terms-numbers.sql",
      "143-admin-entered-coaching-hours.sql",
      "144-student-archive.sql",
      "145-launch-sample-cleanup.sql",
      "146-change-history-invoices-reasons.sql",
      "147-admin-plan-withdraw-cancel.sql",
      "148-payment-reversals.sql",
      "149-toronto-period-ended.sql",
      "150-coaching-billing-item.sql",
      "151-yearly-invoice-numbers.sql",
      "152-agent-keys.sql",
      "153-agent-key-administration.sql",
      "154-invoice-resend-admin-billing.sql",
      "155-billing-period-openings.sql",
      "156-admin-student-rename.sql",
      "157-agent-key-changes.sql",
      "158-agent-administrator-changes.sql",
      "159-invoice-reminders.sql",
    ].map((name) =>
      readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8"),
    ),
  );
  await pool.query(scripts.join("\n"));
}
/** DEMOACCT-01: `demoSite` marks every account this store creates as a demo account. */
export function store(
  pool: Pool,
  settings: { demoSite?: boolean } = {},
): Store {
  async function exerciseTransaction<T>(
    token: string,
    write: boolean,
    use: (client: PoolClient, memberId: string) => Promise<T>,
  ): Promise<T | null> {
    if (typeof token !== "string" || !token.trim()) return null;
    const client = await pool.connect();
    let releaseError: Error | undefined;
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await client.query("SET LOCAL lock_timeout='5s'");
      const principal = (
        await client.query<{ id: string; expires_at: Date }>(
          `SELECT id,expires_at FROM principals WHERE token_hash=$1 AND kind='member'
         AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE`,
          [hash(token)],
        )
      ).rows[0];
      if (!principal) {
        await client.query("ROLLBACK");
        return null;
      }
      // Match account deletion and private-practice locking. A fresh statement
      // after this lock observes any withdrawal that committed while we waited.
      const workspace = await client.query(
        `SELECT id FROM workspaces WHERE id=$1 AND owner_principal_id=$1
         AND deleting_at IS NULL FOR ${write ? "UPDATE" : "SHARE"}`,
        [principal.id],
      );
      if (!workspace.rows[0]) {
        await client.query("ROLLBACK");
        return null;
      }
      const result = await use(client, principal.id);
      const current = await client.query<{ valid: boolean }>(
        "SELECT clock_timestamp() < $1::timestamptz AS valid",
        [principal.expires_at],
      );
      if (!current.rows[0]!.valid) {
        await client.query("ROLLBACK");
        return null;
      }
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        releaseError = new Error("Exercise transaction rollback failed");
      }
      throw error;
    } finally {
      client.release(releaseError);
    }
  }
  return {
    browserSession: (token) => openBrowserSession(pool, token),
    async session(token, scope) {
      const entered = performance.now();
      const row = (
        await pool.query<
          Learner & { active: boolean; expiresAt: Date; remainingMs: string }
        >(
          `SELECT l.id,l.display_name AS "displayName",l.background,l.goal,l.background_tags AS "backgroundTags",
                  l.domain_tags AS "domainTags",l.it_roles AS "itRoles",
                  l.experience,l.exploratory,l.time_zone AS timezone,
                  l.weekly_minutes AS "weeklyMinutes",
                  p.expires_at AS "expiresAt",
                  EXTRACT(EPOCH FROM (p.expires_at-clock_timestamp()))*1000 AS "remainingMs",
                  p.expires_at>CURRENT_TIMESTAMP AND p.revoked_at IS NULL AS active
           FROM principals p JOIN learners l ON l.id=p.id
           WHERE p.kind='member' AND p.token_hash=$1
             ${scope === "account" ? "AND EXISTS (SELECT 1 FROM workspaces w WHERE w.owner_principal_id=p.id AND w.deleting_at IS NULL)" : ""}`,
          [hash(token)],
        )
      ).rows[0];
      if (!row) return { kind: "new" };
      if (!row.active) return { kind: "expired" };
      let deadline: number | undefined;
      if (scope === "account") {
        // Subtract time spent awaiting the reply, using the database's remaining
        // lifetime rather than assuming its wall clock matches this process.
        deadline = Math.min(entered + 10000, entered + Number(row.remainingMs));
        if (!Number.isFinite(deadline) || performance.now() >= deadline)
          return { kind: "expired" };
      }
      return {
        kind: "active",
        expiresAt: row.expiresAt,
        ...(deadline === undefined ? {} : { deadline }),
        learner: {
          id: row.id,
          ...(row.displayName === undefined
            ? {}
            : { displayName: row.displayName }),
          background: row.background,
          goal: row.goal,
          ...(row.backgroundTags === undefined
            ? {}
            : { backgroundTags: row.backgroundTags }),
          ...(row.domainTags === undefined
            ? {}
            : { domainTags: row.domainTags }),
          ...(row.itRoles === undefined ? {} : { itRoles: row.itRoles }),
          ...(row.experience === undefined
            ? {}
            : { experience: row.experience }),
          ...(row.exploratory === undefined
            ? {}
            : { exploratory: row.exploratory }),
          ...(row.timezone === undefined ? {} : { timezone: row.timezone }),
          ...(row.weeklyMinutes === undefined
            ? {}
            : { weeklyMinutes: row.weeklyMinutes }),
        },
      };
    },
    async create(token, profile) {
      await pool.query(
        `WITH identity AS (
           INSERT INTO principals(id,token_hash,kind,expires_at)
           VALUES($1,$2,'member',CURRENT_TIMESTAMP+INTERVAL '30 days')
           ON CONFLICT(token_hash) DO NOTHING RETURNING id,token_hash,expires_at
         ), member AS (
           INSERT INTO learners(id,token_hash,background,goal,expires_at,
                                background_tags,domain_tags,it_roles,experience,exploratory,
                                time_zone,weekly_minutes,display_name,created_on_demo_site)
           SELECT id,token_hash,$3,$4,expires_at,$5,$6,$7,$8,$9,$10,$11,$12,$13 FROM identity
           RETURNING id
         )
         INSERT INTO workspaces(id,owner_principal_id)
         SELECT id,id FROM member`,
        [
          randomUUID(),
          hash(token),
          profile.background,
          profile.goal,
          profile.backgroundTags ?? [],
          profile.domainTags ?? [],
          profile.itRoles ?? [],
          profile.experience ?? null,
          profile.exploratory ?? false,
          profile.timezone ?? null,
          profile.weeklyMinutes ?? null,
          profile.displayName ?? null,
          settings.demoSite === true,
        ],
      );
    },
    async updateProfile(token, profile) {
      return (
        (await exerciseTransaction(token, true, async (client, memberId) => {
          const result = await client.query(
            `UPDATE learners SET background=$2,goal=$3,background_tags=$4,
          domain_tags=$5,it_roles=$6,experience=$7,exploratory=$8,
          time_zone=$9,weekly_minutes=$10,display_name=$11 WHERE id=$1`,
            [
              memberId,
              profile.background,
              profile.goal,
              profile.backgroundTags,
              profile.domainTags,
              profile.itRoles,
              profile.experience,
              profile.exploratory,
              profile.timezone ?? null,
              profile.weeklyMinutes ?? null,
              profile.displayName,
            ],
          );
          return result.rowCount === 1;
        })) === true
      );
    },
    async progress(id, lessonId = LESSON.id, version = LESSON.version) {
      return (
        await pool.query<Exercise>(
          `SELECT revision,instruction,verification,completed_at,goal_at_start,withdrawn_at,
           EXISTS(SELECT 1 FROM exercises done WHERE done.learner_id=$1 AND done.workspace_id=$1
             AND done.lesson_id=$2 AND done.lesson_version=$3 AND done.completed_at IS NOT NULL) AS has_completed_version
           FROM exercises WHERE learner_id=$1 AND workspace_id=$1 AND lesson_id=$2 AND lesson_version=$3
           ORDER BY (goal_at_start=(SELECT goal FROM learners WHERE id=$1)) DESC NULLS LAST,
             completed_at DESC NULLS LAST,goal_slot LIMIT 1 FOR SHARE`,
          [id, lessonId, version],
        )
      ).rows[0];
    },
    async withExerciseRead<T>(
      token: string,
      render: (rows: ExerciseHistory[]) => T,
    ) {
      return exerciseTransaction(token, false, async (client, memberId) => {
        const rows = (
          await client.query<ExerciseHistory>(
            `SELECT revision,lesson_id AS "lessonId",lesson_version AS version,instruction,verification,
           completed_at AS "completedAt",withdrawn_at AS "withdrawnAt",goal_at_start AS "goalAtStart"
           FROM exercises WHERE learner_id=$1 AND workspace_id=$1
           ORDER BY lesson_id,lesson_version,goal_slot FOR SHARE`,
            [memberId],
          )
        ).rows;
        // Form the response while row and workspace locks still exclude withdrawal.
        return render(rows);
      });
    },
    async withdrawExercise(token, lessonId, version, goal) {
      if (
        typeof lessonId !== "string" ||
        !/^[a-z][a-z0-9-]{0,79}$/.test(lessonId) ||
        !Number.isInteger(version) ||
        version < 1 ||
        version > 2147483647 ||
        (goal !== undefined &&
          !["everyday", "work", "build", "unattributed"].includes(goal))
      )
        return "unavailable";
      return (
        (await exerciseTransaction<ExerciseWithdrawal>(
          token,
          true,
          async (client, memberId) => {
            const matches = (
              await client.query<{
                goal_slot: ExerciseGoal;
                completed_at: Date | null;
                withdrawn_at: Date | null;
              }>(
                `SELECT completed_at,withdrawn_at,goal_slot FROM exercises
           WHERE learner_id=$1 AND workspace_id=$1 AND lesson_id=$2 AND lesson_version=$3
             AND ($4::text IS NULL OR goal_slot=$4) ORDER BY goal_slot FOR UPDATE`,
                [memberId, lessonId, version, goal ?? null],
              )
            ).rows;
            if (matches.length !== 1) return "unavailable";
            const row = matches[0]!;
            if (!row.completed_at) return "unavailable";
            if (row.withdrawn_at) return "already-withdrawn";
            await client.query(
              `UPDATE exercises SET instruction=NULL,verification=NULL,withdrawn_at=clock_timestamp()
           WHERE learner_id=$1 AND workspace_id=$1 AND lesson_id=$2 AND lesson_version=$3 AND goal_slot=$4`,
              [memberId, lessonId, version, row.goal_slot],
            );
            return "withdrawn";
          },
        )) ?? "unavailable"
      );
    },
    async lessonActivities(token) {
      const activities = await exerciseTransaction(
        token,
        false,
        async (client, memberId) =>
          (
            await client.query<LessonActivity>(
              `SELECT a.content_id AS "contentId",a.content_version AS "contentVersion",
                  cv.title,
                  a.opened_at AS "openedAt",a.started_at AS "startedAt",
                  a.self_assessed_at AS "selfAssessedAt",
                  EXISTS(SELECT 1 FROM content_versions cv
                    WHERE cv.id=a.content_id AND cv.version=a.content_version
                      AND cv.kind='lesson' AND cv.state='published'
                      AND NOT EXISTS(SELECT 1 FROM content_versions newer
                        WHERE newer.id=cv.id AND newer.published_at IS NOT NULL
                          AND newer.version>cv.version)) AS available,
                  EXISTS(SELECT 1 FROM content_versions cv
                    WHERE cv.id=a.content_id AND cv.version=a.content_version
                      AND cv.kind='lesson' AND cv.origin='curated'
                      AND cv.state='published' AND NOT cv.requires_qualified_signoff
                      AND a.self_assessed_at IS NOT NULL
                      AND member_content_eligible(a.member_id,cv.id,cv.version)
                      AND NOT EXISTS(SELECT 1 FROM content_versions newer
                        WHERE newer.id=cv.id AND newer.published_at IS NOT NULL
                          AND newer.version>cv.version)) AS reportable
           FROM lesson_activity a
           LEFT JOIN content_versions cv ON cv.id=a.content_id AND cv.version=a.content_version
           WHERE a.member_id=$1
           ORDER BY a.opened_at DESC,a.content_id,a.content_version DESC`,
              [memberId],
            )
          ).rows,
      );
      if (activities === null) throw new LessonActivityUnavailable();
      return activities;
    },
    async openLesson(token, contentId, version) {
      return (
        (await exerciseTransaction(token, true, async (client, memberId) => {
          const result = await client.query(
            `INSERT INTO lesson_activity(member_id,content_id,content_version)
         SELECT l.id,cv.id,cv.version FROM learners l
         JOIN content_versions cv ON cv.id=$2 AND cv.version=$3
         WHERE l.id=$1 AND cv.kind='lesson' AND cv.state='published'
           AND member_content_eligible(l.id,cv.id,cv.version)
           AND NOT EXISTS(SELECT 1 FROM content_versions newer
             WHERE newer.id=cv.id AND newer.published_at IS NOT NULL AND newer.version>cv.version)
         ON CONFLICT(member_id,content_id,content_version) DO UPDATE
           SET opened_at=lesson_activity.opened_at`,
            [memberId, contentId, version],
          );
          return result.rowCount === 1;
        })) ?? false
      );
    },
    async advanceLesson(token, contentId, version, action) {
      return (
        (await exerciseTransaction(token, true, async (client, memberId) => {
          const result = await client.query(
            `UPDATE lesson_activity a SET
           started_at=CASE WHEN $4='start' THEN COALESCE(a.started_at,CURRENT_TIMESTAMP)
                           ELSE a.started_at END,
           self_assessed_at=CASE WHEN $4='complete' THEN COALESCE(a.self_assessed_at,CURRENT_TIMESTAMP)
                                 ELSE a.self_assessed_at END
         WHERE a.member_id=$1 AND a.content_id=$2 AND a.content_version=$3
           AND ($4='start' OR ($4='complete' AND a.started_at IS NOT NULL))
           AND EXISTS(SELECT 1 FROM content_versions cv
             WHERE cv.id=a.content_id AND cv.version=a.content_version
               AND cv.kind='lesson' AND cv.state='published'
               AND member_content_eligible(a.member_id,cv.id,cv.version)
               AND NOT EXISTS(SELECT 1 FROM content_versions newer
                 WHERE newer.id=cv.id AND newer.published_at IS NOT NULL AND newer.version>cv.version))`,
            [memberId, contentId, version, action],
          );
          return result.rowCount === 1;
        })) ?? false
      );
    },
    async assignmentChoice(id) {
      return (
        (
          await pool.query<AssignmentChoice>(
            `SELECT content_id AS "contentId",content_version AS "contentVersion"
             FROM learner_assignment_choices WHERE member_id=$1`,
            [id],
          )
        ).rows[0] ?? null
      );
    },
    async chooseAssignment(token, contentId, version) {
      return exerciseTransaction(token, true, async (client, memberId) => {
        const result = await client.query(
          `INSERT INTO learner_assignment_choices(member_id,content_id,content_version)
             SELECT l.id,cv.id,cv.version FROM learners l
             JOIN content_versions cv ON cv.id=$2 AND cv.version=$3
             WHERE l.id=$1 AND cv.kind='assignment' AND cv.state='published'
               AND member_content_eligible(l.id,cv.id,cv.version)
               AND NOT EXISTS(
                 SELECT 1 FROM content_versions newer WHERE newer.id=cv.id
                   AND newer.published_at IS NOT NULL AND newer.version>cv.version
               )
             ON CONFLICT(member_id) DO UPDATE SET
               content_id=EXCLUDED.content_id,content_version=EXCLUDED.content_version,
               chosen_at=CURRENT_TIMESTAMP`,
          [memberId, contentId, version],
        );
        return result.rowCount === 1;
      });
    },
    async milestones(token) {
      return exerciseTransaction(
        token,
        false,
        async (client, memberId) =>
          (
            await client.query<Milestone>(
              `SELECT id,goal_title AS "goalTitle",milestone_title AS "milestoneTitle",
                  evidence_note AS "evidenceNote",next_action AS "nextAction",
                  to_char(reminder_date,'YYYY-MM-DD') AS "reminderDate",
                  to_char(reminder_time,'HH24:MI') AS "reminderTime",
                  reminder_time_zone AS "reminderTimezone",
                  self_reported_complete AS "selfReportedComplete",
                  version,created_at AS "createdAt",updated_at AS "updatedAt"
           FROM learning_milestones WHERE member_id=$1 ORDER BY created_at DESC,id`,
              [memberId],
            )
          ).rows,
      );
    },
    async createMilestone(token, input) {
      return exerciseTransaction(token, true, async (client, memberId) => {
        const result = await client.query<{ id: string }>(
          `INSERT INTO learning_milestones(
           id,member_id,goal_title,milestone_title,evidence_note,next_action,
           reminder_date,reminder_time,reminder_time_zone,self_reported_complete)
         SELECT $2,l.id,$3,$4,$5,$6,$7,$8,$9,$10 FROM learners l WHERE l.id=$1
         RETURNING id`,
          [
            memberId,
            randomUUID(),
            input.goalTitle,
            input.milestoneTitle,
            input.evidenceNote,
            input.nextAction,
            input.reminderDate,
            input.reminderTime,
            input.reminderTimezone,
            input.selfReportedComplete,
          ],
        );
        return result.rows[0]?.id ?? false;
      });
    },
    async updateMilestone(token, milestoneId, version, input) {
      return exerciseTransaction(token, true, async (client, memberId) => {
        const result = await client.query(
          `UPDATE learning_milestones SET goal_title=$4,milestone_title=$5,
           evidence_note=$6,next_action=$7,reminder_date=$8,reminder_time=$9,
           reminder_time_zone=$10,self_reported_complete=$11,
           version=version+1,updated_at=CURRENT_TIMESTAMP
         WHERE member_id=$1 AND id=$2 AND version=$3`,
          [
            memberId,
            milestoneId,
            version,
            input.goalTitle,
            input.milestoneTitle,
            input.evidenceNote,
            input.nextAction,
            input.reminderDate,
            input.reminderTime,
            input.reminderTimezone,
            input.selfReportedComplete,
          ],
        );
        return result.rowCount === 1;
      });
    },
    async deleteMilestone(token, milestoneId, version) {
      return exerciseTransaction(token, true, async (client, memberId) => {
        const result = await client.query(
          `DELETE FROM learning_milestones WHERE member_id=$1 AND id=$2 AND version=$3`,
          [memberId, milestoneId, version],
        );
        return result.rowCount === 1;
      });
    },
    async save(token, input) {
      if (
        !Number.isInteger(input.revision) ||
        input.revision < 0 ||
        input.revision >= 2147483647
      )
        return "conflict";
      return (
        (await exerciseTransaction<ExerciseSave>(
          token,
          true,
          async (client, memberId) => {
            // Principal -> workspace -> learner -> exercise. Profile updates acquire
            // the learner row; a waiting save sees the committed current direction.
            const learner = (
              await client.query<{ goal: LearnerProfile["goal"] }>(
                "SELECT goal FROM learners WHERE id=$1 FOR UPDATE",
                [memberId],
              )
            ).rows[0];
            if (!learner) return "unavailable";
            if (input.goal !== undefined && input.goal !== learner.goal)
              return "stale-goal";
            const existing = (
              await client.query<{
                revision: number;
                completed_at: Date | null;
                withdrawn_at: Date | null;
              }>(
                `SELECT revision,completed_at,withdrawn_at FROM exercises WHERE learner_id=$1 AND workspace_id=$1
                 AND lesson_id=$2 AND lesson_version=$3 AND goal_slot=$4 FOR UPDATE`,
                [memberId, LESSON.id, LESSON.version, learner.goal],
              )
            ).rows[0];
            if (existing?.withdrawn_at) return "withdrawn";
            if (input.revision !== (existing?.revision ?? 0)) return "conflict";
            if (existing?.completed_at) return "unchanged";
            const result = await client.query(
              `INSERT INTO exercises(learner_id,workspace_id,lesson_id,lesson_version,instruction,verification,completed_at,goal_at_start)
           VALUES($1,$1,$2,$3,$4,$5,CASE WHEN $6 THEN clock_timestamp() ELSE NULL END,$7)
           ON CONFLICT(learner_id,lesson_id,lesson_version,goal_slot) DO UPDATE SET
             instruction=EXCLUDED.instruction,verification=EXCLUDED.verification,completed_at=EXCLUDED.completed_at,revision=exercises.revision+1
           WHERE exercises.completed_at IS NULL AND exercises.withdrawn_at IS NULL RETURNING learner_id`,
              [
                memberId,
                LESSON.id,
                LESSON.version,
                input.instruction,
                input.verification,
                input.complete,
                learner.goal,
              ],
            );
            return result.rowCount === 1 ? "saved" : "conflict";
          },
        )) ?? "unavailable"
      );
    },
    async remove(id) {
      await pool.query("DELETE FROM principals WHERE id=$1 AND kind='member'", [
        id,
      ]);
    },
  };
}
