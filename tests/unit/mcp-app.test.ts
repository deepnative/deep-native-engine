import request from "supertest";
import { expect, it, vi } from "vitest";
import type { AgentKeys } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import { COOKIE } from "../../src/session.ts";
import type { Store } from "../../src/store.ts";
import { accountPage } from "../../src/views.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #916 MCP-02/03/06 through the whole application: where the endpoint sits
// among the cookie, origin and CSRF checks. Every value here is invented.
const origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000",
  key = `dne_agent_${"c".repeat(64)}`,
  member = {
    id: "11111111-1111-4111-8111-111111111111",
    displayName: "Invented Student Sam",
    background: "explorer" as const,
    goal: "everyday" as const,
  };

function site(enabled = true) {
  const members = {
    session: vi.fn().mockResolvedValue({
      kind: "active",
      expiresAt: new Date(Date.now() + 3_600_000),
      deadline: Number.MAX_VALUE,
      learner: member,
    }),
    browserSession: vi.fn(),
  } as unknown as Store;
  const keys: AgentKeys = {
    open: vi.fn(async (presented: unknown) =>
      presented === key
        ? {
            kind: "ready" as const,
            token: "d".repeat(64),
            keyId: "22222222-2222-4222-8222-222222222222",
            canChange: false,
          }
        : { kind: "denied" as const },
    ),
    list: vi.fn(async () => ({
      kind: "ready" as const,
      value: [],
      administration: null,
      changes: [],
    })),
    allowAdministrator: vi.fn(),
    endAdministrator: vi.fn(),
    create: vi.fn(),
    revoke: vi.fn(),
  };
  return {
    keys,
    members,
    application: app(members, {
      origin,
      secret: "mcp-app-test",
      mode: "test",
      ...(enabled ? { agentKeys: keys } : {}),
    }),
  };
}
const call = (method: string, params: Record<string, unknown> = {}) => ({
  jsonrpc: "2.0",
  id: 1,
  method,
  params,
});

it("MCP-02 MCP-03 the endpoint answers a key, and nothing else: no cookie, no other site", async () => {
  const { application, keys, members } = site();
  await withLoopback(application, async (s) => {
    const listed = await request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer ${key}`)
      .send(call("tools/list"));
    expect(listed.status).toBe(200);
    expect(
      (listed.body.result.tools as { name: string }[]).map((t) => t.name),
    ).toContain("list_invoices");

    // No CSRF token or Origin is needed with a key, and none helps without.
    const cookieOnly = await request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Cookie", `${COOKIE}=${"a".repeat(64)}`)
      .set("Origin", origin)
      .send(call("tools/list"));
    expect(cookieOnly.status).toBe(401);
    expect(cookieOnly.headers["www-authenticate"]).toBe("Bearer");
    expect(keys.open).toHaveBeenLastCalledWith(undefined);
    // #959 MCPPROXY-04: nor does a cookie open anything when no origin is
    // named, as the hosted proxy now lets such a request through.
    const noOrigin = await request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Cookie", `${COOKIE}=${"a".repeat(64)}`)
      .send(call("tools/list"));
    expect(noOrigin.status).toBe(401);
    expect(keys.open).toHaveBeenLastCalledWith(undefined);
    expect(members.session).not.toHaveBeenCalled();

    const otherSite = await request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer ${key}`)
      .set("Origin", "https://elsewhere.example")
      .send(call("tools/list"));
    expect(otherSite.status).toBe(403);
    // The key, and the two cookie-only requests: never the other site's.
    expect(keys.open).toHaveBeenCalledTimes(3);

    const whoami = await request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer ${key}`)
      .set("Origin", origin)
      .send(call("tools/call", { name: "whoami", arguments: {} }));
    expect(whoami.body.result.structuredContent).toMatchObject({
      studentReference: member.id,
      displayName: "Invented Student Sam",
    });
  });
});

it("MCP-06 without the setting there is no endpoint and no link on My account", async () => {
  const { application } = site(false);
  await withLoopback(application, async (s) => {
    const off = await request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer ${key}`)
      .send(call("tools/list"));
    // Refused exactly like any address this site doesn't have.
    const unknown = await request(s)
      .post("/no-such-address")
      .set("Host", host)
      .send(call("tools/list"));
    expect(off.status).toBe(403);
    expect(off.text).toBe(unknown.text);
  });
  expect(accountPage(member, "csrf", "linked")).not.toContain("Agent access");
  expect(
    accountPage(member, "csrf", "linked", false, false, { agentKeys: true }),
  ).toContain('<a href="/account/agent-keys">Agent access</a>');
});
