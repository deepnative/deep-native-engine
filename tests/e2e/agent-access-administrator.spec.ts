import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { PROGRAM_PATH } from "../../src/program-values.ts";
import { start } from "../../src/runtime.ts";
import { COOKIE } from "../../src/session.ts";
import { hash } from "../../src/store.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #920 MCPADM-01..06: an administrator allows one of their own agent keys to
// use the administrator read tools, an agent reads the Students page with
// it, and ending administration stops it. The journey has its own database,
// so its Change history entries and its administrator are nobody else's.
// Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L364] MCPADM-01..04 MCPADM-06 an administrator allows their agent key from the browser, the agent reads Students with it, and End administration stops it, at 375px wide", async ({
  page,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-admin-"));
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
      DNE_LOCAL_STAFF_ENTRY: "enabled",
    });
    pool = new Pool({ connectionString: url.href });
    const origin = running.origin;
    const mcp = (key: string, body: unknown) =>
      agent.post(`${origin}/mcp`, {
        headers: { Authorization: `Bearer ${key}` },
        data: body,
      });
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const call = (tool: string, args: Record<string, unknown> = {}) => ({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: tool, arguments: args },
    });
    const toolNames = async (key: string) =>
      ((await (await mcp(key, list)).json()).result.tools as { name: string }[])
        .map((t) => t.name)
        .filter((tool) => tool.startsWith("admin_"));

    // MCPADM-06: the terms say where an administrator's agent sends records.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${origin}/terms`);
    await expect(
      page.getByText(
        "An administrator may use an AI agent to read student records here.",
      ),
    ).toBeVisible();

    // An invented member, whose invented verified email holds the Admin role.
    await page.goto(origin);
    await page.getByLabel("Display name").fill("Invented key owner");
    await page.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(page, "everyday");
    await page.getByRole("button", { name: "Start my learning path" }).click();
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

    // A key made before administration is a student key.
    await page.goto(`${origin}/account/agent-keys`);
    await page
      .getByLabel("Name, so you can tell your keys apart")
      .fill("Invented laptop");
    await page.keyboard.press("Enter");
    const key = (await page.locator("code").first().textContent())!;
    expect(key).toMatch(/^dne_agent_[a-f0-9]{64}$/);
    await page.goto(`${origin}/account/agent-keys`);
    await expect(page.getByText("Administrator tools")).toHaveCount(0);
    expect(await toolNames(key)).toEqual([]);

    // MCPADM-01: administration open in the browser changes nothing for the key.
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "Enter administration" }).click();
    await expect(page).toHaveURL(`${origin}/operator`);
    expect(await toolNames(key)).toEqual([]);
    const refused = await (await mcp(key, call("admin_list_students"))).json();
    expect(refused.error.code).toBe(-32602);

    // MCPADM-02: Administration links to Agent access, which now offers it,
    // says when it ends and links the terms. Allowed by keyboard.
    await page.goto(`${origin}/admin`);
    await page.getByRole("link", { name: "Agent access", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/account/agent-keys`);
    await expect(
      page.getByRole("heading", { name: "Administrator tools" }),
    ).toBeVisible();
    await expect(
      page.getByText("can read every student's records"),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Terms and privacy" }).first(),
    ).toHaveAttribute("href", "/terms");
    expect(await noSidewaysScroll(page)).toBe(true);
    await page
      .getByRole("button", {
        name: /^Allow administrator tools for Invented laptop until/,
      })
      .focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${origin}/account/agent-keys`);
    await expect(
      page.getByText("Administrator tools are allowed until"),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);

    // The agent now lists the fifteen read tools and the tool that ends
    // them, and reads the Students page.
    expect(await toolNames(key)).toEqual([
      "admin_list_students",
      "admin_get_student_coaching",
      "admin_list_billing_periods",
      "admin_list_invoices",
      "admin_get_invoice",
      "admin_get_invoice_pdf",
      "admin_list_roles",
      "admin_get_student_coaches",
      "admin_get_coaching_by_month",
      "admin_list_changes",
      "admin_list_support_inbox",
      "admin_list_my_support_requests",
      "admin_get_support_request",
      "admin_get_support_assignment_history",
      "admin_download_member_records",
      "admin_get_invoice_reconciliation",
      "admin_get_course_agreements",
      "admin_get_staff_capacity",
      "admin_get_delivery_cost",
      "admin_get_metrics",
      "admin_get_diagnostics",
      "admin_look_up_email",
      "admin_end_administrator_tools",
    ]);
    const students = (
      await (await mcp(key, call("admin_list_students"))).json()
    ).result;
    expect(students.isError).toBeUndefined();
    expect(
      (students.structuredContent.students as { displayName: string }[]).map(
        (s) => s.displayName,
      ),
    ).toContain("Invented key owner");
    // #943 MCPREAD-01/02: the same key reads this student's coaches, and
    // the course on offer as a student.
    const owner = (
      students.structuredContent.students as {
        displayName: string;
        studentReference: string;
      }[]
    ).find((s) => s.displayName === "Invented key owner")!;
    const coaches = (
      await (
        await mcp(
          key,
          call("admin_get_student_coaches", {
            studentReference: owner.studentReference,
          }),
        )
      ).json()
    ).result;
    expect(coaches.isError).toBeUndefined();
    expect(coaches.structuredContent.studentReference).toBe(
      owner.studentReference,
    );
    const offer = (await (await mcp(key, call("get_course_offer"))).json())
      .result;
    expect(offer.structuredContent.course).toBe("Applied AI foundations");
    // As the page: whether enrolment is open, never how many are enrolled.
    expect(offer.structuredContent.placesLeft).toBeUndefined();
    await page.goto(`${origin}${PROGRAM_PATH}`);
    await expect(
      page.getByRole("heading", { name: "Applied AI foundations" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        `Enrollment: ${String(offer.structuredContent.availability).replaceAll("_", " ")}`,
      ),
    ).toBeVisible();
    // Still nothing that changes anything.
    const write = await (await mcp(key, call("record_payment"))).json();
    expect(write.error.code).toBe(-32602);

    // AC5: Change history says who allowed a key and until when.
    await page.goto(`${origin}/operator/changes`);
    await expect(
      page.getByText(
        "Invented key owner allowed one of their agent keys to use administrator tools, until",
      ),
    ).toBeVisible();

    // MCPADM-03: End now, then allow again, then End administration.
    await page.goto(`${origin}/account/agent-keys`);
    await page
      .getByRole("button", {
        name: "End administrator tools for Invented laptop",
      })
      .click();
    await expect(
      page.getByRole("button", {
        name: /^Allow administrator tools for Invented laptop until/,
      }),
    ).toBeVisible();
    expect(await toolNames(key)).toEqual([]);
    await page
      .getByRole("button", {
        name: /^Allow administrator tools for Invented laptop until/,
      })
      .click();
    expect(await toolNames(key)).toHaveLength(23);

    // #949 MCPEND-01: the agent ends its own administrator tools. The
    // browser's administration stays open and offers to allow the key again.
    const ended = (
      await (await mcp(key, call("admin_end_administrator_tools"))).json()
    ).result;
    expect(ended.structuredContent).toEqual({ ended: true });
    expect(await toolNames(key)).toEqual([]);
    const gone = await (
      await mcp(key, call("admin_end_administrator_tools"))
    ).json();
    expect(gone.error.code).toBe(-32602);
    await page.goto(`${origin}/admin`);
    await expect(
      page.getByText("You are in an administrator session"),
    ).toBeVisible();
    await page.goto(`${origin}/account/agent-keys`);
    await expect(
      page.getByText("Administrator tools are allowed until"),
    ).toHaveCount(0);
    expect(await noSidewaysScroll(page)).toBe(true);
    await page
      .getByRole("button", {
        name: /^Allow administrator tools for Invented laptop until/,
      })
      .click();
    expect(await toolNames(key)).toHaveLength(23);
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "End administration" }).click();
    await expect(page).toHaveURL(`${origin}/admin`);
    expect(await toolNames(key)).toEqual([]);
    const after = await (await mcp(key, call("admin_list_students"))).json();
    expect(after.error.code).toBe(-32602);
    const afterCoaches = await (
      await mcp(
        key,
        call("admin_get_student_coaches", {
          studentReference: owner.studentReference,
        }),
      )
    ).json();
    expect(afterCoaches.error.code).toBe(-32602);
    // The key is still the owner's student key.
    const who = (await (await mcp(key, call("whoami"))).json()).result;
    expect(who.structuredContent.displayName).toBe("Invented key owner");
    // Agent access no longer offers administrator tools in this browser.
    await page.goto(`${origin}/account/agent-keys`);
    await expect(
      page.getByRole("heading", { name: "Administrator tools" }),
    ).toHaveCount(0);
  } finally {
    await agent.dispose();
    await running?.close();
    await pool?.end();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
