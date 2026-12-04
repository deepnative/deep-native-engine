import { openStartedPeriods } from "../support/billing-periods.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import {
  test,
  expect,
  devices,
  type Browser,
  type TestInfo,
} from "@playwright/test";
import { Pool } from "pg";
import { randomBytes } from "node:crypto";
import { app } from "../../src/app.ts";
import { migrate, store } from "../../src/store.ts";
import { simpleInvoiceStore } from "../../src/simple-invoice-store.ts";
import { billingProfileStore } from "../../src/billing-profile.ts";
import { DEEP_NATIVE_INVOICE_ISSUER } from "../../src/invoice-issuer.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { staffEntryStore } from "../../src/staff-entry.ts";
import { listenLoopback, closeLoopback } from "../support/loopback-server.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { openInvoicePanel } from "../support/invoice-panels.ts";
import {
  defaultPeriods,
  saveBillingDetails,
} from "../support/billing-details-browser.ts";

// #858 and #921 (owner, 30 November and 3 December 2026): an invoice emailed
// to a wrong address is Unconfirmed; the administrator corrects the student's
// billing details and sends it again. The test sender fails for any address
// containing "wrong", as a provider would for an address it can't deliver.
// Every person, address and amount is invented; nothing leaves the process.
test.use({ trace: "off" });
async function fixture(browser: Browser, info: TestInfo) {
  const base = process.env.DNE_TEST_DATABASE_URL;
  if (!base || !/^\/dne_test_[a-f0-9]{32}$/.test(new URL(base).pathname))
    throw Error("Generated browser database required");
  const name = "dne_test_" + randomBytes(16).toString("hex"),
    marker = "resend858-" + randomBytes(16).toString("hex"),
    control = new Pool({ connectionString: base }),
    url = new URL(base);
  url.pathname = "/" + name;
  await control.query(`CREATE DATABASE "${name}"`);
  await control.query(`COMMENT ON DATABASE "${name}" IS '${marker}'`);
  const oid = (
    await control.query<{ oid: number }>(
      "SELECT oid FROM pg_database WHERE datname=$1",
      [name],
    )
  ).rows[0]!.oid;
  const pool = new Pool({ connectionString: url.href });
  await migrate(pool);
  // #923: the coaching periods these journeys save hours in are open.
  await openStartedPeriods(pool);
  const sent: string[] = [];
  // #883: each reminder's subject and text, in order.
  const reminders: { subject: string; text: string }[] = [];
  let origin = "http://127.0.0.1:0";
  const server = await listenLoopback(
    app(store(pool), {
      get origin() {
        return origin;
      },
      secret: "invented-invoice-resend-browser",
      mode: "test",
      localStaffEntry: true,
      staffEntry: staffEntryStore(pool),
      // Configured (real) invoicing, so the timeline lists each attempt.
      simpleInvoices: simpleInvoiceStore(pool, {
        sample: false,
        ...DEEP_NATIVE_INVOICE_ISSUER,
      }),
      billingProfiles: billingProfileStore(pool),
      invoiceSender: {
        send: async (address, _document, _link, _pdf, reminder) => {
          sent.push(address);
          if (reminder) reminders.push(reminder);
          if (address.includes("wrong")) throw Error("Invented delivery fault");
        },
      },
    }),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  origin = `http://127.0.0.1:${address.port}`;
  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  async function page() {
    const c = await browser.newContext(
      info.project.name === "mobile-chromium"
        ? devices["Pixel 7"]
        : devices["Desktop Chrome"],
    );
    contexts.push(c);
    return c.newPage();
  }
  await info.attach("invoice-resend-owned-resource", {
    body: JSON.stringify({ name, marker, oid, origin }),
    contentType: "application/json",
  });
  return {
    origin,
    page,
    pool,
    sent,
    reminders,
    async admin() {
      const token = randomBytes(32).toString("hex");
      await authorizationStore(pool).provisionStaff(
        token,
        "platform_admin",
        new Date(Date.now() + 3600000),
      );
      const p = await page();
      await p.goto(origin + "/staff/sign-in");
      await p.getByLabel("Trusted local staff credential").fill(token);
      await p
        .getByRole("button", { name: "Sign in to staff tools", exact: true })
        .click();
      return p;
    },
    async close() {
      await Promise.all(contexts.map((c) => c.close()));
      await closeLoopback(server);
      await pool.end();
      try {
        const actual = (
          await control.query(
            "SELECT oid,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=$1",
            [name],
          )
        ).rows[0];
        expect(actual).toEqual({ oid, marker });
        await dropAttendanceBrowserDatabase(control, name);
      } finally {
        await control.end();
      }
    },
  };
}

test("[L365] RESEND-01/03 ADMINBILL-01/04 an invoice emailed to a wrong address is Unconfirmed; the administrator corrects the student's billing details and sends it again", async ({
  browser,
}, info) => {
  const f = await fixture(browser, info);
  try {
    const { previous } = await defaultPeriods(f.pool);
    // 1. A student saves a mistyped invoice email and requests a period.
    const s = await f.page();
    await s.goto(f.origin);
    await s.getByLabel("Display name").fill("Invented resend student");
    await s.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(s, "everyday");
    await s.getByRole("button", { name: "Start my learning path" }).click();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    await saveBillingDetails(
      s,
      f.origin,
      "Invented Resend Studio",
      "wrong.student@example.invalid",
    );
    const a = await f.admin();
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await s.getByLabel("Hours", { exact: true }).fill("2");
    await s.getByLabel("Minutes", { exact: true }).fill("0");
    await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
    await s.getByRole("button", { name: "Save and request invoice" }).click();
    await expect(s.getByText("Status: Awaiting review")).toBeVisible();

    // 2. The administrator issues it and sends it; the send fails.
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a
      .getByRole("checkbox", { name: /I reviewed these submitted hours/ })
      .check();
    await a.getByRole("button", { name: "Issue coaching invoice" }).click();
    const invoiceUrl = a.url();
    await openInvoicePanel(a, "send");
    await a
      .getByRole("checkbox", { name: /Send this individual invoice/ })
      .check();
    await a.getByRole("button", { name: "Send invoice email" }).click();
    await expect(a.locator(".invoice-delivery")).toHaveText("Unconfirmed");
    await expect(a.locator(".whats-next")).toContainText(
      "Delivery unconfirmed: ask the student whether it arrived. Mark it as sent if it did, or send it again.",
    );
    expect(f.sent).toEqual(["wrong.student@example.invalid"]);

    // 3. ADMINBILL-01: the administrator corrects the invoice email on the
    //    student's page; Change history names the field, not the address.
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    const card = a.getByRole("region", { name: "Billing details" });
    await expect(card).toContainText("wrong.student@example.invalid");
    await card.getByText("Edit billing details").click();
    await card
      .getByLabel("Invoice email", { exact: true })
      .fill("right.student@example.invalid");
    await card.getByRole("button", { name: "Save billing details" }).click();
    await expect(a).toHaveURL(
      new RegExp(`/operator/coaching/${id}#billing-details$`),
    );
    await expect(card).toContainText("right.student@example.invalid");
    // The entry's wording is unit-tested; this server has no history page.
    expect(
      (
        await f.pool.query(
          "SELECT action,reason FROM billing_change_events WHERE action='billing_details_set'",
        )
      ).rows,
    ).toEqual([{ action: "billing_details_set", reason: "invoice email" }]);
    // The student's My account shows the correction.
    await s.goto(f.origin + "/account#billing");
    await expect(s.getByLabel("Invoice email", { exact: true })).toHaveValue(
      "right.student@example.invalid",
    );

    // 4. RESEND-01: Send again is prefilled with the corrected address and
    //    warns of a second email; it goes out once.
    await a.goto(invoiceUrl);
    await openInvoicePanel(a, "send");
    const panel = a.locator("section#send");
    await expect(panel).toContainText(
      "The student may get this invoice twice.",
    );
    await expect(panel.getByLabel("Send to")).toHaveValue(
      "right.student@example.invalid",
    );
    await panel
      .getByRole("checkbox", { name: /Send this invoice again/ })
      .check();
    await panel.getByRole("button", { name: "Send again" }).click();
    await expect(a.locator(".invoice-delivery")).toHaveText("Sent");
    expect(f.sent).toEqual([
      "wrong.student@example.invalid",
      "right.student@example.invalid",
    ]);
    const timeline = a.locator(".invoice-timeline");
    await expect(timeline).toContainText(
      "Emailed to wrong.student@example.invalid · Delivery unconfirmed",
    );
    await expect(timeline).toContainText(
      "Sent again to right.student@example.invalid · Sent",
    );
    // ADMINBILL-04: the issued invoice keeps the address it was issued to.
    await expect(a.locator(".invoice-document")).not.toContainText(
      "right.student@example.invalid",
    );
    expect(
      await a.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await a.screenshot({
      path: info.outputPath("invoice-sent-again.png"),
      fullPage: true,
    });
  } finally {
    await f.close();
  }
});

// #883 (owner, 4 December 2026): a payment reminder sent by hand. The
// student's invoice email was later mistyped, so the first reminder is
// unconfirmed; the administrator corrects it and sends the reminder again.
test("[L374] REMIND-01/02/04/05 an administrator sends a payment reminder for a sent, unpaid invoice; an unconfirmed one is tried again and a sent one holds the next back 7 days", async ({
  browser,
}, info) => {
  const f = await fixture(browser, info);
  try {
    const { previous } = await defaultPeriods(f.pool);
    // 1. A student requests a period; the administrator issues and emails it.
    const s = await f.page();
    await s.goto(f.origin);
    await s.getByLabel("Display name").fill("Invented reminder student");
    await s.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(s, "everyday");
    await s.getByRole("button", { name: "Start my learning path" }).click();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    await saveBillingDetails(
      s,
      f.origin,
      "Invented Reminder Studio",
      "right.student@example.invalid",
    );
    const a = await f.admin();
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await s.getByLabel("Hours", { exact: true }).fill("2");
    await s.getByLabel("Minutes", { exact: true }).fill("0");
    await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
    await s.getByRole("button", { name: "Save and request invoice" }).click();
    await expect(s.getByText("Status: Awaiting review")).toBeVisible();
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a
      .getByRole("checkbox", { name: /I reviewed these submitted hours/ })
      .check();
    await a.getByRole("button", { name: "Issue coaching invoice" }).click();
    const invoiceUrl = a.url();
    const number = (await a.locator(".invoice-header h1").innerText()).replace(
      "Invoice ",
      "",
    );
    await openInvoicePanel(a, "send");
    await a
      .getByRole("checkbox", { name: /Send this individual invoice/ })
      .check();
    await a.getByRole("button", { name: "Send invoice email" }).click();
    await expect(a.locator(".invoice-delivery")).toHaveText("Sent");

    // 2. The student mistypes their invoice email later.
    await saveBillingDetails(
      s,
      f.origin,
      "Invented Reminder Studio",
      "wrong.student@example.invalid",
    );

    // 3. REMIND-01/02: Send reminder shows what the email says and where it
    //    goes. The email isn't confirmed (REMIND-05).
    await a.goto(invoiceUrl);
    await openInvoicePanel(a, "remind");
    const panel = a.locator("section#remind");
    await expect(panel).toContainText(`Subject: Reminder: invoice ${number}`);
    await expect(panel).toContainText(
      new RegExp(
        `Reminder: invoice ${number} for CAD 271\\.20 is due on \\d{1,2} \\w{3} \\d{4} and has a balance of CAD 271\\.20\\.`,
      ),
    );
    await expect(panel).toContainText(
      `Please put the invoice number ${number} in the e-Transfer message or on the cheque.`,
    );
    await panel
      .getByRole("checkbox", {
        name: "Send this reminder to wrong.student@example.invalid.",
      })
      .check();
    await panel.getByRole("button", { name: "Send reminder" }).click();
    const timeline = a.locator(".invoice-timeline");
    await expect(timeline).toContainText(
      "Reminder emailed to wrong.student@example.invalid · Delivery unconfirmed",
    );
    // The invoice's own delivery is unchanged and the reminder can be retried.
    await expect(a.locator(".invoice-delivery")).toHaveText("Sent");
    await expect(a.locator('.invoice-actions a[href="#remind"]')).toBeVisible();

    // 4. The administrator corrects the invoice email and tries again.
    await a.goto(`${f.origin}/operator/coaching/${id}`);
    const card = a.getByRole("region", { name: "Billing details" });
    await card.getByText("Edit billing details").click();
    await card
      .getByLabel("Invoice email", { exact: true })
      .fill("right.student@example.invalid");
    await card.getByRole("button", { name: "Save billing details" }).click();
    await expect(card).toContainText("right.student@example.invalid");
    await a.goto(invoiceUrl);
    await openInvoicePanel(a, "remind");
    await panel
      .getByRole("checkbox", {
        name: "Send this reminder to right.student@example.invalid.",
      })
      .check();
    await panel.getByRole("button", { name: "Send reminder" }).click();
    await expect(timeline).toContainText(
      "Reminder emailed to right.student@example.invalid · Sent",
    );
    expect(f.sent).toEqual([
      "right.student@example.invalid",
      "wrong.student@example.invalid",
      "right.student@example.invalid",
    ]);
    expect(f.reminders.map((r) => r.subject)).toEqual([
      `Reminder: invoice ${number}`,
      `Reminder: invoice ${number}`,
    ]);

    // 5. REMIND-04: the next reminder waits 7 days.
    await expect(a.locator('a[href="#remind"]')).toHaveCount(0);
    await expect(a.locator(".reminder-next")).toContainText(
      "A reminder was sent in the last 7 days. The next one can be sent from",
    );
    await expect(a.locator(".invoice-delivery")).toHaveText("Sent");
    expect(
      (
        await f.pool.query(
          "SELECT action FROM billing_change_events WHERE action LIKE 'invoice_reminder%' ORDER BY id",
        )
      ).rows,
    ).toEqual([
      { action: "invoice_reminder_unconfirmed" },
      { action: "invoice_reminder_sent" },
    ]);
    expect(
      await a.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await a.screenshot({
      path: info.outputPath("invoice-reminder-sent.png"),
      fullPage: true,
    });
  } finally {
    await f.close();
  }
});
