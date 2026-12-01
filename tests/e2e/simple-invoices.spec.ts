import { expect, test, type Page } from "@playwright/test";
import { reviewedContentFixture } from "../support/reviewed-content-browser.ts";
import { simpleInvoiceStore } from "../../src/simple-invoice-store.ts";
import {
  signTestProviderEvent,
  TEST_PROVIDER_PATH,
  TEST_PROVIDER_SIGNATURE,
} from "../../src/test-provider-events.ts";
import { openInvoicePanel } from "../support/invoice-panels.ts";
import { pdfText } from "../support/pdf-text.ts";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
// Staff credentials remain outside browser traces and captures.
test.use({ trace: "off" });
type Fixture = Awaited<ReturnType<typeof reviewedContentFixture>>;
async function offer(f: Fixture, member: Page, cadence = "one_time") {
  await f.publishFixture();
  const admin = await f.staff("platform_admin");
  await member.goto(f.origin + "/account");
  const reference = await member.locator("code").first().textContent();
  if (!reference) throw Error("Student reference missing");
  await admin.page.goto(f.origin + "/staff");
  await admin.page
    .getByRole("navigation", { name: "Administration", exact: true })
    .getByRole("link", { name: "Invoices", exact: true })
    .click();
  // INVOICELIST-01/#854: course billing sits closed in More actions below the table.
  await admin.page.getByText("More actions", { exact: true }).click();
  await admin.page
    .getByLabel("Student", { exact: true })
    .selectOption(reference);
  for (const [id, amount] of [
    ["FND-001", "10.00"],
    ["FND-002", "20.00"],
  ]) {
    await admin.page
      .locator(`input[name="courses"][value='["${id}",2]']`)
      .check();
    await admin.page.locator(`input[name="amount_${id}_2"]`).fill(amount!);
  }
  await admin.page.getByLabel("Billing", { exact: true }).selectOption(cadence);
  const date = (
    await f.pool.query<{ day: string }>(
      "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS day",
    )
  ).rows[0]!.day;
  await admin.page.getByLabel("Starts on", { exact: true }).fill(date);
  await admin.page
    .getByLabel("Configured tax amount per invoice (CAD)")
    .fill("0.00");
  await admin.page
    .getByRole("button", { name: "Prepare course billing proposal" })
    .click();
  await member.getByRole("link", { name: "Invoices", exact: true }).click();
  await expect(
    member.getByRole("heading", { name: "Course bundle" }),
  ).toBeVisible();
  return { admin, date, reference };
}
async function accept(member: Page, cadence = "one-time") {
  await member
    .getByLabel("Invoice recipient name")
    .fill("陳 · Invented student");
  await member
    .getByLabel("Invoice email")
    .fill("invented-student@example.invalid");
  await member
    .getByRole("checkbox", {
      name: new RegExp(`I accept these exact courses and ${cadence}`),
    })
    .check();
  await member
    .getByRole("button", { name: "Accept courses and create invoice" })
    .click();
  await expect(
    member.getByRole("heading", { name: "Invoice", exact: true }),
  ).toBeVisible();
  return member.url().split("/").at(-1)!;
}
test("[L266] registered student accepts two courses on one printable individual invoice and staff records offline funds", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const member = await f.member();
    const { admin, date } = await offer(f, member);
    await expect(
      member.getByText("Total: CAD 30.00", { exact: true }),
    ).toBeVisible();
    await member.screenshot({
      path: info.outputPath("course-proposal.png"),
      fullPage: true,
    });
    const invoiceId = await accept(member);
    await expect(
      member.getByRole("table", { name: "Included courses" }),
    ).toContainText("FND-001 version 2");
    await expect(
      member.getByRole("table", { name: "Included courses" }),
    ).toContainText("FND-002 version 2");
    await expect(
      member.getByText("SAMPLE · NOT PAYABLE", { exact: true }),
    ).toBeVisible();
    await member.emulateMedia({ media: "print" });
    await expect(member.locator(".invoice-controls")).toBeHidden();
    await expect(member.locator(".invoice-document")).toBeVisible();
    await member.emulateMedia({ media: "screen" });
    await admin.page.goto(f.origin + "/operator/invoices/" + invoiceId);
    // #854 PAGE854-01..04: number and status first, What's next opens Send.
    const staff = admin.page;
    await expect(staff.getByRole("heading", { level: 1 })).toHaveText(
      /^Invoice SAMPLE-\d{4,}$/,
    );
    await expect(staff.locator(".invoice-state .badge")).toHaveText("Unpaid");
    await expect(staff.locator(".invoice-delivery")).toHaveText("Not sent");
    // #877 PDFDL-01/02: Download PDF saves the server-built invoice PDF.
    await staff.screenshot({
      path: info.outputPath("admin-invoice-download-pdf.png"),
    });
    const downloading = staff.waitForEvent("download");
    await staff
      .getByRole("link", { name: "Download PDF", exact: true })
      .click();
    const pdf = await downloading;
    expect(pdf.suggestedFilename()).toMatch(/^SAMPLE-\d{4,}\.pdf$/);
    const pdfBody = pdfText(await readFile((await pdf.path())!));
    for (const expected of [
      "SAMPLE · NOT PAYABLE",
      `# ${pdf.suggestedFilename().slice(0, -4)}`,
      "? · Invented student",
      "FND-001 version 2",
      "FND-002 version 2",
      "Total CAD 30.00",
      "This sample cannot be paid.",
    ])
      expect(pdfBody).toContain(expected);
    await expect(staff.locator(".whats-next")).toContainText(
      "Not sent yet. Send it to 陳 · Invented student.",
    );
    await expect(staff.locator("section#send")).toBeVisible();
    await expect(staff.locator("section#payment")).toBeHidden();
    // The actions stay one row; a chosen panel opens below the whole bar.
    const bar = staff.locator(".invoice-actions");
    const tops = async () =>
      bar
        .locator(":scope > *")
        .evaluateAll((items) =>
          items.map((item) => Math.round(item.getBoundingClientRect().top)),
        );
    expect(new Set(await tops()).size).toBe(1);
    await openInvoicePanel(staff, "payment");
    await expect(staff.locator("section#send")).toBeHidden();
    expect(new Set(await tops()).size).toBe(1);
    expect(
      (await staff.locator("section#payment").boundingBox())!.y,
    ).toBeGreaterThan((await bar.boundingBox())!.y + 40);
    await openInvoicePanel(staff, "send");
    await expect(staff.locator("section#payment")).toBeHidden();
    await staff
      .getByRole("checkbox", {
        name: "Simulate delivery only; no email will be sent.",
      })
      .check();
    await staff.getByRole("button", { name: "Simulate invoice email" }).click();
    await expect(staff.locator(".invoice-delivery")).toHaveText("Simulated");
    await expect(staff.locator(".whats-next")).toContainText(
      "Record a payment when it arrives.",
    );
    await expect(staff.locator("section#payment")).toBeVisible();
    await expect(staff.locator("section#send")).toBeHidden();
    await expect(staff.locator(".invoice-timeline")).toContainText(
      "Delivery simulated; no email sent",
    );
    for (const amount of ["10.00", "20.00"]) {
      await openInvoicePanel(admin.page, "payment");
      await admin.page.getByLabel("Amount received (CAD)").fill(amount);
      await admin.page.getByLabel("Received on", { exact: true }).fill(date);
      await admin.page
        .getByLabel("Evidence reference")
        .first()
        .fill("Invented bank reference");
      await admin.page
        .getByRole("checkbox", {
          name: "I verified these funds were received for this exact invoice.",
        })
        .check();
      await admin.page
        .getByRole("button", { name: "Record offline payment" })
        .click();
      await member.reload();
      const paid = member
        .locator("dt")
        .filter({ hasText: "Recorded payment" })
        .locator("+ dd");
      await expect(paid).toHaveText(
        amount === "10.00" ? "CAD 10.00" : "CAD 30.00",
      );
    }
    await expect(staff.locator(".invoice-state .badge")).toHaveText("Paid");
    await expect(staff.locator(".whats-next")).toContainText(
      "Paid in full on ",
    );
    await expect(staff.locator(".invoice-timeline li")).toHaveCount(4);
    await expect(staff.locator(".invoice-timeline")).toContainText(
      "Payment received · CAD 20.00",
    );
    expect(
      await staff.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    // Print shows the document alone.
    await staff.emulateMedia({ media: "print" });
    for (const hidden of [
      ".invoice-header",
      ".invoice-actions",
      ".whats-next",
      ".invoice-timeline",
      ".admin-menu",
    ])
      await expect(staff.locator(hidden)).toBeHidden();
    await expect(staff.locator(".invoice-document")).toBeVisible();
    await staff.emulateMedia({ media: "screen" });
    // #854 LIST854: totals and status views; the number opens the invoice.
    await admin.page.goto(f.origin + "/operator/invoices");
    await expect(
      admin.page.getByRole("link", { name: /^Outstanding CAD \d+\.\d{2}/ }),
    ).toBeVisible();
    // #856: the Outstanding card splits real money by age.
    await expect(admin.page.locator(".invoice-aging")).toHaveText([
      /^Not yet due CAD \d+\.\d{2}$/,
      /^1–30 days overdue CAD \d+\.\d{2}$/,
      /^Over 30 days overdue CAD \d+\.\d{2}$/,
    ]);
    const views = admin.page.getByRole("navigation", { name: "Invoice views" });
    await expect(
      views.getByRole("link", { name: /^Overdue \(\d+\)$/ }),
    ).toBeVisible();
    await views.getByRole("link", { name: /^Paid \(\d+\)$/ }).click();
    await expect(admin.page).toHaveURL(/\/operator\/invoices\?status=paid$/);
    await expect(
      views.getByRole("link", { name: /^Paid \(\d+\)$/ }),
    ).toHaveAttribute("aria-current", "page");
    const number = admin.page.locator(
      `a[href$="/operator/invoices/${invoiceId}"]`,
    );
    const row = admin.page.locator("tr").filter({ has: number });
    await expect(row.locator(".badge")).toHaveText("Paid");
    await expect(row).toContainText("Simulated");
    expect(
      await admin.page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await admin.page.screenshot({
      path: info.outputPath("invoice-list.png"),
      fullPage: true,
    });
    await number.click();
    await expect(admin.page).toHaveURL(
      new RegExp(`/operator/invoices/${invoiceId}$`),
    );
    // The number opens the same invoice page, paid and with nothing to do.
    await expect(staff.locator(".invoice-state .badge")).toHaveText("Paid");
    await expect(staff.locator(".action-panel.suggested")).toHaveCount(0);
    await member.screenshot({
      path: info.outputPath("individual-invoice.png"),
      fullPage: true,
    });
    await member
      .getByRole("link", { name: "All invoices", exact: true })
      .click();
    await expect(member.getByText(/CAD 30.00 — Paid/)).toBeVisible();
    expect(
      await member.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  } finally {
    await f.close();
  }
});
test("[L267] monthly course agreement requires explicit acceptance and cancellation stops future invoices", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const member = await f.member();
    await offer(f, member, "monthly");
    await expect(
      member.getByText("Total each month: CAD 30.00", { exact: true }),
    ).toBeVisible();
    await accept(member, "monthly recurring invoices");
    await expect(
      member.getByText(/Recurring billing · Period starts/),
    ).toBeVisible();
    await member
      .getByRole("link", { name: "All invoices", exact: true })
      .click();
    await member
      .getByRole("checkbox", {
        name: "Stop future invoices; retain already issued invoices.",
      })
      .check();
    await member.getByRole("button", { name: "Cancel future billing" }).click();
    await expect(
      member.getByText("SAMPLE · NOT PAYABLE · cancelled", { exact: true }),
    ).toBeVisible();
    expect(
      await simpleInvoiceStore(f.pool, {
        sample: true,
        issuer: "Unused",
        instructions: "Unused",
      }).generateScheduled(),
    ).toEqual({ kind: "ready", value: { created: 0 } });
    await expect(member.locator(".invoice-list a")).toHaveCount(1);
  } finally {
    await f.close();
  }
});
test("[L268] private invoices deny outsiders and unpaid corrections retain the original document", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const member = await f.member();
    const { admin } = await offer(f, member);
    const invoiceId = await accept(member);
    const outsider = await f.member();
    await outsider.goto(member.url());
    await expect(
      outsider.getByRole("heading", { name: "Invoice request not confirmed" }),
    ).toBeVisible();
    await expect(outsider.locator(".invoice-document")).toHaveCount(0);
    await member.goto(f.origin + "/operator/invoices/" + invoiceId);
    await expect(member.locator(".invoice-document")).toHaveCount(0);
    // #877 PDFDL-04: the owning student is refused the administrator's PDF.
    const refused = await member.goto(
      f.origin + "/operator/invoices/" + invoiceId + "/pdf",
    );
    expect(refused!.status()).toBe(403);
    expect(refused!.headers()["content-type"]).toMatch(/^text\/html/);
    await expect(
      member.getByRole("heading", { name: "Invoice request not confirmed" }),
    ).toBeVisible();
    await admin.page.goto(f.origin + "/operator/invoices/" + invoiceId);
    await openInvoicePanel(admin.page, "void");
    await admin.page
      .getByLabel("Reason", { exact: true })
      .fill("Wrong course bundle");
    await admin.page
      .getByRole("checkbox", { name: /Void this unpaid invoice/ })
      .check();
    await admin.page
      .getByRole("button", { name: "Void unpaid invoice" })
      .click();
    await member.goto(f.origin + "/account/purchases/invoices/" + invoiceId);
    await expect(
      member.getByText("VOID · No payment due", { exact: true }),
    ).toBeVisible();
    await expect(
      member.getByRole("table", { name: "Included courses" }),
    ).toContainText("FND-001 version 2");
  } finally {
    await f.close();
  }
});

