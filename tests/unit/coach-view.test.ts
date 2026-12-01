import express from "express";
import request from "supertest";
import type { Server } from "node:http";
import type { Pool } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { listenLoopback, closeLoopback } from "../support/loopback-server.ts";
import {
  coachViewStore,
  type CoachSummaryResult,
} from "../../src/coach-view.ts";
import { mountCoachView } from "../../src/coach-view-routes.ts";
import { COOKIE } from "../../src/session.ts";
import { hash } from "../../src/store.ts";

const token = "a".repeat(64);
const owned: Promise<Server>[] = [];
afterEach(async () => {
  await Promise.all(
    owned.splice(0).map(async (server) => closeLoopback(await server)),
  );
});

it("ROLES-03/04 the coach summary checks the coach role, then reads hours only", async () => {
  const query = vi.fn();
  const coach = coachViewStore({ query } as unknown as Pool);
  expect(await coach.summary("not-a-token")).toEqual({ kind: "denied" });
  expect(await coach.summary(token, "2026-13")).toEqual({ kind: "invalid" });
  expect(query).not.toHaveBeenCalled();

  // Not a coach: nothing else is read.
  query.mockResolvedValueOnce({ rows: [] });
  expect(await coach.summary(token)).toEqual({ kind: "denied" });
  expect(query).toHaveBeenCalledTimes(1);
  expect(String(query.mock.calls[0]![0])).toContain("r.role='coach'");

  query.mockResolvedValueOnce({ rows: [{ today: "2026-11" }] });
  expect(await coach.summary(token, "2026-12")).toEqual({ kind: "invalid" });

  query
    .mockResolvedValueOnce({ rows: [{ today: "2026-11", assigned: 4 }] })
    .mockResolvedValueOnce({
      rows: [
        {
          displayName: "Ada",
          assignedOn: "2026-10-01",
          minutes: 90,
          state: "draft",
          returnReason: null,
          overrideReason: null,
          overrideState: null,
          key: "2026-11",
          start: "2026-11-01",
          end: "2026-11-30",
        },
        // #862 COACHVIEW-03: returned with the administrator's reason.
        {
          displayName: null,
          assignedOn: "2026-10-02",
          minutes: 30,
          state: "draft",
          returnReason: "Split the two sessions",
          overrideReason: null,
          overrideState: null,
          key: "2026-11",
          start: "2026-11-01",
          end: "2026-11-30",
        },
        // #862 COACHVIEW-03: changed while submitted, then the latest reason.
        {
          displayName: "Bo",
          assignedOn: "2026-10-03",
          minutes: 60,
          state: "submitted",
          returnReason: null,
          overrideReason: "One session was 30 minutes",
          overrideState: "submitted",
          key: "2026-11",
          start: "2026-11-01",
          end: "2026-11-30",
        },
        // #832: a two-week period that ends in the month, named by its dates;
        // #862: hours an administrator entered for the student.
        {
          displayName: "Cy",
          assignedOn: "2026-10-04",
          minutes: 15,
          state: "invoiced",
          returnReason: null,
          overrideReason: "Entered from the coach's log",
          overrideState: "new",
          key: "2026-11-02",
          start: "2026-11-02",
          end: "2026-11-15",
        },
        // #862 COACHVIEW-02: an assigned student with nothing saved.
        {
          displayName: "Di",
          assignedOn: "2026-10-05",
          minutes: null,
          state: null,
          returnReason: null,
          overrideReason: null,
          overrideState: null,
          key: null,
          start: null,
          end: null,
        },
      ],
    });
  const ready = await coach.summary(token);
  expect(ready).toEqual({
    kind: "ready",
    value: {
      month: "2026-11",
      today: "2026-11",
      assigned: 4,
      rows: [
        {
          name: "Ada",
          assignedOn: "2026-10-01",
          minutes: 90,
          status: "Draft",
          notes: [],
        },
        {
          name: null,
          assignedOn: "2026-10-02",
          minutes: 30,
          status: "Returned for changes",
          notes: [{ kind: "returned", reason: "Split the two sessions" }],
        },
        {
          name: "Bo",
          assignedOn: "2026-10-03",
          minutes: 60,
          status: "Submitted",
          notes: [{ kind: "changed", reason: "One session was 30 minutes" }],
        },
        {
          name: "Cy",
          assignedOn: "2026-10-04",
          minutes: 15,
          status: "Reviewed",
          period: { key: "2026-11-02", start: "2026-11-02", end: "2026-11-15" },
          notes: [{ kind: "entered", reason: "Entered from the coach's log" }],
        },
        {
          name: "Di",
          assignedOn: "2026-10-05",
          minutes: null,
          status: "No hours saved",
          notes: [],
        },
      ],
    },
  });
  const sql = String(query.mock.calls.at(-1)![0]);
  expect(sql).not.toMatch(/rate|cents|invoice|INSERT|UPDATE |DELETE/i);
  // #684 COACHLINK-02 / #862 COACHVIEW-02: every learner assigned to this
  // coach, and no one else, with their saved periods if any.
  expect(sql).toContain("FROM coach_assignments a");
  expect(sql).toContain("c.token_hash=$2");
  expect(sql).toContain("LEFT JOIN coaching_months m");
  // #696 ROLE-LABEL-03: the role check also counts this coach's learners.
  expect(String(query.mock.calls.at(-2)![0])).toContain(
    "count(DISTINCT a.learner_id)::integer FROM coach_assignments",
  );
  expect(query.mock.calls.at(-1)![1]).toEqual(["2026-11", hash(token)]);

  query.mockRejectedValueOnce(new Error("database unavailable"));
  expect(await coach.summary(token)).toEqual({ kind: "unavailable" });
});

