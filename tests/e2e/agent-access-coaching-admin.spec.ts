import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { start } from "../../src/runtime.ts";
import { COOKIE } from "../../src/session.ts";
import { hash } from "../../src/store.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #935 MCPCOACH-01/02/06: an administrator's agent sets a student's hourly
// rate and billing item in two calls each, the student's page and Change
// history show it, and End administration stops a previewed change. The
// journey has its own database. Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L370] MCPCOACH-01 MCPCOACH-02 MCPCOACH-06 an administrator's agent sets a student's hourly rate and billing item in two calls each, the student's page and Change history show it, and End administration stops it, at 375px wide", async ({
  page,
  browser,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-coaching-"));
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

    // An invented student, and an invented member whose invented verified
    // email holds the Admin role.
    const studentPage = await other.newPage();
    await start_(studentPage, "Invented coachee");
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

    // The owner makes a key that can make changes to their own account.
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

    // MCPCOACH-01: allowed without the box, the periods are read and the
    // coaching tools are unknown.
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "Enter administration" }).click();
    await expect(page).toHaveURL(`${origin}/operator`);
    await page.goto(`${origin}/account/agent-keys`);
    const box = page.getByRole("checkbox", {
      name: /Also let this key make administrator changes/,
    });
    await expect(
      page.getByText(/and do coaching administration/),
    ).toBeVisible();
    const allow = page.getByRole("button", {
      name: /^Allow administrator tools for Invented laptop until/,
    });
    await allow.click();
    await expect(page.getByText("It reads only.")).toBeVisible();
    expect(await toolNames(key)).toContain("admin_list_billing_periods");
    expect((await call(key, "admin_set_hourly_rate")).error?.code).toBe(-32602);
    await page
      .getByRole("button", {
        name: "End administrator tools for Invented laptop",
      })
      .click();
    await box.focus();
    await page.keyboard.press("Space");
    await allow.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByText("This key can also make administrator changes."),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPCOACH-02: the agent finds the student and sets the rate in two calls.
    const students = (await call(key, "admin_list_students")).result
      .structuredContent.students as {
      studentReference: string;
      displayName: string;
    }[];
    const studentReference = students.find(
      (s) => s.displayName === "Invented coachee",
    )!.studentReference;
    // From the month of the period the student's page opens on, as the
    // page's own form suggests.
    const month = (
      (await call(key, "admin_get_student_coaching", { studentReference }))
        .result.structuredContent.periodKey as string
    ).slice(0, 7);
    const rate = { studentReference, rateCents: 9500, effectiveMonth: month };
    const preview = (await call(key, "admin_set_hourly_rate", rate)).result;
    expect(preview.structuredContent).toMatchObject({
      changed: false,
      willChange: {
        student: "Invented coachee",
        currentRateCents: null,
        newRateCents: 9500,
      },
    });
    await page.goto(`${origin}/operator/coaching/${studentReference}`);
    await expect(page.getByText(/No hourly rate set/)).toBeVisible();
    const done = (
      await call(key, "admin_set_hourly_rate", {
        ...rate,
        confirmationCode: preview.structuredContent.confirmationCode,
      })
    ).result;
    expect(done.isError).toBeUndefined();
    await page.reload();
    await expect(
      page.getByText("CAD 95.00 per hour", { exact: true }),
    ).toBeVisible();
    // And the billing item.
    const item = { studentReference, item: "Mentoring" };
    const second = (await call(key, "admin_set_billing_item", item)).result;
    expect(
      (
        await call(key, "admin_set_billing_item", {
          ...item,
          confirmationCode: second.structuredContent.confirmationCode,
        })
      ).result.isError,
    ).toBeUndefined();
    await page.reload();
    await expect(
      page.getByRole("textbox", { name: "Billing item" }),
    ).toHaveValue("Mentoring");
    expect(await noSidewaysScroll(page)).toBe(true);

    // #943 MCPREAD-03: Coaching hours by month, to the agent and on the
    // page: the student with the new rate, and nothing awaiting review.
    const byMonth = (await call(key, "admin_get_coaching_by_month")).result;
    expect(byMonth.isError).toBeUndefined();
    expect(byMonth.structuredContent).toMatchObject({
      summary: { awaitingReview: 0 },
      students: expect.arrayContaining([
        expect.objectContaining({ studentReference, rateCents: 9500 }),
      ]),
    });
    await page.goto(`${origin}/operator/coaching`);
    await expect(
      page.getByRole("heading", { name: "Coaching hours by month" }),
    ).toBeVisible();
    await expect(
      page.getByText("No submitted hours await review."),
    ).toBeVisible();
    await expect(page.getByText("CAD 95.00").first()).toBeVisible();

    // Change history: the usual lines and the agent-key lines.
    await page.goto(`${origin}/operator/changes`);
    await expect(
      page.getByText(
        "Invented key owner used one of their agent keys: Set a student's hourly rate. Done.",
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Invented key owner used one of their agent keys: Set a student's billing item. Done.",
      ),
    ).toBeVisible();
    await expect(page.getByText("Invented laptop")).toHaveCount(0);
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPCOACH-06: a code from before End administration does nothing after.
    const later = { studentReference, item: "Not this" };
    const held = (await call(key, "admin_set_billing_item", later)).result;
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "End administration" }).click();
    await expect(page).toHaveURL(`${origin}/admin`);
    // #943 MCPREAD-03: the month view is no longer a tool this key has.
    expect((await call(key, "admin_get_coaching_by_month")).error?.code).toBe(
      -32602,
    );
    expect(
      (
        await call(key, "admin_set_billing_item", {
          ...later,
          confirmationCode: held.structuredContent.confirmationCode,
        })
      ).error?.code,
    ).toBe(-32602);
    await page.getByRole("button", { name: "Enter administration" }).click();
    await page.goto(`${origin}/operator/coaching/${studentReference}`);
    await expect(
      page.getByRole("textbox", { name: "Billing item" }),
    ).toHaveValue("Mentoring");
  } finally {
    await agent.dispose();
    await other.close();
    await running?.close();
    await pool?.end();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
