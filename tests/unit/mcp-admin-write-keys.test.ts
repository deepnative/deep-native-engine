import type { Server } from "node:http";
import express from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { agentChangeLog, type AgentChanges } from "../../src/agent-changes.ts";
import {
  agentKeyStore,
  type AgentKeyEntry,
  type AgentKeys,
} from "../../src/agent-keys.ts";
import { mountAgentKeys } from "../../src/agent-key-routes.ts";
import { agentKeysPage } from "../../src/agent-key-views.ts";
import { ADMIN_TOOL_NAMES } from "../../src/mcp-admin-tools.ts";
import {
  ADMIN_CHANGES_ENDED,
  ADMIN_WRITE_TOOL_NAMES,
} from "../../src/mcp-admin-write-tools.ts";
import { mountMcp } from "../../src/mcp-routes.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";
import { WRITE_TOOL_NAMES } from "../../src/mcp-write-tools.ts";
import { cookieHash } from "../../src/member-sessions.ts";
import {
  changeText,
  type ChangeEntry,
} from "../../src/staff-change-history.ts";
import { STAFF_COOKIE } from "../../src/staff-entry-selection.ts";
import { closeLoopback, listenLoopback } from "../support/loopback-server.ts";

// #932 MCPADMW-01/02/05: which allowance lets a key make administrator
// changes, the record of those changes, and what Agent access and Change
// history say. Invented values.
const member = "a".repeat(64),
  staff = "b".repeat(64),
  memberId = "11111111-1111-4111-8111-111111111111",
  keyId = "22222222-2222-4222-8222-222222222222",
  staffId = "33333333-3333-4333-8333-333333333333",
  invoiceId = "44444444-4444-4444-8444-444444444444",
  secret = Buffer.alloc(32, 7),
  origin = "http://127.0.0.1:3000",
  until = new Date("2026-12-03T20:00:00Z");
const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await closeLoopback(server);
});
function fakePool(handler: (sql: string, values?: unknown[]) => unknown) {
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    const value = await handler(sql, values);
    return value ?? { rows: [] };
  });
  const pool = {
    connect: async () => ({ query, release: vi.fn() }),
    query,
  } as unknown as Pool;
  return { pool, query };
}
const memberRow = (sql: string) =>
  sql.includes("p.kind='member'") || sql.includes("FROM workspaces w")
    ? { rows: [{ id: memberId }] }
    : undefined;
const entry = (over: Partial<AgentKeyEntry> = {}): AgentKeyEntry => ({
  id: keyId,
  name: "Laptop",
  createdAt: new Date("2026-12-01T00:00:00Z"),
  expiresAt: new Date("2026-12-31T00:00:00Z"),
  revokedAt: null,
  lastUsedAt: null,
  current: true,
  administratorUntil: null,
  canChange: false,
  administratorChanges: false,
  ...over,
});
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;|&#\d+;/g, " ")
    .replace(/\s+/g, " ");

