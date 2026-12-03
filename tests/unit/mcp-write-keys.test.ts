import type { Server } from "node:http";
import express from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import {
  AGENT_CHANGE_DAYS,
  AGENT_CHANGES_KEPT,
  agentChangeLog,
  type AgentChanges,
} from "../../src/agent-changes.ts";
import {
  agentKeyStore,
  type AgentChangeEntry,
  type AgentKeyEntry,
  type AgentKeys,
} from "../../src/agent-keys.ts";
import { mountAgentKeys } from "../../src/agent-key-routes.ts";
import { agentKeysPage } from "../../src/agent-key-views.ts";
import { MCP_CHANGES_PER_MINUTE, mountMcp } from "../../src/mcp-routes.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";
import { WRITE_TOOL_NAMES } from "../../src/mcp-write-tools.ts";
import { cookieHash } from "../../src/member-sessions.ts";
import { closeLoopback, listenLoopback } from "../support/loopback-server.ts";

// #929 MCPWRITE-01/02/05: which keys can make changes, the record of the
// changes, and what Agent access says about both. Invented values.
const token = "a".repeat(64),
  memberId = "11111111-1111-4111-8111-111111111111",
  keyId = "22222222-2222-4222-8222-222222222222",
  secret = Buffer.alloc(32, 7),
  origin = "http://127.0.0.1:3000";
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
const change = (over: Partial<AgentChangeEntry> = {}): AgentChangeEntry => ({
  keyName: "Laptop",
  tool: "save_coaching_hours",
  outcome: "changed",
  occurredAt: new Date("2026-12-03T15:00:00Z"),
  ...over,
});
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;|&#\d+;/g, " ")
    .replace(/\s+/g, " ");

it("MCPWRITE-01 a key can make changes only when its owner said so as it was created, and the key check says which it is", async () => {
  let canChange: boolean | undefined;
  const { pool, query } = fakePool((sql, values) => {
    if (sql.includes("count(*)")) return { rows: [{ current: 0 }] };
    if (sql.includes("INSERT INTO agent_keys"))
      return { rows: [entry({ canChange: values![5] as boolean })] };
    if (sql.startsWith("UPDATE agent_keys k SET last_used_at"))
      return { rows: [{ id: keyId, account: "e".repeat(64), canChange }] };
    if (sql.includes("FROM agent_change_events")) return { rows: [change()] };
    return memberRow(sql);
  });
  const store = agentKeyStore(pool, secret);
  const stored = () =>
    (
      query.mock.calls.findLast(([sql]) =>
        sql.includes("INSERT INTO agent_keys"),
      )![1] as unknown[]
    )[5];
  await store.create(token, "Desk");
  expect(stored()).toBe(false);
  // Only the form's own true counts.
  await store.create(token, "Desk", "yes" as unknown as boolean);
  expect(stored()).toBe(false);
  const made = await store.create(token, "Desk", true);
  expect(stored()).toBe(true);
  expect(made).toMatchObject({ kind: "ready", entry: { canChange: true } });

  const key = `dne_agent_${"c".repeat(64)}`;
  // A key made before this change has no value: it stays read-only.
  expect(await store.open(key)).toMatchObject({ canChange: false });
  canChange = false;
  expect(await store.open(key)).toMatchObject({ canChange: false });
  canChange = true;
  expect(await store.open(key)).toMatchObject({ canChange: true });
  expect(query.mock.calls.at(-1)![0]).toContain('k.can_change AS "canChange"');
  expect(query.mock.calls.at(-1)![1]).toEqual([cookieHash(key)]);

  // The owner's list carries their agents' latest changes.
  const listed = await store.list(token);
  expect(listed).toMatchObject({ kind: "ready", changes: [change()] });
  const read = query.mock.calls.find(([sql]) =>
    sql.includes("FROM agent_change_events"),
  )!;
  expect(read[0]).toContain("LIMIT 20");
  expect(read[1]).toEqual([memberId]);
});

