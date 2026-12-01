import type { Pool } from "pg";
import { coachingMonth } from "./coaching-values.ts";
import { hash } from "./store.ts";

/** #862 COACHVIEW-03: an administrator's change to the hours, with the reason. */
export type CoachNote = {
  kind: "changed" | "entered" | "returned";
  reason: string;
};
/** One assigned student's period as a coach sees it: hours only, no billing.
 * #862 COACHVIEW-02: a student with nothing saved for the month has
 * `minutes: null` and no period. */
export type CoachRow = {
  name: string | null;
  /** #862: the day this student was assigned to the coach, which also tells
   * two students with the same name apart. */
  assignedOn: string;
  minutes: number | null;
  status: string;
  /** #832: the dates of an administrator-defined period; absent for a month. */
  period?: { key: string; start: string; end: string };
  notes: CoachNote[];
};
export type CoachSummaryResult =
  | {
      kind: "ready";
      /** `assigned` counts every learner assigned to this coach (#696). */
      value: {
        month: string;
        today: string;
        assigned: number;
        rows: CoachRow[];
      };
    }
  | { kind: "denied" | "invalid" | "unavailable" };
export interface CoachView {
  summary(memberToken: string, month?: string): Promise<CoachSummaryResult>;
}

function status(state: string | null, returned: boolean) {
  if (state === null) return "No hours saved";
  if (state === "submitted") return "Submitted";
  if (state === "invoiced") return "Reviewed";
  return returned ? "Returned for changes" : "Draft";
}

/** #673 ROLES-03/04: read-only Coaching summary for accounts with the coach role,
 * limited to the learners an administrator assigned to them (#684). */
export function coachViewStore(pool: Pool): CoachView {
  return {
    async summary(memberToken, month) {
      if (!/^[a-f0-9]{64}$/.test(memberToken)) return { kind: "denied" };
      if (month !== undefined && !coachingMonth(month))
        return { kind: "invalid" };
      try {
        const coach = await pool.query<{ today: string; assigned: number }>(
          // #871: the coaching pages' Toronto month.
          `SELECT to_char(toronto_today(),'YYYY-MM') AS today,
                  (SELECT count(DISTINCT a.learner_id)::integer FROM coach_assignments a
                     JOIN member_email_identities e ON e.email_hash=a.coach_email_hash
                    WHERE e.principal_id=p.id AND a.learner_id<>p.id) AS assigned
             FROM principals p
             JOIN workspaces w ON w.owner_principal_id=p.id AND w.deleting_at IS NULL
             JOIN member_email_identities i ON i.principal_id=p.id
             JOIN account_roles r ON r.email_hash=i.email_hash AND r.role='coach'
            WHERE p.token_hash=$1 AND p.kind='member' AND p.revoked_at IS NULL
              AND p.expires_at>clock_timestamp() LIMIT 1`,
          [hash(memberToken)],
        );
        const today = coach.rows[0]?.today;
        if (!today) return { kind: "denied" };
        const selected = month ?? today;
        if (selected > today) return { kind: "invalid" };
        const rows = await pool.query<{
          displayName: string | null;
          assignedOn: string;
          minutes: number | null;
          state: string | null;
          returnReason: string | null;
          overrideReason: string | null;
          overrideState: string | null;
          key: string | null;
          start: string | null;
          end: string | null;
        }>(
          // #862 COACHVIEW-02: every student assigned to this coach, with or
          // without saved hours (#684 COACHLINK-02: and no one else).
          `SELECT l.display_name AS "displayName",
                  to_char(a.assigned_at AT TIME ZONE 'America/Toronto','YYYY-MM-DD') AS "assignedOn",
                  m.minutes,m.state,m.return_reason AS "returnReason",
                  o.reason AS "overrideReason",o.state AS "overrideState",m.month AS key,
                  to_char(m.period_start,'YYYY-MM-DD') AS start,to_char(m.period_end,'YYYY-MM-DD') AS "end"
             FROM coach_assignments a
             JOIN member_email_identities i ON i.email_hash=a.coach_email_hash
             JOIN principals c ON c.id=i.principal_id AND c.token_hash=$2
             -- #862: a coach is not listed as their own student.
             JOIN learners l ON l.id=a.learner_id AND l.id<>c.id
             JOIN workspaces w ON w.owner_principal_id=l.id AND w.deleting_at IS NULL
             -- #832: a billing period counts in the month it ends in.
             LEFT JOIN coaching_months m
               ON m.owner_id=l.id AND to_char(m.period_end,'YYYY-MM')=$1
             -- #862 COACHVIEW-03: the latest administrator change and its reason.
             LEFT JOIN LATERAL (
               SELECT o.reason,o.state FROM coaching_hours_overrides o
                WHERE o.owner_id=m.owner_id AND o.month=m.month
                ORDER BY o.revision DESC LIMIT 1) o ON true
            ORDER BY l.display_name NULLS LAST,a.assigned_at,l.id,m.period_start NULLS FIRST LIMIT 200`,
          [selected, hash(memberToken)],
        );
        return {
          kind: "ready",
          value: {
            month: selected,
            today,
            assigned: coach.rows[0]!.assigned,
            rows: rows.rows.map((r) => {
              const notes: CoachNote[] = [];
              if (r.overrideReason !== null)
                notes.push({
                  kind: r.overrideState === "new" ? "entered" : "changed",
                  reason: r.overrideReason,
                });
              if (r.state === "draft" && r.returnReason !== null)
                notes.push({ kind: "returned", reason: r.returnReason });
              return {
                name: r.displayName,
                assignedOn: r.assignedOn,
                minutes: r.minutes,
                status: status(r.state, r.returnReason !== null),
                ...(r.key?.length === 10
                  ? { period: { key: r.key, start: r.start!, end: r.end! } }
                  : {}),
                notes,
              };
            }),
          },
        };
      } catch {
        return { kind: "unavailable" };
      }
    },
  };
}
