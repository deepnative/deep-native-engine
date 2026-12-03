import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../src/app.ts";
import { migrate, store } from "../../src/store.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import { addDays, rangeLabel } from "../../src/coaching-values.ts";
import { COOKIE } from "../../src/session.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { withLoopback } from "../support/loopback-server.ts";
import {
  changeHistoryBody,
  changeText,
  readChangeHistory,
} from "../../src/staff-change-history.ts";

// #923 (owner, 3 December 2026): students enter hours only in billing
// periods an administrator opened. New periods start closed; at release only
// 1-14 Nov 2026 is open. Closing keeps saved work visible and administrator
// actions working; each open and close is in Change history. Invented people.
const pool = testPool(),
  members = store(pool),
  invoices = simpleInvoiceStore(pool, {
    sample: true,
    issuer: "Invented coaching issuer",
    instructions: "Sample only; do not pay.",
  }),
  application = app(members, {
    origin: "http://127.0.0.1:3000",
    secret: "coaching-period-openings-test",
    mode: "test",
    simpleInvoices: invoices,
  }),
  auth = authorizationStore(pool);
const FIRST = "2026-11-01",
  SECOND = "2026-11-15";
let admin: string, current: string, today: string;
const ready = <T>(result: InvoiceResult<T>): T => {
  if (result.kind !== "ready")
    throw Error(`Expected ready, got ${result.kind}`);
  return result.value;
};
async function member() {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const s = await members.session(token, "account");
  if (s.kind !== "active") throw Error();
  return { token, id: s.learner.id };
}
const get = (path: string, token: string) =>
  withLoopback(application, (s) =>
    request(s)
      .get(path)
      .set("Host", "127.0.0.1:3000")
      .set("Cookie", `${COOKIE}=${token}`),
  );
const save = (token: string, key: string, minutes = 90, revision = 0) =>
  invoices.saveCoaching(token, {
    month: key,
    minutes,
    expectedRevision: revision,
    operationId: randomUUID(),
    name: "Invented student",
    email: "student@example.invalid",
    company: "Invented Co",
  });
const setOpen = (start: string, open: boolean, ownerId?: string) =>
  invoices.setPeriodOpen(admin, {
    ...(ownerId ? { ownerId } : {}),
    start,
    open,
    operationId: randomUUID(),
  });
/** Entries listed since `from`, the last entry's ID before the change. */
const events = async (action: string, month: string, from: string) =>
  (
    await pool.query<{ member: string | null }>(
      "SELECT member_id AS member FROM billing_change_events WHERE action=$1 AND month=$2 AND id>$3 ORDER BY id",
      [action, month, from],
    )
  ).rows;
const mark = async () =>
  (
    await pool.query<{ id: string }>(
      "SELECT COALESCE(max(id),0)::text AS id FROM billing_change_events",
    )
  ).rows[0]!.id;
