import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { administratorEntry } from "../../src/administrator-entry.ts";
import { agentKeyStore } from "../../src/agent-keys.ts";
import { app } from "../../src/app.ts";
import {
  evidenceStore,
  fileObjectStorage,
  type EvidenceStore,
} from "../../src/evidence.ts";
import { memberEmailAccess } from "../../src/member-email-access.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { memberRecordAccessStore } from "../../src/member-record-access.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { STAFF_COOKIE } from "../../src/staff-entry-selection.ts";
import { hash, migrate, store } from "../../src/store.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #950 MCPREC-01..04 and MCPEVID-01..02 on real PostgreSQL through the real
// stores: an administrator's allowed key downloads only the records a
// member allowed, and a student's key reads only their own evidence files.
// Invented people, addresses and files only.
const pool = testPool(),
  members = store(pool),
  entry = administratorEntry(pool),
  access = memberRecordAccessStore(pool),
  keys = agentKeyStore(pool, Buffer.alloc(32, 9)),
  secret = "mcp-records-integration-test",
  origin = "http://127.0.0.1:3000",
  host = "127.0.0.1:3000";
let root: string, evidence: EvidenceStore, application: ReturnType<typeof app>;

async function member(name: string) {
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
async function administrator(name: string) {
  const m = await member(name),
    address = `owner-${randomBytes(6).toString("hex")}@example.invalid`;
  let link = "";
  const email = memberEmailAccess(
    pool,
    {
      async send(_address, value) {
        link = value;
      },
    },
    origin,
  );
  expect(await email.requestAttach(m.token, address)).toBe("sent");
  const code = new URL(link).searchParams.get("code")!;
  expect((await email.consume(code, m.token)).kind).toBe("attached");
  await pool.query(
    "INSERT INTO account_roles(email_hash,role) VALUES($1,'admin') ON CONFLICT DO NOTHING",
    [hash(address)],
  );
  return m;
}
const form = (
  path: string,
  token: string,
  credential?: string,
  fields: Record<string, string> = {},
) =>
  withLoopback(application, (s) =>
    request(s)
      .post(path)
      .set("Host", host)
      .set("Origin", origin)
      .set(
        "Cookie",
        `${COOKIE}=${token}${credential ? `; ${STAFF_COOKIE}=${credential}` : ""}`,
      )
      .type("form")
      .send({ csrf: csrf(token, secret), ...fields }),
  );
async function createKey(token: string) {
  const created = await form("/account/agent-keys", token, undefined, {
    name: "Laptop",
  });
  expect(created.status).toBe(200);
  const key = /dne_agent_[a-f0-9]{64}/.exec(created.text)?.[0];
  if (!key) throw Error("No key on the page");
  const id = (
    await pool.query<{ id: string }>(
      "SELECT k.id FROM agent_keys k JOIN principals p ON p.id=k.principal_id WHERE p.token_hash=$1",
      [hash(token)],
    )
  ).rows[0]!.id;
  return { key, id };
}
/** An administrator with administration open and one allowed key. */
async function agent(name: string) {
  const owner = await administrator(name),
    entered = await entry.enter(owner.token);
  if (entered.kind !== "ready" || !entered.credential)
    throw Error("Administration not entered");
  const made = await createKey(owner.token);
  expect(
    (
      await form(
        `/account/agent-keys/${made.id}/administrator`,
        owner.token,
        entered.credential,
      )
    ).status,
  ).toBe(303);
  return { owner, credential: entered.credential, ...made };
}
type Answer = {
  isError?: boolean;
  content: {
    type: string;
    text?: string;
    resource?: { uri: string; mimeType: string; blob: string };
  }[];
  structuredContent?: Record<string, unknown>;
};
const tool = async (
  key: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const answered = await withLoopback(application, (s) =>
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
  expect(answered.status).toBe(200);
  return answered.body as { result?: Answer; error?: { code: number } };
};
const says = (answer: { result?: Answer }) => answer.result!.content[0]!.text!;
const downloads = async (memberId: string) =>
  (
    await pool.query(
      "SELECT scope FROM member_record_access_downloads WHERE member_id=$1",
      [memberId],
    )
  ).rows;
async function file(token: string, name: string, text: string, clean = true) {
  const upload = await evidence.upload(token, {
    name,
    mediaType: "text/plain",
    data: Buffer.from(text),
    consent: {
      rightsConfirmed: true,
      privateReview: true,
      communityPublication: false,
    },
  });
  if (upload.kind !== "created") throw Error("Invented upload missing");
  if (clean) await evidence.transitionQuarantine(upload.id, "clean");
  return upload.id;
}

beforeAll(async () => {
  await migrate(pool);
  root = await mkdtemp(join(tmpdir(), "dne-mcp-records-"));
  evidence = evidenceStore(pool, fileObjectStorage(root), secret);
  application = app(members, {
    origin,
    secret,
    mode: "test" as const,
    memberExport: memberExportStore(pool),
    administratorEntry: entry,
    memberRecordAccess: access,
    evidence,
    localStaffEntry: true,
    agentKeys: keys,
  });
});
afterAll(async () => {
  // Other files compare the whole Change history, so leave none of ours.
  await pool.query("TRUNCATE agent_key_administration_events");
  await pool.end();
  await rm(root, { recursive: true, force: true });
});

it("MCPREC-01 MCPREC-02 an administrator's agent downloads only the kind of record a member allowed, the member sees one download, and nothing else is disclosed", async () => {
  const { key, credential } = await agent("Invented Owner Rea"),
    student = await member("Invented Student Sol"),
    silent = await member("Invented Student Tam");
  expect((await access.grant(student.token, "billing")).kind).toBe("ready");
  const args = { studentReference: student.id, records: "billing" };
  const got = (await tool(key, "admin_download_member_records", args)).result!;
  expect(got.isError).toBeUndefined();
  // The same page the operator form downloads.
  const direct = await access.download(credential, student.id, "billing");
  if (direct.kind !== "ready") throw Error("Direct download refused");
  expect(got.structuredContent).toEqual({
    version: "operator-member-records-v1",
    studentReference: student.id,
    records: "billing",
    accessExpiresAt: direct.payload.accessExpiresAt.toISOString(),
    sections: JSON.parse(JSON.stringify(direct.payload.records)),
    page: direct.payload.page,
  });
  expect(Object.keys(got.structuredContent!.sections as object)).toEqual(
    expect.arrayContaining(["billingProfile", "invoices"]),
  );
  // The member sees the agent's download as any other: one line each.
  expect(await downloads(student.id)).toEqual([
    { scope: "billing" },
    { scope: "billing" },
  ]);
  const listed = await access.list(student.token);
  if (listed.kind !== "ready") throw Error("List refused");
  expect(listed.value[0]).toMatchObject({ scope: "billing", downloads: 2 });

  // MCPREC-02: another kind, a member who allowed nothing and an unknown
  // reference all get one answer, and nothing is logged.
  const refusals = [
    { studentReference: student.id, records: "learning" },
    { studentReference: silent.id, records: "billing" },
    {
      studentReference: "99999999-9999-4999-8999-999999999999",
      records: "billing",
    },
  ];
  const texts = [];
  for (const refusal of refusals) {
    const refused = await tool(key, "admin_download_member_records", refusal);
    expect(refused.result!.isError).toBe(true);
    expect(refused.result!.structuredContent).toBeUndefined();
    texts.push(says(refused));
  }
  expect(new Set(texts).size).toBe(1);
  expect(texts[0]).toContain("Nothing was downloaded");
  expect(await downloads(student.id)).toHaveLength(2);
  expect(await downloads(silent.id)).toHaveLength(0);
  // Stopped by the member: refused at once.
  expect((await access.revoke(student.token, listed.value[0]!.id)).kind).toBe(
    "ready",
  );
  expect(
    (await tool(key, "admin_download_member_records", args)).result!.isError,
  ).toBe(true);
});

it("MCPREC-03 MCPREC-04 a long download is read page by page as one download, a code from another member is refused, and ending administration ends the tool", async () => {
  const { key, owner } = await agent("Invented Owner Uma"),
    student = await member("Invented Student Vee"),
    other = await member("Invented Student Wyn");
  for (let i = 0; i < 101; i++)
    await pool.query(
      `INSERT INTO learning_milestones(id,member_id,goal_title,milestone_title,next_action)
       VALUES(gen_random_uuid(),$1,'Invented goal',$2,'Invented next step')`,
      [student.id, `Invented milestone ${i}`],
    );
  await access.grant(student.token, "learning");
  await access.grant(other.token, "learning");
  const args = { studentReference: student.id, records: "learning" };
  const first = (await tool(key, "admin_download_member_records", args)).result!
    .structuredContent as {
    page: { recordCount: number; complete: boolean; nextCursor: string };
  };
  expect(first.page).toMatchObject({ recordCount: 100, complete: false });
  const cursor = first.page.nextCursor;
  expect(
    (
      await tool(key, "admin_download_member_records", {
        studentReference: other.id,
        records: "learning",
        cursor,
      })
    ).result!.isError,
  ).toBe(true);
  // Nor does it continue another kind of record for the same student.
  await access.grant(student.token, "billing");
  expect(
    (
      await tool(key, "admin_download_member_records", {
        studentReference: student.id,
        records: "billing",
        cursor,
      })
    ).result!.isError,
  ).toBe(true);
  expect(await downloads(student.id)).toHaveLength(1);
  const second = (
    await tool(key, "admin_download_member_records", { ...args, cursor })
  ).result!.structuredContent as { page: Record<string, unknown> };
  expect(second.page).toMatchObject({
    number: 2,
    recordCount: 1,
    complete: true,
    nextCursor: null,
  });
  expect(await downloads(student.id)).toHaveLength(1);
  expect(await downloads(other.id)).toHaveLength(0);
  // MCPREC-04: End administration; the tool is unknown and nothing is read.
  expect((await entry.end(owner.token)).kind).toBe("ready");
  expect(
    (await tool(key, "admin_download_member_records", args)).error?.code,
  ).toBe(-32602);
  expect(await downloads(student.id)).toHaveLength(1);
  // A student's key never has it.
  const plain = await member("Invented Student Xan"),
    made = await createKey(plain.token);
  expect(
    (await tool(made.key, "admin_download_member_records", args)).error?.code,
  ).toBe(-32602);
});

it("MCPEVID-01 MCPEVID-02 a student's agent lists, exports and fetches their own evidence files, and never another student's", async () => {
  const student = await member("Invented Student Yul"),
    other = await member("Invented Student Zed"),
    { key } = await createKey(student.token);
  const ready = await file(
      student.token,
      "invented-notes.txt",
      "Invented text",
    ),
    pending = await file(student.token, "invented-draft.txt", "Draft", false),
    theirs = await file(other.token, "invented-other.txt", "Someone else's");

  const listed = (await tool(key, "list_evidence")).result!
    .structuredContent as {
    evidence: { evidenceId: string; canDownload: boolean; name: string }[];
  };
  expect(
    listed.evidence
      .map(({ evidenceId, canDownload }) => ({ evidenceId, canDownload }))
      .sort((a, b) => Number(b.canDownload) - Number(a.canDownload)),
  ).toEqual([
    { evidenceId: ready, canDownload: true },
    { evidenceId: pending, canDownload: false },
  ]);
  // As the page's own list.
  expect(listed.evidence.map((item) => item.name).sort()).toEqual(
    (await evidence.owned(student.token)).map((item) => item.name).sort(),
  );

  const exported = (await tool(key, "export_evidence")).result!
    .structuredContent as {
    items: { evidenceId: string; contentBase64: string | null }[];
    page: { complete: boolean; itemCount: number; nextCursor: string | null };
  };
  expect(exported.page).toMatchObject({ complete: true, itemCount: 2 });
  const byId = Object.fromEntries(
    exported.items.map((item) => [item.evidenceId, item.contentBase64]),
  );
  expect(Buffer.from(byId[ready]!, "base64").toString()).toBe("Invented text");
  expect(byId[pending]).toBeNull();
  expect(byId[theirs]).toBeUndefined();

  const got = (await tool(key, "get_evidence_file", { evidenceId: ready }))
    .result!;
  expect(got.isError).toBeUndefined();
  expect(got.content[1]!.resource).toEqual({
    uri: `dne://evidence/${ready}/invented-notes.txt`,
    mimeType: "text/plain",
    blob: Buffer.from("Invented text").toString("base64"),
  });
  // Not ready, and another student's: one answer.
  const refusals = [];
  for (const evidenceId of [pending, theirs]) {
    const refused = await tool(key, "get_evidence_file", { evidenceId });
    expect(refused.result!.isError).toBe(true);
    expect(refused.result!.content).toHaveLength(1);
    refusals.push(says(refused));
  }
  expect(new Set(refusals).size).toBe(1);

  // A file another student shares with a learning circle: the browser lets
  // a circle member download it, and this tool still refuses, because it is
  // not the key owner's file.
  const circle = `invented-${Date.now().toString(36)}`;
  await pool.query("INSERT INTO cohorts(id) VALUES($1)", [circle]);
  await pool.query(
    `INSERT INTO cohort_memberships(cohort_id,member_id,can_read_shared_content)
     VALUES($1,$2,true),($1,$3,true)`,
    [circle, student.id, other.id],
  );
  const shared = await evidence.upload(other.token, {
    name: "invented-shared.txt",
    mediaType: "text/plain",
    data: Buffer.from("Shared with the circle"),
    consent: {
      rightsConfirmed: true,
      privateReview: false,
      communityPublication: false,
      learningCircleId: circle,
    },
  });
  if (shared.kind !== "created") throw Error("Shared upload missing");
  await evidence.transitionQuarantine(shared.id, "clean");
  expect((await evidence.issueDownload(student.token, shared.id)).kind).toBe(
    "issued",
  );
  const viaTool = await tool(key, "get_evidence_file", {
    evidenceId: shared.id,
  });
  expect(viaTool.result!.isError).toBe(true);
  expect(says(viaTool)).toBe(refusals[0]);
});
