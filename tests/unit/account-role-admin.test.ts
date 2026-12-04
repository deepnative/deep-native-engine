import express from "express";
import request from "supertest";
import type { Server } from "node:http";
import type { Pool } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { listenLoopback, closeLoopback } from "../support/loopback-server.ts";
import {
  accountRoleAdmin,
  maskedEmail,
  type AccountRoleAdmin,
} from "../../src/account-role-admin.ts";
import {
  coachAssignmentCard,
  mountAccountRoleAdmin,
} from "../../src/account-role-admin-routes.ts";
import { emailHash } from "../../src/member-email-access.ts";
import {
  changeHistoryBody,
  changeText,
  logBillingChange,
  logInvoiceChange,
  type ChangeHistoryResult,
} from "../../src/staff-change-history.ts";
import { mainHtml } from "../support/portal-layout.ts";
import { csrf } from "../../src/session.ts";

const origin = "http://127.0.0.1:3000",
  secret = "invented-role-admin-secret",
  staff = "b".repeat(64),
  ada = "11111111-1111-4111-8111-111111111111",
  h = (c: string) => c.repeat(64);
const owned: Promise<Server>[] = [];
afterEach(async () => {
  await Promise.all(
    owned.splice(0).map(async (server) => closeLoopback(await server)),
  );
});

/** A fake pool whose client answers by the start of each SQL statement. */
function fakePool(answers: Record<string, unknown[][] | (() => never)>) {
  const calls: { sql: string; values?: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    calls.push({ sql, values });
    if (/^(BEGIN|SET LOCAL|COMMIT|ROLLBACK)/.test(sql))
      return { rows: [], rowCount: 0 };
    const key = Object.keys(answers).find((k) => sql.includes(k));
    if (!key) return { rows: [], rowCount: 0 };
    const answer = answers[key]!;
    if (typeof answer === "function") answer();
    const rows = (answer as unknown[][]).shift() ?? [];
    return { rows, rowCount: rows.length };
  });
  const pool = {
    connect: async () => ({ query, release: vi.fn() }),
  } as unknown as Pool;
  return { pool, calls };
}
const actor = (own: string[] = [h("a")]) => [
  { id: "22222222-2222-4222-8222-222222222222", own },
];

it("ROLEADMIN-01 refuses anyone without a current administrator session", async () => {
  const { pool, calls } = fakePool({ "FROM principals p": [[]] });
  const admin = accountRoleAdmin(pool);
  expect(await admin.roles("not-a-token")).toEqual({ kind: "denied" });
  expect(calls).toHaveLength(0);
  expect(await admin.roles(staff)).toEqual({ kind: "denied" });
  expect(calls.some((c) => c.sql.includes("authorized_staff_profiles"))).toBe(
    true,
  );
  expect(calls.some((c) => c.sql.includes("s.role='platform_admin'"))).toBe(
    true,
  );
  const broken = accountRoleAdmin(
    fakePool({
      "FROM principals p": () => {
        throw Error("private database failure");
      },
    }).pool,
  );
  expect(await broken.roles(staff)).toEqual({ kind: "unavailable" });
});

it("ROLEADMIN-01 lists holders in a fixed role order and marks the actor's own email", async () => {
  const { pool } = fakePool({
    "FROM principals p": [actor()],
    "FROM account_roles r": [
      [
        {
          emailHash: h("a"),
          roles: ["admin", "coach"],
          people: [{ id: ada, name: "Ada" }],
          hint: "ad…@example.test",
          grantedAt: null,
        },
        {
          emailHash: h("c"),
          roles: ["coach"],
          people: [],
          hint: null,
          grantedAt: "2026-11-04",
        },
      ],
    ],
  });
  expect(await accountRoleAdmin(pool).roles(staff)).toEqual({
    kind: "ready",
    value: {
      holders: [
        {
          emailHash: h("a"),
          roles: ["coach", "admin"],
          people: [{ id: ada, name: "Ada" }],
          hint: "ad…@example.test",
          grantedAt: null,
          self: true,
        },
        {
          emailHash: h("c"),
          roles: ["coach"],
          people: [],
          hint: null,
          grantedAt: "2026-11-04",
          self: false,
        },
      ],
    },
  });
});

it("ROLE-LABEL-01 masks an email to a short hint that tells rows apart", () => {
  expect(maskedEmail("coach@example.test")).toBe("co…@example.test");
  expect(maskedEmail("ab@example.test")).toBe("a…@example.test");
  expect(maskedEmail("a@example.test")).toBe("a…@example.test");
});

it("ROLEADMIN-02/05 grants only new roles to a normalized email and audits each", async () => {
  const { pool, calls } = fakePool({
    "FROM principals p": [actor()],
    "INSERT INTO account_roles": [[{}], []],
  });
  const admin = accountRoleAdmin(pool);
  for (const input of [
    { email: "nope", roles: ["coach" as const] },
    { email: "x@example.test", roles: [] },
    { email: "x@example.test", roles: ["owner" as never] },
    { email: "x@example.test", roles: ["coach" as const, "coach" as const] },
  ])
    expect(await admin.grant(staff, input)).toEqual({ kind: "invalid" });
  expect(calls).toHaveLength(0);
  expect(
    await admin.grant(staff, {
      email: " X@Example.TEST ",
      roles: ["admin", "coach"],
    }),
  ).toEqual({ kind: "ready" });
  const inserts = calls.filter((c) => c.sql.includes("INSERT INTO"));
  const target = emailHash("x@example.test");
  // Coach first, then admin; the admin role already existed, so one event.
  expect(inserts.map((c) => c.values)).toEqual([
    [target, "coach", "x…@example.test"],
    [actor()[0]!.id, "granted", target, "coach", null],
    [target, "admin", "x…@example.test"],
  ]);
  // ROLE-LABEL-01: a role granted before the hint existed gains one.
  expect(calls.find((c) => c.sql.includes("SET email_hint"))?.values).toEqual([
    target,
    "x…@example.test",
  ]);
});

it("ROLEADMIN-03/04 removes a role, never the actor's own admin role", async () => {
  const { pool, calls } = fakePool({
    "FROM principals p": [actor(), actor(), actor()],
    " AS other": [[{ other: true }], [{ other: true }]],
    "DELETE FROM account_roles": [[{}], []],
  });
  const admin = accountRoleAdmin(pool);
  expect(await admin.remove(staff, { emailHash: "x", role: "coach" })).toEqual({
    kind: "invalid",
  });
  expect(
    await admin.remove(staff, { emailHash: h("c"), role: "owner" as never }),
  ).toEqual({ kind: "invalid" });
  expect(
    await admin.remove(staff, { emailHash: h("a"), role: "admin" }),
  ).toEqual({ kind: "self" });
  expect(calls.some((c) => c.sql.startsWith("DELETE"))).toBe(false);
  expect(
    await admin.remove(staff, { emailHash: h("a"), role: "coach" }),
  ).toEqual({ kind: "ready" });
  expect(
    await admin.remove(staff, { emailHash: h("c"), role: "admin" }),
  ).toEqual({ kind: "not-found" });
  expect(
    calls
      .filter((c) => c.sql.includes("account_role_events"))
      .map((c) => c.values),
  ).toEqual([[actor()[0]!.id, "removed", h("a"), "coach", null]]);
});

