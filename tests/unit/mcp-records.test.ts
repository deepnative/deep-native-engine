import { expect, it, vi } from "vitest";
import {
  ADMIN_TOOL_NAMES,
  agentServer,
  type AdminMcpStores,
} from "../../src/mcp-admin-tools.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";

// #950 MCPREC-01..04 and MCPEVID-01..02 against fakes: an administrator's
// allowed key downloads the records a member allowed, and a student's key
// reads their own evidence files. Invented people and files only.
const token = "a".repeat(64),
  adminToken = "d".repeat(64),
  studentId = "44444444-4444-4444-8444-444444444444",
  evidenceId = "66666666-6666-4666-8666-666666666666",
  created = new Date("2026-12-01T10:00:00Z"),
  expires = new Date("2026-12-08T10:00:00Z");
const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const payload = {
  kind: "ready",
  version: "operator-member-records-v1",
  reference: studentId,
  scope: "billing",
  accessExpiresAt: expires,
  records: { invoices: [{ number: "INV-0001" }], billingProfile: [] },
  page: { number: 1, recordCount: 1, complete: false, nextCursor: "next" },
};
const owned = {
  id: evidenceId,
  name: "invented-notes.txt",
  mediaType: "text/plain",
  quarantineState: "clean",
  privateReviewAllowed: true,
  privateReviewRevokedAt: null,
  submissionStatus: "queued",
  createdAt: created,
  revisionParentId: null,
  revisionParentStatus: "none",
  revisionNumber: 1,
  hasRevision: false,
};
const exported = {
  kind: "ready",
  version: "local-evidence-v3",
  items: [
    {
      id: evidenceId,
      name: "invented-notes.txt",
      mediaType: "text/plain",
      quarantineState: "clean",
      privateReviewAllowed: true,
      privateReviewRevokedAt: null,
      createdAt: created,
      revisionParentId: null,
      revisionParentStatus: "none",
      revisionNumber: 1,
      sourceBase64: Buffer.from("Invented text").toString("base64"),
    },
  ],
  page: {
    number: 1,
    itemCount: 1,
    sourceBytes: 13,
    consistency: "live-pages",
    complete: false,
    nextCursor: "more",
    nextHref: "/api/evidence/export?cursor=more",
  },
};
function stores() {
  return {
    memberRecords: { download: gives({ kind: "ready", payload }) },
    evidence: {
      owned: gives([owned]),
      exportOwned: gives(exported),
      issueDownload: gives({
        kind: "issued",
        capability: "cap",
        expiresAt: expires,
      }),
      download: gives({
        kind: "allowed",
        name: "invented-notes.txt",
        mediaType: "text/plain",
        data: Buffer.from("Invented text"),
      }),
    },
  };
}
type Fakes = ReturnType<typeof stores>;
function setup(fakes: Partial<Fakes> = stores(), allowed = true) {
  const base = {
      members: { session: vi.fn() },
      memberExport: {},
      evidence: fakes.evidence,
    } as unknown as McpStores,
    admin = { memberRecords: fakes.memberRecords } as unknown as AdminMcpStores,
    server = agentServer(base, admin, token, allowed ? adminToken : undefined);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await server.call(name, args)) as ToolResult | null;
  return { fakes: fakes as Fakes, server, call };
}
const text = (result: ToolResult | null) =>
  (result!.content[0] as { text: string }).text;
const body = (result: ToolResult | null) =>
  result!.structuredContent as Record<string, unknown>;
const readOnly = (server: ReturnType<typeof setup>["server"], name: string) =>
  server.tools.find((tool) => tool.name === name)!.annotations;

