import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { expect, it, vi } from "vitest";
import {
  deliveryLabel,
  mountSimpleInvoiceRoutes,
  paymentLabel,
  whatsNext,
} from "../../src/simple-invoice-routes.ts";
import type { SimpleInvoiceStore } from "../../src/simple-invoice-store.ts";
import { csrf } from "../../src/session.ts";
import { mainHtml } from "../support/portal-layout.ts";
import { binaryBody, pdfText } from "../support/pdf-text.ts";
import { withLoopback } from "../support/loopback-server.ts";
const token = "a".repeat(64),
  secret = "invoice-test",
  origin = "http://127.0.0.1:3000",
  id = "11111111-1111-4111-8111-111111111111";
const terms = {
  courses: [
    {
      id: "FND-001",
      version: 2,
      description: "Claim checking",
      amountCents: 1000,
    },
  ],
  cadence: "monthly" as const,
  startsOn: "2026-10-31",
  taxCents: 100,
  issuer: "Invented issuer",
  instructions: "Sample only",
  sample: true,
};
const doc = {
  number: "DN-invented",
  issuedOn: "2026-10-31",
  issuer: terms.issuer,
  billedTo: "陳",
  recipientEmail: "invented@example.invalid",
  lines: [{ description: "Claim checking", amountCents: 1000 }],
  billing: { kind: "one_time" as const },
  currency: "CAD" as const,
  taxCents: 100,
  paidCents: 0,
  instructions: terms.instructions,
  sample: true,
};
const invoice = {
  id,
  // #875: a current student's invoice; a deleted account's has none.
  ownerId: id,
  document: doc,
  totalCents: 1100,
  paidCents: 0,
  revision: 1,
  delivery: "not_sent" as const,
  voidReason: null,
};
const ready = (value: unknown) => ({ kind: "ready", value });
// #883: a real invoice emailed and partly paid, due 1 Dec 2026.
const remindable = {
  ...invoice,
  delivery: "sent" as const,
  paidCents: 100,
  document: {
    ...doc,
    sample: false,
    dueOn: "2026-12-01",
    paidCents: 100,
    instructions: "Pay by Interac e-Transfer to invented@example.invalid.",
  },
  billingEmail: "right@example.invalid",
  reminders: [],
  today: "2026-12-04",
};
function fixture(disabled = false, noSender = false) {
  const service = {
    overview: vi.fn().mockResolvedValue(
      ready({
        plans: [],
        invoices: [],
        today: "2026-10-31",
        unavailable: {},
      }),
    ),
    adminOverview: vi.fn().mockResolvedValue(
      ready({
        members: [{ id }],
        courses: [{ id: "FND-001", version: 2, title: "Claim checking" }],
        invoices: [],
        summary: {
          outstandingCents: 0,
          all: 0,
          unpaid: 0,
          notSent: 0,
          paid: 0,
          void: 0,
          hoursToReview: 0,
          overdue: 0,
          notYetDueCents: 0,
          overdue1to30Cents: 0,
          overdueOver30Cents: 0,
        },
      }),
    ),
    invoice: vi.fn().mockResolvedValue(ready(invoice)),
    inspect: vi.fn().mockResolvedValue(ready({ result: { invoiceId: id } })),
    accept: vi.fn().mockResolvedValue(ready({ invoiceId: id })),
    cancel: vi.fn().mockResolvedValue(ready({ cancelled: true })),
    propose: vi.fn().mockResolvedValue(ready({ planId: id })),
    pay: vi.fn().mockResolvedValue(ready({ invoiceId: id })),
    refund: vi.fn().mockResolvedValue(ready({ invoiceId: id })),
    voidInvoice: vi.fn().mockResolvedValue(ready({ invoiceId: id })),
    endPlan: vi
      .fn()
      .mockResolvedValue(ready({ ownerId: id, state: "withdrawn" })),
    generateDue: vi.fn().mockResolvedValue(ready({ created: 0 })),
    claimEmail: vi.fn().mockResolvedValue(ready({ send: true, invoice })),
    finishEmail: vi.fn().mockResolvedValue(ready({ invoiceId: id })),
    markSent: vi.fn().mockResolvedValue(ready({ invoiceId: id })),
    claimReminder: vi.fn().mockResolvedValue(
      ready({
        send: true,
        invoice: remindable,
        to: "right@example.invalid",
        today: "2026-12-04",
      }),
    ),
    finishReminder: vi.fn().mockResolvedValue(ready({ invoiceId: id })),
  };
  const sender = { send: vi.fn().mockResolvedValue(undefined) };
  const profiles = {
    read: vi.fn(),
    suggest: vi
      .fn()
      .mockResolvedValue(ready({ name: "", email: "", revision: 0 })),
    save: vi.fn().mockResolvedValue(ready({ revision: 1 })),
  };
  const options = {
    billingProfiles: profiles,
    origin,
    secret,
    invoiceSender: noSender ? undefined : sender,
  };
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((_req, res, next) => {
    res.locals.token = token;
    next();
  });
  mountSimpleInvoiceRoutes(
    app,
    disabled ? undefined : (service as unknown as SimpleInvoiceStore),
    options,
  );
  const get = (path: string) => withLoopback(app, (s) => request(s).get(path));
  const post = (
    path: string,
    fields: Record<string, unknown> = {},
    customOrigin = origin,
  ) =>
    withLoopback(app, (s) =>
      request(s)
        .post(path)
        .set("Origin", customOrigin)
        .type("form")
        .send({
          csrf: csrf(token, secret),
          operationId: randomUUID(),
          revision: "1",
          ...fields,
        }),
    );
  return { service, profiles, sender, options, app, get, post };
}
const base = "/account/purchases",
  admin = "/operator/invoices";
