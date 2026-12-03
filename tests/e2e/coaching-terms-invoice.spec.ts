import { openStartedPeriods } from "../support/billing-periods.ts";
import { chooseLearningGoal } from "../support/choose-learning-goal.ts";
import {
  test,
  expect,
  devices,
  type Browser,
  type TestInfo,
} from "@playwright/test";
import { Pool } from "pg";
import { randomBytes } from "node:crypto";
import { app } from "../../src/app.ts";
import { migrate, store } from "../../src/store.ts";
import { simpleInvoiceStore } from "../../src/simple-invoice-store.ts";
import { coachingTermsStore } from "../../src/coaching-terms.ts";
import { billingProfileStore } from "../../src/billing-profile.ts";
import { DEEP_NATIVE_INVOICE_ISSUER } from "../../src/invoice-issuer.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { staffEntryStore } from "../../src/staff-entry.ts";
import { listenLoopback, closeLoopback } from "../support/loopback-server.ts";
import { dropAttendanceBrowserDatabase } from "../support/attendance-browser-database.ts";
import { openInvoicePanel } from "../support/invoice-panels.ts";
import { pdfText } from "../support/pdf-text.ts";
import {
  defaultPeriods,
  saveBillingDetails,
} from "../support/billing-details-browser.ts";
import { addDays, rangeLabel } from "../../src/coaching-values.ts";