it("MCPREC-01 MCPREC-03 an allowed key downloads one page of the records a member allowed and passes the next-page code back", async () => {
  const { fakes, server, call } = setup();
  expect(ADMIN_TOOL_NAMES).toContain("admin_download_member_records");
  // It reads, but each download adds a line the student sees: a client
  // must not repeat it as if it cost nothing.
  expect(readOnly(server, "admin_download_member_records")).toMatchObject({
    readOnlyHint: true,
    idempotentHint: false,
  });
  const args = { studentReference: studentId, records: "billing" };
  const read = await call("admin_download_member_records", args);
  expect(body(read)).toEqual({
    version: "operator-member-records-v1",
    studentReference: studentId,
    records: "billing",
    accessExpiresAt: expires.toISOString(),
    sections: payload.records,
    page: { number: 1, recordCount: 1, complete: false, nextCursor: "next" },
  });
  expect(fakes.memberRecords.download).toHaveBeenCalledWith(
    adminToken,
    studentId,
    "billing",
    undefined,
  );
  await call("admin_download_member_records", { ...args, cursor: "next" });
  expect(fakes.memberRecords.download).toHaveBeenLastCalledWith(
    adminToken,
    studentId,
    "billing",
    "next",
  );
  // The form's own checks, before the store is asked.
  for (const bad of [
    {},
    { studentReference: studentId },
    { studentReference: studentId, records: "everything" },
    { studentReference: "nope", records: "billing" },
    { ...args, cursor: 7 },
    { ...args, extra: 1 },
  ])
    expect((await call("admin_download_member_records", bad))!.isError).toBe(
      true,
    );
  expect(fakes.memberRecords.download).toHaveBeenCalledTimes(2);
});

it("MCPREC-02 MCPREC-04 a download the member hasn't allowed is refused in the page's words, never as found or not found, and the tool needs an allowance", async () => {
  const { fakes, call } = setup();
  const args = { studentReference: studentId, records: "learning" };
  fakes.memberRecords.download.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  const refused = await call("admin_download_member_records", args);
  expect(refused!.isError).toBe(true);
  expect(text(refused)).toContain("Nothing was downloaded");
  expect(text(refused)).toContain("hasn't allowed");
  expect(text(refused)).not.toContain("not found");
  expect(refused!.structuredContent).toBeUndefined();
  for (const [kind, said] of [
    ["invalid", "isn't valid"],
    ["limit", "larger than a download can hold"],
    ["unavailable", "right now"],
  ] as const) {
    fakes.memberRecords.download.mockResolvedValueOnce({ kind } as never);
    const result = await call("admin_download_member_records", args);
    expect(result!.isError, kind).toBe(true);
    expect(text(result), kind).toContain(said);
  }
  expect(
    text(await setup({}).call("admin_download_member_records", args)),
  ).toContain("isn't set up");
  // MCPREC-04: without an allowance there is no such tool.
  expect(
    await setup(stores(), false).call("admin_download_member_records", args),
  ).toBeNull();
});

it("MCPEVID-01 a student's key lists and exports their own evidence as the pages give it", async () => {
  const { fakes, server, call } = setup(stores(), false);
  for (const name of [
    "list_evidence",
    "export_evidence",
    "get_evidence_file",
  ]) {
    expect(MCP_TOOL_NAMES).toContain(name);
    expect(readOnly(server, name)).toMatchObject({ readOnlyHint: true });
  }
  expect(body(await call("list_evidence"))).toEqual({
    evidence: [
      {
        evidenceId,
        name: "invented-notes.txt",
        mediaType: "text/plain",
        state: "clean",
        canDownload: true,
        privateReviewAllowed: true,
        privateReviewStoppedAt: null,
        reviewStatus: "queued",
        createdAt: created.toISOString(),
        revisionOf: null,
        revisionNumber: 1,
        hasRevision: false,
      },
    ],
  });
  expect(fakes.evidence.owned).toHaveBeenCalledWith(token);
  // A file still being checked can't be downloaded yet.
  fakes.evidence.owned.mockResolvedValueOnce([
    {
      ...owned,
      quarantineState: "pending",
      privateReviewRevokedAt: created,
      revisionParentId: "p",
    },
  ] as never);
  expect(body(await call("list_evidence")).evidence).toMatchObject([
    {
      state: "pending",
      canDownload: false,
      privateReviewStoppedAt: created.toISOString(),
      revisionOf: "p",
    },
  ]);
  expect((await call("list_evidence", { x: 1 }))!.isError).toBe(true);

  const page = body(await call("export_evidence"));
  expect(page).toEqual({
    version: "local-evidence-v3",
    items: [
      {
        evidenceId,
        name: "invented-notes.txt",
        mediaType: "text/plain",
        state: "clean",
        privateReviewAllowed: true,
        privateReviewStoppedAt: null,
        createdAt: created.toISOString(),
        revisionOf: null,
        revisionNumber: 1,
        contentBase64: Buffer.from("Invented text").toString("base64"),
      },
    ],
    page: {
      number: 1,
      itemCount: 1,
      sourceBytes: 13,
      complete: false,
      nextCursor: "more",
    },
  });
  expect(fakes.evidence.exportOwned).toHaveBeenCalledWith(token, undefined);
  await call("export_evidence", { cursor: "more" });
  expect(fakes.evidence.exportOwned).toHaveBeenLastCalledWith(token, "more");
  for (const bad of [{ cursor: 1 }, { extra: 1 }])
    expect((await call("export_evidence", bad))!.isError).toBe(true);
  for (const [kind, said] of [
    ["denied", "can't read this account"],
    ["unavailable", "right now"],
  ] as const) {
    fakes.evidence.exportOwned.mockResolvedValueOnce({ kind } as never);
    expect(text(await call("export_evidence")), kind).toContain(said);
  }
  for (const name of ["list_evidence", "export_evidence"])
    expect(text(await setup({}, false).call(name))).toContain("isn't set up");
});