it("LASTADMIN-01/02 locks before reading the actor and keeps the last live administrator", async () => {
  const { pool, calls } = fakePool({
    "FROM principals p": [actor(), actor(), actor()],
    " AS other": [[{ other: false }], [{ other: true }]],
    "DELETE FROM account_roles": [[{}], [{}]],
  });
  const admin = accountRoleAdmin(pool);
  expect(
    await admin.remove(staff, { emailHash: h("a"), role: "admin" }),
  ).toEqual({ kind: "last-administrator" });
  const statements = calls
    .map((c) => c.sql)
    .filter((q) => !/^(BEGIN|SET)/.test(q));
  // The lock comes first, so a removed administrator is no longer the actor.
  expect(statements[0]).toBe(
    "SELECT pg_advisory_xact_lock(hashtext('administrators'))",
  );
  expect(statements[1]).toContain("FROM principals p");
  const other = calls.find((c) => c.sql.includes(" AS other"))!;
  expect(other.sql).toContain("r.email_hash<>$1");
  expect(other.sql).toContain("w.deleting_at IS NULL");
  expect(other.values).toEqual([h("a")]);
  expect(calls.some((c) => c.sql.startsWith("DELETE"))).toBe(false);
  expect(
    await admin.remove(staff, { emailHash: h("c"), role: "admin" }),
  ).toEqual({ kind: "ready" });
  // A coach removal can't lower the administrators, so it takes no lock.
  calls.length = 0;
  expect(
    await admin.remove(staff, { emailHash: h("c"), role: "coach" }),
  ).toEqual({ kind: "ready" });
  expect(calls.some((c) => c.sql.includes("pg_advisory"))).toBe(false);
  expect(calls.some((c) => c.sql.includes(" AS other"))).toBe(false);
});

it("LASTADMIN-03 looks up the names verified with a typed email", async () => {
  const { pool, calls } = fakePool({
    "FROM principals p": [actor(), []],
    "FROM member_email_identities e": [[{ name: "Ada" }, { name: null }]],
  });
  const admin = accountRoleAdmin(pool);
  expect(await admin.lookup(staff, "not an email")).toEqual({
    kind: "invalid",
  });
  expect(calls).toHaveLength(0);
  expect(await admin.lookup(staff, " Ada@Example.TEST ")).toEqual({
    kind: "ready",
    value: { email: "ada@example.test", people: ["Ada", "Name needed"] },
  });
  expect(
    calls.find((c) => c.sql.includes("FROM member_email_identities e"))?.values,
  ).toEqual([emailHash("ada@example.test")]);
  expect(await admin.lookup(staff, "ada@example.test")).toEqual({
    kind: "denied",
  });
});

it("DEFCOACH-04 lists coach choices by name and the learner's current coaches", async () => {
  const { pool } = fakePool({
    "FROM principals p": [actor(), actor()],
    "FROM learners l": [[{ assigned: [h("c"), h("d")] }], []],
    "FROM account_roles r": [
      [
        { emailHash: h("e"), people: [], hint: null },
        { emailHash: h("f"), people: [], hint: "zz…@example.test" },
        {
          emailHash: h("d"),
          people: [{ name: "Bo" }, { name: null }],
          hint: "bo…@example.test",
        },
        { emailHash: h("c"), people: [{ name: "Bo" }, { name: null }] },
      ],
    ],
  });
  const admin = accountRoleAdmin(pool);
  expect(await admin.learnerCoaches(staff, "nope")).toEqual({
    kind: "not-found",
  });
  expect(await admin.learnerCoaches(staff, ada)).toEqual({
    kind: "ready",
    value: {
      assigned: [h("c"), h("d")],
      coaches: [
        { emailHash: h("c"), label: "Bo, Name needed" },
        { emailHash: h("d"), label: "Bo, Name needed" },
        { emailHash: h("e"), label: "Email not linked to an account yet" },
        // ROLE-LABEL-02: an unlinked coach carries the Roles page hint.
        { emailHash: h("f"), label: "zz…@example.test (not signed up yet)" },
      ],
    },
  });
  expect(await admin.learnerCoaches(staff, ada)).toEqual({
    kind: "not-found",
  });
});

it("DEFCOACH-01/04 sets only coach-role holders and audits each added and removed coach", async () => {
  const { pool, calls } = fakePool({
    "FROM principals p": [actor(), actor(), actor()],
    "FROM learners WHERE": [[{}], [{}], []],
    "FROM account_roles WHERE": [[{}, {}], [{}]],
    "DELETE FROM coach_assignments": [[{ coach: h("f") }, { coach: h("e") }]],
    "INSERT INTO coach_assignments": [[{ coach: h("d") }]],
  });
  const admin = accountRoleAdmin(pool);
  const set = (learnerId: string, coaches: string[]) =>
    admin.setCoaches(staff, { learnerId, coaches });
  expect(await set("x", [])).toEqual({ kind: "not-found" });
  expect(await set(ada, ["x"])).toEqual({ kind: "invalid" });
  expect(await set(ada, [h("d"), h("d")])).toEqual({ kind: "invalid" });
  expect(
    await set(
      ada,
      Array.from({ length: 101 }, () => h("d")),
    ),
  ).toEqual({
    kind: "invalid",
  });
  expect(calls).toHaveLength(0);
  expect(await set(ada, [h("c"), h("d")])).toEqual({ kind: "ready" });
  // One of the two no longer holds the coach role.
  expect(await set(ada, [h("c"), h("d")])).toEqual({ kind: "invalid" });
  expect(await set(ada, [])).toEqual({ kind: "not-found" });
  const id = actor()[0]!.id;
  expect(
    calls
      .filter((c) => c.sql.includes("account_role_events"))
      .map((c) => c.values),
  ).toEqual([
    [id, "cleared", h("e"), null, ada],
    [id, "cleared", h("f"), null, ada],
    [id, "assigned", h("d"), null, ada],
  ]);
  expect(
    calls.find((c) => c.sql.includes("INSERT INTO coach_assignments"))?.values,
  ).toEqual([ada, [h("c"), h("d")], id]);
});

function routes(store?: Partial<AccountRoleAdmin>) {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((_req, res, next) => {
    res.locals.token = staff;
    next();
  });
  mountAccountRoleAdmin(app, store as AccountRoleAdmin | undefined, {
    origin,
    secret,
  });
  const server = listenLoopback(app);
  owned.push(server);
  return async () => request(await server);
}
const good = { csrf: csrf(staff, secret) };

