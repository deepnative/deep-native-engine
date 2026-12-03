import type { Express, Request, Response } from "express";
import type { AgentKeyEntry, AgentKeys } from "./agent-keys.ts";
import {
  AGENT_KEYS_PATH,
  agentKeysPage,
  agentKeysRefusal,
} from "./agent-key-views.ts";
import { staffCookie, staffCredential } from "./staff-entry-selection.ts";

/** #920: this browser's administrator credential, or nothing. */
function administrator(req: Request) {
  const cookie = staffCookie(req.headers.cookie);
  return cookie.kind === "value" && staffCredential(cookie.value)
    ? cookie.value
    : undefined;
}

/** Only the named form fields, as strings, and no query. */
function fields(req: Request, allowed: string[]) {
  const body: unknown = req.body;
  return (
    !Object.keys(req.query).length &&
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    Object.entries(body).every(
      ([key, value]) =>
        (key === "csrf" || allowed.includes(key)) && typeof value === "string",
    )
  );
}
function send(res: Response, [status, html]: [number, string]) {
  return res.status(status).send(html);
}

/**
 * #916 MCP-07: Agent access on My account. These are ordinary member pages:
 * the application's sign-in, same-origin and CSRF checks run before them.
 * Absent unless agent keys are configured.
 */
export function mountAgentKeys(
  app: Express,
  keys: AgentKeys | undefined,
  /** Read per request: runtime fills the bound origin after listen. */
  site: { origin: string },
) {
  if (!keys) return;
  const token = (res: Response) => res.locals.token as string;
  const show = async (
    req: Request,
    res: Response,
    status = 200,
    fresh?: { key: string; name: string; entry: AgentKeyEntry },
    problem?: "invalid" | "limit",
  ) => {
    const listed = await keys.list(token(res), administrator(req));
    // A key that was just created is shown even if the list can't be read:
    // this answer is the only place it ever appears.
    const entries =
      listed.kind === "ready" ? listed.value : fresh && [fresh.entry];
    if (!entries)
      return listed.kind === "denied"
        ? res.redirect(303, "/")
        : send(res, agentKeysRefusal("unavailable"));
    return res
      .status(status)
      .send(
        agentKeysPage(
          entries,
          res.locals.csrf as string,
          site.origin,
          fresh,
          problem,
          listed.kind === "ready" ? listed.administration : null,
          listed.kind === "ready" ? listed.changes : [],
        ),
      );
  };
  app.get(AGENT_KEYS_PATH, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (Object.keys(req.query).length)
      return send(res, agentKeysRefusal("invalid"));
    return show(req, res);
  });
  app.post(AGENT_KEYS_PATH, async (req, res) => {
    res.set("Cache-Control", "no-store");
    // #929 MCPWRITE-01: a key can make changes only when this box is ticked.
    if (
      !fields(req, ["name", "changes"]) ||
      !["yes", undefined].includes(req.body.changes)
    )
      return send(res, agentKeysRefusal("invalid"));
    const result = await keys.create(
      token(res),
      req.body.name,
      req.body.changes === "yes",
    );
    if (result.kind === "denied") return res.redirect(303, "/");
    if (result.kind === "unavailable")
      return send(res, agentKeysRefusal("unavailable"));
    if (result.kind !== "ready")
      return show(req, res, 422, undefined, result.kind);
    // The key is in this one answer only; a reload shows the list without it.
    return show(req, res, 200, {
      key: result.key,
      name: result.entry.name,
      entry: result.entry,
    });
  });
  app.post(`${AGENT_KEYS_PATH}/:id/revoke`, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!fields(req, [])) return send(res, agentKeysRefusal("invalid"));
    const result = await keys.revoke(token(res), req.params.id);
    if (result.kind === "ready") return res.redirect(303, AGENT_KEYS_PATH);
    if (result.kind === "denied") return res.redirect(303, "/");
    return send(res, agentKeysRefusal(result.kind));
  });
  // #920 MCPADM-02/04: only this browser, with administration open for the
  // member's own account, can allow a key. The store decides; the cookie is
  // only passed on.
  app.post(`${AGENT_KEYS_PATH}/:id/administrator`, async (req, res) => {
    res.set("Cache-Control", "no-store");
    // #932 MCPADMW-02: administrator changes only when this box is ticked.
    if (
      !fields(req, ["changes"]) ||
      !["yes", undefined].includes(req.body.changes)
    )
      return send(res, agentKeysRefusal("invalid"));
    const result = await keys.allowAdministrator(
      token(res),
      administrator(req) ?? "",
      req.params.id,
      req.body.changes === "yes",
    );
    if (result.kind === "ready") return res.redirect(303, AGENT_KEYS_PATH);
    if (result.kind === "denied") return res.redirect(303, "/");
    return send(
      res,
      agentKeysRefusal(result.kind === "not-found" ? "invalid" : result.kind),
    );
  });
  app.post(`${AGENT_KEYS_PATH}/:id/administrator/end`, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!fields(req, [])) return send(res, agentKeysRefusal("invalid"));
    const result = await keys.endAdministrator(token(res), req.params.id);
    if (result.kind === "ready") return res.redirect(303, AGENT_KEYS_PATH);
    if (result.kind === "denied") return res.redirect(303, "/");
    return send(res, agentKeysRefusal(result.kind));
  });
}
