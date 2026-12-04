import { expect, it, vi } from "vitest";
import {
  ADMIN_TOOL_NAMES,
  agentServer,
  type AdminMcpStores,
} from "../../src/mcp-admin-tools.ts";
import { holderReference } from "../../src/mcp-admin-write-tools.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import { MCP_TOOL_NAMES, type McpStores } from "../../src/mcp-tools.ts";

// #943 MCPREAD-01..03 against fakes: the course on offer for a student's
// key, and a student's coaches and coaching hours by month for an
// administrator's allowed key. Invented people only.
const token = "a".repeat(64),
  adminToken = "d".repeat(64),
  studentId = "44444444-4444-4444-8444-444444444444",
  coachA = "e".repeat(64),
  coachB = "f".repeat(64);
const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const ready = (value: unknown) => ({ kind: "ready", value });
const offer = {
  manifest: {
    programId: "foundation",
    programVersion: 1,
    termId: "local-foundation-1",
    termVersion: 1,
    title: "Applied AI foundations",
    capacity: 20,
    simulation: true,
    lessons: [
      { id: "FND-001", version: 2, sourceDigest: "x", outcome: "Outcome one" },
    ],
  },
  digest: "digest",
  revision: 3,
  state: "open",
  availability: "ready",
  remaining: 19,
  lessons: [{ id: "FND-001", version: 2, title: "Invented lesson" }],
};
const dashboard = {
  month: "2026-11",
  today: "2026-12",
  summary: {
    submittedMinutes: 90,
    contractorsSubmitted: 1,
    invoicedCents: 15000,
    invoicesNotSent: 1,
    outstandingCents: 15000,
    awaitingReview: 2,
    oldestWaitingDays: 4,
  },
  contractors: [
    {
      id: studentId,
      displayName: "Invented student",
      rateCents: 10000,
      minutes: 90,
      previousMinutes: null,
      yearMinutes: 90,
      status: "submitted",
      sent: null,
      balanceCents: null,
      periodKey: "2026-11-15",
    },
  ],
};
const renewal = {
  ownerId: studentId,
  displayName: null,
  renewsOn: "2026-12-10",
  days: 7,
};
function stores() {
  return {
    programs: { mine: gives(ready(null)), overview: gives(ready(offer)) },
    invoices: { coachingDashboard: gives(ready(dashboard)) },
    coachingTerms: { renewalsDue: gives(ready([renewal])) },
    administration: { console: gives(ready({})) },
    roles: {
      learnerCoaches: gives(
        ready({
          assigned: [coachB],
          coaches: [
            { emailHash: coachA, label: "Invented coach A" },
            { emailHash: coachB, label: "Invented coach B" },
          ],
        }),
      ),
    },
  };
}
type Fakes = ReturnType<typeof stores>;
function setup(fakes: Partial<Fakes> = stores(), allowed = true) {
  const base = {
      members: { session: vi.fn() },
      memberExport: {},
      programs: fakes.programs,
    } as unknown as McpStores,
    admin = {
      administration: fakes.administration,
      invoices: fakes.invoices,
      coachingTerms: fakes.coachingTerms,
      roles: fakes.roles,
    } as unknown as AdminMcpStores,
    server = agentServer(base, admin, token, allowed ? adminToken : undefined);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await server.call(name, args)) as ToolResult | null;
  return { fakes: fakes as Fakes, server, call };
}
const text = (result: ToolResult | null) =>
  (result!.content[0] as { text: string }).text;
const body = (result: ToolResult | null) =>
  result!.structuredContent as Record<string, unknown>;

it("MCPREAD-01 a student's key reads the course on offer as Courses shows it", async () => {
  const { fakes, server, call } = setup(stores(), false);
  expect(MCP_TOOL_NAMES).toContain("get_course_offer");
  expect(
    server.tools.find((tool) => tool.name === "get_course_offer")!.annotations,
  ).toMatchObject({ readOnlyHint: true });
  expect(body(await call("get_course_offer"))).toEqual({
    course: "Applied AI foundations",
    availability: "ready",
    capacity: 20,
    simulation: true,
    lessons: [
      { id: "FND-001", title: "Invented lesson", outcome: "Outcome one" },
    ],
  });
  expect(fakes.programs.overview).toHaveBeenCalledWith();
  // A lesson the course no longer has a title for still shows its outcome.
  fakes.programs.overview.mockResolvedValueOnce(
    ready({ ...offer, lessons: [] }) as never,
  );
  expect(body(await call("get_course_offer"))).toMatchObject({
    lessons: [{ id: "FND-001", title: null, outcome: "Outcome one" }],
  });
  expect((await call("get_course_offer", { extra: 1 }))!.isError).toBe(true);
  fakes.programs.overview.mockResolvedValueOnce({
    kind: "unavailable",
  } as never);
  expect(text(await call("get_course_offer"))).toContain("right now");
  expect(text(await setup({}, false).call("get_course_offer"))).toContain(
    "isn't set up",
  );
  // No administrator tool exists without an allowance.
  for (const name of [
    "admin_get_student_coaches",
    "admin_get_coaching_by_month",
  ])
    expect(await call(name, {})).toBeNull();
});