it("ROLEADMIN-01 renders the Roles page without a remove button for the actor's own admin role", async () => {
  const roles = vi.fn<AccountRoleAdmin["roles"]>(async () => ({
    kind: "ready",
    value: {
      holders: [
        {
          emailHash: h("a"),
          roles: ["coach", "admin"],
          people: [{ id: ada, name: "<Ada>" }],
          hint: "ad…@example.test",
          grantedAt: "2026-11-04",
          self: true,
        },
        {
          emailHash: h("c"),
          roles: ["admin"],
          people: [{ id: ada, name: null }],
          hint: null,
          grantedAt: null,
          self: false,
        },
        {
          emailHash: h("d"),
          roles: ["coach"],
          people: [],
          hint: "co…@example.test",
          grantedAt: "2026-11-05",
          self: false,
        },
        {
          emailHash: h("e"),
          roles: ["coach"],
          people: [],
          hint: null,
          grantedAt: null,
          self: false,
        },
      ],
    },
  }));
  const http = await routes({ roles })();
  const res = await http.get("/operator/roles");
  expect(res.status).toBe(200);
  expect(res.headers["cache-control"]).toBe("no-store");
  // ADMINNAV-01: the menu leads the page and replaces the old hub buttons.
  expect(res.text).toContain(
    '<section class="portal-workspace role-admin"><nav class="admin-menu" aria-label="Administration"><a href="/operator">Students</a><a href="/operator/invoices">Invoices</a><a href="/operator/roles" aria-current="page">Roles</a><a href="/operator/changes">History</a><a href="/staff">More</a></nav><h1>Roles</h1>',
  );
  expect(res.text).toContain("hours of students assigned to them");
  for (const gone of ["portal-actions", "Administration console", "learner"])
    expect(res.text).not.toContain(gone);
  // #850 ROLES-01: a person is their name and email hint, never an account id.
  expect(res.text).toContain(
    '<td>&lt;Ada&gt; <span class="small">· ad…@example.test</span><br><span class="small">Granted 4 Nov 2026</span></td>',
  );
  expect(res.text).toContain("<td>Name needed</td>");
  expect(res.text).not.toContain(ada);
  expect(mainHtml(res.text)).not.toContain("<code>");
  expect(mainHtml(res.text)).not.toMatch(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/,
  );
  expect(res.text).toContain('Admin <span class="small">(you)</span>');
  expect(res.text).toContain('aria-label="Remove coach role from &lt;Ada&gt;"');
  expect(res.text).toContain('aria-label="Remove admin role from Name needed"');
  // ROLE-LABEL-01: an email with no account shows its hint and grant date.
  // LASTADMIN-04: a role nobody has verified yet is marked pending.
  expect(res.text).toContain(
    '<td><span class="badge badge-pending">Pending</span> co…@example.test <span class="small">· not signed up yet</span>',
  );
  expect(res.text).toContain(
    '<td><span class="badge badge-pending">Pending</span> <span class="small">Email not linked to an account yet</span>',
  );
  expect(res.text.match(/badge-pending/g)).toHaveLength(2);
  expect(res.text).toContain("Granted 5 Nov 2026");
  expect(res.text).toContain("Granted 4 Nov 2026");
  expect(res.text).toContain(
    'aria-label="Remove coach role from co…@example.test"',
  );
  expect(res.text).toContain('aria-label="Remove coach role from this email"');
  expect(res.text).toContain("Email not linked to an account yet");
  expect(res.text).toContain(`name="csrf" value="${good.csrf}"`);
  expect(res.text).toContain('name="coach" value="yes"');
  expect(res.text).toContain('name="admin" value="yes"');
  expect(roles).toHaveBeenCalledWith(staff);

  roles.mockResolvedValueOnce({ kind: "ready", value: { holders: [] } });
  expect((await http.get("/operator/roles")).text).toContain(
    "Nobody holds a coach or admin role.",
  );
  roles.mockResolvedValueOnce({ kind: "denied" });
  const denied = await http.get("/operator/roles");
  expect(denied.status).toBe(403);
  expect(denied.text).toContain(
    '<a href="/operator" class="button secondary">Students</a>',
  );
  roles.mockResolvedValueOnce({ kind: "unavailable" });
  expect((await http.get("/operator/roles")).status).toBe(503);
  const query = await http.get("/operator/roles?x=1");
  expect(query.status).toBe(403);
});

it("ROLEADMIN-02..04 posts grants and removals only with origin, CSRF and known fields", async () => {
  const grant = vi.fn<AccountRoleAdmin["grant"]>(async () => ({
    kind: "ready",
  }));
  const remove = vi.fn<AccountRoleAdmin["remove"]>(async () => ({
    kind: "ready",
  }));
  const http = await routes({ grant, remove })();
  const post = (path: string, body: object, from = origin) =>
    http.post(path).set("Origin", from).type("form").send(body);

  const granted = await post("/operator/roles/grant", {
    ...good,
    email: "x@example.test",
    admin: "yes",
    confirm: "yes",
  });
  expect(granted.status).toBe(303);
  expect(granted.headers.location).toBe("/operator/roles");
  expect(grant).toHaveBeenCalledWith(staff, {
    email: "x@example.test",
    roles: ["admin"],
  });
  expect(
    (await post("/operator/roles/grant", { ...good, coach: "on" })).status,
  ).toBe(400);
  grant.mockResolvedValueOnce({ kind: "invalid" });
  expect((await post("/operator/roles/grant", good)).status).toBe(400);
  expect(grant).toHaveBeenLastCalledWith(staff, { email: "", roles: [] });

  const removed = await post("/operator/roles/remove", {
    ...good,
    emailHash: h("c"),
    role: "coach",
    confirm: "yes",
  });
  expect(removed.headers.location).toBe("/operator/roles");
  expect(remove).toHaveBeenCalledWith(staff, {
    emailHash: h("c"),
    role: "coach",
  });
  for (const [kind, status] of [
    ["self", 409],
    ["last-administrator", 409],
    ["not-found", 404],
    ["denied", 403],
    ["unavailable", 503],
  ] as const) {
    remove.mockResolvedValueOnce({ kind });
    expect(
      (await post("/operator/roles/remove", { ...good, confirm: "yes" }))
        .status,
    ).toBe(status);
  }
  expect(remove).toHaveBeenLastCalledWith(staff, {
    emailHash: "",
    role: undefined,
  });

  remove.mockClear();
  expect(
    (
      await post("/operator/roles/remove", {
        ...good,
        emailHash: h("c"),
        x: "1",
      })
    ).status,
  ).toBe(403);
  expect(remove).not.toHaveBeenCalled();
  grant.mockClear();
  for (const [body, from] of [
    [{ csrf: "0".repeat(64), email: "x@example.test" }, origin],
    [{ ...good, email: "x@example.test" }, "http://evil.test"],
    [{ ...good, extra: "x" }, origin],
    [{ ...good, email: ["a", "b"] }, origin],
  ] as const)
    expect((await post("/operator/roles/grant", body, from)).status).toBe(403);
  expect(
    (
      await http
        .post("/operator/roles/grant?x=1")
        .set("Origin", origin)
        .type("form")
        .send(good)
    ).status,
  ).toBe(403);
  expect(
    (
      await http
        .post("/operator/roles/grant")
        .set("Origin", origin)
        .set("Content-Type", "application/json")
        .send("[]")
    ).status,
  ).toBe(403);
  expect(grant).not.toHaveBeenCalled();
});

