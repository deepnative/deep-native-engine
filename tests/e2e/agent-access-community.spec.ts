import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../../src/runtime.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #962 MCPCOM-01..06: a student's agent reads what the student's community
// pages show: circles and a discussion, events and a registration, a
// contribution draft, and workflows with a private note. The journey has its
// own database. Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const CIRCLE = "everyday-ai",
  EVENT = "local-registration-rehearsal";

test("[L378] MCPCOM-01 MCPCOM-02 MCPCOM-04 MCPCOM-05 MCPCOM-06 a student's agent reads the circles, a discussion, events, a contribution and workflows as the student's pages show them, at 375px wide", async ({
  page,
  browser,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-community-"));
  const name = `dne_test_${randomBytes(16).toString("hex")}`;
  const url = new URL(process.env.DNE_TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  let running: Awaited<ReturnType<typeof start>> | undefined;
  // The agent is not the browser: it has no cookie, only a key.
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
      DNE_CIRCLE_DISCUSSION: "enabled",
      DNE_EVENT_REGISTRATION: "enabled",
      DNE_MEMBER_CONTRIBUTIONS: "enabled",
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
    const begin = async (who: Page, displayName: string) => {
      await who.setViewportSize({ width: 375, height: 812 });
      await who.goto(origin);
      await who.getByLabel("Display name").fill(displayName);
      await who.getByLabel("Your starting point").selectOption("explorer");
      await chooseLearningGoal(who, "everyday");
      await who.getByRole("button", { name: "Start my learning path" }).click();
    };
    const createKey = async (who: Page) => {
      await who.goto(`${origin}/account/agent-keys`);
      await who
        .getByLabel("Name, so you can tell your keys apart")
        .fill("Invented laptop");
      await who.keyboard.press("Enter");
      const key = (await who.locator("code").first().textContent())!;
      expect(key).toMatch(/^dne_agent_[a-f0-9]{64}$/);
      return key;
    };
    const tickAll = async (who: Page) => {
      for (const box of await who.locator("main input[type=checkbox]").all())
        await box.check();
    };
    const joinAndShare = async (who: Page) => {
      await who.goto(`${origin}/circles`);
      await who
        .getByRole("button", { name: "Join Everyday AI practice", exact: true })
        .click();
      await who.goto(`${origin}/circles/${CIRCLE}/discussion/choice`);
      await tickAll(who);
      await who
        .getByRole("button", { name: "Enable invented circle sharing" })
        .click();
    };

    await begin(page, "Invented community student");
    const key = await createKey(page);

    // MCPCOM-02: joined but sharing not enabled, the agent reads no discussion.
    await page.goto(`${origin}/circles`);
    await page
      .getByRole("button", { name: "Join Everyday AI practice", exact: true })
      .click();
    const closed = await call(key, "list_circle_questions", {
      circleId: CIRCLE,
    });
    expect(closed.isError).toBe(true);
    expect(closed.content[0].text).toContain("enabled sharing");
    expect(
      (await page.goto(`${origin}/circles/${CIRCLE}/discussion`))?.status(),
    ).toBe(403);

    // MCPCOM-01: the student asks, a peer replies, and the agent reads both.
    await page.goto(`${origin}/circles/${CIRCLE}/discussion/choice`);
    await tickAll(page);
    await page
      .getByRole("button", { name: "Enable invented circle sharing" })
      .click();
    await page.goto(`${origin}/circles/${CIRCLE}/discussion`);
    await page
      .getByLabel("Your invented question (up to 2,000 characters)")
      .fill("Invented question about a sample prompt?");
    await tickAll(page);
    await page
      .getByRole("button", { name: "Share question", exact: true })
      .click();
    const peer = await other.newPage();
    await begin(peer, "Invented community peer");
    await joinAndShare(peer);
    await peer.goto(`${origin}/circles/${CIRCLE}/discussion`);
    await peer.getByRole("link", { name: "Open question and replies" }).click();
    await peer
      .getByLabel("Your invented reply (up to 2,000 characters)")
      .fill("Invented reply with one suggestion.");
    await tickAll(peer);
    await peer.getByRole("button", { name: "Share reply" }).click();

    const circles = await read(key, "list_circles");
    expect(
      circles.circles.find((c: { circleId: string }) => c.circleId === CIRCLE),
    ).toMatchObject({
      title: "Everyday AI practice",
      joined: true,
      myActivity: { questions: 1, replies: 1 },
    });
    await page.goto(`${origin}/circles`);
    await expect(
      page.getByRole("button", { name: "Leave Everyday AI practice" }),
    ).toBeVisible();
    const questions = await read(key, "list_circle_questions", {
      circleId: CIRCLE,
    });
    expect(questions.questions).toMatchObject([
      { body: "Invented question about a sample prompt?", replyCount: 1 },
    ]);
    const thread = await read(key, "get_circle_thread", {
      circleId: CIRCLE,
      postId: questions.questions[0].id,
    });
    expect(thread.replies).toMatchObject([
      { body: "Invented reply with one suggestion." },
    ]);
    // The page shows the peer under the same pseudonym, never their name.
    await page.goto(
      `${origin}/circles/${CIRCLE}/discussion/threads/${questions.questions[0].id}`,
    );
    await expect(page.locator("main")).toContainText(
      thread.replies[0].pseudonym,
    );
    await expect(page.locator("main")).not.toContainText(
      "Invented community peer",
    );
    expect(JSON.stringify(thread)).not.toContain("Invented community peer");
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPCOM-04: the event as its page shows it, then the registration.
    const events = await read(key, "list_events");
    const rehearsal = events.events.find(
      (e: { eventId: string }) => e.eventId === EVENT,
    );
    expect(rehearsal).toMatchObject({ version: 1, practiceRegistration: true });
    await page.goto(`${origin}/events`);
    await expect(page.locator("main")).toContainText(rehearsal.title);
    expect((await read(key, "list_event_registrations")).registrations).toEqual(
      [],
    );
    await page.goto(`${origin}/events/${EVENT}/1/rehearsal`);
    await tickAll(page);
    await page.getByRole("button", { name: /^Enroll/ }).click();
    await expect(page).toHaveURL(/\/events\/registrations\/[0-9a-f-]{36}$/);
    const registrationId = page.url().split("/").pop()!;
    expect(
      (await read(key, "list_event_registrations")).registrations,
    ).toMatchObject([{ registrationId, eventId: EVENT, withdrawnAt: null }]);
    expect(
      (await read(key, "get_event", { eventId: EVENT, version: 1 }))
        .registration,
    ).toMatchObject({ myRegistrationId: registrationId });
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPCOM-05: a draft the student saved on Contribute.
    await page.goto(`${origin}/contribute`);
    await page.getByLabel("Title", { exact: true }).fill("Invented method");
    await page
      .getByLabel("Original contribution", { exact: true })
      .fill("Original invented text with two checks.");
    await page
      .getByLabel("Sources and rights notes", { exact: true })
      .fill("Original fixture text only.");
    await page.getByRole("button", { name: "Save private draft" }).click();
    await expect(page).toHaveURL(/\/contribute\/[0-9a-f-]{36}$/);
    const contributionId = page.url().split("/").pop()!;
    expect(
      (await read(key, "list_my_contributions")).contributions,
    ).toMatchObject([
      { contributionId, title: "Invented method", state: "draft" },
    ]);
    expect(
      await read(key, "get_my_contribution", { contributionId }),
    ).toMatchObject({
      text: "Original invented text with two checks.",
      sources: "Original fixture text only.",
      sharing: null,
    });
    await expect(page.locator("main")).toContainText(
      "Original invented text with two checks.",
    );

    // MCPCOM-06: the library, one workflow, and the student's private note.
    const library = await read(key, "list_workflows");
    const first = library.workflows.find(
      (w: { workflowId: string }) => w.workflowId === "WF-001",
    );
    await page.goto(`${origin}/workflows`);
    await expect(page.locator("main")).toContainText(first.title);
    const workflow = await read(key, "get_workflow", { workflowId: "WF-001" });
    expect(workflow.download).toContain(first.title);
    expect((await read(key, "list_my_workflow_notes")).notes).toEqual([]);
    await page.goto(`${origin}/workflow-feedback/WF-001`);
    await page
      .getByLabel(`Your private feedback on version ${first.version}`)
      .fill("Invented private note about step two.");
    await page.getByLabel("I choose to save this note privately.").check();
    await page.getByRole("button", { name: "Save private feedback" }).click();
    expect((await read(key, "list_my_workflow_notes")).notes).toMatchObject([
      {
        workflowId: "WF-001",
        workflowVersion: first.version,
        note: "Invented private note about step two.",
      },
    ]);
    expect(await noSidewaysScroll(page)).toBe(true);

    // The peer's key reads none of the student's own records.
    const peerKey = await createKey(peer);
    expect((await read(peerKey, "list_my_workflow_notes")).notes).toEqual([]);
    expect(
      (await read(peerKey, "list_my_contributions")).contributions,
    ).toEqual([]);
    const foreign = await call(peerKey, "get_event_registration", {
      registrationId,
    });
    expect(foreign.isError).toBe(true);
  } finally {
    await agent.dispose();
    await other.close();
    await running?.close();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
