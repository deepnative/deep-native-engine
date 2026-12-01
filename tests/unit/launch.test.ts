import { expect, it } from "vitest";
import request from "supertest";
import { app } from "../../src/app.ts";
import { withDemoSite, withHosting } from "../../src/hosting-presentation.ts";
import { invoiceReconciliationPage } from "../../src/invoice-reconciliation-views.ts";
import { reconcileInvoices } from "../../src/invoice-reconciliation.ts";
import { welcome } from "../../src/views.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #892 (owner, 30 Nov 2026): "the site should be official launched now". Only a
// site that still runs as the demo site (DNE_DEMO_SITE) says it is a demo or
// holds test data; the launched site reads as the real service.
const origin = "http://127.0.0.1:3000";
const host = "127.0.0.1:3000";
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
function storage() {
  return { session: async () => ({ kind: "new" }) } as never;
}
async function visit(path: string, demoSite: boolean) {
  return withLoopback(
    app(storage(), { origin, secret: "launch-test", demoSite }),
    (s) => request(s).get(path).set("Host", host),
  );
}
const DEMO_WORDS = /\bdemo\b|test data|not legally reviewed|has not launched/i;

it("LAUNCH-02 a launched site's terms page has no demo or test-data wording", async () => {
  const terms = await visit("/terms", false);
  expect(terms.status).toBe(200);
  expect(terms.text).toContain("<h1>Terms and privacy</h1>");
  const words = text(terms.text);
  expect(words).not.toMatch(DEMO_WORDS);
  expect(words).toContain(
    "These terms cover your use of Deep Native Engine, run by Deep Native Inc.",
  );
  // The facts the owner decided on #12 stay the same.
  for (const fact of [
    "Sessions, coaching, events and circles are not recorded.",
    "Database backups are kept for up to 30 days, then they expire.",
    "The service takes no card or bank details.",
  ])
    expect(words).toContain(fact);
});

const signup = (demo: boolean) =>
  withDemoSite(demo, () => welcome("csrf", [], undefined, true, { email: "" }));

it("LAUNCH-02 a launched site's sign-up links the terms without calling them demo terms", () => {
  const home = signup(false);
  expect(home).toContain(
    'for now. <a href="/terms">Terms and privacy</a>.</p>',
  );
  expect(home).not.toContain("Terms and privacy for this demo");
  expect(home).not.toContain("not legally reviewed");
});

it("LAUNCH-03 the demo site keeps its demo terms and sign-up wording", async () => {
  const terms = await visit("/terms", true);
  expect(terms.text).toContain("<h1>Terms and privacy for this demo</h1>");
  expect(text(terms.text)).toContain(
    "This is a demo with test data only, so don't enter real personal, client or payment details.",
  );
  expect(signup(true)).toContain(
    '<a href="/terms">Terms and privacy for this demo</a> (not legally reviewed).',
  );
});

it("LAUNCH-04 service status says simulated services, and DEMO SITE only on the demo site", async () => {
  const launched = (await visit("/readiness", false)).text;
  expect(launched).toContain('<p class="eyebrow">SIMULATED SERVICES</p>');
  expect(launched).not.toContain("DEMO SITE");
  expect(launched).toMatch(/<strong>AI<\/strong> · Simulated/);
  expect((await visit("/readiness", true)).text).toContain(
    '<p class="eyebrow">DEMO SITE</p>',
  );
});

it("LAUNCH-05 hosted staff snapshots say TEST DATA only on the demo site", () => {
  const snapshot = reconcileInvoices(
    [],
    {
      comparedMembers: 0,
      mismatchedMembers: 0,
      mismatchCents: 0,
      notComparableInvoices: 0,
    },
    new Date("2026-11-30T12:00:00Z"),
  );
  const render = (hosted: boolean, demo: boolean) =>
    withHosting(hosted, () =>
      withDemoSite(demo, () => invoiceReconciliationPage(snapshot)),
    );
  expect(render(true, false)).toContain("SITE RECORDS · NOT A LIVE FIGURE");
  expect(render(true, false)).not.toContain("TEST DATA ·");
  expect(render(true, true)).toContain("TEST DATA · NOT A LIVE FIGURE");
  expect(render(false, false)).toContain("PREVIEW RECORDS");
});

// #894 LAUNCH-15: a site that isn't the demo site has no sample invoices, so
// what stays after deletion doesn't mention them.
it("LAUNCH-15 the retention list names sample invoices only on the demo site", async () => {
  const sentence = "Sample invoices are deleted with the account.";
  const launched = await visit("/terms", false);
  expect(launched.text).toContain("They hold only what the invoice needs");
  expect(launched.text).not.toContain(sentence);
  expect((await visit("/terms", true)).text).toContain(sentence);
});
