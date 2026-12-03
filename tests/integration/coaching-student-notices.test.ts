import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../src/app.ts";
import { migrate, store } from "../../src/store.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { openStartedPeriods } from "../support/billing-periods.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #865 (owner, 30 November 2026): the student is told on Coaching and by a
// marker on the header link when an administrator acts, and may recall a
// submitted period until it is reviewed. Every person, rate and reason here
// is invented.
const pool = testPool(),
  members = store(pool),
  invoices = simpleInvoiceStore(pool, {
    sample: true,
    issuer: "Invented coaching issuer",
    instructions: "Sample only; do not pay.",
  }),
  secret = "coaching-student-notices-test",
  origin = "http://127.0.0.1:3000",
  application = app(members, {
    origin,
    secret,
    mode: "test",
    simpleInvoices: invoices,
  }),
  auth = authorizationStore(pool);
let admin: string, month: string;
const ready = <T>(result: InvoiceResult<T>): T => {
  if (result.kind !== "ready")
    throw Error(`Expected ready, got ${result.kind}`);
  return result.value;
};
/** A student with a CAD 120.00 rate who submitted 90 minutes for `month`. */
async function submitted() {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const s = await members.session(token, "account");
  if (s.kind !== "active") throw Error("No invented student");
  const { rateId } = ready(
    await invoices.setCoachingRate(admin, {
      ownerId: s.learner.id,
      effectiveMonth: month.slice(0, 7),
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  const draft = ready(
    await invoices.saveCoaching(token, {
      month,
      minutes: 90,
      expectedRevision: 0,
      operationId: randomUUID(),
      name: "Invented student",
      email: "student@example.invalid",
      company: "Invented Co",
    }),
  );
  const sent = ready(
    await invoices.submitCoaching(token, {
      month,
      rateId,
      sample: true,
      expectedRevision: draft.revision,
      operationId: randomUUID(),
    }),
  );
  return { token, id: s.learner.id, rateId, revision: sent.revision };
}
const state = async (id: string) =>
  (
    await pool.query<{ state: string; revision: number }>(
      "SELECT state,revision FROM coaching_months WHERE owner_id=$1 AND month=$2",
      [id, month],
    )
  ).rows[0];
const months = async (token: string) => {
  const r = ready(await invoices.coachingOverview(token, month));
  return r.months.find((m) => m.month === month)!;
};
const get = (path: string, token: string) =>
  withLoopback(application, (s) =>
    request(s)
      .get(path)
      .set("Host", "127.0.0.1:3000")
      .set("Cookie", `${COOKIE}=${token}`),
  );
const post = (path: string, token: string, fields: Record<string, string>) =>
  withLoopback(application, (s) =>
    request(s)
      .post(path)
      .set("Host", "127.0.0.1:3000")
      .set("Origin", origin)
      .set("Cookie", `${COOKIE}=${token}`)
      .type("form")
      .send({ csrf: csrf(token, secret), ...fields }),
  );
beforeAll(async () => {
  await migrate(pool);
  await openStartedPeriods(pool);
  admin = randomBytes(32).toString("hex");
  await auth.provisionStaff(
    admin,
    "platform_admin",
    new Date(Date.now() + 3600000),
  );
  // #902: a student with no setting reports per company-wide two weeks; two
  // periods back, so the period has ended in Toronto.
  month = (
    await pool.query<{ month: string }>(
      "SELECT to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14))-28,'YYYY-MM-DD') AS month",
    )
  ).rows[0]!.month;
});
afterAll(() => pool.end());

it("#865 STUNOTE-04 the student recalls a request awaiting review, corrects it and requests again; not once reviewed", async () => {
  const s = await submitted();
  // Through the page: the recall form posts back to the same period.
  const page = await get(`/account/coaching?month=${month}`, s.token);
  expect(page.text).toContain("Recall request");
  const recalled = await post("/account/coaching/recall", s.token, {
    action: "recall",
    month,
    revision: String(s.revision),
    operationId: randomUUID(),
  });
  expect(recalled.status).toBe(303);
  expect(recalled.headers.location).toBe(
    `/account/coaching?month=${month}&done=recalled`,
  );
  expect(await state(s.id)).toEqual({
    state: "draft",
    revision: s.revision + 1,
  });
  // The administrator's queue no longer holds it.
  const queue = ready(await invoices.adminOverview(admin));
  expect(
    queue.coachingPending.some((p: { ownerId: string }) => p.ownerId === s.id),
  ).toBe(false);
  // The same operation replays its first answer; a stale page conflicts.
  const operationId = randomUUID();
  const again = await invoices.saveCoaching(s.token, {
    month,
    minutes: 60,
    expectedRevision: s.revision + 1,
    operationId,
    name: "Invented student",
    email: "student@example.invalid",
    company: "Invented Co",
  });
  const corrected = ready(again);
  expect(
    (
      await invoices.recallCoaching(s.token, {
        month,
        expectedRevision: s.revision,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  const resent = ready(
    await invoices.submitCoaching(s.token, {
      month,
      rateId: s.rateId,
      sample: true,
      expectedRevision: corrected.revision,
      operationId: randomUUID(),
    }),
  );
  // Once the administrator issues the invoice, there is nothing to recall.
  ready(
    await invoices.issueCoaching(admin, {
      ownerId: s.id,
      month,
      expectedRevision: resent.revision,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  );
  const late = await post("/account/coaching/recall", s.token, {
    action: "recall",
    month,
    revision: String(resent.revision),
    operationId: randomUUID(),
  });
  expect(late.status).toBe(409);
  expect(late.text).toContain("your administrator has already reviewed it");
  expect((await state(s.id))!.state).toBe("invoiced");
  // Another student cannot recall it.
  const other = await submitted();
  expect(
    (
      await invoices.recallCoaching(other.token, {
        month,
        expectedRevision: resent.revision,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  expect((await state(s.id))!.state).toBe("invoiced");
});

it("#865 STUNOTE-01/02/03 returned, changed, issued, void and paid periods count for the header marker as the page lists them", async () => {
  const s = await submitted();
  expect(await invoices.coachingAttention(s.token)).toBe(0);
  // Returned for correction, with the reason.
  const returned = ready(
    await invoices.returnCoaching(admin, {
      ownerId: s.id,
      month,
      expectedRevision: s.revision,
      operationId: randomUUID(),
      reason: "Invented: split the two sessions",
    }),
  );
  expect(await months(s.token)).toMatchObject({
    state: "draft",
    returned: true,
    returnReason: "Invented: split the two sessions",
  });
  expect(await invoices.coachingAttention(s.token)).toBe(1);
  const page = await get(`/account/coaching?month=${month}`, s.token);
  expect(page.text).toContain("Needs your attention");
  expect(page.text).toContain(
    "returned for correction. Reason: Invented: split the two sessions",
  );
  // The header marker, on any page the student opens.
  expect((await get("/account", s.token)).text).toContain(
    '<span class="nav-marker" aria-hidden="true">1</span><span class="visually-hidden"> (1 period needs your attention)</span>',
  );
  // An administrator changes the draft's hours: still one period.
  const changed = ready(
    await invoices.overrideCoachingHours(admin, {
      ownerId: s.id,
      month,
      expectedRevision: returned.revision,
      minutes: 60,
      reason: "Invented: one session was shorter",
      operationId: randomUUID(),
    }),
  );
  expect(await invoices.coachingAttention(s.token)).toBe(1);
  // The administrator issues it from the draft: due, marked in Saved periods.
  const { invoiceId } = ready(
    await invoices.issueCoachingFromDraft(admin, {
      ownerId: s.id,
      month,
      expectedRevision: changed.revision,
      taxCents: 0,
      reason: "Invented: the student is away",
      operationId: randomUUID(),
    }),
  );
  expect(await months(s.token)).toMatchObject({
    state: "invoiced",
    issuedFromDraft: true,
  });
  expect(await invoices.coachingAttention(s.token)).toBe(1);
  const issued = await get(`/account/coaching?month=${month}`, s.token);
  expect(issued.text).toContain("invoice issued from your saved draft");
  expect(issued.text).toContain(
    '<span class="small">issued from your saved draft</span>',
  );
  // Voided and not yet returned: still needs attention; reads as void.
  const revision = async () =>
    (
      await pool.query<{ revision: number }>(
        "SELECT revision FROM simple_invoices WHERE id=$1",
        [invoiceId],
      )
    ).rows[0]!.revision;
  ready(
    await invoices.voidInvoice(admin, {
      invoiceId,
      expectedRevision: await revision(),
      operationId: randomUUID(),
      reason: "Invented: wrong recipient",
    }),
  );
  expect(await invoices.coachingAttention(s.token)).toBe(1);
  const voided = await get(`/account/coaching?month=${month}`, s.token);
  expect(voided.text).toContain("Status: Invoice void");
  expect(voided.text).not.toContain("Your invoice has been issued.");
  // Another student's periods never count for this one.
  const other = await submitted();
  expect(await invoices.coachingAttention(other.token)).toBe(0);
  expect((await get("/account", other.token)).text).not.toContain("nav-marker");
});

it("#865 STUNOTE-01 a paid invoice needs nothing more", async () => {
  const s = await submitted();
  const { invoiceId } = ready(
    await invoices.issueCoaching(admin, {
      ownerId: s.id,
      month,
      expectedRevision: s.revision,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  );
  expect(await invoices.coachingAttention(s.token)).toBe(1);
  const invoice = (
    await pool.query<{ revision: number; total: number }>(
      "SELECT revision,total_cents::integer AS total FROM simple_invoices WHERE id=$1",
      [invoiceId],
    )
  ).rows[0]!;
  ready(
    await invoices.pay(admin, {
      invoiceId,
      expectedRevision: invoice.revision,
      operationId: randomUUID(),
      amountCents: invoice.total,
      receivedOn: new Date().toISOString().slice(0, 10),
      evidence: "Invented transfer reference",
    }),
  );
  expect(await invoices.coachingAttention(s.token)).toBe(0);
  expect(
    (await get(`/account/coaching?month=${month}`, s.token)).text,
  ).not.toContain("Needs your attention");
});
