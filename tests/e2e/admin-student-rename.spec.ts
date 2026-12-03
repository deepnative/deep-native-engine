import { test, expect } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";

// #922 (owner, 3 December 2026): an administrator changes a student's display
// name. Synthetic staff credentials stay out of traces; every name is invented.
test.use({ trace: "off" });

test("[L367] ADMINNAME-01/02 an administrator renames a student; the student list, the student's My account and Change history show it", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    const a = (await f.staff("platform_admin")).page;
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    await expect(a.getByRole("heading", { level: 1 })).toHaveText(
      "Sample learner",
    );
    const card = a.getByRole("region", { name: "Display name" });
    const field = card.getByLabel("Display name");
    await expect(field).toHaveValue("Sample learner");
    await expect(field).toHaveAttribute("maxlength", "80");
    // ADMINNAME-02: an empty name can't be submitted; nothing changes.
    await field.fill("");
    await card.getByRole("button", { name: "Save display name" }).click();
    await expect(a).toHaveURL(new RegExp(`/operator/coaching/${id}$`));
    // ADMINNAME-01.
    await field.fill("Invented Wei Chen");
    await card.getByRole("button", { name: "Save display name" }).click();
    await expect(a).toHaveURL(
      new RegExp(`/operator/coaching/${id}#display-name$`),
    );
    await expect(a.getByRole("heading", { level: 1 })).toHaveText(
      "Invented Wei Chen",
    );
    await a.goto(f.origin + "/operator");
    await expect(
      a.getByRole("link", { name: "Invented Wei Chen" }).first(),
    ).toBeVisible();
    await a.goto(f.origin + "/operator/changes");
    await expect(
      a.getByText("renamed “Sample learner” to Invented Wei Chen.", {
        exact: false,
      }),
    ).toBeVisible();
    // The student sees the new name and can still change it.
    await s.goto(f.origin + "/account");
    await expect(s.getByLabel("Display name")).toHaveValue("Invented Wei Chen");
    expect(
      await a.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  } finally {
    await f.close();
  }
});
