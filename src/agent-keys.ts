import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { cookieHash, forget, remember } from "./member-sessions.ts";
import { hash } from "./store.ts";

/**
 * #916: agent keys for the MCP endpoint (owner decisions on #915).
 *
 * A key is `dne_agent_` plus 64 hex characters. A session cookie is exactly
 * 64 hex characters, so a key can never be sent as one. Only the key's
 * SHA-256 is stored.
 *
 * Every store finds a member from a 64-hex session value through the
 * in-process map in member-sessions.ts. `open` checks the key, then lets the
 * stores find the key's owner under a value made from the key's fingerprint
 * and a secret that exists only in this process. That value is never sent
 * anywhere and cannot be worked out from the key, so it cannot be replayed
 * as a cookie, and the stores keep every check they already make.
 */
export const AGENT_KEY_PREFIX = "dne_agent_";
export const AGENT_KEY_DAYS = 30;
export const AGENT_KEY_LIMIT = 5;
export const AGENT_KEY_NAME_LENGTH = 60;
/** Ended keys still listed; older ones are removed when a key is created. */
export const AGENT_KEY_ENDED_KEPT = 15;
const KEY = /^dne_agent_[a-f0-9]{64}$/;
const TOKEN = /^[a-f0-9]{64}$/;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface AgentKeyEntry {
  id: string;
  name: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  current: boolean;
}
export type AgentKeyList =
  | { kind: "ready"; value: AgentKeyEntry[] }
  | { kind: "denied" | "unavailable" };
export type AgentKeyCreated =
  | { kind: "ready"; key: string; entry: AgentKeyEntry }
  | { kind: "denied" | "invalid" | "limit" | "unavailable" };
export type AgentKeyChange = {
  kind: "ready" | "denied" | "invalid" | "unavailable";
};
export type AgentKeyOpened =
  | { kind: "ready"; token: string; keyId: string }
  | { kind: "denied" | "unavailable" };
export interface AgentKeys {
  /** The signed-in member's own keys, newest first. Never the key itself. */
  list(memberToken: string): Promise<AgentKeyList>;
  create(memberToken: string, name: unknown): Promise<AgentKeyCreated>;
  revoke(memberToken: string, id: unknown): Promise<AgentKeyChange>;
  /** Check a presented key and return the value the stores find its owner by. */
  open(presented: unknown): Promise<AgentKeyOpened>;
}

/** One line, trimmed, 1 to 60 characters, no control characters. */
export function agentKeyName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 1 &&
    name.length <= AGENT_KEY_NAME_LENGTH &&
    !/\p{Cc}/u.test(name)
    ? name
    : null;
}

const MEMBER = `SELECT p.id FROM principals p
 JOIN workspaces w ON w.owner_principal_id=p.id AND w.deleting_at IS NULL
 WHERE p.token_hash=$1 AND p.kind='member' AND p.revoked_at IS NULL
   AND p.expires_at>clock_timestamp() LIMIT 1 FOR UPDATE OF w`;
const COLUMNS = `k.id,k.name,k.created_at AS "createdAt",k.expires_at AS "expiresAt",
   k.revoked_at AS "revokedAt",k.last_used_at AS "lastUsedAt",
   (k.revoked_at IS NULL AND k.expires_at>clock_timestamp()) AS current`;
// Working keys first, so one can always be seen and revoked.
const LIST = `SELECT ${COLUMNS} FROM agent_keys k WHERE k.principal_id=$1
 ORDER BY current DESC,k.created_at DESC,k.id DESC LIMIT ${AGENT_KEY_LIMIT + AGENT_KEY_ENDED_KEPT}`;
const CURRENT = `SELECT count(*)::integer AS current FROM agent_keys k
 WHERE k.principal_id=$1 AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp()`;
const CREATE = `WITH k AS (
   INSERT INTO agent_keys(id,principal_id,name,key_hash,account_hash,created_at,expires_at)
   SELECT $2,p.id,$3,$4,p.token_hash,t.now,t.now+make_interval(days=>$5)
   FROM principals p,(SELECT clock_timestamp() AS now) t WHERE p.id=$1 RETURNING *)
 SELECT ${COLUMNS} FROM k`;
// Only the newest ended keys are kept, so the list stays whole and bounded.
const PRUNE = `DELETE FROM agent_keys WHERE id IN (
   SELECT k.id FROM agent_keys k WHERE k.principal_id=$1
     AND (k.revoked_at IS NOT NULL OR k.expires_at<=clock_timestamp())
   ORDER BY k.created_at DESC,k.id DESC OFFSET $2)`;
const REVOKE = `UPDATE agent_keys SET revoked_at=clock_timestamp()
 WHERE id=$2 AND principal_id=$1 AND revoked_at IS NULL RETURNING key_hash`;
