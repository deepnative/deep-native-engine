import type { Server } from "node:http";
import express from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import {
  AGENT_KEY_ENDED_KEPT,
  AGENT_KEY_LIMIT,
  agentKeyName,
  agentKeyStore,
  type AgentKeyEntry,
  type AgentKeys,
} from "../../src/agent-keys.ts";
import { mountAgentKeys } from "../../src/agent-key-routes.ts";
import { agentKeysPage, agentKeysRefusal } from "../../src/agent-key-views.ts";
import { config } from "../../src/config.ts";
import { accountHash, cookieHash } from "../../src/member-sessions.ts";
import { hash } from "../../src/store.ts";
import { closeLoopback, listenLoopback } from "../support/loopback-server.ts";

// #916 MCP-02/05/07: agent keys, their page and its forms. Invented values.
const token = "a".repeat(64),
  memberId = "11111111-1111-4111-8111-111111111111",
  keyId = "22222222-2222-4222-8222-222222222222",
  account = "e".repeat(64),
  secret = Buffer.alloc(32, 7),
  origin = "http://127.0.0.1:3000";

type Handler = (sql: string, values?: unknown[]) => unknown;
/** A pool whose one client answers each statement through `handler`. */
function fakePool(handler: Handler, connect?: () => Promise<unknown>) {
  const release = vi.fn();
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    const value = await handler(sql, values);
    return value ?? { rows: [] };
  });
  const pool = {
    connect: connect ?? (async () => ({ query, release })),
    query,
  } as unknown as Pool;
  return { pool, query, release };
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

it("MCP-07 a key name is one trimmed line of 1 to 60 characters", () => {
  expect(agentKeyName("  Laptop  ")).toBe("Laptop");
  expect(agentKeyName("x".repeat(60))).toHaveLength(60);
  expect(agentKeyName("x".repeat(61))).toBeNull();
  expect(agentKeyName("   ")).toBeNull();
  expect(agentKeyName("two\nlines")).toBeNull();
  expect(agentKeyName(7)).toBeNull();
});

it("MCP-07 the store lists, creates up to the limit and revokes only for the signed-in member", async () => {
  let current = 0;
  const { pool, query, release } = fakePool((sql, values) => {
    if (sql.includes("count(*)")) return { rows: [{ current }] };
    if (sql.includes("INSERT INTO agent_keys"))
      return { rows: [entry({ name: values![2] as string })] };
    if (sql.startsWith("SELECT k.id")) return { rows: [entry()] };
    if (sql.startsWith("UPDATE agent_keys SET revoked_at"))
      return {
        rows: values![1] === keyId ? [{ key_hash: "f".repeat(64) }] : [],
      };
    return memberRow(sql);
  });
  const store = agentKeyStore(pool, secret);
  // Bad input is refused before anything is read.
  expect(await store.list("not-a-session")).toEqual({ kind: "denied" });
  expect(await store.create(token, "")).toEqual({ kind: "invalid" });
  expect(await store.revoke(token, "not-an-id")).toEqual({ kind: "invalid" });
  expect(await store.revoke(token, 7)).toEqual({ kind: "invalid" });
  expect(query).not.toHaveBeenCalled();

  expect(await store.list(token)).toEqual({
    kind: "ready",
    value: [entry()],
    administration: null,
    changes: [],
  });
  expect(
    query.mock.calls.find(([sql]) => sql.includes("p.kind='member'"))![1],
  ).toEqual([hash(token)]);

  const created = await store.create(token, " Desk ");
  if (created.kind !== "ready") throw Error("No key");
  expect(created.key).toMatch(/^dne_agent_[a-f0-9]{64}$/);
  expect(created.entry.name).toBe("Desk");
  const insert = query.mock.calls.find(([sql]) =>
    sql.includes("INSERT INTO agent_keys"),
  )![1] as unknown[];
  // Only the key's fingerprint is stored, never the key.
  expect(insert).toEqual([
    memberId,
    insert[1],
    "Desk",
    cookieHash(created.key),
    30,
    // #929: a key is read-only unless its owner chose otherwise.
    false,
  ]);
  expect(JSON.stringify(query.mock.calls)).not.toContain(created.key);

  current = AGENT_KEY_LIMIT;
  expect(await store.create(token, "Sixth")).toEqual({ kind: "limit" });

  expect(await store.revoke(token, keyId)).toEqual({ kind: "ready" });
  // Someone else's key, or one already revoked, changes nothing.
  expect(
    await store.revoke(token, "33333333-3333-4333-8333-333333333333"),
  ).toEqual({ kind: "ready" });
  expect(query.mock.calls.some(([sql]) => sql === "ROLLBACK")).toBe(false);
  expect(release).toHaveBeenCalledWith(undefined);
});

