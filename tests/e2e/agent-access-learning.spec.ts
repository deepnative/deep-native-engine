import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { catalogStore, type DraftContent } from "../../src/catalog.ts";
import { start } from "../../src/runtime.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #967 MCPLEARN-01 MCPLEARN-02 MCPLEARN-05: a student's agent reads what the
// student's older learning pages show: the library, a lesson the student has
// opened, private activity and milestones. The journey has its own database.
// Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const LESSON = "SYN-967",
  TITLE = "Invented lesson on checking a claim",
  TEXT =
    "Compare only invented examples. Check every claim against this exact source.";

test("[L380] MCPLEARN-01 MCPLEARN-02 MCPLEARN-05 a student's agent reads the library, a lesson only after the student opened it, private activity and milestones as the student's pages show them, at 375px wide", async ({
  page,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-learning-"));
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
    });
    const origin = running.origin;
    const call = async (
      key: string,
      tool: string,
      args: Record<string, unknown> = {},
    ) =>
      (
        await (
          await agent.post(`${origin}/mcp`, {
            headers: { Authorization: `Bearer ${key}` },
            data: {
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: tool, arguments: args },
            },
          })
        ).json()
      ).result;
    const read = async (key: string, tool: string, args = {}) => {
      const result = await call(key, tool, args);
      expect(result.isError, `${tool}: ${result.content[0].text}`).toBe(
        undefined,
      );
      return result.structuredContent;
    };

    // An invented editor and reviewer publish one invented lesson.
    pool = new Pool({ connectionString: url.href });
    const catalog = catalogStore(pool),
      auth = authorizationStore(pool),
      editor = randomBytes(32).toString("hex"),
      reviewer = randomBytes(32).toString("hex"),
      until = new Date(Date.now() + 86_400_000);
    await auth.provisionStaff(editor, "editor", until);
    await auth.provisionStaff(reviewer, "reviewer", until);
    const lesson: DraftContent = {
      id: LESSON,
      version: 1,
      kind: "lesson",
      origin: "curated",
      title: TITLE,
      body: TEXT,
      owner: "Invented editor",
      sources: "Original invented work",
      rights: "Owned invented work",
      goals: [],
      backgrounds: [],
      domains: [],
      prerequisites: "None",
      rubric: null,
      rubricVersion: null,
    };
    expect(await catalog.createDraft(editor, lesson)).toBe(true);
    expect(await catalog.submit(editor, LESSON, 1)).toBe(true);
    expect(await catalog.approve(reviewer, LESSON, 1, true)).toBe(true);
    expect(await catalog.publish(editor, LESSON, 1)).toBe(true);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin);
    await page.getByLabel("Display name").fill("Invented learning student");
    await page.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(page, "everyday");
    await page.getByRole("button", { name: "Start my learning path" }).click();
    await page.goto(`${origin}/account/agent-keys`);
    await page
      .getByLabel("Name, so you can tell your keys apart")
      .fill("Invented laptop");
    await page.keyboard.press("Enter");
    const key = (await page.locator("code").first().textContent())!;
    expect(key).toMatch(/^dne_agent_[a-f0-9]{64}$/);

    // MCPLEARN-02: the library lists the lesson, as the Library page does.
    const found = await read(key, "search_library", { q: "checking" });
    expect(found.items).toMatchObject([
      { contentId: LESSON, version: 1, title: TITLE, opened: false },
    ]);
    await page.goto(`${origin}/library?q=checking`);
    await expect(page.locator("main")).toContainText(TITLE);

    // The agent reading does not open the lesson for the student.
    const early = await call(key, "get_library_item", { contentId: LESSON });
    expect(early.isError).toBe(true);
    expect(early.content[0].text).toContain("haven't opened this version yet");
    expect(early.content[0].text).not.toContain("Compare only invented");
    expect((await read(key, "get_learning_progress")).lessons).toEqual([]);

    // The student opens it; now the agent reads the text the page shows.
    await page.goto(`${origin}/library/${LESSON}`);
    await expect(page.locator("main")).toContainText(TEXT);
    expect(await noSidewaysScroll(page)).toBe(true);
    const item = await read(key, "get_library_item", { contentId: LESSON });
    expect(item).toMatchObject({
      contentId: LESSON,
      title: TITLE,
      text: TEXT,
      sources: "Original invented work",
    });

    // MCPLEARN-01: private activity now records the opened lesson.
    const progress = await read(key, "get_learning_progress");
    expect(progress.lessons).toMatchObject([
      { contentId: LESSON, contentVersion: 1 },
    ]);
    expect(
      (await read(key, "search_library", { q: "checking" })).items[0].opened,
    ).toBe(true);

    // MCPLEARN-05: a milestone the student saves is what the agent reads.
    await page.goto(`${origin}/milestones`);
    const form = page.locator('form[action="/milestones"]');
    await form
      .getByLabel("Learning or project goal")
      .fill("Invented private goal");
    await form
      .getByLabel("Practical milestone")
      .fill("Invented private milestone");
    await form
      .getByLabel("Evidence note (sample information only)")
      .fill("I checked the invented source details.");
    await form.getByLabel("Next action").fill("Compare the next example");
    await form.getByLabel(/I used only invented or sample information/).check();
    await form.getByRole("button", { name: "Save private milestone" }).click();
    await expect(
      page.getByRole("heading", { name: "Invented private milestone" }),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    expect((await read(key, "list_milestones")).milestones).toMatchObject([
      {
        goalTitle: "Invented private goal",
        milestoneTitle: "Invented private milestone",
        selfReportedComplete: false,
      },
    ]);

    // Reading left nothing in the student's list of agent changes.
    await page.goto(`${origin}/account/agent-keys`);
    await expect(page.locator("main")).not.toContainText(
      "with key “Invented laptop”",
    );
    expect(await noSidewaysScroll(page)).toBe(true);
  } finally {
    await agent.dispose();
    await pool?.end();
    await running?.close();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
