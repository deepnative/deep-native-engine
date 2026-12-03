/**
 * #923 (owner, 3 December 2026): students enter hours only in billing periods
 * an administrator opened, and at release only 1-14 Nov 2026 is open. Tests
 * written before #923 save hours in any started company-wide period, so they
 * open every one that has started (Toronto), as an administrator would.
 */
import { hash } from "../../src/store.ts";
import { coachingPeriodKey } from "../../src/coaching-values.ts";

export async function openStartedPeriods(pool: {
  query: (sql: string) => Promise<unknown>;
}) {
  await pool.query(
    `INSERT INTO coaching_period_openings(owner_id,period_start,open)
     SELECT NULL,d::date,true FROM generate_series(date '2026-11-01',toronto_today(),interval '14 days') d
     ON CONFLICT(owner_id,period_start) DO UPDATE SET open=true`,
  );
}
/**
 * #923: an administrator opened one period for one student, by their session
 * token: a period of their own billing period, or a calendar month (by its
 * first day) as students reported before #832. Other keys are left alone, so
 * a refusal still comes from the period rules.
 */
export async function openForStudent(
  pool: { query: (sql: string, values: unknown[]) => Promise<unknown> },
  token: string,
  key: string,
) {
  if (!coachingPeriodKey(key)) return;
  await pool.query(
    `INSERT INTO coaching_period_openings(owner_id,period_start,open)
     SELECT id,$2::date,true FROM principals WHERE token_hash=$1
     ON CONFLICT(owner_id,period_start) DO UPDATE SET open=true`,
    [hash(token), key.length === 7 ? `${key}-01` : key],
  );
}
