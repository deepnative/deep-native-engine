import type { Pool } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import {
  archivedStudent,
  studentAccounts,
  type StudentAccountStatus,
} from "../../src/student-accounts.ts";
import { finishMarkedDeletion } from "../../src/deletion-recovery.ts";
import type { ObjectStorage } from "../../src/evidence.ts";

// #881: archive, unarchive and guarded delete of a student. Invented ids.
vi.mock("../../src/deletion-recovery.ts", () => ({
  finishMarkedDeletion: vi.fn(async () => true),
}));
const staff = "b".repeat(64),
  student = "11111111-1111-4111-8111-111111111111",
  objects = {} as ObjectStorage;
const plain: StudentAccountStatus = {
  archived: false,
  invoices: 0,
  self: false,
  lastAdministrator: false,
};

function fixture(
  o: {
    actor?: boolean;
    found?: boolean;
    status?: Partial<StudentAccountStatus>;
    fail?: boolean;
    /** #922: the student's current display name. */
    name?: string | null;
  } = {},
) {
  const query = vi.fn(async (sql: string, _values?: unknown[]) => {
    if (o.fail && sql.startsWith("SELECT p.id")) throw Error("driver detail");
    const rows: unknown[] = sql.startsWith("SELECT p.id,a.member_id")
      ? o.actor === false
        ? []
        : [{ id: "staff", memberId: "admin-member" }]
      : sql.startsWith("SELECT w.id")
        ? o.found === false
          ? []
          : [{ id: student }]
        : sql.includes('AS "lastAdministrator"')
          ? [{ ...plain, ...o.status }]
          : sql.startsWith("SELECT display_name")
            ? [{ name: o.name === undefined ? "wk.ch" : o.name }]
            : [];
    return { rows, rowCount: rows.length };
  });
  const pool = {
    connect: async () => ({ query, release: vi.fn() }),
  } as unknown as Pool;
  return { accounts: studentAccounts(pool, objects), query };
}
const sql = (f: ReturnType<typeof fixture>) =>
  f.query.mock.calls.map(([text]) => text);
const written = (f: ReturnType<typeof fixture>) =>
  sql(f).filter((q) => /^(INSERT|UPDATE|DELETE)/.test(q));
beforeEach(() => vi.clearAllMocks());

it("ARCH881-01/03 archiving records the reason once; unarchiving restores; repeats change nothing", async () => {
  const f = fixture();
  expect(
    await f.accounts.archive(staff, {
      ownerId: student,
      reason: "  Invented: left the programme ",
    }),
  ).toEqual({ kind: "ready", value: { changed: true } });
  expect(written(f)).toEqual([
    "INSERT INTO student_archives(owner_id) VALUES($1)",
    "INSERT INTO student_account_events(actor_id,action,member_id,reason) VALUES($1,$2,$3,$4)",
  ]);
  expect(f.query.mock.calls.at(-2)![1]).toEqual([
    "staff",
    "archived",
    student,
    "Invented: left the programme",
  ]);
  // Administrator counts are serialized, then the student's workspace locked.
  expect(sql(f)).toContain(
    "SELECT pg_advisory_xact_lock(hashtext('administrators'))",
  );
  const again = fixture({ status: { archived: true } });
  expect(
    await again.accounts.archive(staff, { ownerId: student, reason: "x" }),
  ).toEqual({ kind: "ready", value: { changed: false } });
  expect(written(again)).toEqual([]);
  const back = fixture({ status: { archived: true } });
  expect(await back.accounts.unarchive(staff, { ownerId: student })).toEqual({
    kind: "ready",
    value: { changed: true },
  });
  expect(written(back)).toEqual([
    "DELETE FROM student_archives WHERE owner_id=$1",
    "INSERT INTO student_account_events(actor_id,action,member_id,reason) VALUES($1,$2,$3,$4)",
  ]);
  expect(back.query.mock.calls.at(-2)![1]).toEqual([
    "staff",
    "unarchived",
    student,
    null,
  ]);
  const active = fixture();
  expect(await active.accounts.unarchive(staff, { ownerId: student })).toEqual({
    kind: "ready",
    value: { changed: false },
  });
  expect(written(active)).toEqual([]);
});

it("GUARD881-01 no archiving or deleting yourself or the last administrator", async () => {
  for (const [status, reason] of [
    [{ self: true }, "self"],
    [{ lastAdministrator: true }, "last-administrator"],
  ] as const) {
    const archive = fixture({ status });
    expect(
      await archive.accounts.archive(staff, { ownerId: student, reason: "x" }),
    ).toEqual({ kind: "refused", reason });
    expect(written(archive)).toEqual([]);
    const remove = fixture({ status });
    expect(
      await remove.accounts.remove(staff, { ownerId: student, reason: "x" }),
    ).toEqual({ kind: "refused", reason });
    expect(written(remove)).toEqual([]);
  }
  expect(finishMarkedDeletion).not.toHaveBeenCalled();
});

