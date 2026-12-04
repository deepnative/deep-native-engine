import { createHash } from "node:crypto";
import express, { type ErrorRequestHandler, type Express } from "express";
import type { AgentChanges } from "./agent-changes.ts";
import { agentKeyShaped, type AgentKeys } from "./agent-keys.ts";
import { confirmations, type Confirmations } from "./mcp-confirmations.ts";
import { answer, parseFailure } from "./mcp-protocol.ts";
import { agentServer } from "./mcp-admin-tools.ts";
import { ADMIN_CHANGES_ENDED } from "./mcp-admin-write-tools.ts";
import type { McpStores } from "./mcp-tools.ts";
import { visitorAddress } from "./visitor-address.ts";

export const MCP_PATH = "/mcp";
export const MCP_BODY_LIMIT = "64kb";
/** Calls one key may make in a minute. */
export const MCP_CALLS_PER_MINUTE = 120;
/** #929: changes one key may make in a minute. */
export const MCP_CHANGES_PER_MINUTE = 30;
/** #920: refused keys one address may present in a minute. */
export const MCP_REFUSALS_PER_MINUTE = 30;
const WINDOW_MS = 60_000;
const ADDRESSES = 10_000;
const GOOD_MS = 10 * 60_000;

/** A fixed one-minute window per key, kept in this process. */
/** The same codes, held apart for one allowance of administrator tools. */
const within = (held: Confirmations, allowance: string): Confirmations => {
  const owner = (keyId: string) => `${keyId}@${allowance}`;
  return {
    issue: (keyId, tool, args, bound) =>
      held.issue(owner(keyId), tool, args, bound),
    holds: (keyId, tool, args, code) =>
      held.holds(owner(keyId), tool, args, code),
    redeem: (keyId, tool, args, code) =>
      held.redeem(owner(keyId), tool, args, code),
  };
};

export function callLimiter(limit: number, now: () => number = Date.now) {
  const windows = new Map<string, { started: number; calls: number }>();
  /** Seconds to wait, or 0 when this call is admitted. */
  return (keyId: string) => {
    const at = now();
    for (const [id, window] of windows)
      if (at - window.started >= WINDOW_MS) windows.delete(id);
    const window = windows.get(keyId) ?? { started: at, calls: 0 };
    windows.set(keyId, window);
    window.calls += 1;
    return window.calls > limit
      ? Math.ceil((window.started + WINDOW_MS - at) / 1000)
      : 0;
  };
}

/**
 * #920 MCPADM-05: once an address has presented `limit` refused, well-formed
 * keys in a minute, it is answered before the database until the minute
 * passes. A key that opened in the last ten minutes is still let through, so
 * the limit protects the database and never a neighbour's working agent.
 */
export function refusalLimiter(limit: number, now: () => number = Date.now) {
  const windows = new Map<string, { started: number; refusals: number }>();
  // Fingerprints of keys that opened lately: someone else's refused keys from
  // a shared address must not lock a working agent out.
  const good = new Map<string, number>();
  const live = (address: string) => {
    const window = windows.get(address);
    if (window && now() - window.started < WINDOW_MS) return window;
    windows.delete(address);
    return undefined;
  };
  return {
    /** Seconds to wait, or 0 when this address may present a key. */
    blocked(address: string) {
      const window = live(address);
      return window && window.refusals >= limit
        ? Math.ceil((window.started + WINDOW_MS - now()) / 1000)
        : 0;
    },
    /** A key that just opened is let through a block on its address. */
    known(fingerprint: string) {
      const at = good.get(fingerprint);
      return at !== undefined && now() - at < GOOD_MS;
    },
    opened(fingerprint: string) {
      good.delete(fingerprint);
      good.set(fingerprint, now());
      if (good.size > ADDRESSES) good.delete(good.keys().next().value!);
    },
    refused(address: string) {
      const window = live(address) ?? { started: now(), refusals: 0 };
      window.refusals += 1;
      windows.set(address, window);
      if (windows.size > ADDRESSES)
        windows.delete(windows.keys().next().value!);
    },
  };
}

/**
 * #916: the MCP endpoint. It is mounted before cookies are parsed and before
 * the form checks, and reads only the Authorization header: a browser's
 * session cookie is never a credential here, and a key is never one
 * anywhere else. A request that names another site as its Origin is refused
 * before the key is looked at.
 */