it("LASTADMIN-03 shows the full typed address and its accounts before giving Admin", async () => {
  const grant = vi.fn<AccountRoleAdmin["grant"]>(async () => ({
    kind: "ready",
  }));
  const lookup = vi.fn<AccountRoleAdmin["lookup"]>(async () => ({
    kind: "ready",
    value: { email: "x@example.test", people: ["<Ada>", "Bo"] },
  }));
  const http = await routes({ grant, lookup })();
  const post = (body: object) =>
    http
      .post("/operator/roles/grant")
      .set("Origin", origin)
      .type("form")
      .send({ ...good, ...body });

  const asked = await post({
    email: " X@Example.test ",
    admin: "yes",
    coach: "yes",
  });
  expect(asked.status).toBe(200);
  expect(asked.headers["cache-control"]).toBe("no-store");
  expect(lookup).toHaveBeenCalledWith(staff, " X@Example.test ");
  expect(grant).not.toHaveBeenCalled();
  expect(asked.text).toContain("<h1>Give the Admin role?</h1>");
  expect(asked.text).toContain(
    '<p>Give Coach and Admin to this exact email:</p><p class="role-email"><strong>x@example.test</strong></p><p>Signed up with this email: &lt;Ada&gt;, Bo.</p>',
  );
  expect(asked.text).toContain(
    `<form method="post" action="/operator/roles/grant"><input type="hidden" name="csrf" value="${good.csrf}"><input type="hidden" name="email" value="x@example.test"><input type="hidden" name="coach" value="yes"><input type="hidden" name="admin" value="yes"><input type="hidden" name="confirm" value="yes"><div class="form-actions"><button type="submit">Give role</button><a class="button secondary" href="/operator/roles">Cancel</a></div></form>`,
  );

  // LASTADMIN-04: an address nobody uses is said to be pending.
  lookup.mockResolvedValueOnce({
    kind: "ready",
    value: { email: "typo@example.tset", people: [] },
  });
  const pending = await post({ email: "typo@example.tset", admin: "yes" });
  expect(pending.text).toContain("<p>Give Admin to this exact email:</p>");
  expect(pending.text).toContain(
    '<p role="status">Nobody has signed up with this email yet. The role is pending until someone verifies it, so check the spelling.</p>',
  );
  expect(grant).not.toHaveBeenCalled();

  for (const [kind, status] of [
    ["invalid", 400],
    ["denied", 403],
    ["unavailable", 503],
  ] as const) {
    lookup.mockResolvedValueOnce({ kind });
    expect((await post({ email: "x", admin: "yes" })).status).toBe(status);
  }
  expect(grant).not.toHaveBeenCalled();
  // A confirmation other than yes changes nothing.
  expect(
    (await post({ email: "x@example.test", admin: "yes", confirm: "no" }))
      .status,
  ).toBe(400);
  expect(grant).not.toHaveBeenCalled();

  // The coach role alone needs no confirmation.
  lookup.mockClear();
  const coach = await post({ email: "x@example.test", coach: "yes" });
  expect(coach.status).toBe(303);
  expect(lookup).not.toHaveBeenCalled();
  expect(grant).toHaveBeenCalledWith(staff, {
    email: "x@example.test",
    roles: ["coach"],
  });
});

it("LASTADMIN-05 names the person and what they lose before removing a role", async () => {
  const remove = vi.fn<AccountRoleAdmin["remove"]>(async () => ({
    kind: "ready",
  }));
  const roles = vi.fn<AccountRoleAdmin["roles"]>(async () => ({
    kind: "ready",
    value: {
      holders: [
        {
          emailHash: h("c"),
          roles: ["coach", "admin"],
          people: [
            { id: ada, name: "<Ada>" },
            { id: ada, name: null },
          ],
          hint: "ad…@example.test",
          grantedAt: null,
          self: false,
        },
        {
          emailHash: h("d"),
          roles: ["admin"],
          people: [],
          hint: "la…@example.test",
          grantedAt: null,
          self: false,
        },
        {
          emailHash: h("e"),
          roles: ["coach"],
          people: [],
          hint: null,
          grantedAt: null,
          self: false,
        },
      ],
    },
  }));
  const http = await routes({ remove, roles })();
  const post = (body: object) =>
    http
      .post("/operator/roles/remove")
      .set("Origin", origin)
      .type("form")
      .send({ ...good, ...body });

  const coach = await post({ emailHash: h("c"), role: "coach" });
  expect(coach.status).toBe(200);
  expect(coach.headers["cache-control"]).toBe("no-store");
  expect(remove).not.toHaveBeenCalled();
  expect(coach.text).toContain("<h1>Remove the Coach role?</h1>");
  expect(coach.text).toContain(
    '<p>Remove the Coach role from <strong>&lt;Ada&gt;, Name needed</strong> <span class="small">· ad…@example.test</span>.</p><p>They stop seeing students’ hours, and they are taken off as a coach for every student they coach. You can give the role again later.</p>',
  );
  expect(coach.text).toContain(
    `<form method="post" action="/operator/roles/remove"><input type="hidden" name="csrf" value="${good.csrf}"><input type="hidden" name="emailHash" value="${h("c")}"><input type="hidden" name="role" value="coach"><input type="hidden" name="confirm" value="yes"><div class="form-actions"><button type="submit">Remove role</button>`,
  );
  const admin = await post({ emailHash: h("d"), role: "admin" });
  expect(admin.text).toContain(
    "<p>Remove the Admin role from <strong>la…@example.test</strong>.</p><p>They can no longer enter administration. You can give the role again later.</p>",
  );
  const unnamed = await post({ emailHash: h("e"), role: "coach" });
  expect(unnamed.text).toContain(
    "<p>Remove the Coach role from <strong>this email</strong>.</p>",
  );
  // A role the person no longer holds, or an unknown role, is not there.
  for (const body of [
    { emailHash: h("d"), role: "coach" },
    { emailHash: h("f"), role: "admin" },
    { emailHash: h("c"), role: "owner" },
  ])
    expect((await post(body)).status).toBe(404);
  roles.mockResolvedValueOnce({ kind: "denied" });
  expect((await post({ emailHash: h("c"), role: "coach" })).status).toBe(403);
  expect(
    (await post({ emailHash: h("c"), role: "coach", confirm: "no" })).status,
  ).toBe(400);
  expect(remove).not.toHaveBeenCalled();

  const done = await post({ emailHash: h("d"), role: "admin", confirm: "yes" });
  expect(done.status).toBe(303);
  expect(remove).toHaveBeenCalledWith(staff, {
    emailHash: h("d"),
    role: "admin",
  });
  remove.mockResolvedValueOnce({ kind: "last-administrator" });
  const last = await post({ emailHash: h("d"), role: "admin", confirm: "yes" });
  expect(last.status).toBe(409);
  expect(last.text).toContain("<h1>The last administrator stays</h1>");
});