/** Change history as an administrator reads it, newest first. */
async function history() {
  const client = await pool.connect();
  try {
    const read = await readChangeHistory(client, undefined);
    if (read.kind !== "ready") throw Error();
    return read.value.entries.map(changeText).join("\n");
  } finally {
    client.release();
  }
}
async function rate(ownerId: string) {
  return ready(
    await invoices.setCoachingRate(admin, {
      ownerId,
      effectiveMonth: "2026-11",
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  ).rateId;
}
beforeAll(async () => {
  await migrate(pool);
  admin = randomBytes(32).toString("hex");
  await auth.provisionStaff(
    admin,
    "platform_admin",
    new Date(Date.now() + 3600000),
  );
  ({ today, current } = (
    await pool.query<{ today: string; current: string }>(
      "SELECT to_char(toronto_today(),'YYYY-MM-DD') AS today,to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14)),'YYYY-MM-DD') AS current",
    )
  ).rows[0]!);
  // The state at release: only the first company-wide period is open.
  // Earlier files in this lane may have opened others.
  await pool.query(
    "DELETE FROM coaching_period_openings WHERE owner_id IS NULL AND period_start<>$1",
    [FIRST],
  );
  await pool.query(
    "UPDATE coaching_period_openings SET open=true WHERE owner_id IS NULL AND period_start=$1",
    [FIRST],
  );
});
afterAll(() => pool.end());

it("PERIODOPEN-01 at release a student is offered only 1-14 Nov 2026; saving hours for 15-28 Nov is refused", async () => {
  // The migration seeds 1-14 Nov 2026 open and every later period closed.
  expect(
    (
      await pool.query(
        "SELECT to_char(period_start,'YYYY-MM-DD') AS start,open FROM coaching_period_openings WHERE owner_id IS NULL",
      )
    ).rows,
  ).toEqual([{ start: FIRST, open: true }]);
  const m = await member();
  const own = ready(await invoices.coachingOverview(m.token));
  expect(own.periodGroups).toEqual([
    {
      year: 2026,
      periods: [{ key: FIRST, start: FIRST, end: "2026-11-14", days: 14 }],
    },
  ]);
  expect(own).toMatchObject({ month: FIRST, open: true });
  const page = (await get("/account/coaching", m.token)).text;
  expect(page).toContain(
    `<optgroup label="2026"><option value="${FIRST}" selected>1 – 14 Nov 2026</option></optgroup>`,
  );
  expect(page).not.toContain(`value="${SECOND}"`);
  expect(page).toContain('id="hours-form"');
  expect((await save(m.token, SECOND)).kind).toBe("invalid");
  expect((await get(`/account/coaching?month=${SECOND}`, m.token)).status).toBe(
    422,
  );
  expect(ready(await save(m.token, FIRST)).revision).toBe(1);
  // The administrator still sees every started period, closed or open.
  const theirs = ready(await invoices.coachingOverview(admin, SECOND, m.id));
  expect(theirs).toMatchObject({
    month: SECOND,
    open: false,
    ownPeriods: null,
  });
  expect(theirs.periodGroups.flatMap((g) => g.periods)[0]!.key).toBe(current);
  const adminPage = (
    await get(`/operator/coaching/${m.id}?month=${SECOND}`, admin)
  ).text;
  expect(adminPage).toContain(
    "Closed: the student can’t add or change hours for this period.",
  );
  expect(adminPage).toContain('href="/operator/billing-periods"');
});

it("PERIODOPEN-02 an administrator opens 15-28 Nov; students can save and request it, and Change history says so", async () => {
  const list = (await get("/operator/billing-periods", admin)).text;
  expect(list).toContain("<h1>Billing periods</h1>");
  expect(list).toContain(
    `<td data-label="Period">15 – 28 Nov 2026</td><td data-label="Students">Closed</td>`,
  );
  expect(list).toContain(
    `<td data-label="Period">1 – 14 Nov 2026</td><td data-label="Students">Open</td>`,
  );
  const from = await mark();
  expect(ready(await setOpen(SECOND, true))).toEqual({
    start: SECOND,
    open: true,
  });
  // Opening it again changes nothing and is not listed twice.
  ready(await setOpen(SECOND, true));
  expect(await events("period_opened", SECOND, from)).toEqual([
    { member: null },
  ]);
  const m = await member(),
    rateId = await rate(m.id);
  expect(
    ready(await invoices.coachingOverview(m.token))
      .periodGroups.flatMap((g) => g.periods)
      .map((p) => p.key),
  ).toEqual([SECOND, FIRST]);
  const saved = ready(await save(m.token, SECOND));
  ready(
    await invoices.submitCoaching(m.token, {
      month: SECOND,
      rateId,
      sample: true,
      expectedRevision: saved.revision,
      operationId: randomUUID(),
    }),
  );
  expect(await history()).toContain(
    `opened the billing period starting ${SECOND} for students.`,
  );
  expect(changeHistoryBody({ entries: [], older: null }, true)).toContain(
    "opening and closing billing periods",
  );
});

it("PERIODOPEN-03 closing a period with a draft keeps it visible to the student, read only, while the administrator can still edit and issue", async () => {
  ready(await setOpen(SECOND, true));
  const m = await member(),
    rateId = await rate(m.id);
  const draft = ready(await save(m.token, SECOND));
  const other = await member(),
    otherRate = await rate(other.id),
    submitted = ready(
      await invoices.submitCoaching(other.token, {
        month: SECOND,
        rateId: otherRate,
        sample: true,
        expectedRevision: ready(await save(other.token, SECOND)).revision,
        operationId: randomUUID(),
      }),
    );
  const from = await mark();
  ready(await setOpen(SECOND, false));
  expect(await events("period_closed", SECOND, from)).toHaveLength(1);
  // The student can't change, request or recall it, and isn't offered it.
  expect((await save(m.token, SECOND, 120, draft.revision)).kind).toBe(
    "conflict",
  );
  expect(
    (
      await invoices.submitCoaching(m.token, {
        month: SECOND,
        rateId,
        sample: true,
        expectedRevision: draft.revision,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  expect(
    (
      await invoices.recallCoaching(other.token, {
        month: SECOND,
        expectedRevision: submitted.revision,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  const own = ready(await invoices.coachingOverview(m.token, SECOND));
  expect(own).toMatchObject({ month: SECOND, open: false });
  expect(own.entry).toMatchObject({ minutes: 90, state: "draft" });
  expect(own.periodGroups.flatMap((g) => g.periods).map((p) => p.key)).toEqual([
    FIRST,
  ]);
  const page = (await get(`/account/coaching?month=${SECOND}`, m.token)).text;
  expect(page).toContain(
    "This period is closed, so its hours can’t be changed",
  );
  expect(page).not.toContain('id="hours-form"');
  expect(page).toContain(`?month=${SECOND}`);
  const otherPage = (
    await get(`/account/coaching?month=${SECOND}`, other.token)
  ).text;
  expect(otherPage).not.toContain("Recall request");
  // The administrator changes the hours and issues the draft's invoice.
  const changed = ready(
    await invoices.overrideCoachingHours(admin, {
      ownerId: m.id,
      month: SECOND,
      minutes: 120,
      reason: "Invented correction",
      expectedRevision: draft.revision,
      operationId: randomUUID(),
    }),
  );
  ready(
    await invoices.issueCoachingFromDraft(admin, {
      ownerId: m.id,
      month: SECOND,
      expectedRevision: changed.revision,
      taxCents: 0,
      reason: "Invented reason",
      operationId: randomUUID(),
    }),
  );
  ready(
    await invoices.issueCoaching(admin, {
      ownerId: other.id,
      month: SECOND,
      expectedRevision: submitted.revision,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  );
  expect(
    ready(await invoices.coachingOverview(m.token, SECOND)).entry,
  ).toMatchObject({ minutes: 120, state: "invoiced" });
  expect((await get(`/account/coaching`, m.token)).text).toContain(
    `?month=${SECOND}`,
  );
  expect(await history()).toContain(
    `closed the billing period starting ${SECOND} for students.`,
  );
});

it("PERIODOPEN-04 a student on their own billing period sees only periods opened on their page", async () => {
  const m = await member();
  // A weekly period from 1 Nov 2026, as an administrator set before it began.
  await pool.query(
    "INSERT INTO coaching_billing_schedules(id,owner_id,version,unit,days,starts_on,actor_id) VALUES($1,$2,1,'days',7,$3,$4)",
    [randomUUID(), m.id, FIRST, randomUUID()],
  );
  // The company-wide opening of 1-14 Nov doesn't open a one-week period.
  let own = ready(await invoices.coachingOverview(m.token));
  expect(own.periodGroups).toEqual([]);
  expect(own.period).toBeNull();
  expect((await get("/account/coaching", m.token)).text).toContain(
    "<h2>No billing period is open</h2>",
  );
  expect((await save(m.token, "2026-11-08")).kind).toBe("invalid");
  const theirs = ready(await invoices.coachingOverview(admin, undefined, m.id));
  expect(theirs.ownPeriods![0]).toMatchObject({ started: false, open: false });
  expect(theirs.ownPeriods).toContainEqual({
    key: "2026-11-08",
    start: "2026-11-08",
    end: "2026-11-14",
    days: 7,
    started: true,
    open: false,
  });
  expect((await get(`/operator/coaching/${m.id}`, admin)).text).toContain(
    'action="/operator/coaching/' + m.id + '/period-open"',
  );
  const from = await mark();
  ready(await setOpen("2026-11-08", true, m.id));
  expect(await events("student_period_opened", "2026-11-08", from)).toEqual([
    { member: m.id },
  ]);
  own = ready(await invoices.coachingOverview(m.token));
  expect(own.periodGroups.flatMap((g) => g.periods).map((p) => p.key)).toEqual([
    "2026-11-08",
  ]);
  expect(ready(await save(m.token, "2026-11-08")).revision).toBe(1);
  // Another student isn't affected, and a student on the default periods is
  // opened on Billing periods, not their own page.
  const plain = await member();
  expect((await setOpen(FIRST, true, plain.id)).kind).toBe("invalid");
  // Not a first day of theirs.
  expect((await setOpen("2026-11-09", true, m.id)).kind).toBe("invalid");
  ready(await setOpen("2026-11-08", false, m.id));
  expect((await save(m.token, "2026-11-08", 60, 1)).kind).toBe("conflict");
  expect(await history()).toContain(
    "closed the billing period starting 2026-11-08 for someone with no name set.",
  );
});

it("PERIODOPEN-05 a period that hasn't started can be opened but isn't offered until it starts", async () => {
  const next = addDays(current, 14);
  ready(await setOpen(next, true));
  const list = (await get("/operator/billing-periods", admin)).text;
  expect(list).toContain(
    `<td data-label="Period">${rangeLabel(next, addDays(next, 13))}</td><td data-label="Students">Open from its first day</td>`,
  );
  const m = await member();
  expect(
    ready(await invoices.coachingOverview(m.token))
      .periodGroups.flatMap((g) => g.periods)
      .some((p) => p.key === next),
  ).toBe(false);
  expect((await save(m.token, next)).kind).toBe("invalid");
  // Only the listed coming periods, and only a period's first day.
  expect((await setOpen(addDays(current, 14 * 7), true)).kind).toBe("invalid");
  expect((await setOpen(addDays(current, 1), true)).kind).toBe("invalid");
  expect((await setOpen("2026-10-18", true)).kind).toBe("invalid");
  ready(await setOpen(next, false));
  expect(today >= current).toBe(true);
});