it("MCPWRITE-05 a change is recorded first, only for a working key that can make changes, and its outcome once", async () => {
  let rows: unknown[] = [{ memberId }],
    fail = "";
  const { pool, query } = fakePool((sql) => {
    if (fail && sql.startsWith(fail)) throw Error("down");
    return sql.startsWith("INSERT INTO agent_change_events")
      ? { rows }
      : undefined;
  });
  const log = agentChangeLog(pool);
  const begun = await log.begin(keyId, "save_coaching_hours");
  if (begun.kind !== "ready") throw Error("Not recorded");
  const [insert, values] = query.mock.calls[0]!;
  expect(values).toEqual([begun.id, keyId, "save_coaching_hours"]);
  // The same conditions the key check applies, and the key's own setting.
  expect(insert).toContain("k.can_change");
  expect(insert).toContain("k.revoked_at IS NULL");
  expect(insert).toContain("k.expires_at>clock_timestamp()");
  expect(insert).toContain("p.revoked_at IS NULL");
  expect(insert).toContain("w.deleting_at IS NULL");
  // No argument or member text has a column to go in.
  expect(insert).toContain("(id,principal_id,key_id,key_name,tool)");
  expect(query.mock.calls[1]).toEqual([
    expect.stringContaining("DELETE FROM agent_change_events"),
    [memberId, AGENT_CHANGE_DAYS, AGENT_CHANGES_KEPT],
  ]);

  await log.finish(begun.id, "changed");
  expect(query.mock.calls[2]).toEqual([
    expect.stringContaining("WHERE id=$1 AND outcome='started'"),
    [begun.id, "changed"],
  ]);

  // A revoked, expired or read-only key, or a signed-out owner: no row.
  rows = [];
  expect(await log.begin(keyId, "request_invoice")).toEqual({
    kind: "denied",
  });
  rows = [{ memberId }];
  // Tidying up failing does not stop the change; a failed write does.
  fail = "DELETE";
  expect((await log.begin(keyId, "request_invoice")).kind).toBe("ready");
  fail = "INSERT";
  expect(await log.begin(keyId, "request_invoice")).toEqual({
    kind: "unavailable",
  });
  // #932: one statement fills in both records' outcome.
  fail = "WITH listed AS (UPDATE";
  await expect(log.finish(begun.id, "refused")).resolves.toBeUndefined();
});

it("MCPWRITE-01 MCPWRITE-02 Agent access offers the box unticked, says which keys can make changes and lists the changes", () => {
  const page = agentKeysPage(
    [entry(), entry({ id: "k2", name: "Desk", canChange: true })],
    "csrf",
    origin,
    undefined,
    undefined,
    null,
    [
      change(),
      change({ tool: "request_invoice", outcome: "refused" }),
      change({ tool: "enrol_in_course", outcome: "uncertain" }),
      change({ tool: "a_later_tool", outcome: "started", keyName: "<Old>" }),
    ],
  );
  expect(page).toContain(
    '<input type="checkbox" name="changes" value="yes"><span>This key can also make changes',
  );
  expect(page).not.toContain("checked");
  const words = text(page);
  expect(words).toContain("A key only reads unless you tick the box");
  expect(words).toContain("Laptop Read only.");
  expect(words).toContain("Desk Can make changes.");
  expect(words).toContain("Changes your agents made");
  expect(words).toContain("Save my coaching hours, with key “Laptop”. Done.");
  expect(words).toContain(
    "Request my invoice, with key “Laptop”. Refused; nothing changed.",
  );
  expect(words).toContain(
    "Enrol in the course, with key “Laptop”. Outcome uncertain.",
  );
  expect(words).toContain("a_later_tool");
  expect(words).toContain("Outcome not recorded.");
  expect(page).toContain("&lt;Old&gt;");
  expect(text(agentKeysPage([entry()], "csrf", origin))).not.toContain(
    "Changes your agents made",
  );
  // A new key's warning says what it can do.
  const key = `dne_agent_${"c".repeat(64)}`;
  expect(
    text(agentKeysPage([], "csrf", origin, { key, name: "Desk" })),
  ).toContain("can read your account until");
  expect(
    text(
      agentKeysPage([], "csrf", origin, {
        key,
        name: "Desk",
        entry: entry({ canChange: true }),
      }),
    ),
  ).toContain("can read and change your account until");
  // An administrator is told an allowed key changes nothing unless they tick it.
  expect(
    text(
      agentKeysPage(
        [entry()],
        "csrf",
        origin,
        undefined,
        undefined,
        new Date(),
      ),
    ),
  ).toContain("It changes nothing unless you tick the box when you allow it");
});

