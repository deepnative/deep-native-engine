import { test, expect, type Page } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import { openInvoicePanel } from "../support/invoice-panels.ts";

// #859 (owner, 30 November 2026): an administrator reverses a payment that
// was recorded by mistake, with a reason only staff see. The balance is due
// again and both entries stay. Synthetic staff credentials stay out of
// traces; every person, amount and reference is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L346] PAYFIX-01/04 an administrator reverses a payment recorded by mistake; the balance is due again and the student sees the reversal", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    // 1. The student accepts a one-time course invoice.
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
    await a.locator('input[name="amount_FND-001_2"]').fill("25.00");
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
      .getByRole("checkbox", {
        name: /I accept these exact courses and one-time billing terms/,
      })
      .check();
    await s
      .getByRole("button", { name: "Accept courses and create invoice" })
      .click();
    await expect(
      s.getByRole("heading", { name: "Invoice", exact: true }),
    ).toBeVisible();
    const invoiceId = s.url().split("/").at(-1)!;

    // 2. Staff record the full amount by mistake.
    await a.goto(`${f.origin}/operator/invoices/${invoiceId}`);
    await openInvoicePanel(a, "payment");
    await a.getByLabel("Amount received (CAD)").fill("25.00");
    await a.getByLabel("Received on").fill(today);
    await a.getByLabel("Evidence reference").fill("Invented e-Transfer 77");
    await a
      .getByRole("checkbox", { name: /I verified these funds were received/ })
      .check();
    await a.getByRole("button", { name: "Record offline payment" }).click();

    // 3. They reverse it: the reason is required, then the balance is due again.
    const bar = a.locator(".invoice-actions");
    await bar.locator("details.action-menu > summary").click();
    await bar.locator('a[href="#reverse"]').click();
    const panel = a.locator("section#reverse");
    await expect(panel).toBeVisible();
    await panel
      .getByRole("checkbox", { name: /Reverse this CAD 25.00 payment/ })
      .check();
    await panel.getByRole("button", { name: "Reverse this payment" }).click();
    await expect(panel.getByLabel("Reason")).toBeFocused();
    await panel
      .getByLabel("Reason")
      .fill("Invented: belonged to another student's invoice");
    await panel.getByRole("button", { name: "Reverse this payment" }).click();
    await expect(a.locator(".invoice-timeline")).toContainText(
      "Payment reversed · CAD 25.00 · Reason: Invented: belonged to another student's invoice",
    );
    await expect(a.getByRole("link", { name: "Record payment" })).toBeVisible();
    expect(await noSidewaysScroll(a)).toBe(true);

    // 4. The student sees both entries and the balance due, but not the reason.
    await s.goto(`${f.origin}/account/purchases/invoices/${invoiceId}`);
    const record = s.getByRole("region", { name: "Payment record" });
    await expect(record).toContainText("Receipt");
    await expect(record).toContainText("Payment reversed");
    await expect(record).toContainText("Recorded by mistake; no money moved");
    await expect(s.locator("main")).not.toContainText(
      "belonged to another student",
    );
    await expect(
      s.getByText("Balance").locator("xpath=following-sibling::dd[1]"),
    ).toHaveText("CAD 25.00");
    expect(await noSidewaysScroll(s)).toBe(true);
    await s.screenshot({
      path: info.outputPath("student-reversed-payment.png"),
      fullPage: true,
    });

    // 5. Change history names the invoice and shows the reason.
    await a.goto(f.origin + "/operator/changes");
    const list = a.getByRole("region", { name: "Changes" });
    await expect(list).toContainText("reversed a payment of CAD 25.00 from");
    await expect(list).toContainText(
      "Reason: Invented: belonged to another student's invoice",
    );
  } finally {
    await f.close();
  }
});