function fixture(result: CoachSummaryResult) {
  const summary = vi.fn().mockResolvedValue(result);
  const application = express();
  mountCoachView(application, { summary });
  const server = listenLoopback(application);
  owned.push(server);
  return { summary, http: async () => request(await server) };
}
const member = `${COOKIE}=${token}`;

it("ROLES-03 Coaching lists each person's hours and status with no billing", async () => {
  const f = fixture({
    kind: "ready",
    value: {
      month: "2026-10",
      today: "2026-11",
      assigned: 2,
      rows: [
        {
          name: "Ada <Lovelace>",
          assignedOn: "2026-09-01",
          minutes: 90,
          status: "Submitted",
          notes: [],
        },
        {
          name: null,
          assignedOn: "2026-09-02",
          minutes: 45,
          status: "Draft",
          notes: [],
        },
        // #832: a billing period that ends in the month, named by its dates.
        {
          name: "Bo",
          assignedOn: "2026-09-03",
          minutes: 60,
          status: "Submitted",
          period: { key: "2026-10-05", start: "2026-10-05", end: "2026-10-18" },
          notes: [],
        },
      ],
    },
  });
  const http = await f.http();
  const r = await http.get("/coach?month=2026-10").set("Cookie", member);
  expect(r.status).toBe(200);
  expect(r.headers["cache-control"]).toBe("no-store");
  expect(f.summary).toHaveBeenCalledWith(token, "2026-10");
  expect(r.text).toContain("<h1>Coaching</h1>");
  expect(r.text).toContain("October 2026");
  expect(r.text).toContain(
    '<td>Ada &lt;Lovelace&gt;<span class="small">Assigned to you 1 Sept 2026</span></td><td>1h 30m</td><td>Submitted</td>',
  );
  expect(r.text).toContain(
    '<td>Name needed<span class="small">Assigned to you 2 Sept 2026</span></td><td>0h 45m</td><td>Draft</td>',
  );
  expect(r.text).toContain(
    '<td>Bo<span>5 Oct 2026 to 18 Oct 2026</span><span class="small">Assigned to you 3 Sept 2026</span></td><td>1h</td><td>Submitted</td>',
  );
  expect(r.text).toContain(
    "A billing period shorter or longer than a calendar month is listed in the month it ends.",
  );
  expect(r.text).not.toMatch(/\$|CAD|cents|per hour/i);
  // #844 MONTHNAV-02: the same previous and next links as the student page.
  expect(r.text).toContain(
    '<nav class="month-nav" aria-label="Months"><a href="/coach?month=2026-09">‹ September 2026</a><a href="/coach?month=2026-11">November 2026 ›</a></nav>',
  );
  expect(r.text).not.toContain('type="month"');
  expect(r.text).not.toContain("Show month");
  // #867 WORDING-02: a coach's own hours are one link away.
  expect(r.text).toContain(
    '<a href="/account/coaching">your Coaching page</a>',
  );
  // #844 TABLE-01: the table is named.
  expect(r.text).toContain(
    '<caption class="visually-hidden">Coaching hours for October 2026</caption>',
  );
});

