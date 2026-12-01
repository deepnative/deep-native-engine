import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../../src/runtime.ts";
import { COOKIE } from "../../src/session.ts";
import { store } from "../../src/store.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import { testPool } from "../support/database.ts";

// #911 (owner, 1 December 2026): My account's Delete opens a separate
// confirmation page. Only typing DELETE and pressing the red button deletes.
// Everything here is invented; the unpaid invoice is dated 2015, so once its
// account is gone its retention has ended and the test can remove it.
const pool = testPool(),
  members = store(pool);
test.afterAll(async () => pool.end());

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const focusedId = (page: Page) =>
  page.evaluate(() => document.activeElement?.id ?? "");
const focusedText = (page: Page) =>
  page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
async function tabTo(page: Page, done: () => Promise<boolean>) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    if (await done()) return;
  }
  throw Error("Not reachable with the keyboard");
}
const exists = async (id: string) =>
  (await pool.query("SELECT 1 FROM principals WHERE id=$1", [id])).rowCount ===
  1;

test("[L362] DELCONF-01..06 a student confirms on a separate page by typing DELETE, keyboard-only at 375px wide", async ({
  page,
}) => {
  const storage = await mkdtemp(join(tmpdir(), "dne-delete-confirm-"));
  let running: Awaited<ReturnType<typeof start>> | undefined;
  let owner: string | undefined;
  const invoiceId = randomUUID();
  try {
    running = await start({
      ...process.env,
      DNE_DATABASE_URL: process.env.DNE_TEST_DATABASE_URL,
      DNE_APP_MODE: "test",
      DNE_PORT: "0",
      DNE_PRIVATE_STORAGE_ROOT: storage,
    });
    const origin = running.origin;
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin);
    await page.getByLabel("Display name").fill("Invented confirming learner");
    await page.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(page, "everyday");
    await page.getByRole("button", { name: "Start my learning path" }).click();
    const token = (await page.context().cookies()).find(
      (c) => c.name === COOKIE,
    )!.value;
    const session = await members.session(token);
    if (session.kind !== "active") throw Error("Invented member unavailable");
    owner = session.learner.id;

    // DELCONF-01/02: no checkbox on My account; the link opens the page, which
    // lists what goes and what stays, and deletes nothing. No unpaid invoice,
    // no warning.
    await page.goto(`${origin}/account`);
    await expect(
      page.locator('.account-delete input[type="checkbox"]'),
    ).toHaveCount(0);
    const deleteLink = page.getByRole("link", {
      name: "Delete this preview",
      exact: true,
    });
    await deleteLink.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${origin}/account/delete`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Delete this preview?" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "What is deleted" }),
    ).toBeVisible();
    await expect(
      page.getByText("Your coaching hours and drafts"),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "What is kept" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Issued invoices, for 6 years for tax records, no longer linked to your account",
      ),
    ).toBeVisible();
    await expect(page.locator(".delete-unpaid")).toHaveCount(0);
    expect(await noSidewaysScroll(page)).toBe(true);
    expect(await exists(owner)).toBe(true);

    // DELCONF-05: Keep this preview, by keyboard, returns with nothing changed.
    await tabTo(
      page,
      async () => (await focusedText(page)) === "Keep this preview",
    );
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${origin}/account#your-data`);
    expect(await exists(owner)).toBe(true);

    // DELCONF-02: with an unpaid invoice, the page warns it stays owing.
    await pool.query(
      "INSERT INTO simple_invoices(id,owner_id,cycle,document,sample,total_cents) VALUES($1,$2,0,$3,false,11300)",
      [
        invoiceId,
        owner,
        {
          number: `INV-DELCONF-${invoiceId.slice(0, 8)}`,
          issuedOn: "2015-03-15",
          issuer: "Deep Native Inc.",
          billedTo: "Invented confirming learner",
          recipientEmail: "invented-delconf@example.invalid",
        },
      ],
    );
    await page.goto(`${origin}/account/delete`);
    const warning = page.locator(".delete-unpaid");
    await expect(warning).toContainText("You have an unpaid invoice");
    await expect(warning).toContainText("it stays owing and is kept");
    await expect(
      warning.getByRole("link", { name: "info@deepnative.io" }),
    ).toHaveAttribute("href", "mailto:info@deepnative.io");
    expect(await noSidewaysScroll(page)).toBe(true);

    // DELCONF-03/06: by keyboard, a lower-case word re-shows the page with an
    // error and deletes nothing; then an empty one.
    await tabTo(page, async () => (await focusedId(page)) === "delete_confirm");
    await page.keyboard.type("delete");
    await page.keyboard.press("Tab");
    expect(await focusedText(page)).toBe("Permanently delete this preview");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert")).toContainText(
      "Type DELETE in capital letters to delete this preview. Nothing was deleted.",
    );
    await expect(page.getByLabel("Type DELETE to confirm")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(page.locator(".delete-unpaid")).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    expect(await exists(owner)).toBe(true);
    await page
      .getByRole("button", { name: "Permanently delete this preview" })
      .click();
    await expect(page.getByRole("alert")).toBeVisible();
    expect(await exists(owner)).toBe(true);

    // DELCONF-05: a POST without the confirmation deletes nothing.
    const bare = await page.request.post(`${origin}/delete`, {
      headers: { Origin: origin },
      form: {
        csrf: await page.locator('input[name="csrf"]').first().inputValue(),
      },
    });
    expect(bare.status()).toBe(422);
    expect(await exists(owner)).toBe(true);

    // DELCONF-04/06: typing DELETE and pressing the red button, by keyboard,
    // deletes, signs out and names what is kept.
    await tabTo(page, async () => (await focusedId(page)) === "delete_confirm");
    await page.keyboard.type("DELETE");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("status").filter({ hasText: "were deleted" }),
    ).toContainText("Not everything is erased yet.");
    // Signed out: the deleted session no longer opens the account.
    expect((await members.session(token)).kind).not.toBe("active");
    const cookie = (await page.context().cookies()).find(
      (c) => c.name === COOKIE,
    );
    expect(cookie?.value).not.toBe(token);
    expect(await exists(owner)).toBe(false);
    owner = undefined;
    // The unpaid invoice is kept, no longer linked to the account.
    expect(
      (
        await pool.query<{ owner_id: string | null }>(
          "SELECT owner_id FROM simple_invoices WHERE id=$1",
          [invoiceId],
        )
      ).rows,
    ).toEqual([{ owner_id: null }]);
  } finally {
    if (owner) await members.remove(owner).catch(() => undefined);
    await pool
      .query("DELETE FROM simple_invoices WHERE id=$1", [invoiceId])
      .catch(() => undefined);
    await running?.close();
    await rm(storage, { recursive: true, force: true });
  }
});
