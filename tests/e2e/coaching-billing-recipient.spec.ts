import { test, expect, type Page } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";

// #864 (owner, 30 November 2026): billing details changed on My account reach
// a draft period and a period returned for correction; a submitted period
// keeps the recipient it was submitted with. Synthetic staff credentials stay
// out of traces; every person, address, rate and reason is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
async function billing(page: Page, origin: string, who: string) {
  await page.goto(origin + "/account/billing");
  await page.getByLabel("Invoice recipient name").fill(`Invented ${who}`);
  await page
    .getByLabel("Company name", { exact: true })
    .fill(`Invented ${who} Co`);
  await page
    .getByLabel("Invoice email", { exact: true })
    .fill(`${who.toLowerCase()}@example.test`);
  await page.getByRole("button", { name: "Save billing details" }).click();
}
const studentLine = (who: string) =>
  `Invoice to: Invented ${who} · Invented ${who} Co · ${who.toLowerCase()}@example.test.`;
const adminLine = (who: string) =>
  `Invoice to: Invented ${who} · Invented ${who} Co · ${who.toLowerCase()}@example.test`;

test("[L344] RECIP-01/02/03 a student changes billing details after saving a period; the draft, the returned period and the invoice request follow them, a submitted period does not", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    // 1. The administrator sets a rate; the student saves billing details A
    //    and a draft period for A.
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    const a = (await f.staff("platform_admin")).page;
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();
    await expect(a.locator(".rate-now")).toContainText("CAD 120.00 per hour");
    await billing(s, f.origin, "Alder");
    await s.goto(f.origin + "/account/coaching");
    await s.getByLabel("Hours", { exact: true }).fill("2");
    await s.getByLabel("Minutes", { exact: true }).fill("0");
    await s.getByRole("button", { name: "Save draft" }).click();
    await expect(s.locator(".invoice-to")).toContainText(studentLine("Alder"));

    // 2. RECIP-01: new billing details B reach the saved draft, and the
    //    requested invoice is addressed to B.
    await s
      .locator(".invoice-to")
      .getByRole("link", { name: "Change" })
      .click();
    await expect(s).toHaveURL(f.origin + "/account#billing");
    await billing(s, f.origin, "Birch");
    await s.goto(f.origin + "/account/coaching");
    await expect(s.locator(".invoice-to")).toContainText(studentLine("Birch"));
    await expect(s.getByText("alder@example.test")).toHaveCount(0);
    expect(await noSidewaysScroll(s)).toBe(true);
    await s.screenshot({
      path: info.outputPath("student-new-recipient.png"),
      fullPage: true,
    });
    await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
    await s.getByRole("button", { name: "Save and request invoice" }).click();
    await expect(s.getByText("Status: Awaiting review")).toBeVisible();
    await a.reload();
    await expect(
      a.getByText(adminLine("Birch"), { exact: true }),
    ).toBeVisible();

    // 3. RECIP-03: details changed after the request leave it addressed to B.
    await billing(s, f.origin, "Cedar");
    await a.reload();
    await expect(
      a.getByText(adminLine("Birch"), { exact: true }),
    ).toBeVisible();
    // Only the student's Billing details card (#921) shows the new address;
    // the submitted request is not addressed to it.
    await expect(a.getByText(adminLine("Cedar"), { exact: true })).toHaveCount(
      0,
    );
    await expect(
      a.getByRole("region", { name: "Billing details" }),
    ).toContainText("cedar@example.test");
    await expect(
      a.getByText("cedar@example.test").and(a.locator(":not(dd)")),
    ).toHaveCount(0);

    // 4. RECIP-02: once the period is returned for correction, it takes the
    //    current details C, and the new request is addressed to C.
    await a.getByText("Return for correction", { exact: true }).click();
    await a.getByLabel("Correction reason").fill("Invented: check the hours");
    await a.getByRole("button", { name: /^Return .* for correction$/ }).click();
    await s.goto(f.origin + "/account/coaching");
    await expect(
      s.getByText("Returned for correction", { exact: false }).first(),
    ).toBeVisible();
    await expect(s.locator(".invoice-to")).toContainText(studentLine("Cedar"));
    await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
    await s.getByRole("button", { name: "Save and request invoice" }).click();
    await expect(s.getByText("Status: Awaiting review")).toBeVisible();
    await a.reload();
    await expect(
      a.getByText(adminLine("Cedar"), { exact: true }),
    ).toBeVisible();
  } finally {
    await f.close();
  }
});
