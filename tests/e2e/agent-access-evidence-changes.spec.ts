import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { evidenceStore, fileObjectStorage } from "../../src/evidence.ts";
import { start } from "../../src/runtime.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #971 MCPEVW-01 MCPEVW-02 MCPEVW-03 MCPEVW-04 MCPEVW-06: a student's agent,
// with a key that can make changes, does what Private evidence does, and the
// student sees each result on the page and in Agent access. The journey has
// its own database. No scanner runs locally, so the journey marks the saved
// sample clean the way a scanner's result would. Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const written = {
  name: "Invented agent sample.txt",
  text: "Invented sample text for private review.",
  rightsConfirmed: "yes",
  privateReview: "yes",
};

test("[L382] MCPEVW-01 MCPEVW-02 MCPEVW-03 MCPEVW-04 MCPEVW-06 a student's agent saves a text sample, sends it for review, runs a simulation on it, and saves and deletes a revision, and the student sees each on Private evidence, at 375px wide", async ({
  page,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-evidence-w-"));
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
    pool = new Pool({ connectionString: url.href });
    const scanner = evidenceStore(
      pool,
      fileObjectStorage(storage),
      "journey-scanner-only",
    );

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin);
    await page.getByLabel("Display name").fill("Invented evidence student");
    await page.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(page, "everyday");
    await page.getByRole("button", { name: "Start my learning path" }).click();
    await page.goto(`${origin}/account/agent-keys`);
    await expect(page.getByText(/do what Private evidence does/)).toBeVisible();
    const reader = await createKey("Invented reader", false);
    const key = await createKey("Invented helper", true);

    // MCPEVW-06: a key without changes has none of these tools.
    const listed = (
      await (
        await agent.post(`${origin}/mcp`, {
          headers: { Authorization: `Bearer ${reader}` },
          data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
        })
      ).json()
    ).result.tools as { name: string }[];
    expect(listed.map((t) => t.name)).not.toContain("save_evidence_text");
    expect(await call(reader, "save_evidence_text", written)).toBeUndefined();

    // MCPEVW-01: the first call alone stores nothing.
    const first = await done(key, "save_evidence_text", written);
    expect(first.changed).toBe(false);
    expect(first.willChange.text).toBe(written.text);
    await page.goto(`${origin}/evidence`);
    await expect(main).not.toContainText(written.name);
    const { evidenceId } = await done(key, "save_evidence_text", {
      ...written,
      confirmationCode: first.confirmationCode,
    });
    await page.goto(`${origin}/evidence`);
    await expect(main).toContainText(written.name);
    await expect(main).toContainText("Pending safety check");
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPEVW-02: not for review while it waits for the safety check.
    const early = await call(key, "send_evidence_for_review", { evidenceId });
    expect(early.isError).toBe(true);
    expect(early.content[0].text).toContain("not eligible");
    await scanner.transitionQuarantine(evidenceId, "clean");
    const sent = await confirmed(key, "send_evidence_for_review", {
      evidenceId,
    });
    expect(sent.willChange.confirms).toContain("no qualified reviewer");
    await page.goto(`${origin}/evidence`);
    await expect(main).toContainText("no qualified review is connected");

    // MCPEVW-04: permit, queue and run one simulation.
    const permitted = await confirmed(key, "permit_ai_simulation", {
      evidenceId,
    });
    expect(permitted.willChange.confirms).toContain("No live AI provider");
    const { jobId } = await done(key, "queue_ai_simulation", {
      receiptId: permitted.receiptId,
    });
    await done(key, "run_ai_simulation", { jobId });
    await page.goto(`${origin}/evidence/local-ai`);
    await expect(main).toContainText(written.name);
    await expect(main).toContainText("permission granted for this exact");
    await expect(main.getByRole("heading", { name: /jobs/i })).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPEVW-02 MCPEVW-03: a revision, saved and then deleted.
    const revised = await confirmed(key, "revise_evidence", {
      evidenceId,
      ...written,
      name: "Invented agent revision.txt",
      text: "Invented revised text.",
    });
    await page.goto(`${origin}/evidence`);
    await expect(main).toContainText("Invented agent revision.txt");
    await confirmed(key, "delete_evidence", {
      evidenceId: revised.evidenceId,
    });
    await page.goto(`${origin}/evidence`);
    await expect(main).not.toContainText("Invented agent revision.txt");
    await expect(main).toContainText(written.name);
    expect(await noSidewaysScroll(page)).toBe(true);

    // AC6: the student sees every change the agent made, and by which key.
    await page.goto(`${origin}/account/agent-keys`);
    for (const title of [
      "Save a private text sample",
      "Permit a simulated AI run on a sample",
      "Queue a simulation",
      "Run a queued simulation",
      "Save a revision of a sample",
      "Delete a sample",
    ])
      await expect(main).toContainText(
        `${title}, with key “Invented helper”. Done.`,
      );
    await expect(main).toContainText(
      "Send a sample for private review, with key “Invented helper”. Done.",
    );
    // The early send was refused before any change was tried, so no line.
    await expect(main).not.toContainText("Refused; nothing changed.");
    expect(await noSidewaysScroll(page)).toBe(true);
  } finally {
    await agent.dispose();
    await pool?.end();
    await running?.close();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
