import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { agentChangeLog } from "../../src/agent-changes.ts";
import { agentKeyStore } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import { memberRecordAccessStore } from "../../src/member-record-access.ts";
import { memberSharingStore } from "../../src/member-sharing.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { hash, migrate, store } from "../../src/store.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #941 MCPACCT-01..04 on real PostgreSQL through the real sharing,
// record-access and member stores. Invented people only.
const pool = testPool(),
  members = store(pool),
  access = memberRecordAccessStore(pool),
  keys = agentKeyStore(pool, Buffer.alloc(32, 9)),
  secret = "mcp-account-integration-test",
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000",
  application = app(members, {
    origin,
    secret,
    mode: "test" as const,
    memberExport: memberExportStore(pool),
    memberRecordAccess: access,
    memberSharing: memberSharingStore(pool),
    agentKeys: keys,
    agentChanges: agentChangeLog(pool),
  });

async function member() {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  return token;
}
async function createKey(token: string, name: string, canChange: boolean) {
  const created = await withLoopback(application, (s) =>
    request(s)
      .post("/account/agent-keys")
      .set("Host", host)
      .set("Origin", origin)
      .set("Cookie", `${COOKIE}=${token}`)
      .type("form")
      .send({
        csrf: csrf(token, secret),
        name,
        ...(canChange ? { changes: "yes" } : {}),
      }),
  );
  expect(created.status).toBe(200);
  const key = /dne_agent_[a-f0-9]{64}/.exec(created.text)?.[0];
  if (!key) throw Error("No key on the page");
  const id = (
    await pool.query<{ id: string }>(
      "SELECT k.id FROM agent_keys k JOIN principals p ON p.id=k.principal_id WHERE k.name=$1 AND p.token_hash=$2",
      [name, hash(token)],
    )
  ).rows[0]!.id;
  return { key, id };
}
type Answer = {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
};
const call = (key: string, name: string, args: Record<string, unknown> = {}) =>
  withLoopback(application, (s) =>
    request(s)
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer ${key}`)
      .send({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
  );
const tool = async (
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const answered = await call(key, name, args);
  expect(answered.status).toBe(200);
  if (!answered.body.result) throw Error(JSON.stringify(answered.body.error));
  return answered.body.result as Answer;
};
const says = (answer: Answer) => answer.content[0]!.text!;

beforeAll(async () => {
  await migrate(pool);
  await pool.query("TRUNCATE principals CASCADE");
});
afterAll(async () => {
  await pool.end();
});
const reference = async (token: string) => {
  const session = await members.session(token);
  if (session.kind !== "active") throw Error("Invented member missing");
  return session.learner;
};
const changesOf = async (keyId: string) =>
  (
    await pool.query<{ tool: string; outcome: string }>(
      "SELECT tool,outcome FROM agent_change_events WHERE key_id=$1 ORDER BY occurred_at,id",
      [keyId],
    )
  ).rows.map((row) => `${row.tool}:${row.outcome}`);

it("MCPACCT-01 MCPACCT-03 MCPACCT-04 an agent reads sharing, allows operator downloads of one kind of record in two calls and stops it in one; a read-only or another student's key can't", async () => {
  const owner = await member(),
    reader = await createKey(owner, "Reader", false),
    helper = await createKey(owner, "Helper", true),
    stranger = await createKey(await member(), "Stranger", true),
    ownerId = (await reference(owner)).id;
  // (A new student's default coaches have chosen no display name here.)
  expect(
    (await tool(reader.key, "get_sharing")).structuredContent,
  ).toMatchObject({
    circles: [],
    evidenceAllowedForReview: 0,
    workflowNotesInReview: 0,
    eventAttendancePermissions: 0,
    openSupportRequests: 0,
    publishedContributions: 0,
    staffWithAccess: 0,
  });
  expect(
    (await tool(reader.key, "list_staff_access")).structuredContent,
  ).toEqual({ entries: [], older: null });
  expect(
    (await tool(reader.key, "list_record_download_permissions"))
      .structuredContent,
  ).toMatchObject({ permissions: [] });
  // A read-only key has no tool that changes any of this.
  for (const [name, args] of [
    ["allow_record_downloads", { kind: "billing" }],
    ["stop_record_downloads", { permissionId: randomUUID() }],
    ["update_profile", { displayName: "Invented" }],
  ] as const)
    expect((await call(reader.key, name, args)).body.error.code, name).toBe(
      -32602,
    );
  // The first call allows nothing.
  const preview = await tool(helper.key, "allow_record_downloads", {
    kind: "billing",
  });
  expect(preview.structuredContent).toMatchObject({
    changed: false,
    willChange: { kind: "billing", days: 7 },
  });
  const granted = () =>
    pool.query<{ id: string; scope: string; revoked: boolean }>(
      "SELECT id,scope,revoked_at IS NOT NULL AS revoked FROM member_record_access WHERE member_id=$1",
      [ownerId],
    );
  expect((await granted()).rowCount).toBe(0);
  const allowed = await tool(helper.key, "allow_record_downloads", {
    kind: "billing",
    confirmationCode: preview.structuredContent!.confirmationCode,
  });
  expect(allowed.isError, says(allowed)).toBeUndefined();
  expect((await granted()).rows).toMatchObject([
    { scope: "billing", revoked: false },
  ]);
  const listed = (await tool(reader.key, "list_record_download_permissions"))
    .structuredContent!.permissions as {
    permissionId: string;
    kind: string;
    current: boolean;
    downloads: number;
  }[];
  expect(listed).toMatchObject([
    { kind: "billing", current: true, downloads: 0 },
  ]);
  const permissionId = listed[0]!.permissionId;
  // Allowing the same kind again is refused: nothing would be added and
  // the days left would not be renewed.
  const again = await tool(helper.key, "allow_record_downloads", {
    kind: "billing",
  });
  expect(again.isError).toBe(true);
  expect(says(again)).toContain("can already download");
  expect((await granted()).rowCount).toBe(1);
  // An operator downloads under it; the student's agent sees that it
  // happened, and not who.
  const operator = randomBytes(32).toString("hex");
  const operatorId = await authorizationStore(pool).provisionStaff(
    operator,
    "operator",
    new Date(Date.now() + 3_600_000),
  );
  expect((await access.download(operator, ownerId, "billing")).kind).toBe(
    "ready",
  );
  const history = await tool(reader.key, "list_staff_access");
  expect(history.structuredContent).toMatchObject({
    entries: [{ source: "records", via: "billing", file: null }],
  });
  expect(says(history)).not.toContain(operatorId);
  // Another student's key can't stop it, and learns nothing.
  expect(
    says(await tool(stranger.key, "stop_record_downloads", { permissionId })),
  ).toBe("Nothing was changed: nothing was found with that reference.");
  expect((await granted()).rows[0]!.revoked).toBe(false);
  expect(
    (await tool(stranger.key, "list_record_download_permissions"))
      .structuredContent,
  ).toMatchObject({ permissions: [] });
  // The owner's agent stops it in one call; the operator is refused after.
  const stopped = await tool(helper.key, "stop_record_downloads", {
    permissionId,
  });
  expect(stopped.structuredContent).toMatchObject({
    changed: true,
    permissionId,
  });
  expect((await granted()).rows[0]!.revoked).toBe(true);
  expect((await access.download(operator, ownerId, "billing")).kind).toBe(
    "denied",
  );
  // Stopping it again leaves it as it is, and records nothing.
  const stoppedAt = (
    await pool.query<{ at: Date }>(
      "SELECT revoked_at AS at FROM member_record_access WHERE id=$1",
      [permissionId],
    )
  ).rows[0]!.at;
  expect(
    says(await tool(helper.key, "stop_record_downloads", { permissionId })),
  ).toBe("Nothing was changed: that permission already ended.");
  expect(
    (
      await pool.query<{ at: Date }>(
        "SELECT revoked_at AS at FROM member_record_access WHERE id=$1",
        [permissionId],
      )
    ).rows[0]!.at,
  ).toEqual(stoppedAt);
  expect(await changesOf(helper.id)).toEqual([
    "allow_record_downloads:changed",
    "stop_record_downloads:changed",
  ]);
  expect(await changesOf(stranger.id)).toEqual([
    "stop_record_downloads:refused",
  ]);
});

it("MCPACCT-02 an agent changes the display name only; the rest of the profile stays, and a value the form refuses changes nothing", async () => {
  const owner = await member();
  // A profile with every optional field set, as the form saves it.
  expect(
    await members.updateProfile(owner, {
      displayName: "Invented student",
      background: "professional",
      goal: "everyday",
      backgroundTags: ["explorer"],
      domainTags: ["finance"],
      itRoles: ["qa"],
      experience: "some",
      exploratory: true,
      timezone: "America/Toronto",
      weeklyMinutes: 60,
    }),
  ).toBe(true);
  const helper = await createKey(owner, "Helper", true),
    before = await reference(owner);
  expect(before).toMatchObject({
    experience: "some",
    exploratory: true,
    timezone: "America/Toronto",
    weeklyMinutes: 60,
  });
  const done = await tool(helper.key, "update_profile", {
    displayName: "Invented new name",
    domainTags: ["health"],
  });
  expect(done.isError, says(done)).toBeUndefined();
  const after = await reference(owner);
  expect(after).toMatchObject({
    ...before,
    displayName: "Invented new name",
    domainTags: ["health"],
  });
  expect((await tool(helper.key, "whoami")).structuredContent).toMatchObject({
    displayName: "Invented new name",
    goal: before.goal,
  });
  const refusedByForm = await tool(helper.key, "update_profile", {
    goal: "fly",
  });
  expect(refusedByForm.isError).toBe(true);
  expect(says(refusedByForm)).toContain("What would you like to do?");
  // A second change keeps the first.
  await tool(helper.key, "update_profile", { goal: "work" });
  expect(await reference(owner)).toMatchObject({
    displayName: "Invented new name",
    domainTags: ["health"],
    goal: "work",
    background: "professional",
    backgroundTags: ["explorer"],
    itRoles: ["qa"],
    experience: "some",
    exploratory: true,
    timezone: "America/Toronto",
    weeklyMinutes: 60,
  });
  expect(await changesOf(helper.id)).toEqual([
    "update_profile:changed",
    "update_profile:changed",
  ]);
});
