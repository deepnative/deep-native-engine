import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { dayLabel } from "../../src/coaching-values.ts";
import { start } from "../../src/runtime.ts";
import { COOKIE } from "../../src/session.ts";
import { hash } from "../../src/store.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import {
  defaultPeriods,
  saveBillingDetails,
} from "../support/billing-details-browser.ts";
import { openStartedPeriods } from "../support/billing-periods.ts";
import { testPool } from "../support/database.ts";
import { openInvoicePanel } from "../support/invoice-panels.ts";

// #955 MCPREM-01..03: an administrator's agent sends a payment reminder for
// an emailed invoice in two calls, as Send reminder on the invoice page
// does (#883). The journey has its own database in sample invoice mode, so
// the reminder is simulated and nothing leaves the process. Everything here
// is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L376] MCPREM-01 MCPREM-02 MCPREM-03 an administrator's agent sends a payment reminder in two calls, the invoice page and Change history show it, and the next waits 7 days, at 375px wide", async ({
  page,
  browser,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-reminder-"));
  const name = `dne_test_${randomBytes(16).toString("hex")}`;
  const url = new URL(process.env.DNE_TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  let running: Awaited<ReturnType<typeof start>> | undefined;
  let pool: Pool | undefined;
  // The agent is not the browser: it has no cookie, only the key.
  const agent = await request.newContext();
  const other = await browser.newContext();
  await control.query(`CREATE DATABASE "${name}"`);
  try {
    running = await start({
      ...process.env,
      DNE_DATABASE_URL: url.href,
      DNE_APP_MODE: "test",
      DNE_PORT: "0",
      DNE_PRIVATE_STORAGE_ROOT: storage,
      DNE_MCP: "enabled",
      DNE_LOCAL_STAFF_ENTRY: "enabled",
      DNE_INVOICE_MODE: "sample",
    });
    pool = new Pool({ connectionString: url.href });
    // #923: the coaching period this journey saves hours in is open.
    await openStartedPeriods(pool);
    const { previous } = await defaultPeriods(pool);
    const origin = running.origin;
    const mcp = async (key: string, body: unknown) =>
      (await (
        await agent.post(`${origin}/mcp`, {
          headers: { Authorization: `Bearer ${key}` },
          data: body,
        })
      ).json()) as {
        error?: { code: number };
        result: {
          isError?: boolean;
          tools: { name: string }[];
          structuredContent: Record<string, unknown>;
        };
      };
    const call = (
      key: string,
      tool: string,
      args: Record<string, unknown> = {},
    ) =>
      mcp(key, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: tool, arguments: args },
      });
    const toolNames = async (key: string) =>
      (
        await mcp(key, { jsonrpc: "2.0", id: 1, method: "tools/list" })
      ).result.tools
        .map((t) => t.name)
        .filter((tool) => tool.startsWith("admin_"));
    const start_ = async (p: Page, displayName: string) => {
      await p.goto(origin);
      await p.getByLabel("Display name").fill(displayName);
      await p.getByLabel("Your starting point").selectOption("explorer");
      await chooseLearningGoal(p, "everyday");
      await p.getByRole("button", { name: "Start my learning path" }).click();
    };

    // An invented student with billing details, and an invented member whose
    // invented verified email holds the Admin role.
    const studentPage = await other.newPage();
    await start_(studentPage, "Invented reminder student");
    await studentPage.goto(`${origin}/account`);
    const id = await studentPage.locator("code").first().innerText();
    await saveBillingDetails(
      studentPage,
      origin,
      "Invented Reminder Studio",
      "student@example.invalid",
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await start_(page, "Invented key owner");
    const token = (await page.context().cookies()).find(
      (c) => c.name === COOKIE,
    )!.value;
    const email = hash("invented-owner@example.invalid");
    await pool.query(
      "INSERT INTO member_email_identities(email_hash,principal_id) SELECT $1,id FROM principals WHERE token_hash=$2 OR id=(SELECT principal_id FROM member_sessions WHERE token_hash=$2)",
      [email, hash(token)],
    );
    await pool.query(
      "INSERT INTO account_roles(email_hash,role) VALUES($1,'admin') ON CONFLICT DO NOTHING",
      [email],
    );

    // The owner makes a key that can make changes, enters administration and
    // allows the key to make administrator changes.
    await page.goto(`${origin}/account/agent-keys`);
    await page
      .getByLabel("Name, so you can tell your keys apart")
      .fill("Invented laptop");
    await page
      .getByRole("checkbox", { name: /This key can also make changes/ })
      .check();
    await page
      .getByRole("button", { name: "Create a key for 30 days" })
      .click();
    const key = (await page.locator("code").first().textContent())!;
    expect(key).toMatch(/^dne_agent_[a-f0-9]{64}$/);
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "Enter administration" }).click();
    await expect(page).toHaveURL(`${origin}/operator`);
    await page.goto(`${origin}/account/agent-keys`);
    await page
      .getByRole("checkbox", {
        name: /Also let this key make administrator changes/,
      })
      .check();
    await page
      .getByRole("button", {
        name: /^Allow administrator tools for Invented laptop until/,
      })
      .click();
    await expect(
      page.getByText("This key can also make administrator changes."),
    ).toBeVisible();
    const names = await toolNames(key);
    expect(names).toHaveLength(51);
    expect(names.at(-1)).toBe("admin_send_invoice_reminder");

    // The student requests an invoice for two hours; the administrator
    // issues it in the browser.
    await page.goto(`${origin}/operator/coaching/${id}?month=${previous}`);
    await page.getByLabel("Hourly rate (CAD)").fill("120.00");
    await page.getByRole("button", { name: "Save hourly rate" }).click();
    await studentPage.goto(`${origin}/account/coaching?month=${previous}`);
    await studentPage.getByLabel("Hours", { exact: true }).fill("2");
    await studentPage.getByLabel("Minutes", { exact: true }).fill("0");
    await studentPage
      .getByRole("checkbox", { name: /I confirm these hours/ })
      .check();
    await studentPage
      .getByRole("button", { name: "Save and request invoice" })
      .click();
    await expect(
      studentPage.getByText("Status: Awaiting review"),
    ).toBeVisible();
    await page.goto(`${origin}/operator/coaching/${id}?month=${previous}`);
    await page
      .getByRole("checkbox", { name: /I reviewed these submitted hours/ })
      .check();
    await page.getByRole("button", { name: "Issue coaching invoice" }).click();
    await expect(page.locator(".invoice-header h1")).toBeVisible();
    const invoiceUrl = page.url(),
      invoiceId = invoiceUrl.split("/").at(-1)!.split(/[?#]/)[0]!,
      number = (await page.locator(".invoice-header h1").innerText()).replace(
        "Invoice ",
        "",
      ),
      args = { invoiceId };

    // MCPREM-03: no reminder for an invoice that was not emailed yet.
    const early = (await call(key, "admin_send_invoice_reminder", args)).result;
    expect(early.isError).toBe(true);
    expect(JSON.stringify(early)).toContain("has been emailed");
    // The agent emails the invoice, in two calls.
    const emailing = (await call(key, "admin_send_invoice_email", args)).result;
    expect(emailing.isError).toBeUndefined();
    expect(
      (
        await call(key, "admin_send_invoice_email", {
          ...args,
          confirmationCode: emailing.structuredContent.confirmationCode,
        })
      ).result.structuredContent,
    ).toMatchObject({ changed: true, delivery: "sent" });

    // MCPREM-01: the first call sends nothing and shows the page's subject,
    // text and address.
    const preview = (await call(key, "admin_send_invoice_reminder", args))
      .result;
    expect(preview.isError).toBeUndefined();
    expect(preview.structuredContent).toMatchObject({
      changed: false,
      willChange: {
        number,
        sendTo: "student@example.invalid",
        subject: `Reminder: invoice ${number}`,
        simulatedOnly: true,
      },
    });
    const willChange = preview.structuredContent.willChange as {
      subject: string;
      text: string;
      sendTo: string;
    };
    await page.goto(invoiceUrl);
    await expect(page.locator(".invoice-delivery")).toHaveText("Simulated");
    await openInvoicePanel(page, "remind");
    // What the agent was shown is what the page's own panel shows: the
    // subject, each paragraph of the text, and the address.
    const panel = page.locator("section#remind");
    await expect(panel).toContainText(`Subject: ${willChange.subject}`);
    for (const paragraph of willChange.text.split("\n\n"))
      await expect(panel).toContainText(paragraph);
    await expect(
      panel.getByRole("checkbox", {
        name: /Simulate the reminder only; no email will be sent\./,
      }),
    ).toBeVisible();
    await expect(panel).toContainText(`Emails ${willChange.sendTo},`);
    await expect(page.locator(".invoice-timeline")).not.toContainText(
      "Reminder",
    );
    // The second call sends it. In sample mode it is simulated.
    const done = (
      await call(key, "admin_send_invoice_reminder", {
        ...args,
        confirmationCode: preview.structuredContent.confirmationCode,
      })
    ).result;
    expect(done.isError).toBeUndefined();
    expect(done.structuredContent).toMatchObject({
      changed: true,
      reminder: "simulated",
    });
    await page.goto(invoiceUrl);
    await expect(page.locator(".invoice-timeline")).toContainText(
      "Reminder simulated; no email sent",
    );
    // The invoice's own delivery is unchanged: a sample's reads Simulated.
    await expect(page.locator(".invoice-delivery")).toHaveText("Simulated");
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPREM-02: the page and the agent both say the next waits 7 days.
    await expect(page.locator('a[href="#remind"]')).toHaveCount(0);
    const read = (await call(key, "admin_get_invoice", args)).result
      .structuredContent as {
      reminders: { outcome: string }[];
      nextReminderOn: string;
    };
    expect(read.reminders).toMatchObject([{ outcome: "sent" }]);
    // The same day on the page as in the agent's answer.
    await expect(page.locator(".reminder-next")).toHaveText(
      `A reminder was sent in the last 7 days. The next one can be sent from ${dayLabel(read.nextReminderOn)}.`,
    );
    const held = (await call(key, "admin_send_invoice_reminder", args)).result;
    expect(held.isError).toBe(true);
    expect(JSON.stringify(held)).toContain(
      `The next can be sent from ${read.nextReminderOn}.`,
    );

    // Change history says an agent key sent it; the reminder's own record
    // is the one the page's Send reminder writes.
    await page.goto(`${origin}/operator/changes`);
    await expect(
      page.getByText(
        "Invented key owner used one of their agent keys: Send a payment reminder. Done.",
      ),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    expect(
      (
        await pool.query(
          "SELECT action FROM billing_change_events WHERE action LIKE 'invoice_reminder%' ORDER BY id",
        )
      ).rows,
    ).toEqual([{ action: "invoice_reminder_simulated" }]);
    // The owner's own Agent access record names it too.
    await page.goto(`${origin}/account/agent-keys`);
    await expect(
      page.getByText("Send a payment reminder").first(),
    ).toBeVisible();
  } finally {
    await agent.dispose();
    await other.close();
    await running?.close();
    await pool?.end();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
