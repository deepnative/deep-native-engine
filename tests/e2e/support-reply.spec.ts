import { test, expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { testPool } from "../support/database.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { listenLoopback, closeLoopback } from "../support/loopback-server.ts";
import { app } from "../../src/app.ts";
import { migrate, store } from "../../src/store.ts";
import { memberEmailAccess } from "../../src/member-email-access.ts";
import { administratorEntry } from "../../src/administrator-entry.ts";
import { staffEntryStore } from "../../src/staff-entry.ts";
import { supportRequestStore } from "../../src/support-requests.ts";
import { supportAssignmentStore } from "../../src/support-assignment.ts";

// #866 SUPREPLY-01..03 (owner, 30 November 2026): a support request is one
// question and one answer. The student reaches Support from the footer, is
// told staff act next, reads the staff reply and is offered a new request.
// Uses the #39 administrator-answer path for the grant. Administrator entry
// sets a protected staff cookie; keep no traces. All text is invented.
test.use({ trace: "off" });
const control = testPool();
let pool: Pool, name: string | undefined;
// shi@deepnative.io holds the seeded admin role, so this file owns its database.
// Setup runs in beforeAll, outside the journey's own time budget.
test.beforeAll(async () => {
  name = "dne_test_" + randomBytes(16).toString("hex");
  await control.query(`CREATE DATABASE "${name}"`);
  const url = new URL(process.env.DNE_TEST_DATABASE_URL!);
  url.pathname = "/" + name;
  pool = new Pool({ connectionString: url.href });
  await migrate(pool);
});
test.afterAll(async () => {
  await pool?.end();
  if (name) await dropAttendanceBrowserDatabase(control, name);
  await control.end();
});

async function boot(page: Page) {
  const members = store(pool);
  let origin = "http://127.0.0.1:0",
    link = "";
  const server = await listenLoopback(
    app(members, {
      get origin() {
        return origin;
      },
      secret: "invented-support-reply-secret",
      localStaffEntry: true,
      localSupportAssignment: true,
      memberEmail: memberEmailAccess(
        pool,
        {
          async send(_address, value) {
            link = value;
          },
        },
        origin,
      ),
      administratorEntry: administratorEntry(pool),
      staffEntry: staffEntryStore(pool),
      supportRequests: supportRequestStore(pool),
      supportAssignment: supportAssignmentStore(pool),
    }),
  );
  const bound = server.address();
  if (!bound || typeof bound === "string") throw Error("No owned listener");
  origin = `http://127.0.0.1:${bound.port}`;
  const join = async (target: Page, background: "explorer" | "technical") => {
    const token = randomBytes(32).toString("hex");
    await members.create(token, { background, goal: "everyday" });
    await target
      .context()
      .addCookies([{ name: "dne_preview", value: token, url: origin }]);
  };
  await join(page, "technical");
  return {
    origin,
    server,
    join,
    async verifyAdmin() {
      await page.goto(origin + "/email/attach");
      await page.getByLabel("Email address").fill("shi@deepnative.io");
      await page
        .getByRole("button", { name: "Send verification link" })
        .click();
      await expect.poll(() => link).not.toBe("");
      await page.goto(link.replace("http://127.0.0.1:0", origin));
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Email linked" }),
      ).toBeVisible();
    },
  };
}

test("[L347] SUPREPLY-01..03 a student finds Support in the footer, waits for staff, reads the reply and opens a new request", async ({
  page,
  browser,
}) => {
  const f = await boot(page);
  const memberContext = await browser.newContext(),
    member = await memberContext.newPage();
  try {
    await f.join(member, "explorer");
    // SUPREPLY-03: Support is in the standard footer.
    await member.goto(f.origin + "/learn");
    await member
      .getByRole("navigation", { name: "Site links" })
      .getByRole("link", { name: "Support", exact: true })
      .click();
    await expect(member).toHaveURL(f.origin + "/support");
    await member.getByRole("link", { name: "New private request" }).click();
    await member
      .getByLabel("Subject (up to 120 characters)")
      .fill("Invented: where is lesson two?");
    await member
      .getByLabel("Your sample request (up to 2,000 characters)")
      .fill("INVENTED-QUESTION-866");
    await member
      .getByLabel(
        "I used only invented or sample information and want to send this private request.",
      )
      .check();
    await member
      .getByRole("button", { name: "Send private sample request" })
      .click();
    await expect(
      member.getByRole("heading", { name: "Private support receipt" }),
    ).toBeVisible();
    const requestId = new URL(member.url()).pathname.split("/").at(-1)!;
    // SUPREPLY-02: an open request says staff act next.
    await expect(member.locator(".support-next")).toHaveText(
      "Waiting for staff to reply. You don’t need to do anything; the reply will appear on this page. There is no guaranteed response time.",
    );
    await expect(
      member.getByRole("link", { name: "Open a new request" }),
    ).toHaveCount(0);

    await f.verifyAdmin();
    await page.goto(f.origin + "/admin");
    await page.getByRole("button", { name: "Enter administration" }).click();
    await page.goto(f.origin + "/operator/support-assignment/inbox");
    const item = page.locator(`[data-intake-request="${requestId}"]`);
    await item
      .getByLabel(
        `I will answer request ${requestId} myself until my administrator session ends.`,
      )
      .check();
    await item
      .getByRole("button", { name: "Answer this request myself" })
      .click();
    await page.getByRole("link", { name: "Open the request" }).click();
    await page
      .getByLabel("Member-visible reply (up to 2,000 characters)")
      .fill("INVENTED-REPLY-866: lesson two is under Learning.");
    await page.getByLabel("Send this reply to the member.").check();
    await page
      .getByRole("button", { name: "Send member-visible reply" })
      .click();
    await expect(page.locator("[data-support-message=reply]")).toContainText(
      "INVENTED-REPLY-866",
    );

    // SUPREPLY-01: the student reads the reply and is offered a new request;
    // there is no way to answer on this one.
    await member.reload();
    await expect(member.locator("[data-support-reply]")).toContainText(
      "INVENTED-REPLY-866: lesson two is under Learning.",
    );
    await expect(member.locator(".support-next")).toHaveText(
      "Staff replied below. Each request has one answer: to reply or ask something else, open a new request.",
    );
    await expect(member.locator("textarea")).toHaveCount(0);
    expect(
      await member.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await member.screenshot({
      path: test.info().outputPath("support-reply.png"),
      fullPage: true,
    });
    await member.getByRole("link", { name: "Open a new request" }).click();
    await expect(
      member.getByRole("heading", {
        name: /^New private (sample )?support request$/,
      }),
    ).toBeVisible();
  } finally {
    await memberContext.close();
    await closeLoopback(f.server);
  }
});
