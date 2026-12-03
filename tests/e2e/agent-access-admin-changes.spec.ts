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

// #932 MCPADMW-01..06: an administrator lets one of their own agent keys make
// administrator changes, the agent renames a student in two calls, Change
// history says an agent key was used, and End administration stops it. The
// journey has its own database. Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L369] MCPADMW-01..06 an administrator ticks the box for their agent key, the agent renames a student in two calls, Change history says an agent key was used, and End administration stops it, at 375px wide", async ({
  page,
  browser,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-admin-write-"));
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
    await start_(studentPage, "Invented studnet");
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

    // MCPADMW-01: allowed without the box, the key reads only.
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "Enter administration" }).click();
    await expect(page).toHaveURL(`${origin}/operator`);
    await page.goto(`${origin}/account/agent-keys`);
    const box = page.getByRole("checkbox", {
      name: /Also let this key make administrator changes/,
    });
    await expect(box).not.toBeChecked();
    const allow = page.getByRole("button", {
      name: /^Allow administrator tools for Invented laptop until/,
    });
    await allow.click();
    await expect(page.getByText("It reads only.")).toBeVisible();
    expect(await toolNames(key)).toHaveLength(12);
    expect((await call(key, "admin_rename_student")).error?.code).toBe(-32602);

    // MCPADMW-02: allowing again with the box ticked, by keyboard, turns the
    // administrator changes on. The box is unticked every time.
    await page
      .getByRole("button", {
        name: "End administrator tools for Invented laptop",
      })
      .click();
    await expect(box).not.toBeChecked();
    await box.focus();
    await page.keyboard.press("Space");
    await expect(box).toBeChecked();
    expect(await noSidewaysScroll(page)).toBe(true);
    await allow.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByText("This key can also make administrator changes."),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    const names = await toolNames(key);
    expect(names).toHaveLength(45);
    expect(names).toContain("admin_rename_student");
    // MCPADMW-06: what stays in the browser has no tool.
    expect(
      names.filter((n) => /delete|admin_role|administration/.test(n)),
    ).toEqual([]);

    // MCPADMW-03: the agent finds the student and renames them in two calls.
    const students = (await call(key, "admin_list_students")).result
      .structuredContent.students as {
      studentReference: string;
      displayName: string;
    }[];
    const studentReference = students.find(
      (s) => s.displayName === "Invented studnet",
    )!.studentReference;
    const change = { studentReference, displayName: "Invented student" };
    const preview = (await call(key, "admin_rename_student", change)).result;
    expect(preview.isError).toBeUndefined();
    expect(preview.structuredContent).toMatchObject({
      changed: false,
      willChange: {
        currentName: "Invented studnet",
        newName: "Invented student",
      },
    });
    await page.goto(`${origin}/operator/coaching/${studentReference}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Invented studnet",
    );
    // MCPADMW-04: a made-up code changes nothing; the real one works once.
    const madeUp = (
      await call(key, "admin_rename_student", {
        ...change,
        confirmationCode: "0".repeat(32),
      })
    ).result;
    expect(madeUp.isError).toBe(true);
    const confirmationCode = preview.structuredContent.confirmationCode;
    const done = (
      await call(key, "admin_rename_student", { ...change, confirmationCode })
    ).result;
    expect(done.isError).toBeUndefined();
    expect(done.structuredContent).toMatchObject({ renamed: true });
    const again = (
      await call(key, "admin_rename_student", { ...change, confirmationCode })
    ).result;
    expect(again.isError).toBe(true);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Invented student",
    );

    // Change history has the usual line and one saying an agent key was used.
    await page.goto(`${origin}/operator/changes`);
    await expect(
      page.getByText(
        "Invented key owner used one of their agent keys: Rename a student. Done.",
      ),
    ).toBeVisible();
    await expect(page.getByText("renamed “Invented studnet” to")).toBeVisible();
    await expect(page.getByText("Invented laptop")).toHaveCount(0);
    await expect(
      page.getByText("and make administrator changes"),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    // The owner's own Agent access record names the key.
    await page.goto(`${origin}/account/agent-keys`);
    await expect(page.getByText("Rename a student").first()).toBeVisible();

    // MCPADMW-05: a code from before End administration does nothing after.
    const second = (
      await call(key, "admin_rename_student", {
        studentReference,
        displayName: "Invented other name",
      })
    ).result;
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "End administration" }).click();
    await expect(page).toHaveURL(`${origin}/admin`);
    expect(await toolNames(key)).toEqual([]);
    expect(
      (
        await call(key, "admin_rename_student", {
          studentReference,
          displayName: "Invented other name",
          confirmationCode: second.structuredContent.confirmationCode,
        })
      ).error?.code,
    ).toBe(-32602);
    // The student's own My account still has the name from the confirmed call.
    await studentPage.goto(`${origin}/account`);
    await expect(
      studentPage.getByText("Invented student").first(),
    ).toBeVisible();
    await expect(studentPage.getByText("Invented other name")).toHaveCount(0);
  } finally {
    await agent.dispose();
    await other.close();
    await running?.close();
    await pool?.end();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