// The owner must still be a live member with a workspace that isn't being
// deleted, and still signed in: a key never outlasts the member's sign-in.
// Once their browsers have their own sessions (#695) that means at least one
// live session. Before that the one browser holds the account value itself,
// and signing out replaces it, so the key must have been made under the
// value the account still has.
const OPEN = `UPDATE agent_keys k SET last_used_at=clock_timestamp()
 FROM principals p
 WHERE k.key_hash=$1 AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp()
   AND p.id=k.principal_id AND p.kind='member' AND p.revoked_at IS NULL
   AND p.expires_at>clock_timestamp()
   AND EXISTS(SELECT 1 FROM workspaces w WHERE w.owner_principal_id=p.id AND w.deleting_at IS NULL)
   AND CASE WHEN p.separate_sessions
     THEN EXISTS(SELECT 1 FROM member_sessions s
       WHERE s.principal_id=p.id AND s.expires_at>clock_timestamp())
     ELSE k.account_hash=p.token_hash END
 RETURNING k.id,p.token_hash AS account`;

class Denied extends Error {}

async function withMember<T extends { kind: string }>(
  pool: Pool,
  memberToken: string,
  work: (client: PoolClient, memberId: string) => Promise<T>,
): Promise<T | { kind: "denied" } | { kind: "unavailable" }> {
  if (typeof memberToken !== "string" || !TOKEN.test(memberToken))
    return { kind: "denied" };
  let client: PoolClient | undefined, failure: Error | undefined;
  let result: T | { kind: "denied" } | { kind: "unavailable" };
  let committed = false;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout='5s'");
    await client.query("SET LOCAL lock_timeout='5s'");
    const member = (
      await client.query<{ id: string }>(MEMBER, [hash(memberToken)])
    ).rows[0];
    if (!member) throw new Denied();
    result = await work(client, member.id);
    await client.query("COMMIT");
    committed = true;
  } catch (error) {
    result = { kind: error instanceof Denied ? "denied" : "unavailable" };
  }
  if (client) {
    if (!committed) {
      try {
        await client.query("ROLLBACK");
      } catch {
        failure = new Error("Agent key rollback failed");
      }
    }
    client.release(failure);
  }
  return result;
}

export function agentKeyStore(
  pool: Pool,
  secret: Buffer = randomBytes(32),
): AgentKeys {
  /** What the stores find this key's owner by; see the note at the top. */
  const storeToken = (keyHash: string) =>
    createHmac("sha256", secret).update(keyHash).digest("hex");
  return {
    list: (memberToken) =>
      withMember(pool, memberToken, async (client, memberId) => ({
        kind: "ready" as const,
        value: (await client.query<AgentKeyEntry>(LIST, [memberId])).rows,
      })),
    async create(memberToken, value) {
      const name = agentKeyName(value);
      if (!name) return { kind: "invalid" };
      const key = AGENT_KEY_PREFIX + randomBytes(32).toString("hex");
      return withMember(pool, memberToken, async (client, memberId) => {
        // The workspace row is locked, so two forms can't both pass the count.
        const { current } = (
          await client.query<{ current: number }>(CURRENT, [memberId])
        ).rows[0]!;
        if (current >= AGENT_KEY_LIMIT) return { kind: "limit" as const };
        const entry = (
          await client.query<AgentKeyEntry>(CREATE, [
            memberId,
            randomUUID(),
            name,
            cookieHash(key),
            AGENT_KEY_DAYS,
          ])
        ).rows[0]!;
        await client.query(PRUNE, [memberId, AGENT_KEY_ENDED_KEPT]);
        return { kind: "ready" as const, key, entry };
      });
    },
    async revoke(memberToken, id) {
      if (typeof id !== "string" || !UUID.test(id)) return { kind: "invalid" };
      return withMember(pool, memberToken, async (client, memberId) => {
        const revoked = (
          await client.query<{ key_hash: string }>(REVOKE, [memberId, id])
        ).rows[0];
        // An already revoked key, or someone else's, changes nothing.
        if (revoked) forget(cookieHash(storeToken(revoked.key_hash)));
        return { kind: "ready" as const };
      });
    },
    async open(presented) {
      if (typeof presented !== "string" || !KEY.test(presented))
        return { kind: "denied" };
      const keyHash = cookieHash(presented),
        token = storeToken(keyHash),
        browser = cookieHash(token);
      try {
        const row = (
          await pool.query<{ id: string; account: string }>(OPEN, [keyHash])
        ).rows[0];
        if (!row) {
          forget(browser);
          return { kind: "denied" };
        }
        remember([[browser, row.account]]);
        return { kind: "ready", token, keyId: row.id };
      } catch {
        forget(browser);
        return { kind: "unavailable" };
      }
    },
  };
}