it("DEFCOACH-04 saves one, several or no coaches and returns to the learner", async () => {
  const setCoaches = vi.fn<AccountRoleAdmin["setCoaches"]>(async () => ({
    kind: "ready",
  }));
  const http = await routes({ setCoaches })();
  const post = (body: string) =>
    http
      .post("/operator/coach-assignments")
      .set("Origin", origin)
      .type("form")
      .send(body);
  const form = (fields: [string, string][]) =>
    new URLSearchParams([["csrf", good.csrf], ...fields]).toString();
  const saved = await post(
    form([
      ["learnerId", ada],
      ["coach", h("d")],
    ]),
  );
  expect(saved.status).toBe(303);
  expect(saved.headers.location).toBe(`/operator?ownerId=${ada}#learner-coach`);
  expect(setCoaches).toHaveBeenCalledWith(staff, {
    learnerId: ada,
    coaches: [h("d")],
  });
  await post(
    form([
      ["learnerId", ada],
      ["coach", h("c")],
      ["coach", h("d")],
    ]),
  );
  expect(setCoaches).toHaveBeenLastCalledWith(staff, {
    learnerId: ada,
    coaches: [h("c"), h("d")],
  });
  await post(form([["learnerId", ada]]));
  expect(setCoaches).toHaveBeenLastCalledWith(staff, {
    learnerId: ada,
    coaches: [],
  });
  setCoaches.mockClear();
  // Only `coach` may repeat, and no unknown field is accepted.
  for (const fields of [
    [
      ["learnerId", ada],
      ["learnerId", ada],
    ],
    [
      ["learnerId", ada],
      ["x", "1"],
    ],
  ] as [string, string][][])
    expect((await post(form(fields))).status).toBe(403);
  expect(setCoaches).not.toHaveBeenCalled();
  setCoaches.mockResolvedValueOnce({ kind: "not-found" });
  expect((await post(form([]))).status).toBe(404);
  expect(setCoaches).toHaveBeenLastCalledWith(staff, {
    learnerId: "",
    coaches: [],
  });
  setCoaches.mockResolvedValueOnce({ kind: "invalid" });
  expect((await post(form([["learnerId", ada]]))).status).toBe(400);
});

it("SAVED852-01 a save from the student's page returns there with the coaches open", async () => {
  const setCoaches = vi.fn<AccountRoleAdmin["setCoaches"]>(async () => ({
    kind: "ready",
  }));
  const http = await routes({ setCoaches })();
  const post = (fields: [string, string][]) =>
    http
      .post("/operator/coach-assignments")
      .set("Origin", origin)
      .type("form")
      .send(new URLSearchParams([["csrf", good.csrf], ...fields]).toString());
  const saved = await post([
    ["learnerId", ada],
    ["coach", h("d")],
    ["from", "coaching"],
  ]);
  expect(saved.status).toBe(303);
  expect(saved.headers.location).toBe(
    `/operator/coaching/${ada}?done=coaches#student-coaches`,
  );
  expect(setCoaches).toHaveBeenCalledWith(staff, {
    learnerId: ada,
    coaches: [h("d")],
  });
  // The return path is fixed; the learner reference is encoded into it.
  expect(
    (
      await post([
        ["learnerId", "a/b?c"],
        ["from", "coaching"],
      ])
    ).headers.location,
  ).toBe("/operator/coaching/a%2Fb%3Fc?done=coaches#student-coaches");
  setCoaches.mockClear();
  // SAVED852-02: any other origin value, or a repeated one, is refused.
  for (const fields of [
    [
      ["learnerId", ada],
      ["from", "https://evil.example/"],
    ],
    [
      ["learnerId", ada],
      ["from", "coaching"],
      ["from", "coaching"],
    ],
  ] as [string, string][][])
    expect((await post(fields)).status).toBe(403);
  expect(setCoaches).not.toHaveBeenCalled();
  // SAVED852-03: a refused save keeps its refusal, wherever it came from.
  setCoaches.mockResolvedValueOnce({ kind: "invalid" });
  const refused = await post([
    ["learnerId", ada],
    ["from", "coaching"],
  ]);
  expect(refused.status).toBe(400);
  expect(refused.headers.location).toBeUndefined();
});

it("ROLEADMIN-01 adds no routes without a store", async () => {
  const http = await routes()();
  expect((await http.get("/operator/roles")).status).toBe(404);
});

it("DEFCOACH-04 renders the console coaches card", () => {
  const anti = good.csrf;
  const card = coachAssignmentCard(
    {
      kind: "ready",
      value: {
        assigned: [h("d")],
        coaches: [
          { emailHash: h("c"), label: "<Bo>" },
          { emailHash: h("d"), label: "Cy" },
        ],
      },
    },
    ada,
    anti,
  );
  expect(card).toContain('<h2 id="learner-coach">Coaches</h2>');
  expect(card).toContain("<legend>Coaches for this student</legend>");
  expect(card).not.toContain("learner<");
  expect(card).not.toContain("this learner");
  expect(card).toContain(
    `<input type="checkbox" name="coach" value="${h("c")}"><span>&lt;Bo&gt;</span>`,
  );
  expect(card).toContain(
    `<input type="checkbox" name="coach" value="${h("d")}" checked><span>Cy</span>`,
  );
  expect(card).toContain(`name="learnerId" value="${ada}"`);
  expect(card).toContain(`name="csrf" value="${anti}"`);
  expect(card).toContain("Save coaches");
  expect(card).not.toContain("Nobody holds the coach role yet");
  // SAVED852-01: only the student's page asks to come back to itself.
  expect(card).not.toContain('name="from"');
  const value = { assigned: [], coaches: [{ emailHash: h("c"), label: "Bo" }] };
  expect(
    coachAssignmentCard({ kind: "ready", value }, ada, anti, "coaching"),
  ).toContain('<input type="hidden" name="from" value="coaching">');
  const none = coachAssignmentCard(
    { kind: "ready", value: { assigned: [], coaches: [] } },
    ada,
    anti,
  );
  expect(none).toContain("Nobody holds the coach role yet");
  expect(none).not.toContain("<form");
  for (const kind of ["denied", "not-found", "unavailable"] as const)
    expect(coachAssignmentCard({ kind }, ada, anti)).toContain(
      "Coach assignment is unavailable right now.",
    );
});

const changeEntry = {
  source: "role" as const,
  action: "granted",
  at: new Date("2026-11-06T12:34:56Z"),
  actorFound: true,
  actorName: "Ada <b>",
  personFound: false,
  personName: null,
  holderFound: true,
  holderName: "Bo",
  role: "coach",
  month: null,
  amountCents: null,
};

