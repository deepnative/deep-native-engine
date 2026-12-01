import { test, expect, type Page } from "@playwright/test";
import { addDays } from "../../src/coaching-values.ts";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import {
  defaultPeriods,
  saveBillingDetails,
} from "../support/billing-details-browser.ts";

// #832 slice A (owner, 12 November 2026): an administrator can change hours a
// student saved or submitted, with a reason. #868 (owner, 30 November 2026):
// an administrator can also enter hours for a period the student left empty.
// Synthetic staff credentials stay out of traces; every person, rate, hour
// and reason is invented.
test.use({ trace: "off" });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L338] OVR832-01/06/07/08 NOHOURS-05 TERMS856-40/45/47 an administrator changes a student's submitted hours with a reason; the student sees it and the invoice uses the changed figure", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    // 1. The student registers; their reference is on My account.
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    // #902: the previous company-wide two-week period has ended, so it can
    // be invoiced; the running one cannot.
    const { previous } = await defaultPeriods(f.pool);

    // 2. Before a rate is set, the administrator is asked for the rate first
    //    and offered no way to enter hours (#868 NOHOURS-05); they set it.
    const a = (await f.staff("platform_admin")).page;
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await expect(
      a.getByText(
        "The student hasn’t saved hours for this period. Set the hourly rate first; then you can enter hours for them here.",
      ),
    ).toBeVisible();
    await expect(a.getByRole("button", { name: "Enter hours" })).toHaveCount(0);
    await expect(a.getByRole("button", { name: "Change hours" })).toHaveCount(
      0,
    );
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();
    await expect(a.locator(".rate-now")).toContainText("CAD 120.00 per hour");

    // 3. The student saves 10 hours and requests the invoice (#903: after
    //    saving billing details on My account).
    await saveBillingDetails(s, f.origin);
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await s.getByLabel("Hours", { exact: true }).fill("10");
    await s.getByLabel("Minutes", { exact: true }).fill("0");
    await s.getByRole("button", { name: "Save draft" }).click();
    await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
    await s.getByRole("button", { name: "Save and request invoice" }).click();
    await expect(s.getByText("Status: Awaiting review")).toBeVisible();

    // 4. The administrator must give a reason, then changes 10 hours to 8.
    // The rate form returns to the current period; open the previous one.
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    // #844 ADMINFORMS-01: the change form sits in a closed disclosure.
    await a.getByText("Change this student’s hours", { exact: true }).click();
    await expect(a.getByLabel("Hours", { exact: true })).toHaveValue("10");
    await a.getByLabel("Hours", { exact: true }).fill("8");
    await a.getByRole("button", { name: "Change hours" }).click();
    // The browser holds the form until a reason is typed.
    await expect(a.getByLabel("Reason for the change")).toBeFocused();
    await expect(
      a.getByText("Status: Awaiting review", { exact: true }),
    ).toBeVisible();
    await a
      .getByLabel("Reason for the change")
      .fill("Invented: two sessions were cancelled");
    await a.getByRole("button", { name: "Change hours" }).click();
    await expect(
      a.getByRole("heading", { name: "Hours changed by an administrator" }),
    ).toBeVisible();
    await expect(a.locator("ul.hours-changes li")).toContainText(
      "from 10 hours 0 minutes to 8 hours 0 minutes",
    );
    await expect(a.locator("ul.hours-changes li")).toContainText(
      "Reason: Invented: two sessions were cancelled",
    );
    await expect(
      a.getByText("Status: Awaiting review", { exact: true }),
    ).toBeVisible();
    await expect(
      a.getByText("Submitted: 8h at CAD 120.00 per hour = CAD 960.00", {
        exact: true,
      }),
    ).toBeVisible();
    expect(await noSidewaysScroll(a)).toBe(true);
    await a.screenshot({
      path: info.outputPath("admin-changed-hours.png"),
      fullPage: true,
    });

    // 5. The student sees the earlier figure, the new one and the reason,
    //    without the administrator, on the page and in Download my records.
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await expect(
      s.getByText(
        "An administrator changed the hours you reported here. Your earlier figure is kept below.",
      ),
    ).toBeVisible();
    await expect(s.locator("ul.hours-changes li")).toContainText(
      "from 10 hours 0 minutes to 8 hours 0 minutes",
    );
    await expect(s.locator("ul.hours-changes li")).toContainText(
      "Reason: Invented: two sessions were cancelled",
    );
    await expect(s.locator("ul.hours-changes li")).not.toContainText("by ");
    await expect(s.locator("table.coaching-months")).toContainText(
      "8h changed by an administrator",
    );
    await expect(s.getByRole("button", { name: "Change hours" })).toHaveCount(
      0,
    );
    expect(await noSidewaysScroll(s)).toBe(true);
    await s.screenshot({
      path: info.outputPath("student-sees-change.png"),
      fullPage: true,
    });
    const exported = await (
      await s.request.get(f.origin + "/api/member/export")
    ).json();
    expect(exported.records.coachingHoursOverrides).toMatchObject([
      {
        previousMinutes: 600,
        minutes: 480,
        reason: "Invented: two sessions were cancelled",
        stateWhenChanged: "submitted",
      },
    ]);

    // 6. The invoice is issued on the changed figure.
    await a
      .getByRole("checkbox", {
        name: /I reviewed these submitted hours/,
      })
      .check();
    await a.getByRole("button", { name: "Issue coaching invoice" }).click();
    await expect(
      a.getByRole("heading", { name: "Invoice", exact: true }),
    ).toBeVisible();
    await expect(a.locator(".invoice-document")).toContainText("960.00");

    // 7. An issued period offers no change; Change history names the change.
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await expect(
      a.getByText("Status: Invoiced", { exact: true }),
    ).toBeVisible();
    await expect(a.getByRole("button", { name: "Change hours" })).toHaveCount(
      0,
    );
    await a.goto(f.origin + "/operator/changes");
    await expect(
      a.getByText(
        /changed the coaching hours Sample learner reported for the period starting \d{4}-\d{2}-\d{2}\./,
      ),
    ).toBeVisible();

    // 8. #856 TERMS856-40/45/47: the student saves an earlier period's hours
    //    but never requests the invoice. Once that period has ended, the
    //    administrator issues it from the draft with a reason the student
    //    sees. #902: the period before the previous one.
    const last = addDays(previous, -14);
    await s.goto(`${f.origin}/account/coaching?month=${last}`);
    await s.getByLabel("Hours", { exact: true }).fill("2");
    await s.getByLabel("Minutes", { exact: true }).fill("0");
    await s.getByRole("button", { name: "Save draft" }).click();
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${last}`);
    // The rate for that month first; it applies from the month shown.
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();
    await expect(a.locator(".rate-now")).toContainText("CAD 120.00 per hour");
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${last}`);
    await expect(
      a.getByRole("heading", { name: "Issue invoice from this draft" }),
    ).toBeVisible();
    await expect(a.getByLabel("Payment terms")).toHaveValue("net_15");
    await a
      .getByLabel("Reason the student did not submit")
      .fill("Invented: the student is travelling");
    await a
      .getByRole("checkbox", {
        name: "I issue these hours for the student. They will see the hours, the amount and this reason.",
      })
      .check();
    await a
      .getByRole("button", { name: "Issue invoice from this draft" })
      .click();
    await expect(
      a.getByText(
        "Issued by the administrator from the student's saved hours.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(a.locator(".invoice-document")).toContainText("240.00");
    await expect(a.locator(".invoice-document")).not.toContainText(
      "travelling",
    );
    await s.goto(`${f.origin}/account/coaching?month=${last}`);
    await expect(s.locator("p.notice")).toContainText(
      /^Your administrator issued this invoice from your saved draft on \d{1,2} \w{3} \d{4}\. Reason: Invented: the student is travelling$/,
    );
    expect(await noSidewaysScroll(s)).toBe(true);
  } finally {
    await f.close();
  }
});