it("MCP-07 the store says denied without a member and unavailable when the database fails", async () => {
  const none = fakePool(() => undefined);
  expect(await agentKeyStore(none.pool).list(token)).toEqual({
    kind: "denied",
  });
  expect(none.query.mock.calls.at(-1)![0]).toBe("ROLLBACK");
  // A member whose account is being deleted has no workspace to act in.
  const leaving = fakePool((sql) =>
    sql.includes("p.kind='member'") ? { rows: [{ id: memberId }] } : undefined,
  );
  expect(await agentKeyStore(leaving.pool).list(token)).toEqual({
    kind: "denied",
  });
  // The member is locked before the workspace, as everywhere else.
  const order = leaving.query.mock.calls.map(([sql]) => sql as string);
  expect(
    order.findIndex((sql) => sql.includes("p.kind='member'")),
  ).toBeLessThan(order.findIndex((sql) => sql.includes("FROM workspaces w")));
  expect(order.find((sql) => sql.includes("p.kind='member'"))).toContain(
    "FOR SHARE",
  );

  const down = fakePool(
    () => undefined,
    async () => {
      throw Error("down");
    },
  );
  expect(await agentKeyStore(down.pool).create(token, "Laptop")).toEqual({
    kind: "unavailable",
  });

  const broken = fakePool((sql) => {
    if (sql === "ROLLBACK") throw Error("rollback failed");
    if (sql.startsWith("SELECT k.id")) throw Error("read failed");
    return memberRow(sql);
  });
  expect(await agentKeyStore(broken.pool).list(token)).toEqual({
    kind: "unavailable",
  });
  expect(broken.release.mock.calls[0]![0]).toBeInstanceOf(Error);
});

it("MCP-02 MCP-05 opening a key checks it every time and hands the stores a value no cookie can carry", async () => {
  const key = `dne_agent_${"c".repeat(64)}`;
  let row: { id: string; account: string } | undefined = {
    id: keyId,
    account,
  };
  let fail = false;
  const { pool, query } = fakePool((sql) => {
    if (fail) throw Error("down");
    return sql.startsWith("UPDATE agent_keys k SET last_used_at")
      ? { rows: row ? [row] : [] }
      : memberRow(sql);
  });
  const store = agentKeyStore(pool, secret);
  for (const bad of [
    undefined,
    7,
    "c".repeat(64),
    "dne_agent_short",
    key + "0",
  ])
    expect(await store.open(bad)).toEqual({ kind: "denied" });
  expect(query).not.toHaveBeenCalled();

  const opened = await store.open(key);
  if (opened.kind !== "ready") throw Error("Key did not open");
  expect(query.mock.calls[0]![1]).toEqual([cookieHash(key)]);
  expect(opened.keyId).toBe(keyId);
  // A 64-hex value the stores accept, which is neither the key nor its
  // fingerprint, and differs under another process's secret.
  expect(opened.token).toMatch(/^[a-f0-9]{64}$/);
  expect(opened.token).not.toBe(key.slice(10));
  expect(opened.token).not.toBe(cookieHash(key));
  const elsewhere = await agentKeyStore(pool, Buffer.alloc(32, 8)).open(key);
  expect(elsewhere).not.toEqual(opened);
  // The stores now find the key's owner by it.
  expect(hash(opened.token)).toBe(account);

  // Revoking forgets it at once, in this process.
  const revoking = fakePool((sql) =>
    sql.startsWith("UPDATE agent_keys SET revoked_at")
      ? { rows: [{ key_hash: cookieHash(key) }] }
      : memberRow(sql),
  );
  await store.open(key);
  await agentKeyStore(revoking.pool, secret).revoke(token, keyId);
  expect(hash(opened.token)).toBe(cookieHash(opened.token));

  // A key that no longer passes is forgotten too, and so is a failed check.
  await store.open(key);
  row = undefined;
  expect(await store.open(key)).toEqual({ kind: "denied" });
  expect(accountHash(cookieHash(opened.token))).toBe(cookieHash(opened.token));
  row = { id: keyId, account };
  await store.open(key);
  fail = true;
  expect(await store.open(key)).toEqual({ kind: "unavailable" });
  expect(hash(opened.token)).toBe(cookieHash(opened.token));
});

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