it("DEL881-01/02 delete marks the account as its own deletion does and finishes it, only with no invoices", async () => {
  const f = fixture();
  expect(
    await f.accounts.remove(staff, {
      ownerId: student,
      reason: "Invented: duplicate account",
    }),
  ).toEqual({ kind: "ready", value: { deleted: true } });
  expect(written(f)).toEqual([
    "UPDATE workspaces SET deleting_at=COALESCE(deleting_at,CURRENT_TIMESTAMP) WHERE id=$1",
    "UPDATE evidence_objects SET quarantine_state='deleting' WHERE workspace_id=$1",
    "INSERT INTO student_account_events(actor_id,action,member_id,reason) VALUES($1,$2,$3,$4)",
  ]);
  expect(finishMarkedDeletion).toHaveBeenCalledWith(
    expect.anything(),
    objects,
    student,
  );
  // A failure after the marking is left to the recovery sweep.
  vi.mocked(finishMarkedDeletion).mockRejectedValueOnce(Error("storage"));
  expect(
    (
      await fixture().accounts.remove(staff, {
        ownerId: student,
        reason: "x",
      })
    ).kind,
  ).toBe("ready");
  vi.mocked(finishMarkedDeletion).mockClear();
  const invoiced = fixture({ status: { invoices: 2, archived: true } });
  expect(
    await invoiced.accounts.remove(staff, { ownerId: student, reason: "x" }),
  ).toEqual({ kind: "refused", reason: "invoices" });
  expect(written(invoiced)).toEqual([]);
  expect(finishMarkedDeletion).not.toHaveBeenCalled();
});

it("ARCH881-04 status reads the student for the page; bad input, no administrator, a missing student or a failure change nothing", async () => {
  expect(
    await fixture({ status: { invoices: 1 } }).accounts.status(staff, student),
  ).toEqual({ kind: "ready", value: { ...plain, invoices: 1 } });
  const accounts = fixture().accounts;
  for (const call of [
    accounts.status("bad", student),
    accounts.status(staff, "bad"),
    accounts.archive(staff, { ownerId: student, reason: " " }),
    accounts.archive(staff, null as never),
    accounts.remove(staff, { ownerId: student, reason: "x".repeat(501) }),
    accounts.remove(staff, null as never),
    accounts.unarchive(staff, null as never),
    accounts.unarchive(staff, { ownerId: "bad" }),
  ])
    expect((await call).kind).toBe("invalid");
  expect(
    (await fixture({ actor: false }).accounts.status(staff, student)).kind,
  ).toBe("denied");
  expect(
    (await fixture({ found: false }).accounts.status(staff, student)).kind,
  ).toBe("not-found");
  expect(
    (await fixture({ fail: true }).accounts.status(staff, student)).kind,
  ).toBe("unavailable");
  expect(archivedStudent("l.id")).toBe(
    "EXISTS(SELECT 1 FROM student_archives sa WHERE sa.owner_id=l.id)",
  );
});

// #922 ADMINNAME-01..03: an administrator renames a student.
it("ADMINNAME-01 renames the student by the profile rule and keeps the previous name in the entry", async () => {
  const f = fixture();
  expect(
    await f.accounts.rename(staff, {
      ownerId: student,
      displayName: "  Wei Chen ",
    }),
  ).toEqual({ kind: "ready", value: { changed: true } });
  expect(written(f)).toEqual([
    "UPDATE learners SET display_name=$2 WHERE id=$1",
    "INSERT INTO student_account_events(actor_id,action,member_id,reason) VALUES($1,$2,$3,$4)",
  ]);
  expect(f.query.mock.calls.at(-3)![1]).toEqual([student, "Wei Chen"]);
  expect(f.query.mock.calls.at(-2)![1]).toEqual([
    "staff",
    "renamed",
    student,
    "wk.ch",
  ]);
  // A student with no name yet: the entry has no previous name.
  const unnamed = fixture({ name: null });
  await unnamed.accounts.rename(staff, { ownerId: student, displayName: "A" });
  expect(unnamed.query.mock.calls.at(-2)![1]).toEqual([
    "staff",
    "renamed",
    student,
    null,
  ]);
  // The same name again changes nothing.
  const same = fixture({ name: "Wei Chen" });
  expect(
    await same.accounts.rename(staff, {
      ownerId: student,
      displayName: "Wei Chen",
    }),
  ).toEqual({ kind: "ready", value: { changed: false } });
  expect(written(same)).toEqual([]);
});
it("ADMINNAME-02/03 refuses an invalid name, a missing student and anyone but a current administrator", async () => {
  for (const displayName of [
    "",
    "   ",
    "x".repeat(81),
    "Wei\u0007Chen",
    "Wei Chen\n",
    7,
  ]) {
    const f = fixture();
    expect(
      await f.accounts.rename(staff, {
        ownerId: student,
        displayName: displayName as string,
      }),
    ).toEqual({ kind: "invalid" });
    expect(f.query).not.toHaveBeenCalled();
  }
  expect(
    await fixture().accounts.rename(
      staff,
      null as unknown as { ownerId: string; displayName: string },
    ),
  ).toEqual({ kind: "invalid" });
  expect(
    await fixture().accounts.rename(staff, { ownerId: "x", displayName: "A" }),
  ).toEqual({ kind: "invalid" });
  expect(
    await fixture({ actor: false }).accounts.rename(staff, {
      ownerId: student,
      displayName: "A",
    }),
  ).toEqual({ kind: "denied" });
  expect(
    await fixture({ found: false }).accounts.rename(staff, {
      ownerId: student,
      displayName: "A",
    }),
  ).toEqual({ kind: "not-found" });
});
