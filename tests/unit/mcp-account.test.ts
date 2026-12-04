import { expect, it, vi } from "vitest";
import type { AgentChanges } from "../../src/agent-changes.ts";
import type { AccountStores } from "../../src/mcp-account-tools.ts";
import { agentServer } from "../../src/mcp-admin-tools.ts";
import { confirmations } from "../../src/mcp-confirmations.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";
import { WRITE_TOOL_NAMES } from "../../src/mcp-write-tools.ts";

// #941 MCPACCT-01..04 against fakes: what each account tool passes to the
// sharing, record-access and member stores, and what it answers. Invented
// people only.
const token = "a".repeat(64),
  keyId = "11111111-1111-4111-8111-111111111111",
  permissionId = "22222222-2222-4222-8222-222222222222",
  when = new Date("2026-12-01T10:00:00.000Z"),
  later = new Date("2026-12-08T10:00:00.000Z");
const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const summary = {
  circles: [
    {
      id: "circle-1",
      title: "Invented circle",
      sharing: true,
      readablePosts: 2,
    },
  ],
  evidence: 1,
  workflowReviews: 0,
  eventPermissions: 0,
  openSupport: 1,
  publishedContributions: 0,
  coaches: ["Invented coach", null],
  staffWithAccess: 1,
};
const entry = {
  source: "access",
  action: "workspace_read",
  via: "support",
  file: null,
  at: when,
};
const permission = {
  id: permissionId,
  scope: "billing",
  createdAt: when,
  expiresAt: later,
  revokedAt: null,
  current: true,
  downloads: 2,
};
const learner = {
  id: "student-ref",
  displayName: "Invented student",
  background: "explorer",
  goal: "everyday",
  backgroundTags: ["explorer"],
  domainTags: [],
  itRoles: [],
  experience: null,
  exploratory: true,
  timezone: "America/Toronto",
  weeklyMinutes: 30,
};
function stores() {
  return {
    sharing: {
      summary: gives({ kind: "ready", value: summary }),
      staffAccess: gives({
        kind: "ready",
        value: { entries: [entry], older: "older-cursor" },
      }),
    },
    recordAccess: {
      list: gives({ kind: "ready", value: [permission] }),
      grant: gives({ kind: "ready" }),
      revoke: gives({ kind: "ready" }),
    },
    profiles: {
      session: gives({ kind: "active", learner }),
      updateProfile: gives(true),
    },
  };
}
type Fakes = ReturnType<typeof stores>;
function setup(canChange: boolean, fakes: Fakes | null = stores()) {
  const account = (fakes ?? {}) as unknown as AccountStores,
    changes = {
      begin: vi.fn(async () => ({ kind: "ready", id: "own" }) as never),
      finish: vi.fn(async () => undefined),
    },
    base = {
      members: { session: vi.fn() },
      memberExport: {},
      ...account,
      changes: account,
    } as unknown as McpStores,
    server = agentServer(
      base,
      {},
      token,
      undefined,
      canChange
        ? {
            keyId,
            log: changes as unknown as AgentChanges,
            confirmations: confirmations(),
          }
        : undefined,
    );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await server.call(name, args)) as ToolResult | null;
  return { fakes: fakes!, changes, server, call };
}
const text = (result: ToolResult | null) =>
  (result!.content[0] as { text: string }).text;
const body = (result: ToolResult | null) =>
  result!.structuredContent as Record<string, unknown>;
const READS = [
    "get_sharing",
    "list_staff_access",
    "list_record_download_permissions",
  ],
  WRITES = [
    "update_profile",
    "allow_record_downloads",
    "stop_record_downloads",
  ];

it("MCPACCT-01 the account tools are listed for the key that may use them: three read-only, three that change, only allowing downloads taking two calls", () => {
  expect(MCP_TOOL_NAMES).toEqual(expect.arrayContaining(READS));
  expect(WRITE_TOOL_NAMES).toEqual(expect.arrayContaining(WRITES));
  const all = [...READS, ...WRITES];
  const names = (canChange: boolean) =>
    setup(canChange)
      .server.tools.map((tool) => tool.name)
      .filter((name) => all.includes(name));
  expect(names(false)).toEqual(READS);
  expect(names(true)).toEqual(all);
  const tools = setup(true).server.tools;
  for (const name of READS)
    expect(tools.find((tool) => tool.name === name)!.annotations).toMatchObject(
      { readOnlyHint: true },
    );
  for (const name of WRITES) {
    const tool = tools.find((item) => item.name === name)!;
    expect(tool.annotations?.readOnlyHint, name).toBe(false);
    expect("confirmationCode" in tool.inputSchema.properties!, name).toBe(
      name === "allow_record_downloads",
    );
  }
});

