import express, { type ErrorRequestHandler, type Express } from "express";
import type { AgentKeys } from "./agent-keys.ts";
import { answer, parseFailure } from "./mcp-protocol.ts";
import { studentServer, type McpStores } from "./mcp-tools.ts";

export const MCP_PATH = "/mcp";
export const MCP_BODY_LIMIT = "64kb";
/** Calls one key may make in a minute. */
export const MCP_CALLS_PER_MINUTE = 120;
const WINDOW_MS = 60_000;

/** A fixed one-minute window per key, kept in this process. */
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
  },
) {
  const admitted = callLimiter(options.callsPerMinute ?? MCP_CALLS_PER_MINUTE);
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
    const opened = await options.keys.open(presented?.[1]);
    if (opened.kind !== "ready") {
      // One answer for a missing, malformed, unknown, expired or revoked key.
      if (opened.kind === "denied") res.set("WWW-Authenticate", "Bearer");
      res.status(opened.kind === "denied" ? 401 : 503).json({
        error: opened.kind === "denied" ? "unauthorized" : "unavailable",
      });
      return;
    }
    const wait = admitted(opened.keyId);
    if (wait) {
      res
        .status(429)
        .set("Retry-After", String(wait))
        .json({ error: "too-many-requests", retryAfterSeconds: wait });
      return;
    }
    res.locals.mcpToken = opened.token;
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
    const reply = await answer(
      message,
      {
        version: req.get("mcp-protocol-version"),
        method: req.get("mcp-method"),
        name: req.get("mcp-name"),
      },
      studentServer(options.stores, res.locals.mcpToken as string),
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
