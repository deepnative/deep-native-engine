import { test, expect, type Page } from "@playwright/test";
import {
  addDays,
  dayLabel,
  periodLabel,
  rangeLabel,
} from "../../src/coaching-values.ts";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import {
  defaultPeriods,
  saveBillingDetails,
} from "../support/billing-details-browser.ts";

// #902 (owner, 1 December 2026): a student no administrator has set a billing
// period for reports per two weeks, Sunday to Saturday, on one company-wide
// calendar from Sunday 1 November 2026. A changed setting applies only going
// forward. Synthetic staff credentials stay out of traces; everything invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L358] WEEK-01/02/03/05 a new student picks a year and a started two-week period; an administrator's new length applies from the next period and the requested period keeps its dates", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const { previous, current } = await defaultPeriods(f.pool);
    const year = current.slice(0, 4),
      next = addDays(current, 14);

    // 1. WEEK-01: with no setting, Coaching opens on the current period.
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    await saveBillingDetails(s, f.origin);
    await s.goto(f.origin + "/account/coaching");
    await expect(s.getByRole("navigation", { name: "Months" })).toHaveCount(0);
    // #909 PICKROW-01: one dropdown grouped by year, newest year first.
    await expect(s.locator('select[name="year"]')).toHaveCount(0);
    await expect(
      s.locator('select[name="month"] optgroup').first(),
    ).toHaveAttribute("label", year);
    const periods = s.locator('select[name="month"] option');
    await expect(periods.first()).toHaveText(
      `${rangeLabel(current, addDays(current, 13))} (current)`,
    );
    await expect(s.locator('select[name="month"]')).toHaveValue(current);
    await expect(
      s.getByRole("heading", {
        name: periodLabel({
          key: current,
          start: current,
          end: addDays(current, 13),
        }),
      }),
    ).toBeVisible();
    await expect(
      s.getByRole("region", { name: "Your billing period" }),
    ).toContainText(
      "You report your hours for each two weeks, Sunday to Saturday",
    );
    // WEEK-02: every offered period has started; none after today's.
    await expect(periods.last()).toHaveText(
      year === "2026" ? "1 – 14 Nov 2026" : /.+/,
    );
    await expect(
      s.locator(`select[name="month"] option[value="${next}"]`),
    ).toHaveCount(0);
    await expect(
      s.locator('select[name="month"] optgroup[label="2026"] option').last(),
    ).toHaveText("1 – 14 Nov 2026");
    await expect(s.getByRole("button", { name: "Show periods" })).toHaveCount(
      0,
    );
    // PICKROW-03: the dropdown and its one button share a row and fit.
    const row = s.locator("form.period-row");
    const [select, button] = await Promise.all([
      row.locator("select").boundingBox(),
      row.getByRole("button", { name: "Open period" }).boundingBox(),
    ]);
    expect(
      Math.abs(select!.y + select!.height - (button!.y + button!.height)),
    ).toBeLessThan(4);
    expect(await noSidewaysScroll(s)).toBe(true);
    await s.screenshot({
      path: info.outputPath("student-two-week-periods.png"),
      fullPage: true,
    });

    // 2. The administrator sets a rate; the student requests the previous
    //    period's invoice.
    const a = (await f.staff("platform_admin")).page;
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await s.getByLabel("Hours", { exact: true }).fill("4");
    await s.getByLabel("Minutes", { exact: true }).fill("0");
    await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
    await s.getByRole("button", { name: "Save and request invoice" }).click();
    await expect(s.getByText("Status: Awaiting review")).toBeVisible();

    // 3. WEEK-03: the administrator's form keeps 2 weeks and suggests the
    //    next period; they choose 1 week from then.
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    const billing = a.locator("details#billing-period");
    await expect(billing.locator("summary")).toHaveText(
      "Billing period: 2 weeks, Sunday to Saturday (default)",
    );
    await billing.locator("summary").click();
    await expect(a.getByLabel("Billing period length")).toHaveValue("14");
    await expect(a.getByLabel("First period starts on")).toHaveValue(next);
    await a.getByLabel("Billing period length").selectOption("7");
    await a.getByRole("button", { name: "Save billing period" }).click();
    await expect(billing).toContainText(`then 1 week from ${dayLabel(next)}`);
    expect(await noSidewaysScroll(a)).toBe(true);

    // 4. WEEK-05: the requested period keeps its dates and its request.
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await expect(s.getByText("Status: Awaiting review")).toBeVisible();
    await expect(
      s.getByRole("heading", {
        name: periodLabel({
          key: previous,
          start: previous,
          end: addDays(previous, 13),
        }),
      }),
    ).toBeVisible();
    await expect(
      s.getByRole("region", { name: "Your billing period" }),
    ).toContainText(`then 1 week from ${dayLabel(next)}`);
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a
      .getByRole("checkbox", { name: /I reviewed these submitted hours/ })
      .check();
    await a.getByRole("button", { name: "Issue coaching invoice" }).click();
    await expect(
      a.locator(".invoice-lines tbody tr").first().locator("td"),
    ).toHaveText([
      "1",
      `Coaching services Sample learner · ${rangeLabel(previous, addDays(previous, 13))}`,
      "4.00",
      "120.00",
      "480.00",
    ]);
  } finally {
    await f.close();
  }
});
