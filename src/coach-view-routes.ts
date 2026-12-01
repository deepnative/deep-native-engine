import type { Express, Request, Response } from "express";
import type { CoachNote, CoachRow, CoachView } from "./coach-view.ts";
import { hours } from "./coaching-dashboard-views.ts";
import {
  dayLabel,
  monthLabel,
  monthNav,
  periodLabel,
} from "./coaching-values.ts";
import { COOKIE } from "./session.ts";
import { uniqueCookie } from "./staff-entry-selection.ts";
import { escape, page } from "./views.ts";

function memberToken(req: Request) {
  const value = uniqueCookie(req.headers.cookie, COOKIE);
  return value.kind === "value" && /^[a-f0-9]{64}$/.test(value.value)
    ? value.value
    : "";
}
const REFUSALS = {
  // #867 WORDING-04: a signed-out visit is offered sign-in.
  "signed-out": [
    401,
    "Sign in to open Coaching",
    'Coaching lists a coach’s students. Sign in with your coach account to see it.</p><p><a class="button" href="/email/sign-in">Sign in</a>',
  ],
  denied: [
    403,
    "Coaching is for coaches",
    "Sign in with a coach account to see coaching hours. Your saved work is unchanged.",
  ],
  invalid: [400, "Choose a month", "Choose this month or an earlier one."],
  unavailable: [
    503,
    "Coaching is unavailable",
    "Try again shortly. Your saved work is unchanged.",
  ],
} as const;

// #867 WORDING-02: in coach view the header's Coaching opens this page, so a
// coach's own hours are linked here.
const OWN_HOURS =
  '<p class="small">Your own coaching hours as a student are on <a href="/account/coaching">your Coaching page</a>.</p>';
function refuse(res: Response, kind: keyof typeof REFUSALS) {
  const [status, title, text] = REFUSALS[kind];
  return res
    .status(status)
    .send(
      page(
        title,
        `<section class="reading"><h1>${title}</h1><p>${text}</p><p><a href="/learn">Learning</a> · <a href="/account">My account</a></p></section>`,
      ),
    );
}

const NOTE = {
  changed: "Hours changed by an administrator",
  entered: "Hours entered by an administrator",
  returned: "Returned to the student for changes",
} as const;
/** #862 COACHVIEW-03: what an administrator did, with their reason. */
function note(n: CoachNote) {
  return `<p class="small coach-note">${NOTE[n.kind]}. Reason: ${escape(n.reason)}</p>`;
}
function row(r: CoachRow) {
  return `<tr><td>${escape(r.name ?? "Name needed")}${r.period ? `<span>${periodLabel(r.period)}</span>` : ""}<span class="small">Assigned to you ${dayLabel(r.assignedOn)}</span></td><td>${r.minutes === null ? "—" : hours(r.minutes)}</td><td>${escape(r.status)}${r.notes.map(note).join("")}</td></tr>`;
}

/** #673 ROLES-03/04: the coach view's landing page. Read-only; no billing. */
export function mountCoachView(app: Express, store: CoachView | undefined) {
  if (!store) return;
  app.get("/coach", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const token = memberToken(req),
      month = req.query.month;
    if (!token) return refuse(res, "signed-out");
    if (
      Object.keys(req.query).some((key) => key !== "month") ||
      (month !== undefined && typeof month !== "string")
    )
      return refuse(res, "denied");
    const result = await store.summary(token, month);
    if (result.kind !== "ready") return refuse(res, result.kind);
    const v = result.value;
    const rows = v.rows.map(row).join("");
    const table = rows
      ? `<div class="table-scroll" tabindex="0" role="region" aria-label="Coaching hours"><table class="member-table coach-hours"><caption class="visually-hidden">Coaching hours for ${monthLabel(v.month)}</caption><thead><tr><th scope="col">Name</th><th scope="col">Hours</th><th scope="col">Status</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : v.assigned
        ? '<p role="status">No coaching hours saved for this month.</p>'
        : '<p role="status">No students are assigned to you yet. Ask an administrator to add you as a coach on each student&#39;s page.</p>';
    res.send(
      page(
        "Coaching",
        `<section class="portal-workspace"><h1>Coaching</h1><p>Every student assigned to you, with the coaching hours they have saved. A billing period shorter or longer than a calendar month is listed in the month it ends.</p>${monthNav("/coach", v.month, v.today)}<section class="portal-card"><h2>${monthLabel(v.month)}</h2>${table}</section>${OWN_HOURS}</section>`,
      ),
    );
  });
}
