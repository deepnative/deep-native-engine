import { test, expect, type Page } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";

// #881 (owner, 30 November 2026): an administrator archives, unarchives and
// deletes a student. Synthetic staff credentials stay out of traces; every
// person, rate and reason is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L341] ARCH881-01/02/03 DEL881-01 an administrator archives a student, unarchives them, then deletes the account with a reason", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    // 1. The student registers; the administrator opens their page.
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    const a = (await f.staff("platform_admin")).page;
    const row = () => a.locator(`a[href="/operator/coaching/${id}"]`);
    await a.goto(f.origin + "/operator");
    await expect(row()).toHaveCount(1);

    // 2. Archive needs a reason; the student leaves the list.
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    await a.getByText("Archive or delete", { exact: true }).click();
    await a.getByRole("button", { name: "Archive student" }).click();
    await expect(a.getByLabel("Reason for archiving")).toBeFocused();
    await a
      .getByLabel("Reason for archiving")
      .fill("Invented: finished the programme");
    await a.getByRole("button", { name: "Archive student" }).click();
    await expect(
      a.getByText(
        "This student is archived. Their hours, invoices, payments and history stay here; new hours, rates, billing periods, plans and invoices are blocked until you unarchive them.",
      ),
    ).toBeVisible();
    await expect(
      a.getByRole("button", { name: "Save hourly rate" }),
    ).toHaveCount(0);
    expect(await noSidewaysScroll(a)).toBe(true);
    await a.screenshot({
      path: info.outputPath("admin-archived-student.png"),
      fullPage: true,
    });
    await a.goto(f.origin + "/operator");
    await expect(row()).toHaveCount(0);
    await a.getByRole("link", { name: "Show archived students" }).click();
    await expect(
      a.getByRole("heading", { name: "Archived students" }),
    ).toBeVisible();
    await expect(row()).toHaveCount(1);

    // 3. The student keeps their records but cannot report hours.
    await s.goto(f.origin + "/account/coaching");
    await expect(
      s.getByText(
        "Your coaching is paused by your administrator. Your hours, invoices and records stay here and in Download my records.",
      ),
    ).toBeVisible();
    await expect(s.getByRole("button", { name: "Save draft" })).toHaveCount(0);
    expect(await noSidewaysScroll(s)).toBe(true);

    // 4. Unarchive restores the student and the forms.
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    await a.getByRole("button", { name: "Unarchive student" }).click();
    await expect(
      a.getByRole("button", { name: "Save hourly rate" }),
    ).toBeVisible();
    await a.goto(f.origin + "/operator");
    await expect(row()).toHaveCount(1);
    await s.goto(f.origin + "/account/coaching");
    await expect(s.getByRole("button", { name: "Save draft" })).toBeVisible();

    // 5. Back on the student's page, the delete form.
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    await a.getByText("Archive or delete", { exact: true }).click();

    // 6. With no invoices the account can be deleted, with a reason and a
    //    confirmation; Change history keeps the reason.
    await a
      .getByLabel("Reason for deleting")
      .fill("Invented: duplicate account");
    await a.getByRole("button", { name: "Delete student account" }).click();
    await expect(
      a.getByRole("checkbox", {
        name: "I understand this student’s account is deleted and can’t be restored.",
      }),
    ).toBeFocused();
    await a
      .getByRole("checkbox", {
        name: "I understand this student’s account is deleted and can’t be restored.",
      })
      .check();
    await a.getByRole("button", { name: "Delete student account" }).click();
    await expect(
      a.getByRole("heading", { name: "Student account deleted" }),
    ).toBeVisible();
    await a.goto(f.origin + "/operator/changes");
    await expect(
      a.getByText(
        /deleted a student account\. Reason: Invented: duplicate account/,
      ),
    ).toBeVisible();
    await expect(
      a.getByText(
        /archived a deleted account\. Reason: Invented: finished the programme/,
      ),
    ).toBeVisible();
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    await expect(
      a.getByRole("heading", { name: "Student account not found" }),
    ).toBeVisible();
  } finally {
    await f.close();
  }
});
