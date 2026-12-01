import type { Pool } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import {
  launchCleanup,
  launchCleanupAtStart,
} from "../../src/launch-cleanup.ts";
import { finishMarkedDeletion } from "../../src/deletion-recovery.ts";
import {
  changeText,
  type ChangeEntry,
} from "../../src/staff-change-history.ts";
import type { ObjectStorage } from "../../src/evidence.ts";

// #892 launch cleanup, with an invented database. The PostgreSQL behaviour
// is proven in tests/integration/launch-cleanup.test.ts.
vi.mock("../../src/deletion-recovery.ts", () => ({
  finishMarkedDeletion: vi.fn(async () => true),
}));
const objects = {} as ObjectStorage;
const account = (id: string, admin: boolean, extra = {}) => ({
  id,
  workspace: id,
  deleting: false,
  demo: false,
  name: null,
  admin,
  ...extra,
});
const counts = {
  files: 2,
  samples: 3,
  onDeleted: 2,
  onKept: 1,
  orphaned: 0,
  payments: 1,
  plans: 1,
  real: 1,
  coaching: 0,
};
function fixture(
  accounts = [account("a", true), account("b", false)],
  o: { left?: number; done?: boolean; fail?: boolean } = {},
) {
  const query = vi.fn(async (sql: string, _values?: unknown[]) => {
    if (o.fail && sql.startsWith("SELECT p.id,w.id")) throw Error("detail");
    const rows: unknown[] = sql.startsWith("SELECT 1 FROM launch_cleanup_runs")
      ? o.done
        ? [{}]
        : []
      : sql.startsWith("SELECT p.id,w.id")
        ? accounts
        : sql.includes("AS files")
          ? [counts]
          : sql.includes("FROM principals WHERE id=ANY")
            ? [{ n: o.left ?? 0 }]
            : sql.startsWith("SELECT count(*)::int AS n")
              ? [{ n: 0 }]
              : [];
    return {
      rows,
      rowCount: sql.startsWith("UPDATE simple_invoice_plans") ? 1 : rows.length,
    };
  });
  const pool = {
    connect: async () => ({ query, release: vi.fn() }),
    query,
  } as unknown as Pool;
  return { cleanup: launchCleanup(pool, objects), query, pool };
}
const sql = (f: ReturnType<typeof fixture>) =>
  f.query.mock.calls.map(([text]) => text);
const writes = (f: ReturnType<typeof fixture>) =>
  sql(f).filter((q) => /^(INSERT|UPDATE|DELETE)/.test(q));
beforeEach(() => vi.clearAllMocks());

it("LAUNCH-08 the plan is read only and names kept administrators", async () => {
  const f = fixture([
    account("a", true, { name: "Invented Admin", demo: true }),
    account("c", true),
    account("b", false, { demo: true, deleting: true }),
  ]);
  expect(await f.cleanup.plan()).toEqual({
    accountsToDelete: 1,
    accountsCreatedOnDemoSite: 1,
    accountsAlreadyDeleting: 1,
    privateFiles: 2,
    administratorsKept: [
      { displayName: "Invented Admin", createdOnDemoSite: true },
      { displayName: "(no display name)", createdOnDemoSite: false },
    ],
    sampleInvoices: 3,
    sampleInvoicesOnDeletedAccounts: 2,
    sampleInvoicesOnKeptAccounts: 1,
    sampleInvoicesWithoutAccount: 0,
    samplePaymentRecords: 1,
    samplePlansCancelled: 1,
    realInvoicesKeptForRetention: 1,
    sampleCoachingSubmissionsOnKeptAccounts: 0,
  });
  expect(sql(f)).toContain("SET TRANSACTION READ ONLY");
  expect(writes(f)).toEqual([]);
  expect(sql(f).some((q) => q.includes("FOR UPDATE"))).toBe(false);
});

