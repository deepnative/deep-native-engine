import { expect, it, vi } from "vitest";
import {
  ADMIN_TOOL_NAMES,
  agentServer,
  type AdminMcpStores,
} from "../../src/mcp-admin-tools.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import type { McpStores } from "../../src/mcp-tools.ts";

// #961 MCPREP-01..05 against fakes: an administrator's allowed key reads the
// reports and diagnostics its owner's pages show. Every figure is invented.
const token = "a".repeat(64),
  adminToken = "d".repeat(64),
  invoiceId = "55555555-5555-4555-8555-555555555555",
  accountId = "44444444-4444-4444-8444-444444444444",
  asOf = new Date("2026-12-08T15:00:00Z");
const REPORTS = [
  "admin_get_invoice_reconciliation",
  "admin_get_course_agreements",
  "admin_get_staff_capacity",
  "admin_get_delivery_cost",
  "admin_get_metrics",
  "admin_get_diagnostics",
  "admin_look_up_email",
];
const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const cash = (group: string, invoices: number) => ({
  group,
  invoices,
  invoicedCents: invoices * 10000,
  status: invoices ? "consistent" : "empty",
});
const reconciliation = {
  asOf,
  groups: [cash("sample", 2), cash("configured", 0)],
  flagged: [
    {
      id: invoiceId,
      number: "SAMPLE-0001",
      group: "sample",
      gapCents: 500,
      flags: ["receipts_differ"],
    },
    {
      id: "66666666-6666-4666-8666-666666666666",
      number: "",
      group: "configured",
      gapCents: 0,
      flags: ["voided"],
    },
  ],
  flaggedTotal: 2,
  manual: {
    mismatchedMembers: 0,
    mismatchCents: 0,
    comparedMembers: 1,
    notComparableInvoices: 0,
  },
  testEvents: { received: 3 },
  aiRequests: { requests: 4 },
};
const counts = (offered: number) => ({
  offered,
  accepted: offered,
  waiting: 0,
  withdrawn: 0,
  active: offered,
  cancelled: 0,
  firstOffered: offered ? asOf : null,
  lastOffered: offered ? asOf : null,
  firstAccepted: null,
  lastAccepted: null,
  consistent: true,
});
const capacity = {
  asOf,
  groups: [
    { service: "coaching", status: "consistent", records: 1, covered: 1 },
    { service: "formal-review", status: "empty", records: 0, covered: 0 },
  ],
  reviewTime: {
    status: "consistent",
    open: 1,
    openMinutes: 60,
    completed: 2,
    reviewMinutes: 90,
    preparationMinutes: 20,
  },
  supportTime: {
    status: "recorded",
    open: 0,
    openMinutes: 0,
    completed: 1,
    supportMinutes: 30,
    preparationMinutes: 10,
  },
  aiUsage: {
    estimated: 5,
    estimatedPoints: 50,
    settled: 4,
    settledPoints: 36,
    settledEstimatePoints: 40,
  },
};
const metrics = {
  scope: "synthetic-local-preview",
  accounts: "demo",
  asOf,
  definitions: { accounts: "Demo accounts only." },
  learning: { disclosure: "suppressed" },
  segments: {},
  cohorts: [],
  usefulness: { disclosure: "suppressed", helpfulShareBand: null },
  contributions: {},
};
const site = {
  accounts: 12,
  verifiedEmails: 9,
  unverifiedEmails: 2,
  passwords: 7,
  day: { attach: 1, signIn: 4, used: 3, notices: 0, lookups: 1 },
  latestMigration: 181,
};
const found = {
  address: "invented.student@example.test",
  verified: { accountId, displayName: "Invented Student", since: asOf },
  unverified: null,
  links: [{ purpose: "sign_in", created: asOf, state: "used" }],
  notices: [asOf],
};
function stores() {
  return {
    reconciliation: {
      snapshot: gives({ kind: "ready", value: reconciliation }),
    },
    agreements: {
      snapshot: gives({
        kind: "ready",
        value: { asOf, real: counts(0), test: counts(3) },
      }),
    },
    capacity: { snapshot: gives({ kind: "ready", value: capacity }) },
    metrics: { snapshot: gives(metrics), logExport: gives(true) },
    diagnostics: {
      site: gives({ kind: "ready", value: site }),
      email: gives({ kind: "ready", value: found }),
    },
  };
}
type Fakes = ReturnType<typeof stores>;
function setup(
  fakes: Partial<Fakes> = stores(),
  { allowed = true, live = false } = {},
) {
  const base = {
      members: { session: vi.fn() },
      memberExport: {},
    } as unknown as McpStores,
    admin = { reports: { ...fakes, live } } as unknown as AdminMcpStores,
    server = agentServer(base, admin, token, allowed ? adminToken : undefined);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await server.call(name, args)) as ToolResult | null;
  return { fakes: fakes as Fakes, server, call };
}
const text = (result: ToolResult | null) =>
  (result!.content[0] as { text: string }).text;