test("[L357] a student downloads their own invoice as the same PDF the administrator gets, and no one else's", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const member = await f.member();
    const { admin } = await offer(f, member);
    const invoiceId = await accept(member);
    // #878 SPDF-03: Download PDF replaces the print hint.
    const controls = member.locator(".invoice-controls");
    await expect(
      controls.getByRole("link", { name: "Download PDF", exact: true }),
    ).toBeVisible();
    await expect(controls).not.toContainText("Print command");
    await member.screenshot({
      path: info.outputPath("student-invoice-download-pdf.png"),
      fullPage: true,
    });
    // SPDF-01: the downloaded PDF is the administrator's, text for text.
    const downloading = member.waitForEvent("download");
    await controls
      .getByRole("link", { name: "Download PDF", exact: true })
      .click();
    const pdf = await downloading;
    expect(pdf.suggestedFilename()).toMatch(/^SAMPLE-\d{4,}\.pdf$/);
    const own = pdfText(await readFile((await pdf.path())!));
    for (const expected of [
      "SAMPLE · NOT PAYABLE",
      `# ${pdf.suggestedFilename().slice(0, -4)}`,
      "FND-001 version 2",
      "Total CAD 30.00",
    ])
      expect(own).toContain(expected);
    const staffCopy = await admin.page.request.get(
      f.origin + "/operator/invoices/" + invoiceId + "/pdf",
    );
    expect(staffCopy.status()).toBe(200);
    expect(pdfText(await staffCopy.body())).toBe(own);
    // SPDF-02: another student gets the same refusal as for a made-up invoice.
    const outsider = await f.member();
    const pdfPath = "/account/purchases/invoices/" + invoiceId + "/pdf";
    const refused = await outsider.request.get(f.origin + pdfPath);
    const missing = await outsider.request.get(
      f.origin + "/account/purchases/invoices/" + randomUUID() + "/pdf",
    );
    expect(refused.status()).toBe(404);
    expect(missing.status()).toBe(404);
    expect(refused.headers()["content-type"]).toMatch(/^text\/html/);
    expect(refused.headers()["content-disposition"]).toBeUndefined();
    expect(await refused.text()).toBe(await missing.text());
    await outsider.goto(f.origin + pdfPath);
    await expect(
      outsider.getByRole("heading", { name: "Invoice request not confirmed" }),
    ).toBeVisible();
  } finally {
    await f.close();
  }
});

