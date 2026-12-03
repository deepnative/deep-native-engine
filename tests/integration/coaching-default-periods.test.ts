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
import { openStartedPeriods } from "../support/billing-periods.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #902 (owner, 1 December 2026, updated the same day): a student no
// administrator has set a billing period for reports per two weeks, Sunday
// to Saturday, on one company-wide calendar from Sunday 1 November 2026.
// They pick a year, then one of its started periods. A changed setting
// applies only going forward. Dates follow Toronto. Invented people only.
const pool = testPool(),
  members = store(pool),
  invoices = simpleInvoiceStore(pool, {
    sample: true,
    issuer: "Invented coaching issuer",
    instructions: "Sample only; do not pay.",
  }),
  application = app(members, {
    origin: "http://127.0.0.1:3000",
    secret: "coaching-weekly-test",
    mode: "test",
    simpleInvoices: invoices,
  }),
  auth = authorizationStore(pool);
let admin: string, today: string, current: string, year: number;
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
const save = (token: string, key: string, minutes = 60, revision = 0) =>
  invoices.saveCoaching(token, {
    month: key,
    minutes,
    expectedRevision: revision,
    operationId: randomUUID(),
    name: "Invented student",
    email: "student@example.invalid",
    company: "Invented Co",
  });
beforeAll(async () => {
  await migrate(pool);
  await openStartedPeriods(pool);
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
  year = Number(current.slice(0, 4));
});
afterAll(() => pool.end());

it("WEEK-01 a new student with no setting opens Coaching on the current company-wide two-week period, picked by year and period", async () => {
  const m = await member();
  const own = ready(await invoices.coachingOverview(m.token));
  expect(own).toMatchObject({
    month: current,
    period: { start: current, end: addDays(current, 13), days: 14 },
    year,
    billing: {
      defaulted: true,
      version: 0,
      schedules: [
        { version: 0, unit: "days", days: 14, startsOn: "2026-11-01" },
      ],
    },
  });
  // Every listed period has started, starts on a Sunday of the shown year
  // and lasts two weeks; the newest is this one.
  expect(own.periods[0]!.key).toBe(current);
  for (const p of own.periods) {
    expect(p.start <= today).toBe(true);
    expect(new Date(`${p.start}T00:00:00Z`).getUTCDay()).toBe(0);
    expect(Number(p.start.slice(0, 4))).toBe(year);
    expect(p.days).toBe(14);
  }
  const years = Array.from({ length: year - 2025 }, (_, i) => 2026 + i);
  expect(own.years).toEqual(years);
  const page = (await get("/account/coaching", m.token)).text;
  // #909 PICKROW-01: one dropdown, grouped by year with the newest first.
  expect(page).toContain(
    `<label>Billing period<select name="month"><optgroup label="${year}"><option value="${current}" selected>${rangeLabel(current, addDays(current, 13))} (current)</option>`,
  );
  for (const y of years) expect(page).toContain(`<optgroup label="${y}">`);
  expect(page).not.toContain('name="year"');
  expect(page).toContain(
    "You report your hours for each two weeks, Sunday to Saturday",
  );
  expect(page).not.toContain('class="month-nav"');
  // Hours save for this period and an earlier started one, within 14 days.
  expect((await save(m.token, current, 14 * 1440)).kind).toBe("ready");
  expect((await save(m.token, "2026-11-01")).kind).toBe("ready");
  // Not a period's first day, not started, a calendar month, too long.
  for (const key of [
    addDays(current, 1),
    addDays(current, 14),
    current.slice(0, 7),
    "2026-10-18",
  ])
    expect((await save((await member()).token, key)).kind).toBe("invalid");
  expect(
    (await save((await member()).token, current, 14 * 1440 + 1)).kind,
  ).toBe("invalid");
  // The administrator's form keeps 2 weeks, from the next period.
  const form = (await get(`/operator/coaching/${m.id}`, admin)).text;
  expect(form).toContain(
    "<summary>Billing period: 2 weeks, Sunday to Saturday (default)</summary>",
  );
  expect(form).toContain('<option value="14" selected>2 weeks</option>');
  expect(form).toContain(
    `<input name="startsOn" type="date" value="${addDays(current, 14)}" required>`,
  );
});

it("WEEK-02 picking a year lists only that year's started periods; a year with none is refused", async () => {
  const m = await member();
  const shown = ready(
    await invoices.coachingOverview(m.token, undefined, undefined, 2026),
  );
  expect(shown.year).toBe(2026);
  expect(shown.periods.at(-1)).toMatchObject({
    start: "2026-11-01",
    end: "2026-11-14",
  });
  for (const p of shown.periods) {
    expect(p.start.slice(0, 4)).toBe("2026");
    expect(p.start <= today).toBe(true);
  }
  // The latest started period of the year opens.
  expect(shown.month).toBe(shown.periods[0]!.key);
  const page = await get("/account/coaching?year=2026", m.token);
  expect(page.status).toBe(200);
  // #909: old ?year= links still open that year's latest started period,
  // selected inside its year group.
  expect(page.text).toMatch(
    /<optgroup label="2026"><option value="2026-\d\d-\d\d" selected>/,
  );
  for (const refused of [String(year + 1), "2025", "26"])
    expect(
      (await get(`/account/coaching?year=${refused}`, m.token)).status,
    ).toBe(422);
});

