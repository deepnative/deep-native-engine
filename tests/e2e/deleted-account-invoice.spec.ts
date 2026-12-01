import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import { openInvoicePanel } from "../support/invoice-panels.ts";
import { simpleInvoiceStore } from "../../src/simple-invoice-store.ts";
import { store } from "../../src/store.ts";

// #875 (owner, 30 November 2026): once a student deletes their account, the
// invoice kept for the tax record still takes a payment, a refund or a void,
// but is never emailed, and its page says the account was deleted. Synthetic
// staff credentials stay out of traces; every person and amount is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L347] DELINV-01/02/03 a deleted student's kept invoice says so, offers no email and still records a payment", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    // 1. A real (not sample) invoice the student accepted, then their account goes.
    await f.publishFixture();
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    const memberToken = (await s.context().cookies()).find(
      (cookie) => cookie.name === "dne_preview",
    )!.value;
    const staff = await f.staff("platform_admin");
    const configured = simpleInvoiceStore(f.pool, {
      sample: false,
      issuer: "Invented issuer",
      instructions: "Invented offline payment instructions",
    });
    const today = (
      await f.pool.query<{ day: string }>(
        "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS day",
      )
    ).rows[0]!.day;
    const plan = await configured.propose(staff.token, {
      ownerId: id,
      operationId: randomUUID(),
      courses: [{ id: "FND-001", version: 2, amountCents: 4000 }],
      cadence: "one_time",
      startsOn: today,
      taxCents: 0,
    });
    if (plan.kind !== "ready") throw Error(plan.kind);
    const accepted = await configured.accept(memberToken, {
      planId: plan.value.planId,
      expectedRevision: 1,
      operationId: randomUUID(),
      name: "Invented student",
      email: "invented-student@example.invalid",
    });
    if (accepted.kind !== "ready") throw Error(accepted.kind);
    await store(f.pool).remove(id);

    // 2. The administrator's page says the account was deleted and offers no email.
    const a = staff.page;
    await a.goto(`${f.origin}/operator/invoices/${accepted.value.invoiceId}`);
    await expect(
      a.getByText(
        "The student's account was deleted. This invoice is kept for the tax record: payments, refunds and voids can still be recorded, but it can't be emailed.",
      ),
    ).toBeVisible();
    await expect(
      a.getByText(
        "The student's account was deleted, so it can't be emailed. Record a payment when it arrives.",
      ),
    ).toBeVisible();
    await expect(a.locator(".invoice-actions a[href='#send']")).toHaveCount(0);
    expect(await noSidewaysScroll(a)).toBe(true);
    await a.screenshot({
      path: info.outputPath("deleted-account-invoice.png"),
      fullPage: true,
    });

    // 3. A late payment can still be recorded.
    await openInvoicePanel(a, "payment");
    await a.getByLabel("Amount received (CAD)").fill("40.00");
    await a.getByLabel("Received on").fill(today);
    await a.getByLabel("Evidence reference").fill("Invented late cheque 9");
    await a
      .getByRole("checkbox", { name: /I verified these funds were received/ })
      .check();
    await a.getByRole("button", { name: "Record offline payment" }).click();
    await expect(a.locator(".whats-next")).toContainText("Paid in full on");
    await expect(
      a.getByText(
        "The student's account was deleted. This invoice is kept for the tax record: payments, refunds and voids can still be recorded, but it can't be emailed.",
      ),
    ).toBeVisible();
  } finally {
    await f.close();
  }
});
