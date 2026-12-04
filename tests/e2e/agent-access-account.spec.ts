import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { start } from "../../src/runtime.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #941 MCPACCT-01..04: a student's agent reads who can see the student's
// work, changes the display name, allows operator downloads of billing
// records in two calls and stops them in one. The student sees each step on
// My account and on Allow or stop operator downloads. The journey has its
// own database. Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L373] MCPACCT-01 MCPACCT-02 MCPACCT-03 MCPACCT-04 a student's agent reads sharing, changes the display name, allows operator downloads in two calls and stops them in one, at 375px wide", async ({
  page,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-account-"));
  const name = `dne_test_${randomBytes(16).toString("hex")}`;
  const url = new URL(process.env.DNE_TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  let running: Awaited<ReturnType<typeof start>> | undefined;
  let pool: Pool | undefined;
  // The agent is not the browser: it has no cookie, only the key.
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
          content: { text: string }[];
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
      ).result.tools.map((t) => t.name);
    const createKey = async (keyName: string, canChange: boolean) => {
      await page.goto(`${origin}/account/agent-keys`);
      await page
        .getByLabel("Name, so you can tell your keys apart")
        .fill(keyName);
      if (canChange)
        await page
          .getByRole("checkbox", { name: /This key can also make changes/ })
          .check();
      await page
        .getByRole("button", { name: "Create a key for 30 days" })
        .click();
      const key = (await page.locator("code").first().textContent())!;
      expect(key).toMatch(/^dne_agent_[a-f0-9]{64}$/);
      return key;
    };

    // An invented student, on a phone-width screen.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin);
    await page.getByLabel("Display name").fill("Invented writer");
    await page.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(page, "everyday");
    await page.getByRole("button", { name: "Start my learning path" }).click();

    // The create-key box names the profile and operator downloads; a key
    // that only reads sees sharing and has no tool that changes it.
    await page.goto(`${origin}/account/agent-keys`);
    await expect(
      page.getByText(
        /update your profile, and allow or stop operator downloads/,
      ),
    ).toBeVisible();
    const reader = await createKey("Invented reader", false);
    const reading = await toolNames(reader);
    expect(reading).toEqual(
      expect.arrayContaining([
        "get_sharing",
        "list_staff_access",
        "list_record_download_permissions",
      ]),
    );
    for (const tool of [
      "update_profile",
      "allow_record_downloads",
      "stop_record_downloads",
    ])
      expect(reading).not.toContain(tool);
    expect(
      (await call(reader, "get_sharing")).result.structuredContent,
    ).toMatchObject({ circles: [], staffWithAccess: 0 });
    expect(
      (await call(reader, "list_record_download_permissions")).result
        .structuredContent,
    ).toMatchObject({ permissions: [] });

    // MCPACCT-02: the agent changes the display name; My account shows it
    // and the goal the student chose is unchanged.
    const key = await createKey("Invented phone", true);
    const renamed = (
      await call(key, "update_profile", { displayName: "Invented new name" })
    ).result;
    expect(renamed.isError).toBeUndefined();
    expect(renamed.structuredContent).toMatchObject({
      changed: true,
      profile: { displayName: "Invented new name", goal: "everyday" },
    });
    await page.goto(`${origin}/account`);
    await expect(page.getByLabel("Display name")).toHaveValue(
      "Invented new name",
    );
    await expect(
      page.locator('[name="goal"]:checked, select[name="goal"]'),
    ).toHaveValue("everyday");
    // A goal the form doesn't offer changes nothing.
    const refusedByForm = (await call(key, "update_profile", { goal: "fly" }))
      .result;
    expect(refusedByForm.isError).toBe(true);
    expect(refusedByForm.content[0]!.text).toContain(
      "What would you like to do?",
    );

    // MCPACCT-03: allowing operator downloads takes two calls. The first
    // allows nothing and says what would be opened, for how long.
    await page.goto(`${origin}/account/record-access`);
    await expect(
      page.getByText("Operators can't download any of your records right now."),
    ).toBeVisible();
    const allowing = (
      await call(key, "allow_record_downloads", { kind: "billing" })
    ).result;
    expect(allowing.structuredContent).toMatchObject({
      changed: false,
      willChange: { records: "billing records", days: 7 },
    });
    await page.reload();
    await expect(
      page.getByText("Operators can't download any of your records right now."),
    ).toBeVisible();
    expect(
      (
        await call(key, "allow_record_downloads", {
          kind: "billing",
          confirmationCode: allowing.structuredContent.confirmationCode,
        })
      ).result.isError,
    ).toBeUndefined();
    await page.reload();
    const allowed = page.locator('[data-record-access="billing"]');
    await expect(allowed).toContainText("Allowed until");
    await expect(
      page.getByRole("button", {
        name: "Stop operators downloading my billing records",
      }),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPACCT-04: the agent stops it in one call, and the page says so.
    const permissions = (await call(reader, "list_record_download_permissions"))
      .result.structuredContent.permissions as {
      permissionId: string;
      current: boolean;
    }[];
    expect(permissions).toMatchObject([{ current: true }]);
    expect(
      (
        await call(key, "stop_record_downloads", {
          permissionId: permissions[0]!.permissionId,
        })
      ).result.structuredContent,
    ).toMatchObject({ changed: true });
    await page.reload();
    await expect(allowed).toContainText("You stopped it on");
    await expect(
      page.getByText("Operators can't download any of your records right now."),
    ).toBeVisible();

    // Agent access lists what the agent did, with the key's name.
    await page.goto(`${origin}/account/agent-keys`);
    for (const line of [
      "Update my profile, with key “Invented phone”. Done.",
      "Allow operator downloads, with key “Invented phone”. Done.",
      "Stop operator downloads, with key “Invented phone”. Done.",
    ])
      await expect(page.getByText(line).first()).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
  } finally {
    await agent.dispose();
    await running?.close();
    await pool?.end();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