// #318 under the owner's 9 Nov 2026 decisions. Synthetic staff credentials stay
// out of traces; every person, amount and reference is invented.
test.use({ trace: "off" });
async function fixture(browser: Browser, info: TestInfo) {
  const base = process.env.DNE_TEST_DATABASE_URL;
  if (!base || !/^\/dne_test_[a-f0-9]{32}$/.test(new URL(base).pathname))
    throw Error("Generated browser database required");
  const name = "dne_test_" + randomBytes(16).toString("hex"),
    marker = "terms318-" + randomBytes(16).toString("hex"),
    control = new Pool({ connectionString: base }),
    url = new URL(base);
  url.pathname = "/" + name;
  await control.query(`CREATE DATABASE "${name}"`);
  await control.query(`COMMENT ON DATABASE "${name}" IS '${marker}'`);
  const oid = (
    await control.query<{ oid: number }>(
      "SELECT oid FROM pg_database WHERE datname=$1",
      [name],
    )
  ).rows[0]!.oid;
  const pool = new Pool({ connectionString: url.href });
  await migrate(pool);
  // #923: the coaching periods these journeys save hours in are open.
  await openStartedPeriods(pool);
  let origin = "http://127.0.0.1:0";
  const server = await listenLoopback(
    app(store(pool), {
      get origin() {
        return origin;
      },
      secret: "invented-terms-invoice-browser",
      mode: "test",
      localStaffEntry: true,
      staffEntry: staffEntryStore(pool),
      // A configured (not sample) store: Deep Native Inc. with 13% HST.
      simpleInvoices: simpleInvoiceStore(pool, {
        sample: false,
        ...DEEP_NATIVE_INVOICE_ISSUER,
      }),
      coachingTerms: coachingTermsStore(pool),
      billingProfiles: billingProfileStore(pool),
    }),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  origin = `http://127.0.0.1:${address.port}`;
  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  async function page() {
    const c = await browser.newContext(
      info.project.name === "mobile-chromium"
        ? devices["Pixel 7"]
        : devices["Desktop Chrome"],
    );
    contexts.push(c);
    return c.newPage();
  }
  await info.attach("terms-invoice-owned-resource", {
    body: JSON.stringify({ name, marker, oid, origin }),
    contentType: "application/json",
  });
  return {
    origin,
    page,
    pool,
    async admin() {
      const token = randomBytes(32).toString("hex");
      await authorizationStore(pool).provisionStaff(
        token,
        "platform_admin",
        new Date(Date.now() + 3600000),
      );
      const p = await page();
      await p.goto(origin + "/staff/sign-in");
      await p.getByLabel("Trusted local staff credential").fill(token);
      await p
        .getByRole("button", { name: "Sign in to staff tools", exact: true })
        .click();
      return p;
    },
    async close() {
      await Promise.all(contexts.map((c) => c.close()));
      await closeLoopback(server);
      await pool.end();
      try {
        const actual = (
          await control.query(
            "SELECT oid,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=$1",
            [name],
          )
        ).rows[0];
        expect(actual).toEqual({ oid, marker });
        await dropAttendanceBrowserDatabase(control, name);
      } finally {
        await control.end();
      }
    },
  };
}

test("[L331] TERMSINV318-01/03/05 an administrator invoices a student's coaching terms with HST; the student sees it due, then paid", async ({
  browser,
}, info) => {
  const f = await fixture(browser, info);
  try {
    // 1. The student registers; their reference is on My account.
    const s = await f.page();
    await s.goto(f.origin);
    await s.getByLabel("Display name").fill("Invented terms student");
    await s.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(s, "everyday");
    await s.getByRole("button", { name: "Start my learning path" }).click();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();

    // 2. The administrator sets terms; with no recipient, nothing can be issued.
    const a = await f.admin();
    await a.goto(`${f.origin}/operator/coaching/${id}/package`);
    await a.getByLabel("Price (CAD)").fill("1200.00");
    await a.getByLabel("Start date").fill("2026-12-01");
    await a.getByLabel("End date").fill("2027-05-31");
    await a.getByLabel("Renewal date").fill("2027-06-01");
    await a.getByLabel("Expert review minutes").fill("120");
    await a.getByLabel("Coaching sessions").fill("6");
    await a.getByLabel("AI requests").fill("200");
    await a.getByRole("button", { name: "Save coaching terms" }).click();
    const section = a.getByRole("region", {
      name: "Invoice these coaching terms",
    });
    await expect(section).toContainText(
      "This student hasn't saved a billing recipient yet.",
    );
    await expect(
      section.getByRole("button", { name: "Issue invoice for these terms" }),
    ).toHaveCount(0);

    // 3. The student saves a billing recipient from My account.
    await s.goto(`${f.origin}/account#billing`);
    await s.getByLabel("Invoice recipient name").fill("Invented Student");
    // #903 REQBILL-01: the company name and invoice email are required.
    await s.getByLabel("Company name", { exact: true }).fill("Invented Studio");
    await s
      .getByLabel("Invoice email", { exact: true })
      .fill("invented.student@example.invalid");
    await s.getByRole("button", { name: "Save billing details" }).click();

    // 4. The administrator reviews the amount and recipient, and issues it.
    await a.reload();
    await expect(section).toContainText(
      "Issue an invoice for terms version 1: CAD 1,200.00 plus HST (13%) CAD 156.00, total CAD 1,356.00, to Invented Student · Invented Studio · invented.student@example.invalid.",
    );
    await section
      .getByRole("checkbox", {
        name: "I checked this terms version, amount and recipient.",
      })
      .check();
    await section
      .getByRole("button", { name: "Issue invoice for these terms" })
      .click();
    await expect(
      a.getByRole("heading", { name: "Invoice", exact: true }),
    ).toBeVisible();
    const invoiceId = a.url().split("/").at(-1)!;
    await expect(
      a.getByText("Deep Native Inc. · Ontario, Canada"),
    ).toBeVisible();
    await expect(
      a.getByText("1 Dec 2026 – 31 May 2027 · terms version 1"),
    ).toBeVisible();

    // 5. The student sees it due, with the offline payment instructions.
    await s.goto(`${f.origin}/account/purchases`);
    await s.locator(`a[href$="/invoices/${invoiceId}"]`).click();
    await expect(
      s.locator("dt").filter({ hasText: "Balance" }).locator("+ dd"),
    ).toHaveText("CAD 1356.00");
    await expect(
      s.getByText(
        "Pay by Interac e-Transfer to info@deepnative.io or by cheque to Deep Native Inc.",
      ),
    ).toBeVisible();
    await expect(
      s.getByText("HST registration number 713254472RT0001"),
    ).toBeVisible();

    // 6. The administrator records the offline payment; the student sees it paid.
    await openInvoicePanel(a, "payment");
    await a.getByLabel("Amount received (CAD)").fill("1356.00");
    await a
      .getByLabel("Received on", { exact: true })
      .fill(new Date().toISOString().slice(0, 10));
    await a
      .getByLabel("Evidence reference")
      .first()
      .fill("Invented e-Transfer");
    await a
      .getByRole("checkbox", {
        name: "I verified these funds were received for this exact invoice.",
      })
      .check();
    await a.getByRole("button", { name: "Record offline payment" }).click();
    await s.reload();
    await expect(
      s.locator("dt").filter({ hasText: "Balance" }).locator("+ dd"),
    ).toHaveText("CAD 0.00");
    await s.getByRole("link", { name: "All invoices", exact: true }).click();
    await expect(s.getByText(/CAD 1356\.00 — Paid/)).toBeVisible();

    // 7. Back on the coaching page the version shows as invoiced, with no form.
    await a.goto(`${f.origin}/operator/coaching/${id}/package`);
    await expect(section).toContainText("Terms version 1 is invoiced.");
    await expect(
      section.getByRole("button", { name: "Issue invoice for these terms" }),
    ).toHaveCount(0);
  } finally {
    await f.close();
  }
});

// #905 item 1 and #906 (owner, 1 December 2026): the approved invoice layout
// on the page and the PDF, and yearly numbers DN-YYYY-NNNN for real invoices.
test("[L361] INVFMT-01/02/03 INVNUM-01 INVLAYOUT-01/02 a real coaching invoice is DN-YYYY-0001 in the approved layout, and the next is 0002; student and administrator get the same PDF", async ({
  browser,
}, info) => {
  const f = await fixture(browser, info);
  try {
    const year = (
      await f.pool.query<{ year: string }>(
        "SELECT to_char(toronto_today(),'YYYY') AS year",
      )
    ).rows[0]!.year;
    const { previous } = await defaultPeriods(f.pool);
    const period = rangeLabel(previous, addDays(previous, 13));
    // 1. A student with billing details requests the previous period.
    const s = await f.page();
    await s.goto(f.origin);
    await s.getByLabel("Display name").fill("Invented layout student");
    await s.getByLabel("Your starting point").selectOption("explorer");
    await chooseLearningGoal(s, "everyday");
    await s.getByRole("button", { name: "Start my learning path" }).click();
    await s.goto(f.origin + "/account");
    const id = await s.locator("code").first().innerText();
    await saveBillingDetails(
      s,
      f.origin,
      "Invented Layout Studio",
      "layout.student@example.invalid",
    );
    const a = await f.admin();
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a.getByLabel("Hourly rate (CAD)").fill("120.00");
    await a.getByRole("button", { name: "Save hourly rate" }).click();
    await s.goto(`${f.origin}/account/coaching?month=${previous}`);
    await s.getByLabel("Hours", { exact: true }).fill("3");
    await s.getByLabel("Minutes", { exact: true }).fill("0");
    await s.getByRole("checkbox", { name: /I confirm these hours/ }).check();
    await s.getByRole("button", { name: "Save and request invoice" }).click();
    await expect(s.getByText("Status: Awaiting review")).toBeVisible();

    // 2. INVNUM-01: the first real invoice of the year is DN-YYYY-0001.
    await a.goto(`${f.origin}/operator/coaching/${id}?month=${previous}`);
    await a
      .getByRole("checkbox", { name: /I reviewed these submitted hours/ })
      .check();
    await a.getByRole("button", { name: "Issue coaching invoice" }).click();
    const number = `DN-${year}-0001`;
    await expect(a.locator(".invoice-reference")).toHaveText(number);
    const invoiceId = a.url().split("/").at(-1)!;

    // 3. INVLAYOUT-01 INVFMT-01/02/03: the student's page in the approved
    //    layout: mark, issuer, HST number, the number once, Bill To, the line
    //    with hours and rate, totals, Balance Due and the payment note.
    await s.goto(`${f.origin}/account/purchases/invoices/${invoiceId}`);
    const doc = s.locator(".invoice-document");
    await expect(doc.locator("svg.invoice-mark")).toHaveCount(1);
    await expect(doc.locator(".invoice-issuer")).toContainText(
      "Deep Native Inc.info@deepnative.ioHST registration number 713254472RT0001",
    );
    await expect(doc.locator(".invoice-number")).toHaveText(`# ${number}`);
    expect((await doc.innerText()).split(number).length - 1).toBe(2);
    await expect(doc.locator(".invoice-bill-to")).toHaveText(
      "Bill ToInvented layout studentInvented Layout Studio",
    );
    await expect(doc).not.toContainText("One-time billing");
    await expect(
      doc.locator(".invoice-lines tbody tr").first().locator("td"),
    ).toHaveText([
      "1",
      `Coaching services Invented layout student · ${period}`,
      "3.00",
      "120.00",
      "360.00",
    ]);
    await expect(doc.locator(".invoice-balance-row")).toHaveText(
      "Balance DueCAD 406.80",
    );
    await expect(doc).toContainText(
      `Please put the invoice number ${number} in the e-Transfer message or on the cheque.`,
    );
    await expect(doc).toContainText("Thank you for learning with Deep Native.");
    await expect(doc).toContainText("Deep Native Inc. · Ontario, Canada");
    expect(
      await s.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await s.screenshot({
      path: info.outputPath("student-invoice-layout.png"),
      fullPage: true,
    });

    // 4. INVLAYOUT-02: the same PDF for both, in the same words.
    const own = pdfText(
      await (
        await s.request.get(
          `${f.origin}/account/purchases/invoices/${invoiceId}/pdf`,
        )
      ).body(),
    );
    const staff = pdfText(
      await (
        await a.request.get(`${f.origin}/operator/invoices/${invoiceId}/pdf`)
      ).body(),
    );
    expect(own).toBe(staff);
    expect(own).toContain(
      `Deep Native Inc. info@deepnative.io HST registration number 713254472RT0001 INVOICE # ${number} Balance Due CAD 406.80`,
    );
    expect(own).toContain(
      `1 Coaching services Invented layout student · ${period} 3.00 120.00 360.00`,
    );
    expect(own).not.toContain("One-time billing");
    expect(own).toContain("Deep Native Inc. · Ontario, Canada · Page 1 of 1");

    // 5. INVNUM-01: the next real invoice, for coaching terms, is 0002.
    await a.goto(`${f.origin}/operator/coaching/${id}/package`);
    await a.getByLabel("Price (CAD)").fill("1200.00");
    await a.getByLabel("Start date").fill("2026-12-01");
    await a.getByLabel("End date").fill("2027-05-31");
    await a.getByLabel("Renewal date").fill("2027-06-01");
    await a.getByLabel("Expert review minutes").fill("120");
    await a.getByLabel("Coaching sessions").fill("6");
    await a.getByLabel("AI requests").fill("200");
    await a.getByRole("button", { name: "Save coaching terms" }).click();
    const section = a.getByRole("region", {
      name: "Invoice these coaching terms",
    });
    await section
      .getByRole("checkbox", {
        name: "I checked this terms version, amount and recipient.",
      })
      .check();
    await section
      .getByRole("button", { name: "Issue invoice for these terms" })
      .click();
    await expect(a.locator(".invoice-reference")).toHaveText(`DN-${year}-0002`);
    await expect(a.locator(".invoice-document")).not.toContainText(
      "One-time billing",
    );
  } finally {
    await f.close();
  }
});