it("MCP-07 the page explains keys, shows a new key once, and lists working and ended keys", () => {
  const none = text(agentKeysPage([], "csrf-token", origin));
  expect(none).toContain("You have no working keys.");
  expect(none).toContain("Create a key for 30 days");
  expect(none).toContain("A key only reads unless you tick the box");
  expect(none).not.toContain("Ended");
  expect(none).not.toContain("dne_agent_");

  const key = `dne_agent_${"c".repeat(64)}`;
  const html = agentKeysPage(
    [
      entry({ name: "<Laptop>", lastUsedAt: new Date("2026-12-02T00:00:00Z") }),
      entry({ name: "Old", current: false }),
      entry({
        name: "Gone",
        current: false,
        revokedAt: new Date("2026-12-02T00:00:00Z"),
      }),
    ],
    "csrf-token",
    origin,
    { key, name: "<Laptop>" },
  );
  const shown = text(html);
  expect(shown).toContain("Copy your new key now");
  expect(shown).toContain(`Authorization: Bearer ${key}`);
  expect(shown).toContain(`${origin}/mcp`);
  expect(shown).toContain("Last used");
  expect(shown).toContain("Never used.");
  expect(shown).toContain("Ended on");
  expect(shown).toContain("You revoked it on");
  expect(html).toContain("&lt;Laptop&gt;");
  expect(html).not.toContain("<Laptop>");
  expect(html).toContain(`action="/account/agent-keys/${keyId}/revoke"`);
  expect(html.match(/\/revoke"/g)).toHaveLength(1);

  expect(
    text(agentKeysPage([], "csrf-token", origin, undefined, "invalid")),
  ).toContain("Give it a name of 1 to 60 characters");
  const full = text(
    agentKeysPage(
      Array.from({ length: AGENT_KEY_LIMIT }, () => entry()),
      "csrf-token",
      origin,
      undefined,
      "limit",
    ),
  );
  expect(full).toContain("revoke one first");
  expect(full).toContain("Revoke one to create another.");
  expect(full).not.toContain("Create a key for 30 days");
  expect(agentKeysRefusal("invalid")[0]).toBe(400);
  expect(agentKeysRefusal("unavailable")[0]).toBe(503);
});

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(closeLoopback));
});
async function site(keys: AgentKeys | undefined) {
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
  return server;
}
const fakeKeys = (over: Partial<AgentKeys> = {}): AgentKeys => ({
  list: async () => ({
    kind: "ready",
    value: [entry()],
    administration: null,
    changes: [],
  }),
  allowAdministrator: async () => ({ kind: "ready" }),
  endAdministrator: async () => ({ kind: "ready" }),
  create: async (_token, name) => ({
    kind: "ready",
    key: `dne_agent_${"c".repeat(64)}`,
    entry: entry({ name: name as string }),
  }),
  revoke: async () => ({ kind: "ready" }),
  open: async () => ({ kind: "denied" }),
  ...over,
});

it("MCP-06 MCP-07 the Agent access forms create and revoke, and say plainly what went wrong", async () => {
  expect(
    (await request(await site(undefined)).get("/account/agent-keys")).status,
  ).toBe(404);
  const create = vi.fn(fakeKeys().create),
    revoke = vi.fn(fakeKeys().revoke);
  const app = await site(fakeKeys({ create, revoke }));
  const page = await request(app).get("/account/agent-keys");
  expect(page.status).toBe(200);
  expect(page.headers["cache-control"]).toBe("no-store");
  expect(page.text).toContain("Agent access");
  expect((await request(app).get("/account/agent-keys?x=1")).status).toBe(400);

  const made = await request(app)
    .post("/account/agent-keys")
    .type("form")
    .send({ csrf: "csrf-token", name: "Desk" });
  expect(made.status).toBe(200);
  expect(made.headers["cache-control"]).toBe("no-store");
  expect(made.text).toContain(`dne_agent_${"c".repeat(64)}`);
  expect(create).toHaveBeenCalledWith(token, "Desk", false);
  // Unknown fields and repeated fields are refused before the store.
  for (const body of ["name=Desk&other=1", "name=a&name=b"])
    expect(
      (await request(app).post("/account/agent-keys").type("form").send(body))
        .status,
    ).toBe(400);
  expect(create).toHaveBeenCalledTimes(1);

  const gone = await request(app)
    .post(`/account/agent-keys/${keyId}/revoke`)
    .type("form")
    .send({ csrf: "csrf-token" });
  expect(gone.status).toBe(303);
  expect(gone.headers.location).toBe("/account/agent-keys");
  expect(revoke).toHaveBeenCalledWith(token, keyId);
  expect(
    (
      await request(app)
        .post(`/account/agent-keys/${keyId}/revoke`)
        .type("form")
        .send({ extra: "1" })
    ).status,
  ).toBe(400);

  for (const [kind, status] of [
    ["invalid", 422],
    ["limit", 422],
    ["unavailable", 503],
    ["denied", 303],
  ] as const) {
    const refused = await request(
      await site(fakeKeys({ create: async () => ({ kind }) })),
    )
      .post("/account/agent-keys")
      .type("form")
      .send({ name: "Desk" });
    expect(refused.status).toBe(status);
    expect(refused.text).not.toContain("dne_agent_");
  }
  for (const [kind, status] of [
    ["invalid", 400],
    ["unavailable", 503],
    ["denied", 303],
  ] as const)
    expect(
      (
        await request(await site(fakeKeys({ revoke: async () => ({ kind }) })))
          .post(`/account/agent-keys/${keyId}/revoke`)
          .type("form")
          .send({})
      ).status,
    ).toBe(status);
  for (const [kind, status] of [
    ["unavailable", 503],
    ["denied", 303],
  ] as const)
    expect(
      (
        await request(
          await site(fakeKeys({ list: async () => ({ kind }) })),
        ).get("/account/agent-keys")
      ).status,
    ).toBe(status);
});