it("LAUNCH-12 runs once: marks, removes samples, records the run, then finishes each deletion", async () => {
  // d is already being deleted (by its member or #881): counted once,
  // finished once, and not marked a second time.
  const f = fixture(
    [
      account("a", true),
      account("b", false),
      account("c", false),
      account("d", false, { deleting: true }),
    ],
    { left: 1 },
  );
  vi.mocked(finishMarkedDeletion)
    .mockResolvedValueOnce(true)
    .mockRejectedValueOnce(Error("storage detail"));
  expect(await f.cleanup.once("892")).toEqual({
    kind: "deleted",
    accountsDeleted: 2,
    accountsLeftForRecovery: 1,
    sampleInvoicesDeleted: 3,
    samplePlansCancelled: 1,
    sampleInvoicesRemaining: 0,
  });
  const at = (text: string) => sql(f).findIndex((q) => q.startsWith(text));
  expect(
    f.query.mock.calls[at("SELECT pg_advisory_xact_lock(hashtext($1))")]![1],
  ).toEqual(["launch-cleanup-892"]);
  for (const [first, then] of [
    ["SELECT 1 FROM launch_cleanup_runs", "UPDATE workspaces SET deleting_at"],
    [
      "SET LOCAL dne.sample_invoice_cleanup='on'",
      "DELETE FROM simple_invoices",
    ],
    ["UPDATE workspaces SET deleting_at", "INSERT INTO launch_cleanup_runs"],
  ])
    expect(at(first!)).toBeLessThan(at(then!));
  expect(sql(f)).toContain(
    "SELECT pg_advisory_xact_lock(hashtext('administrators'))",
  );
  // The run row carries the Change history counts.
  expect(f.query.mock.calls[at("INSERT INTO launch_cleanup_runs")]![1]).toEqual(
    ["892", 3, 3, 1],
  );
  expect(
    f.query.mock.calls.find(([q]) =>
      q.startsWith("DELETE FROM simple_invoices"),
    )![1],
  ).toEqual([["b", "c", "d"]]);
  expect(
    f.query.mock.calls
      .filter(([q]) => q.startsWith("UPDATE workspaces SET deleting_at"))
      .map(([, values]) => values),
  ).toEqual([["b"], ["c"]]);
  expect(vi.mocked(finishMarkedDeletion).mock.calls.map((c) => c[2])).toEqual([
    "b",
    "c",
    "d",
  ]);
});

it("LAUNCH-12 does nothing again once done, or when no administrator would be left", async () => {
  const again = fixture(undefined, { done: true });
  expect(await again.cleanup.once("892")).toEqual({ kind: "already-done" });
  const none = fixture([account("b", false)]);
  expect(await none.cleanup.once("892")).toEqual({
    kind: "no-administrator",
  });
  for (const f of [again, none]) expect(writes(f)).toEqual([]);
  expect(finishMarkedDeletion).not.toHaveBeenCalled();
});

it("LAUNCH-13 at start-up it logs numbers only, and a failure never stops the site", async () => {
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  await launchCleanupAtStart(
    fixture([
      account("a", true, { name: "Invented Admin" }),
      account("b", false),
    ]).pool,
    objects,
    log,
  );
  const deleted = JSON.parse(lines[0]!);
  expect(deleted).toMatchObject({
    event: "launch-cleanup-892",
    status: "deleted",
    accountsDeleted: 1,
    sampleInvoicesRemaining: 0,
    before: { accountsToDelete: 1, administratorsKept: 1, sampleInvoices: 3 },
  });
  expect(deleted.kind).toBeUndefined();
  expect(lines[0]).not.toContain("Invented Admin");
  await launchCleanupAtStart(
    fixture(undefined, { done: true }).pool,
    objects,
    log,
  );
  expect(JSON.parse(lines[1]!)).toMatchObject({ status: "already-done" });
  await launchCleanupAtStart(fixture([account("b", false)]).pool, objects, log);
  expect(JSON.parse(lines[2]!)).toMatchObject({ status: "no-administrator" });
  await launchCleanupAtStart(
    fixture(undefined, { fail: true }).pool,
    objects,
    log,
  );
  expect(JSON.parse(lines[3]!)).toEqual({
    event: "launch-cleanup-892",
    status: "failed",
  });
  // The default log is the container log.
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  await launchCleanupAtStart(fixture(undefined, { done: true }).pool, objects);
  expect(info).toHaveBeenCalledOnce();
  info.mockRestore();
});

it("LAUNCH-14 Change history shows the launch cleanup's counts, with no staff member", () => {
  const entry = {
    source: "launch",
    action: "cleanup",
    at: new Date("2026-12-01T06:00:00Z"),
    actorFound: false,
    actorName: null,
    personFound: false,
    personName: null,
    holderFound: false,
    holderName: null,
    role: null,
    month: null,
    amountCents: null,
    reason:
      "3 accounts deleted, 3 sample invoices deleted, 1 real invoices kept for retention",
  } satisfies ChangeEntry;
  expect(changeText(entry)).toBe(
    "Launch cleanup (#892): 3 accounts deleted, 3 sample invoices deleted, 1 real invoices kept for retention.",
  );
});