it("MCPACCT-01 a student's key reads who can see their work, when staff opened it and their download permissions, with no staff names", async () => {
  const { fakes, call } = setup(false);
  expect(body(await call("get_sharing"))).toEqual({
    circles: [
      {
        circleId: "circle-1",
        title: "Invented circle",
        sharing: true,
        readablePosts: 2,
      },
    ],
    evidenceAllowedForReview: 1,
    workflowNotesInReview: 0,
    eventAttendancePermissions: 0,
    openSupportRequests: 1,
    publishedContributions: 0,
    coaches: ["Invented coach", null],
    staffWithAccess: 1,
  });
  expect(fakes.sharing.summary).toHaveBeenCalledWith(token);
  expect(body(await call("list_staff_access"))).toEqual({
    entries: [
      {
        source: "access",
        action: "workspace_read",
        via: "support",
        file: null,
        at: when.toISOString(),
      },
    ],
    older: "older-cursor",
  });
  expect(fakes.sharing.staffAccess).toHaveBeenCalledWith(token, undefined);
  await call("list_staff_access", { before: "older-cursor" });
  expect(fakes.sharing.staffAccess).toHaveBeenLastCalledWith(
    token,
    "older-cursor",
  );
  const listed = body(await call("list_record_download_permissions"));
  expect(listed).toMatchObject({
    permissions: [
      {
        permissionId,
        kind: "billing",
        allowedAt: when.toISOString(),
        endsAt: later.toISOString(),
        stoppedAt: null,
        current: true,
        downloads: 2,
      },
    ],
  });
  expect(
    (listed.kinds as { kind: string; contains: string }[]).map((k) => k.kind),
  ).toEqual(["learning", "support", "billing"]);
  expect(fakes.recordAccess.list).toHaveBeenCalledWith(token);
  // A stopped permission says when.
  fakes.recordAccess.list.mockResolvedValueOnce({
    kind: "ready",
    value: [{ ...permission, revokedAt: later, current: false }],
  } as never);
  expect(body(await call("list_record_download_permissions"))).toMatchObject({
    permissions: [{ stoppedAt: later.toISOString(), current: false }],
  });
  // Refused before the store is asked.
  for (const [name, args] of [
    ["get_sharing", { extra: 1 }],
    ["list_staff_access", { before: 1 }],
    ["list_record_download_permissions", { extra: 1 }],
  ] as const)
    expect((await call(name, args))!.isError, name).toBe(true);
  expect(fakes.sharing.summary).toHaveBeenCalledTimes(1);
  // What the stores refuse, in words.
  for (const [kind, words] of [
    ["denied", "can't read this account"],
    ["unavailable", "right now"],
  ] as const) {
    fakes.sharing.summary.mockResolvedValueOnce({ kind } as never);
    expect(text(await call("get_sharing"))).toContain(words);
    fakes.sharing.staffAccess.mockResolvedValueOnce({ kind } as never);
    expect(text(await call("list_staff_access"))).toContain(words);
    fakes.recordAccess.list.mockResolvedValueOnce({ kind } as never);
    expect(text(await call("list_record_download_permissions"))).toContain(
      words,
    );
  }
  fakes.sharing.staffAccess.mockResolvedValueOnce({ kind: "invalid" } as never);
  expect(text(await call("list_staff_access", { before: "x" }))).toContain(
    "isn't valid",
  );
  const bare = setup(false, null);
  for (const name of READS)
    expect(text(await bare.call(name)), name).toContain("isn't set up");
});