it("MCPADMW-02 allowing with changes is stored and recorded only for a key that can make changes, and opening says so only then", async () => {
  let canChange = false,
    opened: Record<string, unknown> = {};
  const { pool, query } = fakePool((sql) => {
    if (sql.includes("FROM administrator_sessions a") && sql.includes("$3"))
      return { rows: [{ staffId, until }] };
    if (sql.startsWith('SELECT k.can_change AS "canChange" FROM agent_keys k'))
      return { rows: [{ canChange }] };
    if (sql.startsWith("UPDATE agent_keys k SET last_used_at"))
      return { rows: [{ id: keyId, account: "e".repeat(64), ...opened }] };
    return memberRow(sql);
  });
  const store = agentKeyStore(pool, secret);
  // A read-only key is never allowed to make administrator changes.
  expect(await store.allowAdministrator(member, staff, keyId, true)).toEqual({
    kind: "invalid",
  });
  expect(
    query.mock.calls.some(([sql]) => sql.includes("INSERT INTO agent_key")),
  ).toBe(false);
  canChange = true;
  expect(await store.allowAdministrator(member, staff, keyId, true)).toEqual({
    kind: "ready",
  });
  const allowed = query.mock.calls.find(([sql]) =>
    sql.includes("INSERT INTO agent_key_administration("),
  )!;
  expect(allowed[1]).toEqual([keyId, staffId, true]);
  // Allowing again replaces the choice, so leaving the box out removes it.
  expect(allowed[0]).toContain("can_change=excluded.can_change");
  expect(
    query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO agent_key_administration_events"),
    )![1],
  ).toEqual([staffId, "allowed", until, true]);

  // Opening: both the key and its live allowance must say so.
  const key = `dne_agent_${"c".repeat(64)}`;
  const open = async (row: Record<string, unknown>) => {
    opened = row;
    return store.open(key);
  };
  const live = "9".repeat(64);
  expect(
    await open({
      canChange: true,
      administrator: live,
      administratorChanges: true,
    }),
  ).toMatchObject({ administratorChanges: true });
  expect(
    await open({
      canChange: true,
      administrator: live,
      administratorChanges: false,
    }),
  ).toMatchObject({ administratorChanges: false });
  expect(
    await open({
      canChange: false,
      administrator: live,
      administratorChanges: true,
    }),
  ).toMatchObject({ administratorChanges: false });
  // No live allowance: nothing about administration at all.
  const none = await open({ canChange: true, administratorChanges: null });
  expect(none).not.toHaveProperty("administratorToken");
  expect(none).not.toHaveProperty("administratorChanges");
  const sql = query.mock.calls.at(-1)![0] as string;
  expect(query.mock.calls.at(-1)![1]).toEqual([cookieHash(key)]);
  // The allowance's own setting, read under the same fence as the session.
  expect(sql).toContain("SELECT g.can_change FROM agent_key_administration g");
  expect(sql).toContain("SELECT g.allowed_at FROM agent_key_administration g");
  expect(sql.match(/authorized_staff_profiles/g)).toHaveLength(3);
  expect(sql.match(/g\.ended_at IS NULL/g)).toHaveLength(3);
  // Which allowance it is: allowing again starts another.
  expect(
    await open({
      canChange: true,
      administrator: live,
      administratorChanges: true,
      administratorSince: new Date(1234),
    }),
  ).toMatchObject({ administratorSince: "1234" });
});

it("MCPADMW-05 an administrator change is recorded first in both records, only under a live allowance with changes, and its outcome once", async () => {
  let rows: unknown[] = [{ memberId }];
  const { pool, query } = fakePool((sql) =>
    sql.startsWith("WITH ok AS") ? { rows } : undefined,
  );
  const log = agentChangeLog(pool);
  const begun = await log.beginAdministrator(keyId, "admin_record_payment");
  if (begun.kind !== "ready") throw Error("Not recorded");
  const [insert, values] = query.mock.calls[0]!;
  expect(values).toEqual([begun.id, keyId, "admin_record_payment"]);
  // The key works and can make changes, as for a student's change.
  expect(insert).toContain("k.can_change");
  expect(insert).toContain("k.revoked_at IS NULL");
  expect(insert).toContain("p.revoked_at IS NULL");
  // And its allowance, made with changes, is live under the pages' fence.
  expect(insert).toContain("g.can_change");
  expect(insert).toContain("g.ended_at IS NULL");
  expect(insert).toContain("a.revoked_at IS NULL");
  expect(insert).toContain("a.expires_at>clock_timestamp()");
  expect(insert).toContain("f.role='platform_admin'");
  // Both rows in one statement, each only when the allowance was found.
  expect(insert).toContain(
    "INSERT INTO agent_change_events(id,principal_id,key_id,key_name,tool)",
  );
  expect(insert).toContain(
    "INSERT INTO agent_administrator_change_events(change_id,actor_id,tool)",
  );
  expect(insert.match(/WHERE staff IS NOT NULL/g)).toHaveLength(3);

  await log.finish(begun.id, "changed");
  const [finish, finished] = query.mock.calls.at(-1)!;
  expect(finished).toEqual([begun.id, "changed"]);
  expect(finish).toContain(
    "UPDATE agent_administrator_change_events SET outcome=$2",
  );
  expect(finish).toContain("WHERE change_id=$1 AND outcome='started'");
  expect(finish).toContain("UPDATE agent_change_events SET outcome=$2");

  // No live allowance with changes: no row, so no change.
  rows = [];
  expect(await log.beginAdministrator(keyId, "admin_void_invoice")).toEqual({
    kind: "denied",
  });
});