it("OFFPUR-05 refuses extra fields belonging to a different billing action", async () => {
  const f = fixture();
  const response = await f.post(`${admin}/${id}/payment`, {
    amount: "1.00",
    receivedOn: "2026-10-31",
    confirm: "received",
    name: "unexpected",
  });
  expect(response.status).toBe(403);
  expect(f.service.pay).not.toHaveBeenCalled();
});
it("OFFPUR-07 exposes an honest unconfigured account entry without issuing anything", async () => {
  const f = fixture(true);
  const unconfigured = await f.get(base);
  expect(unconfigured.status).toBe(200);
  expect(mainHtml(unconfigured.text)).toBe(
    '<main id="main"><section class="invoice-workspace"><h1>Invoices</h1><p>Invoices are not set up here.</p><p><a href="/account">My account</a></p></section>',
  );
  for (const path of [
    admin,
    `${base}/operations/${id}`,
    `${admin}/operations/${id}`,
    `${base}/invoices/${id}`,
    `${admin}/${id}`,
  ])
    expect((await f.get(path)).status).toBe(503);
  for (const path of [
    `${base}/plans/${id}/accept`,
    `${base}/plans/${id}/cancel`,
    `${admin}/plans`,
    `${admin}/due`,
    `${admin}/${id}/payment`,
    `${admin}/${id}/refund`,
    `${admin}/${id}/void`,
    `${admin}/${id}/email`,
  ])
    expect((await f.post(path)).status).toBe(503);
});
it("OFFPUR-08/10 shows exact courses, explicit cadence and cancelled agreements with individual invoice states", async () => {
  const f = fixture();
  f.service.overview.mockResolvedValue(
    ready({
      plans: [
        { id, terms, state: "offered", revision: 1 },
        {
          id,
          terms: { ...terms, cadence: "one_time", sample: false },
          state: "offered",
          revision: 1,
        },
        { id, terms, state: "active", revision: 2 },
        { id, terms, state: "cancelled", revision: 3 },
      ],
      invoices: [
        invoice,
        { ...invoice, paidCents: 100 },
        { ...invoice, paidCents: 1100, document: { ...doc, sample: false } },
        { ...invoice, voidReason: "wrong course" },
      ],
      today: "2026-10-31",
      unavailable: {},
    }),
  );
  const r = await f.get(base);
  expect(r.status).toBe(200);
  for (const text of [
    "FND-001 version 2",
    "monthly recurring invoices",
    "one-time billing terms",
    "Cancel future billing",
    "cancelled",
    "Partially paid",
    "Paid",
    "Unpaid",
    "Void",
  ])
    expect(r.text).toContain(text);
  expect(r.text).not.toContain("Awaiting offline payment");
  expect(r.headers["cache-control"]).toBe("no-store");
  expect((await f.get(admin)).text).toContain(
    "Prepare course billing proposal",
  );
});
it("BUILD-04-C closes an offer once its start date passes, with no accept form", async () => {
  const f = fixture();
  f.service.overview.mockResolvedValue(
    ready({
      plans: [
        { id, terms, state: "offered", revision: 1 },
        {
          id,
          terms: { ...terms, startsOn: "2026-11-01" },
          state: "offered",
          revision: 1,
        },
      ],
      invoices: [],
      today: "2026-11-01",
      unavailable: {},
    }),
  );
  const r = await f.get(base);
  expect(r.status).toBe(200);
  expect(r.text).toContain("Acceptance closed on 2026-10-31.");
  expect(r.text).not.toContain("Acceptance closed on 2026-11-01.");
  // Only the offer starting today keeps its accept form.
  expect(r.text.match(/\/accept"/g)).toHaveLength(1);
});
it("BUILD-09-B names the courses an open offer no longer has, with no accept form", async () => {
  const f = fixture(),
    other = "00000000-0000-4000-8000-0000000000aa",
    open = "00000000-0000-4000-8000-0000000000bb";
  f.service.overview.mockResolvedValue(
    ready({
      plans: [
        { id, terms, state: "offered", revision: 1 },
        { id: other, terms, state: "offered", revision: 1 },
        { id: open, terms, state: "offered", revision: 1 },
      ],
      invoices: [],
      today: "2026-10-31",
      unavailable: { [id]: ["FND-003"], [other]: ["FND-001", "<FND-9>"] },
    }),
  );
  const r = await f.get(base);
  expect(r.status).toBe(200);
  expect(r.text).toContain(
    "This proposal can no longer be accepted: FND-003 is not currently offered.",
  );
  expect(r.text).toContain(
    "This proposal can no longer be accepted: FND-001, &lt;FND-9&gt; are not currently offered.",
  );
  // Only the offer whose courses are all still offered keeps its form.
  expect(r.text.match(/\/accept"/g)).toEqual([`/accept"`]);
  expect(r.text).toContain(`/plans/${open}/accept"`);
});
it("OFFPUR-05 denies query parameters, forged CSRF/origin and malformed form shapes", async () => {
  const f = fixture();
  expect((await f.get(base + "?foreign=1")).status).toBe(403);
  expect(
    (await f.post(`${admin}/due`, {}, "https://foreign.invalid")).status,
  ).toBe(403);
  expect((await f.post(`${admin}/due`, { csrf: "wrong" })).status).toBe(403);
  expect((await f.post(`${admin}/due`, { unexpected: "value" })).status).toBe(
    403,
  );
  expect(
    (await f.post(`${admin}/${id}/payment`, { amount: ["1", "2"] })).status,
  ).toBe(403);
  expect(
    (
      await withLoopback(f.app, (s) =>
        request(s)
          .post(`${admin}/due`)
          .set("Origin", origin)
          .send({ csrf: "anything" }),
      )
    ).status,
  ).toBe(403);
  expect(
    (await f.post(`${admin}/plans`, { courses: { bad: "shape" } })).status,
  ).toBe(403);
});
it("OFFPUR-01/03 accepts or cancels only explicit original-key requests and retains inspectable failures", async () => {
  const f = fixture(),
    operationId = randomUUID();
  expect(
    (
      await f.post(`${base}/plans/${id}/accept`, {
        operationId,
        name: "陳",
        email: "invented@example.invalid",
        confirm: "accept",
      })
    ).status,
  ).toBe(303);
  expect(f.service.accept).toHaveBeenCalledWith(token, {
    planId: id,
    operationId,
    expectedRevision: 1,
    name: "陳",
    email: "invented@example.invalid",
  });
  expect((await f.post(`${base}/plans/${id}/accept`)).status).toBe(422);
  expect(
    (await f.post(`${base}/plans/${id}/cancel`, { confirm: "cancel" })).status,
  ).toBe(303);
  expect((await f.post(`${base}/plans/${id}/cancel`)).status).toBe(422);
  for (const kind of [
    "denied",
    "invalid",
    "conflict",
    "unavailable",
    "not-found",
  ]) {
    f.service.accept.mockResolvedValueOnce({ kind });
    const r = await f.post(`${base}/plans/${id}/accept`, { confirm: "accept" });
    expect(r.status).toBe(
      {
        denied: 403,
        invalid: 422,
        conflict: 409,
        unavailable: 503,
        "not-found": 404,
      }[kind]!,
    );
    expect(r.text).toContain("Inspect original operation");
  }
  f.service.cancel.mockResolvedValueOnce({ kind: "conflict" });
  expect(
    (await f.post(`${base}/plans/${id}/cancel`, { confirm: "cancel" })).status,
  ).toBe(409);
  f.service.overview.mockResolvedValueOnce({ kind: "denied" });
  expect((await f.get(base)).status).toBe(403);
  f.service.adminOverview.mockResolvedValueOnce({ kind: "denied" });
  const refused = await f.get(admin);
  expect(refused.status).toBe(403);
  // INVOICELIST-01: the administrator's list has one name everywhere.
  expect(refused.text).toContain('<a href="/operator/invoices">Invoices</a>');
});
it("OFFPUR-08 prepares the selected courses and validates malformed or ambiguous amounts", async () => {
  const f = fixture();
  const fields = {
    ownerId: id,
    courses: JSON.stringify(["FND-001", 2]),
    "amount_FND-001_2": "10.01",
    tax: "1.00",
    cadence: "one_time",
    startsOn: "2026-10-31",
  };
  expect((await f.post(`${admin}/plans`, fields)).status).toBe(303);
  expect(f.service.propose.mock.calls[0]![1]).toMatchObject({
    ownerId: id,
    courses: [{ id: "FND-001", version: 2, amountCents: 1001 }],
    taxCents: 100,
  });
  expect(
    (
      await f.post(`${admin}/plans`, {
        ...fields,
        courses: [fields.courses, fields.courses],
      })
    ).status,
  ).toBe(303);
  for (const change of [
    { courses: "bad" },
    { courses: "[1,2]" },
    { courses: '["FND-001",1.2]' },
    { courses: [1, 2] },
    { "amount_FND-001_2": "1e2" },
    { tax: "1.001" },
  ])
    expect(
      (await f.post(`${admin}/plans`, { ...fields, ...change })).status,
    ).toBe(422);
  f.service.propose.mockResolvedValueOnce({ kind: "conflict" });
  expect((await f.post(`${admin}/plans`, fields)).status).toBe(409);
});
it("OFFPUR-02 opens a private printable invoice and original operation without another submission", async () => {
  const f = fixture();
  for (const path of [`${base}/invoices/${id}`, `${admin}/${id}`]) {
    const r = await f.get(path);
    expect(r.status).toBe(200);
    expect(r.text).toContain("陳");
  }
  // #878 SPDF-03: the student downloads a PDF; the administrator's page
  // keeps its print hint beside its own Download PDF.
  expect((await f.get(`${admin}/${id}`)).text).toContain("Print command");
  expect((await f.get(`${base}/invoices/${id}`)).text).not.toContain(
    "Print command",
  );
  f.service.invoice.mockResolvedValueOnce(
    ready({ ...invoice, delivery: "sent" }),
  );
  // #854: the delivery word beside the badge, and the timeline line.
  const simulated = (await f.get(`${admin}/${id}`)).text;
  expect(simulated).toContain(
    '<span class="invoice-delivery">Simulated</span>',
  );
  expect(simulated).toContain("<li>Delivery simulated; no email sent</li>");
  f.service.invoice.mockResolvedValueOnce({ kind: "not-found" });
  expect((await f.get(`${base}/invoices/${id}`)).status).toBe(404);
  for (const path of [`${base}/operations/${id}`, `${admin}/operations/${id}`])
    expect((await f.get(path)).text).toContain("retained original result");
  f.service.inspect.mockResolvedValueOnce({ kind: "not-found" });
  expect((await f.get(`${base}/operations/${id}`)).status).toBe(404);
});
it("OFFPUR-04/06 confirms offline receipts and unpaid voids without interpreting a student claim as money", async () => {
  const f = fixture();
  expect(
    (
      await f.post(`${admin}/${id}/payment`, {
        amount: "1.00",
        receivedOn: "2026-10-31",
        evidence: "  Invented reference  ",
        confirm: "received",
      })
    ).status,
  ).toBe(303);
  expect(f.service.pay.mock.calls[0]![1]).toMatchObject({
    amountCents: 100,
    receivedOn: "2026-10-31",
    evidence: "Invented reference",
  });
  for (const fields of [
    { amount: "1.00" },
    { amount: "bad", confirm: "received" },
  ])
    expect((await f.post(`${admin}/${id}/payment`, fields)).status).toBe(422);
  f.service.pay.mockResolvedValueOnce({ kind: "conflict" });
  expect(
    (
      await f.post(`${admin}/${id}/payment`, {
        amount: "1.00",
        confirm: "received",
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await f.post(`${admin}/${id}/void`, {
        reason: "wrong course",
        confirm: "void",
      })
    ).status,
  ).toBe(303);
  expect((await f.post(`${admin}/${id}/void`)).status).toBe(422);
  f.service.voidInvoice.mockResolvedValueOnce({ kind: "conflict" });
  expect(
    (await f.post(`${admin}/${id}/void`, { confirm: "void" })).status,
  ).toBe(409);
  expect((await f.post(`${admin}/due`)).status).toBe(303);
  f.service.generateDue.mockResolvedValueOnce({ kind: "unavailable" });
  expect((await f.post(`${admin}/due`)).status).toBe(503);
});
it("OFFPUR-02/03 never sends twice after replay and preserves ambiguous provider outcomes", async () => {
  const f = fixture();
  expect(
    (await f.post(`${admin}/${id}/email`, { confirm: "send" })).status,
  ).toBe(303);
  expect(f.sender.send).toHaveBeenCalledOnce();
  f.service.claimEmail.mockResolvedValueOnce(ready({ send: false, invoice }));
  expect(
    (await f.post(`${admin}/${id}/email`, { confirm: "send" })).status,
  ).toBe(303);
  expect(f.sender.send).toHaveBeenCalledOnce();
  f.sender.send.mockRejectedValueOnce(Error("Private provider error"));
  expect(
    (await f.post(`${admin}/${id}/email`, { confirm: "send" })).status,
  ).toBe(303);
  expect(f.service.finishEmail.mock.calls.at(-1)![3]).toBe(false);
  f.service.finishEmail.mockResolvedValueOnce({ kind: "unavailable" });
  expect(
    (await f.post(`${admin}/${id}/email`, { confirm: "send" })).status,
  ).toBe(503);
  f.service.claimEmail.mockResolvedValueOnce({ kind: "conflict" });
  expect(
    (await f.post(`${admin}/${id}/email`, { confirm: "send" })).status,
  ).toBe(409);
  expect((await f.post(`${admin}/${id}/email`)).status).toBe(422);
  expect(
    (
      await fixture(false, true).post(`${admin}/${id}/email`, {
        confirm: "send",
      })
    ).status,
  ).toBe(503);
});
it("OFFPUR-05 checks the final OS-assigned origin rather than a copied pre-listen value", async () => {
  const f = fixture();
  f.options.origin = "http://127.0.0.1:54321";
  expect((await f.post(`${admin}/due`, {}, f.options.origin)).status).toBe(303);
  expect((await f.post(`${admin}/due`)).status).toBe(403);
});

it("OFFPUR-05 applies the same no-query and original-form boundary to every invoice action", async () => {
  const f = fixture();
  for (const path of [
    admin,
    `${base}/operations/${id}`,
    `${admin}/operations/${id}`,
    `${base}/invoices/${id}`,
    `${admin}/${id}`,
  ])
    expect((await f.get(path + "?unexpected=1")).status).toBe(403);
  for (const path of [
    `${base}/plans/${id}/accept`,
    `${base}/plans/${id}/cancel`,
    `${admin}/plans`,
    `${admin}/${id}/void`,
    `${admin}/${id}/email`,
  ])
    expect((await f.post(path + "?unexpected=1")).status).toBe(403);
  expect((await f.get(`${base}/invoices/invalid`)).status).toBe(422);
  // #846 FOLD-01: nothing about course bundles until one is proposed.
  const none = (await f.get(base)).text;
  expect(none).not.toContain("Course proposals");
  expect(none).not.toContain("course bundle");
});

it("OFFPUR-02 offers no email action when invoice email is not configured", async () => {
  const f = fixture(false, true);
  f.service.invoice.mockResolvedValueOnce(
    ready({ ...invoice, document: { ...doc, sample: false } }),
  );
  const r = await f.get(`${admin}/${id}`);
  expect(r.status).toBe(200);
  expect(r.text).not.toContain(`action="${admin}/${id}/email"`);
  expect(r.text).not.toContain(">Send invoice email</button>");
  // #854: What's next says so and opens the payment panel instead.
  expect(r.text).toContain(
    // #910: and says to download the PDF and send it.
    "<p>Download the PDF and send it to 陳 yourself. Record a payment when it arrives.</p>",
  );
  expect(r.text).toContain(">Record offline payment</button>");
});

// #892 LAUNCH-06: the launched site issues real invoices before its email service
// is set up. The page says email is off, offers the PDF and never claims a send.
it("LAUNCH-06 a real invoice with email off says so, offers Download PDF and sends nothing", async () => {
  const f = fixture(false, true);
  const real = { ...invoice, document: { ...doc, sample: false } };
  f.service.invoice.mockResolvedValueOnce(ready(real));
  const page = (await f.get(`${admin}/${id}`)).text;
  expect(page).toContain(
    // #910: and says to download the PDF and send it.
    "<p>Download the PDF and send it to 陳 yourself. Record a payment when it arrives.</p>",
  );
  expect(page).toContain(
    `<a class="button secondary" href="${admin}/${id}/pdf" download>Download PDF</a>`,
  );
  expect(page).not.toContain('href="#send"');
  expect(page).not.toMatch(/email sent|delivery simulated|simulate/i);
  // #910 NOEMAILUI-01: no delivery line while email is off.
  expect(page).not.toContain("<li>Not sent</li>");
  const posted = await f.post(`${admin}/${id}/email`, { confirm: "send" });
  expect(posted.status).toBe(503);
  expect(f.service.claimEmail).not.toHaveBeenCalled();
  expect(f.sender.send).not.toHaveBeenCalled();
});

// #892 LAUNCH-07: a demo-site sample on the launched (configured) site.
it("LAUNCH-07 a sample invoice on a configured site offers no send and says why", async () => {
  const f = fixture();
  Object.assign(f.service, { sample: false });
  f.service.invoice.mockResolvedValueOnce(ready(invoice));
  const page = (await f.get(`${admin}/${id}`)).text;
  expect(page).toContain(
    "<p>Sample invoices are not emailed on this service; the student sees it under Invoices. Record a payment when it arrives.</p>",
  );
  expect(page).not.toContain('href="#send"');
  expect(page).not.toContain("invoice email</button>");
  expect(page).toContain(">Download PDF</a>");
  // The same rule the other way: a real invoice on a sample-mode site.
  Object.assign(f.service, { sample: true });
  f.service.invoice.mockResolvedValueOnce(
    ready({ ...invoice, document: { ...doc, sample: false } }),
  );
  const real = (await f.get(`${admin}/${id}`)).text;
  expect(real).toContain("<p>Real invoices are not emailed on this service;");
  expect(real).not.toContain('href="#send"');
  // The site's own mode still sends.
  f.service.invoice.mockResolvedValueOnce(ready(invoice));
  expect((await f.get(`${admin}/${id}`)).text).toContain(
    ">Simulate invoice email</button>",
  );
});

it("OFFPUR-02 clearly names actual invoice correspondence when the issuer is configured", async () => {
  const f = fixture();
  f.service.invoice.mockResolvedValueOnce(
    ready({ ...invoice, document: { ...doc, sample: false } }),
  );
  const r = await f.get(`${admin}/${id}`);
  expect(r.text).toContain(
    "Send this individual invoice to its accepted billing recipient.",
  );
  expect(r.text).toContain(">Send invoice email</button>");
  expect(r.text).not.toContain(">Simulate invoice email</button>");
});

it("NOEMAIL-03 an invoice with no email address offers no send form and says where the student finds it", async () => {
  const f = fixture();
  for (const document of [
    { ...doc, sample: false, recipientEmail: "" },
    (({ recipientEmail: _, ...rest }) => rest)(doc),
  ]) {
    f.service.invoice.mockResolvedValueOnce(ready({ ...invoice, document }));
    const r = await f.get(`${admin}/${id}`);
    expect(r.status).toBe(200);
    // #854: What's next says where the student finds it.
    expect(r.text).toContain(
      "<p>No email on file; the student sees it under Invoices. Record a payment when it arrives.</p>",
    );
    expect(r.text).not.toContain(`action="${admin}/${id}/email"`);
    expect(r.text).not.toContain("invoice email</button>");
    expect(r.text).toContain(">Record offline payment</button>");
  }
  // Without a configured sender the existing wording stays.
  const none = fixture(false, true);
  none.service.invoice.mockResolvedValueOnce(
    ready({ ...invoice, document: { ...doc, recipientEmail: "" } }),
  );
  const unconfigured = (await none.get(`${admin}/${id}`)).text;
  expect(unconfigured).toContain(
    "Download the PDF and send it to 陳 yourself.",
  );
  expect(unconfigured).not.toContain("No email on file");
  // A posted send the store refuses sends nothing.
  f.service.claimEmail.mockResolvedValueOnce({ kind: "invalid" });
  const refused = await f.post(`${admin}/${id}/email`, { confirm: "send" });
  expect(refused.status).toBe(422);
  expect(f.sender.send).not.toHaveBeenCalled();
  expect(f.service.finishEmail).not.toHaveBeenCalled();
});
it("HOUR08 #844 LINK-01 coaching invoice controls link an unpaid correction to that student's month", async () => {
  const f = fixture();
  const owner = "99999999-9999-4999-8999-999999999999";
  const coachingInvoice = (ownerId: string | null) =>
    ready({
      ...invoice,
      ownerId,
      document: {
        ...doc,
        coaching: {
          month: "2026-10",
          minutes: 90,
          rateCents: 12000,
          rateVersion: 1,
          rateId: id,
          submissionRevision: 2,
          replacesInvoiceId: null,
        },
      },
    });
  f.service.invoice.mockResolvedValueOnce(coachingInvoice(owner));
  const response = await f.get(`/operator/invoices/${id}`);
  expect(response.text).toContain(
    `<a href="/operator/coaching/${owner}?month=2026-10">return its coaching month for correction</a>`,
  );
  // An invoice whose student account is gone keeps the general link.
  f.service.invoice.mockResolvedValueOnce(coachingInvoice(null));
  expect((await f.get(`/operator/invoices/${id}`)).text).toContain(
    '<a href="/operator/coaching">return its coaching month for correction</a>',
  );
  expect(response.text).toContain(
    "Paid or partially paid corrections are unavailable",
  );
});

it("ADMINCON02 preserves exact learner selection and rejects forged selection queries", async () => {
  const f = fixture();
  expect((await f.get("/operator/invoices?ownerId=" + id)).status).toBe(200);
  expect(f.service.adminOverview).toHaveBeenLastCalledWith(token, id, "all", 1);
  expect((await f.get("/operator/invoices?ownerId=wrong")).status).toBe(422);
  expect((await f.get("/operator/invoices?ownerId=a&ownerId=b")).status).toBe(
    422,
  );
  expect((await f.get("/operator/invoices?unexpected=x")).status).toBe(403);
});
it("BILLPROFILE02/#846 FOLD-02 the billing page address leads to the form on My account, invoices configured or not", async () => {
  for (const f of [fixture(true), fixture()]) {
    const response = await f.get("/account/billing");
    expect(response.status).toBe(303);
    expect(response.headers.location).toBe("/account#billing");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(f.profiles.suggest).not.toHaveBeenCalled();
  }
});
// #903 REQBILL-01 (replaces the FOLD-02 fallback): a blank invoice email or
// company name is no longer filled in from the sign-in email; the store
// refuses it and nothing is saved.
it("REQBILL-01 a blank company name or invoice email is passed as typed and refused; no sign-in email is substituted", async () => {
  const f = fixture();
  for (const fields of [
    { name: "Mei Tanaka", email: "  ", company: "Invented Co", revision: "0" },
    {
      name: "Mei Tanaka",
      email: "mei@example.invalid",
      company: "",
      revision: "0",
    },
    { name: "Mei Tanaka" },
  ]) {
    f.profiles.save.mockResolvedValueOnce({ kind: "invalid" });
    const r = await f.post("/account/billing", fields);
    expect(r.status).toBe(303);
    expect(r.headers.location).toBe("/account?billing=invalid#billing");
    expect(f.profiles.save).toHaveBeenLastCalledWith(token, {
      name: "Mei Tanaka",
      email: fields.email,
      company: fields.company,
      revision: Number(fields.revision ?? 1),
    });
  }
  expect(f.profiles.suggest).not.toHaveBeenCalled();
});
it("BILLPROFILE02/04 isolates profile validation, stale forms, unavailable outcomes and escaped prefills", async () => {
  const f = fixture();
  f.profiles.suggest.mockResolvedValue(
    ready({
      name: "Invented <recipient>",
      email: "billing@example.invalid",
      revision: 2,
    }),
  );
  const saved = await f.post("/account/billing", {
    name: "Invented",
    email: "billing@example.invalid",
    revision: "2",
  });
  expect(saved.status).toBe(303);
  expect(saved.headers.location).toBe("/account?billing=saved#billing");
  expect(saved.headers["cache-control"]).toBe("no-store");
  expect(f.profiles.save).toHaveBeenCalledWith(token, {
    name: "Invented",
    email: "billing@example.invalid",
    revision: 2,
  });
  for (const kind of ["denied", "invalid", "conflict", "unavailable"]) {
    f.profiles.save.mockResolvedValueOnce({ kind });
    const refused = await f.post("/account/billing", {
      name: "Invented",
      email: "billing@example.invalid",
    });
    // #846 FOLD-02: what the member can fix is said beside the form.
    expect(refused.status).toBe(
      { denied: 403, invalid: 303, conflict: 303, unavailable: 503 }[kind],
    );
    expect(refused.headers.location).toBe(
      {
        invalid: "/account?billing=invalid#billing",
        conflict: "/account?billing=conflict#billing",
      }[kind],
    );
  }
  expect((await f.get("/account/billing?ownerId=" + id)).status).toBe(403);
  expect(
    (
      await f.post("/account/billing", {
        name: "Invented",
        email: "billing@example.invalid",
        ownerId: id,
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await f.post(
        "/account/billing",
        { name: "Invented" },
        "https://other.invalid",
      )
    ).status,
  ).toBe(403);
  f.service.overview.mockResolvedValue(
    ready({
      plans: [{ id, terms, state: "offered", revision: 1 }],
      invoices: [],
      today: "2026-10-31",
      unavailable: {},
    }),
  );
  const r = await f.get(base);
  expect(r.text).toContain("Invented &lt;recipient&gt;");
  f.profiles.suggest.mockResolvedValueOnce({ kind: "unavailable" });
  expect((await f.get(base)).status).toBe(503);
  const bare = express();
  bare.use(express.urlencoded({ extended: false }));
  bare.use((_req, res, next) => {
    res.locals.token = token;
    next();
  });
  mountSimpleInvoiceRoutes(bare, undefined, { origin, secret });
  expect(
    (await withLoopback(bare, (s) => request(s).get("/account/billing")))
      .headers.location,
  ).toBe("/account#billing");
  expect(
    (
      await withLoopback(bare, (s) =>
        request(s)
          .post("/account/billing")
          .set("Origin", origin)
          .type("form")
          .send({ csrf: csrf(token, secret) }),
      )
    ).status,
  ).toBe(503);
  expect(
    (await withLoopback(bare, (s) => request(s).get("/account/billing?bad=1")))
      .status,
  ).toBe(403);
  const legacy = express();
  legacy.use((_req, res, next) => {
    res.locals.token = token;
    next();
  });
  mountSimpleInvoiceRoutes(legacy, f.service as unknown as SimpleInvoiceStore, {
    origin,
    secret,
  });
  expect((await withLoopback(legacy, (s) => request(s).get(base))).status).toBe(
    200,
  );
});

it("BILLPROFILE02 an empty billing form is refused without saving", async () => {
  const f = fixture();
  f.profiles.save.mockResolvedValueOnce({ kind: "invalid" });
  const r = await f.post("/account/billing");
  expect(r.status).toBe(303);
  expect(r.headers.location).toBe("/account?billing=invalid#billing");
});
// #854: the totals every Invoices test reads unless it sets its own.
const zero = {
  outstandingCents: 0,
  all: 0,
  unpaid: 0,
  notSent: 0,
  paid: 0,
  void: 0,
  hoursToReview: 0,
  overdue: 0,
  notYetDueCents: 0,
  overdue1to30Cents: 0,
  overdueOver30Cents: 0,
};
const listRow = {
  id,
  revision: 1,
  delivery: "not_sent",
  number: "INV-<7>",
  student: "Mei <Tanaka>",
  totalCents: "72000",
  paidCents: "0",
  refundedCents: "0",
  voided: false,
  coaching: { month: "2026-09" },
  terms: false,
  firstLine: "Coaching",
  lineCount: 1,
  issuedOn: "2026-11-14",
  sample: false,
  dueOn: "2026-11-29",
  overdueDays: null,
};
const another = (n: number, extra: object) => ({
  ...listRow,
  id: `${n}${id.slice(1)}`,
  coaching: null,
  ...extra,
});
const threeSummary = {
  outstandingCents: 72000,
  all: 3,
  unpaid: 1,
  notSent: 1,
  paid: 1,
  void: 1,
  hoursToReview: 1,
  overdue: 1,
  notYetDueCents: 50000,
  overdue1to30Cents: 15000,
  overdueOver30Cents: 7000,
};
function listed(invoices: object[], summary: object = threeSummary) {
  return ready({
    members: [{ id, displayName: "Mei <Tanaka>" }],
    courses: [{ id: "FND-001", version: 2, title: "Claim checking" }],
    invoices,
    coachingPending: [],
    summary,
  });
}
it("INVOICELIST-01/ADMINNAV-01 the Invoices page leads with a table in words and keeps course billing closed below", async () => {
  const f = fixture();
  f.service.adminOverview.mockResolvedValue(
    ready({
      members: [{ id, displayName: "Mei <Tanaka>" }, { id: another(2, {}).id }],
      courses: [{ id: "FND-001", version: 2, title: "Claim checking" }],
      invoices: [
        listRow,
        another(2, {
          delivery: "sent",
          paidCents: "72000",
          coaching: {
            month: "2026-10-16",
            periodStart: "2026-10-16",
            periodEnd: "2026-10-29",
          },
        }),
        another(3, {
          delivery: "sending",
          paidCents: "1000",
          firstLine: "Claim <checking>",
          lineCount: 3,
        }),
        another(4, { delivery: "unconfirmed", voided: true, terms: true }),
        another(5, {
          delivery: "sent",
          paidCents: "72000",
          refundedCents: "72000",
          student: null,
          number: null,
          firstLine: null,
        }),
        another(6, {
          delivery: "unconfirmed",
          paidCents: "72000",
          refundedCents: "100",
        }),
        another(7, { number: "DN-80d5695a-5ef7-459e-bd78-63fc26a5491d" }),
        another(8, { delivery: "sent", sample: true }),
      ],
      summary: threeSummary,
    }),
  );
  const html = (await f.get("/operator/invoices")).text;
  expect(html).toContain("<title>Invoices ·");
  const main = mainHtml(html);
  expect(main).toContain(
    '<section class="invoice-workspace portal-workspace"><nav class="admin-menu" aria-label="Administration"><a href="/operator">Students</a><a href="/operator/invoices" aria-current="page">Invoices</a><a href="/operator/roles">Roles</a><a href="/operator/changes">History</a><a href="/staff">More</a></nav><h1>Invoices</h1><section class="invoice-summary"',
  );
  // The id is never the link text; the invoice number is the link.
  expect(main).toContain(
    `<tr><td data-label="Issued">14 Nov 2026</td><td data-label="Number"><a href="/operator/invoices/${id}">INV-&lt;7&gt;</a></td><td data-label="Student">Mei &lt;Tanaka&gt;</td><td data-label="For">Coaching · September 2026</td><td data-label="Due">29 Nov 2026</td><td data-label="Amount">CAD 720.00</td><td data-label="Balance">CAD 720.00</td><td data-label="Status"><div class="invoice-status"><span class="badge badge-unpaid">Unpaid</span> Not sent</div></td></tr>`,
  );
  expect(main).not.toContain(`>${id}<`);
  expect(main).not.toContain(">Open<");
  expect(main).not.toContain("Open invoice");
  const cells = [...main.matchAll(/<tr><td.*?<\/tr>/g)].map((m) =>
    [...m[0].matchAll(/<td data-label="(?:For|Balance|Status)">(.*?)<\/td>/g)]
      .map((c) =>
        c[1]!
          .replace(/<span class="badge badge-([a-z-]+)">/g, "[$1] ")
          .replace(/<[^>]+>/g, ""),
      )
      .join(" | "),
  );
  expect(cells.slice(1)).toEqual([
    "Coaching · 16 Oct 2026 to 29 Oct 2026 | CAD 0.00 | [paid] Paid Sent",
    "Claim &lt;checking&gt; and 2 more | CAD 710.00 | [partly-paid] Partly paid Sending",
    "Coaching package | — | [void] Void",
    "Courses | CAD 0.00 | [refunded] Refunded Sent",
    "Coaching | CAD 0.00 | [partly-refunded] Partly refunded Unconfirmed: check the recipient's inbox before sending again",
    "Coaching | CAD 720.00 | [unpaid] Unpaid Not sent",
    "Coaching | CAD 720.00 | [unpaid] Unpaid Simulated",
  ]);
  expect(main).toContain(
    `<a href="/operator/invoices/7${id.slice(1)}">DN-80d5695a</a>`,
  );
  expect(main).not.toContain("5ef7-459e");
  // A deleted account with no number still has a name and a short reference.
  expect(main).toContain(
    `<a href="/operator/invoices/5${id.slice(1)}">5${id.slice(1, 8)}</a></td><td data-label="Student">Name needed</td><td data-label="For">Courses</td>`,
  );
  for (const gone of [
    "portal-actions",
    "portal-card",
    "Course billing administration",
    "Issued invoice references",
    "Administration console",
    "Learner",
  ])
    expect(main).not.toContain(gone);
});
it("LIST854-01 summary cards show the money outstanding and the work waiting, each a link to its view", async () => {
  const f = fixture();
  f.service.adminOverview.mockResolvedValue(listed([listRow]));
  const main = mainHtml((await f.get("/operator/invoices")).text);
  expect(main).toContain(
    '<h1>Invoices</h1><section class="invoice-summary" aria-label="Summary"><a href="/operator/invoices?status=unpaid"><span>Outstanding</span> <strong>CAD 720.00</strong><span class="invoice-aging">Not yet due CAD 500.00</span><span class="invoice-aging">1–30 days overdue CAD 150.00</span><span class="invoice-aging">Over 30 days overdue CAD 70.00</span></a><a href="/operator/invoices?status=unpaid"><span>Unpaid</span> <strong>1</strong></a><a href="/operator/invoices?status=not-sent"><span>Not sent</span> <strong>1</strong></a><a href="/operator#awaiting-review"><span>Hours to review</span> <strong>1</strong></a></section>',
  );
  // With one student chosen, the cards and views keep that student.
  const one = mainHtml((await f.get(`/operator/invoices?ownerId=${id}`)).text);
  expect(one).toContain(
    `<a href="/operator/invoices?ownerId=${id}&amp;status=unpaid"><span>Outstanding</span>`,
  );
  expect(one).toContain(
    `<a href="/operator/invoices?ownerId=${id}" aria-current="page">All (3)</a>`,
  );
  expect(one).toContain('<a href="/operator#awaiting-review">');
});
it("LIST854-02 status views name their counts and mark the one shown", async () => {
  const f = fixture();
  f.service.adminOverview.mockResolvedValue(listed([listRow]));
  const nav = (main: string) =>
    main.match(/<nav class="invoice-views"[^>]*>.*?<\/nav>/)![0];
  expect(nav(mainHtml((await f.get("/operator/invoices")).text))).toBe(
    '<nav class="invoice-views" aria-label="Invoice views"><a href="/operator/invoices" aria-current="page">All (3)</a><a href="/operator/invoices?status=unpaid">Unpaid (1)</a><a href="/operator/invoices?status=overdue">Overdue (1)</a><a href="/operator/invoices?status=not-sent">Not sent (1)</a><a href="/operator/invoices?status=paid">Paid (1)</a><a href="/operator/invoices?status=void">Void (1)</a></nav>',
  );
  for (const [view, label] of [
    ["all", "All (3)"],
    ["unpaid", "Unpaid (1)"],
    ["overdue", "Overdue (1)"],
    ["not-sent", "Not sent (1)"],
    ["paid", "Paid (1)"],
    ["void", "Void (1)"],
  ] as const) {
    const shown = nav(
      mainHtml((await f.get(`/operator/invoices?status=${view}`)).text),
    );
    expect(f.service.adminOverview).toHaveBeenLastCalledWith(
      token,
      undefined,
      view,
      1,
    );
    expect([...shown.matchAll(/aria-current="page">([^<]+)</g)]).toHaveLength(
      1,
    );
    expect(shown).toContain(`aria-current="page">${label}</a>`);
  }
});
it("LIST854-03 #856 the table reads Issued, Number, Student, For, Due, Amount, Balance, Status", async () => {
  const f = fixture();
  f.service.adminOverview.mockResolvedValue(listed([listRow]));
  const main = mainHtml((await f.get("/operator/invoices")).text);
  expect(main).toContain(
    '</nav><div class="table-scroll" tabindex="0" role="region" aria-label="Invoices"><table class="member-table stack-table invoice-list"><thead><tr><th scope="col">Issued</th><th scope="col">Number</th><th scope="col">Student</th><th scope="col">For</th><th scope="col">Due</th><th scope="col">Amount</th><th scope="col">Balance</th><th scope="col">Status</th></tr></thead>',
  );
  expect(main).toContain(
    `<td data-label="Number"><a href="/operator/invoices/${id}">INV-&lt;7&gt;</a></td>`,
  );
  expect(main).toContain('<td data-label="Issued">14 Nov 2026</td>');
  expect(main).toContain(
    '<span class="badge badge-unpaid">Unpaid</span> Not sent',
  );
});
it("LIST854-04 refuses an unknown or repeated status view like any invalid query", async () => {
  const f = fixture();
  for (const query of [
    "status=bogus",
    "status=unpaid&status=paid",
    "status=",
    "status=Unpaid",
  ]) {
    const response = await f.get(`/operator/invoices?${query}`);
    expect(response.status).toBe(422);
    expect(response.text).toContain("Invoice request not confirmed");
  }
  expect(f.service.adminOverview).not.toHaveBeenCalled();
  expect((await f.get("/operator/invoices?view=paid")).status).toBe(403);
});
it("LIST854-05 an empty view says so instead of showing an empty table, and the cards read zero", async () => {
  const f = fixture();
  f.service.adminOverview.mockResolvedValue(listed([], zero));
  const none = mainHtml((await f.get("/operator/invoices")).text);
  expect(none).toContain("<span>Outstanding</span> <strong>CAD 0.00</strong>");
  expect(none).toContain("<span>Unpaid</span> <strong>0</strong>");
  expect(none).toContain('aria-current="page">All (0)</a>');
  expect(none).toContain(
    '</nav><p role="status">No invoices have been issued yet.</p><details',
  );
  expect(none).not.toContain("<table");
  for (const [view, text] of [
    ["unpaid", "No unpaid invoices."],
    ["overdue", "No overdue invoices."],
    ["not-sent", "No invoices waiting to be sent."],
    ["paid", "No paid invoices."],
    ["void", "No voided invoices."],
  ] as const) {
    const main = mainHtml(
      (await f.get(`/operator/invoices?status=${view}`)).text,
    );
    expect(main).toContain(`</nav><p role="status">${text}</p><details`);
    expect(main).not.toContain("<table");
  }
});
it("LIST854-06 course billing and recurring invoices sit in one closed More actions area below the table", async () => {
  const f = fixture();
  f.service.adminOverview.mockResolvedValue(
    ready({
      members: [{ id, displayName: "Mei <Tanaka>" }, { id: another(2, {}).id }],
      courses: [{ id: "FND-001", version: 2, title: "Claim checking" }],
      invoices: [listRow],
      summary: threeSummary,
    }),
  );
  const main = mainHtml((await f.get("/operator/invoices")).text);
  expect(main.indexOf("</table>")).toBeLessThan(main.indexOf("<details"));
  expect([...main.matchAll(/<details/g)]).toHaveLength(1);
  const more = main.slice(main.indexOf("<details"));
  expect(more).toMatch(
    /^<details class="admin-details"><summary>More actions<\/summary><section class="admin-section" aria-labelledby="prepare-billing"><h2 id="prepare-billing">Prepare course billing<\/h2><p>Prepare courses for a registered student\. No invoice is issued until the student accepts the exact terms\.<\/p><form method="post" action="\/operator\/invoices\/plans">/,
  );
  expect(more).toContain(
    `<label for="invoice-owner">Student</label><select id="invoice-owner" name="ownerId" required><option value="${id}">Mei &lt;Tanaka&gt;</option><option value="${another(2, {}).id}">Name needed</option></select>`,
  );
  expect(more).toContain(
    // #869: open proposals and agreements sit between the two.
    '</form></section><section class="admin-section" aria-labelledby="course-plans"><h2 id="course-plans">Course proposals and agreements</h2><p>No open proposals or monthly agreements.</p></section><section class="admin-section" aria-labelledby="recurring-invoices"><h2 id="recurring-invoices">Recurring invoices</h2><form method="post" action="/operator/invoices/due">',
  );
  expect(more).toContain(
    '<button class="secondary">Generate due recurring invoices</button></form></section></details></section>',
  );
  // Preparing for one student opens it, as before.
  expect(
    mainHtml((await f.get(`/operator/invoices?ownerId=${id}`)).text),
  ).toContain(
    '<details class="admin-details" open><summary>More actions</summary>',
  );
});
it("AUDIT-01/02/03 shows readable delivery states, month names and button navigation", async () => {
  const f = fixture();
  // #854: the delivery word beside the badge; Unconfirmed keeps its warning.
  for (const [delivery, text] of [
    ["not_sent", '<span class="invoice-delivery">Not sent</span>'],
    ["sending", '<span class="invoice-delivery">Sending</span>'],
    [
      "unconfirmed",
      '<span class="invoice-delivery warning">Unconfirmed</span>',
    ],
  ] as const) {
    f.service.invoice.mockResolvedValueOnce(
      ready({ ...invoice, delivery, document: { ...doc, sample: false } }),
    );
    const page = (await f.get(`/operator/invoices/${id}`)).text;
    expect(page).toContain(text);
    expect(page).not.toContain(
      delivery === "not_sent" ? ">not_sent<" : `>${delivery}<`,
    );
  }
  f.service.invoice.mockResolvedValueOnce(
    ready({
      ...invoice,
      document: {
        ...doc,
        coaching: {
          month: "2026-10",
          minutes: 90,
          rateCents: 12000,
          rateVersion: 1,
          rateId: id,
          submissionRevision: 2,
          replacesInvoiceId: null,
        },
      },
    }),
  );
  const document = (await f.get(`/account/purchases/invoices/${id}`)).text;
  // #906: a line issued before keeps its description, the month under it.
  expect(document).toContain(
    '<span class="invoice-line-detail">October 2026</span>',
  );
  expect(document).toContain(
    '<p class="back-link"><a href="/account/purchases">All invoices</a></p>',
  );
  // #846 FOLD-01: the header and My account carry the other destinations.
  const purchases = mainHtml((await f.get("/account/purchases")).text);
  expect(purchases).not.toContain("account-links");
  expect(purchases).not.toContain("/account/billing");
  expect(purchases).not.toContain("/account/coaching");
  expect(
    [...purchases.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]),
  ).toEqual(["/account"]);
});

it("GAPS-01 an administrator's invoice links stay in administration; a member's keep theirs", async () => {
  const f = fixture();
  const staff = (await f.get(`/operator/invoices/${id}`)).text;
  // #850 MENUALL-01/BACK-01: the menu, then one way back to the list.
  expect(staff).toContain(
    '<main id="main"><nav class="admin-menu" aria-label="Administration"><a href="/operator">Students</a><a href="/operator/invoices" aria-current="page">Invoices</a>',
  );
  expect(staff).toContain('<a href="/operator/invoices">All invoices</a>');
  expect(staff).not.toContain('href="/account/purchases"');
  const member = (await f.get(`${base}/invoices/${id}`)).text;
  expect(member).toContain('<a href="/account/purchases">All invoices</a>');
  expect(member).not.toContain("admin-menu");
});
it("GAPS-02 confirms a prepared proposal and keeps the learner selected", async () => {
  const f = fixture();
  const done = await f.post(`${admin}/plans`, {
    ownerId: id,
    courses: JSON.stringify(["FND-001", 2]),
    "amount_FND-001_2": "10.01",
    tax: "1.00",
    cadence: "one_time",
    startsOn: "2026-10-31",
  });
  expect(done.status).toBe(303);
  expect(done.headers.location).toBe(`${admin}?ownerId=${id}&prepared=1`);
  const page = await f.get(done.headers.location!);
  expect(page.status).toBe(200);
  expect(page.text).toContain(
    '<p role="status">Proposal prepared. The student can now review and accept it under Invoices.</p>',
  );
  expect((await f.get(`${admin}?ownerId=${id}`)).text).not.toContain(
    "Course billing proposal prepared",
  );
  expect((await f.get(`${admin}?ownerId=${id}&prepared=2`)).status).toBe(422);
  expect((await f.get(`${admin}?prepared=1`)).status).toBe(422);
});

const refundForm = {
  amount: "1.00",
  refundedOn: "2026-10-31",
  evidence: " Invented refund ",
  confirm: "refunded",
};
it("MANPAY-04 posts a confirmed refund and refuses anything unconfirmed or unavailable", async () => {
  const f = fixture();
  expect((await f.post(`${admin}/${id}/refund`, refundForm)).status).toBe(303);
  expect(f.service.refund.mock.calls[0]![1]).toMatchObject({
    amountCents: 100,
    refundedOn: "2026-10-31",
    evidence: "Invented refund",
  });
  for (const fields of [
    { ...refundForm, confirm: "no" },
    { ...refundForm, amount: "bad" },
  ])
    expect((await f.post(`${admin}/${id}/refund`, fields)).status).toBe(422);
  await f.post(`${admin}/${id}/refund`, {
    amount: "1.00",
    confirm: "refunded",
  });
  expect(f.service.refund.mock.lastCall![1]).toMatchObject({ evidence: "" });
  f.service.refund.mockResolvedValueOnce({ kind: "conflict" });
  expect((await f.post(`${admin}/${id}/refund`, refundForm)).status).toBe(409);
  expect(
    (await f.post(`${admin}/${id}/refund`, { ...refundForm, extra: "x" }))
      .status,
  ).toBe(403);
});
it("MANPAY-01/03/04 shows payment history, statuses and the refund form only when funds remain", async () => {
  const f = fixture();
  const paidDoc = { ...doc, paidCents: 300, refundedCents: 100 };
  const payments = [
    {
      kind: "receipt",
      amountCents: 300,
      on: "2026-10-30",
      evidence: "<Invented>",
      verification: "manual_unverified",
      recordedBy: "Staff account 12345678",
    },
    {
      kind: "refund",
      amountCents: 100,
      on: "2026-10-31",
      evidence: null,
      verification: "manual_unverified",
    },
  ];
  const stored = {
    ...invoice,
    document: paidDoc,
    paidCents: 300,
    refundedCents: 100,
    payments,
  };
  f.service.invoice.mockResolvedValueOnce(ready(stored));
  const page = await f.get(`${admin}/${id}`);
  expect(page.text).toContain("Payment record");
  expect(page.text).toContain("&lt;Invented&gt;");
  expect(page.text).toContain("Not recorded");
  expect(page.text).toContain("Staff account 12345678");
  expect(page.text).toContain("−CAD 1.00");
  expect(page.text).toContain("Recorded refund");
  expect(page.text).toContain(
    "Recorded manually by staff when the offline payment was received",
  );
  expect(page.text).toContain(">Record offline refund</button>");
  f.service.invoice.mockResolvedValueOnce(
    ready({ ...stored, refundedCents: 300 }),
  );
  expect((await f.get(`${admin}/${id}`)).text).not.toContain(
    ">Record offline refund</button>",
  );
  f.service.invoice.mockResolvedValueOnce(ready(invoice));
  const plain = await f.get(`${admin}/${id}`);
  expect(plain.text).not.toContain("Payment record");
  expect(plain.text).not.toContain(">Record offline refund</button>");
});
it("MANPAY-03 shows the member a receipt-only record with no staff column or refund note", async () => {
  const f = fixture();
  f.service.invoice.mockResolvedValueOnce(
    ready({
      ...invoice,
      paidCents: 300,
      document: { ...doc, paidCents: 300 },
      payments: [
        {
          kind: "receipt",
          amountCents: 300,
          on: "2026-10-30",
          evidence: "Invented reference",
          verification: "manual_unverified",
        },
      ],
    }),
  );
  const page = await f.get(`${base}/invoices/${id}`);
  expect(page.text).toContain("Invented reference");
  expect(page.text).toContain(
    "Recorded manually by staff when the offline payment was received",
  );
  expect(page.text).not.toContain("Recorded by");
  expect(page.text).not.toContain("does not reopen this balance");
  expect(page.text).not.toContain("Recorded refund");
  expect(page.text).not.toContain("Record offline refund");
});
it("WALK-04 offers only the invoice actions the record can still accept", async () => {
  const f = fixture();
  const page = async (value: unknown) => {
    f.service.invoice.mockResolvedValueOnce(ready(value));
    return (await f.get(`${admin}/${id}`)).text;
  };
  const unpaid = await page(invoice);
  expect(unpaid).toContain(">Record offline payment</button>");
  expect(unpaid).toContain("Balance still due: CAD 11.00.");
  expect(unpaid).toContain(">Void unpaid invoice</button>");

  const part = await page({
    ...invoice,
    paidCents: 500,
    document: { ...doc, paidCents: 500 },
  });
  expect(part).toContain(">Record offline payment</button>");
  expect(part).toContain("Balance still due: CAD 6.00.");
  expect(part).not.toContain(">Void unpaid invoice</button>");

  const paid = await page({
    ...invoice,
    paidCents: 1100,
    document: { ...doc, paidCents: 1100 },
  });
  expect(paid).not.toContain(">Record offline payment</button>");
  expect(paid).not.toContain(">Void unpaid invoice</button>");
  expect(paid).toContain("<p>Paid in full.</p>");
  expect(paid).toContain(">Record offline refund</button>");

  const voided = await page({
    ...invoice,
    voidReason: "Invented wrong bundle",
    document: { ...doc, voidReason: "Invented wrong bundle" },
  });
  expect(voided).not.toContain(">Record offline payment</button>");
  expect(voided).not.toContain(">Void unpaid invoice</button>");
});

it("WALK-02/#846 FOLD-01 tells a member with no invoices so, and names each invoice by what it bills", async () => {
  const f = fixture();
  const empty = mainHtml((await f.get(base)).text);
  expect(empty).toBe(
    '<main id="main"><section class="invoice-workspace"><h1>Invoices</h1><p>No invoices yet.</p><p><a href="/account">My account</a></p></section>',
  );
  const coaching = {
    month: "2026-09",
    minutes: 360,
    rateCents: 3000,
    rateVersion: 1,
    rateId: id,
    submissionRevision: 1,
    replacesInvoiceId: null,
  };
  f.service.overview.mockResolvedValueOnce(
    ready({
      plans: [],
      invoices: [
        {
          ...invoice,
          totalCents: 20340,
          document: { ...doc, sample: false, coaching },
        },
        {
          ...invoice,
          totalCents: 20340,
          paidCents: 20340,
          document: {
            ...doc,
            sample: false,
            coaching: {
              ...coaching,
              month: "2026-09-01",
              periodStart: "2026-09-01",
              periodEnd: "2026-09-14",
            },
          },
        },
        { ...invoice, document: { ...doc, sample: true } },
        {
          ...invoice,
          voidReason: "wrong period",
          document: {
            ...doc,
            sample: false,
            coachingTerms: {
              version: 1,
              startsOn: "2026-12-01",
              endsOn: "2027-05-31",
            },
          },
        },
      ],
      today: "2026-10-31",
      unavailable: {},
    }),
  );
  const listed = mainHtml((await f.get(base)).text);
  expect(listed).toContain(
    `<h1>Invoices</h1><p class="small">Sample invoices are not payable.</p><ul class="invoice-list"><li><a href="${base}/invoices/${id}">Coaching · September 2026</a> — CAD 203.40 — Unpaid</li><li><a href="${base}/invoices/${id}">Coaching · 1 Sept 2026 to 14 Sept 2026</a> — CAD 203.40 — Paid</li><li><a href="${base}/invoices/${id}">Courses · October 2026</a> — CAD 11.00 — Unpaid</li><li><a href="${base}/invoices/${id}">Coaching · 1 Dec 2026 to 31 May 2027</a> — CAD 11.00 — Void</li></ul>`,
  );
  expect(listed).not.toContain("No invoices yet");
  // The reference is in the link, never the visible name.
  expect(listed.replace(/<[^>]+>/g, " ")).not.toContain(id);
  expect(listed).not.toContain("DN-invented");
  expect(listed.match(/not payable/gi)).toHaveLength(1);
});
it("FOLD-01 course proposals appear only once one is prepared, under one short line", async () => {
  const f = fixture();
  f.service.overview.mockResolvedValueOnce(
    ready({
      plans: [
        {
          id,
          terms: { ...terms, sample: false },
          state: "offered",
          revision: 1,
        },
      ],
      invoices: [{ ...invoice, document: { ...doc, sample: false } }],
      today: "2026-10-31",
      unavailable: {},
    }),
  );
  const html = mainHtml((await f.get(base)).text);
  expect(html).not.toContain("Sample invoices are not payable");
  expect(html).toContain(
    `</ul><h2>Course proposals</h2><p>Accepting a proposal creates an invoice; nothing is charged automatically. Cancel a monthly agreement before accepting a replacement.</p><article id="plan-${id}"><h3>Course bundle</h3>`,
  );
  expect(html).toContain("Accept courses and create invoice");
});
it("ISSUER-02 prepares configured course billing with computed 13% HST and no tax field", async () => {
  const f = fixture();
  (f.service as Record<string, unknown>).tax = {
    label: "HST",
    registration: "713254472RT0001",
    rateBasisPoints: 1300,
  };
  const form = (await f.get(admin)).text;
  expect(form).toContain("HST at 13% is added to each invoice");
  expect(form).not.toContain('name="tax"');
  const fields = {
    ownerId: id,
    courses: JSON.stringify(["FND-001", 2]),
    "amount_FND-001_2": "100.00",
    cadence: "one_time",
    startsOn: "2026-11-30",
  };
  expect((await f.post(`${admin}/plans`, fields)).status).toBe(303);
  expect(f.service.propose.mock.calls[0]![1]).not.toHaveProperty("taxCents");
  expect(
    (await f.post(`${admin}/plans`, { ...fields, tax: "0.00" })).status,
  ).toBe(403);
  expect(f.service.propose).toHaveBeenCalledTimes(1);
  const hst = {
    label: "HST",
    registration: "713254472RT0001",
    rateBasisPoints: 1300,
  };
  f.service.overview.mockResolvedValueOnce(
    ready({
      plans: [
        {
          id,
          ownerId: id,
          state: "offered",
          revision: 1,
          terms: {
            ...terms,
            courses: [{ ...terms.courses[0], amountCents: 10000 }],
            cadence: "one_time",
            startsOn: "2026-11-30",
            taxCents: 1300,
            sample: false,
            issuer: "Deep Native Inc. · Ontario, Canada",
            tax: hst,
          },
        },
      ],
      invoices: [],
      today: "2026-11-09",
      unavailable: {},
    }),
  );
  const member = (await f.get(base)).text;
  expect(member).toContain("HST 13% CAD 13.00");
  expect(member).toContain("HST registration number 713254472RT0001");
  expect(member).toContain("Total: CAD 113.00");
});

it("RECIPIENT-01/04/05 the billing recipient and course forms suggest the member and keep an optional company", async () => {
  const f = fixture();
  f.profiles.suggest.mockResolvedValue(
    ready({ name: "陳 Registered", email: "", revision: 0 }),
  );
  f.profiles.suggest.mockResolvedValue(
    ready({
      name: "Saved",
      email: "saved@example.invalid",
      company: "<b>Invented</b> Co",
      revision: 2,
    }),
  );
  await f.post("/account/billing", {
    name: "Saved",
    email: "saved@example.invalid",
    company: "Invented Co",
    revision: "2",
  });
  expect(f.profiles.save).toHaveBeenLastCalledWith(token, {
    name: "Saved",
    email: "saved@example.invalid",
    company: "Invented Co",
    revision: 2,
  });
  f.profiles.save.mockResolvedValueOnce({ kind: "invalid" });
  const refused = await f.post("/account/billing", {
    name: "Saved",
    email: "saved@example.invalid",
    company: "Kept <attempt>",
  });
  expect(refused.headers.location).toBe("/account?billing=invalid#billing");
  expect(refused.text).not.toContain("attempt");
  f.service.overview.mockResolvedValue(
    ready({
      plans: [{ id, terms, state: "offered", revision: 1 }],
      invoices: [],
      today: "2026-10-31",
      unavailable: {},
    }),
  );
  const r = await f.get(base);
  expect(r.text).toContain(
    '<label>Company name (optional)<input name="company" maxlength="200" value="&lt;b&gt;Invented&lt;/b&gt; Co"></label>',
  );
  const operationId = randomUUID();
  await f.post(`${base}/plans/${id}/accept`, {
    operationId,
    name: "陳",
    email: "invented@example.invalid",
    company: "Invented Co",
    confirm: "accept",
  });
  expect(f.service.accept).toHaveBeenLastCalledWith(token, {
    planId: id,
    operationId,
    expectedRevision: 1,
    name: "陳",
    email: "invented@example.invalid",
    company: "Invented Co",
  });
});

// #854 Part 2: the administrator's invoice page reads like an invoicing tool.
const adminPage = async (value: unknown, noSender = false) => {
  const f = fixture(false, noSender);
  f.service.invoice.mockResolvedValueOnce(ready(value));
  return mainHtml((await f.get(`${admin}/${id}`)).text);
};
/** Every form on the page, with its one-time operation and CSRF values masked. */
const formsOf = (html: string) =>
  [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) =>
    m[0]
      .replace(
        /name="operationId" value="[^"]+"/g,
        'name="operationId" value="OP"',
      )
      .replace(/name="csrf" value="[^"]+"/g, 'name="csrf" value="CSRF"'),
  );
const formHead = (action: string) =>
  `<form method="post" action="${admin}/${id}/${action}"><input type="hidden" name="csrf" value="CSRF"><input type="hidden" name="revision" value="1"><input type="hidden" name="operationId" value="OP">`;
// The forms exactly as the page offered them before #854.
const SEND_FORM = `${formHead("email")}<label class="check"><input type="checkbox" name="confirm" value="send" required><span>Simulate delivery only; no email will be sent.</span></label><button>Simulate invoice email</button></form>`;
const PAYMENT_FORM = `${formHead("payment")}<label>Amount received (CAD)<input name="amount" inputmode="decimal" required></label><label>Received on<input type="date" name="receivedOn" required></label><label>Evidence reference<input name="evidence" maxlength="200" required></label><label class="check"><input type="checkbox" name="confirm" value="received" required><span>I verified these funds were received for this exact invoice.</span></label><button>Record offline payment</button></form>`;
const VOID_FORM = `${formHead("void")}<label>Reason<input name="reason" maxlength="500" required></label><label class="check"><input type="checkbox" name="confirm" value="void" required><span>Void this unpaid invoice. This does not cancel its course agreement or refund any funds.</span></label><button class="secondary">Void unpaid invoice</button></form>`;
const REFUND_FORM = `${formHead("refund")}<label>Amount refunded (CAD)<input name="amount" inputmode="decimal" required></label><label>Refunded on<input type="date" name="refundedOn" required></label><label>Evidence reference<input name="evidence" maxlength="200" required></label><label class="check"><input type="checkbox" name="confirm" value="refunded" required><span>I confirm this refund was sent for this exact invoice.</span></label><button>Record offline refund</button></form>`;
const paidInvoice = {
  ...invoice,
  paidCents: 1100,
  delivery: "sent" as const,
  document: { ...doc, paidCents: 1100 },
  payments: [
    {
      kind: "receipt",
      amountCents: 1100,
      on: "2026-11-02",
      evidence: "Invented transfer",
      verification: "manual_unverified",
    },
  ],
};
const voidInvoice = {
  ...invoice,
  voidReason: "Wrong <course> bundle",
  document: { ...doc, voidReason: "Wrong <course> bundle" },
};

it("PAGE854-01 the administrator's invoice opens with its number, a payment badge and the delivery word, before the document", async () => {
  const html = await adminPage(invoice);
  expect(html).toContain(
    '<div class="invoice-header"><h1>Invoice DN-invented</h1><p class="invoice-state"><span class="badge badge-unpaid">Unpaid</span> <span class="invoice-delivery">Not sent</span></p><p class="invoice-due">No due date</p></div>',
  );
  expect(html.indexOf('class="invoice-header"')).toBeLessThan(
    html.indexOf('<article class="invoice-document">'),
  );
  // One page title: the document's own title steps down a level.
  expect(html.match(/<h1>/g)).toHaveLength(1);
  expect(html).toContain('<h2 class="invoice-title">Invoice</h2>');
  const state = (page: string) =>
    page.match(/<p class="invoice-state">([\s\S]*?)<\/p>/)![1];
  for (const [value, expected] of [
    [
      { ...invoice, paidCents: 500 },
      '<span class="badge badge-partly-paid">Partly paid</span> <span class="invoice-delivery">Not sent</span>',
    ],
    [
      paidInvoice,
      '<span class="badge badge-paid">Paid</span> <span class="invoice-delivery">Simulated</span>',
    ],
    [
      { ...paidInvoice, document: { ...paidInvoice.document, sample: false } },
      '<span class="badge badge-paid">Paid</span> <span class="invoice-delivery">Sent</span>',
    ],
    [
      { ...paidInvoice, refundedCents: 1100 },
      '<span class="badge badge-refunded">Refunded</span> <span class="invoice-delivery">Simulated</span>',
    ],
    [
      { ...paidInvoice, refundedCents: 100 },
      '<span class="badge badge-partly-refunded">Partly refunded</span> <span class="invoice-delivery">Simulated</span>',
    ],
    [
      { ...invoice, delivery: "sending" },
      '<span class="badge badge-unpaid">Unpaid</span> <span class="invoice-delivery">Sending</span>',
    ],
    [
      { ...invoice, delivery: "unconfirmed" },
      '<span class="badge badge-unpaid">Unpaid</span> <span class="invoice-delivery warning">Unconfirmed</span>',
    ],
    [voidInvoice, '<span class="badge badge-void">Void</span>'],
  ] as const)
    expect(state(await adminPage(value))).toBe(expected);
});

it("PAGE854-02 one row of actions opens panels below it holding the unchanged forms, each only where the page offered it before", async () => {
  const unpaid = await adminPage(invoice);
  // The bar is one row of links and buttons; no form sits inside it.
  expect(unpaid).toContain(
    '<div class="invoice-actions" role="group" aria-label="Invoice actions"><a class="action" href="#send">Send</a><a class="action" href="#payment">Record payment</a><details class="action-menu"><summary>More</summary><ul><li><a class="action" href="#void">Void</a></li></ul></details></div>',
  );
  const bar = unpaid.match(
    /<div class="action-panels">[\s\S]*?<\/section><\/div>/,
  )![0];
  // The panels follow the bar and What's next, one after another.
  expect(unpaid.indexOf('class="whats-next"')).toBeLessThan(
    unpaid.indexOf('<div class="action-panels">'),
  );
  expect(bar).toMatch(
    /^<div class="action-panels"><section id="send" class="action-panel suggested" aria-labelledby="send-title"><h2 id="send-title">Send the invoice<\/h2><form[\s\S]*<\/section><section id="payment" class="action-panel" aria-labelledby="payment-title"><h2 id="payment-title">Record a payment<\/h2>[\s\S]*<\/section><section id="void" class="action-panel" aria-labelledby="void-title"><h2 id="void-title">Void this invoice<\/h2>/,
  );
  expect(bar).toContain(
    "<p>Balance still due: CAD 11.00. A receipt can't be more than this.</p>",
  );
  expect(formsOf(bar)).toEqual([SEND_FORM, PAYMENT_FORM, VOID_FORM]);
  // Every form is in the action bar; none is left below the document.
  expect(formsOf(unpaid)).toEqual([SEND_FORM, PAYMENT_FORM, VOID_FORM]);
  for (const gone of [
    "<h2>Send the invoice</h2>",
    "<h2>Record offline funds received</h2>",
    "<h2>Correct an unpaid invoice</h2>",
    "<h2>Record an offline refund</h2>",
    '<section class="invoice-controls">',
  ])
    expect(unpaid).not.toContain(gone);

  // Paid with funds left to refund: no payment or void, refund under More.
  const paid = await adminPage({ ...paidInvoice, refundedCents: 100 });
  expect(formsOf(paid)).toEqual([SEND_FORM, REFUND_FORM]);
  expect(paid).not.toContain('id="payment"');
  expect(paid).not.toContain('id="void"');
  expect(paid).toContain(
    '<details class="action-menu"><summary>More</summary><ul><li><a class="action" href="#refund">Record refund</a></li></ul></details></div>',
  );
  expect(paid).toContain(
    '<section id="refund" class="action-panel" aria-labelledby="refund-title"><h2 id="refund-title">Record a refund</h2><p>Use this after the money has actually gone back.',
  );

  // Fully refunded: nothing under More, so no More.
  const refunded = await adminPage({ ...paidInvoice, refundedCents: 1100 });
  expect(formsOf(refunded)).toEqual([SEND_FORM]);
  expect(refunded).not.toContain("<summary>More</summary>");

  // Partly paid: payment and refund, no void.
  const part = await adminPage({
    ...invoice,
    paidCents: 500,
    document: { ...doc, paidCents: 500 },
  });
  expect(formsOf(part)).toEqual([SEND_FORM, PAYMENT_FORM, REFUND_FORM]);

  // Void: no actions and no panels.
  const voided = await adminPage(voidInvoice);
  expect(formsOf(voided)).toEqual([]);
  expect(voided).not.toContain("action-panels");
  expect(voided).not.toContain("invoice-actions");

  // No email address, or no email on this service: no Send panel.
  for (const page of [
    await adminPage({ ...invoice, document: { ...doc, recipientEmail: "" } }),
    await adminPage(invoice, true),
  ]) {
    expect(page).not.toContain('id="send"');
    expect(formsOf(page)).toEqual([PAYMENT_FORM, VOID_FORM]);
  }

  // Printing uses the browser's own command; no page script.
  expect(unpaid).not.toContain("<script");
  expect(unpaid).toContain(
    "<p>Use your browser’s Print command to print this invoice or save it as a PDF.</p>",
  );
});

it("PAGE854-03 What's next names the one usual next step and opens its panel", async () => {
  const next = (page: string) =>
    page.match(/<section class="whats-next"[\s\S]*?<\/section>/)![0];
  // The suggested panel shows until another action is chosen.
  const open = (page: string) =>
    [
      ...page.matchAll(/<section id="(\w+)" class="action-panel suggested"/g),
    ].map((m) => m[1]);

  const unsent = await adminPage(invoice);
  expect(next(unsent)).toBe(
    '<section class="whats-next" aria-labelledby="whats-next"><h2 id="whats-next">What’s next</h2><p>Not sent yet. Send it to 陳.</p><a class="button" href="#send">Send</a></section>',
  );
  expect(open(unsent)).toEqual(["send"]);
  // What's next sits between the action bar and the document.
  expect(unsent.indexOf('class="invoice-actions"')).toBeLessThan(
    unsent.indexOf('class="whats-next"'),
  );
  expect(unsent.indexOf('class="whats-next"')).toBeLessThan(
    unsent.indexOf('<article class="invoice-document">'),
  );

  const sent = await adminPage({ ...invoice, delivery: "sent" });
  expect(next(sent)).toContain(
    '<p>Record a payment when it arrives.</p><a class="button" href="#payment">Record payment</a>',
  );
  expect(open(sent)).toEqual(["payment"]);

  const paid = await adminPage(paidInvoice);
  expect(next(paid)).toContain("<p>Paid in full on 2 Nov 2026.</p></section>");
  expect(open(paid)).toEqual([]);
  // Paid without a recorded receipt date, and refunded.
  expect(next(await adminPage({ ...paidInvoice, payments: [] }))).toContain(
    "<p>Paid in full.</p>",
  );
  expect(
    next(await adminPage({ ...paidInvoice, refundedCents: 1100 })),
  ).toContain("<p>Refunded in full; nothing is due.</p>");
  expect(
    next(await adminPage({ ...paidInvoice, refundedCents: 100 })),
  ).toContain("<p>Partly refunded; nothing is due.</p>");

  const voided = await adminPage(voidInvoice);
  expect(next(voided)).toContain(
    "<p>Voided: Wrong &lt;course&gt; bundle.</p></section>",
  );
  expect(
    next(
      await adminPage({
        ...voidInvoice,
        voidReason: "Duplicate.",
      }),
    ),
  ).toContain("<p>Voided: Duplicate.</p>");
  for (const gone of ['id="send"', 'id="payment"', 'id="void"'])
    expect(voided).not.toContain(gone);

  const unconfirmed = await adminPage({ ...invoice, delivery: "unconfirmed" });
  // #858 RESEND-01/02: Unconfirmed opens Send again or mark as sent.
  expect(next(unconfirmed)).toContain(
    '<p>Delivery unconfirmed: ask the student whether it arrived. Mark it as sent if it did, or send it again.</p><a class="button" href="#send">Send again or mark sent</a></section>',
  );
  expect(open(unconfirmed)).toEqual(["send"]);
  expect(unconfirmed).toContain(
    '<section id="send" class="action-panel suggested" aria-labelledby="send-title"><h2 id="send-title">Send again or mark as sent</h2>',
  );

  const noEmail = await adminPage({
    ...invoice,
    document: { ...doc, recipientEmail: "" },
  });
  expect(next(noEmail)).toContain(
    '<p>No email on file; the student sees it under Invoices. Record a payment when it arrives.</p><a class="button" href="#payment">Record payment</a>',
  );
  expect(open(noEmail)).toEqual(["payment"]);
  const noSender = await adminPage(invoice, true);
  expect(next(noSender)).toContain(
    // #910: and says to download the PDF and send it.
    "<p>Download the PDF and send it to 陳 yourself. Record a payment when it arrives.</p>",
  );
  expect(open(noSender)).toEqual(["payment"]);
});

it("PAGE854-04 the timeline lists what happened to the invoice", async () => {
  const timeline = (page: string) =>
    page.match(/<section class="invoice-timeline"[\s\S]*?<\/section>/)![0];
  expect(timeline(await adminPage(invoice))).toBe(
    '<section class="invoice-timeline" aria-labelledby="invoice-timeline"><h2 id="invoice-timeline">Timeline</h2><ol><li>Issued 31 Oct 2026</li><li>Not sent</li></ol></section>',
  );
  const events = timeline(
    await adminPage({
      ...paidInvoice,
      refundedCents: 100,
      payments: [
        ...paidInvoice.payments,
        {
          kind: "refund",
          amountCents: 100,
          on: "2026-11-03",
          evidence: null,
          verification: "manual_unverified",
        },
        {
          kind: "receipt",
          amountCents: 200,
          on: "2026-11-04",
          evidence: null,
          verification: "signed_test_event",
        },
        {
          kind: "refund",
          amountCents: 200,
          on: "2026-11-04",
          evidence: null,
          verification: "signed_test_event",
        },
        {
          kind: "failure",
          amountCents: 300,
          on: "2026-11-05",
          evidence: null,
          verification: "signed_test_event",
        },
        {
          kind: "held",
          amountCents: 400,
          on: "2026-11-05",
          evidence: null,
          verification: "signed_test_event",
        },
      ],
    }),
  );
  expect(events).toContain(
    "<ol><li>Issued 31 Oct 2026</li><li>Delivery simulated; no email sent</li><li>2 Nov 2026 · Payment received · CAD 11.00</li><li>3 Nov 2026 · Refund · CAD 1.00</li><li>4 Nov 2026 · Test receipt · CAD 2.00</li><li>4 Nov 2026 · Test refund · CAD 2.00</li><li>5 Nov 2026 · Test payment failed · CAD 3.00</li><li>5 Nov 2026 · Test event not applied · CAD 4.00</li></ol>",
  );
  for (const [delivery, text] of [
    ["sending", "Sending"],
    ["unconfirmed", "Delivery unconfirmed"],
  ] as const)
    expect(timeline(await adminPage({ ...invoice, delivery }))).toContain(
      `<li>${text}</li>`,
    );
  expect(
    timeline(
      await adminPage({
        ...paidInvoice,
        document: { ...paidInvoice.document, sample: false },
      }),
    ),
  ).toContain("<li>Sent by email</li>");
  expect(timeline(await adminPage(voidInvoice))).toContain(
    "<li>Issued 31 Oct 2026</li><li>Not sent</li><li>Voided: Wrong &lt;course&gt; bundle</li></ol>",
  );
  // An issue date that is not a calendar day is shown as written.
  expect(
    timeline(
      await adminPage({ ...invoice, document: { ...doc, issuedOn: "<soon>" } }),
    ),
  ).toContain("<li>Issued &lt;soon&gt;</li>");
  // The timeline follows the document.
  const page = await adminPage(invoice);
  expect(page.indexOf("</article>")).toBeLessThan(
    page.indexOf('class="invoice-timeline"'),
  );
});

it("PAGE854-05 the student's invoice page is unchanged: no action bar, What's next, timeline or print script", async () => {
  const f = fixture();
  const member = mainHtml((await f.get(`${base}/invoices/${id}`)).text);
  for (const gone of [
    "invoice-actions",
    "whats-next",
    "invoice-timeline",
    "invoice-header",
    "<script",
    "<form",
  ])
    expect(member).not.toContain(gone);
  expect(member).toContain("<h1>Invoice</h1>");
  // #878 SPDF-03: Download PDF replaces the print hint.
  expect(member).toContain(
    `<aside class="invoice-controls"><p class="invoice-download"><a class="button secondary" href="${base}/invoices/${id}/pdf" download>Download PDF</a></p><p class="back-link">`,
  );
  expect(member).not.toContain("Print command");
});
it("LIST854-07 the status words read the same from a list row or a stored invoice", () => {
  // A stored invoice carries numbers and may have no refund field.
  expect(
    paymentLabel({ voided: false, totalCents: 1000, paidCents: 400 }),
  ).toBe("Partly paid");
  expect(
    paymentLabel({
      voided: false,
      totalCents: 1000,
      paidCents: 1000,
      refundedCents: 1000,
    }),
  ).toBe("Refunded");
  expect(
    paymentLabel({ voided: true, totalCents: "1000", paidCents: "0" }),
  ).toBe("Void");
  expect(deliveryLabel({ delivery: "sent", sample: true })).toBe("Simulated");
  expect(deliveryLabel({ delivery: "sent" })).toBe("Sent");
  expect(deliveryLabel({ delivery: "unconfirmed", sample: true })).toBe(
    "Unconfirmed: check the recipient's inbox before sending again",
  );
});
it("TERMS856-23 the list shows the Due column, — for old invoices, and Overdue with how many days", async () => {
  const f = fixture();
  f.service.adminOverview.mockResolvedValue(
    listed([
      another(2, { delivery: "sent", overdueDays: 12, dueOn: "2026-11-02" }),
      another(3, { delivery: "sent", overdueDays: 1, paidCents: "100" }),
      another(4, { dueOn: null }),
    ]),
  );
  const main = mainHtml((await f.get("/operator/invoices")).text);
  const rows = [...main.matchAll(/<tr><td.*?<\/tr>/g)].map((m) => m[0]);
  expect(rows[0]).toContain(
    '<td data-label="Due">2 Nov 2026</td><td data-label="Amount">CAD 720.00</td><td data-label="Balance">CAD 720.00</td><td data-label="Status"><div class="invoice-status"><span class="badge badge-overdue">Overdue</span> 12 days overdue</div></td>',
  );
  expect(rows[1]).toContain(
    '<span class="badge badge-overdue">Overdue</span> 1 day overdue',
  );
  expect(rows[2]).toContain(
    '<td data-label="Due">—</td><td data-label="Amount">CAD 720.00</td><td data-label="Balance">CAD 720.00</td><td data-label="Status"><div class="invoice-status"><span class="badge badge-unpaid">Unpaid</span> Not sent</div>',
  );
  expect((await f.get("/operator/invoices?status=overdue")).status).toBe(200);
  expect(f.service.adminOverview).toHaveBeenLastCalledWith(
    token,
    undefined,
    "overdue",
    1,
  );
});
it("TERMS856-24 the invoice page shows the due date, and What's next says how long it is overdue", async () => {
  const due = {
    ...invoice,
    delivery: "sent" as const,
    document: { ...doc, sample: false, terms: "net_15", dueOn: "2026-11-15" },
  };
  const onTime = await adminPage({ ...due, overdueDays: null });
  expect(onTime).toContain(
    '<span class="badge badge-unpaid">Unpaid</span> <span class="invoice-delivery">Sent</span></p><p class="invoice-due">Due 15 Nov 2026</p></div>',
  );
  expect(onTime).toContain("<p>Record a payment when it arrives.</p>");
  const late = await adminPage({ ...due, overdueDays: 3 });
  expect(late).toContain(
    '<p class="invoice-state"><span class="badge badge-overdue">Overdue</span> <span class="invoice-delivery">Sent</span></p><p class="invoice-due">Due 15 Nov 2026</p>',
  );
  expect(late).toContain(
    '<p>Overdue by 3 days. Record a payment when it arrives.</p><a class="button" href="#payment">Record payment</a>',
  );
  expect(late).toContain(
    '<section id="payment" class="action-panel suggested"',
  );
  expect(await adminPage({ ...due, overdueDays: 1 })).toContain(
    "<p>Overdue by 1 day. Record a payment when it arrives.</p>",
  );
  // The printed document carries the terms and due date too.
  expect(late).toContain(
    "<dt>Terms :</dt><dd>Net 15</dd><dt>Due Date :</dt><dd>15 Nov 2026</dd>",
  );
});

// #877 PDFDL: the administrator's invoice as a downloaded PDF.
it("PDFDL-01/05 the PDF address downloads the invoice as a private, safely named attachment", async () => {
  const f = fixture();
  const res = await withLoopback(f.app, (s) =>
    request(s).get(`${admin}/${id}/pdf`).buffer(true).parse(binaryBody),
  );
  expect(res.status).toBe(200);
  expect(res.headers["content-type"]).toBe("application/pdf");
  expect(res.headers["content-disposition"]).toBe(
    'attachment; filename="DN-invented.pdf"',
  );
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.headers["x-content-type-options"]).toBe("nosniff");
  expect(f.service.invoice).toHaveBeenCalledWith(token, id, true);
  const text = pdfText(res.body as Buffer);
  expect(text).toContain("SAMPLE · NOT PAYABLE");
  expect(text).toContain("# DN-invented");
  expect(text).toContain("Total CAD 11.00");
});
it("PDFDL-04 a refused, missing, malformed or unavailable PDF request returns the usual invoice error page and no PDF", async () => {
  for (const [kind, status] of [
    ["denied", 403],
    ["not-found", 404],
    ["unavailable", 503],
  ] as const) {
    const f = fixture();
    f.service.invoice.mockResolvedValueOnce({ kind });
    const res = await f.get(`${admin}/${id}/pdf`);
    expect(res.status).toBe(status);
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
    expect(res.headers["content-disposition"]).toBeUndefined();
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.text).toContain("Invoice request not confirmed");
  }
  const f = fixture();
  expect((await f.get(`${admin}/not-a-uuid/pdf`)).status).toBe(422);
  expect((await f.get(`${admin}/${id}/pdf?download=1`)).status).toBe(403);
  expect(f.service.invoice).not.toHaveBeenCalled();
  expect((await fixture(true).get(`${admin}/${id}/pdf`)).status).toBe(503);
});
it("PDFDL-01 the administrator's invoice offers Download PDF from its own address", async () => {
  for (const value of [invoice, voidInvoice, paidInvoice]) {
    const html = await adminPage(value);
    expect(html).toContain(
      `</div><p class="invoice-download"><a class="button secondary" href="${admin}/${id}/pdf" download>Download PDF</a></p>`,
    );
    expect(html).not.toContain(`${base}/invoices/${id}/pdf`);
  }
});

// #878 SPDF: the student downloads their own invoice as the same PDF.
it("SPDF-01/03 the student's invoice offers Download PDF, and its address downloads the same PDF as the administrator's", async () => {
  const f = fixture();
  for (const value of [invoice, voidInvoice, paidInvoice]) {
    f.service.invoice.mockResolvedValueOnce(ready(value));
    const page = (await f.get(`${base}/invoices/${id}`)).text;
    expect(page).toContain(
      `<p class="invoice-download"><a class="button secondary" href="${base}/invoices/${id}/pdf" download>Download PDF</a></p>`,
    );
    expect(page).not.toContain(`${admin}/${id}/pdf`);
  }
  const download = (path: string) =>
    withLoopback(f.app, (s) =>
      request(s).get(path).buffer(true).parse(binaryBody),
    );
  const own = await download(`${base}/invoices/${id}/pdf`);
  expect(own.status).toBe(200);
  expect(own.headers["content-type"]).toBe("application/pdf");
  expect(own.headers["content-disposition"]).toBe(
    'attachment; filename="DN-invented.pdf"',
  );
  expect(own.headers["cache-control"]).toBe("no-store");
  expect(own.headers["x-content-type-options"]).toBe("nosniff");
  // The student's own read: never the administrator's.
  expect(f.service.invoice).toHaveBeenLastCalledWith(token, id, false);
  const staff = await download(`${admin}/${id}/pdf`);
  expect(pdfText(own.body as Buffer)).toBe(pdfText(staff.body as Buffer));
  expect(pdfText(own.body as Buffer)).toContain("Total CAD 11.00");
});
it("SPDF-02/04 a refused, missing, malformed or unavailable student PDF request returns the usual invoice error page and no PDF", async () => {
  for (const [kind, status] of [
    ["denied", 403],
    ["not-found", 404],
    ["unavailable", 503],
  ] as const) {
    const f = fixture();
    f.service.invoice.mockResolvedValueOnce({ kind });
    const res = await f.get(`${base}/invoices/${id}/pdf`);
    expect(res.status).toBe(status);
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
    expect(res.headers["content-disposition"]).toBeUndefined();
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.text).toContain("Invoice request not confirmed");
    expect(f.service.invoice).toHaveBeenCalledWith(token, id, false);
  }
  const f = fixture();
  expect((await f.get(`${base}/invoices/not-a-uuid/pdf`)).status).toBe(422);
  expect((await f.get(`${base}/invoices/${id}/pdf?download=1`)).status).toBe(
    403,
  );
  expect(f.service.invoice).not.toHaveBeenCalled();
  expect((await fixture(true).get(`${base}/invoices/${id}/pdf`)).status).toBe(
    503,
  );
});

// #880 MAILPDF: the invoice email carries the Download PDF.
it("MAILPDF-01/03 the invoice email hands the sender the invoice PDF, and a failed send is handled as before", async () => {
  const f = fixture();
  expect(
    (await f.post(`${admin}/${id}/email`, { confirm: "send" })).status,
  ).toBe(303);
  expect(f.service.invoice).toHaveBeenCalledWith(token, id, true);
  const [address, document, link, attachment] = f.sender.send.mock.calls[0]!;
  expect([address, document, link]).toEqual([
    "invented@example.invalid",
    doc,
    `${origin}${base}/invoices/${id}`,
  ]);
  expect(attachment.name).toBe("DN-invented.pdf");
  const text = pdfText(attachment.content);
  expect(text).toContain("# DN-invented");
  expect(text).toContain("Total CAD 11.00");
  expect(f.service.finishEmail.mock.calls.at(-1)![3]).toBe(true);
  f.sender.send.mockRejectedValueOnce(Error("Private provider error"));
  expect(
    (await f.post(`${admin}/${id}/email`, { confirm: "send" })).status,
  ).toBe(303);
  expect(f.service.finishEmail.mock.calls.at(-1)![3]).toBe(false);
  // A refused or missing invoice is answered before anything is claimed.
  f.service.invoice.mockResolvedValueOnce({ kind: "denied" });
  const claims = f.service.claimEmail.mock.calls.length;
  expect(
    (await f.post(`${admin}/${id}/email`, { confirm: "send" })).status,
  ).toBe(403);
  expect(f.service.claimEmail.mock.calls.length).toBe(claims);
});
it("MAILPDF-04 a PDF too large to email is refused before the invoice is claimed, and nothing is sent", async () => {
  const f = fixture();
  const small = express();
  small.use(express.urlencoded({ extended: false }));
  small.use((_req, res, next) => {
    res.locals.token = token;
    next();
  });
  mountSimpleInvoiceRoutes(small, f.service as unknown as SimpleInvoiceStore, {
    ...f.options,
    invoiceEmailAttachmentLimit: 100,
  });
  const res = await withLoopback(small, (s) =>
    request(s)
      .post(`${admin}/${id}/email`)
      .set("Origin", origin)
      .type("form")
      .send({
        csrf: csrf(token, secret),
        operationId: randomUUID(),
        revision: "1",
        confirm: "send",
      }),
  );
  expect(res.status).toBe(413);
  expect(res.text).toContain("Invoice email not sent");
  expect(res.text).toContain(
    "This invoice’s PDF is too large to attach to an email. Nothing was sent. Download the PDF from the invoice page and send it another way.",
  );
  expect(res.text).toContain(`href="${admin}/${id}"`);
  expect(f.service.claimEmail).not.toHaveBeenCalled();
  expect(f.service.finishEmail).not.toHaveBeenCalled();
  expect(f.sender.send).not.toHaveBeenCalled();
});
// #869: an administrator withdraws an offer or cancels a monthly agreement.
it("PLANADMIN-01/03 lists open plans with a form that ends each one with a reason", async () => {
  const f = fixture();
  f.service.adminOverview.mockResolvedValue(
    ready({
      ...(listed([]).value as object),
      openPlans: [
        {
          id,
          state: "offered",
          revision: 1,
          cadence: "one_time",
          startsOn: "2026-12-01",
          student: "Mei <Tanaka>",
          totalCents: 1100,
        },
        {
          id,
          state: "active",
          revision: 3,
          cadence: "monthly",
          startsOn: "2026-11-01",
          student: null,
          totalCents: 3000,
        },
      ],
    }),
  );
  const main = mainHtml((await f.get(admin)).text);
  const plans = main.slice(main.indexOf('id="course-plans"'));
  for (const text of [
    "Mei &lt;Tanaka&gt;</strong> · One-time · CAD 11.00 · starts 2026-12-01 · Proposed, not accepted",
    "Reason for withdrawing this proposal",
    "Withdraw this proposal. The student can no longer accept it and sees your reason.",
    '<button class="secondary">Withdraw proposal</button>',
    "Name needed</strong> · Monthly · CAD 30.00 each month · starts 2026-11-01 · Accepted, invoicing monthly",
    "Reason for cancelling this agreement",
    "Stop invoicing this agreement from its next cycle. Invoices already issued are unchanged, and the student sees your reason.",
    '<button class="secondary">Cancel agreement</button>',
    `action="${admin}/plans/${id}/end"`,
    '<input type="hidden" name="revision" value="3">',
  ])
    expect(plans).toContain(text);
  f.service.adminOverview.mockResolvedValue(
    ready({ ...(listed([]).value as object), openPlans: [] }),
  );
  expect(mainHtml((await f.get(admin)).text)).toContain(
    "No open proposals or monthly agreements.",
  );
});
it("PLANADMIN-01/03 ends a plan, says so, and refuses a missing confirmation or a stale form", async () => {
  const f = fixture();
  const r = await f.post(`${admin}/plans/${id}/end`, {
    reason: "Wrong amount",
    confirm: "end",
  });
  expect(r.status).toBe(303);
  expect(r.headers.location).toBe(
    `${admin}?ownerId=${id}&ended=withdrawn#course-plans`,
  );
  expect(f.service.endPlan).toHaveBeenLastCalledWith(token, {
    planId: id,
    expectedRevision: 1,
    operationId: expect.any(String),
    reason: "Wrong amount",
  });
  expect(
    (await f.post(`${admin}/plans/${id}/end`, { reason: "x" })).status,
  ).toBe(422);
  f.service.endPlan.mockResolvedValueOnce({ kind: "conflict" });
  expect(
    (
      await f.post(`${admin}/plans/${id}/end`, {
        reason: "x",
        confirm: "end",
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await f.post(`${admin}/plans/${id}/end`, {
        reason: "x",
        confirm: "end",
        extra: "1",
      })
    ).status,
  ).not.toBe(303);
  expect(
    mainHtml((await f.get(`${admin}?ownerId=${id}&ended=withdrawn`)).text),
  ).toContain(
    '<p role="status">Proposal withdrawn. The student can no longer accept it.</p>',
  );
  expect(
    mainHtml((await f.get(`${admin}?ownerId=${id}&ended=cancelled`)).text),
  ).toContain(
    '<p role="status">Agreement cancelled. No further monthly invoices will be issued; issued invoices are unchanged.</p>',
  );
  for (const bad of [
    `${admin}?ended=withdrawn`,
    `${admin}?ownerId=${id}&ended=gone`,
  ])
    expect((await f.get(bad)).status).not.toBe(200);
  expect(
    (
      await fixture(true).post(`${admin}/plans/${id}/end`, {
        reason: "x",
        confirm: "end",
      })
    ).status,
  ).toBe(503);
});
it("PLANADMIN-02/03 the student sees a withdrawn proposal or a cancelled agreement with the reason, and no form", async () => {
  const f = fixture();
  f.service.overview.mockResolvedValue(
    ready({
      plans: [
        {
          id,
          terms,
          state: "withdrawn",
          revision: 2,
          endReason: "Wrong <amount>",
        },
        {
          id,
          terms,
          state: "cancelled",
          revision: 4,
          endReason: "Course ended",
        },
        { id, terms, state: "cancelled", revision: 3, endReason: null },
      ],
      invoices: [],
      today: "2026-10-31",
      unavailable: {},
    }),
  );
  const main = mainHtml((await f.get(base)).text);
  expect(main).toContain(
    '<p role="status">Your administrator withdrew this proposal, so it can no longer be accepted. Reason: Wrong &lt;amount&gt;</p>',
  );
  expect(main).toContain(
    '<p role="status">Your administrator cancelled this agreement from its next invoice. Invoices already issued are unchanged. Reason: Course ended</p>',
  );
  expect(main.match(/role="status">Your administrator/g)).toHaveLength(2);
  expect(main).not.toContain("Accept courses and create invoice");
  expect(main).not.toContain("Cancel future billing");
});
// #859: reverse a staff-recorded receipt made by mistake.
it("PAYFIX-01 offers Reverse this payment for each staff receipt that can be reversed, and lists a reversal", async () => {
  const paymentId = "55555555-5555-4555-8555-555555555555";
  const receipt = {
    id: paymentId,
    kind: "receipt",
    amountCents: 400,
    on: "2026-11-02",
    evidence: "Invented <transfer>",
    verification: "manual_unverified",
  };
  const page = await adminPage({
    ...invoice,
    paidCents: 700,
    refundedCents: 300,
    document: { ...doc, paidCents: 700, refundedCents: 300 },
    payments: [
      receipt,
      // Reversing this one would leave less paid than was refunded.
      {
        ...receipt,
        id: "66666666-6666-4666-8666-666666666666",
        amountCents: 500,
        evidence: null,
      },
      {
        ...receipt,
        id: "77777777-7777-4777-8777-777777777777",
        verification: "signed_test_event",
      },
      {
        ...receipt,
        id: "88888888-8888-4888-8888-888888888888",
        kind: "refund",
        amountCents: 300,
      },
    ],
  });
  expect(page).toContain(
    '<li><a class="action" href="#reverse">Reverse a payment</a></li>',
  );
  const panel = page.match(/<section id="reverse"[\s\S]*?<\/section>/)![0];
  expect(panel.match(/<form/g)).toHaveLength(1);
  for (const text of [
    "Reverse a payment recorded by mistake",
    "It moves no money and is not a refund.",
    "The student sees the reversal; the reason is for staff only.",
    `action="${admin}/${id}/reverse"`,
    `name="paymentId" value="${paymentId}"`,
    "2 Nov 2026 · CAD 4.00 · Invented &lt;transfer&gt;",
    "Reverse this CAD 4.00 payment. No money moves; the balance is due again.",
    '<button class="secondary">Reverse this payment</button>',
  ])
    expect(panel).toContain(text);
  const after = await adminPage({
    ...invoice,
    paidCents: 0,
    payments: [
      {
        ...receipt,
        evidence: null,
        reversedOn: "2026-11-03",
        reverseReason: "Wrong <invoice>",
      },
    ],
  });
  expect(after).not.toContain('id="reverse"');
  expect(after).toContain(
    "<li>3 Nov 2026 · Payment reversed · CAD 4.00 · Reason: Wrong &lt;invoice&gt;</li>",
  );
  expect(after).toContain(
    "<tr><td>2026-11-03</td><td>Payment reversed</td><td>Recorded by mistake; no money moved</td><td></td><td>−CAD 4.00</td></tr>",
  );
  const noReason = await adminPage({
    ...invoice,
    payments: [{ ...receipt, reversedOn: "2026-11-03", reverseReason: null }],
  });
  expect(noReason).toContain("· Payment reversed · CAD 4.00 · Reason: </li>");
});
it("PAYFIX-01 the student sees the reversal but not the reason", async () => {
  const f = fixture();
  f.service.invoice.mockResolvedValueOnce(
    ready({
      ...invoice,
      payments: [
        {
          id,
          kind: "receipt",
          amountCents: 400,
          on: "2026-11-02",
          evidence: "Invented transfer",
          verification: "manual_unverified",
          reversedOn: "2026-11-03",
        },
      ],
    }),
  );
  const page = mainHtml((await f.get(`${base}/invoices/${id}`)).text);
  expect(page).toContain(
    "<tr><td>2026-11-03</td><td>Payment reversed</td><td>Recorded by mistake; no money moved</td><td>−CAD 4.00</td></tr>",
  );
  expect(page).not.toContain("Reason");
});
it("PAYFIX-01 reverses through the store and refuses a missing confirmation or a stale form", async () => {
  const f = fixture();
  (f.service as Record<string, unknown>).reversePayment = vi
    .fn()
    .mockResolvedValueOnce(ready({ invoiceId: id }))
    .mockResolvedValueOnce({ kind: "conflict" });
  const fields = { paymentId: id, reason: "Wrong invoice", confirm: "reverse" };
  const r = await f.post(`${admin}/${id}/reverse`, fields);
  expect(r.status).toBe(303);
  expect(r.headers.location).toBe(`${admin}/${id}`);
  expect(
    (f.service as unknown as { reversePayment: ReturnType<typeof vi.fn> })
      .reversePayment,
  ).toHaveBeenCalledWith(token, {
    invoiceId: id,
    paymentId: id,
    expectedRevision: 1,
    operationId: expect.any(String),
    reason: "Wrong invoice",
  });
  expect((await f.post(`${admin}/${id}/reverse`, fields)).status).toBe(409);
  expect(
    (await f.post(`${admin}/${id}/reverse`, { ...fields, confirm: "no" }))
      .status,
  ).toBe(422);
  expect(
    (await fixture(true).post(`${admin}/${id}/reverse`, fields)).status,
  ).toBe(503);
});
it("PAYFIX-01 What's next dates a paid invoice by its last receipt that wasn't reversed", () => {
  const receipt = {
    kind: "receipt" as const,
    amountCents: 1100,
    evidence: null,
    verification: "manual_unverified" as const,
  };
  expect(
    whatsNext(
      {
        ...invoice,
        paidCents: 1100,
        payments: [
          { ...receipt, on: "2026-11-02" },
          { ...receipt, on: "2026-11-04", reversedOn: "2026-11-05" },
        ],
      },
      { canEmail: false },
    ).text,
  ).toBe("Paid in full on 2 Nov 2026.");
});
it("PAYFIX-01 a receipt with no reference can be reversed, and an unexpected field is refused", async () => {
  const page = await adminPage({
    ...invoice,
    paidCents: 400,
    payments: [
      {
        id,
        kind: "receipt",
        amountCents: 400,
        on: "2026-11-02",
        evidence: null,
        verification: "manual_unverified",
      },
    ],
  });
  expect(page).toContain("2 Nov 2026 · CAD 4.00 · No reference");
  const f = fixture();
  expect(
    (
      await f.post(`${admin}/${id}/reverse`, {
        paymentId: id,
        reason: "x",
        confirm: "reverse",
        amount: "4.00",
      })
    ).status,
  ).not.toBe(303);
});
// #875 (owner, 30 November 2026): payment, refund and void stay; send doesn't.
it("DELINV-01/03 a deleted student's invoice says so, offers no send and keeps payment, refund and void", async () => {
  const page = await adminPage({ ...invoice, ownerId: null });
  expect(page).toContain(
    `<p role="status" class="invoice-deleted-account">The student's account was deleted. This invoice is kept for the tax record: payments, refunds and voids can still be recorded, but it can't be emailed.</p>`,
  );
  expect(page).not.toContain('id="send"');
  expect(page).toContain('id="payment"');
  expect(page).toContain('id="void"');
  expect(page).toContain(
    "The student&#39;s account was deleted, so it can&#39;t be emailed. Record a payment when it arrives.",
  );
  const paid = await adminPage({ ...paidInvoice, ownerId: null });
  expect(paid).toContain('id="refund"');
  expect(await adminPage(invoice)).not.toContain("invoice-deleted-account");
});
it("DELINV-02 the send route refuses a deleted student's invoice before claiming it", async () => {
  const f = fixture();
  f.service.invoice.mockResolvedValueOnce(ready({ ...invoice, ownerId: null }));
  const r = await f.post(`${admin}/${id}/email`, { confirm: "send" });
  expect(r.status).toBe(409);
  expect(r.text).toContain(
    "The student's account was deleted, so this invoice can't be emailed. Nothing was sent.",
  );
  expect(f.service.claimEmail).not.toHaveBeenCalled();
  expect(f.sender.send).not.toHaveBeenCalled();
});
// #871: 100 invoices a page, and Outstanding counts the money its lines age.
it("INVLIST-01 pages the invoice list 100 at a time within the chosen view and student", async () => {
  const f = fixture();
  const many = (all: number) =>
    ready({
      ...(listed([listRow]).value as object),
      summary: { ...zero, all, unpaid: 250 },
    });
  f.service.adminOverview.mockResolvedValue(many(250));
  const first = mainHtml((await f.get(admin)).text);
  expect(first).toContain(
    `<nav class="invoice-pages" aria-label="Invoice pages"><p>Showing 1–100 of 250</p> <a href="${admin}?page=2">Older invoices</a></nav>`,
  );
  expect(f.service.adminOverview).toHaveBeenLastCalledWith(
    token,
    undefined,
    "all",
    1,
  );
  const last = mainHtml((await f.get(`${admin}?page=3`)).text);
  expect(last).toContain(
    `<p>Showing 201–250 of 250</p><a href="${admin}?page=2">Newer invoices</a></nav>`,
  );
  expect(f.service.adminOverview).toHaveBeenLastCalledWith(
    token,
    undefined,
    "all",
    3,
  );
  const second = mainHtml(
    (await f.get(`${admin}?ownerId=${id}&status=unpaid&page=2`)).text,
  );
  expect(second).toContain(
    `<a href="${admin}?ownerId=${id}&amp;status=unpaid">Newer invoices</a> <a href="${admin}?ownerId=${id}&amp;status=unpaid&amp;page=3">Older invoices</a>`,
  );
  const beyond = mainHtml((await f.get(`${admin}?page=9`)).text);
  expect(beyond).toContain(
    `<p>No invoices on page 9</p><a href="${admin}?page=3">Newer invoices</a></nav>`,
  );
  f.service.adminOverview.mockResolvedValue(many(100));
  expect(mainHtml((await f.get(admin)).text)).not.toContain("invoice-pages");
  for (const bad of ["0", "-1", "x", "1234567", "01"])
    expect((await f.get(`${admin}?page=${bad}`)).status).not.toBe(200);
});
it("INVAGE-01 Outstanding is real money, aged in its lines; unpaid samples are named apart", async () => {
  const f = fixture();
  f.service.adminOverview.mockResolvedValue(
    ready({
      ...(listed([listRow]).value as object),
      summary: {
        ...zero,
        outstandingCents: 3000,
        notYetDueCents: 1000,
        overdue1to30Cents: 1500,
        overdueOver30Cents: 500,
        sampleOutstandingCents: 1100,
      },
    }),
  );
  const main = mainHtml((await f.get(admin)).text);
  expect(main).toContain(
    '<span>Outstanding</span> <strong>CAD 30.00</strong><span class="invoice-aging">Not yet due CAD 10.00</span><span class="invoice-aging">1–30 days overdue CAD 15.00</span><span class="invoice-aging">Over 30 days overdue CAD 5.00</span><span class="invoice-aging">Samples, not money CAD 11.00</span>',
  );
  f.service.adminOverview.mockResolvedValue(listed([listRow], zero));
  expect(mainHtml((await f.get(admin)).text)).not.toContain(
    "Samples, not money",
  );
});
// #863 (owner, 30 November 2026): the student's list shows the due date and Overdue.
it("STUDUE-01/03/04 the student's list names a sent invoice's due date and says Overdue without a count", async () => {
  const f = fixture();
  const sent = {
    ...invoice,
    delivery: "sent" as const,
    document: { ...doc, dueOn: "2026-11-15" },
  };
  f.service.overview.mockResolvedValue(
    ready({
      plans: [],
      invoices: [
        { ...sent, overdueDays: 12 },
        {
          ...sent,
          overdueDays: null,
          document: { ...sent.document, dueOn: "2026-12-15" },
        },
        { ...sent, paidCents: 100, overdueDays: 3 },
        // Not yet sent, or from before due dates: no date, never overdue.
        { ...invoice, document: { ...doc, dueOn: "2026-11-15" } },
        { ...sent, document: doc },
        { ...sent, paidCents: 1100 },
      ],
      today: "2026-11-27",
      unavailable: {},
    }),
  );
  const items = [
    ...mainHtml((await f.get(base)).text).matchAll(
      /<li><a [^>]+>([\s\S]*?)<\/li>/g,
    ),
  ].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
  expect(items.map((i) => i.split(" — ").slice(2).join(" — "))).toEqual([
    "Overdue · due 15 Nov 2026",
    "Unpaid · due 15 Dec 2026",
    "Partially paid · Overdue · due 15 Nov 2026",
    "Unpaid",
    "Unpaid",
    "Paid",
  ]);
  expect(items.join()).not.toMatch(/\d+ days?/);
});

// #910 (owner, 1 December 2026): while invoice email is not set up, the
// administrator downloads the PDF and sends it; no page offers or reports
// email delivery.
it("NOEMAILUI-01 with no sender the invoice page has no Send, no delivery word or line, and says to download the PDF", async () => {
  const real = { ...invoice, document: { ...doc, sample: false } };
  const page = await adminPage(real, true);
  expect(page).toContain(
    '<p class="invoice-state"><span class="badge badge-unpaid">Unpaid</span></p>',
  );
  expect(page).not.toContain("invoice-delivery");
  expect(page).not.toContain('href="#send"');
  expect(page).not.toContain('id="send"');
  expect(page).toContain("<ol><li>Issued 31 Oct 2026</li></ol>");
  expect(page.match(/<section class="whats-next"[\s\S]*?<\/section>/)![0]).toBe(
    `<section class="whats-next" aria-labelledby="whats-next"><h2 id="whats-next">What’s next</h2><p>Download the PDF and send it to 陳 yourself. Record a payment when it arrives.</p><a class="button secondary" href="/operator/invoices/${id}/pdf" download>Download PDF</a> <a class="button" href="#payment">Record payment</a></section>`,
  );
  expect(page).toContain(
    '<section id="payment" class="action-panel suggested"',
  );
  for (const word of [
    "Not sent",
    "Sent by email",
    "email is not set up",
    "emailed",
  ])
    expect(page).not.toContain(word);
  // A deleted student's kept invoice says nothing about email either.
  const kept = await adminPage({ ...real, ownerId: null }, true);
  expect(kept).toContain(
    "The student's account was deleted. This invoice is kept for the tax record: payments, refunds and voids can still be recorded.</p>",
  );
  expect(kept).toContain(
    "<p>Download the PDF and send it to 陳 yourself. Record a payment when it arrives.</p>",
  );
  expect(kept).not.toContain("emailed");
  // A paid invoice has no delivery word and no download step.
  const paid = await adminPage(paidInvoice, true);
  expect(paid).not.toContain("invoice-delivery");
  expect(paid).toContain("<p>Paid in full on 2 Nov 2026.</p></section>");
});
it("NOEMAILUI-02 with no sender the invoice list has no Not sent tab, card or row word; ?status=not-sent shows All", async () => {
  const f = fixture(false, true);
  f.service.adminOverview.mockResolvedValue(listed([listRow]));
  const main = mainHtml((await f.get("/operator/invoices")).text);
  expect(main).not.toContain("Not sent");
  expect(main).not.toContain("not-sent");
  expect(main).toContain(
    '<a href="/operator/invoices?status=unpaid"><span>Unpaid</span> <strong>1</strong></a><a href="/operator#awaiting-review">',
  );
  expect(main).toContain(
    '<nav class="invoice-views" aria-label="Invoice views"><a href="/operator/invoices" aria-current="page">All (3)</a><a href="/operator/invoices?status=unpaid">Unpaid (1)</a><a href="/operator/invoices?status=overdue">Overdue (1)</a><a href="/operator/invoices?status=paid">Paid (1)</a><a href="/operator/invoices?status=void">Void (1)</a></nav>',
  );
  expect(main).toContain(
    '<div class="invoice-status"><span class="badge badge-unpaid">Unpaid</span></div>',
  );
  const direct = await f.get("/operator/invoices?status=not-sent");
  expect(direct.status).toBe(200);
  expect(f.service.adminOverview).toHaveBeenLastCalledWith(
    token,
    undefined,
    "all",
    1,
  );
  expect(mainHtml(direct.text)).toContain(
    '<a href="/operator/invoices" aria-current="page">All (3)</a>',
  );
});
// #910 (owner, 1 December 2026): with no invoice email the store counts an
// unsent invoice as overdue from its due date; the pages show what it says.
it("NOEMAILUI-05/06 with no sender an unsent invoice shows its due date and Overdue without a count; with a sender it shows neither", async () => {
  const unsent = {
    ...invoice,
    document: { ...doc, sample: false, dueOn: "2026-11-15" },
  };
  const student = async (noSender: boolean, overdueDays: number | null) => {
    const f = fixture(false, noSender);
    f.service.overview.mockResolvedValue(
      ready({
        plans: [],
        invoices: [
          { ...unsent, overdueDays },
          {
            ...unsent,
            overdueDays: null,
            document: { ...unsent.document, dueOn: "2026-12-15" },
          },
        ],
        today: "2026-11-27",
        unavailable: {},
      }),
    );
    return [
      ...mainHtml((await f.get(base)).text).matchAll(
        /<li><a [^>]+>([\s\S]*?)<\/li>/g,
      ),
    ].map((m) => m[1]!.replace(/<[^>]+>/g, "").split(" — ")[2]);
  };
  expect(await student(true, 12)).toEqual([
    "Overdue · due 15 Nov 2026",
    "Unpaid · due 15 Dec 2026",
  ]);
  // NOEMAILUI-06: with a sender an unsent invoice has no due date shown, and
  // the store never calls it overdue.
  expect(await student(false, null)).toEqual(["Unpaid", "Unpaid"]);
  // The administrator's page and list read Overdue as for a sent invoice.
  const page = await adminPage({ ...unsent, overdueDays: 12 }, true);
  expect(page).toContain(
    '<p class="invoice-state"><span class="badge badge-overdue">Overdue</span></p><p class="invoice-due">Due 15 Nov 2026</p>',
  );
  expect(page).toContain(
    "<p>Overdue by 12 days. Record a payment when it arrives.</p>",
  );
  expect(page).not.toContain("Not sent");
  const f = fixture(false, true);
  f.service.adminOverview.mockResolvedValue(
    listed([{ ...listRow, overdueDays: 12 }]),
  );
  const list = mainHtml(
    (await f.get("/operator/invoices?status=overdue")).text,
  );
  expect(f.service.adminOverview).toHaveBeenLastCalledWith(
    token,
    undefined,
    "overdue",
    1,
  );
  expect(list).toContain(
    '<div class="invoice-status"><span class="badge badge-overdue">Overdue</span> 12 days overdue</div>',
  );
});
it("VOIDHIDE-01 #924 All with only voided invoices says they are under Void", async () => {
  const f = fixture();
  f.service.adminOverview.mockResolvedValue(listed([], { ...zero, void: 2 }));
  const none = mainHtml((await f.get("/operator/invoices")).text);
  expect(none).toContain('aria-current="page">All (0)</a>');
  expect(none).toContain(">Void (2)</a>");
  expect(none).toContain(
    '</nav><p role="status">No invoices other than voided ones. Voided invoices are under Void.</p><details',
  );
  expect(
    mainHtml((await f.get("/operator/invoices?status=void")).text),
  ).toContain('<p role="status">No voided invoices.</p>');
});

// #858 RESEND-01..03: what the invoice page offers once a send went wrong.
it("RESEND-01/02/03 an unconfirmed or stuck send offers Send again to the current invoice email and Mark as sent", async () => {
  const next = (page: string) =>
    page.match(/<section class="whats-next"[\s\S]*?<\/section>/)![0];
  const unconfirmed = await adminPage({
    ...invoice,
    delivery: "unconfirmed",
    billingEmail: "right@example.invalid",
    deliveries: [
      {
        on: "2026-12-02",
        email: "wrong@example.invalid",
        again: false,
        outcome: "unconfirmed",
      },
    ],
  });
  expect(unconfirmed).toContain(
    '<a class="action" href="#send">Send again or mark sent</a>',
  );
  const forms = formsOf(unconfirmed);
  expect(forms[0]).toBe(
    `${formHead("email")}<label>Send to<input type="email" name="to" maxlength="320" autocomplete="off" value="right@example.invalid" required></label><p class="small">The student’s current invoice email. Correct it if the first one was wrong; the address is listed on this invoice’s timeline.</p><label class="check"><input type="checkbox" name="confirm" value="send-again" required><span>Send this invoice again. The student may receive it twice.</span></label><button>Send again</button></form>`,
  );
  expect(forms[1]).toBe(
    `${formHead("sent")}<label class="check"><input type="checkbox" name="confirm" value="received" required><span>The student confirmed they received this invoice.</span></label><button class="secondary">Mark as sent</button></form>`,
  );
  expect(unconfirmed).toContain(
    "<p>The student may get this invoice twice. The invoice keeps its own Bill To; only this email goes to the address below.</p>",
  );
  // The timeline lists each attempt with its address.
  expect(unconfirmed).toContain(
    "<li>2 Dec 2026 · Emailed to wrong@example.invalid · Delivery unconfirmed</li>",
  );
  // A void stays possible (RESEND-04).
  expect(forms).toContain(VOID_FORM);
  // With no saved billing details, the invoice's own address is prefilled.
  expect(
    formsOf(await adminPage({ ...invoice, delivery: "unconfirmed" }))[0],
  ).toContain('value="invented@example.invalid" required>');
  // RESEND-03: Sending for over 10 minutes is resolved the same way.
  const stuck = await adminPage({
    ...invoice,
    delivery: "sending",
    sendingStuck: true,
    deliveries: [
      {
        on: "2026-12-02",
        email: "a@example.invalid",
        again: false,
        outcome: null,
      },
      {
        on: "2026-12-03",
        email: "b@example.invalid",
        again: true,
        outcome: "sent",
      },
      { on: "2026-12-03", email: null, again: false, outcome: "marked_sent" },
    ],
  });
  expect(next(stuck)).toContain(
    "<p>Sending didn’t finish within 10 minutes: ask the student whether it arrived. Mark it as sent if it did, or send it again.</p>",
  );
  expect(stuck).toContain(
    "<li>2 Dec 2026 · Emailed to a@example.invalid · Sending</li><li>3 Dec 2026 · Sent again to b@example.invalid · Sent</li><li>3 Dec 2026 · Marked as sent; the student confirmed they received it</li>",
  );
  // A send still in progress says when it can be resolved.
  const sending = await adminPage({ ...invoice, delivery: "sending" });
  expect(next(sending)).toContain(
    "<p>Sending. If it doesn’t finish, you can send it again or mark it as sent 10 minutes after it started.</p>",
  );
  expect(sending).not.toContain('value="send-again"');
  // Without invoice email, or for a deleted student, only Mark as sent.
  const deleted = await adminPage({
    ...invoice,
    delivery: "unconfirmed",
    ownerId: null,
  });
  expect(next(deleted)).toContain(
    "<p>Delivery unconfirmed: ask the student whether it arrived. Mark it as sent if it did.</p>",
  );
  expect(deleted).not.toContain('value="send-again"');
  expect(deleted).toContain('value="received"');
});
it("RESEND-01 Send again sends once to the confirmed address; RESEND-02 Mark as sent goes through the store", async () => {
  const f = fixture();
  f.service.claimEmail.mockResolvedValueOnce(
    ready({ send: true, invoice, to: "right@example.invalid" }),
  );
  expect(
    (
      await f.post(`${admin}/${id}/email`, {
        confirm: "send-again",
        to: "right@example.invalid",
      })
    ).status,
  ).toBe(303);
  expect(f.service.claimEmail.mock.calls.at(-1)![1]).toMatchObject({
    invoiceId: id,
    expectedRevision: 1,
    to: "right@example.invalid",
  });
  expect(f.sender.send.mock.calls.at(-1)![0]).toBe("right@example.invalid");
  // A first send passes no address; the forms can't be mixed.
  await f.post(`${admin}/${id}/email`, { confirm: "send" });
  expect("to" in f.service.claimEmail.mock.calls.at(-1)![1]).toBe(false);
  const claims = f.service.claimEmail.mock.calls.length;
  for (const fields of [
    { confirm: "send-again" },
    { confirm: "send", to: "right@example.invalid" },
  ])
    expect((await f.post(`${admin}/${id}/email`, fields)).status).toBe(422);
  expect(f.service.claimEmail.mock.calls.length).toBe(claims);
  // The store refuses an invalid address or a send in progress.
  f.service.claimEmail.mockResolvedValueOnce({ kind: "invalid" });
  expect(
    (await f.post(`${admin}/${id}/email`, { confirm: "send-again", to: "x" }))
      .status,
  ).toBe(422);
  const sends = f.sender.send.mock.calls.length;
  f.service.claimEmail.mockResolvedValueOnce({ kind: "conflict" });
  expect(
    (
      await f.post(`${admin}/${id}/email`, {
        confirm: "send-again",
        to: "right@example.invalid",
      })
    ).status,
  ).toBe(409);
  expect(f.sender.send.mock.calls.length).toBe(sends);

  expect(
    (await f.post(`${admin}/${id}/sent`, { confirm: "received" })).status,
  ).toBe(303);
  expect(f.service.markSent.mock.calls.at(-1)![1]).toMatchObject({
    invoiceId: id,
    expectedRevision: 1,
  });
  f.service.markSent.mockClear();
  expect((await f.post(`${admin}/${id}/sent`)).status).toBe(422);
  expect(
    (await f.post(`${admin}/${id}/sent`, { confirm: "received", to: "x" }))
      .status,
  ).toBe(403);
  expect(f.service.markSent).not.toHaveBeenCalled();
  f.service.markSent.mockResolvedValueOnce({ kind: "conflict" });
  expect(
    (await f.post(`${admin}/${id}/sent`, { confirm: "received" })).status,
  ).toBe(409);
  expect(
    (await fixture(true).post(`${admin}/${id}/sent`, { confirm: "received" }))
      .status,
  ).toBe(503);
});

// #883 REMIND-01..08 (owner, 4 December 2026): payment reminders by hand.
const REMIND_FORM = `${formHead("remind")}<label class="check"><input type="checkbox" name="confirm" value="remind" required><span>Send this reminder to right@example.invalid.</span></label><button>Send reminder</button></form>`;
it("REMIND-01/02 a sent invoice with a balance due offers Send reminder with the exact wording", async () => {
  const html = await adminPage(remindable);
  expect(html).toContain(
    '<div class="invoice-actions" role="group" aria-label="Invoice actions"><a class="action" href="#send">Send</a><a class="action" href="#remind">Send reminder</a><a class="action" href="#payment">Record payment</a>',
  );
  expect(formsOf(html)).toContain(REMIND_FORM);
  expect(html).toContain(
    '<section id="remind" class="action-panel" aria-labelledby="remind-title"><h2 id="remind-title">Send a payment reminder</h2><p>Emails right@example.invalid, the student’s current invoice email, a reminder of the balance due with the invoice PDF attached. The invoice’s delivery doesn’t change. At most one reminder is sent every 7 days.</p><div class="reminder-preview"><p><strong>Subject:</strong> Reminder: invoice DN-invented</p><p>Reminder: invoice DN-invented for CAD 11.00 was due on 1 Dec 2026 and has a balance of CAD 10.00.</p><p>Pay by Interac e-Transfer to invented@example.invalid. Please put the invoice number DN-invented in the e-Transfer message or on the cheque. Payment is confirmed after staff records received funds against this invoice.</p></div>',
  );
  // REMIND-02: until the due date has passed it "is due".
  expect(await adminPage({ ...remindable, today: "2026-12-01" })).toContain(
    "<p>Reminder: invoice DN-invented for CAD 11.00 is due on 1 Dec 2026 and has a balance of CAD 10.00.</p>",
  );
  // With no billing details saved, the invoice's own address.
  expect(
    formsOf(await adminPage({ ...remindable, billingEmail: null })),
  ).toContain(REMIND_FORM.replace("right@", "invented@"));
  // REMIND-08: a sample invoice's reminder is only simulated.
  const sample = await adminPage({
    ...remindable,
    document: { ...remindable.document, sample: true },
  });
  expect(sample).toContain(
    "<span>Simulate the reminder only; no email will be sent.</span>",
  );
});
it("REMIND-03/06 no reminder where nothing is owed, the invoice wasn't sent, the account is gone or there is no email", async () => {
  for (const value of [
    { ...remindable, paidCents: 1100 },
    { ...remindable, paidCents: 500, refundedCents: 500 },
    { ...remindable, voidReason: "Wrong" },
    { ...remindable, delivery: "not_sent" },
    { ...remindable, delivery: "unconfirmed" },
    { ...remindable, delivery: "sending" },
    { ...remindable, ownerId: null },
    {
      ...remindable,
      document: { ...remindable.document, sample: true },
      today: undefined,
      reminders: undefined,
    },
  ]) {
    const html = await adminPage(value);
    if (value.document.sample) {
      // A sample invoice on this sample service still offers it.
      expect(html).toContain('href="#remind"');
      continue;
    }
    expect(html).not.toContain('href="#remind"');
    expect(html).not.toContain("/remind");
  }
  // REMIND-06: no email sender, no reminder.
  expect(await adminPage(remindable, true)).not.toContain("/remind");
  // A partly refunded invoice with a balance can still be reminded.
  expect(
    await adminPage({ ...remindable, paidCents: 500, refundedCents: 100 }),
  ).toContain('href="#remind"');
});
it("REMIND-04/05 a sent reminder holds the next back 7 days; failed and unconfirmed ones don't; each attempt is on the timeline", async () => {
  const held = await adminPage({
    ...remindable,
    reminders: [
      { on: "2026-11-20", email: "old@example.invalid", outcome: "sent" },
      { on: "2026-11-28", email: "right@example.invalid", outcome: "sent" },
      { on: "2026-12-03", email: "right@example.invalid", outcome: "failed" },
      {
        on: "2026-12-04",
        email: "right@example.invalid",
        outcome: "unconfirmed",
      },
    ],
  });
  expect(held).not.toContain('href="#remind"');
  expect(held).toContain(
    '<p class="reminder-next" role="status">A reminder was sent in the last 7 days. The next one can be sent from 5 Dec 2026.</p>',
  );
  expect(held).toContain(
    "<li>20 Nov 2026 · Reminder emailed to old@example.invalid · Sent</li><li>28 Nov 2026 · Reminder emailed to right@example.invalid · Sent</li><li>3 Dec 2026 · Reminder emailed to right@example.invalid · Failed, not sent</li><li>4 Dec 2026 · Reminder emailed to right@example.invalid · Delivery unconfirmed</li>",
  );
  // The delivery stays Sent.
  expect(held).toContain('<span class="invoice-delivery">Sent</span>');
  // From the seventh day it is offered again; there is no maximum.
  const again = await adminPage({
    ...remindable,
    reminders: [
      { on: "2026-11-20", email: "a@example.invalid", outcome: "sent" },
      { on: "2026-11-27", email: "a@example.invalid", outcome: "sent" },
    ],
  });
  expect(formsOf(again)).toContain(REMIND_FORM);
  expect(again).not.toContain("reminder-next");
  // Failed and unconfirmed ones alone don't hold it back.
  expect(
    formsOf(
      await adminPage({
        ...remindable,
        reminders: [
          { on: "2026-12-04", email: "a@example.invalid", outcome: "failed" },
          {
            on: "2026-12-04",
            email: "a@example.invalid",
            outcome: "unconfirmed",
          },
        ],
      }),
    ),
  ).toContain(REMIND_FORM);
  // One being handed over: shown as Sending, nothing offered meanwhile.
  const sending = await adminPage({
    ...remindable,
    reminders: [
      { on: "2026-12-04", email: "a@example.invalid", outcome: null },
    ],
  });
  expect(sending).toContain(
    "<li>4 Dec 2026 · Reminder emailed to a@example.invalid · Sending</li>",
  );
  expect(sending).not.toContain("/remind");
  // REMIND-08: a sample invoice's sent reminder was only simulated.
  expect(
    await adminPage({
      ...remindable,
      document: { ...remindable.document, sample: true },
      reminders: [
        { on: "2026-12-04", email: "a@example.invalid", outcome: "sent" },
        { on: "2026-12-04", email: "a@example.invalid", outcome: "failed" },
      ],
    }),
  ).toContain(
    "<li>4 Dec 2026 · Reminder simulated; no email sent</li><li>4 Dec 2026 · Reminder emailed to a@example.invalid · Failed, not sent</li>",
  );
  // REMIND-06: with no email, no reminder lines either.
  expect(
    await adminPage(
      {
        ...remindable,
        reminders: [
          { on: "2026-12-04", email: "a@example.invalid", outcome: "sent" },
        ],
      },
      true,
    ),
  ).not.toContain("Reminder emailed");
});
it("REMIND-01 Send reminder emails the reminder wording with the invoice PDF once and records the outcome", async () => {
  const f = fixture();
  f.service.invoice.mockResolvedValue(ready(remindable));
  const response = await f.post(`${admin}/${id}/remind`, {
    confirm: "remind",
  });
  expect(response.status).toBe(303);
  expect(response.headers.location).toBe(`${admin}/${id}`);
  expect(f.service.claimReminder.mock.calls.at(-1)![1]).toMatchObject({
    invoiceId: id,
    expectedRevision: 1,
  });
  const [to, document, link, pdf, reminder] = f.sender.send.mock.calls.at(-1)!;
  expect(to).toBe("right@example.invalid");
  expect(document.number).toBe("DN-invented");
  expect(link).toBe(`${origin}${base}/invoices/${id}`);
  expect(pdf.name).toMatch(/\.pdf$/);
  expect(pdf.content.subarray(0, 5).toString()).toBe("%PDF-");
  expect(reminder).toEqual({
    subject: "Reminder: invoice DN-invented",
    text: "Reminder: invoice DN-invented for CAD 11.00 was due on 1 Dec 2026 and has a balance of CAD 10.00.\n\nPay by Interac e-Transfer to invented@example.invalid. Please put the invoice number DN-invented in the e-Transfer message or on the cheque. Payment is confirmed after staff records received funds against this invoice.",
  });
  expect(f.service.finishReminder.mock.calls.at(-1)!.slice(1)).toEqual([
    id,
    f.service.claimReminder.mock.calls.at(-1)![1].operationId,
    "sent",
  ]);
  // A form submitted again replays: nothing more is sent or finished.
  const sends = f.sender.send.mock.calls.length,
    finishes = f.service.finishReminder.mock.calls.length;
  f.service.claimReminder.mockResolvedValueOnce(
    ready({
      send: false,
      invoice: remindable,
      to: "right@example.invalid",
      today: "2026-12-04",
    }),
  );
  expect(
    (await f.post(`${admin}/${id}/remind`, { confirm: "remind" })).status,
  ).toBe(303);
  expect(f.sender.send.mock.calls.length).toBe(sends);
  expect(f.service.finishReminder.mock.calls.length).toBe(finishes);
});
it("REMIND-05 a refused reminder is Failed and an uncertain one Unconfirmed", async () => {
  const f = fixture();
  f.service.invoice.mockResolvedValue(ready(remindable));
  for (const [thrown, outcome] of [
    [Object.assign(Error("Refused"), { notSent: true }), "failed"],
    [Error("Timed out"), "unconfirmed"],
    [undefined, "unconfirmed"],
  ] as const) {
    f.sender.send.mockRejectedValueOnce(thrown);
    expect(
      (await f.post(`${admin}/${id}/remind`, { confirm: "remind" })).status,
    ).toBe(303);
    expect(f.service.finishReminder.mock.calls.at(-1)![3]).toBe(outcome);
  }
  // The store couldn't record the outcome.
  f.service.finishReminder.mockResolvedValueOnce({ kind: "conflict" });
  expect(
    (await f.post(`${admin}/${id}/remind`, { confirm: "remind" })).status,
  ).toBe(409);
});
it("REMIND-03/04/06/07 a refused reminder sends nothing", async () => {
  const f = fixture();
  f.service.invoice.mockResolvedValue(ready(remindable));
  // The store refuses: not allowed, within 7 days, or not an administrator.
  for (const [kind, status] of [
    ["conflict", 409],
    ["denied", 403],
    ["not-found", 404],
  ] as const) {
    f.service.claimReminder.mockResolvedValueOnce({ kind });
    expect(
      (await f.post(`${admin}/${id}/remind`, { confirm: "remind" })).status,
    ).toBe(status);
  }
  f.service.invoice.mockResolvedValueOnce({ kind: "denied" });
  expect(
    (await f.post(`${admin}/${id}/remind`, { confirm: "remind" })).status,
  ).toBe(403);
  // No confirmation, an extra field, another site, or no CSRF token.
  expect((await f.post(`${admin}/${id}/remind`)).status).toBe(422);
  expect(
    (
      await f.post(`${admin}/${id}/remind`, {
        confirm: "remind",
        to: "x@example.invalid",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await f.post(
        `${admin}/${id}/remind`,
        { confirm: "remind" },
        "https://elsewhere.invalid",
      )
    ).status,
  ).toBe(403);
  expect(f.sender.send).not.toHaveBeenCalled();
  expect(f.service.finishReminder).not.toHaveBeenCalled();
  // REMIND-06: no email sender, or no store.
  const off = fixture(false, true);
  expect(
    (await off.post(`${admin}/${id}/remind`, { confirm: "remind" })).status,
  ).toBe(503);
  expect(off.service.claimReminder).not.toHaveBeenCalled();
  expect(
    (await fixture(true).post(`${admin}/${id}/remind`, { confirm: "remind" }))
      .status,
  ).toBe(503);
});
it("REMIND-01 a PDF too large to attach is refused before anything is recorded", async () => {
  const f = fixture();
  f.service.invoice.mockResolvedValue(ready(remindable));
  (
    f.options as { invoiceEmailAttachmentLimit?: number }
  ).invoiceEmailAttachmentLimit = 10;
  const response = await f.post(`${admin}/${id}/remind`, { confirm: "remind" });
  expect(response.status).toBe(413);
  expect(mainHtml(response.text)).toContain(
    '<p role="alert">This invoice’s PDF is too large to attach to an email. Nothing was sent. Download the PDF from the invoice page and send it another way.</p>',
  );
  expect(f.service.claimReminder).not.toHaveBeenCalled();
});
