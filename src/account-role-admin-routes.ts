import type { Express, Request, Response } from "express";
import {
  GRANTED_ROLES,
  type AccountRoleAdmin,
  type ChangeResult,
  type LearnerCoachResult,
} from "./account-role-admin.ts";
import { portalActions } from "./backend-portal-presentation.ts";
import { adminMenuFor } from "./administration-presentation.ts";
import { csrf, validCsrf } from "./session.ts";
import { changeHistoryBody } from "./staff-change-history.ts";
import { escape, page } from "./views.ts";

const ROLE_LABEL = { coach: "Coach", admin: "Admin" } as const;
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
/** "2026-11-04" → "4 Nov 2026". */
const dateLabel = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m! - 1]} ${y}`;
};
const REFUSALS = {
  denied: [
    403,
    "Roles unavailable",
    "Enter administration from an admin account to manage roles. Nothing was changed.",
  ],
  invalid: [
    400,
    "Roles unchanged",
    "Check the email and choose at least one role, or choose a coach who still holds the coach role. Nothing was changed.",
  ],
  "not-found": [
    404,
    "Roles unchanged",
    "That person or role is no longer there. Open the page again to see the current roles.",
  ],
  self: [
    409,
    "Your admin role stays",
    "You cannot remove your own admin role, so the site always keeps an administrator. Ask another administrator to remove it.",
  ],
  "last-administrator": [
    409,
    "The last administrator stays",
    "No other account holds the Admin role, so this one can’t be removed. Give another person the Admin role, and wait until they sign up, first. Nothing was changed.",
  ],
  unavailable: [
    503,
    "Roles unavailable",
    "Try again shortly. Nothing was changed.",
  ],
} as const;
type Kind = keyof typeof REFUSALS;
const hidden = (name: string, value: string) =>
  `<input type="hidden" name="${name}" value="${escape(value)}">`;
/** LASTADMIN-03/05: a change waits on this page until it is confirmed. */
const confirmPage = (
  menu: string,
  action: "grant" | "remove",
  title: string,
  text: string,
  fields: string,
  button: string,
) =>
  page(
    title,
    `${menu}<section class="reading role-confirm"><h1>${title}</h1>${text}<form method="post" action="/operator/roles/${action}">${fields}${hidden("confirm", "yes")}<div class="form-actions"><button type="submit">${button}</button><a class="button secondary" href="/operator/roles">Cancel</a></div></form></section>`,
  );
const roleNames = (roles: readonly (keyof typeof ROLE_LABEL)[]) =>
  roles.map((role) => ROLE_LABEL[role]).join(" and ");

function refuse(res: Response, kind: Kind) {
  const [status, title, text] = REFUSALS[kind];
  return res.status(status).send(
    page(
      title,
      `<section class="reading"><h1>${title}</h1><p>${text}</p>${portalActions([
        ["/operator/roles", "Roles"],
        ["/operator", "Students"],
      ])}</section>`,
    ),
  );
}

/**
 * COACHLINK-01 / #689 DEFCOACH-04: the coaches control on a student's page.
 * SAVED852-01: `from` asks the save to return to the student's coaching page.
 */
export function coachAssignmentCard(
  result: LearnerCoachResult,
  learnerId: string,
  anti: string,
  from?: "coaching",
) {
  if (result.kind !== "ready")
    return '<section class="portal-card" aria-labelledby="learner-coach"><h2 id="learner-coach">Coaches</h2><p role="status">Coach assignment is unavailable right now.</p></section>';
  const { assigned, coaches } = result.value;
  const choices = coaches
    .map(
      (c) =>
        `<label class="check"><input type="checkbox" name="coach" value="${c.emailHash}"${assigned.includes(c.emailHash) ? " checked" : ""}><span>${escape(c.label)}</span></label>`,
    )
    .join("");
  return `<section class="portal-card" aria-labelledby="learner-coach"><h2 id="learner-coach">Coaches</h2><p>Each coach ticked here sees this student's monthly hours on their Coaching page. New students start with the default coaches.</p>${
    coaches.length
      ? `<form class="coach-choices" method="post" action="/operator/coach-assignments"><input type="hidden" name="csrf" value="${anti}"><input type="hidden" name="learnerId" value="${escape(learnerId)}">${from ? `<input type="hidden" name="from" value="${from}">` : ""}<fieldset><legend>Coaches for this student</legend>${choices}</fieldset><button type="submit">Save coaches</button></form>`
      : '<p role="status">Nobody holds the coach role yet. Grant it on <a href="/operator/roles">Roles</a>.</p>'
  }</section>`;
}

/**
 * #684 ROLEADMIN-01..05 and COACHLINK-01: administrators manage coach and
 * admin roles and set each learner's coaches (#689). Mounted after the shared staff-session,
 * origin and CSRF checks; the store re-checks the administrator session.
 */
export function mountAccountRoleAdmin(
  app: Express,
  store: AccountRoleAdmin | undefined,
  options: { origin: string; secret: string },
) {
  if (!store) return;
  const token = (res: Response) => res.locals.token as string;
  // Only these fields, each a single string (or a list for `lists`), and the
  // same-origin CSRF token.
  function valid(
    req: Request,
    res: Response,
    fields: string[],
    lists: string[] = [],
  ) {
    res.set("Cache-Control", "no-store");
    const body: unknown = req.body;
    return (
      !Object.keys(req.query).length &&
      req.get("origin") === options.origin &&
      typeof body === "object" &&
      body !== null &&
      !Array.isArray(body) &&
      Object.entries(body).every(
        ([key, value]) =>
          (typeof value === "string" ||
            (lists.includes(key) &&
              Array.isArray(value) &&
              value.every((v) => typeof v === "string"))) &&
          ["csrf", ...fields].includes(key),
      ) &&
      validCsrf((body as { csrf?: unknown }).csrf, token(res), options.secret)
    );
  }
  const done = (res: Response, result: ChangeResult, to: string) =>
    result.kind === "ready" ? res.redirect(303, to) : refuse(res, result.kind);

  app.get("/operator/roles", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (Object.keys(req.query).length) return refuse(res, "denied");
    const result = await store.roles(token(res));
    if (result.kind !== "ready") return refuse(res, result.kind);
    const anti = csrf(token(res), options.secret);
    const rows = result.value.holders
      .map((h) => {
        // ROLES-01 (#850): a name and the email hint, never an account id.
        const who = h.people.length
          ? h.people
              .map(
                (p) =>
                  `${escape(p.name ?? "Name needed")}${h.hint ? ` <span class="small">· ${escape(h.hint)}</span>` : ""}`,
              )
              .join("<br>")
          : // LASTADMIN-04: nobody has verified this email, so the role waits.
            `<span class="badge badge-pending">Pending</span> ${
              h.hint
                ? `${escape(h.hint)} <span class="small">· not signed up yet</span>`
                : '<span class="small">Email not linked to an account yet</span>'
            }`;
        const granted = h.grantedAt
          ? `<br><span class="small">Granted ${dateLabel(h.grantedAt)}</span>`
          : "";
        const roles = h.roles
          .map((role) =>
            h.self && role === "admin"
              ? `<li>${ROLE_LABEL[role]} <span class="small">(you)</span></li>`
              : `<li><form method="post" action="/operator/roles/remove">${hidden("csrf", anti)}${hidden("emailHash", h.emailHash)}${hidden("role", role)}${ROLE_LABEL[role]} <button class="secondary" type="submit" aria-label="Remove ${ROLE_LABEL[role].toLowerCase()} role from ${escape(h.people[0] ? (h.people[0].name ?? "Name needed") : (h.hint ?? "this email"))}">Remove</button></form></li>`,
          )
          .join("");
        return `<tr><td>${who}${granted}</td><td><ul class="role-list">${roles}</ul></td></tr>`;
      })
      .join("");
    res.send(
      page(
        "Roles",
        `<section class="portal-workspace role-admin">${adminMenuFor(res, "roles")}<h1>Roles</h1><p>Everyone is a student. Coaches see the monthly hours of students assigned to them. Admins can enter administration. Roles follow a verified email; only its fingerprint is stored, never the address.</p><section class="portal-card" aria-labelledby="grant-role"><h2 id="grant-role">Give a role</h2><form method="post" action="/operator/roles/grant">${hidden("csrf", anti)}<label for="grant-email">Verified email</label><input id="grant-email" name="email" type="email" maxlength="254" autocomplete="off" required><fieldset><legend>Roles</legend>${GRANTED_ROLES.map((role) => `<label class="check"><input type="checkbox" name="${role}" value="yes"><span>${ROLE_LABEL[role]}</span></label>`).join("")}</fieldset><p class="small">The role takes effect when the person signs in with this email. They can sign up later.</p><button type="submit">Give role</button></form></section><section class="portal-card" aria-labelledby="role-holders"><h2 id="role-holders">People with roles</h2>${rows ? `<div class="table-scroll" tabindex="0" role="region" aria-label="People with roles"><table class="member-table role-holders"><thead><tr><th scope="col">Person</th><th scope="col">Roles</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p role="status">Nobody holds a coach or admin role.</p>'}</section></section>`,
      ),
    );
  });

  // CHANGELOG-01/11/12: read-only; the store re-checks the administrator session.
  app.get("/operator/changes", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { before, ...rest } = req.query;
    const result =
      Object.keys(rest).length ||
      (before !== undefined && typeof before !== "string")
        ? ({ kind: "invalid" } as const)
        : await store.changes(token(res), before);
    if (result.kind === "ready")
      return res.send(
        page(
          "Change history",
          changeHistoryBody(
            result.value,
            before === undefined,
            adminMenuFor(res, "history"),
          ),
        ),
      );
    const [status, title, text] = {
      denied: [
        403,
        "Change history unavailable",
        "Enter administration from an admin account to read the change history.",
      ],
      invalid: [
        400,
        "That link doesn't work",
        "Open the change history again from its first page.",
      ],
      unavailable: [
        503,
        "Change history unavailable",
        "It can't be read right now, so this doesn't mean nothing changed. Try again shortly.",
      ],
    }[result.kind] as [number, string, string];
    return res.status(status).send(
      page(
        title,
        `<section class="reading"><h1>${title}</h1><p>${text}</p>${portalActions(
          [
            ["/operator/changes", "Change history"],
            ["/operator", "Students"],
          ],
        )}</section>`,
      ),
    );
  });

  app.post("/operator/roles/grant", async (req, res) => {
    if (!valid(req, res, ["email", "confirm", ...GRANTED_ROLES]))
      return refuse(res, "denied");
    const body = req.body as Record<string, string>;
    if (
      GRANTED_ROLES.some(
        (role) => body[role] !== undefined && body[role] !== "yes",
      ) ||
      (body.confirm !== undefined && body.confirm !== "yes")
    )
      return refuse(res, "invalid");
    const input = {
      email: body.email ?? "",
      roles: GRANTED_ROLES.filter((role) => body[role] === "yes"),
    };
    // LASTADMIN-03: Admin is given only after the full typed address is seen.
    if (input.roles.includes("admin") && body.confirm !== "yes") {
      const found = await store.lookup(token(res), input.email);
      if (found.kind !== "ready") return refuse(res, found.kind);
      const { email, people } = found.value;
      return res.send(
        confirmPage(
          adminMenuFor(res, "roles"),
          "grant",
          "Give the Admin role?",
          `<p>Give ${roleNames(input.roles)} to this exact email:</p><p class="role-email"><strong>${escape(email)}</strong></p>${
            people.length
              ? `<p>Signed up with this email: ${people.map(escape).join(", ")}.</p>`
              : '<p role="status">Nobody has signed up with this email yet. The role is pending until someone verifies it, so check the spelling.</p>'
          }<p>An admin can enter administration, see every student and change anyone’s roles.</p>`,
          `${hidden("csrf", body.csrf!)}${hidden("email", email)}${input.roles.map((role) => hidden(role, "yes")).join("")}`,
          "Give role",
        ),
      );
    }
    return done(res, await store.grant(token(res), input), "/operator/roles");
  });

  app.post("/operator/roles/remove", async (req, res) => {
    if (!valid(req, res, ["emailHash", "role", "confirm"]))
      return refuse(res, "denied");
    const body = req.body as Record<string, string>;
    if (body.confirm !== undefined && body.confirm !== "yes")
      return refuse(res, "invalid");
    const input = {
      emailHash: body.emailHash ?? "",
      role: body.role as (typeof GRANTED_ROLES)[number],
    };
    // LASTADMIN-05: name the person and what they lose before removing.
    if (body.confirm !== "yes") {
      const listed = await store.roles(token(res));
      if (listed.kind !== "ready") return refuse(res, listed.kind);
      const holder = listed.value.holders.find(
        (h) =>
          h.emailHash === input.emailHash &&
          (h.roles as string[]).includes(input.role),
      );
      if (!holder) return refuse(res, "not-found");
      const who = holder.people.length
        ? holder.people.map((p) => p.name ?? "Name needed").join(", ")
        : (holder.hint ?? "this email");
      return res.send(
        confirmPage(
          adminMenuFor(res, "roles"),
          "remove",
          `Remove the ${ROLE_LABEL[input.role]} role?`,
          `<p>Remove the ${ROLE_LABEL[input.role]} role from <strong>${escape(who)}</strong>${holder.people.length && holder.hint ? ` <span class="small">· ${escape(holder.hint)}</span>` : ""}.</p><p>${
            input.role === "coach"
              ? "They stop seeing students’ hours, and they are taken off as a coach for every student they coach."
              : "They can no longer enter administration."
          } You can give the role again later.</p>`,
          `${hidden("csrf", body.csrf!)}${hidden("emailHash", input.emailHash)}${hidden("role", input.role)}`,
          "Remove role",
        ),
      );
    }
    return done(res, await store.remove(token(res), input), "/operator/roles");
  });

  app.post("/operator/coach-assignments", async (req, res) => {
    const body = req.body as Record<string, string | string[]>;
    if (
      !valid(req, res, ["learnerId", "coach", "from"], ["coach"]) ||
      (body.from !== undefined && body.from !== "coaching")
    )
      return refuse(res, "denied");
    const learnerId = typeof body.learnerId === "string" ? body.learnerId : "";
    // No ticked box sends no `coach` field: the learner keeps no coach.
    const coaches = body.coach === undefined ? [] : [body.coach].flat();
    const result = await store.setCoaches(token(res), { learnerId, coaches });
    // SAVED852-01: a fixed return path, never one the client supplies.
    return done(
      res,
      result,
      body.from
        ? `/operator/coaching/${encodeURIComponent(learnerId)}?done=coaches#student-coaches`
        : `/operator?ownerId=${encodeURIComponent(learnerId)}#learner-coach`,
    );
  });
}