it("MCPACCT-02 updating the profile changes only the fields the agent names, through the form's own checks, in one call", async () => {
  const { fakes, changes, call } = setup(true);
  const done = await call("update_profile", { displayName: "  New name " });
  expect(body(done)).toMatchObject({
    changed: true,
    profile: { displayName: "New name", goal: "everyday", weeklyMinutes: 30 },
  });
  expect(fakes.profiles.session).toHaveBeenCalledWith(token, "account");
  expect(changes.begin).toHaveBeenLastCalledWith(keyId, "update_profile");
  expect(fakes.profiles.updateProfile).toHaveBeenCalledWith(token, {
    displayName: "New name",
    background: "explorer",
    goal: "everyday",
    backgroundTags: ["explorer"],
    domainTags: [],
    itRoles: [],
    experience: null,
    exploratory: true,
    timezone: "America/Toronto",
    weeklyMinutes: 30,
  });
  // Every field, and null clears the three optional ones.
  await call("update_profile", {
    background: "technical",
    goal: "work",
    backgroundTags: [],
    domainTags: ["health"],
    itRoles: ["software"],
    experience: null,
    exploratory: false,
    timezone: null,
    weeklyMinutes: null,
  });
  expect(fakes.profiles.updateProfile).toHaveBeenLastCalledWith(
    token,
    expect.objectContaining({
      displayName: "Invented student",
      background: "technical",
      goal: "work",
      backgroundTags: [],
      experience: null,
      exploratory: false,
      timezone: null,
      weeklyMinutes: null,
    }),
  );
  await call("update_profile", { experience: "new", weeklyMinutes: 60 });
  expect(fakes.profiles.updateProfile).toHaveBeenLastCalledWith(
    token,
    expect.objectContaining({ experience: "new", weeklyMinutes: 60 }),
  );
  // An account that never chose a name, tags or times still updates.
  fakes.profiles.session.mockResolvedValueOnce({
    kind: "active",
    learner: { id: "student-ref", background: "explorer", goal: "everyday" },
  } as never);
  await call("update_profile", { displayName: "First name" });
  expect(fakes.profiles.updateProfile).toHaveBeenLastCalledWith(token, {
    displayName: "First name",
    background: "explorer",
    goal: "everyday",
    backgroundTags: [],
    domainTags: [],
    itRoles: [],
    experience: null,
    exploratory: false,
    timezone: null,
    weeklyMinutes: null,
  });
  // What the form refuses is refused with the form's words, unrecorded.
  changes.begin.mockClear();
  fakes.profiles.updateProfile.mockClear();
  // An account with no display name yet must be given one, as on the form.
  fakes.profiles.session.mockResolvedValueOnce({
    kind: "active",
    learner: { id: "student-ref", background: "explorer", goal: "everyday" },
  } as never);
  expect(text(await call("update_profile", { goal: "work" }))).toContain(
    "Display name: enter 1–80 characters",
  );
  const refusedByForm = await call("update_profile", {
    displayName: " ",
    goal: "fly",
    timezone: "Nowhere/Never",
  });
  expect(refusedByForm!.isError).toBe(true);
  expect(text(refusedByForm)).toContain("Display name: enter 1–80 characters");
  expect(text(refusedByForm)).toContain("What would you like to do?");
  expect(text(refusedByForm)).toContain("Time zone");
  for (const args of [
    {},
    { extra: 1 },
    { displayName: 1 },
    { backgroundTags: "explorer" },
    { backgroundTags: [1] },
    { exploratory: "yes" },
    { weeklyMinutes: "30" },
    { weeklyMinutes: 1.5 },
    { timezone: 5 },
    { experience: 2 },
    { displayName: null },
  ])
    expect(
      (await call("update_profile", args))!.isError,
      JSON.stringify(args),
    ).toBe(true);
  expect(changes.begin).not.toHaveBeenCalled();
  expect(fakes.profiles.updateProfile).not.toHaveBeenCalled();
  // A key whose account is gone, and a store that refuses.
  fakes.profiles.session.mockResolvedValueOnce({ kind: "expired" } as never);
  expect(text(await call("update_profile", { goal: "work" }))).toContain(
    "can't read this account",
  );
  fakes.profiles.updateProfile.mockResolvedValueOnce(false as never);
  expect((await call("update_profile", { goal: "work" }))!.isError).toBe(true);
  expect(changes.finish).toHaveBeenLastCalledWith("own", "refused");
  const bare = setup(true, null);
  expect(text(await bare.call("update_profile", { goal: "work" }))).toContain(
    "isn't set up",
  );
});