it("#862 COACHVIEW-02/03 every assigned student is listed, and administrator changes show with their reason", async () => {
  const f = fixture({
    kind: "ready",
    value: {
      month: "2026-11",
      today: "2026-11",
      assigned: 4,
      rows: [
        {
          name: "Ada",
          assignedOn: "2026-10-01",
          minutes: null,
          status: "No hours saved",
          notes: [],
        },
        // Two students with one name are told apart by their assignment date.
        {
          name: "Ada",
          assignedOn: "2026-10-20",
          minutes: 60,
          status: "Returned for changes",
          notes: [{ kind: "returned", reason: "Split <the> sessions" }],
        },
        {
          name: "Bo",
          assignedOn: "2026-10-02",
          minutes: 30,
          status: "Submitted",
          notes: [{ kind: "changed", reason: "One was 30 minutes" }],
        },
        {
          name: "Cy",
          assignedOn: "2026-10-03",
          minutes: 120,
          status: "Submitted",
          notes: [{ kind: "entered", reason: "From the log" }],
        },
      ],
    },
  });
  const r = await (await f.http()).get("/coach").set("Cookie", member);
  expect(r.text).toContain(
    "Every student assigned to you, with the coaching hours they have saved.",
  );
  expect(r.text).toContain(
    '<td>Ada<span class="small">Assigned to you 1 Oct 2026</span></td><td>—</td><td>No hours saved</td>',
  );
  expect(r.text).toContain(
    '<td>Ada<span class="small">Assigned to you 20 Oct 2026</span></td><td>1h</td><td>Returned for changes<p class="small coach-note">Returned to the student for changes. Reason: Split &lt;the&gt; sessions</p></td>',
  );
  expect(r.text).toContain(
    '<td>Submitted<p class="small coach-note">Hours changed by an administrator. Reason: One was 30 minutes</p></td>',
  );
  expect(r.text).toContain(
    '<td>Submitted<p class="small coach-note">Hours entered by an administrator. Reason: From the log</p></td>',
  );
  expect(r.text).not.toMatch(/\$|CAD|cents|per hour|rate/i);
});

it("ROLES-03 the current month has no next link and an empty month says so", async () => {
  const f = fixture({
    kind: "ready",
    value: { month: "2026-11", today: "2026-11", assigned: 2, rows: [] },
  });
  const r = await (await f.http()).get("/coach").set("Cookie", member);
  expect(f.summary).toHaveBeenCalledWith(token, undefined);
  expect(r.text).toContain("No coaching hours saved for this month.");
  expect(r.text).not.toContain("No students are assigned to you");
  expect(r.text).not.toContain('href="/coach?month=2026-12"');
});

it("ROLE-LABEL-03 #844 NAMES-01 a coach with no assigned students is told so and who to ask", async () => {
  const f = fixture({
    kind: "ready",
    value: { month: "2026-11", today: "2026-11", assigned: 0, rows: [] },
  });
  const r = await (await f.http()).get("/coach").set("Cookie", member);
  expect(r.text).toContain(
    "No students are assigned to you yet. Ask an administrator to add you as a coach on each student&#39;s page.",
  );
  expect(r.text).not.toContain("No coaching hours saved for this month.");
});

it.each([
  [{ kind: "denied" } as const, 403, "Coaching is for coaches"],
  [{ kind: "invalid" } as const, 400, "Choose a month"],
  [{ kind: "unavailable" } as const, 503, "Coaching is unavailable"],
])("ROLES-04 Coaching refuses %o", async (result, status, text) => {
  const f = fixture(result);
  const r = await (await f.http()).get("/coach").set("Cookie", member);
  expect(r.status).toBe(status);
  expect(r.text).toContain(text);
});

it("ROLES-04 Coaching refuses signed-out and malformed requests without a lookup", async () => {
  const f = fixture({ kind: "denied" });
  const http = await f.http();
  // #867 WORDING-04: signed out, the page offers sign-in.
  const signedOut = await http.get("/coach");
  expect(signedOut.status).toBe(401);
  expect(signedOut.text).toContain("<h1>Sign in to open Coaching</h1>");
  expect(signedOut.text).toContain(
    '<a class="button" href="/email/sign-in">Sign in</a>',
  );
  expect(
    (await http.get("/coach?month=2026-10&x=1").set("Cookie", member)).status,
  ).toBe(403);
  expect(
    (await http.get("/coach?month=a&month=b").set("Cookie", member)).status,
  ).toBe(403);
  expect(f.summary).not.toHaveBeenCalled();
});

it("ROLES-04 Coaching is not mounted without a store", async () => {
  const application = express();
  mountCoachView(application, undefined);
  const server = listenLoopback(application);
  owned.push(server);
  expect((await request(await server).get("/coach")).status).toBe(404);
});
