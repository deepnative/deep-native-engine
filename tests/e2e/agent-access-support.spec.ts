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

// #937 MCPSUP-02/03/04/05: a student's agent sends a support request in two
// calls; an administrator's agent takes it and replies in two calls each; the
// student reads the reply, Change history says an agent key was used, and
// End administration stops a previewed reply. The journey has its own
// database. Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L371] MCPSUP-02 MCPSUP-03 MCPSUP-04 MCPSUP-05 a student's agent sends a support request, an administrator's agent takes it and replies, the student reads the reply, and End administration stops a previewed reply, at 375px wide", async ({
  page,
  browser,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-support-"));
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
      DNE_LOCAL_SUPPORT_ASSIGNMENT: "enabled",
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
      ).result.tools.map((t) => t.name);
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
    await start_(studentPage, "Invented asker");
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

    // MCPSUP-02: the student makes a key that can make changes, and their
    // agent sends a request in two calls.
    await studentPage.goto(`${origin}/account/agent-keys`);
    await expect(
      studentPage.getByText(/send or withdraw a support request/),
    ).toBeVisible();
    await studentPage
      .getByLabel("Name, so you can tell your keys apart")
      .fill("Invented phone");
    await studentPage
      .getByRole("checkbox", { name: /This key can also make changes/ })
      .check();
    await studentPage
      .getByRole("button", { name: "Create a key for 30 days" })
      .click();
    const studentKey = (await studentPage
      .locator("code")
      .first()
      .textContent())!;
    expect(await toolNames(studentKey)).toContain("send_support_request");
    const asking = {
      subject: "Invented: cannot open lesson",
      body: "Invented request text",
    };
    const asked = (await call(studentKey, "send_support_request", asking))
      .result;
    expect(asked.structuredContent).toMatchObject({
      changed: false,
      willChange: asking,
    });
    await studentPage.goto(`${origin}/support`);
    await expect(
      studentPage.getByText("Invented: cannot open lesson"),
    ).toHaveCount(0);
    const sent = (
      await call(studentKey, "send_support_request", {
        ...asking,
        confirmationCode: asked.structuredContent.confirmationCode,
      })
    ).result;
    expect(sent.isError).toBeUndefined();
    const requestId = (sent.structuredContent.request as { requestId: string })
      .requestId;
    await studentPage.reload();
    await expect(
      studentPage.getByText("Invented: cannot open lesson"),
    ).toBeVisible();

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

    // The administrator enters administration and allows the key with the
    // box, which names the support desk.
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "Enter administration" }).click();
    await expect(page).toHaveURL(`${origin}/operator`);
    await page.goto(`${origin}/account/agent-keys`);
    await expect(page.getByText(/and work the support desk/)).toBeVisible();
    await page
      .getByRole("checkbox", {
        name: /Also let this key make administrator changes/,
      })
      .check();
    await page
      .getByRole("button", {
        name: /^Allow administrator tools for Invented laptop until/,
      })
      .click();
    await expect(
      page.getByText("This key can also make administrator changes."),
    ).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPSUP-03: the inbox names the request and nothing it says; the agent
    // takes it in two calls.
    const inbox = (await call(key, "admin_list_support_inbox")).result;
    expect(JSON.stringify(inbox.structuredContent)).toContain(requestId);
    expect(JSON.stringify(inbox.structuredContent)).not.toContain("Invented");
    const taking = (
      await call(key, "admin_take_support_request", { requestId })
    ).result;
    expect(taking.structuredContent).toMatchObject({ changed: false });
    const taken = (
      await call(key, "admin_take_support_request", {
        requestId,
        confirmationCode: taking.structuredContent.confirmationCode,
      })
    ).result;
    const scope = {
      requestId,
      grantId: taken.structuredContent.grantId as string,
    };
    expect(
      (await call(key, "admin_get_support_request", scope)).result
        .structuredContent,
    ).toMatchObject({ request: { body: "Invented request text" } });

    // MCPSUP-04: a reply in two calls; the student reads it only after the
    // second.
    const reply = { ...scope, body: "Invented reply from support" };
    const replying = (await call(key, "admin_reply_to_support_request", reply))
      .result;
    expect(replying.structuredContent).toMatchObject({
      changed: false,
      willChange: {
        subject: "Invented: cannot open lesson",
        body: "Invented reply from support",
        effect: "The member will read this reply.",
      },
    });
    await studentPage.goto(`${origin}/support/${requestId}`);
    await expect(
      studentPage.getByText("Invented reply from support"),
    ).toHaveCount(0);
    expect(
      (
        await call(key, "admin_reply_to_support_request", {
          ...reply,
          confirmationCode: replying.structuredContent.confirmationCode,
        })
      ).result.isError,
    ).toBeUndefined();
    await studentPage.reload();
    await expect(
      studentPage.getByText("Invented reply from support"),
    ).toBeVisible();
    // And the student's own agent reads the same reply.
    expect(
      JSON.stringify(
        (await call(studentKey, "get_support_request", { requestId })).result
          .structuredContent,
      ),
    ).toContain("Invented reply from support");

    // #945 MCPSUP-07/08: the agent marks the request outside current
    // support in two calls; the student's receipt says so; not offered twice.
    const marking = (
      await call(key, "admin_mark_support_request_outside_support", scope)
    ).result;
    expect(marking.structuredContent.changed).toBe(false);
    await studentPage.reload();
    await expect(studentPage.getByText("Outside current support")).toHaveCount(
      0,
    );
    expect(
      (
        await call(key, "admin_mark_support_request_outside_support", {
          ...scope,
          confirmationCode: marking.structuredContent.confirmationCode,
        })
      ).result.isError,
    ).toBeUndefined();
    await studentPage.reload();
    await expect(
      studentPage.getByText("Outside current support · recorded"),
    ).toBeVisible();
    expect(await noSidewaysScroll(studentPage)).toBe(true);
    expect(
      JSON.stringify(
        (await call(key, "admin_mark_support_request_outside_support", scope))
          .result,
      ),
    ).toContain("isn't offered");

    // Change history says an agent key was used, without the key's name.
    await page.goto(`${origin}/operator/changes`);
    await expect(
      page.getByText(
        "Invented key owner used one of their agent keys: Answer a support request myself. Done.",
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Invented key owner used one of their agent keys: Reply to a support request. Done.",
      ),
    ).toBeVisible();
    await expect(page.getByText("Invented laptop")).toHaveCount(0);
    expect(await noSidewaysScroll(page)).toBe(true);

    // MCPSUP-05: a reply previewed before End administration is never sent.
    const late = { ...scope, body: "Invented late reply" };
    const held = (await call(key, "admin_reply_to_support_request", late))
      .result;
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "End administration" }).click();
    await expect(page).toHaveURL(`${origin}/admin`);
    expect(
      (
        await call(key, "admin_reply_to_support_request", {
          ...late,
          confirmationCode: held.structuredContent.confirmationCode,
        })
      ).error?.code,
    ).toBe(-32602);
    await studentPage.reload();
    await expect(studentPage.getByText("Invented late reply")).toHaveCount(0);
    await expect(
      studentPage.getByText("Invented reply from support"),
    ).toBeVisible();
    await studentPage.setViewportSize({ width: 375, height: 812 });
    expect(await noSidewaysScroll(studentPage)).toBe(true);
  } finally {
    await agent.dispose();
    await other.close();
    await running?.close();
    await pool?.end();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
