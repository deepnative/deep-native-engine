import { expect, type Page } from "@playwright/test";

/**
 * #903 REQBILL-01/04: before a student can request a coaching invoice, My
 * account needs a company name and an invoice email. This fills both, keeping
 * the recipient name, and saves. Invented values only.
 */
export async function saveBillingDetails(
  page: Page,
  origin: string,
  company = "Invented Co",
  email = "student@example.invalid",
) {
  await page.goto(origin + "/account#billing");
  await page.getByLabel("Company name", { exact: true }).fill(company);
  await page.getByLabel("Invoice email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Save billing details" }).click();
  await expect(page.getByText("Billing details saved.")).toBeVisible();
}

/**
 * #902: the company-wide two-week period before the current one (Toronto),
 * which has ended, so its invoice can be issued; and the current one.
 */
export async function defaultPeriods(pool: {
  query: <T>(sql: string) => Promise<{ rows: T[] }>;
}) {
  return (
    await pool.query<{ previous: string; current: string }>(
      "SELECT to_char(c-14,'YYYY-MM-DD') AS previous,to_char(c,'YYYY-MM-DD') AS current FROM (SELECT '2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14) AS c) d",
    )
  ).rows[0]!;
}