it("MCPEVID-02 a student's key gets one of their files that is ready, and is refused any other", async () => {
  const { fakes, call } = setup(stores(), false);
  const got = await call("get_evidence_file", { evidenceId });
  expect(got!.isError).toBeUndefined();
  expect(got!.content).toEqual([
    { type: "text", text: "invented-notes.txt (13 bytes, text/plain)" },
    {
      type: "resource",
      resource: {
        uri: `dne://evidence/${evidenceId}/invented-notes.txt`,
        mimeType: "text/plain",
        blob: Buffer.from("Invented text").toString("base64"),
      },
    },
  ]);
  expect(fakes.evidence.issueDownload).toHaveBeenCalledWith(token, evidenceId);
  expect(fakes.evidence.download).toHaveBeenCalledWith(
    token,
    evidenceId,
    "cap",
  );
  for (const bad of [{}, { evidenceId: "nope" }, { evidenceId, x: 1 }])
    expect((await call("get_evidence_file", bad))!.isError).toBe(true);
  expect(fakes.evidence.issueDownload).toHaveBeenCalledTimes(1);
  // A file the student doesn't own is refused before a download is issued,
  // even one a learning circle lets them read in the browser.
  const shared = "77777777-7777-4777-8777-777777777777";
  expect(
    text(await call("get_evidence_file", { evidenceId: shared })),
  ).toContain("can't be downloaded");
  expect(fakes.evidence.issueDownload).toHaveBeenCalledTimes(1);
  // A name with spaces makes a valid address.
  fakes.evidence.download.mockResolvedValueOnce({
    kind: "allowed",
    name: "invented notes (1).txt",
    mediaType: "text/plain",
    data: Buffer.from("x"),
  } as never);
  expect(
    (
      (await call("get_evidence_file", { evidenceId }))!.content[1] as {
        resource: { uri: string };
      }
    ).resource.uri,
  ).toBe(`dne://evidence/${evidenceId}/invented%20notes%20(1).txt`);
  // A store that fails is unavailable, never a crash.
  for (const method of ["owned", "issueDownload", "download"] as const) {
    fakes.evidence[method].mockRejectedValueOnce(new Error("down"));
    expect(
      text(await call("get_evidence_file", { evidenceId })),
      method,
    ).toContain("right now");
  }
  fakes.evidence.owned.mockRejectedValueOnce(new Error("down"));
  expect(text(await call("list_evidence"))).toContain("right now");
  fakes.evidence.exportOwned.mockRejectedValueOnce(new Error("down"));
  expect(text(await call("export_evidence"))).toContain("right now");
  const issued = fakes.evidence.issueDownload.mock.calls.length,
    served = fakes.evidence.download.mock.calls.length;
  // Not ready, deleted or someone else's: one answer, as the page gives.
  fakes.evidence.issueDownload.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  const refused = await call("get_evidence_file", { evidenceId });
  expect(refused!.isError).toBe(true);
  expect(text(refused)).toContain("can't be downloaded");
  expect(fakes.evidence.issueDownload).toHaveBeenCalledTimes(issued + 1);
  expect(fakes.evidence.download).toHaveBeenCalledTimes(served);
  fakes.evidence.download.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(text(await call("get_evidence_file", { evidenceId }))).toContain(
    "can't be downloaded",
  );
  expect(
    text(await setup({}, false).call("get_evidence_file", { evidenceId })),
  ).toContain("isn't set up");
});
