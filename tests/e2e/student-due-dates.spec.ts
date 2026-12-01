import { test, expect, type Page } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import { openInvoicePanel } from "../support/invoice-panels.ts";

// #863 (owner, 30 November 2026): the student's Invoices list names a sent
// invoice's due date, and says Overdue, with no day count, once it passed.
// Synthetic staff credentials stay out of traces; everything is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L354] STUDUE-01/03/04 the student's Invoices list shows the due date once the invoice is sent, and Overdue once it passed", async ({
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
    const invoiceId = s.url().split("/").at(-1)!;
    const dueOn = (
      await f.pool.query<{ due: string }>(
        "SELECT document->>'dueOn' AS due FROM simple_invoices WHERE id=$1",
        [invoiceId],
      )
    ).rows[0]!.due;
    const label = new Date(dueOn + "T12:00:00Z").toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    const list = s.locator(".invoice-list");

    // 1. Not sent yet: no due date.
    await s.goto(f.origin + "/account/purchases");
    await expect(list).toContainText("CAD 10.00 — Unpaid");
    await expect(list).not.toContainText("due");

    // 2. Sent: the due date shows beside Unpaid.
    await a.goto(`${f.origin}/operator/invoices/${invoiceId}`);
    await openInvoicePanel(a, "send");
    await a
      .getByRole("checkbox", {
        name: "Simulate delivery only; no email will be sent.",
      })
      .check();
    await a.getByRole("button", { name: "Simulate invoice email" }).click();
    await s.goto(f.origin + "/account/purchases");
    await expect(list).toContainText(`CAD 10.00 — Unpaid · due ${label}`);
    expect(await noSidewaysScroll(s)).toBe(true);

    // 3. A sent real invoice past its due date says Overdue, with no count.
    await f.pool.query(
      `INSERT INTO simple_invoices(id,owner_id,cycle,document,sample,total_cents,delivery,created_at)
       SELECT gen_random_uuid(),owner_id,0,jsonb_set(jsonb_set(document,'{dueOn}',to_jsonb(to_char(toronto_today()-5,'YYYY-MM-DD'))),'{sample}','false'),false,total_cents,'sent',created_at+interval '1 second'
         FROM simple_invoices WHERE id=$1`,
      [invoiceId],
    );
    await s.reload();
    await expect(list.locator("li").first()).toContainText(
      /CAD 10\.00 — Overdue · due \d{1,2} [A-Z][a-z]{2,3} \d{4}$/,
    );
    await expect(list).not.toContainText(/\d+ days? overdue/);
    await s.screenshot({
      path: info.outputPath("student-invoices-due.png"),
      fullPage: true,
    });
  } finally {
    await f.close();
  }
});
