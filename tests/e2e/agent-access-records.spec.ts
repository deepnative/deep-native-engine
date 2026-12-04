import { test, expect, request, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { evidenceStore, fileObjectStorage } from "../../src/evidence.ts";
import { start } from "../../src/runtime.ts";
import { COOKIE } from "../../src/session.ts";
import { hash } from "../../src/store.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #950 MCPREC-01..04 and MCPEVID-01..02: a student's agent reads the
// student's own private evidence files, and an administrator's agent
// downloads the student's records only while the student allows it. The
// journey has its own database and storage. Everything here is invented.
const control = testPool();
test.afterAll(async () => control.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("[L375] MCPREC-01 MCPREC-02 MCPREC-04 MCPEVID-01 MCPEVID-02 a student's agent reads their evidence files, and an administrator's agent downloads the student's records only while the student allows it, at 375px wide", async ({
  page,
  browser,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-agent-records-"));
  const name = `dne_test_${randomBytes(16).toString("hex")}`;
  const url = new URL(process.env.DNE_TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  let running: Awaited<ReturnType<typeof start>> | undefined;
  let pool: Pool | undefined;
  // The agents are not the browsers: they have no cookie, only a key.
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
    });
    pool = new Pool({ connectionString: url.href });
    const origin = running.origin;
    const call = async (
      key: string,
      tool: string,
      args: Record<string, unknown> = {},
    ) =>
      (
        await agent.post(`${origin}/mcp`, {
          headers: { Authorization: `Bearer ${key}` },
          data: {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: tool, arguments: args },
          },
        })
      ).json();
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

    // The student saves one private text sample and creates a key.
    const student = await other.newPage();
    await begin(student, "Invented records student");
    await student.goto(`${origin}/account`);
    const reference = (await student.locator("code").first().textContent())!;
    await student.goto(`${origin}/evidence`);
    await student.getByLabel("Sample title").fill("invented-notes.txt");
    await student
      .getByLabel("Invented text sample")
      .fill("Invented private response");
    await student.getByLabel("I created this invented sample").check();
    await student.getByLabel("I explicitly allow this sample").check();
    await student
      .getByRole("button", { name: "Save private text sample" })
      .click();
    await expect(student).toHaveURL(`${origin}/evidence`);
    const studentKey = await createKey(student);

    // MCPEVID-01/02: the agent lists the file; until it has been checked it
    // can't be downloaded, as the page says.
    const listed = (await call(studentKey, "list_evidence")).result
      .structuredContent.evidence as {
      evidenceId: string;
      name: string;
      canDownload: boolean;
    }[];
    expect(listed).toMatchObject([
      { name: "invented-notes.txt", canDownload: false },
    ]);
    const evidenceId = listed[0]!.evidenceId;
    const early = (await call(studentKey, "get_evidence_file", { evidenceId }))
      .result;
    expect(early.isError).toBe(true);
    await student.goto(`${origin}/evidence`);
    await expect(
      student.getByRole("button", { name: "Download invented-notes.txt" }),
    ).toHaveCount(0);

    // Once the file has passed its check, the page offers Download and the
    // agent gets the same file.
    const evidence = evidenceStore(pool, fileObjectStorage(storage), "unused");
    expect(await evidence.transitionQuarantine(evidenceId, "clean")).toBe(true);
    await student.reload();
    await expect(
      student.getByRole("button", { name: "Download invented-notes.txt" }),
    ).toBeVisible();
    expect(await noSidewaysScroll(student)).toBe(true);
    const file = (await call(studentKey, "get_evidence_file", { evidenceId }))
      .result;
    expect(file.isError).toBeUndefined();
    expect(file.content[1].resource.mimeType).toBe("text/plain");
    expect(
      Buffer.from(file.content[1].resource.blob, "base64").toString(),
    ).toBe("Invented private response");
    const exported = (await call(studentKey, "export_evidence")).result
      .structuredContent;
    expect(exported.page).toMatchObject({ complete: true, itemCount: 1 });
    expect(
      Buffer.from(exported.items[0].contentBase64, "base64").toString(),
    ).toBe("Invented private response");

    // An invented administrator allows their own key from the browser.
    await begin(page, "Invented records owner");
    const token = (await page.context().cookies()).find(
      (c) => c.name === COOKIE,
    )!.value;
    const email = hash("invented-records-owner@example.invalid");
    await pool.query(
      "INSERT INTO member_email_identities(email_hash,principal_id) SELECT $1,id FROM principals WHERE token_hash=$2 OR id=(SELECT principal_id FROM member_sessions WHERE token_hash=$2)",
      [email, hash(token)],
    );
    await pool.query(
      "INSERT INTO account_roles(email_hash,role) VALUES($1,'admin') ON CONFLICT DO NOTHING",
      [email],
    );
    const key = await createKey(page);
    // The administrator's key can't read the student's evidence.
    expect(
      (await call(key, "get_evidence_file", { evidenceId })).result.isError,
    ).toBe(true);
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "Enter administration" }).click();
    await page.goto(`${origin}/account/agent-keys`);
    await page
      .getByRole("button", {
        name: /^Allow administrator tools for Invented laptop until/,
      })
      .click();
    await expect(
      page.getByText("Administrator tools are allowed until"),
    ).toBeVisible();

    // MCPREC-02: before the student allows it, nothing is downloaded.
    const billing = { studentReference: reference, records: "billing" };
    const before = (await call(key, "admin_download_member_records", billing))
      .result;
    expect(before.isError).toBe(true);
    expect(before.content[0].text).toContain("Nothing was downloaded");

    // MCPREC-01: the student allows billing records for seven days; the
    // agent downloads them and the student's page shows the download.
    await student.goto(`${origin}/account/record-access`);
    await student.getByRole("radio", { name: /^Billing records/ }).check();
    await student.getByRole("button", { name: "Allow for 7 days" }).click();
    await expect(
      student.locator('[data-record-access="billing"]'),
    ).toContainText("No downloads yet.");
    const downloaded = (
      await call(key, "admin_download_member_records", billing)
    ).result;
    expect(downloaded.isError).toBeUndefined();
    expect(downloaded.structuredContent).toMatchObject({
      version: "operator-member-records-v1",
      studentReference: reference,
      records: "billing",
      page: { number: 1, complete: true },
    });
    expect(Object.keys(downloaded.structuredContent.sections)).toContain(
      "invoices",
    );
    await student.reload();
    await expect(
      student.locator('[data-record-access="billing"]'),
    ).toContainText("Downloaded once.");
    expect(await noSidewaysScroll(student)).toBe(true);
    // A kind the student did not allow stays closed.
    expect(
      (
        await call(key, "admin_download_member_records", {
          studentReference: reference,
          records: "learning",
        })
      ).result.isError,
    ).toBe(true);

    // The student stops it: the agent is refused at once.
    await student
      .getByRole("button", {
        name: "Stop operators downloading my billing records",
      })
      .click();
    await expect(student.locator("main")).toContainText("You stopped it on");
    expect(
      (await call(key, "admin_download_member_records", billing)).result
        .isError,
    ).toBe(true);

    // MCPREC-04: End administration, and the tool is unknown.
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "End administration" }).click();
    await expect(page).toHaveURL(`${origin}/admin`);
    expect(
      (await call(key, "admin_download_member_records", billing)).error.code,
    ).toBe(-32602);
    expect(await noSidewaysScroll(page)).toBe(true);
  } finally {
    await agent.dispose();
    await other.close();
    await running?.close();
    await pool?.end();
    await dropAttendanceBrowserDatabase(control, name);
    await rm(storage, { recursive: true, force: true });
  }
});