const body = (result: ToolResult | null) =>
  result!.structuredContent as ReturnType<typeof JSON.parse>;

it("MCPREP-01 an allowed key reads the reconciliation and agreement figures the pages show, sample and test apart, with the pages' caution", async () => {
  const { fakes, server, call } = setup();
  // Listed after the other reads and before the tool that ends the allowance.
  expect(ADMIN_TOOL_NAMES.slice(-8)).toEqual([
    ...REPORTS,
    "admin_end_administrator_tools",
  ]);
  for (const name of REPORTS)
    expect(
      server.tools.find((tool) => tool.name === name)!.annotations,
      name,
    ).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  const read = body(await call("admin_get_invoice_reconciliation"));
  expect(read).toEqual({
    asOf: asOf.toISOString(),
    caution: expect.stringContaining("what staff recorded"),
    groups: reconciliation.groups,
    testEvents: reconciliation.testEvents,
    aiRequests: reconciliation.aiRequests,
    manualRecords: reconciliation.manual,
    flagged: [
      {
        invoiceId,
        number: "SAMPLE-0001",
        group: "sample",
        gapCents: 500,
        flags: ["receipts_differ"],
      },
      {
        invoiceId: "66666666-6666-4666-8666-666666666666",
        // An older invoice without a printed number is listed as the page lists it.
        number: "DN-66666666",
        group: "configured",
        gapCents: 0,
        flags: ["voided"],
      },
    ],
    flaggedTotal: 2,
  });
  expect(read.caution).toContain("not revenue");
  expect(fakes.reconciliation.snapshot).toHaveBeenCalledWith(adminToken);
  const agreements = body(await call("admin_get_course_agreements"));
  expect(agreements).toMatchObject({
    asOf: asOf.toISOString(),
    real: { offered: 0, firstOffered: null, consistent: true },
    test: { offered: 3, firstOffered: asOf.toISOString() },
  });
  expect(agreements.caution).toContain("not revenue");
  expect(fakes.agreements.snapshot).toHaveBeenCalledWith(adminToken);
  // The pages take no query; the tools take no arguments.
  for (const name of [
    "admin_get_invoice_reconciliation",
    "admin_get_course_agreements",
  ])
    expect(text(await call(name, { month: "2026-12" })), name).toContain(
      "isn't valid",
    );
  expect(fakes.reconciliation.snapshot).toHaveBeenCalledTimes(1);
});

it("MCPREP-02 staff capacity and delivery cost give the minutes and simulated points their pages show, and nobody is named", async () => {
  const { fakes, call } = setup();
  const read = body(await call("admin_get_staff_capacity"));
  expect(read).toEqual({
    asOf: asOf.toISOString(),
    caution: expect.stringContaining("not proof of qualification"),
    groups: capacity.groups,
    reviewTime: capacity.reviewTime,
    supportTime: capacity.supportTime,
  });
  const cost = body(await call("admin_get_delivery_cost"));
  expect(cost).toEqual({
    asOf: asOf.toISOString(),
    caution: expect.stringContaining("No cost in money"),
    staffTime: {
      completedReviews: 2,
      reviewMinutes: 90,
      reviewPreparationMinutes: 20,
      completedSupportBookings: 1,
      supportMinutes: 30,
      supportPreparationMinutes: 10,
      staffMinutes: 150,
    },
    aiUse: capacity.aiUsage,
  });
  expect(cost.caution).toContain("simulated");
  // Both read the one snapshot the two pages read.
  expect(fakes.capacity.snapshot).toHaveBeenCalledTimes(2);
  expect(fakes.capacity.snapshot).toHaveBeenCalledWith(adminToken);
});

it("MCPREP-03 reading metrics is recorded as an export, and nothing is returned when the record can't be written", async () => {
  const { fakes, server, call } = setup();
  expect(
    server.tools.find((tool) => tool.name === "admin_get_metrics")!.annotations,
  ).toMatchObject({ readOnlyHint: true, idempotentHint: false });
  const read = await call("admin_get_metrics");
  expect(body(read)).toMatchObject({
    scope: "synthetic-local-preview",
    accounts: "demo",
    asOf: asOf.toISOString(),
    usefulness: { disclosure: "suppressed" },
  });
  expect(fakes.metrics.snapshot).toHaveBeenCalledWith(adminToken);
  expect(fakes.metrics.logExport).toHaveBeenCalledExactlyOnceWith(adminToken);
  fakes.metrics.logExport.mockResolvedValueOnce(false as never);
  const unlogged = await call("admin_get_metrics");
  expect(unlogged!.isError).toBe(true);
  expect(unlogged!.structuredContent).toBeUndefined();
  expect(text(unlogged)).toContain("aren't allowed");
  // Not an administrator any more: nothing is read out and nothing is logged.
  fakes.metrics.snapshot.mockResolvedValueOnce(null as never);
  fakes.metrics.logExport.mockClear();
  expect(text(await call("admin_get_metrics"))).toContain("aren't allowed");
  expect(fakes.metrics.logExport).not.toHaveBeenCalled();
  fakes.metrics.snapshot.mockRejectedValueOnce(new Error("invented failure"));
  const failed = text(await call("admin_get_metrics"));
  expect(failed).toContain("right now");
  expect(failed).not.toContain("invented failure");
});