it("MCP-06 the setting is off unless DNE_MCP is enabled, and anything else is refused", () => {
  const env = {
    DNE_DATABASE_URL: "postgresql://dne:x@127.0.0.1:5432/dne_dev",
    DNE_APP_MODE: "demo",
  };
  expect(config(env).mcp).toBe(false);
  expect(config({ ...env, DNE_MCP: "disabled" }).mcp).toBe(false);
  expect(config({ ...env, DNE_MCP: "enabled" }).mcp).toBe(true);
  expect(() => config({ ...env, DNE_MCP: "yes" })).toThrow(
    "DNE_MCP must be enabled or disabled.",
  );
});

it("MCP-07 a new key's instructions give the site's address at the time of the request", async () => {
  // Runtime fills in the bound address after the routes are mounted.
  const app = express(),
    late = { origin: "http://127.0.0.1:0" };
  app.use(express.urlencoded({ extended: false }));
  app.use((_req, res, next) => {
    res.locals.token = token;
    res.locals.csrf = "csrf-token";
    next();
  });
  mountAgentKeys(app, fakeKeys(), late);
  const server = await listenLoopback(app);
  servers.push(server);
  late.origin = origin;
  const made = await request(server)
    .post("/account/agent-keys")
    .type("form")
    .send({ name: "Laptop" });
  expect(made.text).toContain(`<code>${origin}/mcp</code>`);
  expect(made.text).not.toContain("127.0.0.1:0");
});

it("MCP-07 a key that was just created is shown even when the list can't be read, and old ended keys are removed", async () => {
  // The answer to the form is the only place the key ever appears.
  for (const kind of ["unavailable", "denied"] as const) {
    const made = await request(
      await site(fakeKeys({ list: async () => ({ kind }) })),
    )
      .post("/account/agent-keys")
      .type("form")
      .send({ name: "Laptop" });
    expect(made.status).toBe(200);
    expect(made.text).toContain(`dne_agent_${"c".repeat(64)}`);
    expect(made.text).toContain("Revoke Laptop");
  }
  const { pool, query } = fakePool((sql, values) => {
    if (sql.includes("count(*)")) return { rows: [{ current: 0 }] };
    if (sql.includes("INSERT INTO agent_keys"))
      return { rows: [entry({ name: values![2] as string })] };
    return memberRow(sql);
  });
  await agentKeyStore(pool).create(token, "Laptop");
  const prune = query.mock.calls.find(([sql]) =>
    sql.startsWith("DELETE FROM agent_keys"),
  )!;
  expect(prune[1]).toEqual([memberId, AGENT_KEY_ENDED_KEPT]);
  // Working keys are listed first, and a key made before the account's one
  // browser signed out stops with it.
  const sql = query.mock.calls.map(([text]) => text).join("\n");
  expect(sql).toContain("p.token_hash,t.now");
  const { pool: reads, query: read } = fakePool((text) =>
    text.startsWith("SELECT k.id") ? { rows: [] } : memberRow(text),
  );
  await agentKeyStore(reads).list(token);
  expect(
    read.mock.calls.find(([text]) => text.startsWith("SELECT k.id"))![0],
  ).toContain("ORDER BY current DESC");
});
