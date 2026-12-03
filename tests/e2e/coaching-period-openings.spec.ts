import { test, expect, type Page } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import { saveBillingDetails } from "../support/billing-details-browser.ts";
import { openInvoicePanel } from "../support/invoice-panels.ts";

// #923 (owner, 3 December 2026): students enter hours only in billing
// periods an administrator opened; at release only 1-14 Nov 2026 is open.
// #924: a voided invoice is kept but listed only under Void. Synthetic staff
// credentials stay out of traces; every person, rate and hour is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const FIRST = "1 – 14 Nov 2026",
  SECOND = "15 – 28 Nov 2026";

test("[L364] PERIODOPEN-01/02/03 VOIDHIDE-01/02 an administrator opens and closes a billing period; the student keeps a closed period's hours read only, the administrator still issues it, and its voided invoice is listed only under Void", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
    periodsAtRelease: true,
  });
  try {
    // 1. PERIODOPEN-01: at release the student is offered only 1-14 Nov.
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    await saveBillingDetails(s, f.origin);
    const a = (await f.staff("platform_admin")).page;
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByLabel("Applies from").fill("2026-11");
    await a.getByRole("button", { name: "Save hourly rate" }).click();
    await expect(a.locator(".rate-now")).toContainText("CAD 120.00 per hour");
    await s.goto(f.origin + "/account/coaching");
    const picker = s.locator('select[name="month"]');
    await expect(picker.locator("option")).toHaveText([FIRST]);
    await expect(
      s.getByRole("region", { name: "Your billing period" }),
    ).toContainText("Your administrator opens each period for hours");

    // 2. PERIODOPEN-02: the administrator opens 15-28 Nov on Billing periods,
    //    found under More.
    await a.goto(f.origin + "/staff");
    await a.getByRole("link", { name: "Billing periods" }).click();
    await expect(
      a.getByRole("heading", { name: "Billing periods", level: 1 }),
    ).toBeVisible();
    const row = (label: string) =>
      a.getByRole("row", { name: new RegExp(`^(Period )?${label}`) });
    await expect(row(FIRST)).toContainText("Open");
    await expect(row(SECOND)).toContainText("Closed");
    await a.getByRole("button", { name: `Open ${SECOND}` }).click();
    await expect(row(SECOND)).toContainText("Open");
    expect(await noSidewaysScroll(a)).toBe(true);
    await a.screenshot({
      path: info.outputPath("billing-periods.png"),
      fullPage: true,
    });

    // The student can now pick it and save three hours.
    await s.goto(f.origin + "/account/coaching");
    await expect(picker.locator("option")).toHaveText([SECOND, FIRST]);
    await picker.selectOption({ label: SECOND });
    await s.getByRole("button", { name: "Open period" }).click();
    await s.getByLabel("Hours", { exact: true }).fill("3");
    await s.getByLabel("Minutes", { exact: true }).fill("0");
    await s.getByRole("button", { name: "Save draft" }).click();
    await expect(s.getByRole("status").first()).toContainText(
      "Saved 3 hours 0 minutes",
    );

    // 3. PERIODOPEN-03: the administrator closes it. The student still sees
    //    the period and its hours, read only.
    await a.goto(f.origin + "/operator/billing-periods");
    await a.getByRole("button", { name: `Close ${SECOND}` }).click();
    await expect(row(SECOND)).toContainText("Closed");
    await s.goto(f.origin + "/account/coaching");
    await expect(picker.locator("option")).toHaveText([FIRST]);
    const saved = s.locator("table.coaching-months");
    await expect(saved).toContainText("15 Nov 2026 to 28 Nov 2026");
    await saved
      .getByRole("link", { name: /15 Nov 2026 to 28 Nov 2026/ })
      .click();
    await expect(
      s.getByText(
        "This period is closed, so its hours can’t be changed here.",
        { exact: false },
      ),
    ).toBeVisible();
    await expect(s.getByLabel("Hours", { exact: true })).toHaveCount(0);
    await expect(s.getByRole("button", { name: "Save draft" })).toHaveCount(0);
    expect(await noSidewaysScroll(s)).toBe(true);
    await s.screenshot({
      path: info.outputPath("student-closed-period.png"),
      fullPage: true,
    });

    //    The administrator still issues the invoice from the saved draft.
    await a.goto(`${f.origin}/operator/coaching/${id}?month=2026-11-15`);
    await expect(a.locator("p.period-open")).toHaveText(
      "Closed: the student can’t add or change hours for this period. You can still change the hours and issue its invoice.",
    );
    await a
      .getByLabel("Reason the student did not submit")
      .fill("Invented: the period closed before the request");
    await a
      .getByRole("checkbox", {
        name: "I issue these hours for the student. They will see the hours, the amount and this reason.",
      })
      .check();
    await a
      .getByRole("button", { name: "Issue invoice from this draft" })
      .click();
    await expect(a.locator(".invoice-document")).toContainText("360.00");
    const invoice = a.url();

    //    Change history lists the open and the close.
    await a.goto(f.origin + "/operator/changes");
    await expect(a.locator("#change-entries + ul")).toContainText(
      "opened the billing period starting 2026-11-15 for students.",
    );
    await expect(a.locator("#change-entries + ul")).toContainText(
      "closed the billing period starting 2026-11-15 for students.",
    );

    // 4. VOIDHIDE-01: once voided, the invoice is listed only under Void.
    await a.goto(invoice);
    await openInvoicePanel(a, "void");
    await a
      .getByLabel("Reason", { exact: true })
      .fill("Invented: issued in error");
    await a.getByRole("checkbox", { name: /Void this unpaid invoice/ }).check();
    await a.getByRole("button", { name: "Void unpaid invoice" }).click();
    await a.goto(f.origin + "/operator/invoices");
    const views = a.getByRole("navigation", { name: "Invoice views" });
    await expect(views.getByRole("link", { name: "All (0)" })).toBeVisible();
    await expect(views.getByRole("link", { name: "Unpaid (0)" })).toBeVisible();
    await expect(
      a.getByText(
        "No invoices other than voided ones. Voided invoices are under Void.",
      ),
    ).toBeVisible();
    await views.getByRole("link", { name: "Void (1)" }).click();
    const listed = a.getByRole("region", { name: "Invoices" });
    await expect(listed.getByRole("row")).toHaveCount(2);

    // VOIDHIDE-02: its page and PDF still open from the Void view.
    await listed.getByRole("link").first().click();
    await expect(a).toHaveURL(invoice);
    await expect(a.locator(".invoice-document")).toContainText("360.00");
    const pdf = await a.request.get(`${invoice}/pdf`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    expect(await noSidewaysScroll(a)).toBe(true);
  } finally {
    await f.close();
  }
});
