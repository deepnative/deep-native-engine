import { test, expect } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import { defaultPeriods } from "../support/billing-details-browser.ts";

// #903 (owner, 1 December 2026): the company name and invoice email are
// required on My account, and a coaching invoice is requested only once both
// are there; saving a draft still works. Everything is invented.
test.use({ trace: "off" });

test("[L359] REQBILL-01/03/04 My account needs a company name and invoice email; until then Save and request invoice is refused with a link and the hours stay a draft", async ({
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
    const a = (await f.staff("platform_admin")).page;
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();

    // 1. REQBILL-03: without billing details the form says what is missing,
    //    a draft saves, and the request is refused with a link.
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    const needs = s.locator(".request-needs");
    await expect(needs).toContainText(
      "Add your company name and invoice email under Billing details on My account",
    );
    await s.getByLabel("Hours", { exact: true }).fill("3");
    await s.getByLabel("Minutes", { exact: true }).fill("0");
    await s.getByRole("button", { name: "Save draft" }).click();
    await expect(s.getByRole("status").first()).toContainText(
      "Saved 3 hours 0 minutes",
    );
    await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
    await s.getByRole("button", { name: "Save and request invoice" }).click();
    await expect(
      s.getByRole("heading", { name: "Invoice not requested" }),
    ).toBeVisible();
    await expect(s.getByRole("alert")).toContainText(
      "still a draft: the invoice was not requested. Add your company name and invoice email under Billing details on My account",
    );
    await s.screenshot({
      path: info.outputPath("request-refused.png"),
      fullPage: true,
    });
    await s.getByRole("link", { name: "My account", exact: true }).click();
    await expect(s).toHaveURL(f.origin + "/account#billing");

    // 2. REQBILL-01: both fields are required; a blank company saves nothing.
    const company = s.getByLabel("Company name", { exact: true }),
      email = s.getByLabel("Invoice email", { exact: true });
    await expect(company).toHaveAttribute("required", "");
    await expect(email).toHaveAttribute("required", "");
    await email.fill("student@example.invalid");
    await s.getByRole("button", { name: "Save billing details" }).click();
    expect(
      await company.evaluate(
        (e) => (e as HTMLInputElement).validity.valueMissing,
      ),
    ).toBe(true);
    await expect(s.locator('input[name="revision"]')).toHaveValue("0");
    await company.fill("Invented Studio");
    await s.getByRole("button", { name: "Save billing details" }).click();
    await expect(s.getByText("Billing details saved.")).toBeVisible();

    // 3. REQBILL-04: with both, the request goes through as before.
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await expect(s.getByText("Status: Draft, not sent yet")).toBeVisible();
    await expect(needs).toHaveCount(0);
    await expect(s.locator(".invoice-to")).toContainText(
      "Invented Studio · student@example.invalid",
    );
    await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
    await s.getByRole("button", { name: "Save and request invoice" }).click();
    await expect(s.getByText("Status: Awaiting review")).toBeVisible();
  } finally {
    await f.close();
  }
});