it("MCPREP-04 diagnostics gives the site counts, and an email lookup gives the page's answer and is refused for a value that isn't an address", async () => {
  const { fakes, server, call } = setup();
  expect(body(await call("admin_get_diagnostics"))).toEqual({
    ...site,
    note: expect.stringContaining("Nothing here changes an account"),
  });
  expect(fakes.diagnostics.site).toHaveBeenCalledWith(adminToken);
  expect(
    server.tools.find((tool) => tool.name === "admin_look_up_email")!
      .annotations,
  ).toMatchObject({ readOnlyHint: true, idempotentHint: false });
  const read = body(
    await call("admin_look_up_email", { email: found.address }),
  );
  expect(read).toEqual({
    address: found.address,
    verified: {
      studentReference: accountId,
      name: "Invented Student",
      since: asOf.toISOString(),
    },
    unverified: null,
    links: [{ purpose: "sign_in", created: asOf.toISOString(), state: "used" }],
    noAccountNotices: [asOf.toISOString()],
    note: expect.stringContaining("recorded"),
  });
  expect(fakes.diagnostics.email).toHaveBeenCalledExactlyOnceWith(
    adminToken,
    found.address,
  );
  // The form's own checks, before the store is asked.
  for (const bad of [
    {},
    { email: 7 },
    { email: "" },
    { email: `${"a".repeat(250)}@example.test` },
    { email: found.address, extra: 1 },
  ])
    expect((await call("admin_look_up_email", bad))!.isError).toBe(true);
  expect(fakes.diagnostics.email).toHaveBeenCalledTimes(1);
  // The store decides what an address is, and records nothing for the rest.
  fakes.diagnostics.email.mockResolvedValueOnce({ kind: "invalid" } as never);
  expect(
    text(await call("admin_look_up_email", { email: "not an address" })),
  ).toContain("isn't valid");
});

it("MCPREP-05 the report tools need an allowance, say so once it has ended, aren't set up in live mode, and a failing store is unavailable", async () => {
  const without = setup(stores(), { allowed: false });
  for (const name of REPORTS)
    expect(await without.call(name, {}), name).toBeNull();
  const lookup = { email: found.address };
  const args = (name: string) => (name === "admin_look_up_email" ? lookup : {});
  for (const kind of ["denied", "unavailable"] as const) {
    const fakes = stores();
    for (const fake of [
      fakes.reconciliation.snapshot,
      fakes.agreements.snapshot,
      fakes.capacity.snapshot,
      fakes.diagnostics.site,
      fakes.diagnostics.email,
    ])
      fake.mockResolvedValue({ kind } as never);
    const { call } = setup(fakes);
    for (const name of REPORTS.filter((n) => n !== "admin_get_metrics")) {
      const result = await call(name, args(name));
      expect(result!.isError, name).toBe(true);
      expect(result!.structuredContent, name).toBeUndefined();
      expect(text(result), name).toContain(
        kind === "denied" ? "aren't allowed for this key" : "right now",
      );
    }
  }
  // Live mode: the pages show nothing there, and metrics has no such rule.
  const live = setup(stores(), { live: true });
  for (const name of REPORTS.filter((n) => n !== "admin_get_metrics"))
    expect(text(await live.call(name, args(name))), name).toContain(
      "isn't set up",
    );
  expect(live.fakes.reconciliation.snapshot).not.toHaveBeenCalled();
  expect(live.fakes.diagnostics.email).not.toHaveBeenCalled();
  expect(body(await live.call("admin_get_metrics")).scope).toBe(
    "synthetic-local-preview",
  );
  // The pages take no query; none of these tools takes an argument.
  const strict = setup();
  for (const name of REPORTS.filter((n) => n !== "admin_look_up_email"))
    expect(text(await strict.call(name, { month: "2026-12" })), name).toContain(
      "isn't valid",
    );
  expect(strict.fakes.metrics.snapshot).not.toHaveBeenCalled();
  // An address someone signed up with and never verified.
  strict.fakes.diagnostics.email.mockResolvedValueOnce({
    kind: "ready",
    value: { ...found, verified: null, unverified: found.verified },
  } as never);
  expect(body(await strict.call("admin_look_up_email", lookup))).toMatchObject({
    verified: null,
    unverified: { studentReference: accountId, name: "Invented Student" },
  });
  // A site without these stores.
  const bare = setup({});
  for (const name of REPORTS)
    expect(text(await bare.call(name, args(name))), name).toContain(
      "isn't set up",
    );
  // A store that throws is unavailable, never its error.
  const broken = stores();
  broken.capacity.snapshot.mockRejectedValue(new Error("invented failure"));
  const thrown = text(await setup(broken).call("admin_get_staff_capacity"));
  expect(thrown).toContain("right now");
  expect(thrown).not.toContain("invented failure");
});