it("CHANGELOG-01/09/10 turns each record into one escaped sentence", () => {
  expect(changeText(changeEntry)).toBe("Ada &lt;b&gt; gave Bo the Coach role.");
  expect(
    changeText({ ...changeEntry, actorFound: false, holderFound: false }),
  ).toBe(
    "A former administrator gave an email not linked to an account the Coach role.",
  );
  expect(
    changeText({ ...changeEntry, actorName: null, holderName: null }),
  ).toBe(
    "An administrator with no name set gave someone with no name set the Coach role.",
  );
  expect(
    changeText({
      ...changeEntry,
      source: "billing",
      action: "invoice_voided",
      amountCents: 1234,
    }),
  ).toBe("Ada &lt;b&gt; voided an invoice of CAD 12.34 for a deleted account.");
  // A later kind of record still shows rather than silently vanishing.
  expect(changeText({ ...changeEntry, action: "invented" })).toBe(
    "Ada &lt;b&gt; made a change.",
  );
  const first = changeHistoryBody({ entries: [], older: null }, true);
  expect(first).toContain("No changes are recorded.");
  expect(changeHistoryBody({ entries: [], older: null }, false)).toContain(
    "There are no older entries.",
  );
  expect(
    changeHistoryBody({ entries: [changeEntry], older: "a+b" }, true),
  ).toContain('href="/operator/changes?before=a%2Bb"');
});

function historyServer(result: ChangeHistoryResult) {
  const seen: (string | undefined)[] = [];
  const application = express();
  application.use((_req, res, next) => {
    res.locals.token = staff;
    next();
  });
  mountAccountRoleAdmin(
    application,
    {
      changes: async (_token: string, before?: string) => {
        seen.push(before);
        return result;
      },
    } as unknown as AccountRoleAdmin,
    { origin, secret },
  );
  const server = listenLoopback(application);
  owned.push(server);
  return { server, seen };
}

it("CHANGELOG-01/11/12 serves the page and says when it can't be read", async () => {
  const { server, seen } = historyServer({
    kind: "ready",
    value: { entries: [changeEntry], older: null },
  });
  const open = await request(await server).get("/operator/changes");
  expect(open.status).toBe(200);
  expect(open.headers["cache-control"]).toBe("no-store");
  expect(open.text).toContain("Ada &lt;b&gt; gave Bo the Coach role.");
  // ADMINNAV-01: History is the current menu item; no hub buttons below.
  expect(open.text).toContain(
    '<div class="portal-page"><nav class="admin-menu" aria-label="Administration"><a href="/operator">Students</a><a href="/operator/invoices">Invoices</a><a href="/operator/roles">Roles</a><a href="/operator/changes" aria-current="page">History</a><a href="/staff">More</a></nav><div class="portal-intro"><h1>Change history</h1>',
  );
  expect(open.text).toContain("a student's coaches");
  expect(open.text).not.toContain("portal-footer");
  expect(open.text).not.toContain("Administration console");
  await request(await server).get("/operator/changes?before=abc");
  expect(seen).toEqual([undefined, "abc"]);
  for (const bad of ["other=1", "before=a&before=b"])
    expect(
      (await request(await server).get(`/operator/changes?${bad}`)).status,
    ).toBe(400);
  expect(seen).toHaveLength(2);
  for (const [kind, status, text] of [
    ["denied", 403, "Enter administration"],
    ["invalid", 400, "That link"],
    ["unavailable", 503, "doesn't mean nothing changed"],
  ] as const) {
    const refused = await request(await historyServer({ kind }).server).get(
      "/operator/changes",
    );
    expect(refused.status).toBe(status);
    expect(refused.text).toContain(text);
    expect(refused.text).toContain(
      '<a href="/operator" class="button secondary">Students</a>',
    );
    expect(refused.text).not.toContain("No changes are recorded");
  }
});

it("CHANGELOG-12 refuses a coach or a broken database through the store", async () => {
  const none = fakePool({ "FROM principals p": [[]] });
  expect(await accountRoleAdmin(none.pool).changes(staff)).toEqual({
    kind: "denied",
  });
  expect(await accountRoleAdmin(none.pool).changes("short")).toEqual({
    kind: "denied",
  });
  const broken = fakePool({
    "FROM principals p": [actor()],
    "FROM account_role_events": () => {
      throw Error("private database failure");
    },
  });
  expect(await accountRoleAdmin(broken.pool).changes(staff)).toEqual({
    kind: "unavailable",
  });
});

it("CHANGELOG-11 pages from the last entry shown and refuses a malformed position", async () => {
  const row = (id: number) => ({
    ...changeEntry,
    id: String(id),
    key: "2026-11-06T12:34:56.123456Z",
  });
  const { pool, calls } = fakePool({
    "FROM principals p": [actor(), actor(), actor()],
    "FROM account_role_events": [
      Array.from({ length: 31 }, (_, n) => row(n + 1)),
      [row(1)],
    ],
  });
  const admin = accountRoleAdmin(pool);
  const full = await admin.changes(staff);
  if (full.kind !== "ready") throw Error(full.kind);
  expect(full.value.entries).toHaveLength(30);
  expect(full.value.entries[0]).not.toHaveProperty("id");
  expect(full.value.entries[0]).not.toHaveProperty("key");
  expect(Buffer.from(full.value.older!, "base64url").toString()).toBe(
    "2026-11-06T12:34:56.123456Z|role|30",
  );
  const next = await admin.changes(staff, full.value.older!);
  if (next.kind !== "ready") throw Error(next.kind);
  expect(next.value.older).toBeNull();
  expect(
    calls.filter((c) => c.sql.includes("FROM account_role_events")).at(-1)
      ?.values,
  ).toEqual(["2026-11-06T12:34:56.123456Z", "role", "30", 31]);
  expect(await admin.changes(staff, "nope")).toEqual({ kind: "invalid" });
});

it("CHANGELOG-03 logs each assignment lost with a coach role, in a stable order", async () => {
  const { pool, calls } = fakePool({
    "FROM principals p": [actor()],
    "DELETE FROM coach_assignments": [[{ learner: "b" }, { learner: "a" }]],
    "DELETE FROM account_roles": [[{}]],
  });
  expect(
    await accountRoleAdmin(pool).remove(staff, {
      emailHash: h("c"),
      role: "coach",
    }),
  ).toEqual({ kind: "ready" });
  expect(
    calls
      .filter((c) => c.sql.includes("INTO account_role_events"))
      .map((c) => [c.values?.[1], c.values?.[4]]),
  ).toEqual([
    ["cleared", "a"],
    ["cleared", "b"],
    ["removed", null],
  ]);
});