it("MCPREAD-02 an allowed key reads a student's coaches by label and reference, never by email hash", async () => {
  const { fakes, server, call } = setup();
  expect(ADMIN_TOOL_NAMES).toEqual(
    expect.arrayContaining([
      "admin_get_student_coaches",
      "admin_get_coaching_by_month",
    ]),
  );
  for (const name of [
    "admin_get_student_coaches",
    "admin_get_coaching_by_month",
  ])
    expect(
      server.tools.find((tool) => tool.name === name)!.annotations,
    ).toMatchObject({ readOnlyHint: true });
  const read = await call("admin_get_student_coaches", {
    studentReference: studentId,
  });
  expect(body(read)).toEqual({
    studentReference: studentId,
    coaches: [
      {
        holderReference: holderReference(coachA),
        label: "Invented coach A",
        coachesThisStudent: false,
      },
      {
        holderReference: holderReference(coachB),
        label: "Invented coach B",
        coachesThisStudent: true,
      },
    ],
  });
  expect(text(read)).not.toContain(coachA);
  expect(fakes.roles.learnerCoaches).toHaveBeenCalledWith(
    adminToken,
    studentId,
  );
  for (const args of [
    {},
    { studentReference: 1 },
    { studentReference: studentId, x: 1 },
  ])
    expect((await call("admin_get_student_coaches", args))!.isError).toBe(true);
  expect(fakes.roles.learnerCoaches).toHaveBeenCalledTimes(1);
  fakes.roles.learnerCoaches.mockResolvedValueOnce({
    kind: "not-found",
  } as never);
  expect(
    text(
      await call("admin_get_student_coaches", { studentReference: studentId }),
    ),
  ).toContain("Nothing was found");
  // A student whose page no longer opens has no Coaches box to read.
  expect(fakes.administration.console).toHaveBeenCalledWith(
    adminToken,
    studentId,
  );
  const asked = fakes.roles.learnerCoaches.mock.calls.length;
  fakes.administration.console.mockResolvedValueOnce({
    kind: "not-found",
  } as never);
  expect(
    text(
      await call("admin_get_student_coaches", { studentReference: studentId }),
    ),
  ).toContain("Nothing was found");
  expect(fakes.roles.learnerCoaches).toHaveBeenCalledTimes(asked);
  fakes.roles.learnerCoaches.mockResolvedValueOnce({ kind: "denied" } as never);
  expect(
    text(
      await call("admin_get_student_coaches", { studentReference: studentId }),
    ),
  ).toContain("administrator tools are no longer allowed");
  expect(
    text(
      await setup({}).call("admin_get_student_coaches", {
        studentReference: studentId,
      }),
    ),
  ).toContain("isn't set up");
});

it("MCPREAD-03 an allowed key reads coaching hours by month with the renewals due, and is refused once administration ends", async () => {
  const { fakes, call } = setup();
  const read = body(await call("admin_get_coaching_by_month"));
  expect(read).toEqual({
    month: "2026-11",
    currentMonth: "2026-12",
    summary: dashboard.summary,
    truncated: false,
    students: [
      {
        studentReference: studentId,
        displayName: "Invented student",
        rateCents: 10000,
        minutes: 90,
        previousMonthMinutes: null,
        yearMinutes: 90,
        status: "submitted",
        invoiceSent: null,
        balanceCents: null,
        periodKey: "2026-11-15",
      },
    ],
    renewalsDue: [
      {
        studentReference: studentId,
        displayName: null,
        renewsOn: "2026-12-10",
        days: 7,
      },
    ],
  });
  expect(fakes.invoices.coachingDashboard).toHaveBeenCalledWith(
    adminToken,
    undefined,
  );
  expect(fakes.coachingTerms.renewalsDue).toHaveBeenCalledWith(adminToken);
  await call("admin_get_coaching_by_month", { month: "2026-10" });
  expect(fakes.invoices.coachingDashboard).toHaveBeenLastCalledWith(
    adminToken,
    "2026-10",
  );
  for (const args of [{ month: 10 }, { extra: 1 }])
    expect((await call("admin_get_coaching_by_month", args))!.isError).toBe(
      true,
    );
  // A month the page refuses, and an allowance that has ended.
  fakes.invoices.coachingDashboard.mockResolvedValueOnce({
    kind: "invalid",
  } as never);
  expect(
    text(await call("admin_get_coaching_by_month", { month: "2099-01" })),
  ).toContain("isn't valid");
  fakes.invoices.coachingDashboard.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  expect(text(await call("admin_get_coaching_by_month"))).toContain(
    "Administrator tools aren't allowed",
  );
  fakes.coachingTerms.renewalsDue.mockResolvedValueOnce({
    kind: "denied",
  } as never);
  expect(text(await call("admin_get_coaching_by_month"))).toContain(
    "Administrator tools aren't allowed",
  );
  // The renewals can't be read: never blamed on the arguments.
  fakes.coachingTerms.renewalsDue.mockResolvedValueOnce({
    kind: "invalid",
  } as never);
  expect(text(await call("admin_get_coaching_by_month"))).toContain(
    "Administrator tools aren't allowed",
  );
  // A full page of students says there are more.
  fakes.invoices.coachingDashboard.mockResolvedValueOnce(
    ready({
      ...dashboard,
      contractors: Array.from({ length: 100 }, () => dashboard.contractors[0]),
    }) as never,
  );
  expect(body(await call("admin_get_coaching_by_month")).truncated).toBe(true);
  // A site without coaching terms has no renewals to list.
  expect(
    body(
      await setup({ ...stores(), coachingTerms: undefined }).call(
        "admin_get_coaching_by_month",
      ),
    ).renewalsDue,
  ).toBeNull();
  expect(text(await setup({}).call("admin_get_coaching_by_month"))).toContain(
    "isn't set up",
  );
});
