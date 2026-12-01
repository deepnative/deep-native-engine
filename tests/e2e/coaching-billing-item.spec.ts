import { test, expect } from "@playwright/test";
import { addDays, rangeLabel } from "../../src/coaching-values.ts";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import {
  defaultPeriods,
  saveBillingDetails,
} from "../support/billing-details-browser.ts";
import { pdfText } from "../support/pdf-text.ts";

// #904 (owner, 1 December 2026): an administrator sets each student's billing
// item, recorded in Change history, and may edit the item and description of
// one invoice while issuing it; the student's item stays. Everything invented.
test.use({ trace: "off" });

test("[L360] ITEM-02/04/05 an administrator sets a student's billing item, edits one invoice's line while issuing it, and the invoice and PDF show the edited line", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const { previous } = await defaultPeriods(f.pool);
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    await saveBillingDetails(s, f.origin);
    const a = (await f.staff("platform_admin")).page;
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();

    // 1. ITEM-02/04: the item starts as Coaching services; an over-long one
    //    can't be typed, and a new one is saved and listed in Change history.
    const card = a.getByRole("region", { name: "Billing item" });
    const item = card.getByLabel("Billing item");
    await expect(item).toHaveValue("Coaching services");
    await expect(item).toHaveAttribute("maxlength", "100");
    await item.fill("AI engineering coaching");
    await card.getByRole("button", { name: "Save billing item" }).click();
    await expect(a).toHaveURL(
      new RegExp(`/operator/coaching/${id}#billing-item$`),
    );
    await expect(card).toContainText("AI engineering coaching · ");
    await a.goto(f.origin + "/operator/changes");
    await expect(
      a.getByText(
        "set the billing item for Sample learner to “AI engineering coaching”.",
        { exact: false },
      ),
    ).toBeVisible();

    // 2. The student requests the previous period; the issue form starts from
    //    their item and the period's dates and hours.
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await s.getByLabel("Hours", { exact: true }).fill("3");
    await s.getByLabel("Minutes", { exact: true }).fill("30");
    await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
    await s.getByRole("button", { name: "Save and request invoice" }).click();
    await expect(s.getByText("Status: Awaiting review")).toBeVisible();
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    const line = a.getByRole("group", { name: "Invoice line" });
    await expect(line.getByLabel("Billing item")).toHaveValue(
      "AI engineering coaching",
    );
    await expect(line.getByLabel("Line description")).toHaveValue(
      `Sample learner · ${rangeLabel(previous, addDays(previous, 13))}`,
    );

    // 3. ITEM-05: the administrator edits both for this invoice and issues it.
    await line.getByLabel("Billing item").fill("Mentoring");
    await line.getByLabel("Line description").fill("Two architecture reviews");
    await a
      .getByRole("checkbox", { name: /I reviewed these submitted hours/ })
      .check();
    await a.getByRole("button", { name: "Issue coaching invoice" }).click();
    const edited = (p: typeof a) =>
      p.locator(".invoice-lines tbody tr").first().locator("td").nth(1);
    await expect(edited(a)).toHaveText("Mentoring Two architecture reviews");
    const invoiceId = a.url().split("/").at(-1)!;
    const staffPdf = await a.request.get(
      `${f.origin}/operator/invoices/${invoiceId}/pdf`,
    );
    expect(pdfText(await staffPdf.body())).toContain(
      "1 Mentoring Two architecture reviews 3.50 120.00 420.00",
    );
    await s.goto(`${f.origin}/account/purchases/invoices/${invoiceId}`);
    await expect(edited(s)).toHaveText("Mentoring Two architecture reviews");
    const ownPdf = await s.request.get(
      `${f.origin}/account/purchases/invoices/${invoiceId}/pdf`,
    );
    expect(pdfText(await ownPdf.body())).toBe(pdfText(await staffPdf.body()));
    await s.screenshot({
      path: info.outputPath("student-edited-line.png"),
      fullPage: true,
    });

    // 4. The student's own item is unchanged for the next invoice.
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    await expect(card.getByLabel("Billing item")).toHaveValue(
      "AI engineering coaching",
    );
  } finally {
    await f.close();
  }
});