it("CHANGELOG-02/04 words every kind of change", () => {
  const billing = {
    ...changeEntry,
    source: "billing" as const,
    actorName: "Ada",
    personFound: true,
    personName: "Bo",
    role: null,
    month: "2026-11",
    amountCents: 12000,
  };
  const said = (action: string, extra = {}) =>
    changeText({ ...billing, action, ...extra });
  expect(said("plan_offered")).toBe(
    "Ada offered Bo a course plan of CAD 120.00.",
  );
  expect(said("plan_offered", { amountCents: null })).toBe(
    "Ada offered Bo a course plan.",
  );
  expect(said("rate_set")).toBe(
    "Ada set the coaching rate for Bo to CAD 120.00 per hour from 2026-11.",
  );
  expect(said("hours_returned", { amountCents: null })).toBe(
    "Ada returned the coaching hours for Bo for 2026-11.",
  );
  // OVR832-08: who changed a student's hours.
  expect(said("hours_overridden", { amountCents: null })).toBe(
    "Ada changed the coaching hours Bo reported for 2026-11.",
  );
  // #881 ARCH881-01/03, DEL881-01: archive and delete carry the reason; the
  // deleted student is not named.
  const student = (action: string, extra = {}) =>
    changeText({
      ...billing,
      source: "student",
      month: null,
      amountCents: null,
      action,
      ...extra,
    });
  expect(student("archived", { reason: "Left <the> programme" })).toBe(
    "Ada archived Bo. Reason: Left &lt;the&gt; programme",
  );
  expect(student("unarchived", { reason: null })).toBe("Ada unarchived Bo.");
  expect(
    student("deleted", {
      reason: "Duplicate account",
      personFound: false,
      personName: null,
    }),
  ).toBe("Ada deleted a student account. Reason: Duplicate account");
  // #868 NOHOURS-02: hours an administrator entered for an empty period.
  expect(said("hours_entered", { amountCents: null })).toBe(
    "Ada entered the coaching hours for Bo for 2026-11.",
  );
  // PERIOD832-10: a defined period is named by its first day, and setting
  // a student's billing period is recorded with the day it starts.
  expect(
    said("hours_returned", { amountCents: null, month: "2026-11-16" }),
  ).toBe(
    "Ada returned the coaching hours for Bo for the period starting 2026-11-16.",
  );
  expect(
    said("billing_period_set", { amountCents: null, month: "2026-11-16" }),
  ).toBe("Ada set the coaching billing period for Bo, starting 2026-11-16.");
  expect(said("billing_period_set", { amountCents: null, month: null })).toBe(
    "Ada set the coaching billing period for Bo.",
  );
  // #856: issuing from a student's draft.
  expect(said("issued_from_draft", { amountCents: null })).toBe(
    "Ada issued the invoice for Bo for 2026-11 from their saved draft.",
  );
  expect(said("coaching_invoice_issued")).toBe(
    "Ada issued Bo a coaching invoice of CAD 120.00 for 2026-11.",
  );
  // TERMSINV318: a coaching-terms invoice is logged with no month.
  expect(said("coaching_invoice_issued", { month: null })).toBe(
    "Ada issued Bo an invoice for their coaching terms of CAD 120.00.",
  );
  expect(said("monthly_invoice_issued", { month: null })).toBe(
    "Ada issued Bo a monthly invoice of CAD 120.00.",
  );
  expect(said("payment_recorded")).toBe(
    "Ada recorded a payment of CAD 120.00 from Bo.",
  );
  expect(said("payment_refunded")).toBe(
    "Ada recorded a refund of CAD 120.00 to Bo.",
  );
  expect(said("test_payment_received", { actorFound: false })).toBe(
    "A signed test event recorded a simulated test payment of CAD 120.00 for Bo; no money moved.",
  );
  expect(said("test_payment_failed", { actorFound: false })).toBe(
    "A signed test event recorded a simulated failed test payment of CAD 120.00 for Bo; no money moved.",
  );
  expect(said("test_refund_recorded", { actorFound: false })).toBe(
    "A signed test event recorded a simulated test refund of CAD 120.00 for Bo; no money moved.",
  );
  expect(said("invoice_voided", { personName: null })).toBe(
    "Ada voided an invoice of CAD 120.00 for someone with no name set.",
  );
  const role = { ...changeEntry, actorName: "Ada" };
  const roleSaid = (action: string, extra = {}) =>
    changeText({ ...role, action, ...extra });
  expect(roleSaid("removed", { role: "admin" })).toBe(
    "Ada removed the Admin role from Bo.",
  );
  expect(roleSaid("granted", { role: "later" })).toBe(
    "Ada gave Bo the staff role.",
  );
  expect(roleSaid("assigned")).toBe(
    "Ada made Bo a coach for a deleted account.",
  );
  expect(roleSaid("cleared")).toBe(
    "Ada removed Bo as a coach for a deleted account.",
  );
});

