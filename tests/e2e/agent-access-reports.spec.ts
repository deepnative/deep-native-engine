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

// #961 MCPREP-01..05: an administrator's agent reads the reports and
// diagnostics under Staff tools and gets the figures the pages show. The
// journey has its own database. Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L377] MCPREP-01 MCPREP-02 MCPREP-03 MCPREP-04 MCPREP-05 an administrator's agent reads the reports and diagnostics the Staff tools pages show, and looks up an email, at 375px wide", async ({
  page,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-reports-"));
  const name = `dne_test_${randomBytes(16).toString("hex")}`;
  const url = new URL(process.env.DNE_TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  let running: Awaited<ReturnType<typeof start>> | undefined;
  let pool: Pool | undefined;
  // The agent is not the browser: it has no cookie, only a key.
  const agent = await request.newContext();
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
    });
    pool = new Pool({ connectionString: url.href });
    const origin = running.origin;
    const rpc = async (key: string, method: string, params: object = {}) =>
      (
        await agent.post(`${origin}/mcp`, {
          headers: { Authorization: `Bearer ${key}` },
          data: { jsonrpc: "2.0", id: 1, method, params },
        })
      ).json();
    const call = (
      key: string,
      tool: string,
      args: Record<string, unknown> = {},
    ) => rpc(key, "tools/call", { name: tool, arguments: args });
    const read = async (key: string, tool: string, args = {}) => {
      const { result } = await call(key, tool, args);
      expect(result.isError, `${tool}: ${result.content[0].text}`).toBe(
        undefined,
      );
      return result.structuredContent;
    };
    const field = (key: string) => page.locator(`[data-field="${key}"]`);

    // An invented administrator creates a key and allows it from the browser.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin);
    await page.getByLabel("Display name").fill("Invented reports owner");
    await page.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(page, "everyday");
    await page.getByRole("button", { name: "Start my learning path" }).click();
    const token = (await page.context().cookies()).find(
      (c) => c.name === COOKIE,
    )!.value;
    const address = "invented-reports-owner@example.invalid";
    await pool.query(
      "INSERT INTO member_email_identities(email_hash,principal_id) SELECT $1,id FROM principals WHERE token_hash=$2 OR id=(SELECT principal_id FROM member_sessions WHERE token_hash=$2)",
      [hash(address), hash(token)],
    );
    await pool.query(
      "INSERT INTO account_roles(email_hash,role) VALUES($1,'admin') ON CONFLICT DO NOTHING",
      [hash(address)],
    );
    await page.goto(`${origin}/account/agent-keys`);
    await page
      .getByLabel("Name, so you can tell your keys apart")
      .fill("Invented laptop");
    await page.keyboard.press("Enter");
    const key = (await page.locator("code").first().textContent())!;
    expect(key).toMatch(/^dne_agent_[a-f0-9]{64}$/);

    // MCPREP-05: before the key is allowed there are no such tools.
    const REPORTS = [
      "admin_get_invoice_reconciliation",
      "admin_get_course_agreements",
      "admin_get_staff_capacity",
      "admin_get_delivery_cost",
      "admin_get_metrics",
      "admin_get_diagnostics",
      "admin_look_up_email",
    ];
    const names = async () =>
      ((await rpc(key, "tools/list")).result.tools as { name: string }[]).map(
        (tool) => tool.name,
      );
    expect((await names()).filter((n) => REPORTS.includes(n))).toEqual([]);
    expect((await call(key, "admin_get_metrics")).error.code).toBe(-32602);

    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "Enter administration" }).click();
    await page.goto(`${origin}/account/agent-keys`);
    await page
      .getByRole("button", {
        name: /^Allow administrator tools for Invented laptop until/,
      })
      .click();
    await expect(
      page.getByText("Administrator tools are allowed until"),
    ).toBeVisible();
    expect((await names()).filter((n) => REPORTS.includes(n))).toEqual(REPORTS);

    // MCPREP-01: the money and agreement reports, as their pages state them.
    const cash = await read(key, "admin_get_invoice_reconciliation");
    expect(cash.groups.map((g: { group: string }) => g.group)).toEqual([
      "configured",
      "sample",
    ]);
    expect(cash.caution).toContain("not revenue");
    await page.goto(`${origin}/operator/invoice-reconciliation`);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Invoice and cash reconciliation",
      }),
    ).toBeVisible();
    await expect(page.locator("[data-flagged-invoice]")).toHaveCount(
      cash.flagged.length,
    );
    expect(cash.flaggedTotal).toBe(0);
    await expect(page.getByText("No invoices are flagged.")).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    const agreements = await read(key, "admin_get_course_agreements");
    expect(agreements).toMatchObject({
      real: { offered: 0, consistent: true },
      test: { offered: 0, consistent: true },
    });
    await page.goto(`${origin}/operator/course-agreements`);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Course agreement outcomes",
      }),
    ).toBeVisible();

    // MCPREP-02: capacity and delivery cost, in the pages' own units.
    const capacity = await read(key, "admin_get_staff_capacity");
    expect(capacity.groups.map((g: { service: string }) => g.service)).toEqual([
      "coaching",
      "formal-review",
    ]);
    await page.goto(`${origin}/operator/staff-capacity`);
    await expect(field("review.completed")).toHaveText(
      String(capacity.reviewTime.completed),
    );
    await expect(field("support.completed")).toHaveText(
      String(capacity.supportTime.completed),
    );
    const cost = await read(key, "admin_get_delivery_cost");
    await page.goto(`${origin}/operator/delivery-cost`);
    await expect(field("cost.reviews")).toHaveText(
      String(cost.staffTime.completedReviews),
    );
    await expect(field("cost.aiRequests")).toHaveText(
      String(cost.aiUse.estimated),
    );
    await expect(field("cost.staffMinutes")).toContainText(
      String(cost.staffTime.staffMinutes),
    );
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPREP-03: reading metrics is recorded as one export.
    const exports = async () =>
      (
        await pool!.query(
          "SELECT count(*)::int AS n FROM staff_export_events WHERE action='metrics_json'",
        )
      ).rows[0].n as number;
    expect(await exports()).toBe(0);
    const metrics = await read(key, "admin_get_metrics");
    expect(metrics.scope).toBe("synthetic-local-preview");
    expect(Object.keys(metrics.definitions)).toContain("denominator");
    expect(await exports()).toBe(1);
    await page.goto(`${origin}/operator/metrics/report`);
    await expect(page.locator("h1")).toBeVisible();

    // MCPREP-04: diagnostics, then one lookup, which the page then counts.
    const site = await read(key, "admin_get_diagnostics");
    expect(site.accounts).toBeGreaterThanOrEqual(1);
    expect(site.day.lookups).toBe(0);
    await page.goto(`${origin}/operator/diagnostics`);
    const row = (label: string) =>
      page.locator(".diagnostics-table tr", { hasText: label }).locator("td");
    await expect(row("Accounts with a password")).toHaveText(
      String(site.passwords),
    );
    await expect(row("Latest database migration")).toHaveText(
      site.latestMigration.toLocaleString("en-CA"),
    );
    const found = await read(key, "admin_look_up_email", { email: address });
    expect(found.address).toBe(address);
    expect(found.note).toContain("recorded");
    const unknown = await read(key, "admin_look_up_email", {
      email: "invented-nobody@example.invalid",
    });
    expect(unknown).toMatchObject({ verified: null, unverified: null });
    expect(
      (await call(key, "admin_look_up_email", { email: "not an address" }))
        .result.isError,
    ).toBe(true);
    await page.reload();
    await expect(row("Email lookups here, last 24 hours")).toHaveText("2");
    expect((await read(key, "admin_get_diagnostics")).day.lookups).toBe(2);
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPREP-05: End administration, and the tools are unknown again.
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "End administration" }).click();
    await expect(page).toHaveURL(`${origin}/admin`);
    expect((await call(key, "admin_get_diagnostics")).error.code).toBe(-32602);
    expect(
      (await call(key, "admin_look_up_email", { email: address })).error.code,
    ).toBe(-32602);
    expect(await exports()).toBe(1);
  } finally {
    await agent.dispose();
    await running?.close();
    await pool?.end();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
