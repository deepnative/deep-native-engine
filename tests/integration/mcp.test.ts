import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  AGENT_KEY_ENDED_KEPT,
  AGENT_KEY_LIMIT,
  agentKeyStore,
} from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import { billingProfileStore } from "../../src/billing-profile.ts";
import { coachingAgreedChangesStore } from "../../src/coaching-agreed-changes.ts";
import { coachingTermsStore } from "../../src/coaching-terms.ts";
import { MCP_TOOL_NAMES } from "../../src/mcp-tools.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { programEnrollmentStore } from "../../src/program-enrollments.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import { migrate, store } from "../../src/store.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { openStartedPeriods } from "../support/billing-periods.ts";
import { signOutMember } from "../../src/member-email-access.ts";
import { withLoopback } from "../support/loopback-server.ts";
import { binaryBody, pdfText } from "../support/pdf-text.ts";

// #916 MCP-01..08 on real PostgreSQL through the real stores: agent keys on
// My account and the MCP endpoint's student read tools. Invented people only.
const pool = testPool(),
  members = store(pool),
  invoices = simpleInvoiceStore(pool, {
    sample: true,
    issuer: "Invented coaching issuer",
    instructions: "Sample only; do not pay.",
  }),
  keySecret = Buffer.alloc(32, 9),
  keys = agentKeyStore(pool, keySecret),
  secret = "mcp-integration-test",
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000",
  options = {
    origin,
    secret,
    mode: "test" as const,
    simpleInvoices: invoices,
    billingProfiles: billingProfileStore(pool),
    coachingTerms: coachingTermsStore(pool),
    agreedChanges: coachingAgreedChangesStore(pool),
    programs: programEnrollmentStore(pool, "test"),
    memberExport: memberExportStore(pool),
  },
  application = app(members, { ...options, agentKeys: keys }),
  auth = authorizationStore(pool);