test("[L304] staff records offline funds and refunds that the member sees as manual and unverified", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const member = await f.member();
    const { admin, date } = await offer(f, member);
    const invoiceId = await accept(member);
    const staffPage = admin.page;
    await staffPage.goto(f.origin + "/operator/invoices/" + invoiceId);
    await expect(
      staffPage.getByRole("button", { name: "Record offline refund" }),
    ).toHaveCount(0);
    await openInvoicePanel(staffPage, "payment");
    await staffPage.getByLabel("Amount received (CAD)").fill("30.00");
    await staffPage.getByLabel("Received on", { exact: true }).fill(date);
    await staffPage
      .getByLabel("Evidence reference")
      .fill("Invented transfer reference");
    await staffPage
      .getByRole("checkbox", { name: /I verified these funds/ })
      .check();
    await staffPage
      .getByRole("button", { name: "Record offline payment" })
      .click();
    await member.reload();
    const record = member.getByRole("table", {
      name: "Recorded receipts and refunds",
    });
    await expect(record).toContainText("Invented transfer reference");
    await expect(
      member.getByText(
        "Recorded manually by staff when the offline payment was received.",
      ),
    ).toBeVisible();
    await expect(member.getByText("Recorded by")).toHaveCount(0);
    await expect(
      staffPage.getByRole("table", {
        name: "Recorded receipts and refunds",
      }),
    ).toContainText("Staff account");
    for (const [amount, status] of [
      ["10.00", "Partly refunded"],
      ["20.00", "Refunded"],
    ] as const) {
      await openInvoicePanel(staffPage, "refund");
      await staffPage.getByLabel("Amount refunded (CAD)").fill(amount);
      await staffPage.getByLabel("Refunded on").fill(date);
      await staffPage
        .locator('form[action$="/refund"]')
        .getByLabel("Evidence reference")
        .fill("Invented refund " + amount);
      await staffPage
        .getByRole("checkbox", { name: /I confirm this refund was sent/ })
        .check();
      await staffPage
        .getByRole("button", { name: "Record offline refund" })
        .click();
      await member.goto(f.origin + "/account/purchases");
      await expect(
        member.getByRole("listitem").filter({ hasText: status }),
      ).toBeVisible();
      await member.goto(f.origin + "/account/purchases/invoices/" + invoiceId);
      await expect(
        member
          .locator("dt")
          .filter({ hasText: "Recorded payment" })
          .locator("+ dd"),
      ).toHaveText("CAD 30.00");
      await expect(
        member.locator("dt").filter({ hasText: "Balance" }).locator("+ dd"),
      ).toHaveText("CAD 0.00");
    }
    await expect(
      member
        .locator("dt")
        .filter({ hasText: "Recorded refund" })
        .locator("+ dd"),
    ).toHaveText("CAD 30.00");
    await expect(
      staffPage.getByRole("button", { name: "Record offline refund" }),
    ).toHaveCount(0);
    expect(
      await member.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    for (const reader of [staffPage, member]) {
      await expect(
        reader.getByRole("cell", { name: "Refund", exact: true }).first(),
      ).toHaveCSS("white-space", "nowrap");
    }
    expect(
      await staffPage.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    await member.screenshot({
      path: info.outputPath("manual-refund-invoice.png"),
      fullPage: true,
    });
  } finally {
    await f.close();
  }
});
test("[L308] administrator reconciles an invoice against recorded cash and a reversal, and other roles are refused", async ({
  browser,
}, info) => {
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
  });
  try {
    const member = await f.member();
    const { admin, date } = await offer(f, member);
    const invoiceId = await accept(member);
    const staffPage = admin.page;
    await staffPage.goto(f.origin + "/operator/invoices/" + invoiceId);
    await openInvoicePanel(staffPage, "payment");
    await staffPage.getByLabel("Amount received (CAD)").fill("20.00");
    await staffPage.getByLabel("Received on", { exact: true }).fill(date);
    await staffPage
      .getByLabel("Evidence reference")
      .first()
      .fill("Invented private reference");
    await staffPage
      .getByRole("checkbox", { name: /I verified these funds/ })
      .check();
    await staffPage
      .getByRole("button", { name: "Record offline payment" })
      .click();
    await openInvoicePanel(staffPage, "refund");
    await staffPage.getByLabel("Amount refunded (CAD)").fill("5.00");
    await staffPage.getByLabel("Refunded on").fill(date);
    await staffPage
      .locator('form[action$="/refund"]')
      .getByLabel("Evidence reference")
      .fill("Invented private refund");
    await staffPage
      .getByRole("checkbox", { name: /I confirm this refund was sent/ })
      .check();
    await staffPage
      .getByRole("button", { name: "Record offline refund" })
      .click();
    await staffPage.goto(f.origin + "/staff");
    await staffPage
      .getByRole("link", {
        name: "Invoice and cash reconciliation",
        exact: true,
      })
      .click();
    await expect(
      staffPage.getByRole("heading", {
        name: "Invoice and cash reconciliation",
      }),
    ).toBeVisible();
    const sample = staffPage.locator('[data-invoice-group="sample"]'),
      field = (name: string) => sample.locator(`[data-field="${name}"]`);
    await expect(
      sample.getByRole("heading", { name: "Sample invoices · Test data" }),
    ).toBeVisible();
    await expect(field("invoiced")).toHaveText("CAD 30.00");
    await expect(field("receipts")).toHaveText("CAD 20.00");
    await expect(field("refunds")).toHaveText("CAD 5.00");
    await expect(field("net")).toHaveText("CAD 15.00");
    await expect(field("unpaid")).toHaveText("CAD 10.00");
    await expect(field("mismatched")).toHaveText("0");
    await expect(
      staffPage
        .locator('[data-invoice-group="configured"]')
        .locator('[data-field="share"]'),
    ).toHaveText("Not applicable: nothing invoiced");
    const row = staffPage.locator(`[data-flagged-invoice="${invoiceId}"]`);
    await expect(row).toContainText("Reversal: partly refunded");
    await expect(staffPage.locator("body")).not.toContainText(
      "Invented private",
    );
    expect(
      await staffPage.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await staffPage.screenshot({
      path: info.outputPath("invoice-reconciliation.png"),
      fullPage: true,
    });
    await row.getByRole("link").click();
    await expect(staffPage).toHaveURL(new RegExp(invoiceId));
    const operator = await f.staff("operator");
    for (const denied of [operator.page, member]) {
      const response = await denied.goto(
        f.origin + "/operator/invoice-reconciliation",
      );
      expect(response?.status()).toBe(403);
      await expect(denied.locator("main")).not.toContainText("CAD");
    }
  } finally {
    await f.close();
  }
});
test("[L309] signed test events reconcile out of order and read as simulated to member and staff", async ({
  browser,
}, info) => {
  const key = "invented-browser-test-provider-key-01";
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
    testProviderKey: key,
  });
  try {
    const member = await f.member();
    const { admin } = await offer(f, member);
    const invoiceId = await accept(member);
    const deliver = (change: Record<string, unknown>, using = key) => {
      const body = JSON.stringify({
        id: `evt-${String(change.type).replace(".", "-")}`,
        invoiceId,
        paymentRef: "pay-1",
        occurredAt: "2026-11-01T12:00:00.000Z",
        ...change,
      });
      return member.request.post(f.origin + TEST_PROVIDER_PATH, {
        headers: {
          "Content-Type": "application/json",
          [TEST_PROVIDER_SIGNATURE]: signTestProviderEvent(using, body),
        },
        data: body,
      });
    };
    const payment = { type: "payment.succeeded", amountCents: 3000 };
    expect(
      (await deliver(payment, "another-invented-key-0123456789abcde")).status(),
    ).toBe(401);
    await member.reload();
    // #906: with nothing recorded there is no Recorded payment line.
    await expect(
      member.locator("dt").filter({ hasText: "Recorded payment" }),
    ).toHaveCount(0);
    await expect(member.getByText("Service (simulated)")).toHaveCount(0);
    const refund = { type: "refund.succeeded", amountCents: 1000 };
    expect(await (await deliver(refund)).json()).toEqual({ outcome: "held" });
    await member.reload();
    await expect(member.getByText("Test event not applied")).toBeVisible();
    // SVC-07: a held refund leaves the simulated service awaiting payment.
    const service = (page: typeof member) => page.locator(".invoice-service");
    await expect(service(member)).toHaveText("Awaiting payment");
    expect(await (await deliver(payment)).json()).toEqual({
      outcome: "receipt",
    });
    expect(
      await (
        await deliver({ type: "payment.failed", amountCents: 3000 })
      ).json(),
    ).toEqual({ outcome: "failure" });
    await member.reload();
    const record = member.getByRole("table", {
      name: "Recorded receipts and refunds",
    });
    await expect(record).toContainText("Test receipt");
    await expect(record).toContainText("Test refund");
    await expect(record).toContainText("Test payment failed");
    await expect(record).not.toContainText("Test event not applied");
    await expect(
      member
        .locator("dt")
        .filter({ hasText: "Recorded payment" })
        .locator("+ dd"),
    ).toHaveText("CAD 30.00");
    await expect(
      member
        .locator("dt")
        .filter({ hasText: "Recorded refund" })
        .locator("+ dd"),
    ).toHaveText("CAD 10.00");
    await expect(
      member.getByText(/No payment provider checked them and no money moved/),
    ).toBeVisible();
    await expect(member.getByText("Recorded by")).toHaveCount(0);
    // SVC-03/07: the payment applied the waiting refund, so the service is withdrawn.
    await expect(service(member)).toContainText(
      "Withdrawn after a test refund on",
    );
    await expect(
      member.getByText(/It provides nothing and grants no access/),
    ).toBeVisible();
    await admin.page.goto(f.origin + "/operator/invoices/" + invoiceId);
    await expect(
      admin.page.getByRole("table", { name: "Recorded receipts and refunds" }),
    ).toContainText("Signed test event");
    await expect(service(admin.page)).toContainText("Withdrawn");
    await admin.page.goto(f.origin + "/operator/changes");
    await expect(
      admin.page.getByText(
        /A signed test event recorded a simulated test refund/,
      ),
    ).toBeVisible();
    // CHANGELOG-13: the current local-credential administrator who offered
    // the plan is reading this page, so it isn't "a former administrator".
    await expect(
      admin.page.getByText(
        /An administrator with no name set offered .+ a course plan/,
      ),
    ).toBeVisible();
    await expect(admin.page.getByText("A former administrator")).toHaveCount(0);
    for (const page of [member, admin.page]) {
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
    }
  } finally {
    await f.close();
  }
});
test("[L311] administrator reconciles signed test events and metered test AI requests apart from collected cash", async ({
  browser,
}, info) => {
  const key = "invented-browser-reconciliation-key-01";
  const f = await reviewedContentFixture(browser, info, {
    sampleInvoices: true,
    testProviderKey: key,
  });
  try {
    const member = await f.member();
    const { admin } = await offer(f, member);
    const invoiceId = await accept(member);
    const deliver = async (id: string, change: Record<string, unknown>) => {
      const body = JSON.stringify({
        id,
        invoiceId,
        paymentRef: "pay-recon",
        occurredAt: "2026-11-01T12:00:00.000Z",
        ...change,
      });
      const response = await member.request.post(
        f.origin + TEST_PROVIDER_PATH,
        {
          headers: {
            "Content-Type": "application/json",
            [TEST_PROVIDER_SIGNATURE]: signTestProviderEvent(key, body),
          },
          data: body,
        },
      );
      return (await response.json()).outcome;
    };
    // RECON-14: a refund held before its payment, then applied once it arrives.
    expect(
      await deliver("evt-recon-refund", {
        type: "refund.succeeded",
        amountCents: 1000,
      }),
    ).toBe("held");
    expect(
      await deliver("evt-recon-payment", {
        type: "payment.succeeded",
        amountCents: 3000,
      }),
    ).toBe("receipt");
    // A second payment on a paid invoice is held and never applied.
    expect(
      await deliver("evt-recon-extra", {
        type: "payment.succeeded",
        amountCents: 3000,
        paymentRef: "pay-extra",
      }),
    ).toBe("held");
    const page = admin.page;
    await page.goto(f.origin + "/operator/invoice-reconciliation");
    const events = page.locator("[data-test-events]");
    await expect(
      events.getByRole("heading", { name: "Signed test events · Test data" }),
    ).toBeVisible();
    await expect(events.getByRole("status")).toContainText(
      "Some signed test events are held and not applied.",
    );
    await expect(events.locator('[data-field="test.receipts"]')).toHaveText(
      "CAD 30.00",
    );
    await expect(events.locator('[data-field="test.refunds"]')).toHaveText(
      "CAD 10.00",
    );
    await expect(events.locator('[data-field="test.waiting"]')).toHaveText(
      "CAD 30.00",
    );
    await expect(
      events.locator('[data-field="test.appliedAfterHold"]'),
    ).toHaveText("1");
    // RECON-13: none of it is collected cash.
    const sample = page.locator('[data-invoice-group="sample"]');
    await expect(sample.locator('[data-field="net"]')).toHaveText("CAD 0.00");
    await expect(sample.locator('[data-field="simulatedReceipts"]')).toHaveText(
      "CAD 30.00",
    );
    // RECON-15: no metered test AI requests in this fixture.
    const requests = page.locator("[data-ai-requests]");
    await expect(requests.getByRole("status")).toHaveText(
      "No metered test AI requests to compare.",
    );
    await expect(requests).toContainText(
      "Simulated points at invented rates, not money",
    );
    // RECON-19: no event or member identifier, and nothing private, is shown.
    const text = (await page.locator("main").textContent()) ?? "";
    expect(text).not.toContain("evt-recon");
    expect(text).not.toContain("pay-recon");
    expect(text).not.toContain("Invented private");
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath("request-reconciliation.png"),
      fullPage: true,
    });
    const operator = await f.staff("operator");
    const denied = await operator.page.goto(
      f.origin + "/operator/invoice-reconciliation",
    );
    expect(denied?.status()).toBe(403);
    await expect(operator.page.locator("main")).not.toContainText("points");
  } finally {
    await f.close();
  }
});