export function mountMcp(
  app: Express,
  options: {
    keys: AgentKeys;
    origin: string;
    stores: McpStores;
    callsPerMinute?: number;
    refusalsPerMinute?: number;
    /** #929: the record of changes; without it no key can change anything. */
    changes?: AgentChanges;
    changesPerMinute?: number;
  },
) {
  const held = confirmations(),
    slowedChange = callLimiter(
      options.changesPerMinute ?? MCP_CHANGES_PER_MINUTE,
    );
  const admitted = callLimiter(options.callsPerMinute ?? MCP_CALLS_PER_MINUTE);
  const refusals = refusalLimiter(
    options.refusalsPerMinute ?? MCP_REFUSALS_PER_MINUTE,
  );
  const slowed = (res: express.Response, wait: number) =>
    res
      .status(429)
      .set("Retry-After", String(wait))
      .json({ error: "too-many-requests", retryAfterSeconds: wait });
  app.all(MCP_PATH, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res
        .status(405)
        .set("Allow", "POST")
        .json({ error: "method-not-allowed" });
      return;
    }
    const origin = req.get("origin");
    if (origin !== undefined && origin !== options.origin) {
      res.status(403).json({ error: "forbidden-origin" });
      return;
    }
    next();
  });
  app.post(MCP_PATH, async (req, res, next) => {
    const presented = /^Bearer (\S+)$/.exec(req.get("authorization") ?? "");
    const address = visitorAddress(
      req.socket.remoteAddress,
      req.get("x-forwarded-for"),
    ).key;
    const fingerprint = createHash("sha256")
      .update(presented?.[1] ?? "")
      .digest("hex");
    const blocked = refusals.blocked(address);
    if (blocked && !refusals.known(fingerprint)) {
      slowed(res, blocked);
      return;
    }
    const opened = await options.keys.open(presented?.[1]);
    if (opened.kind !== "ready") {
      // A value that isn't shaped like a key cost no database read.
      if (opened.kind === "denied" && agentKeyShaped(presented?.[1]))
        refusals.refused(address);
      // One answer for a missing, malformed, unknown, expired or revoked key.
      if (opened.kind === "denied") res.set("WWW-Authenticate", "Bearer");
      res.status(opened.kind === "denied" ? 401 : 503).json({
        error: opened.kind === "denied" ? "unauthorized" : "unavailable",
      });
      return;
    }
    refusals.opened(fingerprint);
    const wait = admitted(opened.keyId);
    if (wait) {
      slowed(res, wait);
      return;
    }
    res.locals.mcpToken = opened.token;
    res.locals.mcpKeyId = opened.keyId;
    res.locals.mcpAdministrator = opened.administratorToken;
    // #929: only a key its owner made able to make changes gets write tools.
    res.locals.mcpChanges = opened.canChange ? opened.keyId : undefined;
    // #932: and administrator write tools only while its allowance says so.
    res.locals.mcpAdministratorChanges = opened.administratorChanges;
    res.locals.mcpAdministratorSince = opened.administratorSince;
    next();
  });
  app.post(MCP_PATH, express.raw({ type: () => true, limit: MCP_BODY_LIMIT }));
  app.post(MCP_PATH, async (req, res) => {
    let message: unknown;
    try {
      message = JSON.parse((req.body as Buffer).toString("utf8"));
    } catch {
      const refusal = parseFailure();
      res.status(refusal.status).json(refusal.body);
      return;
    }
    const changes = options.changes,
      keyId = res.locals.mcpChanges as string | undefined;
    const reply = await answer(
      message,
      {
        version: req.get("mcp-protocol-version"),
        method: req.get("mcp-method"),
        name: req.get("mcp-name"),
      },
      agentServer(
        options.stores,
        {
          ...options.stores.admin,
          // #949: a key can end its own allowance, and only its own.
          allowance: {
            end: () =>
              options.keys.endAdministrator(
                res.locals.mcpToken as string,
                res.locals.mcpKeyId as string,
              ),
          },
        },
        res.locals.mcpToken as string,
        res.locals.mcpAdministrator as string | undefined,
        changes && keyId
          ? {
              keyId,
              log: changes,
              confirmations: held,
              slowed: slowedChange,
            }
          : undefined,
        changes && keyId && res.locals.mcpAdministratorChanges === true
          ? {
              // The invoice email links to this site, as the page's does.
              stores: {
                ...options.stores.adminChanges,
                origin: options.origin,
              },
              context: {
                keyId,
                // The record is written only under the live allowance.
                log: {
                  begin: changes.beginAdministrator,
                  beginAdministrator: changes.beginAdministrator,
                  finish: changes.finish,
                },
                // A code belongs to the allowance it was given under: ending
                // administrator tools and allowing again starts afresh.
                confirmations: within(
                  held,
                  res.locals.mcpAdministratorSince as string,
                ),
                slowed: slowedChange,
                denied: ADMIN_CHANGES_ENDED,
              },
            }
          : undefined,
      ),
    );
    if (reply.body) res.status(reply.status).json(reply.body);
    else res.status(reply.status).end();
  });
  // A body over the limit, or one that couldn't be read.
  const unreadable: ErrorRequestHandler = (error, _req, res, _next) => {
    const tooLarge = (error as { status?: number }).status === 413;
    res
      .status(tooLarge ? 413 : 400)
      .json({ error: tooLarge ? "too-large" : "invalid" });
  };
  app.use(MCP_PATH, unreadable);
}
