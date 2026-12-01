import { test, expect, type Page } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";

// #871 (owner, 30 November 2026): the administrator reaches every invoice,
// 100 a page, and Outstanding counts the money its aging lines add up to,
// with unpaid samples named apart. Synthetic staff credentials stay out of
// traces; every person and amount is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L350] INVLIST-01 INVAGE-01 an administrator pages past 100 invoices and reads Outstanding with samples apart", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    // 1. A student accepts one sample invoice; 104 more are copied from it.
    await f.publishFixture();
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    const a = (await f.staff("platform_admin")).page;
    const today = (
      await f.pool.query<{ day: string }>(
        "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS day",
      )
    ).rows[0]!.day;
    await a.goto(`${f.origin}/operator/invoices?ownerId=${id}`);
    await a.getByLabel("Student", { exact: true }).selectOption(id);
    await a.locator(`input[name="courses"][value='["FND-001",2]']`).check();
    await a.locator('input[name="amount_FND-001_2"]').fill("10.00");
    await a.getByLabel("Starts on", { exact: true }).fill(today);
    await a.getByLabel("Configured tax amount per invoice (CAD)").fill("0.00");
    await a
      .getByRole("button", { name: "Prepare course billing proposal" })
      .click();
    await s.goto(f.origin + "/account/purchases");
    await s.getByLabel("Invoice recipient name").fill("Invented student");
    await s
      .getByLabel("Invoice email")
      .fill("invented-student@example.invalid");
    await s
      .getByRole("checkbox", { name: /I accept these exact courses/ })
      .check();
    await s
      .getByRole("button", { name: "Accept courses and create invoice" })
      .click();
    await expect(
      s.getByRole("heading", { name: "Invoice", exact: true }),
    ).toBeVisible();
    await f.pool.query(
      `INSERT INTO simple_invoices(id,owner_id,cycle,document,sample,total_cents,created_at)
       SELECT gen_random_uuid(),owner_id,0,jsonb_set(document,'{number}',to_jsonb('SAMPLE-P'||lpad(n::text,3,'0'))),true,total_cents,created_at-n*interval '1 minute'
         FROM simple_invoices, generate_series(1,104) n WHERE owner_id=$1`,
      [id],
    );

    // 2. The list shows 100, says how many, and pages to the rest.
    await a.goto(f.origin + "/operator/invoices");
    const pages = a.getByRole("navigation", { name: "Invoice pages" });
    await expect(pages).toContainText("Showing 1–100 of 105");
    await expect(a.locator("table.invoice-list tbody tr")).toHaveCount(100);
    await expect(
      a.getByText("Samples, not money CAD 1050.00", { exact: true }),
    ).toBeVisible();
    await expect(
      a.locator(".invoice-summary a").first().locator("strong"),
    ).toHaveText("CAD 0.00");
    expect(await noSidewaysScroll(a)).toBe(true);
    await pages.getByRole("link", { name: "Older invoices" }).click();
    await expect(pages).toContainText("Showing 101–105 of 105");
    await expect(a.locator("table.invoice-list tbody tr")).toHaveCount(5);
    await expect(a.locator("table.invoice-list")).toContainText("SAMPLE-P104");
    await a.screenshot({
      path: info.outputPath("invoice-list-page-2.png"),
      fullPage: true,
    });
    await pages.getByRole("link", { name: "Newer invoices" }).click();
    await expect(pages).toContainText("Showing 1–100 of 105");
  } finally {
    await f.close();
  }
});