it("MCPADMW-02 the allow form passes the box only as ticked, and Agent access offers it only for a key that can make changes", async () => {
  const keys = {
    list: async () => ({
      kind: "ready",
      value: [],
      administration: null,
      changes: [],
    }),
    allowAdministrator: vi.fn(async () => ({ kind: "ready" })),
  } as unknown as AgentKeys;
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((_req, res, next) => {
    res.locals.token = member;
    res.locals.csrf = "csrf-token";
    next();
  });
  mountAgentKeys(app, keys, { origin });
  const server = await listenLoopback(app);
  servers.push(server);
  const post = (body: Record<string, string>) =>
    request(server)
      .post(`/account/agent-keys/${keyId}/administrator`)
      .set("Cookie", `${STAFF_COOKIE}=${staff}`)
      .type("form")
      .send(body);
  expect((await post({ csrf: "csrf-token" })).status).toBe(303);
  expect(keys.allowAdministrator).toHaveBeenLastCalledWith(
    member,
    staff,
    keyId,
    false,
  );
  expect((await post({ csrf: "csrf-token", changes: "yes" })).status).toBe(303);
  expect(keys.allowAdministrator).toHaveBeenLastCalledWith(
    member,
    staff,
    keyId,
    true,
  );
  // Anything but the box's own value is refused before the store.
  vi.mocked(keys.allowAdministrator).mockClear();
  for (const changes of ["true", "on", ""])
    expect((await post({ csrf: "csrf-token", changes })).status).toBe(400);
  expect(keys.allowAdministrator).not.toHaveBeenCalled();

  const page = (items: AgentKeyEntry[]) =>
    agentKeysPage(items, "csrf", origin, undefined, undefined, until);
  const box = 'name="changes" value="yes"';
  // Unticked, and only on the allow form of a key that can make changes.
  const able = page([entry({ canChange: true })]);
  expect(able.split(box)).toHaveLength(3);
  expect(able).not.toContain("checked");
  expect(text(able)).toContain("Also let this key make administrator changes");
  expect(page([entry()]).split(box)).toHaveLength(2);
  expect(text(page([entry()]))).toContain(
    "It changes nothing unless you tick the box when you allow it",
  );
  // An allowed key says which it is.
  expect(
    text(page([entry({ administratorUntil: until, canChange: true })])),
  ).toContain("or until you end administration. It reads only.");
  expect(
    text(
      page([
        entry({
          administratorUntil: until,
          canChange: true,
          administratorChanges: true,
        }),
      ]),
    ),
  ).toContain("This key can also make administrator changes.");
  // The owner's list of changes names an administrator tool by its title.
  expect(
    text(
      agentKeysPage([entry()], "csrf", origin, undefined, undefined, null, [
        {
          keyName: "Laptop",
          tool: "admin_record_payment",
          outcome: "changed",
          occurredAt: until,
        },
      ]),
    ),
  ).toContain("Record a payment, with key “Laptop”. Done.");
});

it("MCPADMW-06 Change history says an agent key was used, which action and how it ended, and never the key's name", () => {
  const line = (over: Partial<ChangeEntry>) =>
    changeText({
      source: "agentchange",
      action: "admin_record_payment",
      at: until,
      actorFound: true,
      actorName: "Invented Owner",
      personFound: false,
      personName: null,
      holderFound: false,
      holderName: null,
      role: null,
      month: null,
      amountCents: null,
      reason: "changed",
      ...over,
    });
  expect(line({})).toBe(
    "Invented Owner used one of their agent keys: Record a payment. Done.",
  );
  expect(line({ reason: "refused" })).toContain("Refused; nothing changed.");
  expect(line({ reason: "uncertain" })).toContain("The outcome is uncertain.");
  expect(line({ reason: "started" })).toContain("was not recorded.");
  expect(line({ reason: null })).toContain("was not recorded.");
  expect(line({ reason: "something-new" })).toContain("was not recorded.");
  // A tool this version doesn't know is still shown, escaped.
  expect(line({ action: "admin_<later>" })).toContain("admin_&lt;later&gt;.");
  expect(line({ actorFound: false })).toContain("A former administrator used");
  // Allowing with changes says so; without, it reads as before.
  const allowed = (role: string | null) =>
    line({ source: "agent", action: "allowed", role, reason: "until 20:00" });
  expect(allowed("changes")).toBe(
    "Invented Owner allowed one of their agent keys to use administrator tools and make administrator changes, until 20:00.",
  );
  expect(allowed(null)).toBe(
    "Invented Owner allowed one of their agent keys to use administrator tools, until 20:00.",
  );
});

