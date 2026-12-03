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
/** Whether a presented value has the shape of a key at all. */
export const agentKeyShaped = (value: unknown): value is string =>
  typeof value === "string" && KEY.test(value);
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
  /** #920: administrator tools are allowed for this key until then. */
  administratorUntil: Date | null;
  /** #929: its owner chose, as it was created, that it can make changes. */
  canChange: boolean;
  /** #932: the allowance also lets it make administrator changes. */
  administratorChanges: boolean;
}
/** #929: one change an agent's key was used to make, as its owner reads it. */
export interface AgentChangeEntry {
  keyName: string;
  tool: string;
  outcome: "started" | "changed" | "refused" | "uncertain";
  occurredAt: Date;
}
/** #929: how many of the latest changes Agent access lists. */
export const AGENT_CHANGES_LISTED = 20;
export type AgentKeyList =
  | {
      kind: "ready";
      value: AgentKeyEntry[];
      /** #920: when this browser's administrator session ends, if it has one. */
      administration: Date | null;
      /** #929: the latest changes this member's agents made, newest first. */
      changes: AgentChangeEntry[];
    }
  | { kind: "denied" | "unavailable" };
export type AgentKeyCreated =
  | { kind: "ready"; key: string; entry: AgentKeyEntry }
  | { kind: "denied" | "invalid" | "limit" | "unavailable" };
export type AgentKeyChange = {
  kind: "ready" | "denied" | "invalid" | "unavailable";
};
/** #920: `no-administration` means this browser has no administrator session. */
export type AgentKeyAllowed = {
  kind:
    | "ready"
    | "denied"
    | "invalid"
    | "not-found"
    | "no-administration"
    | "unavailable";
};
export type AgentKeyOpened =
  | {
      kind: "ready";
      token: string;
      keyId: string;
      /** #920: what the stores find the administrator session by, if allowed. */
      administratorToken?: string;
      /** #929: whether its owner made it a key that can make changes. */
      canChange: boolean;
      /** #932: whether the live allowance includes administrator changes. */
      administratorChanges?: boolean;
      /** #932: which allowance this is; allowing again starts another. */
      administratorSince?: string;
    }
  | { kind: "denied" | "unavailable" };
