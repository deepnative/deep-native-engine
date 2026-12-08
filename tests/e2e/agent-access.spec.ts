import { test, expect, request, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../../src/runtime.ts";
import { COOKIE } from "../../src/session.ts";
import { store } from "../../src/store.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #916 MCP-01..08: a student creates an agent key on My account, an agent
// reads the student's own account with it through MCP, and the student
// revokes it. Everything here is invented.
const pool = testPool(),
  members = store(pool);
test.afterAll(async () => pool.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L363] MCP-01..08 a student creates an agent key, an agent reads only that student's account with it, and revoking stops it, at 375px wide", async ({
  page,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-access-"));
  let running: Awaited<ReturnType<typeof start>> | undefined;
  let owner: string | undefined;
  // The agent is not the browser: it has no cookie, only the key.
  const agent = await request.newContext();
  try {
    running = await start({
      ...process.env,
      DNE_DATABASE_URL: process.env.DNE_TEST_DATABASE_URL,
      DNE_APP_MODE: "test",
      DNE_PORT: "0",
      DNE_PRIVATE_STORAGE_ROOT: storage,
      DNE_MCP: "enabled",
    });
    const origin = running.origin;
    const mcp = (key: string | null, body: unknown) =>
      agent.post(`${origin}/mcp`, {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        data: body,
      });
    const call = (name: string, args: Record<string, unknown> = {}) => ({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin);
    await page.getByLabel("Display name").fill("Invented agent owner");
    await page.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(page, "everyday");
    await page.getByRole("button", { name: "Start my learning path" }).click();
    const token = (await page.context().cookies()).find(
      (c) => c.name === COOKIE,
    )!.value;
    const session = await members.session(token);
    if (session.kind !== "active") throw Error("Invented member unavailable");
    owner = session.learner.id;

    // MCP-07: My account links to Agent access; the page says what a key can
    // and can't do, and starts with none.
    await page.goto(`${origin}/account`);
    await page.getByRole("link", { name: "Agent access", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/account/agent-keys`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Agent access" }),
    ).toBeVisible();
    await expect(
      page.getByText("A key only reads unless you tick the box"),
    ).toBeVisible();
    await expect(page.getByText("You have no working keys.")).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCP-07: an empty name creates nothing; a named key is shown once.
    await page.getByLabel("Name, so you can tell your keys apart").fill("   ");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert")).toContainText("No key was created.");
    await page
      .getByLabel("Name, so you can tell your keys apart")
      .fill("Invented laptop");
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Copy your new key now" }),
    ).toBeVisible();
    const key = (await page.locator("code").first().textContent())!;
    expect(key).toMatch(/^dne_agent_[a-f0-9]{64}$/);
    await expect(
      page.getByText(`${origin}/mcp`, { exact: true }),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    // Opening the page again never shows the key.
    await page.goto(`${origin}/account/agent-keys`);
    await expect(page.locator("body")).not.toContainText(key);
    await expect(
      page.getByText("Invented laptop", { exact: true }),
    ).toBeVisible();

    // MCP-02: without the key, or with the key as a cookie, nothing answers.
    // #954 MCPHOST-03: without a key the endpoint answers 401 and nothing else.
    expect((await mcp(null, call("whoami"))).status()).toBe(401);
    expect((await mcp(`${key}0`, call("whoami"))).status()).toBe(401);
    const asCookie = await agent.get(`${origin}/account`, {
      headers: { Cookie: `${COOKIE}=${key.slice("dne_agent_".length)}` },
      maxRedirects: 0,
    });
    expect(await asCookie.text()).not.toContain("Invented agent owner");

    // MCP-01/04/08: the agent lists read-only student tools and reads the
    // key owner's own account.
    const listed = await mcp(key, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect(listed.status()).toBe(200);
    const tools = (await listed.json()).result.tools as {
      name: string;
      annotations: { readOnlyHint: boolean };
    }[];
    expect(tools.map((t) => t.name)).toEqual([
      "whoami",
      "get_billing_details",
      "get_coaching_hours",
      "list_invoices",
      "get_invoice",
      "get_invoice_pdf",
      "list_courses",
      "get_course_offer",
      "export_my_records",
      "list_support_requests",
      "get_support_request",
      "list_notebooks",
      "get_notebook",
      "get_notebook_history",
      "get_sharing",
      "list_staff_access",
      "list_record_download_permissions",
      "list_evidence",
      "export_evidence",
      "get_evidence_file",
      "list_circles",
      "get_circle_sharing_choice",
      "list_circle_questions",
      "get_circle_thread",
      "list_my_circle_posts",
      "list_my_circle_reports",
      "get_my_circle_report",
      "get_my_circle_post_decision",
      "list_my_circle_appeals",
      "list_events",
      "get_event",
      "list_event_registrations",
      "get_event_registration",
      "list_my_contributions",
      "get_my_contribution",
      "list_shared_contributions",
      "get_shared_contribution",
      "list_workflows",
      "get_workflow",
      "list_my_workflow_notes",
      "get_learning_progress",
      "search_library",
      "get_library_item",
      "list_practice_notes",
      "list_practice_sessions",
      "get_practice_session",
      "list_assignment_attempts",
      "get_assignment_attempt",
      "list_assignment_readiness",
      "list_milestones",
      "get_career_plan",
      "list_ai_simulations",
    ]);
    expect(tools.every((t) => t.annotations.readOnlyHint)).toBe(true);
    const who = (await (await mcp(key, call("whoami"))).json()).result;
    expect(who.structuredContent).toMatchObject({
      studentReference: owner,
      displayName: "Invented agent owner",
    });
    // MCP-04: no tool takes another student's reference or acts as staff.
    const other = (
      await (await mcp(key, call("list_invoices", { ownerId: owner }))).json()
    ).result;
    expect(other.isError).toBe(true);
    const admin = await (await mcp(key, call("record_payment"))).json();
    expect(admin.error.code).toBe(-32602);

    // MCP-07: the page shows the key was used; revoking, by keyboard, stops it.
    await page.reload();
    await expect(page.getByText("Last used")).toBeVisible();
    await page.getByRole("button", { name: "Revoke Invented laptop" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${origin}/account/agent-keys`);
    await expect(page.getByText("You have no working keys.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ended" })).toBeVisible();
    await expect(page.getByText("You revoked it on")).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    expect((await mcp(key, call("whoami"))).status()).toBe(401);
  } finally {
    await agent.dispose();
    if (owner) await members.remove(owner).catch(() => undefined);
    await running?.close();
    await rm(storage, { recursive: true, force: true });
  }
});
