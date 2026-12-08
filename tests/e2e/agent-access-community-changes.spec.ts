import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../../src/runtime.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #964 MCPCOMW-01..07: a student's agent, with a key that can make changes,
// does what the student's community pages do, and the student sees each
// result on those pages and in Agent access. The journey has its own
// database. Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const CIRCLE = "everyday-ai",
  EVENT = "local-registration-rehearsal";

test("[L379] MCPCOMW-01 MCPCOMW-02 MCPCOMW-04 MCPCOMW-05 MCPCOMW-06 MCPCOMW-07 a student's agent joins a circle, asks a question, registers for an event, saves a contribution and a workflow note, and the student sees each on its page, at 375px wide", async ({
  page,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-community-w-"));
  const name = `dne_test_${randomBytes(16).toString("hex")}`;
  const url = new URL(process.env.DNE_TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  let running: Awaited<ReturnType<typeof start>> | undefined;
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
      DNE_CIRCLE_DISCUSSION: "enabled",
      DNE_EVENT_REGISTRATION: "enabled",
      DNE_MEMBER_CONTRIBUTIONS: "enabled",
    });
    const origin = running.origin;
    const rpc = async (key: string, method: string, params: object = {}) =>
      (
        await agent.post(`${origin}/mcp`, {
          headers: { Authorization: `Bearer ${key}` },
          data: { jsonrpc: "2.0", id: 1, method, params },
        })
      ).json();
    const call = async (
      key: string,
      tool: string,
      args: Record<string, unknown> = {},
    ) => (await rpc(key, "tools/call", { name: tool, arguments: args })).result;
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
      args: Record<string, unknown>,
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
          .getByRole("checkbox", {
            name: /This key can also make changes.*post in a circle discussion/,
          })
          .check();
      await page
        .getByRole("button", { name: "Create a key for 30 days" })
        .click();
      const key = (await page.locator("code").first().textContent())!;
      expect(key).toMatch(/^dne_agent_[a-f0-9]{64}$/);
      return key;
    };

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin);
    await page.getByLabel("Display name").fill("Invented community student");
    await page.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(page, "everyday");
    await page.getByRole("button", { name: "Start my learning path" }).click();
    const reader = await createKey("Invented reader", false);
    const key = await createKey("Invented helper", true);

    // MCPCOMW-07: a key without changes has none of these tools.
    const listed = (await rpc(reader, "tools/list")).result.tools as {
      name: string;
    }[];
    expect(listed.map((t) => t.name)).not.toContain("join_circle");
    expect(
      (
        await rpc(reader, "tools/call", {
          name: "join_circle",
          arguments: { circleId: CIRCLE },
        })
      ).error.message,
    ).toBe("Unknown tool: join_circle");
    await page.goto(`${origin}/circles`);
    await expect(
      page.getByRole("button", {
        name: "Join Everyday AI practice",
        exact: true,
      }),
    ).toBeVisible();

    // MCPCOMW-01: the agent joins, and the Circles page shows it.
    expect(await done(key, "join_circle", { circleId: CIRCLE })).toMatchObject({
      changed: true,
      joined: true,
    });
    await page.goto(`${origin}/circles`);
    await expect(
      page.getByRole("button", { name: "Leave Everyday AI practice" }),
    ).toBeVisible();

    // MCPCOMW-02: no sharing choice yet, so nothing is posted.
    const question = {
      circleId: CIRCLE,
      text: "Invented question about a sample prompt?",
    };
    const early = await call(key, "post_circle_question", question);
    expect(early.isError).toBe(true);
    expect(early.content[0].text).toContain("enable_circle_sharing");
    expect(
      (await page.goto(`${origin}/circles/${CIRCLE}/discussion`))?.status(),
    ).toBe(403);

    const enabled = await confirmed(key, "enable_circle_sharing", {
      circleId: CIRCLE,
    });
    expect(enabled.willChange.confirms).toContain("under this exact policy");
    await page.goto(`${origin}/circles/${CIRCLE}/discussion/choice`);
    await expect(page.locator("main")).toContainText(
      "Your current sharing choice is active.",
    );

    // The first call alone posts nothing; the second posts once.
    const first = await done(key, "post_circle_question", question);
    expect(first.changed).toBe(false);
    await page.goto(`${origin}/circles/${CIRCLE}/discussion`);
    await expect(page.locator("main")).not.toContainText(question.text);
    const posted = await done(key, "post_circle_question", {
      ...question,
      confirmationCode: first.confirmationCode,
    });
    expect(posted.changed).toBe(true);
    await page.goto(`${origin}/circles/${CIRCLE}/discussion`);
    await expect(page.locator("main")).toContainText(question.text);
    await expect(page.locator("main")).not.toContainText(
      "Invented community student",
    );
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPCOMW-04: the agent registers, the receipt page shows it, then withdraws.
    const registered = await confirmed(key, "register_for_event", {
      eventId: EVENT,
      version: 1,
    });
    expect(registered.willChange.confirms).toContain("not a real appointment");
    await page.goto(
      `${origin}/events/registrations/${registered.registrationId}`,
    );
    await expect(page.locator("main")).toContainText(
      registered.willChange.title,
    );
    await page.goto(`${origin}/events/registrations`);
    await expect(page.locator("main")).toContainText(
      registered.willChange.title,
    );
    await confirmed(key, "withdraw_event_registration", {
      registrationId: registered.registrationId,
    });
    expect(
      (
        await done(key, "get_event_registration", {
          registrationId: registered.registrationId,
        })
      ).withdrawnAt,
    ).not.toBeNull();
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPCOMW-05: a draft, a correction and a submission, as Contribute shows.
    const text = {
      title: "Invented method",
      text: "Original invented text with two checks.",
      sources: "Original fixture text only.",
    };
    const { contributionId } = await done(key, "save_contribution_draft", text);
    await done(key, "edit_contribution_draft", {
      contributionId,
      expectedRevision: 1,
      ...text,
      text: "Corrected invented text with three checks.",
    });
    const stale = await call(key, "edit_contribution_draft", {
      contributionId,
      expectedRevision: 1,
      ...text,
    });
    expect(stale.isError).toBe(true);
    expect(stale.content[0].text).toContain("changed since it was read");
    await page.goto(`${origin}/contribute/${contributionId}`);
    await expect(page.locator("main")).toContainText(
      "Corrected invented text with three checks.",
    );
    const unaccepted = await call(key, "share_contribution", {
      contributionId,
      attribution: "An invented pseudonym",
    });
    expect(unaccepted.isError).toBe(true);
    expect(unaccepted.content[0].text).toContain(
      "only after a reviewer has accepted",
    );
    const submitted = await confirmed(key, "submit_contribution", {
      contributionId,
    });
    expect(submitted.willChange.confirms).toContain(
      "I created this contribution or have the rights",
    );
    await page.goto(`${origin}/contribute/${contributionId}`);
    await expect(page.locator("main")).toContainText(
      "Rights confirmed for revision 2",
    );
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPCOMW-06: a private note on the workflow's current version.
    const { version } = await done(key, "get_workflow", {
      workflowId: "WF-001",
    });
    const on = { workflowId: "WF-001", workflowVersion: version };
    await done(key, "save_workflow_note", {
      ...on,
      note: "Invented private note about step two.",
      expectedRevision: 0,
    });
    await page.goto(`${origin}/workflow-feedback/WF-001`);
    await expect(page.locator("main")).toContainText(
      "Invented private note about step two.",
    );
    const removed = await confirmed(key, "withdraw_workflow_note", on);
    expect(removed.willChange.note).toBe(
      "Invented private note about step two.",
    );
    await page.goto(`${origin}/workflow-feedback/WF-001`);
    await expect(page.locator("main")).not.toContainText(
      "Invented private note about step two.",
    );

    // AC2: the student sees every change the agent made, and by which key.
    await page.goto(`${origin}/account/agent-keys`);
    const changes = page.locator("main");
    for (const title of [
      "Join a circle",
      "Enable sharing in a circle",
      "Ask a question in a circle",
      "Register for a practice event",
      "Withdraw an event registration",
      "Save a private contribution draft",
      "Submit a contribution for review",
      "Withdraw a private workflow note",
    ])
      await expect(changes).toContainText(
        `${title}, with key “Invented helper”. Done.`,
      );
    await expect(changes).toContainText(
      "Correct a contribution draft, with key “Invented helper”. Refused; nothing changed.",
    );
    expect(await noSidewaysScroll(page)).toBe(true);
  } finally {
    await agent.dispose();
    await running?.close();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