it("MCPWRITE-01 the create form makes a key that can make changes only when its box is ticked", async () => {
  const create = vi.fn(
    async (_token: string, name: unknown, canChange?: boolean) => ({
      kind: "ready" as const,
      key: `dne_agent_${"c".repeat(64)}`,
      entry: entry({ name: name as string, canChange: canChange === true }),
    }),
  );
  const keys = {
    list: async () => ({
      kind: "ready",
      value: [],
      administration: null,
      changes: [change()],
    }),
    create,
  } as unknown as AgentKeys;
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((_req, res, next) => {
    res.locals.token = token;
    res.locals.csrf = "csrf-token";
    next();
  });
  mountAgentKeys(app, keys, { origin });
  const server = await listenLoopback(app);
  servers.push(server);
  const post = (body: Record<string, string>) =>
    request(server).post("/account/agent-keys").type("form").send(body);
  const plain = await post({ csrf: "csrf-token", name: "Desk" });
  expect(create).toHaveBeenLastCalledWith(token, "Desk", false);
  expect(text(plain.text)).toContain("can read your account until");
  expect(text(plain.text)).toContain("Changes your agents made");
  const able = await post({ csrf: "csrf-token", name: "Desk", changes: "yes" });
  expect(create).toHaveBeenLastCalledWith(token, "Desk", true);
  expect(text(able.text)).toContain("can read and change your account until");
  // Anything but the box's own value is refused before the store.
  create.mockClear();
  for (const changes of ["true", "on", ""])
    expect(
      (await post({ csrf: "csrf-token", name: "Desk", changes })).status,
    ).toBe(400);
  expect(create).not.toHaveBeenCalled();
});

it("MCPWRITE-01 MCPWRITE-05 the endpoint gives write tools only to a key that can make changes, and limits its changes a minute", async () => {
  let canChange = false;
  const begin = vi.fn(async () => ({ kind: "ready" as const, id: "row" })),
    finish = vi.fn(async () => undefined),
    save = vi.fn(async () => ({
      kind: "ready" as const,
      value: { name: "A", email: "a@example.invalid", company: "C" },
    }));
  const stores = {
    members: { session: vi.fn() },
    memberExport: {},
    changes: {
      billingProfiles: {
        read: async () => ({ kind: "ready", value: null }),
        save,
      },
    },
  } as unknown as McpStores;
  const keys = {
    open: async () => ({ kind: "ready", token, keyId, canChange }),
  } as unknown as AgentKeys;
  const serve = async (changes?: AgentChanges, changesPerMinute?: number) => {
    const app = express();
    mountMcp(app, { keys, origin, stores, changes, changesPerMinute });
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
  const billing = {
    name: "save_billing_details",
    arguments: { name: "A", email: "a@example.invalid", company: "C" },
  };
  const rpc = await serve({ begin, beginAdministrator: begin, finish }, 2);
  expect(await names(rpc)).toEqual(MCP_TOOL_NAMES);
  expect((await rpc("tools/call", billing)).body.error.code).toBe(-32602);
  expect(save).not.toHaveBeenCalled();

  canChange = true;
  expect(await names(rpc)).toEqual([...MCP_TOOL_NAMES, ...WRITE_TOOL_NAMES]);
  for (let i = 0; i < 2; i++)
    expect(
      (await rpc("tools/call", billing)).body.result.structuredContent,
    ).toMatchObject({ changed: true });
  expect(begin).toHaveBeenCalledWith(keyId, "save_billing_details");
  const third = (await rpc("tools/call", billing)).body.result;
  expect(third.isError).toBe(true);
  expect(third.content[0].text).toContain("too many changes in a minute");
  expect(save).toHaveBeenCalledTimes(2);
  expect(MCP_CHANGES_PER_MINUTE).toBe(30);

  // A site with no record of changes offers no write tool to any key.
  expect(await names(await serve())).toEqual(MCP_TOOL_NAMES);
});
