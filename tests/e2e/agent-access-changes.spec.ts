import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { start } from "../../src/runtime.ts";
import { COOKIE } from "../../src/session.ts";
import { simpleInvoiceStore } from "../../src/simple-invoice-store.ts";
import { store } from "../../src/store.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #929 MCPWRITE-01..05: a student makes one read-only key and one that can
// make changes; an agent with the second saves billing details and hours and
// requests the invoice in two calls; the student sees each change on their
// own pages and on Agent access, and revoking stops it. The journey has its
// own database, with billing periods as at release. Everything is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const PERIOD = "2026-11-01";

test("[L368] MCPWRITE-01..05 a student makes an agent key that can make changes; the agent saves billing details and hours and requests the invoice in two calls; the student sees it all and revokes the key, at 375px wide", async ({
  page,
}, info) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-changes-"));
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
      DNE_INVOICE_MODE: "sample",
    });
    pool = new Pool({ connectionString: url.href });
    const origin = running.origin;
    const mcp = (key: string, body: unknown) =>
      agent.post(`${origin}/mcp`, {
        headers: { Authorization: `Bearer ${key}` },
        data: body,
      });
    const names = async (key: string) =>
      (
        (
          await (
            await mcp(key, { jsonrpc: "2.0", id: 1, method: "tools/list" })
          ).json()
        ).result.tools as { name: string }[]
      ).map((t) => t.name);
    const call = async (
      key: string,
      tool: string,
      args: Record<string, unknown> = {},
    ) =>
      (await (
        await mcp(key, {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: tool, arguments: args },
        })
      ).json()) as {
        error?: { code: number };
        result?: {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        };
      };
    const createKey = async (label: string, canChange: boolean) => {
      await page.goto(`${origin}/account/agent-keys`);
      await page
        .getByLabel("Name, so you can tell your keys apart")
        .fill(label);
      if (canChange) {
        // The box is reached and ticked by keyboard.
        const box = page.getByRole("checkbox", {
          name: /This key can also make changes/,
        });
        await expect(box).not.toBeChecked();
        await box.focus();
        await page.keyboard.press("Space");
        await expect(box).toBeChecked();
      }
      await page
        .getByRole("button", { name: "Create a key for 30 days" })
        .focus();
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("heading", { name: "Copy your new key now" }),
      ).toBeVisible();
      const key = (await page.locator("code").first().textContent())!;
      expect(key).toMatch(/^dne_agent_[a-f0-9]{64}$/);
      return key;
    };

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin);
    await page.getByLabel("Display name").fill("Invented hours owner");
    await page.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(page, "everyday");
    await page.getByRole("button", { name: "Start my learning path" }).click();
    const token = (await page.context().cookies()).find(
      (c) => c.name === COOKIE,
    )!.value;
    const session = await store(pool).session(token);
    if (session.kind !== "active") throw Error("Invented member unavailable");
    // An administrator set this student's hourly rate.
    const admin = randomBytes(32).toString("hex");
    await authorizationStore(pool).provisionStaff(
      admin,
      "platform_admin",
      new Date(Date.now() + 3_600_000),
    );
    const rate = await simpleInvoiceStore(pool, {
      sample: true,
      issuer: "Invented coaching issuer",
      instructions: "Sample only; do not pay.",
    }).setCoachingRate(admin, {
      ownerId: session.learner.id,
      effectiveMonth: "2026-11",
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    });
    expect(rate.kind).toBe("ready");

    // MCPWRITE-01: a key is read-only unless the box is ticked.
    await page.goto(`${origin}/account/agent-keys`);
    await expect(
      page.getByText("A key only reads unless you tick the box"),
    ).toBeVisible();
    const reader = await createKey("Invented reader", false);
    await expect(page.getByText("can read your account until")).toBeVisible();
    expect(await names(reader)).toHaveLength(52);
    const refused = await call(reader, "save_coaching_hours", {
      period: PERIOD,
      hours: 9,
    });
    expect(refused.error?.code).toBe(-32602);

    const helper = await createKey("Invented helper", true);
    await expect(
      page.getByText("can read and change your account until"),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.goto(`${origin}/account/agent-keys`);
    const keys = page.getByRole("region", { name: "Working keys" });
    await expect(
      keys.getByRole("listitem").filter({ hasText: "Invented reader" }),
    ).toContainText("Read only.");
    await expect(
      keys.getByRole("listitem").filter({ hasText: "Invented helper" }),
    ).toContainText("Can make changes.");
    const tools = await names(helper);
    expect(tools).toHaveLength(135);
    expect(tools.slice(52)).toEqual([
      "save_billing_details",
      "save_coaching_hours",
      "request_invoice",
      "recall_invoice_request",
      "accept_course_proposal",
      "cancel_future_billing",
      "enrol_in_course",
      "withdraw_from_course",
      "send_support_request",
      "withdraw_support_request",
      "create_notebook",
      "save_notebook",
      "record_feedback_decision",
      "delete_notebook",
      "update_profile",
      "allow_record_downloads",
      "stop_record_downloads",
      "join_circle",
      "leave_circle",
      "enable_circle_sharing",
      "withdraw_circle_sharing",
      "post_circle_question",
      "post_circle_reply",
      "withdraw_circle_post",
      "report_circle_post",
      "request_circle_post_review",
      "withdraw_circle_post_review",
      "register_for_event",
      "withdraw_event_registration",
      "save_contribution_draft",
      "edit_contribution_draft",
      "submit_contribution",
      "withdraw_contribution",
      "share_contribution",
      "unshare_contribution",
      "save_workflow_note",
      "withdraw_workflow_note",
      "open_lesson",
      "start_lesson",
      "complete_lesson",
      "save_lesson_usefulness",
      "withdraw_lesson_usefulness",
      "save_practice_note",
      "withdraw_practice_note",
      "start_practice_session",
      "respond_in_practice_session",
      "request_practice_suggestion",
      "withdraw_practice_session",
      "choose_assignment",
      "start_assignment_attempt",
      "save_assignment_draft",
      "submit_assignment_attempt",
      "revise_assignment_attempt",
      "delete_assignment_attempt",
      "save_assignment_reflection",
      "delete_assignment_reflection",
      "create_milestone",
      "update_milestone",
      "delete_milestone",
      "turn_on_career_planning",
      "turn_off_career_planning",
      "add_career_record",
      "update_career_record",
      "delete_career_record",
      "add_career_draft",
      "update_career_draft",
      "approve_career_draft",
      "revoke_career_draft_approval",
      "delete_career_draft",
      "save_starter_exercise",
      "withdraw_starter_exercise",
      "save_evidence_text",
      "revise_evidence",
      "send_evidence_for_review",
      "stop_evidence_review_access",
      "delete_evidence",
      "permit_ai_simulation",
      "withdraw_ai_simulation_permission",
      "queue_ai_simulation",
      "queue_metered_ai_simulation",
      "run_ai_simulation",
      "copy_provided_example",
      "copy_assignment_submission",
    ]);

    // MCPWRITE-02: the agent saves billing details and draft hours; the
    // student's own pages show them.
    const billing = await call(helper, "save_billing_details", {
      name: "Invented hours owner",
      email: "hours-owner@example.invalid",
      company: "Invented Agent Co",
    });
    expect(billing.result?.structuredContent).toMatchObject({ changed: true });
    await page.goto(`${origin}/account`);
    await expect(page.locator('input[name="company"]')).toHaveValue(
      "Invented Agent Co",
    );
    const saved = await call(helper, "save_coaching_hours", {
      period: PERIOD,
      hours: 3,
    });
    expect(saved.result?.structuredContent).toMatchObject({
      changed: true,
      state: "draft",
    });
    await page.goto(`${origin}/account/coaching?month=${PERIOD}`);
    await expect(page.getByLabel("Hours", { exact: true })).toHaveValue("3");

    // MCPWRITE-03: the first call requests nothing and says what it would.
    const preview = await call(helper, "request_invoice", { period: PERIOD });
    expect(preview.result?.structuredContent).toMatchObject({
      changed: false,
      willChange: { hours: 3, ratePerHourCents: 12000, subtotalCents: 36000 },
    });
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Save draft" }),
    ).toBeVisible();
    // MCPWRITE-04: the read-only key can't use the code; nor can a made-up one.
    const code = preview.result!.structuredContent!.confirmationCode as string;
    expect(
      (
        await call(reader, "request_invoice", {
          period: PERIOD,
          confirmationCode: code,
        })
      ).error?.code,
    ).toBe(-32602);
    expect(
      (
        await call(helper, "request_invoice", {
          period: PERIOD,
          confirmationCode: "0".repeat(32),
        })
      ).result?.isError,
    ).toBe(true);
    const done = await call(helper, "request_invoice", {
      period: PERIOD,
      confirmationCode: code,
    });
    expect(done.result?.structuredContent).toMatchObject({
      changed: true,
      state: "awaiting review",
    });
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Recall request" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(
      0,
    );
    // The code is spent.
    expect(
      (
        await call(helper, "request_invoice", {
          period: PERIOD,
          confirmationCode: code,
        })
      ).result?.isError,
    ).toBe(true);

    // MCPWRITE-02: Agent access lists what the agent changed, newest first.
    await page.goto(`${origin}/account/agent-keys`);
    const changes = page.getByRole("region", {
      name: "Changes your agents made",
    });
    await expect(changes.getByRole("listitem")).toHaveCount(3);
    await expect(changes.getByRole("listitem").first()).toContainText(
      "Request my invoice, with key “Invented helper”. Done.",
    );
    await expect(changes).toContainText("Save my coaching hours");
    await expect(changes).toContainText("Save my billing details");
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.screenshot({
      path: info.outputPath("agent-access-changes.png"),
      fullPage: true,
    });

    // MCPWRITE-05: revoking, by keyboard, stops the key at once.
    await page.getByRole("button", { name: "Revoke Invented helper" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${origin}/account/agent-keys`);
    const stopped = await mcp(helper, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "recall_invoice_request",
        arguments: { period: PERIOD },
      },
    });
    expect(stopped.status()).toBe(401);
    await page.goto(`${origin}/account/coaching?month=${PERIOD}`);
    await expect(
      page.getByRole("button", { name: "Recall request" }),
    ).toBeVisible();
    // The record of changes stays for the student to read.
    await page.goto(`${origin}/account/agent-keys`);
    await expect(changes.getByRole("listitem")).toHaveCount(3);
  } finally {
    await agent.dispose();
    await running?.close();
    await pool?.end();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