let admin: string, week: string;
const ready = <T>(result: InvoiceResult<T>): T => {
  if (result.kind !== "ready")
    throw Error(`Expected ready, got ${result.kind}`);
  return result.value;
};
async function member(name = "Invented Student Sam") {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const s = await members.session(token, "account");
  if (s.kind !== "active") throw Error("Invented member missing");
  await pool.query("UPDATE learners SET display_name=$2 WHERE id=$1", [
    s.learner.id,
    name,
  ]);
  return { token, id: s.learner.id };
}
/** The previous period's 3 h 30 min at CAD 120.00, requested and issued. */
async function invoiced(m: { token: string; id: string }) {
  const rate = ready(
    await invoices.setCoachingRate(admin, {
      ownerId: m.id,
      effectiveMonth: week.slice(0, 7),
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  const saved = ready(
    await invoices.saveCoaching(m.token, {
      month: week,
      minutes: 210,
      expectedRevision: 0,
      operationId: randomUUID(),
      name: "Invented student",
      email: "student@example.invalid",
      company: "Invented Co",
    }),
  );
  const submitted = ready(
    await invoices.submitCoaching(m.token, {
      month: week,
      rateId: rate.rateId,
      sample: true,
      expectedRevision: saved.revision,
      operationId: randomUUID(),
    }),
  );
  return ready(
    await invoices.issueCoaching(admin, {
      ownerId: m.id,
      month: week,
      expectedRevision: submitted.revision,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  ).invoiceId;
}
const page = (path: string, token: string, target = application) =>
  withLoopback(target, (s) =>
    request(s).get(path).set("Host", host).set("Cookie", `${COOKIE}=${token}`),
  );
const form = (path: string, token: string, fields: Record<string, string>) =>
  withLoopback(application, (s) =>
    request(s)
      .post(path)
      .set("Host", host)
      .set("Origin", origin)
      .set("Cookie", `${COOKIE}=${token}`)
      .type("form")
      .send({ csrf: csrf(token, secret), ...fields }),
  );
/** Create a key through the Agent access form and read it off the page. */
async function createKey(token: string, name = "Laptop") {
  const created = await form("/account/agent-keys", token, { name });
  expect(created.status).toBe(200);
  const key = /dne_agent_[a-f0-9]{64}/.exec(created.text)?.[0];
  if (!key) throw Error("No key on the page");
  return key;
}
const mcp = (
  key: string | undefined,
  method: string,
  params: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) =>
  withLoopback(application, (s) => {
    const sent = request(s).post("/mcp").set("Host", host).set(headers);
    if (key !== undefined) void sent.set("Authorization", `Bearer ${key}`);
    return sent.send({ jsonrpc: "2.0", id: 1, method, params });
  });
const tool = async (
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const answered = await mcp(key, "tools/call", { name, arguments: args });
  expect(answered.status).toBe(200);
  return answered.body.result as {
    isError?: boolean;
    content: {
      type: string;
      text?: string;
      resource?: { uri: string; mimeType: string; blob: string };
    }[];
    structuredContent?: Record<string, unknown>;
  };
};

beforeAll(async () => {
  await migrate(pool);
  await openStartedPeriods(pool);
  admin = randomBytes(32).toString("hex");
  await auth.provisionStaff(
    admin,
    "platform_admin",
    new Date(Date.now() + 3600000),
  );
  // The previous company-wide two-week period, which has ended in Toronto.
  ({ week } = (
    await pool.query<{ week: string }>(
      "SELECT to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14))-14,'YYYY-MM-DD') AS week",
    )
  ).rows[0]!);
});
afterAll(() => pool.end());

// One of supertest's verbs, chosen by name.
const verb = (
  agent: ReturnType<typeof request>,
  method: "get" | "delete" | "put" | "patch",
) => agent[method].bind(agent);

it("MCP-07 a student creates a key on Agent access, sees it once, and it is stored only as a fingerprint", async () => {
  const m = await member();
  const account = await page("/account", m.token);
  expect(account.text).toContain(
    '<a href="/account/agent-keys">Agent access</a>',
  );
  const empty = await page("/account/agent-keys", m.token);
  expect(empty.status).toBe(200);
  expect(empty.text).toContain("You have no working keys.");

  const key = await createKey(m.token, "  Laptop  ");
  const stored = (
    await pool.query<{ name: string; key_hash: string; days: number }>(
      "SELECT name,key_hash,round(extract(epoch FROM expires_at-created_at)/86400)::integer AS days FROM agent_keys WHERE principal_id=$1",
      [m.id],
    )
  ).rows;
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ name: "Laptop", days: 30 });
  expect(stored[0]!.key_hash).not.toContain(key.slice(10));
  // Opening the page again lists the key by name and never shows it.
  const listed = await page("/account/agent-keys", m.token);
  expect(listed.text).toContain("<strong>Laptop</strong>");
  expect(listed.text).toContain("Never used.");
  expect(listed.text).not.toContain("dne_agent_");

  // A form without the form token creates nothing.
  const forged = await withLoopback(application, (s) =>
    request(s)
      .post("/account/agent-keys")
      .set("Host", host)
      .set("Origin", origin)
      .set("Cookie", `${COOKIE}=${m.token}`)
      .type("form")
      .send({ name: "Forged" }),
  );
  expect(forged.status).toBe(403);
  // A blank name is refused; a sixth working key is refused until one goes.
  const blank = await form("/account/agent-keys", m.token, { name: "   " });
  expect(blank.status).toBe(422);
  for (let n = 2; n <= AGENT_KEY_LIMIT; n += 1)
    await createKey(m.token, `Key ${n}`);
  const sixth = await form("/account/agent-keys", m.token, { name: "Sixth" });
  expect(sixth.status).toBe(422);
  expect(sixth.text).toContain("revoke one first");
  const count = async () =>
    (
      await pool.query(
        "SELECT 1 FROM agent_keys WHERE principal_id=$1 AND revoked_at IS NULL",
        [m.id],
      )
    ).rowCount;
  expect(await count()).toBe(AGENT_KEY_LIMIT);
  const id = (
    await pool.query<{ id: string }>(
      "SELECT id FROM agent_keys WHERE principal_id=$1 AND name='Key 2'",
      [m.id],
    )
  ).rows[0]!.id;
  // Another student can't revoke it; its owner can.
  const other = await member("Invented Other Olu");
  await form(`/account/agent-keys/${id}/revoke`, other.token, {});
  expect(await count()).toBe(AGENT_KEY_LIMIT);
  const revoked = await form(`/account/agent-keys/${id}/revoke`, m.token, {});
  expect(revoked.status).toBe(303);
  expect(await count()).toBe(AGENT_KEY_LIMIT - 1);
  await createKey(m.token, "Sixth");
});

it("MCP-01 MCP-08 the agent reads the student's own account, billing, hours, invoices, PDF, courses and records, and nobody else's", async () => {
  const m = await member(),
    other = await member("Invented Other Olu");
  const invoiceId = await invoiced(m),
    otherInvoiceId = await invoiced(other);
  const key = await createKey(m.token);

  const started = await mcp(key, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "invented-client", version: "1" },
  });
  expect(started.body.result).toMatchObject({
    protocolVersion: "2025-06-18",
    capabilities: { tools: {} },
    serverInfo: { name: "deep-native-engine" },
  });
  const listed = await mcp(key, "tools/list");
  const tools = listed.body.result.tools as {
    name: string;
    annotations: { readOnlyHint: boolean };
  }[];
  expect(tools.map((t) => t.name)).toEqual(MCP_TOOL_NAMES);
  expect(tools.every((t) => t.annotations.readOnlyHint)).toBe(true);
  // The stateless revision gets the same list.
  const modern = await mcp(
    key,
    "tools/list",
    {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
    { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/list" },
  );
  expect(modern.body.result.resultType).toBe("complete");
  expect(modern.body.result.tools).toHaveLength(MCP_TOOL_NAMES.length);

  expect((await tool(key, "whoami")).structuredContent).toMatchObject({
    studentReference: m.id,
    displayName: "Invented Student Sam",
    goal: "everyday",
  });
  // Saving hours saved the recipient the student gave.
  expect((await tool(key, "get_billing_details")).structuredContent).toEqual({
    name: "Invented student",
    email: "student@example.invalid",
    company: "Invented Co",
    saved: true,
  });

  const hours = (await tool(key, "get_coaching_hours", { period: week }))
    .structuredContent!;
  expect(hours).toMatchObject({
    periodKey: week,
    entry: { minutes: 210, state: "invoiced", invoiceId },
    rate: { cents: 12000 },
    sample: true,
    terms: null,
    agreedChanges: [],
  });
  expect(
    (await tool(key, "get_coaching_hours", { period: "not-a-period" })).isError,
  ).toBe(true);

  const list = (await tool(key, "list_invoices")).structuredContent as {
    invoices: { id: string; totalCents: number; state: string }[];
  };
  expect(list.invoices).toHaveLength(1);
  expect(list.invoices[0]).toMatchObject({
    id: invoiceId,
    totalCents: 42000,
    paidCents: 0,
    state: "unpaid",
    sample: true,
  });
  const one = (await tool(key, "get_invoice", { invoiceId }))
    .structuredContent as {
    document: { billedTo: string; lines: { amountCents: number }[] };
  };
  expect(one.document.billedTo).toBe("Invented student");
  expect(one.document.lines[0]!.amountCents).toBe(42000);

  // The PDF is the one the student's invoice page downloads.
  const file = (await tool(key, "get_invoice_pdf", { invoiceId })).content[1]!
    .resource!;
  expect(file.mimeType).toBe("application/pdf");
  const viaPage = await withLoopback(application, (s) =>
    request(s)
      .get(`/account/purchases/invoices/${invoiceId}/pdf`)
      .set("Host", host)
      .set("Cookie", `${COOKIE}=${m.token}`)
      .buffer(true)
      .parse(binaryBody),
  );
  expect(pdfText(Buffer.from(file.blob, "base64"))).toBe(
    pdfText(viaPage.body as Buffer),
  );

  // Another student's invoice is not found, exactly like a made-up one.
  const theirs = await tool(key, "get_invoice", { invoiceId: otherInvoiceId }),
    madeUp = await tool(key, "get_invoice", { invoiceId: randomUUID() });
  expect(theirs.isError).toBe(true);
  expect(theirs).toEqual(madeUp);
  expect(
    await tool(key, "get_invoice_pdf", { invoiceId: otherInvoiceId }),
  ).toEqual(madeUp);

  expect((await tool(key, "list_courses")).structuredContent).toEqual({
    enrolment: null,
  });
  const exported = (await tool(key, "export_my_records")).structuredContent as {
    version: string;
    profile: { id?: string };
    page: { complete: boolean };
  };
  expect(exported.version).toMatch(/^local-member-records-v/);
  expect(JSON.stringify(exported)).toContain(invoiceId);
  expect(JSON.stringify(exported)).not.toContain(otherInvoiceId);

  // Using the key is shown to its owner.
  expect((await page("/account/agent-keys", m.token)).text).toContain(
    "Last used",
  );
});

it("MCP-02 MCP-05 a missing, malformed, unknown, expired or revoked key, or a deleted account, gets one answer", async () => {
  const m = await member();
  const key = await createKey(m.token),
    spare = await createKey(m.token, "Spare");
  const refusal = await mcp(undefined, "tools/list");
  expect(refusal.status).toBe(401);
  expect(refusal.headers["www-authenticate"]).toBe("Bearer");
  const same = async (presented: string) => {
    const answered = await mcp(presented, "tools/list");
    expect(answered.status).toBe(401);
    expect(answered.body).toEqual(refusal.body);
  };
  await same("not-a-key");
  await same(`dne_agent_${"0".repeat(64)}`);
  // A browser session value is not a key.
  await same(m.token);

  expect((await mcp(key, "tools/list")).status).toBe(200);
  // Billing details start from the account until the student saves them.
  expect(
    (await tool(key, "get_billing_details")).structuredContent,
  ).toMatchObject({
    name: "Invented Student Sam",
    company: null,
    saved: false,
  });
  await pool.query(
    "UPDATE agent_keys SET created_at=clock_timestamp()-interval '31 days',expires_at=clock_timestamp()-interval '1 day' WHERE name='Spare' AND principal_id=$1",
    [m.id],
  );
  await same(spare);
  expect((await page("/account/agent-keys", m.token)).text).toContain(
    "Ended on",
  );

  const id = (
    await pool.query<{ id: string }>(
      "SELECT id FROM agent_keys WHERE principal_id=$1 AND name='Laptop'",
      [m.id],
    )
  ).rows[0]!.id;
  await form(`/account/agent-keys/${id}/revoke`, m.token, {});
  await same(key);
  expect((await page("/account/agent-keys", m.token)).text).toContain(
    "You revoked it on",
  );

  // Once browsers hold their own sessions (#695), a key needs one of them
  // still signed in: signing out everywhere stops the agent too.
  const away = await member("Invented Away Ali");
  const theirKey = await createKey(away.token);
  expect((await mcp(theirKey, "tools/list")).status).toBe(200);
  await pool.query("UPDATE principals SET separate_sessions=true WHERE id=$1", [
    away.id,
  ]);
  await same(theirKey);
  await pool.query(
    "INSERT INTO member_sessions(token_hash,principal_id,expires_at) VALUES($1,$2,clock_timestamp()-interval '1 minute')",
    ["e".repeat(64), away.id],
  );
  await same(theirKey);
  await pool.query(
    "UPDATE member_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE principal_id=$1",
    [away.id],
  );
  expect((await mcp(theirKey, "tools/list")).status).toBe(200);

  // A browser-only account has one browser, which holds the account value.
  // Signing out replaces that value, and the key made under it stops.
  const gone = await member("Invented Browser-only Bo");
  const goneKey = await createKey(gone.token);
  expect((await mcp(goneKey, "tools/list")).status).toBe(200);
  expect(await signOutMember(pool, gone.token, true)).toBe("signed_out");
  await same(goneKey);

  // A working key is always listed and revocable, however many have ended,
  // and only the newest ended keys are kept.
  const busy = await member("Invented Busy Bea");
  const kept = await createKey(busy.token, "Kept");
  for (let i = 0; i < AGENT_KEY_ENDED_KEPT + 3; i++) {
    await createKey(busy.token, `Spare ${i}`);
    await pool.query(
      "UPDATE agent_keys SET revoked_at=clock_timestamp() WHERE principal_id=$1 AND name=$2",
      [busy.id, `Spare ${i}`],
    );
  }
  await createKey(busy.token, "Newest");
  const listed = (await page("/account/agent-keys", busy.token)).text;
  expect(listed).toContain("Revoke Kept");
  expect(listed).toContain("Revoke Newest");
  expect(listed).not.toContain("<strong>Spare 0</strong>");
  expect(
    (
      await pool.query(
        "SELECT 1 FROM agent_keys WHERE principal_id=$1 AND revoked_at IS NOT NULL",
        [busy.id],
      )
    ).rowCount,
  ).toBe(AGENT_KEY_ENDED_KEPT);
  expect((await mcp(kept, "tools/list")).status).toBe(200);

  // Deleting the account ends its keys and takes their rows with it.
  const leaving = await member("Invented Leaver Lee");
  const theirs = await createKey(leaving.token);
  expect((await mcp(theirs, "tools/list")).status).toBe(200);
  const deleted = await form("/delete", leaving.token, { confirm: "DELETE" });
  expect(deleted.status).toBeLessThan(400);
  await same(theirs);
  expect(
    (
      await pool.query("SELECT 1 FROM agent_keys WHERE principal_id=$1", [
        leaving.id,
      ])
    ).rowCount,
  ).toBe(0);
});

it("MCP-03 MCP-04 a key is not a browser sign-in and never an administrator", async () => {
  const m = await member(),
    other = await member("Invented Other Olu");
  const otherInvoiceId = await invoiced(other);
  const key = await createKey(m.token);

  // A browser's cookie alone is refused, and so is another site's page.
  const cookieOnly = await withLoopback(application, (s) =>
    request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Origin", origin)
      .set("Cookie", `${COOKIE}=${m.token}`)
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  );
  expect(cookieOnly.status).toBe(401);
  const otherSite = await mcp(
    key,
    "tools/list",
    {},
    { Origin: "https://elsewhere.example" },
  );
  expect(otherSite.status).toBe(403);
  expect((await mcp(key, "tools/list", {}, { Origin: origin })).status).toBe(
    200,
  );
  for (const method of ["get", "delete", "put"] as const)
    expect(
      (
        await withLoopback(application, (s) =>
          verb(
            request(s),
            method,
          )("/mcp")
            .set("Host", host)
            .set("Authorization", `Bearer ${key}`),
        )
      ).status,
    ).toBe(405);

  // The key sent as the session cookie opens no member page.
  const signedIn = await page("/account/agent-keys", m.token);
  expect(signedIn.status).toBe(200);
  for (const cookie of [key, key.slice("dne_agent_".length)]) {
    const asCookie = await page("/account/agent-keys", cookie);
    expect(asCookie.status).not.toBe(200);
    expect(asCookie.text ?? "").not.toContain("Working keys");
  }
  // Nor does the value the stores find the key's owner by, which never
  // leaves the server: a browser's value is looked up again on every request.
  const opened = await keys.open(key);
  if (opened.kind !== "ready") throw Error("Key did not open");
  expect((await mcp(key, "tools/list")).status).toBe(200);
  const replay = await page("/account/agent-keys", opened.token);
  expect(replay.status).not.toBe(200);
  expect(replay.text ?? "").not.toContain("Working keys");

  // No tool is for administrators, and the stores refuse that value as one.
  const names = (
    (await mcp(key, "tools/list")).body.result.tools as { name: string }[]
  ).map((t) => t.name);
  expect(names).toEqual(MCP_TOOL_NAMES);
  const again = await keys.open(key);
  if (again.kind !== "ready") throw Error("Key did not open");
  expect(await invoices.invoice(again.token, otherInvoiceId, true)).toEqual({
    kind: "denied",
  });
  expect(await invoices.adminOverview(again.token)).toEqual({
    kind: "denied",
  });
  // An administrator's credential is not a key either.
  expect((await mcp(admin, "tools/list")).status).toBe(401);
});

it("MCP-06 without agent keys configured there is no endpoint, no page and no link", async () => {
  const off = app(members, options);
  const m = await member();
  const answered = await withLoopback(off, (s) =>
    request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer dne_agent_${"0".repeat(64)}`)
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  );
  expect(answered.status).toBe(403);
  expect(answered.body).toEqual({});
  expect((await page("/account/agent-keys", m.token, off)).status).toBe(404);
  expect((await page("/account", m.token, off)).text).not.toContain(
    "Agent access",
  );
});
