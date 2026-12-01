import { test, expect, type Page } from "@playwright/test";
import { openInvoicePanel } from "../support/invoice-panels.ts";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import {
  defaultPeriods,
  saveBillingDetails,
} from "../support/billing-details-browser.ts";

// #865 (owner, 30 November 2026): the student is told on Coaching and by a
// marker on the header link when an administrator acts, with no email, and
// may recall a submitted period until it is reviewed. Synthetic staff
// credentials stay out of traces; every person, hour and reason is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L351] STUNOTE-01/03/04/05 a student recalls a request, then sees a returned month flagged on Coaching and the header, and a void invoice reads as void", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    // #903: billing details first; #902: the previous two-week period, which
    // has ended so it can be invoiced.
    await saveBillingDetails(s, f.origin);
    const { previous } = await defaultPeriods(f.pool);
    const a = (await f.staff("platform_admin")).page;
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();
    await expect(a.locator(".rate-now")).toContainText("CAD 120.00 per hour");
    const coachingLink = s
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: /^Coaching/ });
    const request = async (hours: string) => {
      await s.goto(`${f.origin}/account/coaching?month=${previous}`);
      await s.getByLabel("Hours", { exact: true }).fill(hours);
      await s.getByLabel("Minutes", { exact: true }).fill("0");
      await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
      await s.getByRole("button", { name: "Save and request invoice" }).click();
      await expect(s.getByText("Status: Awaiting review")).toBeVisible();
    };

    // 1. STUNOTE-04: awaiting review says how to fix a mistake; the student
    //    recalls the request, corrects the hours and requests again.
    await request("3");
    await expect(
      s.getByText(
        "Found a mistake? Recall the request to correct your hours, then request the invoice again.",
        { exact: false },
      ),
    ).toBeVisible();
    await s.getByRole("button", { name: "Recall request" }).click();
    await expect(s.getByRole("status").first()).toContainText(
      "Request recalled for",
    );
    await expect(s.getByText("Status: Draft, not sent yet")).toBeVisible();
    await request("2");

    // 2. STUNOTE-05: a stale recall is refused in the student's words and
    //    returns to the same period. The administrator returns the month.
    // The rate form returns to the current period; open the previous one.
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a.getByText("Return for correction", { exact: true }).click();
    await a
      .getByLabel("Correction reason")
      .fill("Invented: split the two sessions");
    await a
      .getByRole("button", { name: "Return period for correction" })
      .click();
    await s.getByRole("button", { name: "Recall request" }).click();
    await expect(s.getByRole("alert")).toContainText(
      "The request wasn’t recalled",
    );
    await expect(s.getByText(/Inspect original operation/)).toHaveCount(0);
    await s.getByRole("link", { name: "Return to coaching hours" }).click();
    await expect(s).toHaveURL(/\/account\/coaching\?month=\d{4}-\d{2}-\d{2}$/);

    // 3. STUNOTE-01: the header link carries a marker on any page, and
    //    Coaching lists the returned month with the reason first.
    await s.goto(f.origin + "/learn");
    await expect(coachingLink).toHaveAccessibleName(
      "Coaching (1 period needs your attention)",
    );
    await expect(coachingLink.locator(".nav-marker")).toHaveText("1");
    expect(await noSidewaysScroll(s)).toBe(true);
    await coachingLink.click();
    const attention = s.locator("section.attention");
    await expect(
      attention.getByRole("heading", { name: "Needs your attention" }),
    ).toBeVisible();
    await expect(attention).toContainText(
      "returned for correction. Reason: Invented: split the two sessions",
    );
    expect(await noSidewaysScroll(s)).toBe(true);
    await s.screenshot({
      path: info.outputPath("student-attention.png"),
      fullPage: true,
    });

    // 4. The student requests again; the administrator issues the invoice,
    //    which is due, then voids it. STUNOTE-03: the month reads as void.
    await request("2");
    await expect(coachingLink.locator(".nav-marker")).toHaveCount(0);
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a.getByLabel("Invented sample tax (CAD)").fill("0.00");
    await a
      .getByRole("checkbox", { name: /I reviewed these submitted hours/ })
      .check();
    await a.getByRole("button", { name: "Issue coaching invoice" }).click();
    await expect(
      a.getByRole("heading", { name: "Invoice", exact: true }),
    ).toBeVisible();
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await expect(attention).toContainText("invoice issued, CAD 240.00 due.");
    await expect(s.getByRole("button", { name: "Recall request" })).toHaveCount(
      0,
    );
    await openInvoicePanel(a, "void");
    await a.getByLabel("Reason", { exact: true }).fill("Invented: wrong month");
    await a.getByRole("checkbox", { name: /Void this unpaid invoice/ }).check();
    await a.getByRole("button", { name: "Void unpaid invoice" }).click();
    await s.reload();
    await expect(s.getByText("Status: Invoice void")).toBeVisible();
    await expect(s.getByText("Your invoice has been issued.")).toHaveCount(0);
    await expect(attention).toContainText("invoice void.");
    await expect(coachingLink.locator(".nav-marker")).toHaveText("1");
  } finally {
    await f.close();
  }
});