it("MCPACCT-03 MCPACCT-04 allowing operator downloads takes two calls and says what is opened for seven days; stopping a permission takes one", async () => {
  const { fakes, changes, call } = setup(true);
  const first = await call("allow_record_downloads", { kind: "support" });
  expect(body(first)).toMatchObject({
    changed: false,
    willChange: {
      kind: "support",
      records: "support requests",
      contains:
        "Your support requests: subject, message and status. Withdrawn requests show no text.",
      days: 7,
      effect:
        "Operators can download these records for 7 days, or until you stop it. Each download is listed in When staff opened my work.",
    },
  });
  expect(changes.begin).not.toHaveBeenCalled();
  expect(fakes.recordAccess.grant).not.toHaveBeenCalled();
  const done = await call("allow_record_downloads", {
    kind: "support",
    confirmationCode: body(first).confirmationCode,
  });
  expect(body(done)).toMatchObject({ changed: true, kind: "support" });
  expect(changes.begin).toHaveBeenLastCalledWith(
    keyId,
    "allow_record_downloads",
  );
  expect(fakes.recordAccess.grant).toHaveBeenCalledWith(token, "support");
  // A kind that is allowed now is refused, with when it ends: the store
  // would add nothing, and the days left are not renewed.
  const allowedAlready = await call("allow_record_downloads", {
    kind: "billing",
  });
  expect(allowedAlready!.isError).toBe(true);
  expect(text(allowedAlready)).toContain(
    `can already download the student's billing records until ${later.toISOString()}`,
  );
  // Allowed in the browser between the two calls: refused and recorded so.
  const raced = await call("allow_record_downloads", { kind: "learning" });
  fakes.recordAccess.grant.mockClear();
  fakes.recordAccess.list.mockResolvedValueOnce({
    kind: "ready",
    value: [{ ...permission, scope: "learning" }],
  } as never);
  expect(
    text(
      await call("allow_record_downloads", {
        kind: "learning",
        confirmationCode: body(raced).confirmationCode,
      }),
    ),
  ).toContain("can already download the student's learning records");
  expect(fakes.recordAccess.grant).not.toHaveBeenCalled();
  expect(changes.finish).toHaveBeenLastCalledWith("own", "refused");
  // The permissions can't be read at the second call.
  const unread = await call("allow_record_downloads", { kind: "learning" });
  fakes.recordAccess.list.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(
    (await call("allow_record_downloads", {
      kind: "learning",
      confirmationCode: body(unread).confirmationCode,
    }))!.isError,
  ).toBe(true);
  expect(fakes.recordAccess.grant).not.toHaveBeenCalled();
  for (const args of [{}, { kind: "everything" }, { kind: 1 }])
    expect((await call("allow_record_downloads", args))!.isError).toBe(true);
  fakes.recordAccess.list.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(
    text(await call("allow_record_downloads", { kind: "support" })),
  ).toContain("can't read this account");
  fakes.recordAccess.grant.mockResolvedValueOnce({
    kind: "unavailable",
  } as never);
  const again = await call("allow_record_downloads", { kind: "learning" });
  expect(
    (await call("allow_record_downloads", {
      kind: "learning",
      confirmationCode: body(again).confirmationCode,
    }))!.isError,
  ).toBe(true);

  // Stopping: one call, recorded.
  const stopped = await call("stop_record_downloads", { permissionId });
  expect(body(stopped)).toMatchObject({ changed: true, permissionId });
  expect(changes.begin).toHaveBeenLastCalledWith(
    keyId,
    "stop_record_downloads",
  );
  expect(fakes.recordAccess.revoke).toHaveBeenCalledWith(token, permissionId);
  // One that already ended or was stopped is left as it is, unrecorded.
  changes.begin.mockClear();
  fakes.recordAccess.revoke.mockClear();
  fakes.recordAccess.list.mockResolvedValueOnce({
    kind: "ready",
    value: [{ ...permission, current: false }],
  } as never);
  expect(text(await call("stop_record_downloads", { permissionId }))).toBe(
    "Nothing was changed: that permission already ended.",
  );
  fakes.recordAccess.list.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(text(await call("stop_record_downloads", { permissionId }))).toContain(
    "can't read this account",
  );
  expect(changes.begin).not.toHaveBeenCalled();
  expect(fakes.recordAccess.revoke).not.toHaveBeenCalled();
  // Not this student's, or no such permission: the store decides.
  fakes.recordAccess.list.mockResolvedValue({
    kind: "ready",
    value: [],
  } as never);
  fakes.recordAccess.revoke.mockResolvedValueOnce({ kind: "invalid" } as never);
  expect(text(await call("stop_record_downloads", { permissionId }))).toContain(
    "nothing was found",
  );
  fakes.recordAccess.revoke.mockResolvedValueOnce({ kind: "denied" } as never);
  expect((await call("stop_record_downloads", { permissionId }))!.isError).toBe(
    true,
  );
  changes.begin.mockClear();
  for (const args of [{}, { permissionId: "nope" }, { permissionId, extra: 1 }])
    expect((await call("stop_record_downloads", args))!.isError).toBe(true);
  expect(changes.begin).not.toHaveBeenCalled();
  const bare = setup(true, null);
  expect(
    text(await bare.call("allow_record_downloads", { kind: "support" })),
  ).toContain("isn't set up");
  expect(
    text(await bare.call("stop_record_downloads", { permissionId })),
  ).toContain("isn't set up");
});