it("MCPADMW-01 MCPADMW-05 the endpoint gives administrator write tools only under an allowance with changes, and records them as administrator changes", async () => {
  let opened: Record<string, unknown> = {};
  const begin = vi.fn(async () => ({ kind: "ready" as const, id: "row" })),
    beginAdministrator = vi.fn(async () => ({
      kind: "ready" as const,
      id: "admin-row",
    })),
    finish = vi.fn(async () => undefined),
    markSent = vi.fn(async () => ({ kind: "denied" as const }));
  const stores = {
    members: { session: vi.fn() },
    memberExport: {},
    adminChanges: {
      invoices: {
        invoice: async () => ({
          kind: "ready",
          value: {
            id: invoiceId,
            revision: 1,
            totalCents: 100,
            paidCents: 0,
            voidReason: null,
            delivery: "unconfirmed",
            document: { number: "N", billedTo: "B" },
          },
        }),
        markSent,
      },
    },
  } as unknown as McpStores;
  const keys = {
    open: async () => ({ kind: "ready", token: member, keyId, ...opened }),
  } as unknown as AgentKeys;
  const serve = async (changes?: AgentChanges, withStores = stores) => {
    const app = express();
    mountMcp(app, { keys, origin, stores: withStores, changes });
    const server = await listenLoopback(app);
    servers.push(server);
    return (method: string, params?: unknown) =>
      request(server)
        .post("/mcp")
        .set("Authorization", "Bearer x")
        .send({ jsonrpc: "2.0", id: 1, method, params });
  };
  const names = async (rpc: Awaited<ReturnType<typeof serve>>) =>
    ((await rpc("tools/list")).body.result.tools as { name: string }[]).map(
      (t) => t.name,
    );
  const rpc = await serve({ begin, beginAdministrator, finish });
  const reading = [...MCP_TOOL_NAMES, ...WRITE_TOOL_NAMES, ...ADMIN_TOOL_NAMES];
  // Allowed to read, and able to change its owner's own account: no more.
  opened = { canChange: true, administratorToken: staff };
  expect(await names(rpc)).toEqual(reading);
  opened = { ...opened, administratorChanges: false };
  expect(await names(rpc)).toEqual(reading);
  const mark = { name: "admin_mark_invoice_sent", arguments: { invoiceId } };
  expect((await rpc("tools/call", mark)).body.error.code).toBe(-32602);

  opened = { ...opened, administratorChanges: true };
  expect(await names(rpc)).toEqual([...reading, ...ADMIN_WRITE_TOOL_NAMES]);
  const first = (await rpc("tools/call", mark)).body.result;
  expect(first.structuredContent).toMatchObject({ changed: false });
  const second = (
    await rpc("tools/call", {
      ...mark,
      arguments: {
        invoiceId,
        confirmationCode: first.structuredContent.confirmationCode,
      },
    })
  ).body.result;
  // Recorded as an administrator change, never as the student's own.
  expect(beginAdministrator).toHaveBeenCalledWith(
    keyId,
    "admin_mark_invoice_sent",
  );
  expect(begin).not.toHaveBeenCalled();
  expect(markSent).toHaveBeenCalledWith(staff, expect.anything());
  // The store said the session is over: said in the administrator's words.
  expect(second.content[0].text).toBe(ADMIN_CHANGES_ENDED);
  expect(finish).toHaveBeenCalledWith("admin-row", "refused");

  // A code belongs to the allowance it was given under: after End and
  // Allow again, the same key's earlier code is not accepted.
  const recorded = beginAdministrator.mock.calls.length;
  opened = { ...opened, administratorSince: "1" };
  const earlier = (await rpc("tools/call", mark)).body.result;
  opened = { ...opened, administratorSince: "2" };
  const later = (
    await rpc("tools/call", {
      ...mark,
      arguments: {
        invoiceId,
        confirmationCode: earlier.structuredContent.confirmationCode,
      },
    })
  ).body.result;
  expect(later.isError).toBe(true);
  expect(beginAdministrator).toHaveBeenCalledTimes(recorded);
  // An allowance that says changes, for a key that can't make any: none.
  opened = {
    canChange: false,
    administratorToken: staff,
    administratorChanges: true,
  };
  expect(await names(rpc)).toEqual([...MCP_TOOL_NAMES, ...ADMIN_TOOL_NAMES]);
  expect((await rpc("tools/call", mark)).body.error.code).toBe(-32602);
  opened = { ...opened, canChange: true };

  // A site with no record of changes, or no stores for them, changes nothing.
  expect(await names(await serve())).toEqual([
    ...MCP_TOOL_NAMES,
    ...ADMIN_TOOL_NAMES,
  ]);
  const bare = await serve({ begin, beginAdministrator, finish }, {
    members: { session: vi.fn() },
    memberExport: {},
  } as unknown as McpStores);
  expect(
    (await bare("tools/call", mark)).body.result.content[0].text,
  ).toContain("isn't set up");
});
