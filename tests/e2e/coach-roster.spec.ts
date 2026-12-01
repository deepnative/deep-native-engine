import { test, expect, type Page } from "@playwright/test";
import { hash } from "../../src/store.ts";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";

// #862 (owner, 30 November 2026): a coach sees every student assigned to
// them, with or without saved hours, and an administrator's change with its
// reason; the student sees their coach's name and is told only an
// administrator sets the hourly rate. Synthetic staff credentials stay out of
// traces; every person, hour and reason is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L345] COACHVIEW-01/02/03/04 a student saves hours in the browser and their coach sees them, with an administrator's change and its reason", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const reference = async (p: Page) => {
      await p.goto(f.origin + "/account");
      return p.locator("code").first().innerText();
    };
    // 1. Three invented people register. One becomes a coach (the coach
    //    role on a verified email); the other two are students.
    const c = await f.member();
    const coachId = await reference(c);
    const coachEmail = hash("invented-coach-345@example.test");
    await f.pool.query(
      "INSERT INTO account_roles(email_hash,role) VALUES($1,'coach')",
      [coachEmail],
    );
    await f.pool.query(
      "INSERT INTO member_email_identities(email_hash,principal_id) VALUES($1,$2)",
      [coachEmail, coachId],
    );
    const s = await f.member();
    const studentId = await reference(s);
    const other = await f.member();
    const otherId = await reference(other);
    await f.pool.query(
      `UPDATE learners SET display_name=CASE id WHEN $1 THEN 'Invented Coach Ines'
         WHEN $2 THEN 'Invented Student Sam' ELSE 'Invented Other Olu' END
       WHERE id=ANY($3::uuid[])`,
      [coachId, studentId, [coachId, studentId, otherId]],
    );

    // 2. The administrator makes Ines Sam's only coach.
    const a = (await f.staff("platform_admin")).page;
    await a.goto(`${f.origin}/operator/coaching/${studentId}`);
    await a.locator("#student-coaches > summary").click();
    const coaches = a.getByRole("group", { name: "Coaches for this student" });
    for (const box of await coaches.getByRole("checkbox").all())
      await box.uncheck();
    await coaches.getByLabel("Invented Coach Ines").check();
    await a.getByRole("button", { name: "Save coaches" }).click();
    await expect(a.locator("#student-coaches").getByRole("status")).toHaveText(
      "Coaches saved.",
    );

    // 3. COACHVIEW-02: Ines sees Sam before Sam has saved anything.
    //    COACHVIEW-04: Olu, not assigned to her, is not listed.
    await c.goto(f.origin + "/coach");
    const sam = c.getByRole("row", { name: /^Invented Student Sam/ });
    await expect(sam).toContainText("Assigned to you");
    await expect(sam).toContainText("No hours saved");
    await expect(c.getByText("Invented Other Olu")).toHaveCount(0);

    // 4. COACHVIEW-01: Sam saves 2 hours in the browser; with no rate set
    //    yet, the page names only an administrator.
    await s.goto(f.origin + "/account/coaching");
    await s.getByLabel("Hours", { exact: true }).fill("2");
    await s.getByLabel("Minutes", { exact: true }).fill("15");
    await s.getByRole("button", { name: "Save draft" }).click();
    await expect(
      s.getByText(/Ask an administrator to set your hourly rate/),
    ).toBeVisible();
    await expect(s.getByText(/your coach or administrator/)).toHaveCount(0);

    // 5. Ines sees the saved hours.
    await c.reload();
    await expect(sam).toContainText("2h 15m");
    await expect(sam).toContainText("Draft");

    // 6. COACHVIEW-03: the administrator changes Sam's hours with a reason;
    //    Ines sees that they changed, and why.
    await a.reload();
    await a.getByText("Change this student’s hours", { exact: true }).click();
    await a.getByLabel("Hours", { exact: true }).fill("2");
    await a.getByLabel("Minutes", { exact: true }).fill("0");
    await a
      .getByLabel("Reason for the change")
      .fill("Invented: one session ended early");
    await a.getByRole("button", { name: "Change hours" }).click();
    await expect(
      a.getByRole("heading", { name: "Hours changed by an administrator" }),
    ).toBeVisible();
    await c.reload();
    await expect(sam).toContainText("2h");
    await expect(sam).toContainText(
      "Hours changed by an administrator. Reason: Invented: one session ended early",
    );
    await expect(c.getByText(/CAD|\$/)).toHaveCount(0);
    expect(await noSidewaysScroll(c)).toBe(true);
    await c.screenshot({
      path: info.outputPath("coach-roster.png"),
      fullPage: true,
    });

    // 7. Sam sees who their coach is.
    await s.goto(f.origin + "/account/sharing");
    await expect(
      s.getByText("Your coach is Invented Coach Ines."),
    ).toBeVisible();
    expect(await noSidewaysScroll(s)).toBe(true);
  } finally {
    await f.close();
  }
});
