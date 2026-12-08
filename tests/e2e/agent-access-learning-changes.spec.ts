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

// #969 MCPLEARNW-01 MCPLEARNW-02 MCPLEARNW-04 MCPLEARNW-05 MCPLEARNW-06
// MCPLEARNW-08: a student's agent, with a key that can make changes, does what
// the student's older learning pages do, and the student sees each result on
// its page and in Agent access. The journey has its own database. Everything
// here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const LESSON = "SYN-981",
  ASSIGNMENT = "SYN-982",
  TITLE = "Invented lesson on checking a claim",
  TEXT =
    "Compare only invented examples. Check every claim against this exact source.";

test("[L381] MCPLEARNW-01 MCPLEARNW-02 MCPLEARNW-04 MCPLEARNW-05 MCPLEARNW-06 MCPLEARNW-08 a student's agent completes a lesson, saves a practice note, submits an assignment attempt, and keeps a milestone and a career record, and the student sees each on its page, at 375px wide", async ({
  page,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-learning-w-"));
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
    const done = async (key: string, tool: string, args = {}) => {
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
    for (const draft of [
      lesson,
      {
        ...lesson,
        id: ASSIGNMENT,
        kind: "assignment" as const,
        title: "Invented private assignment",
        body: "An invented brief",
      },
    ]) {
      expect(await catalog.createDraft(editor, draft)).toBe(true);
      expect(await catalog.submit(editor, draft.id, 1)).toBe(true);
      expect(await catalog.approve(reviewer, draft.id, 1, true)).toBe(true);
      expect(await catalog.publish(editor, draft.id, 1)).toBe(true);
    }

    /** Both calls of a tool that takes two; the first changes nothing. */
    const confirmed = async (
      key: string,
      tool: string,
      args: Record<string, unknown> = {},
    ) => {
      const first = await done(key, tool, args);
      expect(first.changed, tool).toBe(false);
      const second = await done(key, tool, {
        ...args,
        confirmationCode: first.confirmationCode,
      });
      expect(second.changed, tool).toBe(true);
      return { willChange: first.willChange, ...second };
    };
    const createKey = async (label: string, canChange: boolean) => {
      await page.goto(`${origin}/account/agent-keys`);
      await page
        .getByLabel("Name, so you can tell your keys apart")
        .fill(label);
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
    const main = page.locator("main");
    const at = { contentId: LESSON, version: 1 };
    const sample = { inventedOnly: "yes" };

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin);
    await page.getByLabel("Display name").fill("Invented learning student");
    await page.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(page, "everyday");
    await page.getByRole("button", { name: "Start my learning path" }).click();
    await page.goto(`${origin}/account/agent-keys`);
    await expect(
      page.getByText(/do what your older learning pages do/),
    ).toBeVisible();
    const reader = await createKey("Invented reader", false);
    const key = await createKey("Invented helper", true);

    // MCPLEARNW-08: a key without changes has none of these tools.
    const listed = (
      await (
        await agent.post(`${origin}/mcp`, {
          headers: { Authorization: `Bearer ${reader}` },
          data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
        })
      ).json()
    ).result.tools as { name: string }[];
    expect(listed.map((t) => t.name)).not.toContain("open_lesson");
    expect(await call(reader, "open_lesson", at)).toBeUndefined();

    // MCPLEARNW-01: open, start, and complete in two calls.
    expect((await call(key, "start_lesson", at)).isError).toBe(true);
    await done(key, "open_lesson", at);
    await done(key, "start_lesson", at);
    const first = await done(key, "complete_lesson", at);
    expect(first.changed).toBe(false);
    expect(first.willChange.confirms).toContain("can't be unmarked");
    expect(
      (await done(key, "get_learning_progress")).lessons[0].selfAssessedAt,
    ).toBeNull();
    await done(key, "complete_lesson", {
      ...at,
      confirmationCode: first.confirmationCode,
    });
    await done(key, "save_lesson_usefulness", {
      ...at,
      choice: "helpful",
      expectedRevision: 0,
    });
    await page.goto(`${origin}/progress`);
    await expect(main).toContainText(TITLE);
    expect(
      (await done(key, "get_learning_progress")).lessons[0].selfAssessedAt,
    ).not.toBeNull();
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPLEARNW-02: the one private note, as Private practice shows it.
    await confirmed(key, "save_practice_note", {
      ...at,
      text: "Invented private note about checking",
      ...sample,
    });
    await page.goto(`${origin}/practice`);
    await expect(main).toContainText("Invented private note about checking");
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPLEARNW-04: choose, start, save, and submit in two calls.
    await done(key, "choose_assignment", { contentId: ASSIGNMENT, version: 1 });
    const { attemptId } = await done(key, "start_assignment_attempt");
    const answer = "Invented private answer of more than twenty characters.";
    await done(key, "save_assignment_draft", {
      attemptId,
      revision: 1,
      text: answer,
      ...sample,
    });
    const stale = await call(key, "save_assignment_draft", {
      attemptId,
      revision: 1,
      text: "Invented stale answer",
      ...sample,
    });
    expect(stale.isError).toBe(true);
    const submitted = await confirmed(key, "submit_assignment_attempt", {
      attemptId,
      revision: 2,
    });
    expect(submitted.willChange.confirms).toContain("no reviewer");
    await page.goto(`${origin}/assignments/attempts/${attemptId}`);
    await expect(main).toContainText(answer);
    await expect(main).not.toContainText("Invented stale answer");
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPLEARNW-05: a milestone, as Milestones shows it.
    const { milestoneId } = await done(key, "create_milestone", {
      goalTitle: "Invented private goal",
      milestoneTitle: "Invented private milestone",
      nextAction: "Compare the next example",
      ...sample,
    });
    await page.goto(`${origin}/milestones`);
    await expect(
      page.getByRole("heading", { name: "Invented private milestone" }),
    ).toBeVisible();
    await confirmed(key, "delete_milestone", { milestoneId, version: 1 });
    await page.goto(`${origin}/milestones`);
    await expect(main).toContainText("No milestones yet");

    // MCPLEARNW-06: career planning turned on, with one record.
    await done(key, "turn_on_career_planning");
    await done(key, "add_career_record", {
      kind: "career",
      title: "Invented career plan",
      nextAction: "Compare invented paths",
      ...sample,
    });
    await page.goto(`${origin}/career`);
    await expect(main).toContainText("Invented career plan");
    expect(await noSidewaysScroll(page)).toBe(true);

    // AC6: the student sees every change the agent made, and by which key.
    await page.goto(`${origin}/account/agent-keys`);
    for (const title of [
      "Open a lesson",
      "Mark a lesson complete",
      "Save a private practice note",
      "Choose an assignment",
      "Submit an assignment attempt",
      "Save a private milestone",
      "Delete a private milestone",
      "Turn on career planning",
      "Save a career planning record",
    ])
      await expect(main).toContainText(
        `${title}, with key “Invented helper”. Done.`,
      );
    await expect(main).toContainText(
      "Save an assignment draft, with key “Invented helper”. Refused; nothing changed.",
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
