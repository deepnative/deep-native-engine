import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { catalogStore } from "../../src/catalog.ts";
import { LEARNING_WORKSPACE_CONTENT } from "../../src/learning-workspace-pack.ts";
import { learningWorkspacePublicationStore } from "../../src/learning-workspace-publication.ts";
import { start } from "../../src/runtime.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #939 MCPNOTE-01/02/04: a student's agent starts a learning notebook, saves
// writing into it with the revision it read, is refused a save from an older
// copy, and deletes the notebook in two calls. The student sees each step on
// their Saved notebooks pages. The journey has its own database. Everything
// here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L372] MCPNOTE-01 MCPNOTE-02 MCPNOTE-04 a student's agent starts a learning notebook, saves writing, is refused a save from an older copy, and deletes the notebook in two calls, at 375px wide", async ({
  page,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-notebooks-"));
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
    // The notebook's course is published, as a student finds it.
    const auth = authorizationStore(pool),
      catalog = catalogStore(pool),
      staff = async (role: "editor" | "reviewer") => {
        const token = randomBytes(32).toString("hex");
        await auth.provisionStaff(
          token,
          role,
          new Date(Date.now() + 3_600_000),
        );
        return token;
      },
      editor = await staff("editor"),
      reviewer = await staff("reviewer"),
      course = LEARNING_WORKSPACE_CONTENT.id;
    expect(
      (await learningWorkspacePublicationStore(pool).import(editor)).kind,
    ).toBe("imported");
    expect(await catalog.submit(editor, course, 1)).toBe(true);
    expect(await catalog.approve(reviewer, course, 1, true)).toBe(true);
    expect(await catalog.publish(editor, course, 1)).toBe(true);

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

    // The create-key box names notebooks; a key that only reads can list
    // them and has no tool that starts, saves or deletes one.
    await page.goto(`${origin}/account/agent-keys`);
    await expect(
      page.getByText(/start, save or delete a learning notebook/),
    ).toBeVisible();
    const reader = await createKey("Invented reader", false);
    const reading = await toolNames(reader);
    expect(reading).toEqual(
      expect.arrayContaining([
        "list_notebooks",
        "get_notebook",
        "get_notebook_history",
      ]),
    );
    for (const tool of [
      "create_notebook",
      "save_notebook",
      "record_feedback_decision",
      "delete_notebook",
    ])
      expect(reading).not.toContain(tool);
    expect(
      (await call(reader, "list_notebooks")).result.structuredContent,
    ).toEqual({ notebooks: [], nextCursor: null });

    // MCPNOTE-01: the agent starts the everyday notebook in one call, and
    // the student finds it on Saved notebooks.
    const key = await createKey("Invented phone", true);
    await page.goto(`${origin}/learn/notebooks`);
    await expect(
      page.getByText("No saved notebooks on this page."),
    ).toBeVisible();
    const started = (await call(key, "create_notebook", { route: "everyday" }))
      .result;
    expect(started.isError).toBeUndefined();
    expect(started.structuredContent).toMatchObject({
      changed: true,
      revision: 1,
    });
    const notebookId = started.structuredContent.notebookId as string;
    await page.reload();
    await expect(
      page.getByRole("link", { name: "everyday notebook" }),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPNOTE-02: the agent reads the notebook and saves writing with the
    // revision it read; the student reads the writing on their saved copy.
    const read = (await call(reader, "get_notebook", { notebookId })).result
      .structuredContent.notebook as {
      revision: number;
      decisionSequence: number;
      state: { lessons: { work: string }[] };
    };
    const state = structuredClone(read.state);
    state.lessons[0]!.work = "Invented writing from my agent";
    const saving = {
      notebookId,
      expectedRevision: read.revision,
      basedOnDecisionSequence: read.decisionSequence,
      state,
    };
    const saved = (await call(key, "save_notebook", saving)).result;
    expect(saved.isError).toBeUndefined();
    expect(saved.structuredContent).toMatchObject({ changed: true });
    await page.goto(`${origin}/learn/notebooks/${notebookId}`);
    await expect(
      page.getByText("Invented writing from my agent", { exact: true }),
    ).toBeVisible();
    // A save from the older copy is refused, and the writing stays.
    state.lessons[0]!.work = "Invented writing from an old copy";
    const stale = (await call(key, "save_notebook", { ...saving, state }))
      .result;
    expect(stale.isError).toBe(true);
    expect(stale.content[0]!.text).toContain("changed since it was read");
    await page.reload();
    await expect(
      page.getByText("Invented writing from my agent", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Invented writing from an old copy"),
    ).toHaveCount(0);
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPNOTE-04: deleting takes two calls. The first changes nothing and
    // says what will be erased; the second erases the notebook.
    const deleting = (await call(key, "delete_notebook", { notebookId }))
      .result;
    expect(deleting.structuredContent).toMatchObject({ changed: false });
    expect(deleting.content[0]!.text).toContain("erase");
    await page.reload();
    await expect(
      page.getByText("Invented writing from my agent", { exact: true }),
    ).toBeVisible();
    const deleted = (
      await call(key, "delete_notebook", {
        notebookId,
        confirmationCode: deleting.structuredContent.confirmationCode,
      })
    ).result;
    expect(deleted.isError).toBeUndefined();
    await page.reload();
    await expect(page.getByText("Invented writing from my agent")).toHaveCount(
      0,
    );
    // The agent can't save into the deleted notebook.
    expect(
      (
        await call(key, "save_notebook", {
          ...saving,
          expectedRevision: deleted.structuredContent.revision,
        })
      ).result.isError,
    ).toBe(true);

    // Agent access lists what the agent did, newest first, with the key's
    // name.
    await page.goto(`${origin}/account/agent-keys`);
    for (const line of [
      "Start a notebook, with key “Invented phone”. Done.",
      "Save a notebook, with key “Invented phone”. Done.",
      "Save a notebook, with key “Invented phone”. Refused; nothing changed.",
      "Delete a notebook, with key “Invented phone”. Done.",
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