it("HISTORY-01/02/03 words each new kind of entry, names its invoice and shows the reason (#873)", () => {
  const billing = {
    ...changeEntry,
    source: "billing" as const,
    actorName: "Ada",
    personFound: true,
    personName: "Bo",
    role: null,
    month: null,
    amountCents: 12000,
  };
  const id = "11111111-1111-4111-8111-111111111111",
    link = `<a href="/operator/invoices/${id}">INV-0007</a>`;
  const said = (action: string, extra = {}) =>
    changeText({ ...billing, action, ...extra });
  const invoice = { invoiceNumber: "INV-0007", invoiceId: id };
  expect(said("invoice_emailed", invoice)).toBe(
    `Ada emailed invoice ${link} of CAD 120.00 to Bo.`,
  );
  expect(said("invoice_email_unconfirmed", invoice)).toBe(
    `Ada tried to email invoice ${link} of CAD 120.00 to Bo; it isn't known whether the email was sent.`,
  );
  expect(said("invoice_email_simulated", invoice)).toBe(
    `Ada simulated emailing sample invoice ${link} of CAD 120.00 to Bo; no email went out.`,
  );
  // #922 ADMINNAME-01: the previous name, then the current one.
  const student = { ...billing, source: "student" as const, amountCents: null };
  expect(changeText({ ...student, action: "renamed", reason: "wk.<ch>" })).toBe(
    "Ada renamed “wk.&lt;ch&gt;” to Bo.",
  );
  expect(changeText({ ...student, action: "renamed", reason: null })).toBe(
    "Ada renamed a student with no name set to Bo.",
  );
  // #858 RESEND-02, #921 ADMINBILL-01: the fields changed, never the address.
  expect(said("invoice_marked_sent", invoice)).toBe(
    `Ada marked invoice ${link} of CAD 120.00 for Bo as sent; the student confirmed they received it.`,
  );
  // #883 REMIND-01/05/08: each reminder attempt, with the balance it named.
  expect(said("invoice_reminder_sent", invoice)).toBe(
    `Ada sent Bo a payment reminder for invoice ${link}, balance CAD 120.00.`,
  );
  expect(said("invoice_reminder_simulated", invoice)).toBe(
    `Ada simulated a payment reminder to Bo for sample invoice ${link}, balance CAD 120.00; no email went out.`,
  );
  expect(said("invoice_reminder_failed", invoice)).toBe(
    `Ada tried to send Bo a payment reminder for invoice ${link}; it was not sent.`,
  );
  expect(said("invoice_reminder_unconfirmed", invoice)).toBe(
    `Ada tried to send Bo a payment reminder for invoice ${link}; it isn't known whether it was sent.`,
  );
  expect(
    said("billing_details_set", {
      amountCents: null,
      reason: "company <name>, invoice email",
    }),
  ).toBe(
    "Ada changed the billing details for Bo (company &lt;name&gt;, invoice email).",
  );
  // HISTORY-02: a removed invoice keeps its number, with nothing to link to.
  expect(
    said("invoice_voided", {
      invoiceNumber: "INV-<7>",
      invoiceId: null,
      reason: "Duplicate",
    }),
  ).toBe(
    "Ada voided invoice INV-&lt;7&gt; of CAD 120.00 for Bo. Reason: Duplicate",
  );
  expect(said("payment_recorded", invoice)).toBe(
    `Ada recorded a payment of CAD 120.00 from Bo for invoice ${link}.`,
  );
  expect(said("payment_refunded", invoice)).toBe(
    `Ada recorded a refund of CAD 120.00 to Bo on invoice ${link}.`,
  );
  for (const [action, what] of [
    ["test_payment_received", "a simulated test payment"],
    ["test_payment_failed", "a simulated failed test payment"],
    ["test_refund_recorded", "a simulated test refund"],
  ])
    expect(said(action!, invoice)).toBe(
      `A signed test event recorded ${what} of CAD 120.00 for Bo on invoice ${link}; no money moved.`,
    );
  expect(said("monthly_invoice_issued", invoice)).toBe(
    `Ada issued Bo a monthly invoice ${link} of CAD 120.00.`,
  );
  expect(said("coaching_invoice_issued", invoice)).toBe(
    `Ada issued Bo an invoice ${link} for their coaching terms of CAD 120.00.`,
  );
  expect(
    said("issued_from_draft", {
      ...invoice,
      amountCents: null,
      month: "2026-11",
      reason: "Student away",
    }),
  ).toBe(
    `Ada issued the invoice ${link} for Bo for 2026-11 from their saved draft. Reason: Student away`,
  );
  expect(
    said("hours_overridden", {
      amountCents: null,
      month: "2026-11",
      reason: "Two sessions cancelled",
    }),
  ).toBe(
    "Ada changed the coaching hours Bo reported for 2026-11. Reason: Two sessions cancelled",
  );
  expect(said("terms_saved", { month: "2026-12-01" })).toBe(
    "Ada saved new coaching terms for Bo of CAD 120.00 starting 2026-12-01.",
  );
  expect(said("terms_saved")).toBe(
    "Ada saved new coaching terms for Bo of CAD 120.00.",
  );
  for (const [action, what] of [
    ["agreed_early_release", "an early release"],
    ["agreed_refund", "a refund"],
    ["agreed_other", "a change"],
  ])
    expect(said(action!, { amountCents: null, reason: "Moved" })).toBe(
      `Ada recorded ${what} agreed with Bo. Reason: Moved`,
    );
  // #859 PAYFIX-04: a reversal names the invoice and shows the reason.
  expect(
    said("payment_reversed", { ...invoice, reason: "Wrong invoice" }),
  ).toBe(
    `Ada reversed a payment of CAD 120.00 from Bo on invoice ${link} recorded by mistake; no money moved. Reason: Wrong invoice`,
  );
  expect(said("payment_reversed")).toBe(
    "Ada reversed a payment of CAD 120.00 from Bo recorded by mistake; no money moved.",
  );
  // #869 PLANADMIN-05: an administrator ended a plan, with the reason.
  expect(said("plan_withdrawn", { reason: "Wrong amount" })).toBe(
    "Ada withdrew a course proposal of CAD 120.00 for Bo. Reason: Wrong amount",
  );
  expect(said("agreement_cancelled", { reason: "Course ended" })).toBe(
    "Ada cancelled the monthly course agreement of CAD 120.00 for Bo from its next invoice. Reason: Course ended",
  );
  // HISTORY-01: the student cancelled their own plan, so no staff member is named.
  expect(said("monthly_plan_cancelled", { actorFound: false })).toBe(
    "Bo cancelled their monthly course plan of CAD 120.00.",
  );
  expect(said("one_time_plan_cancelled", { personFound: false })).toBe(
    "a deleted account cancelled their one-time course plan of CAD 120.00.",
  );
});

it("HISTORY-02/03 copies the invoice number onto the entry and keeps a trimmed reason (#873)", async () => {
  const calls: unknown[][] = [];
  const tx = {
    query: async (text: string, values?: unknown[]) => {
      calls.push([text, values]);
      return {};
    },
  };
  await logBillingChange(tx, "actor", "hours_returned", {
    memberId: "member",
    month: "2026-11",
    reason: "  Wrong month  ",
  });
  await logBillingChange(tx, "actor", "plan_offered", {
    memberId: "member",
    amountCents: 100,
    invoiceId: "invoice",
    reason: "   ",
  });
  await logInvoiceChange(tx, null, "test_payment_failed", "invoice", 5);
  await logInvoiceChange(
    tx,
    "actor",
    "invoice_voided",
    "invoice",
    5,
    " Duplicate ",
  );
  expect(calls.map(([, values]) => values)).toEqual([
    ["actor", "hours_returned", "member", "2026-11", null, null, "Wrong month"],
    ["actor", "plan_offered", "member", null, 100, "invoice", null],
    [null, "test_payment_failed", 5, "invoice", null],
    ["actor", "invoice_voided", 5, "invoice", "Duplicate"],
  ]);
  expect(String(calls[0]![0])).toContain(
    "(SELECT document->>'number' FROM simple_invoices WHERE id=$6)",
  );
  expect(String(calls[2]![0])).toContain("document->>'number'");
});

it("CHANGELOG-11 refuses a position with an impossible time", async () => {
  const { pool } = fakePool({ "FROM principals p": [actor()] });
  expect(
    await accountRoleAdmin(pool).changes(
      staff,
      Buffer.from("2026-13-45T99:00:00.000000Z|role|1").toString("base64url"),
    ),
  ).toEqual({ kind: "invalid" });
});
it("ITEM-04 a billing item change reads as one sentence naming the new item, with no Reason line", () => {
  expect(
    changeText({
      ...changeEntry,
      source: "billing",
      action: "billing_item_set",
      personFound: true,
      personName: "Mei",
      reason: "AI <engineering> coaching",
    }),
  ).toBe(
    "Ada &lt;b&gt; set the billing item for Mei to “AI &lt;engineering&gt; coaching”.",
  );
});
it("PERIODOPEN-02/03/04 #923 Change history says who opened or closed a billing period, company-wide or for one student", () => {
  const entry = (action: string, personFound = false) =>
    changeText({
      ...changeEntry,
      source: "billing",
      action,
      personFound,
      personName: personFound ? "Mei" : null,
      month: "2026-11-15",
    });
  expect(entry("period_opened")).toBe(
    "Ada &lt;b&gt; opened the billing period starting 2026-11-15 for students.",
  );
  expect(entry("period_closed")).toBe(
    "Ada &lt;b&gt; closed the billing period starting 2026-11-15 for students.",
  );
  expect(entry("student_period_opened", true)).toBe(
    "Ada &lt;b&gt; opened the billing period starting 2026-11-15 for Mei.",
  );
  expect(entry("student_period_closed", true)).toBe(
    "Ada &lt;b&gt; closed the billing period starting 2026-11-15 for Mei.",
  );
});
