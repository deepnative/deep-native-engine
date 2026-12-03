import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../src/app.ts";
import { hash, migrate, store } from "../../src/store.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import { rangeLabel } from "../../src/coaching-values.ts";
import { readChangeHistory } from "../../src/staff-change-history.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { openStartedPeriods } from "../support/billing-periods.ts";
import { withLoopback } from "../support/loopback-server.ts";
import { binaryBody, pdfText } from "../support/pdf-text.ts";

// #904 (owner, 1 December 2026): an administrator sets each student's billing
// item, the words that start their coaching invoice lines; "Coaching
// services" until then. Issued invoices keep their line. Invented people only.
const pool = testPool(),
  members = store(pool),
  invoices = simpleInvoiceStore(pool, {
    sample: true,
    issuer: "Invented coaching issuer",
    instructions: "Sample only; do not pay.",
  }),
  secret = "coaching-billing-item-test",
  origin = "http://127.0.0.1:3000",
  application = app(members, {
    origin,
    secret,
    mode: "test",
    simpleInvoices: invoices,
  }),
  auth = authorizationStore(pool);
let admin: string, week: string, end: string;
const ready = <T>(result: InvoiceResult<T>): T => {
  if (result.kind !== "ready")
    throw Error(`Expected ready, got ${result.kind}`);
  return result.value;
};
async function member() {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const s = await members.session(token, "account");
  if (s.kind !== "active") throw Error();
  return { token, id: s.learner.id };
}
/** The previous period's 3 h 30 min at CAD 120.00, requested and issued. */
async function invoiced(m: { token: string; id: string }) {
  const rates = (
    await pool.query("SELECT 1 FROM coaching_rates WHERE owner_id=$1", [m.id])
  ).rowCount!;
  const rate = ready(
    await invoices.setCoachingRate(admin, {
      ownerId: m.id,
      effectiveMonth: week.slice(0, 7),
      cents: 12000,
      expectedVersion: rates,
      operationId: randomUUID(),
    }),
  );
  const existing = (
    await pool.query<{ revision: number }>(
      "SELECT revision FROM coaching_months WHERE owner_id=$1 AND month=$2",
      [m.id, week],
    )
  ).rows[0]?.revision;
  const saved = ready(
    await invoices.saveCoaching(m.token, {
      month: week,
      minutes: 210,
      expectedRevision: existing ?? 0,
      operationId: randomUUID(),
      name: "Invented student",
      email: "student@example.invalid",
      company: "Invented Co",
    }),
  );
  const submitted = ready(
    await invoices.submitCoaching(m.token, {
      month: week,
      rateId: rate.rateId,
      sample: true,
      expectedRevision: saved.revision,
      operationId: randomUUID(),
    }),
  );
  return ready(
    await invoices.issueCoaching(admin, {
      ownerId: m.id,
      month: week,
      expectedRevision: submitted.revision,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  ).invoiceId;
}
const line = async (invoiceId: string) =>
  (
    await pool.query<{ description: string }>(
      "SELECT document->'lines'->0->>'description' AS description FROM simple_invoices WHERE id=$1",
      [invoiceId],
    )
  ).rows[0]!.description;
const get = (path: string, token: string) =>
  withLoopback(application, (s) =>
    request(s)
      .get(path)
      .set("Host", "127.0.0.1:3000")
      .set("Cookie", `${COOKIE}=${token}`),
  );
const pdf = (path: string, token: string) =>
  withLoopback(application, (s) =>
    request(s)
      .get(path)
      .set("Host", "127.0.0.1:3000")
      .set("Cookie", `${COOKIE}=${token}`)
      .buffer(true)
      .parse(binaryBody),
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
  // The previous company-wide two-week period, which has ended in Toronto.
  ({ week, end } = (
    await pool.query<{ week: string; end: string }>(
      "SELECT to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14))-14,'YYYY-MM-DD') AS week,to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14))-1,'YYYY-MM-DD') AS end",
    )
  ).rows[0]!);
});
afterAll(() => pool.end());

it("ITEM-01 #906 with no item set, a new coaching invoice line reads Coaching services, the student and the period, with the hours in their column, on the page and the PDF", async () => {
  const m = await member();
  const invoiceId = await invoiced(m);
  const expected = `Coaching services · Invented student · ${rangeLabel(week, end)}`;
  expect(await line(invoiceId)).toBe(expected);
  // #906: the page and the PDF show the item, and under it the rest.
  expect(
    (await get(`/account/purchases/invoices/${invoiceId}`, m.token)).text,
  ).toContain(
    `<td>Coaching services <span class="invoice-line-detail">Invented student · ${rangeLabel(week, end)}</span></td><td>3.50</td><td>120.00</td><td>420.00</td>`,
  );
  const own = await pdf(
    `/account/purchases/invoices/${invoiceId}/pdf`,
    m.token,
  );
  expect(own.status).toBe(200);
  expect(pdfText(own.body as Buffer)).toContain(
    `1 Coaching services Invented student · ${rangeLabel(week, end)} 3.50 120.00 420.00`,
  );
});

it("ITEM-02/03/04 an administrator's item reaches that student's next invoice and PDF only; issued invoices keep theirs, and each change is in Change history", async () => {
  const a = await member(),
    b = await member();
  const before = await invoiced(a);
  // ITEM-04: blank, over 100 characters or more than one line is refused.
  for (const item of ["", "   ", "a".repeat(101)]) {
    const refused = await post(
      `/operator/coaching/${a.id}/billing-item`,
      admin,
      {
        item,
        revision: "0",
        operationId: randomUUID(),
      },
    );
    expect(refused.status).toBe(422);
    expect(refused.text).toContain(
      "The billing item was not saved. Enter one line of 1 to 100 characters.",
    );
  }
  expect(
    (
      await invoices.setBillingItem(admin, {
        ownerId: a.id,
        item: "Two\nlines",
        expectedRevision: 0,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("invalid");
  // Only a platform administrator, and never the student, sets it.
  expect(
    (
      await invoices.setBillingItem(a.token, {
        ownerId: a.id,
        item: "Mine",
        expectedRevision: 0,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("denied");
  // ITEM-02: through the administrator's form.
  const saved = await post(`/operator/coaching/${a.id}/billing-item`, admin, {
    item: "  AI engineering coaching ",
    revision: "0",
    operationId: randomUUID(),
  });
  expect(saved.status).toBe(303);
  expect(saved.headers.location).toBe(
    `/operator/coaching/${a.id}#billing-item`,
  );
  const page = (await get(`/operator/coaching/${a.id}`, admin)).text;
  expect(page).toContain(
    '<label>Billing item<input name="item" maxlength="100" value="AI engineering coaching" required></label>',
  );
  expect(page).toContain('<input type="hidden" name="revision" value="1">');
  // ITEM-03: the invoice issued before keeps its line.
  expect(await line(before)).toBe(
    `Coaching services · Invented student · ${rangeLabel(week, end)}`,
  );
  // The next invoice uses the item: void and return the period, then reissue.
  const voided = ready(await invoices.invoice(admin, before, true));
  ready(
    await invoices.voidInvoice(admin, {
      invoiceId: before,
      expectedRevision: voided.revision,
      reason: "Invented: reissue with the new item",
      operationId: randomUUID(),
    }),
  );
  const entry = ready(
    await invoices.coachingOverview(admin, week, a.id),
  ).entry!;
  ready(
    await invoices.returnCoaching(admin, {
      ownerId: a.id,
      month: week,
      expectedRevision: entry.revision,
      reason: "Invented: reissue",
      operationId: randomUUID(),
    }),
  );
  const after = await invoiced(a);
  const expected = `AI engineering coaching · Invented student · ${rangeLabel(week, end)}`;
  expect(await line(after)).toBe(expected);
  expect(
    pdfText(
      (await pdf(`/operator/invoices/${after}/pdf`, admin)).body as Buffer,
    ),
  ).toContain(
    `AI engineering coaching Invented student · ${rangeLabel(week, end)}`,
  );
  expect(await line(before)).toBe(
    `Coaching services · Invented student · ${rangeLabel(week, end)}`,
  );
  // Another student's invoice keeps the default.
  expect(await line(await invoiced(b))).toBe(
    `Coaching services · Invented student · ${rangeLabel(week, end)}`,
  );
  // ITEM-04: the change, once, in Change history; the same words add nothing.
  expect(
    ready(
      await invoices.setBillingItem(admin, {
        ownerId: a.id,
        item: "AI engineering coaching",
        expectedRevision: 1,
        operationId: randomUUID(),
      }),
    ),
  ).toEqual({ item: "AI engineering coaching", revision: 1 });
  const staffId = (
    await pool.query<{ id: string }>(
      "SELECT id FROM principals WHERE token_hash=$1",
      [hash(admin)],
    )
  ).rows[0]!.id;
  expect(
    (
      await pool.query(
        "SELECT actor_id,action,reason FROM billing_change_events WHERE member_id=$1 AND action='billing_item_set'",
        [a.id],
      )
    ).rows,
  ).toEqual([
    {
      actor_id: staffId,
      action: "billing_item_set",
      reason: "AI engineering coaching",
    },
  ]);
  const client = await pool.connect();
  try {
    const history = await readChangeHistory(client, undefined);
    expect(
      history.kind === "ready" &&
        history.value.entries.some(
          (e) =>
            e.action === "billing_item_set" &&
            e.reason === "AI engineering coaching",
        ),
    ).toBe(true);
  } finally {
    client.release();
  }
  // The database keeps the item to one trimmed line of up to 100.
  for (const item of [" padded", "a".repeat(101), "Two\nlines"])
    await expect(
      pool.query(
        "UPDATE coaching_billing_items SET item=$2 WHERE owner_id=$1",
        [a.id, item],
      ),
    ).rejects.toThrow(/check constraint/);
  // Restarting re-runs every migration; the item and its history stay.
  await migrate(pool);
  expect(
    ready(await invoices.coachingOverview(admin, undefined, a.id)).billingItem,
  ).toEqual({ item: "AI engineering coaching", revision: 1 });
  expect(
    (
      await pool.query(
        "SELECT 1 FROM billing_change_events WHERE action='billing_item_set' AND member_id=$1",
        [a.id],
      )
    ).rowCount,
  ).toBe(1);
});

it("ITEM-05 an administrator edits the item and description while issuing; the invoice and its PDF show them, and the student's item stays", async () => {
  const m = await member();
  ready(
    await invoices.setBillingItem(admin, {
      ownerId: m.id,
      item: "AI engineering coaching",
      expectedRevision: 0,
      operationId: randomUUID(),
    }),
  );
  const rate = ready(
    await invoices.setCoachingRate(admin, {
      ownerId: m.id,
      effectiveMonth: week.slice(0, 7),
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  const saved = ready(
    await invoices.saveCoaching(m.token, {
      month: week,
      minutes: 210,
      expectedRevision: 0,
      operationId: randomUUID(),
      name: "Invented student",
      email: "student@example.invalid",
      company: "Invented Co",
    }),
  );
  ready(
    await invoices.submitCoaching(m.token, {
      month: week,
      rateId: rate.rateId,
      sample: true,
      expectedRevision: saved.revision,
      operationId: randomUUID(),
    }),
  );
  // The issue form starts from the student's item and the period's text.
  const page = (await get(`/operator/coaching/${m.id}?month=${week}`, admin))
    .text;
  expect(page).toContain(
    '<label>Billing item<input name="item" maxlength="100" value="AI engineering coaching" required></label>',
  );
  expect(page).toContain(
    `<label>Line description<input name="description" maxlength="200" value="Invented student · ${rangeLabel(week, end)}" required></label>`,
  );
  // A blank description issues nothing.
  const fields = {
    month: week,
    action: "issue",
    confirm: "issue",
    tax: "0.00",
    revision: "2",
    operationId: randomUUID(),
  };
  expect(
    (
      await post(`/operator/coaching/${m.id}/issue`, admin, {
        ...fields,
        item: "AI engineering coaching",
        description: " ",
      })
    ).status,
  ).toBe(422);
  const issued = await post(`/operator/coaching/${m.id}/issue`, admin, {
    ...fields,
    operationId: randomUUID(),
    item: "Mentoring",
    description: "Two architecture reviews",
  });
  expect(issued.status).toBe(303);
  const invoiceId = issued.headers.location!.split("/").at(-1)!;
  expect(await line(invoiceId)).toBe("Mentoring · Two architecture reviews");
  expect(
    pdfText(
      (await pdf(`/account/purchases/invoices/${invoiceId}/pdf`, m.token))
        .body as Buffer,
    ),
  ).toContain("Mentoring Two architecture reviews");
  // The edit was for this invoice only.
  expect(
    ready(await invoices.coachingOverview(admin, undefined, m.id)).billingItem,
  ).toEqual({ item: "AI engineering coaching", revision: 1 });
});