test("[L340] NOHOURS-01/02/03/05 an administrator enters hours for a month the student left empty, with a reason; the student sees it and the invoice is issued", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    // 1. The student registers and never saves hours.
    const s = await f.member();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    // #902: the previous company-wide two-week period has ended, so it can
    // be invoiced; the running one cannot.
    const { previous } = await defaultPeriods(f.pool);

    // 2. The administrator sets the rate; the empty period offers the entry.
    const a = (await f.staff("platform_admin")).page;
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();
    await expect(a.locator(".rate-now")).toContainText("CAD 120.00 per hour");
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await expect(
      a.getByRole("heading", { name: "Enter hours for this student" }),
    ).toBeVisible();
    await expect(a.getByText("Status: No hours saved")).toBeVisible();

    // 3. An entry needs a reason; then 7 hours 30 minutes are entered.
    await a.getByLabel("Hours", { exact: true }).fill("7");
    await a.getByLabel("Minutes", { exact: true }).fill("30");
    await a.getByRole("button", { name: "Enter hours" }).click();
    await expect(
      a.getByLabel("Reason you are entering these hours"),
    ).toBeFocused();
    await a
      .getByLabel("Reason you are entering these hours")
      .fill("Invented: sessions the coach confirmed");
    await a.getByRole("button", { name: "Enter hours" }).click();
    await expect(
      a.getByRole("heading", { name: "Hours entered by an administrator" }),
    ).toBeVisible();
    await expect(
      a.getByText("Status: Awaiting review", { exact: true }),
    ).toBeVisible();
    await expect(
      a.getByText("Submitted: 7h 30m at CAD 120.00 per hour = CAD 900.00", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      a.getByRole("heading", { name: "Issue the reviewed invoice" }),
    ).toBeVisible();
    expect(await noSidewaysScroll(a)).toBe(true);
    await a.screenshot({
      path: info.outputPath("admin-entered-hours.png"),
      fullPage: true,
    });

    // 4. The student sees the hours and the reason, not who, and cannot
    //    edit them; the download lists the entry as new.
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await expect(
      s.getByText(
        "An administrator entered the hours for this period for you. The reason is below.",
      ),
    ).toBeVisible();
    await expect(s.locator("ul.hours-changes li")).toContainText(
      "entered 7 hours 30 minutes",
    );
    await expect(s.locator("ul.hours-changes li")).toContainText(
      "Reason: Invented: sessions the coach confirmed",
    );
    await expect(s.locator("ul.hours-changes li")).not.toContainText("by ");
    await expect(s.locator("table.coaching-months")).toContainText(
      "7h 30m entered by an administrator",
    );
    await expect(s.getByRole("button", { name: "Save draft" })).toHaveCount(0);
    expect(await noSidewaysScroll(s)).toBe(true);
    await s.screenshot({
      path: info.outputPath("student-sees-entered-hours.png"),
      fullPage: true,
    });
    const exported = await (
      await s.request.get(f.origin + "/api/member/export")
    ).json();
    expect(exported.records.coachingHoursOverrides).toMatchObject([
      {
        previousMinutes: 0,
        minutes: 450,
        reason: "Invented: sessions the coach confirmed",
        stateWhenChanged: "new",
      },
    ]);

    // 5. The invoice is issued for the entered hours.
    await a
      .getByRole("checkbox", { name: /I reviewed these submitted hours/ })
      .check();
    await a.getByRole("button", { name: "Issue coaching invoice" }).click();
    await expect(
      a.getByRole("heading", { name: "Invoice", exact: true }),
    ).toBeVisible();
    await expect(a.locator(".invoice-document")).toContainText("900.00");

    // 6. An invoiced period offers no change; Change history names the entry.
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await expect(
      a.getByText("Status: Invoiced", { exact: true }),
    ).toBeVisible();
    await expect(a.getByRole("button", { name: "Change hours" })).toHaveCount(
      0,
    );
    await expect(a.getByRole("button", { name: "Enter hours" })).toHaveCount(0);
    await a.goto(f.origin + "/operator/changes");
    await expect(
      a.getByText(
        /entered the coaching hours for Sample learner for the period starting \d{4}-\d{2}-\d{2}\./,
      ),
    ).toBeVisible();
  } finally {
    await f.close();
  }
});