it("WEEK-03/05 an administrator's setting applies from its first day; hours submitted and invoices issued keep their period", async () => {
  const m = await member();
  const rateId = ready(
    await invoices.setCoachingRate(admin, {
      ownerId: m.id,
      effectiveMonth: "2026-11",
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  ).rateId;
  // The first default period: submitted and invoiced. This one: submitted.
  for (const key of ["2026-11-01", current]) {
    const saved = ready(await save(m.token, key, 90));
    ready(
      await invoices.submitCoaching(m.token, {
        month: key,
        rateId,
        sample: true,
        expectedRevision: saved.revision,
        operationId: randomUUID(),
      }),
    );
  }
  const { invoiceId } = ready(
    await invoices.issueCoaching(admin, {
      ownerId: m.id,
      month: "2026-11-01",
      expectedRevision: 2,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  );
  const before = ready(await invoices.invoice(admin, invoiceId, true));
  // One week from the next period on.
  const next = addDays(current, 14);
  expect(
    ready(
      await invoices.setBillingSchedule(admin, {
        ownerId: m.id,
        unit: "days",
        days: 7,
        startsOn: next,
        expectedVersion: 0,
        operationId: randomUUID(),
      }),
    ),
  ).toEqual({ version: 2, startsOn: next });
  const own = ready(await invoices.coachingOverview(m.token));
  expect(own.billing).toMatchObject({ defaulted: false, version: 2 });
  expect(own.billing.schedules.map((s) => [s.days, s.startsOn])).toEqual([
    [14, "2026-11-01"],
    [7, next],
  ]);
  // WEEK-05: the submitted and invoiced periods are as they were.
  expect(
    (
      await pool.query(
        "SELECT month,to_char(period_start,'YYYY-MM-DD') AS start,to_char(period_end,'YYYY-MM-DD') AS end,state FROM coaching_months WHERE owner_id=$1 ORDER BY period_start",
        [m.id],
      )
    ).rows,
  ).toEqual([
    {
      month: "2026-11-01",
      start: "2026-11-01",
      end: "2026-11-14",
      state: "invoiced",
    },
    {
      month: current,
      start: current,
      end: addDays(current, 13),
      state: "submitted",
    },
  ]);
  expect(
    ready(await invoices.invoice(admin, invoiceId, true)).document,
  ).toEqual(before.document);
  expect(own.period).toMatchObject({ start: current, days: 14 });
  const page = (await get("/account/coaching", m.token)).text;
  expect(page).toContain(
    `Your administrator set your billing period: <strong>2 weeks, from 1 Nov 2026; then 1 week from ${rangeLabel(next, next)}</strong>.`,
  );
  // A student with a setting saved before #902 keeps it, with no default.
  const kept = await member();
  ready(
    await invoices.setBillingSchedule(admin, {
      ownerId: kept.id,
      unit: "days",
      days: 10,
      startsOn: addDays(current, -28),
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  const theirs = ready(await invoices.coachingOverview(kept.token));
  expect(theirs.billing).toMatchObject({ defaulted: false, version: 1 });
  // #923: their own periods are opened on their page; none is yet.
  expect(theirs.period).toBeNull();
  expect(
    ready(await invoices.coachingOverview(admin, undefined, kept.id)).period,
  ).toMatchObject({ days: 10 });
});

it("WEEK-04 a period crossing a month end is billed at the rate in effect on its first day", async () => {
  const m = await member();
  // Sunday 29 November to Saturday 12 December 2026.
  const crossing = "2026-11-29";
  const rate = (
    effectiveMonth: string,
    cents: number,
    expectedVersion: number,
  ) =>
    invoices.setCoachingRate(admin, {
      ownerId: m.id,
      effectiveMonth,
      cents,
      expectedVersion,
      operationId: randomUUID(),
    });
  const november = ready(await rate("2026-11", 10000, 0));
  ready(await rate("2026-12", 15000, 1));
  expect(
    ready(await invoices.coachingOverview(m.token, crossing)).rate,
  ).toMatchObject({ cents: 10000 });
  const saved = ready(await save(m.token, crossing, 90));
  ready(
    await invoices.submitCoaching(m.token, {
      month: crossing,
      rateId: november.rateId,
      sample: true,
      expectedRevision: saved.revision,
      operationId: randomUUID(),
    }),
  );
  expect(
    ready(await invoices.coachingOverview(m.token, crossing)).entry!.snapshot,
  ).toMatchObject({
    subtotalCents: 15000,
    rate: { cents: 10000 },
    periodStart: "2026-11-29",
    periodEnd: "2026-12-12",
  });
});