export interface AgentKeys {
  /** The signed-in member's own keys, newest first. Never the key itself. */
  list(memberToken: string, staffCredential?: string): Promise<AgentKeyList>;
  /**
   * #929: `canChange` makes a key that can also make changes. Only this
   * form decides that; nothing changes it afterwards and no tool can.
   */
  create(
    memberToken: string,
    name: unknown,
    canChange?: boolean,
  ): Promise<AgentKeyCreated>;
  revoke(memberToken: string, id: unknown): Promise<AgentKeyChange>;
  /**
   * #920: let one of the member's working keys use administrator tools for as
   * long as the administrator session in this browser lasts. Only a browser
   * request can call this; no tool does. #932: `changes` also lets the key
   * make administrator changes, and only for a key that can make changes.
   */
  allowAdministrator(
    memberToken: string,
    staffCredential: string,
    id: unknown,
    changes?: boolean,
  ): Promise<AgentKeyAllowed>;
  endAdministrator(memberToken: string, id: unknown): Promise<AgentKeyChange>;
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

// The member is locked before their workspace, the order every other
// transaction on the account uses (see migration 130).
const MEMBER = `SELECT p.id FROM principals p
 WHERE p.token_hash=$1 AND p.kind='member' AND p.revoked_at IS NULL
   AND p.expires_at>clock_timestamp() LIMIT 1 FOR SHARE`;
const WORKSPACE = `SELECT 1 FROM workspaces w
 WHERE w.owner_principal_id=$1 AND w.deleting_at IS NULL FOR UPDATE`;
/**
 * #920: the allowance `g` of key `k`, while the administrator session it
 * points at is live under the fence every administrator page reads: the
 * Admin role, the member's sign-in in that browser, and the session itself.
 * `member` is the SQL for the key owner's id.
 */
export const LIVE_ALLOWANCE = (member: string) =>
  `FROM agent_key_administration g
     JOIN administrator_sessions a ON a.staff_id=g.staff_id
       AND a.member_id=${member}
       AND a.revoked_at IS NULL AND a.expires_at>clock_timestamp()
     JOIN principals s ON s.id=g.staff_id AND s.kind='staff'
       AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
    WHERE g.key_id=k.id AND g.ended_at IS NULL
      AND EXISTS(SELECT 1 FROM authorized_staff_profiles f
       WHERE f.principal_id=s.id AND f.role='platform_admin')`;
const LISTED_ALLOWANCE = `${LIVE_ALLOWANCE("k.principal_id")}
      AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp()`;
const COLUMNS = `k.id,k.name,k.created_at AS "createdAt",k.expires_at AS "expiresAt",
   k.revoked_at AS "revokedAt",k.last_used_at AS "lastUsedAt",
   k.can_change AS "canChange",
   (k.revoked_at IS NULL AND k.expires_at>clock_timestamp()) AS current,
   (SELECT LEAST(a.expires_at,s.expires_at) ${LISTED_ALLOWANCE}) AS "administratorUntil",
   COALESCE((SELECT g.can_change AND k.can_change ${LISTED_ALLOWANCE}),false) AS "administratorChanges"`;
// Working keys first, so one can always be seen and revoked.
const LIST = `SELECT ${COLUMNS} FROM agent_keys k WHERE k.principal_id=$1
 ORDER BY current DESC,k.created_at DESC,k.id DESC LIMIT ${AGENT_KEY_LIMIT + AGENT_KEY_ENDED_KEPT}`;
const CURRENT = `SELECT count(*)::integer AS current FROM agent_keys k
 WHERE k.principal_id=$1 AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp()`;
const CREATE = `WITH k AS (
   INSERT INTO agent_keys(id,principal_id,name,key_hash,account_hash,created_at,expires_at,can_change)
   SELECT $2,p.id,$3,$4,p.token_hash,t.now,t.now+make_interval(days=>$5),$6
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
/** Key `k` works and its owner `p` is still a signed-in member. */
export const WORKING_KEY = `k.revoked_at IS NULL AND k.expires_at>clock_timestamp()
   AND p.id=k.principal_id AND p.kind='member' AND p.revoked_at IS NULL
   AND p.expires_at>clock_timestamp()
   AND EXISTS(SELECT 1 FROM workspaces w WHERE w.owner_principal_id=p.id AND w.deleting_at IS NULL)
   AND CASE WHEN p.separate_sessions
     THEN EXISTS(SELECT 1 FROM member_sessions s
       WHERE s.principal_id=p.id AND s.expires_at>clock_timestamp())
     ELSE k.account_hash=p.token_hash END`;
const OPEN = `UPDATE agent_keys k SET last_used_at=clock_timestamp()
 FROM principals p
 WHERE k.key_hash=$1 AND ${WORKING_KEY}
 RETURNING k.id,p.token_hash AS account,k.can_change AS "canChange",
   (SELECT s.token_hash ${LIVE_ALLOWANCE("p.id")}) AS administrator,
   (SELECT g.can_change ${LIVE_ALLOWANCE("p.id")}) AS "administratorChanges",
   (SELECT g.allowed_at ${LIVE_ALLOWANCE("p.id")}) AS "administratorSince"`;
// #920: the administrator session this browser holds for this member. The
// same fence every administrator page reads decides whether it still counts.
const ADMINISTRATION = `SELECT a.staff_id AS "staffId",LEAST(a.expires_at,s.expires_at) AS until
 FROM administrator_sessions a
 JOIN principals s ON s.id=a.staff_id AND s.kind='staff' AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp()
 JOIN authorized_staff_profiles f ON f.principal_id=s.id AND f.role='platform_admin'
 WHERE s.token_hash=$1 AND a.member_id=$2 AND a.member_token_hash=$3
   AND a.revoked_at IS NULL AND a.expires_at>clock_timestamp()`;
const WORKING = `SELECT k.can_change AS "canChange" FROM agent_keys k WHERE k.id=$1 AND k.principal_id=$2
   AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp() FOR UPDATE`;
const ALLOW = `INSERT INTO agent_key_administration(key_id,staff_id,can_change) VALUES($1,$2,$3)
 ON CONFLICT(key_id) DO UPDATE SET staff_id=excluded.staff_id,
   allowed_at=clock_timestamp(),ended_at=NULL,can_change=excluded.can_change`;
const END = `UPDATE agent_key_administration g SET ended_at=clock_timestamp()
 FROM agent_keys k WHERE g.key_id=$1 AND k.id=g.key_id AND k.principal_id=$2
   AND g.ended_at IS NULL
 RETURNING g.staff_id AS "staffId",k.key_hash AS "keyHash"`;
// #929: what the owner reads on Agent access; the rows go with the account.
const CHANGES = `SELECT e.key_name AS "keyName",e.tool,e.outcome,e.occurred_at AS "occurredAt"
 FROM agent_change_events e WHERE e.principal_id=$1
 ORDER BY e.occurred_at DESC,e.id DESC LIMIT ${AGENT_CHANGES_LISTED}`;
// Kept after the account is deleted, so it never holds the key's name.
const EVENT = `INSERT INTO agent_key_administration_events(actor_id,action,until,changes)
 VALUES($1,$2,$3,$4)`;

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
    if (!(await client.query(WORKSPACE, [member.id])).rows.length)
      throw new Denied();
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
  /** The same for the administrator session an allowed key may use (#920). */
  const administratorToken = (keyHash: string) =>
    createHmac("sha256", secret)
      .update(`administrator:${keyHash}`)
      .digest("hex");
  const administration = async (
    client: PoolClient,
    memberToken: string,
    memberId: string,
    staffCredential: string | undefined,
  ) =>
    typeof staffCredential === "string" && TOKEN.test(staffCredential)
      ? (
          await client.query<{ staffId: string; until: Date }>(ADMINISTRATION, [
            hash(staffCredential),
            memberId,
            cookieHash(memberToken),
          ])
        ).rows[0]
      : undefined;
  return {
    list: (memberToken, staffCredential) =>
      withMember(pool, memberToken, async (client, memberId) => ({
        kind: "ready" as const,
        value: (await client.query<AgentKeyEntry>(LIST, [memberId])).rows,
        administration:
          (await administration(client, memberToken, memberId, staffCredential))
            ?.until ?? null,
        changes: (await client.query<AgentChangeEntry>(CHANGES, [memberId]))
          .rows,
      })),
    async allowAdministrator(
      memberToken,
      staffCredential,
      id,
      changes = false,
    ) {
      if (typeof id !== "string" || !UUID.test(id)) return { kind: "invalid" };
      if (!TOKEN.test(staffCredential)) return { kind: "no-administration" };
      return withMember(pool, memberToken, async (client, memberId) => {
        const session = await administration(
          client,
          memberToken,
          memberId,
          staffCredential,
        );
        if (!session) return { kind: "no-administration" as const };
        const key = (
          await client.query<{ canChange: boolean }>(WORKING, [id, memberId])
        ).rows[0];
        if (!key) return { kind: "not-found" as const };
        // #932 MCPADMW-02: a key made read-only never makes changes.
        if (changes && !key.canChange) return { kind: "invalid" as const };
        await client.query(ALLOW, [id, session.staffId, changes === true]);
        await client.query(EVENT, [
          session.staffId,
          "allowed",
          session.until,
          changes === true,
        ]);
        return { kind: "ready" as const };
      });
    },
    async endAdministrator(memberToken, id) {
      if (typeof id !== "string" || !UUID.test(id)) return { kind: "invalid" };
      return withMember(pool, memberToken, async (client, memberId) => {
        const ended = (
          await client.query<{
            staffId: string;
            keyHash: string;
          }>(END, [id, memberId])
        ).rows[0];
        // Already ended, or someone else's key: nothing changes.
        if (ended) {
          await client.query(EVENT, [ended.staffId, "ended", null, false]);
          forget(cookieHash(administratorToken(ended.keyHash)));
        }
        return { kind: "ready" as const };
      });
    },
    async create(memberToken, value, canChange = false) {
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
            canChange === true,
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
        if (revoked) {
          // #920: a revoked key's allowance is ended and recorded with it.
          const ended = (
            await client.query<{ staffId: string }>(END, [id, memberId])
          ).rows[0];
          if (ended)
            await client.query(EVENT, [ended.staffId, "ended", null, false]);
          forget(cookieHash(storeToken(revoked.key_hash)));
          forget(cookieHash(administratorToken(revoked.key_hash)));
        }
        return { kind: "ready" as const };
      });
    },
    async open(presented) {
      if (!agentKeyShaped(presented)) return { kind: "denied" };
      const keyHash = cookieHash(presented),
        token = storeToken(keyHash),
        browser = cookieHash(token),
        administrator = administratorToken(keyHash),
        staffBrowser = cookieHash(administrator);
      try {
        const row = (
          await pool.query<{
            id: string;
            account: string;
            administrator?: string | null;
            canChange?: boolean;
            administratorChanges?: boolean | null;
            administratorSince?: Date | null;
          }>(OPEN, [keyHash])
        ).rows[0];
        if (!row) {
          forget(browser);
          forget(staffBrowser);
          return { kind: "denied" };
        }
        remember([[browser, row.account]]);
        // #920: only a live allowance lets the stores find the administrator
        // session, and each store still checks that session itself.
        if (!row.administrator) {
          forget(staffBrowser);
          return {
            kind: "ready",
            token,
            keyId: row.id,
            canChange: row.canChange === true,
          };
        }
        remember([[staffBrowser, row.administrator]]);
        return {
          kind: "ready",
          token,
          keyId: row.id,
          administratorToken: administrator,
          canChange: row.canChange === true,
          // #932: both the key and this allowance must say so.
          administratorChanges:
            row.canChange === true && row.administratorChanges === true,
          administratorSince: String(row.administratorSince?.valueOf()),
        };
      } catch {
        forget(browser);
        forget(staffBrowser);
        return { kind: "unavailable" };
      }
    },
  };
}
