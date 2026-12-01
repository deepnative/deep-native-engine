import { test, expect, type Page } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";

// #869 (owner, 30 November 2026): an administrator withdraws a proposal the
// student hasn't accepted and cancels an accepted monthly agreement, each with
// a reason the student sees. Synthetic staff credentials stay out of traces;
// every person, amount and reason is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L344] PLANADMIN-01..05 an administrator withdraws a proposal and cancels a monthly agreement, with reasons the student sees", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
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
    const offer = async (cadence: "one_time" | "monthly", amount: string) => {
      await a.goto(`${f.origin}/operator/invoices?ownerId=${id}`);
      await a.getByLabel("Student", { exact: true }).selectOption(id);
      await a.locator(`input[name="courses"][value='["FND-001",2]']`).check();
      await a.locator('input[name="amount_FND-001_2"]').fill(amount);
      await a.getByLabel("Billing", { exact: true }).selectOption(cadence);
      await a.getByLabel("Starts on", { exact: true }).fill(today);
      await a
        .getByLabel("Configured tax amount per invoice (CAD)")
        .fill("0.00");
      await a
        .getByRole("button", { name: "Prepare course billing proposal" })
        .click();
    };
    const plans = a.getByRole("region", {
      name: "Course proposals and agreements",
    });

    // 1. A proposal made with the wrong amount is withdrawn with a reason.
    await offer("one_time", "100.00");
    await expect(plans).toContainText("Proposed, not accepted");
    await plans.getByRole("button", { name: "Withdraw proposal" }).click();
    await expect(
      plans.getByLabel("Reason for withdrawing this proposal"),
    ).toBeFocused();
    await plans
      .getByLabel("Reason for withdrawing this proposal")
      .fill("Invented: wrong amount, a new proposal follows");
    await plans
      .getByRole("checkbox", { name: /Withdraw this proposal/ })
      .check();
    await plans.getByRole("button", { name: "Withdraw proposal" }).click();
    await expect(
      a.getByText("Proposal withdrawn. The student can no longer accept it."),
    ).toBeVisible();
    await expect(plans).toContainText(
      "No open proposals or monthly agreements.",
    );

    // 2. The student sees it was withdrawn, why, and has nothing to accept.
    await s.goto(f.origin + "/account/purchases");
    await expect(
      s.getByText(
        "Your administrator withdrew this proposal, so it can no longer be accepted. Reason: Invented: wrong amount, a new proposal follows",
      ),
    ).toBeVisible();
    await expect(
      s.getByRole("button", { name: "Accept courses and create invoice" }),
    ).toHaveCount(0);

    // 3. A monthly agreement the student accepted is cancelled from its next cycle.
    await offer("monthly", "10.00");
    await s.goto(f.origin + "/account/purchases");
    await s.getByLabel("Invoice recipient name").fill("Invented student");
    await s
      .getByLabel("Invoice email")
      .fill("invented-student@example.invalid");
    await s
      .getByRole("checkbox", {
        name: /I accept these exact courses and monthly recurring invoices/,
      })
      .check();
    await s
      .getByRole("button", { name: "Accept courses and create invoice" })
      .click();
    await expect(
      s.getByRole("heading", { name: "Invoice", exact: true }),
    ).toBeVisible();
    await a.goto(`${f.origin}/operator/invoices?ownerId=${id}`);
    await expect(plans).toContainText("Accepted, invoicing monthly");
    await plans
      .getByLabel("Reason for cancelling this agreement")
      .fill("Invented: course ended early");
    await plans
      .getByRole("checkbox", { name: /Stop invoicing this agreement/ })
      .check();
    await plans.getByRole("button", { name: "Cancel agreement" }).click();
    await expect(
      a.getByText(
        "Agreement cancelled. No further monthly invoices will be issued; issued invoices are unchanged.",
      ),
    ).toBeVisible();
    expect(await noSidewaysScroll(a)).toBe(true);

    // 4. The student sees why; the issued invoice is still there, unchanged.
    await s.goto(f.origin + "/account/purchases");
    await expect(
      s.getByText(
        "Your administrator cancelled this agreement from its next invoice. Invoices already issued are unchanged. Reason: Invented: course ended early",
      ),
    ).toBeVisible();
    await expect(s.locator(".invoice-list a")).toHaveCount(1);
    await expect(s.locator(".invoice-list")).toContainText("Unpaid");
    await expect(
      s.getByRole("button", { name: "Cancel future billing" }),
    ).toHaveCount(0);
    expect(await noSidewaysScroll(s)).toBe(true);
    await s.screenshot({
      path: info.outputPath("student-plans.png"),
      fullPage: true,
    });

    // 5. Both are in Change history with their reasons.
    await a.goto(f.origin + "/operator/changes");
    const list = a.getByRole("region", { name: "Changes" });
    await expect(list).toContainText(
      "withdrew a course proposal of CAD 100.00 for",
    );
    await expect(list).toContainText(
      "Reason: Invented: wrong amount, a new proposal follows",
    );
    await expect(list).toContainText(
      "cancelled the monthly course agreement of CAD 10.00 for",
    );
    await expect(list).toContainText("Reason: Invented: course ended early");
  } finally {
    await f.close();
  }
});
