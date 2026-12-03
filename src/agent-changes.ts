import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { LIVE_ALLOWANCE, WORKING_KEY } from "./agent-keys.ts";

/**
 * #929 MCPWRITE-05 (owner decision 4 on #915): the record of each change an
 * agent's key is used to make. `begin` writes the row before the store is
 * called, and writes it only while the key still works, its owner is still
 * signed in and the key is one that can make changes. So a key revoked a
 * moment ago changes nothing, and no change goes unrecorded. `finish` fills
 * in the outcome, once. No argument and no text a tool was given is kept.
 */
export type ChangeOutcome = "changed" | "refused" | "uncertain";
export interface AgentChanges {
  begin(
    keyId: string,
    tool: string,
  ): Promise<
    { kind: "ready"; id: string } | { kind: "denied" | "unavailable" }
  >;
  /**
   * #932 MCPADMW-05: the same for an administrator change. It also writes
   * the Change history line, and only while the key's allowance, made with
   * changes, is live under the fence the administrator pages read.
   */
  beginAdministrator(
    keyId: string,
    tool: string,
  ): Promise<
    { kind: "ready"; id: string } | { kind: "denied" | "unavailable" }
  >;
  /** Never throws: a row whose outcome can't be written stays "started". */
  finish(id: string, outcome: ChangeOutcome): Promise<void>;
}
/** Rows older than this are removed as new ones are written. */
export const AGENT_CHANGE_DAYS = 90;
/** And only a member's newest rows are kept, so the record stays bounded. */
export const AGENT_CHANGES_KEPT = 5000;

const BEGIN = `INSERT INTO agent_change_events(id,principal_id,key_id,key_name,tool)
 SELECT $1,p.id,k.id,k.name,$3 FROM agent_keys k,principals p
 WHERE k.id=$2 AND k.can_change AND ${WORKING_KEY}
 RETURNING principal_id AS "memberId"`;
// One statement: both rows are written, or neither is.
const BEGIN_ADMINISTRATOR = `WITH ok AS (
   SELECT p.id AS member,k.id AS key,k.name,
     (SELECT g.staff_id ${LIVE_ALLOWANCE("p.id")} AND g.can_change) AS staff
   FROM agent_keys k,principals p
   WHERE k.id=$2 AND k.can_change AND ${WORKING_KEY}),
 own AS (INSERT INTO agent_change_events(id,principal_id,key_id,key_name,tool)
   SELECT $1,member,key,name,$3 FROM ok WHERE staff IS NOT NULL),
 listed AS (INSERT INTO agent_administrator_change_events(change_id,actor_id,tool)
   SELECT $1,staff,$3 FROM ok WHERE staff IS NOT NULL)
 SELECT member AS "memberId" FROM ok WHERE staff IS NOT NULL`;
const PRUNE = `DELETE FROM agent_change_events e
 WHERE e.principal_id=$1 AND (e.occurred_at<clock_timestamp()-make_interval(days=>$2)
   OR e.id IN (SELECT o.id FROM agent_change_events o WHERE o.principal_id=$1
     ORDER BY o.occurred_at DESC,o.id DESC OFFSET $3))`;
const FINISH = `WITH listed AS (UPDATE agent_administrator_change_events SET outcome=$2
   WHERE change_id=$1 AND outcome='started')
 UPDATE agent_change_events SET outcome=$2
 WHERE id=$1 AND outcome='started'`;

export function agentChangeLog(pool: Pool): AgentChanges {
  const begin = async (sql: string, keyId: string, tool: string) => {
    const id = randomUUID();
    let memberId: string | undefined;
    try {
      memberId = (
        await pool.query<{ memberId: string }>(sql, [id, keyId, tool])
      ).rows[0]?.memberId;
    } catch {
      return { kind: "unavailable" as const };
    }
    if (!memberId) return { kind: "denied" as const };
    // Tidying up never decides whether the change may go ahead.
    await pool
      .query(PRUNE, [memberId, AGENT_CHANGE_DAYS, AGENT_CHANGES_KEPT])
      .catch(() => {});
    return { kind: "ready" as const, id };
  };
  return {
    begin: (keyId, tool) => begin(BEGIN, keyId, tool),
    beginAdministrator: (keyId, tool) =>
      begin(BEGIN_ADMINISTRATOR, keyId, tool),
    async finish(id, outcome) {
      await pool.query(FINISH, [id, outcome]).catch(() => {});
    },
  };
}
