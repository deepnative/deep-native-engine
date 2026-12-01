import { test, expect, type Page } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import { openInvoicePanel } from "../support/invoice-panels.ts";

// #873 (owner, 30 November 2026): staff change history lists an invoice email,
// a student cancelling their plan, saved coaching terms and an agreed change,
// names each invoice and links to it, and shows the reason an action needed.
// Synthetic staff credentials stay out of traces; everything is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L342] HISTORY-01/02/03 change history names the invoice, shows the reason and lists sends, terms, agreed changes and a cancelled plan", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    // 1. The student registers; the administrator offers a monthly course.
    await f.publishFixture();
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    const a = (await f.staff("platform_admin")).page;
    await a.goto(f.origin + "/operator/invoices");
    await a.getByText("More actions", { exact: true }).click();
    await a.getByLabel("Student", { exact: true }).selectOption(id);
    await a.locator(`input[name="courses"][value='["FND-001",2]']`).check();
    await a.locator('input[name="amount_FND-001_2"]').fill("10.00");
    await a.getByLabel("Billing", { exact: true }).selectOption("monthly");
    const today = (
      await f.pool.query<{ day: string }>(
        "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS day",
      )
    ).rows[0]!.day;
    await a.getByLabel("Starts on", { exact: true }).fill(today);
    await a.getByLabel("Configured tax amount per invoice (CAD)").fill("0.00");
    await a
      .getByRole("button", { name: "Prepare course billing proposal" })
      .click();

    // 2. The student accepts, which issues the first monthly invoice.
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
    const invoiceId = s.url().split("/").at(-1)!;
    const number = (
      await f.pool.query<{ number: string }>(
        "SELECT document->>'number' AS number FROM simple_invoices WHERE id=$1",
        [invoiceId],
      )
    ).rows[0]!.number;

    // 3. The administrator simulates the invoice email, then voids it with a reason.
    await a.goto(`${f.origin}/operator/invoices/${invoiceId}`);
    await openInvoicePanel(a, "send");
    await a
      .getByRole("checkbox", {
        name: "Simulate delivery only; no email will be sent.",
      })
      .check();
    await a.getByRole("button", { name: "Simulate invoice email" }).click();
    await openInvoicePanel(a, "void");
    await a
      .getByLabel("Reason", { exact: true })
      .fill("Invented: wrong course");
    await a.getByRole("checkbox", { name: /Void this unpaid invoice/ }).check();
    await a.getByRole("button", { name: "Void unpaid invoice" }).click();

    // 4. The student cancels future billing.
    await s.goto(f.origin + "/account/purchases");
    await s
      .getByRole("checkbox", {
        name: "Stop future invoices; retain already issued invoices.",
      })
      .check();
    await s.getByRole("button", { name: "Cancel future billing" }).click();
    await expect(s.getByText(/· cancelled$/)).toBeVisible();

    // 5. The administrator saves coaching terms and records an agreed change.
    await a.goto(`${f.origin}/operator/coaching/${id}/package`);
    await a.getByLabel("Price (CAD)").fill("1200.00");
    await a.getByLabel("Start date").fill("2026-12-01");
    await a.getByLabel("End date").fill("2027-05-31");
    await a.getByLabel("Renewal date").fill("2027-06-01");
    await a.getByLabel("Expert review minutes").fill("120");
    await a.getByLabel("Coaching sessions").fill("6");
    await a.getByLabel("AI requests").fill("200");
    await a.getByRole("button", { name: "Save coaching terms" }).click();
    await a.getByLabel("Kind of change").selectOption("early_release");
    await a.getByLabel("What was agreed").fill("Invented: end on 31 March");
    await a
      .getByLabel("Reason", { exact: true })
      .fill("Invented: started a new job");
    await a
      .getByRole("checkbox", {
        name: "This is what the student and staff agreed.",
      })
      .check();
    await a.getByRole("button", { name: "Record agreed change" }).click();

    // 6. Change history lists each one, with the invoice and the reasons.
    await a.goto(f.origin + "/operator/changes");
    const list = a.getByRole("region", { name: "Changes" });
    const said = async (text: string) =>
      expect(list.getByText(text, { exact: false })).toBeVisible();
    await said(`simulated emailing sample invoice ${number} of CAD 10.00 to`);
    await said(`voided invoice ${number} of CAD 10.00 for`);
    await said("Reason: Invented: wrong course");
    await said("cancelled their monthly course plan of CAD 10.00.");
    await said("saved new coaching terms for");
    await said("of CAD 1200.00 starting 2026-12-01.");
    await said("recorded an early release agreed with");
    await said("Reason: Invented: started a new job");
    // The email and the void; the student's own acceptance isn't a staff change.
    await expect(list.getByRole("link", { name: number })).toHaveCount(2);
    expect(await noSidewaysScroll(a)).toBe(true);
    await a.screenshot({
      path: info.outputPath("change-history.png"),
      fullPage: true,
    });

    // 7. The invoice number opens that invoice.
    await list.getByRole("link", { name: number }).first().click();
    await expect(a).toHaveURL(`${f.origin}/operator/invoices/${invoiceId}`);
    await expect(a.getByText(number).first()).toBeVisible();
  } finally {
    await f.close();
  }
});
