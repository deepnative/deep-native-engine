import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { WORKING_KEY } from "./agent-keys.ts";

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
const PRUNE = `DELETE FROM agent_change_events e
 WHERE e.principal_id=$1 AND (e.occurred_at<clock_timestamp()-make_interval(days=>$2)
   OR e.id IN (SELECT o.id FROM agent_change_events o WHERE o.principal_id=$1
     ORDER BY o.occurred_at DESC,o.id DESC OFFSET $3))`;
const FINISH = `UPDATE agent_change_events SET outcome=$2
 WHERE id=$1 AND outcome='started'`;

export function agentChangeLog(pool: Pool): AgentChanges {
  return {
    async begin(keyId, tool) {
      const id = randomUUID();
      let memberId: string | undefined;
      try {
        memberId = (
          await pool.query<{ memberId: string }>(BEGIN, [id, keyId, tool])
        ).rows[0]?.memberId;
      } catch {
        return { kind: "unavailable" };
      }
      if (!memberId) return { kind: "denied" };
      // Tidying up never decides whether the change may go ahead.
      await pool
        .query(PRUNE, [memberId, AGENT_CHANGE_DAYS, AGENT_CHANGES_KEPT])
        .catch(() => {});
      return { kind: "ready", id };
    },
    async finish(id, outcome) {
      await pool.query(FINISH, [id, outcome]).catch(() => {});
    },
  };
}
