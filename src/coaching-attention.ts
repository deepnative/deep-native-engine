import { AsyncLocalStorage } from "node:async_hooks";
import type { Express, Request } from "express";
import { COOKIE } from "./session.ts";
import { uniqueCookie } from "./staff-entry-selection.ts";

/**
 * #865 STUNOTE-01 (owner, 30 November 2026): the header's Coaching link
 * carries a marker while any of the student's periods needs their attention.
 * One count per signed-in request; no email is sent.
 */
const state = new AsyncLocalStorage<number>();
export function coachingAttention(): number {
  return state.getStore() ?? 0;
}
export function withCoachingAttention<T>(count: number, render: () => T): T {
  return state.run(count, render);
}
/** Mount after static assets so assets and signed-out pages cost no query. */
export function mountCoachingAttention(
  app: Express,
  store:
    { coachingAttention(memberToken: string): Promise<number> } | undefined,
) {
  if (!store) return;
  app.use((req: Request, _res, next) => {
    const value = uniqueCookie(req.headers.cookie, COOKIE);
    if (
      req.method !== "GET" ||
      value.kind !== "value" ||
      !/^[a-f0-9]{64}$/.test(value.value)
    )
      return next();
    // A failed or missing count only leaves the marker off.
    Promise.resolve()
      .then(() => store.coachingAttention(value.value))
      .catch(() => 0)
      .then((n) => (n > 0 ? withCoachingAttention(n, next) : next()))
      .catch(next);
  });
}
