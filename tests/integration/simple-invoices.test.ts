import { billingProfileStore } from "../../src/billing-profile.ts";
import { memberExportStore } from "../../src/member-export.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../src/app.ts";
import { migrate, store } from "../../src/store.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { catalogStore, seedDraftPack } from "../../src/catalog.ts";
import { foundationImportStore } from "../../src/foundation-import.ts";
import { reviewedFoundation } from "../../src/foundation-pack.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import { COOKIE, csrf } from "../../src/session.ts";
import { testPool } from "../support/database.ts";
import { openStartedPeriods } from "../support/billing-periods.ts";
import { withLoopback } from "../support/loopback-server.ts";
import { addDays } from "../../src/coaching-values.ts";
import type { Pool, PoolClient } from "pg";
import { binaryBody, pdfText } from "../support/pdf-text.ts";
const pool = testPool(),
  members = store(pool),
  auth = authorizationStore(pool),
  catalog = catalogStore(pool);
const settings = {
  sample: true,
  issuer: "Invented invoice issuer",
  instructions: "Sample only; do not pay.",
};
const invoices = simpleInvoiceStore(pool, settings),
  origin = "http://127.0.0.1:3000",
  secret = "native-invoice-test";
const sent: string[] = [];
const sentPdfs: { name: string; content: Buffer }[] = [];
// #883: each payment reminder's subject and text, beside its address.
const sentReminders: ({ subject: string; text: string } | undefined)[] = [];
const profiles = billingProfileStore(pool);
const application = app(members, {
  billingProfiles: profiles,
  origin,
  secret,
  mode: "test",
  simpleInvoices: invoices,
  invoiceSender: {
    send: async (address, _document, _link, pdf, reminder) => {
      sent.push(address);
      sentPdfs.push(pdf);
      sentReminders.push(reminder);
    },
  },
});
const ready = <T>(r: InvoiceResult<T>): T => {
  expect(r.kind).toBe("ready");
  if (r.kind !== "ready") throw Error("Expected invoice result");
  return r.value;
};
let admin: string, today: string;
async function staff(role: "platform_admin" | "reviewer" | "editor") {
  const token = randomBytes(32).toString("hex");
  await auth.provisionStaff(token, role, new Date(Date.now() + 3_600_000));
  return token;
}
async function member() {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const session = await members.session(token, "account");
  if (session.kind !== "active") throw Error("Member fixture missing");
  return { token, id: session.learner.id };
}
const proposal = (
  ownerId: string,
  cadence: "one_time" | "monthly" = "one_time",
) => ({
  ownerId,
  operationId: randomUUID(),
  courses: [
    { id: "FND-001", version: 2, amountCents: 1000 },
    { id: "FND-002", version: 2, amountCents: 2000 },
  ],
  cadence,
  startsOn: today,
  taxCents: 0,
});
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
async function accepted(
  cadence: "one_time" | "monthly" = "one_time",
  service = invoices,
) {
  const m = await member(),
    p = ready(await service.propose(admin, proposal(m.id, cadence)));
  const operationId = randomUUID();
  const result = ready(
    await service.accept(m.token, {
      planId: p.planId,
      expectedRevision: 1,
      operationId,
      name: "陳 · Invented student",
      email: "invented-student@example.invalid",
    }),
  );
  return { ...m, ...p, ...result, operationId };
}
beforeAll(async () => {
  await migrate(pool);
  // The foundation import must start fresh whichever lane file ran before.
  await pool.query("TRUNCATE principals,cohorts,content_versions CASCADE");
  await openStartedPeriods(pool);
  await seedDraftPack(pool);
  admin = await staff("platform_admin");
  const editor = await staff("editor"),
    reviewer = await staff("reviewer");
  expect(await foundationImportStore(pool).import(editor)).toBe("imported");
  for (const item of await reviewedFoundation()) {
    expect(await catalog.submit(editor, item.id, item.version)).toBe(true);
    expect(await catalog.approve(reviewer, item.id, item.version, true)).toBe(
      true,
    );
    expect(await catalog.publish(editor, item.id, item.version)).toBe(true);
  }
  today = (
    await pool.query<{ day: string }>(
      "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS day",
    )
  ).rows[0]!.day;
});
afterAll(() => pool.end());
it("OFFPUR-01/02/04/08/09 registers first, consolidates courses into one owner invoice and records only verified offline funds", async () => {
  const m = await member(),
    input = proposal(m.id),
    p = ready(await invoices.propose(admin, input));
  expect(ready(await invoices.overview(m.token)).invoices).toEqual([]);
  const page = await get("/account/purchases", m.token);
  expect(page.status).toBe(200);
  expect(page.text).toContain("Course bundle");
  expect(page.text).toContain("FND");
  const key = randomUUID();
  const accepted = await post(
    `/account/purchases/plans/${p.planId}/accept`,
    m.token,
    {
      revision: "1",
      operationId: key,
      name: "陳 · Invented student",
      email: "invented-student@example.invalid",
      confirm: "accept",
    },
  );
  expect(accepted.status).toBe(303);
  const own = ready(await invoices.overview(m.token));
  expect(own.invoices).toHaveLength(1);
  const invoice = own.invoices[0]!;
  expect(invoice.totalCents).toBe(3000);
  expect(invoice.document.lines).toHaveLength(2);
  expect(invoice.document.billing).toEqual({ kind: "one_time" });
  const rendered = await get(accepted.headers.location as string, m.token);
  expect(rendered.status).toBe(200);
  expect(rendered.text).toContain("SAMPLE · NOT PAYABLE");
  expect(rendered.text).toContain("陳");
  // #878 SPDF-03: the student's page offers Download PDF, not the print hint.
  expect(rendered.text).toContain(
    `href="/account/purchases/invoices/${invoice.id}/pdf" download>Download PDF</a>`,
  );
  expect(rendered.text).not.toContain("Print command");
  expect(ready(await invoices.generateDue(admin)).created).toBe(0);
  expect(
    (
      await post(`/operator/invoices/${invoice.id}/payment`, m.token, {
        revision: "1",
        operationId: randomUUID(),
        amount: "30.00",
        receivedOn: today,
        evidence: "Invented bank reference",
        confirm: "received",
      })
    ).status,
  ).toBe(403);
  const paid = await post(`/operator/invoices/${invoice.id}/payment`, admin, {
    revision: "1",
    operationId: randomUUID(),
    amount: "10.00",
    receivedOn: today,
    evidence: "Invented bank reference",
    confirm: "received",
  });
  expect(paid.status).toBe(303);
  expect(ready(await invoices.invoice(m.token, invoice.id)).paidCents).toBe(
    1000,
  );
  expect(
    (
      await invoices.pay(admin, {
        invoiceId: invoice.id,
        expectedRevision: 2,
        operationId: randomUUID(),
        amountCents: 2001,
        receivedOn: today,
        evidence: "Invented bank reference",
      })
    ).kind,
  ).toBe("conflict");
  ready(
    await invoices.pay(admin, {
      invoiceId: invoice.id,
      expectedRevision: 2,
      operationId: randomUUID(),
      amountCents: 2000,
      receivedOn: today,
      evidence: "Invented bank reference",
    }),
  );
  expect(ready(await invoices.invoice(m.token, invoice.id)).paidCents).toBe(
    3000,
  );
});
it("OFFPUR-03 duplicates acceptance and payment exactly once and denies unrelated members and ordinary staff", async () => {
  const m = await accepted(),
    other = await member(),
    reviewer = await staff("reviewer");
  const same = ready(
    await invoices.accept(m.token, {
      planId: m.planId,
      expectedRevision: 1,
      operationId: m.operationId,
      name: "陳 · Invented student",
      email: "invented-student@example.invalid",
    }),
  );
  expect(same.invoiceId).toBe(m.invoiceId);
  expect((await invoices.invoice(other.token, m.invoiceId)).kind).toBe(
    "not-found",
  );
  expect((await invoices.invoice(reviewer, m.invoiceId, true)).kind).toBe(
    "denied",
  );
  const input = {
    invoiceId: m.invoiceId,
    expectedRevision: 1,
    operationId: randomUUID(),
    amountCents: 100,
    receivedOn: today,
    evidence: "Invented bank reference",
  };
  const results = await Promise.all([
    invoices.pay(admin, input),
    invoices.pay(admin, input),
  ]);
  expect(results.map((r) => r.kind)).toEqual(["ready", "ready"]);
  expect(ready(await invoices.invoice(m.token, m.invoiceId)).paidCents).toBe(
    100,
  );
});
it("OFFPUR-10 generates distinct due periods for a previously accepted monthly agreement and cancellation stops future invoices", async () => {
  const m = await member(),
    source = ready(await invoices.propose(admin, proposal(m.id, "monthly"))),
    row = (
      await pool.query<{ terms: Record<string, unknown> }>(
        "SELECT terms FROM simple_invoice_plans WHERE id=$1",
        [source.planId],
      )
    ).rows[0]!;
  // Historical accepted agreement is fixture data, not a claim of past browser execution.
  const anchor = (
    await pool.query<{ day: string }>(
      "SELECT to_char(date_trunc('month',toronto_today())-interval '1 month','YYYY-MM-DD') AS day",
    )
  ).rows[0]!.day;
  const planId = randomUUID();
  await pool.query(
    "INSERT INTO simple_invoice_plans(id,owner_id,workspace_id,terms,state,created_by,accepted_at,recipient_name,recipient_email) VALUES($1,$2,$2,$3,'active',$4,clock_timestamp()-interval '1 month','Invented student','invented-student@example.invalid')",
    [
      planId,
      m.id,
      JSON.stringify({ ...row.terms, startsOn: anchor }),
      (
        await pool.query<{ id: string }>(
          "SELECT id FROM principals WHERE token_hash=$1",
          [(await import("../../src/store.ts")).hash(admin)],
        )
      ).rows[0]!.id,
    ],
  );
  const r = await Promise.all([
    invoices.generateDue(admin),
    invoices.generateDue(admin),
  ]);
  r.forEach(ready);
  const created = (
    await pool.query<{ cycle: number }>(
      "SELECT cycle FROM simple_invoices WHERE plan_id=$1 ORDER BY cycle",
      [planId],
    )
  ).rows;
  expect(created.map((x) => x.cycle)).toEqual([0, 1]);
  expect(ready(await invoices.generateDue(admin)).created).toBe(0);
  const plan = ready(await invoices.overview(m.token)).plans.find(
    (p) => p.id === planId,
  )!;
  ready(
    await invoices.cancel(m.token, {
      planId,
      expectedRevision: plan.revision,
      operationId: randomUUID(),
    }),
  );
  expect(ready(await invoices.generateDue(admin)).created).toBe(0);
});
it("OFFPUR-02/03 records a separate invoice-email result and never sends again on original-key replay", async () => {
  const m = await accepted();
  const operationId = randomUUID();
  const first = await post(`/operator/invoices/${m.invoiceId}/email`, admin, {
    revision: "1",
    operationId,
    confirm: "send",
  });
  expect(first.status).toBe(303);
  expect(
    sent.filter((x) => x === "invented-student@example.invalid"),
  ).toHaveLength(1);
  expect(ready(await invoices.invoice(m.token, m.invoiceId)).delivery).toBe(
    "sent",
  );
  expect(
    (
      await post(`/operator/invoices/${m.invoiceId}/email`, admin, {
        revision: "1",
        operationId,
        confirm: "send",
      })
    ).status,
  ).toBe(303);
  expect(sent).toHaveLength(1);
});
it("OFFPUR-05/07 erases sample invoices with the learning account while retaining configured issued accounting records under admin-only access", async () => {
  const sample = await accepted();
  await members.remove(sample.id);
  expect(
    (
      await pool.query("SELECT id FROM simple_invoices WHERE id=$1", [
        sample.invoiceId,
      ])
    ).rowCount,
  ).toBe(0);
  const configured = simpleInvoiceStore(pool, { ...settings, sample: false });
  const real = await accepted("one_time", configured);
  await members.remove(real.id);
  expect((await configured.invoice(real.token, real.invoiceId)).kind).toBe(
    "denied",
  );
  expect(
    ready(await configured.invoice(admin, real.invoiceId, true)).document
      .billedTo,
  ).toBe("陳 · Invented student");
});
it("OFFPUR-03 an acknowledged server commit with a lost response stays inspectable without a second invoice", async () => {
  const m = await member(),
    p = ready(await invoices.propose(admin, proposal(m.id)));
  let lost = false;
  const proxy = new Proxy(pool, {
    get(target, key) {
      if (key === "connect")
        return async () => {
          const client = await target.connect();
          return new Proxy(client, {
            get(c, k) {
              if (k === "query")
                return async (...args: unknown[]) => {
                  const result = await (
                    c.query as (...values: unknown[]) => Promise<unknown>
                  ).apply(c, args);
                  if (args[0] === "COMMIT" && !lost) {
                    lost = true;
                    throw Error("Invented commit acknowledgement loss");
                  }
                  return result;
                };
              return typeof c[k as keyof PoolClient] === "function"
                ? (
                    c[k as keyof PoolClient] as (...args: unknown[]) => unknown
                  ).bind(c)
                : c[k as keyof PoolClient];
            },
          });
        };
      return typeof target[key as keyof Pool] === "function"
        ? (target[key as keyof Pool] as (...args: unknown[]) => unknown).bind(
            target,
          )
        : target[key as keyof Pool];
    },
  }) as Pool;
  const faulty = simpleInvoiceStore(proxy, settings),
    input = {
      planId: p.planId,
      expectedRevision: 1,
      operationId: randomUUID(),
      name: "Invented student",
      email: "invented@example.invalid",
    };
  expect((await faulty.accept(m.token, input)).kind).toBe("unavailable");
  const receipt = ready(await invoices.inspect(m.token, input.operationId));
  expect(receipt.result).toHaveProperty("invoiceId");
  expect(ready(await invoices.accept(m.token, input)).invoiceId).toBe(
    (receipt.result as { invoiceId: string }).invoiceId,
  );
  expect(ready(await invoices.overview(m.token)).invoices).toHaveLength(1);
});
it("OFFPUR-05 rejects forged origin/CSRF, malformed amounts and unknown fields without recording funds", async () => {
  const m = await accepted();
  const fields = {
    revision: "1",
    operationId: randomUUID(),
    amount: "1e2",
    receivedOn: today,
    evidence: "Invented bank reference",
    confirm: "received",
  };
  expect(
    (await post(`/operator/invoices/${m.invoiceId}/payment`, admin, fields))
      .status,
  ).toBe(422);
  const response = await withLoopback(application, (s) =>
    request(s)
      .post(`/operator/invoices/${m.invoiceId}/payment`)
      .set("Host", "127.0.0.1:3000")
      .set("Origin", "https://foreign.invalid")
      .set("Cookie", `${COOKIE}=${admin}`)
      .type("form")
      .send({ csrf: csrf(admin, secret), ...fields, amount: "1.00" }),
  );
  expect(response.status).toBe(403);
  expect(ready(await invoices.invoice(m.token, m.invoiceId)).paidCents).toBe(0);
});
it("OFFPUR-10 accepted recurring consent survives browser expiry and uses the accepted published version", async () => {
  const m = await member();
  const source = ready(
    await invoices.propose(admin, proposal(m.id, "monthly")),
  );
  const terms = (
    await pool.query<{ terms: Record<string, unknown> }>(
      "SELECT terms FROM simple_invoice_plans WHERE id=$1",
      [source.planId],
    )
  ).rows[0]!.terms;
  const anchor = (
    await pool.query<{ day: string }>(
      "SELECT to_char(date_trunc('month',toronto_today())-interval '1 month','YYYY-MM-DD') AS day",
    )
  ).rows[0]!.day;
  const planId = randomUUID();
  await pool.query(
    "INSERT INTO simple_invoice_plans(id,owner_id,workspace_id,terms,state,accepted_at,recipient_name,recipient_email,next_cycle) VALUES($1,$2,$2,$3,'active',clock_timestamp()-interval '1 month','Invented student','invented@example.invalid',1)",
    [planId, m.id, JSON.stringify({ ...terms, startsOn: anchor })],
  );
  await pool.query(
    "UPDATE principals SET expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1",
    [m.id],
  );
  ready(await invoices.generateScheduled());
  expect(
    (
      await pool.query(
        "SELECT id FROM simple_invoices WHERE plan_id=$1 AND cycle=1",
        [planId],
      )
    ).rowCount,
  ).toBe(1);
  expect((await invoices.overview(m.token)).kind).toBe("denied");
});
it("OFFPUR-06 cancels an unpaid issued invoice without rewriting its snapshot or accepting a later payment", async () => {
  const m = await accepted();
  const before = ready(await invoices.invoice(m.token, m.invoiceId)).document;
  const response = await post(`/operator/invoices/${m.invoiceId}/void`, admin, {
    revision: "1",
    operationId: randomUUID(),
    reason: "Wrong course bundle; prepare a corrected proposal",
    confirm: "void",
  });
  expect(response.status).toBe(303);
  const after = await get(
    `/account/purchases/invoices/${m.invoiceId}`,
    m.token,
  );
  expect(after.text).toContain("VOID");
  expect(
    (
      await pool.query<{ document: unknown }>(
        "SELECT document FROM simple_invoices WHERE id=$1",
        [m.invoiceId],
      )
    ).rows[0]!.document,
  ).toEqual({ ...before, recipientEmail: "invented-student@example.invalid" });
  expect(
    (
      await invoices.pay(admin, {
        invoiceId: m.invoiceId,
        expectedRevision: 2,
        operationId: randomUUID(),
        amountCents: 100,
        receivedOn: today,
        evidence: "Invented bank reference",
      })
    ).kind,
  ).toBe("conflict");
});
it("OFFPUR-10 a replacement course proposal cannot create two active recurring bills for one student", async () => {
  const m = await accepted("monthly");
  const replacement = ready(
    await invoices.propose(admin, proposal(m.id, "monthly")),
  );
  const input = {
    planId: replacement.planId,
    expectedRevision: 1,
    operationId: randomUUID(),
    name: "Invented student",
    email: "invented@example.invalid",
  };
  expect((await invoices.accept(m.token, input)).kind).toBe("conflict");
  const old = ready(await invoices.overview(m.token)).plans.find(
    (p) => p.id === m.planId,
  )!;
  ready(
    await invoices.cancel(m.token, {
      planId: old.id,
      expectedRevision: old.revision,
      operationId: randomUUID(),
    }),
  );
  expect((await invoices.accept(m.token, input)).kind).toBe("ready");
});

it("BUILD-04-C an offer whose start date has passed cannot be accepted or bill the missed months", async () => {
  const m = await member(),
    p = ready(await invoices.propose(admin, proposal(m.id, "monthly")));
  // Stands in for the acceptance window passing: the offered start moves two
  // months back in this isolated database, with the terms guard restored.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "ALTER TABLE simple_invoice_plans DISABLE TRIGGER simple_invoice_terms_immutable",
    );
    await client.query(
      `UPDATE simple_invoice_plans SET terms=jsonb_set(terms,'{startsOn}',
         to_jsonb(to_char((terms->>'startsOn')::date-interval '2 months','YYYY-MM-DD')))
       WHERE id=$1`,
      [p.planId],
    );
    await client.query(
      "ALTER TABLE simple_invoice_plans ENABLE TRIGGER simple_invoice_terms_immutable",
    );
    await client.query("COMMIT");
  } finally {
    client.release();
  }
  const overview = ready(await invoices.overview(m.token));
  expect(overview.today).toBe(today);
  expect(overview.plans[0]!.terms.startsOn < today).toBe(true);
  expect(
    await invoices.accept(m.token, {
      planId: p.planId,
      expectedRevision: 1,
      operationId: randomUUID(),
      name: "Invented student",
      email: "invented-student@example.invalid",
    }),
  ).toEqual({ kind: "conflict" });
  ready(await invoices.generateDue(admin));
  const stored = await pool.query(
    "SELECT state,accepted_at FROM simple_invoice_plans WHERE id=$1",
    [p.planId],
  );
  expect(stored.rows[0]).toEqual({ state: "offered", accepted_at: null });
  expect(
    (
      await pool.query("SELECT 1 FROM simple_invoices WHERE owner_id=$1", [
        m.id,
      ])
    ).rowCount,
  ).toBe(0);
  // A separately accepted replacement starting today is the only agreement billed.
  const replacement = ready(
    await invoices.propose(admin, proposal(m.id, "monthly")),
  );
  ready(
    await invoices.accept(m.token, {
      planId: replacement.planId,
      expectedRevision: 1,
      operationId: randomUUID(),
      name: "Invented student",
      email: "invented-student@example.invalid",
    }),
  );
  ready(await invoices.generateDue(admin));
  expect(
    (
      await pool.query(
        "SELECT plan_id,cycle FROM simple_invoices WHERE owner_id=$1",
        [m.id],
      )
    ).rows,
  ).toEqual([{ plan_id: replacement.planId, cycle: 0 }]);
});
it("BUILD-09-B an offer whose course was retired after it was prepared says so and cannot be accepted", async () => {
  const m = await member(),
    editor = await staff("editor"),
    p = ready(
      await invoices.propose(admin, {
        ...proposal(m.id),
        courses: [
          { id: "FND-001", version: 2, amountCents: 1000 },
          { id: "FND-006", version: 2, amountCents: 2000 },
        ],
      }),
    );
  const open = await get("/account/purchases", m.token);
  expect(open.text).toContain("Accept courses and create invoice");
  expect(ready(await invoices.overview(m.token)).unavailable).toEqual({});
  // FND-006 is used by no other case in this file; its publication is put
  // back afterwards so later cases see the same catalog.
  expect(await catalog.retire(editor, "FND-006")).toBe(true);
  try {
    expect(ready(await invoices.overview(m.token)).unavailable).toEqual({
      [p.planId]: ["FND-006"],
    });
    const page = await get("/account/purchases", m.token);
    expect(page.status).toBe(200);
    expect(page.text).not.toContain("Accept courses and create invoice");
    expect(page.text).toContain(
      "This proposal can no longer be accepted: FND-006 is not currently offered.",
    );
    // A form opened before the course was retired is refused too.
    const attempt = await post(
      `/account/purchases/plans/${p.planId}/accept`,
      m.token,
      {
        revision: "1",
        operationId: randomUUID(),
        name: "Invented student",
        email: "invented-student@example.invalid",
        confirm: "accept",
      },
    );
    expect(attempt.status).toBe(409);
    expect(
      (
        await pool.query(
          "SELECT state,accepted_at FROM simple_invoice_plans WHERE id=$1",
          [p.planId],
        )
      ).rows[0],
    ).toEqual({ state: "offered", accepted_at: null });
    expect(
      (
        await pool.query("SELECT 1 FROM simple_invoices WHERE owner_id=$1", [
          m.id,
        ])
      ).rowCount,
    ).toBe(0);
  } finally {
    // Retirement is one-way in the product; only this isolated test database
    // lifts the guard for a moment to restore the shared fixture.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "ALTER TABLE content_versions DISABLE TRIGGER content_versions_immutable",
      );
      await client.query(
        "UPDATE content_versions SET state='published',retired_at=NULL WHERE id='FND-006' AND state='retired'",
      );
      await client.query(
        "ALTER TABLE content_versions ENABLE TRIGGER content_versions_immutable",
      );
      await client.query("COMMIT");
    } finally {
      client.release();
    }
  }
});
it("BILLPROFILE02 persists only own recipient, validates fields, serializes concurrent edits and exports/erases the private profile", async () => {
  const m = await member(),
    other = await member();
  expect(await profiles.read(m.token)).toEqual({ kind: "ready", value: null });
  const input = {
    name: "陳 Invented profile",
    email: " BILLING@EXAMPLE.INVALID ",
    // #903 REQBILL-01: a saved profile needs a company name.
    company: "Invented Co",
    revision: 0,
  };
  const saved = ready(await profiles.save(m.token, input));
  expect(saved).toEqual({
    ...input,
    email: "billing@example.invalid",
    company: "Invented Co",
    revision: 1,
  });
  expect(await profiles.read(other.token)).toEqual({
    kind: "ready",
    value: null,
  });
  expect(await profiles.read(admin)).toEqual({ kind: "denied" });
  const raced = await Promise.all([
    profiles.save(m.token, { ...input, revision: 1, name: "First" }),
    profiles.save(m.token, { ...input, revision: 1, name: "Second" }),
  ]);
  expect(raced.map((x) => x.kind).sort()).toEqual(["conflict", "ready"]);
  expect(
    await profiles.save(m.token, { ...input, email: "invalid", revision: 2 }),
  ).toEqual({ kind: "invalid" });
  expect(
    (
      await post("/account/billing", m.token, {
        name: "Forged",
        email: "safe@example.invalid",
        revision: "2",
        ownerId: other.id,
      })
    ).status,
  ).toBe(403);
  const records: Record<string, unknown[]> = {};
  let cursor: string | undefined;
  do {
    const result = await memberExportStore(pool).exportOwned(m.token, cursor);
    if (result.kind !== "ready") throw Error("Export unavailable");
    for (const [key, rows] of Object.entries(result.payload.records))
      records[key] = [...(records[key] ?? []), ...rows];
    cursor = result.payload.page.nextCursor ?? undefined;
  } while (cursor);
  expect(records.billingProfile).toEqual([ready(await profiles.read(m.token))]);
  await members.remove(m.id);
  expect(
    (
      await pool.query("SELECT 1 FROM billing_profiles WHERE owner_id=$1", [
        m.id,
      ])
    ).rowCount,
  ).toBe(0);
  expect(await profiles.read(m.token)).toEqual({ kind: "denied" });
});
it("BILLPROFILE03 profile edits never rewrite accepted one-time/monthly recipient snapshots or duplicate invoices", async () => {
  for (const cadence of ["one_time", "monthly"] as const) {
    const m = await member();
    const original = {
      name: "Original recipient",
      email: "original@example.invalid",
      company: "Invented Co",
      revision: 0,
    };
    ready(await profiles.save(m.token, original));
    const p = ready(await invoices.propose(admin, proposal(m.id, cadence)));
    const rendered = await get("/account/purchases", m.token);
    expect(rendered.text).toContain('value="original@example.invalid"');
    expect(rendered.text).toContain(`/courses/proposals/${p.planId}`);
    const input = {
      planId: p.planId,
      operationId: randomUUID(),
      expectedRevision: 1,
      name: original.name,
      email: original.email,
    };
    const accepted = ready(await invoices.accept(m.token, input));
    ready(
      await profiles.save(m.token, {
        name: "Changed recipient",
        email: "changed@example.invalid",
        company: "Changed Co",
        revision: 1,
      }),
    );
    expect(ready(await invoices.accept(m.token, input))).toEqual(accepted);
    expect(
      ready(await invoices.invoice(m.token, accepted.invoiceId)).document,
    ).toMatchObject({
      billedTo: original.name,
      recipientEmail: original.email,
    });
    expect(ready(await invoices.overview(m.token)).invoices).toHaveLength(1);
    expect(
      ready(
        await invoices.cancel(m.token, {
          planId: p.planId,
          expectedRevision: ready(await invoices.overview(m.token)).plans[0]!
            .revision,
          operationId: randomUUID(),
        }),
      ),
    ).toEqual({ cancelled: true });
    expect(ready(await profiles.read(m.token))).toMatchObject({
      name: "Changed recipient",
      revision: 2,
    });
  }
});
it("BILLPROFILE02/04 profile remains available with billing disabled and denied during deletion or expired access", async () => {
  const m = await member(),
    application = app(members, {
      origin,
      secret,
      mode: "test",
      billingProfiles: profiles,
    });
  const r = await withLoopback(application, (s) =>
    request(s)
      .get("/account/billing")
      .set("Host", "127.0.0.1:3000")
      .set("Cookie", `${COOKIE}=${m.token}`),
  );
  // #846 FOLD-02: the old page address leads to the form on My account.
  expect(r.status).toBe(303);
  expect(r.headers.location).toBe("/account#billing");
  await pool.query(
    "UPDATE workspaces SET deleting_at=clock_timestamp() WHERE id=$1",
    [m.id],
  );
  expect(
    await profiles.save(m.token, {
      name: "No save",
      email: "none@example.invalid",
      company: "Invented Co",
      revision: 0,
    }),
  ).toEqual({ kind: "denied" });
  const n = await member();
  await pool.query(
    "UPDATE principals SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
    [n.id],
  );
  expect(await profiles.read(n.token)).toEqual({ kind: "denied" });
});
// #903 REQBILL-01/02 (replaces FOLD-02's optional invoice email): the
// company name and invoice email are required, and nothing is filled in.
it("REQBILL-01/02 billing details are saved from My account only with a company name and an invoice email", async () => {
  const m = await member();
  const account = (query = "") =>
    withLoopback(application, (s) =>
      request(s)
        .get(`/account${query}`)
        .set("Host", "127.0.0.1:3000")
        .set("Cookie", `${COOKIE}=${m.token}`),
    );
  const first = await account();
  expect(first.status).toBe(200);
  expect(first.text).toContain(
    '<section class="account-billing" id="billing"><h2>Billing details</h2><p>Shown on your invoices.</p><form method="post" action="/account/billing">',
  );
  expect(first.text).toContain(
    'name="company" autocomplete="organization" maxlength="200" value="" required>',
  );
  // REQBILL-02: the invoice email box starts as the sign-in email.
  await pool.query(
    "INSERT INTO member_email_identities(email_hash,principal_id,address) VALUES($1,$2,$3)",
    [randomBytes(32).toString("hex"), m.id, "signin@example.invalid"],
  );
  expect((await account()).text).toContain(
    'name="email" autocomplete="email" maxlength="254" value="signin@example.invalid" required',
  );
  // REQBILL-01: a blank company name or invoice email saves nothing.
  for (const fields of [
    { email: "", company: "Invented Co" },
    { email: "payer@example.invalid", company: "" },
    { email: "payer@example.invalid", company: "   " },
    { email: "payer@example.invalid", company: "\t" },
  ]) {
    const blank = await post("/account/billing", m.token, {
      name: "Invented Payer",
      revision: "0",
      ...fields,
    });
    expect(blank.status).toBe(303);
    expect(blank.headers.location).toBe("/account?billing=invalid#billing");
    expect(await profiles.read(m.token)).toEqual({
      kind: "ready",
      value: null,
    });
  }
  expect((await account("?billing=invalid")).text).toContain(
    '<p class="notice" role="alert">Billing details not saved. Enter a recipient name, a company name and a valid invoice email.',
  );
  const saved = await post("/account/billing", m.token, {
    name: "Invented Payer",
    email: "Payer@Example.invalid",
    company: "Invented Co",
    revision: "0",
  });
  expect(saved.headers.location).toBe("/account?billing=saved#billing");
  // A later blank email no longer keeps the saved one; nothing changes.
  const blank = await post("/account/billing", m.token, {
    name: "Invented Payer II",
    email: "",
    company: "Invented Co",
    revision: "1",
  });
  expect(blank.headers.location).toBe("/account?billing=invalid#billing");
  expect(await profiles.read(m.token)).toEqual({
    kind: "ready",
    value: {
      name: "Invented Payer",
      email: "payer@example.invalid",
      company: "Invented Co",
      revision: 1,
    },
  });
  const shown = (await account("?billing=saved")).text;
  expect(shown).toContain(
    '<p class="notice" role="status">Billing details saved.</p>',
  );
  expect(shown).toContain('name="revision" value="1"');
  expect(shown).toContain('value="payer@example.invalid" required');
  // A stale form and an unusable address are refused beside the form.
  const stale = await post("/account/billing", m.token, {
    name: "Stale",
    email: "payer@example.invalid",
    company: "Invented Co",
    revision: "0",
  });
  expect(stale.headers.location).toBe("/account?billing=conflict#billing");
  const invalid = await post("/account/billing", m.token, {
    name: "Invented Payer II",
    email: "not-an-address",
    company: "Invented Co",
    revision: "1",
  });
  expect(invalid.headers.location).toBe("/account?billing=invalid#billing");
  expect(ready(await profiles.read(m.token))?.revision).toBe(1);
});
it("BILLPROFILE02/04 an acknowledged profile commit with a lost response stays inspectable without another edit or charge", async () => {
  const m = await member();
  let lost = true;
  const fault = {
    async connect() {
      const client = await pool.connect();
      return {
        query: async (sql: string, args?: unknown[]) => {
          const r = await client.query(sql, args);
          if (sql === "COMMIT" && lost) {
            lost = false;
            throw Error("Invented lost profile acknowledgement");
          }
          return r;
        },
        release: (error?: Error) => client.release(error),
      } as unknown as PoolClient;
    },
  } as unknown as Pool;
  const input = {
    name: "Invented retained recipient",
    email: "retained@example.invalid",
    company: "Invented Co",
    revision: 0,
  };
  expect(await billingProfileStore(fault).save(m.token, input)).toEqual({
    kind: "unavailable",
  });
  expect(ready(await profiles.read(m.token))).toEqual({
    ...input,
    revision: 1,
  });
  expect(await profiles.save(m.token, input)).toEqual({ kind: "conflict" });
  expect(ready(await invoices.overview(m.token))).toEqual({
    plans: [],
    invoices: [],
    today,
    unavailable: {},
  });
});

it("BILLPROFILE05 records applied migration versions and preserves the profile when migration runs again", async () => {
  const versions = async () =>
    (
      await pool.query<{ version: number }>(
        "SELECT version FROM schema_migrations WHERE version >= 84 ORDER BY version",
      )
    ).rows.map((row) => row.version);
  expect(await versions()).toEqual([
    84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101,
    102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116,
    117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 128, 129, 130, 131, 132,
    133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147,
    148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159,
  ]);
  const owner = await member();
  const profile = ready(
    await profiles.save(owner.token, {
      name: "Invented migration recipient",
      email: "migration-recipient@example.invalid",
      company: "Invented Co",
      revision: 0,
    }),
  );
  await migrate(pool);
  expect(await versions()).toEqual([
    84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101,
    102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116,
    117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 128, 129, 130, 131, 132,
    133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147,
    148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159,
  ]);
  expect(ready(await profiles.read(owner.token))).toEqual(profile);
  expect((await members.session(owner.token, "account")).kind).toBe("active");
});

it("RECIPIENT-04/05 an accepted course keeps the optional company on the agreement, invoice and export", async () => {
  const m = await member(),
    p = ready(await invoices.propose(admin, proposal(m.id, "monthly")));
  const result = ready(
    await invoices.accept(m.token, {
      planId: p.planId,
      expectedRevision: 1,
      operationId: randomUUID(),
      name: "陳 · Invented student",
      email: "invented-student@example.invalid",
      company: " Invented Co ",
    }),
  );
  expect(
    ready(await invoices.invoice(m.token, result.invoiceId)).document,
  ).toMatchObject({
    billedTo: "陳 · Invented student",
    billedToCompany: "Invented Co",
  });
  expect(
    (
      await pool.query(
        "SELECT recipient_company FROM simple_invoice_plans WHERE id=$1",
        [p.planId],
      )
    ).rows[0],
  ).toEqual({ recipient_company: "Invented Co" });
  ready(
    await profiles.save(m.token, {
      name: "Invented",
      email: "billing@example.invalid",
      company: "Invented Co",
      revision: 0,
    }),
  );
  const records: Record<string, unknown[]> = {};
  let cursor: string | undefined;
  do {
    const r = await memberExportStore(pool).exportOwned(m.token, cursor);
    if (r.kind !== "ready") throw Error("Export unavailable");
    for (const [key, rows] of Object.entries(r.payload.records))
      records[key] = [...(records[key] ?? []), ...rows];
    cursor = r.payload.page.nextCursor ?? undefined;
  } while (cursor);
  expect(records.invoicePlans).toEqual([
    expect.objectContaining({ recipientCompany: "Invented Co" }),
  ]);
  expect(records.billingProfile).toEqual([
    expect.objectContaining({ company: "Invented Co" }),
  ]);
});
// #903 REQBILL-03 supersedes NOEMAIL-02: the student can't request without
// a company and email, but an administrator can still issue the saved draft.
it("NOEMAIL-01/03 REQBILL-03 a period with no invoice email is refused for the student's request, issued by an administrator, opened by the student and never emailed", async () => {
  const m = await member(),
    // #902: the previous two-week period, which has ended.
    month = (
      await pool.query<{ week: string }>(
        "SELECT to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14))-14,'YYYY-MM-DD') AS week",
      )
    ).rows[0]!.week;
  const rate = ready(
    await invoices.setCoachingRate(admin, {
      ownerId: m.id,
      effectiveMonth: month.slice(0, 7),
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  // NOEMAIL-01: no saved recipient, so the form carries a name and no email.
  const page = (await get(`/account/coaching?month=${month}`, m.token)).text;
  expect(page).not.toContain('name="email" type="email"');
  expect(page).toContain('<input type="hidden" name="email" value="">');
  expect(page).toContain("The invoice will be under Invoices.");
  expect(page).toContain(
    'Add your company name and invoice email under Billing details on <a href="/account#billing">My account</a>',
  );
  const name = /<input type="hidden" name="name" value="([^"]*)">/.exec(
    page,
  )![1]!;
  expect(name).not.toBe("");
  // REQBILL-03: the request is refused and the hours stay a saved draft.
  const requested = await post("/account/coaching/request", m.token, {
    action: "request",
    month,
    revision: "0",
    operationId: randomUUID(),
    hours: "1",
    minutes: "30",
    name,
    email: "",
    company: "",
    rateId: rate.rateId,
    sample: "true",
    confirm: "submit",
  });
  expect(requested.status).toBe(422);
  expect(requested.text).toContain('<a href="/account#billing">My account</a>');
  const entry = ready(await invoices.coachingOverview(m.token, month)).entry!;
  expect(entry).toMatchObject({ state: "draft", email: "", minutes: 90 });
  const issued = ready(
    await invoices.issueCoachingFromDraft(admin, {
      ownerId: m.id,
      month,
      expectedRevision: entry.revision,
      taxCents: 0,
      reason: "Invented: billing details still missing",
      operationId: randomUUID(),
    }),
  );
  const own = ready(await invoices.invoice(m.token, issued.invoiceId));
  expect(own.delivery).toBe("not_sent");
  expect((own.document as { recipientEmail?: string }).recipientEmail).toBe("");
  expect(
    (await get(`/account/purchases/invoices/${issued.invoiceId}`, m.token))
      .status,
  ).toBe(200);
  // NOEMAIL-03, #854: What's next says so; there is no send form.
  const control = (await get(`/operator/invoices/${issued.invoiceId}`, admin))
    .text;
  expect(control).toContain(
    "No email on file; the student sees it under Invoices.",
  );
  expect(control).not.toContain(
    `action="/operator/invoices/${issued.invoiceId}/email"`,
  );
  // A forged send is refused by the store and nothing is sent.
  const before = sent.length;
  const forged = await post(
    `/operator/invoices/${issued.invoiceId}/email`,
    admin,
    {
      revision: String(own.revision),
      operationId: randomUUID(),
      confirm: "send",
    },
  );
  expect(forged.status).toBe(422);
  expect(sent).toHaveLength(before);
  expect(
    (
      await invoices.claimEmail(admin, {
        invoiceId: issued.invoiceId,
        expectedRevision: own.revision,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("invalid");
  expect(
    ready(await invoices.invoice(m.token, issued.invoiceId)).delivery,
  ).toBe("not_sent");
});
// #892 LAUNCH-07: after launch the site runs configured invoicing. A sample
// invoice left from the demo site is never claimed for a real email.
it("LAUNCH-07 a configured site never claims a demo-site sample invoice for email", async () => {
  const m = await accepted();
  const before = ready(await invoices.invoice(m.token, m.invoiceId));
  expect(before.document.sample).toBe(true);
  expect(
    (before.document as { recipientEmail?: string }).recipientEmail,
  ).toBeTruthy();
  const launched = simpleInvoiceStore(pool, { ...settings, sample: false });
  expect(launched.sample).toBe(false);
  expect(
    (
      await launched.claimEmail(admin, {
        invoiceId: m.invoiceId,
        expectedRevision: before.revision,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  const after = ready(await invoices.invoice(m.token, m.invoiceId));
  expect(after.delivery).toBe("not_sent");
  expect(after.revision).toBe(before.revision);
});
it("TERMS856-08 recurring course-billing invoice gets a short number and net_15", async () => {
  const toronto = (
    await pool.query<{ day: string }>(
      "SELECT to_char(toronto_today(),'YYYY-MM-DD') AS day",
    )
  ).rows[0]!.day;
  const start = (
    await pool.query<{ next: number }>(
      "SELECT next FROM simple_invoice_numbers WHERE series='sample'",
    )
  ).rows[0]!.next;
  const m = await accepted("monthly");
  const document = (
    await pool.query("SELECT document FROM simple_invoices WHERE id=$1", [
      m.invoiceId,
    ])
  ).rows[0]!.document;
  // These course invoices are samples, so they take the sample series.
  expect(document).toMatchObject({
    number: `SAMPLE-${String(start).padStart(4, "0")}`,
    issuedOn: toronto,
    terms: "net_15",
    dueOn: addDays(toronto, 15),
    billing: { kind: "recurring" },
  });
  const real = simpleInvoiceStore(pool, { ...settings, sample: false }),
    // #906: real invoices count per Toronto year.
    first =
      (
        await pool.query<{ next: number }>(
          "SELECT next FROM simple_invoice_year_numbers WHERE year=extract(year FROM toronto_today())",
        )
      ).rows[0]?.next ?? 1;
  const r = await accepted("monthly", real);
  expect(
    (
      await pool.query("SELECT document FROM simple_invoices WHERE id=$1", [
        r.invoiceId,
      ])
    ).rows[0]!.document,
  ).toMatchObject({
    number: `DN-${toronto.slice(0, 4)}-${String(first).padStart(4, "0")}`,
    terms: "net_15",
  });
});
it("PDFDL-01/04/05 only an administrator downloads the invoice PDF; everyone else gets the same refusal whether or not it exists", async () => {
  const m = await accepted();
  const download = (path: string, token?: string) =>
    withLoopback(application, (s) => {
      const r = request(s).get(path).set("Host", "127.0.0.1:3000");
      return (token ? r.set("Cookie", `${COOKIE}=${token}`) : r)
        .buffer(true)
        .parse(binaryBody);
    });
  const pdfPath = `/operator/invoices/${m.invoiceId}/pdf`,
    missingPath = `/operator/invoices/${randomUUID()}/pdf`;
  const res = await download(pdfPath, admin);
  expect(res.status).toBe(200);
  expect(res.headers["content-type"]).toBe("application/pdf");
  expect(res.headers["cache-control"]).toBe("no-store");
  const number = (
    await pool.query<{ number: string }>(
      "SELECT document->>'number' AS number FROM simple_invoices WHERE id=$1",
      [m.invoiceId],
    )
  ).rows[0]!.number;
  expect(number).toMatch(/^SAMPLE-\d{4,}$/);
  expect(res.headers["content-disposition"]).toBe(
    `attachment; filename="${number}.pdf"`,
  );
  const text = pdfText(res.body as Buffer);
  for (const expected of [
    "SAMPLE · NOT PAYABLE",
    `# ${number}`,
    "Invented invoice issuer",
    "? · Invented student",
    "Terms : Net 15",
    "Due Date : ",
    "Total CAD 30.00",
    "Sample only; do not pay.",
  ])
    expect(text).toContain(expected);
  // An administrator learns a missing invoice is missing.
  expect((await download(missingPath, admin)).status).toBe(404);
  // Everyone else: one refusal, the same for the real and a missing invoice.
  const outsider = await member();
  const refusals = [
    m.token,
    outsider.token,
    await staff("reviewer"),
    await staff("editor"),
    undefined,
  ];
  for (const token of refusals) {
    const [real, missing] = [
      await download(pdfPath, token),
      await download(missingPath, token),
    ];
    expect(real.status).toBe(403);
    expect(missing.status).toBe(real.status);
    expect(real.headers["content-type"]).toMatch(/^text\/html/);
    expect(real.headers["content-disposition"]).toBeUndefined();
    const body = (real.body as Buffer).toString("utf8");
    expect(body).not.toContain("%PDF");
    expect(body).toBe((missing.body as Buffer).toString("utf8"));
  }
});
it("SPDF-01/02/04 a student downloads only their own invoice PDF, the same as the administrator's; everyone else gets one refusal whether or not it exists", async () => {
  const m = await accepted();
  const download = (path: string, token?: string) =>
    withLoopback(application, (s) => {
      const r = request(s).get(path).set("Host", "127.0.0.1:3000");
      return (token ? r.set("Cookie", `${COOKIE}=${token}`) : r)
        .buffer(true)
        .parse(binaryBody);
    });
  const pdfPath = `/account/purchases/invoices/${m.invoiceId}/pdf`,
    missingPath = `/account/purchases/invoices/${randomUUID()}/pdf`;
  const own = await download(pdfPath, m.token);
  expect(own.status).toBe(200);
  expect(own.headers["content-type"]).toBe("application/pdf");
  expect(own.headers["cache-control"]).toBe("no-store");
  const staffCopy = await download(
    `/operator/invoices/${m.invoiceId}/pdf`,
    admin,
  );
  expect(own.headers["content-disposition"]).toBe(
    staffCopy.headers["content-disposition"],
  );
  // SPDF-01: the same PDF, text for text.
  expect(pdfText(own.body as Buffer)).toBe(pdfText(staffCopy.body as Buffer));
  expect(pdfText(own.body as Buffer)).toContain("Total CAD 30.00");
  // SPDF-02/04: another student, staff and signed-out callers learn nothing.
  const outsider = await member();
  for (const token of [
    outsider.token,
    await staff("reviewer"),
    admin,
    undefined,
  ]) {
    const [real, missing] = [
      await download(pdfPath, token),
      await download(missingPath, token),
    ];
    expect(real.status).not.toBe(200);
    expect(missing.status).toBe(real.status);
    // Signed out is sent to sign in; the others get the refusal page.
    expect(real.headers["content-type"]).toMatch(/^text\/(html|plain)/);
    expect(real.headers["content-disposition"]).toBeUndefined();
    const body = (real.body as Buffer).toString("utf8");
    expect(body).not.toContain("%PDF");
    expect(body).toBe((missing.body as Buffer).toString("utf8"));
  }
  // The owner learns their own missing invoice is missing, nothing more.
  expect((await download(missingPath, m.token)).status).toBe(404);
});
it("MAILPDF-01 the invoice email carries the invoice PDF with its number and total", async () => {
  const m = await accepted();
  const before = sentPdfs.length;
  const res = await post(`/operator/invoices/${m.invoiceId}/email`, admin, {
    revision: "1",
    operationId: randomUUID(),
    confirm: "send",
  });
  expect(res.status).toBe(303);
  expect(sentPdfs).toHaveLength(before + 1);
  const number = (
    await pool.query<{ number: string }>(
      "SELECT document->>'number' AS number FROM simple_invoices WHERE id=$1",
      [m.invoiceId],
    )
  ).rows[0]!.number;
  const attached = sentPdfs.at(-1)!;
  expect(attached.name).toBe(`${number}.pdf`);
  const text = pdfText(attached.content);
  expect(text).toContain(`# ${number}`);
  expect(text).toContain("Total CAD 30.00");
  expect(text).toContain("SAMPLE · NOT PAYABLE");
  expect(ready(await invoices.invoice(m.token, m.invoiceId)).delivery).toBe(
    "sent",
  );
});
// #875 (owner, 30 November 2026): on a deleted student's kept invoice,
// payment, refund and void stay allowed; email is refused.
it("DELINV-01/02 a deleted student's kept invoice takes a payment, a refund and a void, but no email", async () => {
  const configured = simpleInvoiceStore(pool, { ...settings, sample: false });
  const revision = async (invoiceId: string) =>
    ready(await configured.invoice(admin, invoiceId, true)).revision;
  const day = (
    await pool.query<{ day: string }>(
      "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS day",
    )
  ).rows[0]!.day;
  const paid = await accepted("one_time", configured);
  await members.remove(paid.id);
  expect(
    ready(await configured.invoice(admin, paid.invoiceId, true)).ownerId,
  ).toBeNull();
  expect(
    (
      await configured.claimEmail(admin, {
        invoiceId: paid.invoiceId,
        expectedRevision: await revision(paid.invoiceId),
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  ready(
    await configured.pay(admin, {
      invoiceId: paid.invoiceId,
      expectedRevision: await revision(paid.invoiceId),
      operationId: randomUUID(),
      amountCents: 500,
      receivedOn: day,
      evidence: "Invented late cheque",
    }),
  );
  ready(
    await configured.refund(admin, {
      invoiceId: paid.invoiceId,
      expectedRevision: await revision(paid.invoiceId),
      operationId: randomUUID(),
      amountCents: 100,
      refundedOn: day,
      evidence: "Invented refund",
    }),
  );
  const unpaid = await accepted("one_time", configured);
  await members.remove(unpaid.id);
  ready(
    await configured.voidInvoice(admin, {
      invoiceId: unpaid.invoiceId,
      expectedRevision: await revision(unpaid.invoiceId),
      operationId: randomUUID(),
      reason: "Invented: account closed",
    }),
  );
  const after = ready(await configured.invoice(admin, paid.invoiceId, true));
  expect([after.paidCents, after.refundedCents, after.delivery]).toEqual([
    500,
    100,
    "not_sent",
  ]);
});
// #871 (owner, 30 November 2026): Toronto dates, paging past 100, and an
// Outstanding total its aging lines add up to.
const torontoDay = async (offsetDays = 0) =>
  (
    await pool.query<{ day: string }>(
      "SELECT to_char(toronto_today()+$1::integer,'YYYY-MM-DD') AS day",
      [offsetDays],
    )
  ).rows[0]!.day;

it("INVDATE-01 a coaching period ending today in Toronto can't be invoiced yet; one that ended yesterday can", async () => {
  const source = (
    await pool.query<{ src: string }>(
      "SELECT prosrc AS src FROM pg_proc WHERE proname='require_ended_coaching_period'",
    )
  ).rows[0]!.src;
  expect(source).toContain("m.period_end<toronto_today()");
  // One student per period: a student's periods can't overlap.
  const period = async (endOffset: number) => {
    const m = await member(),
      key = await torontoDay(endOffset - 13);
    await pool.query(
      "INSERT INTO coaching_months(owner_id,month,minutes,name,email,state,revision,submitted_revision,period_start,period_end) VALUES($1,$2::text,60,'Invented student','invented-student@example.invalid','submitted',1,1,$2::date,$3::date)",
      [m.id, key, await torontoDay(endOffset)],
    );
    return () =>
      pool.query(
        `INSERT INTO simple_invoices(id,owner_id,cycle,document,sample,total_cents,coaching_month)
         VALUES($1,$2,0,'{}'::jsonb,true,100,$3::text)`,
        [randomUUID(), m.id, key],
      );
  };
  await expect((await period(0))()).rejects.toThrow(
    "A coaching period is invoiced only after it has ended",
  );
  await (
    await period(-1)
  )();
});

it("INVDATE-02 a monthly cycle starting tomorrow in Toronto isn't invoiced yet", async () => {
  const m = await member();
  const startsOn = (
    await pool.query<{ day: string }>(
      "SELECT to_char((toronto_today()+1)-interval '1 month','YYYY-MM-DD') AS day",
    )
  ).rows[0]!.day;
  const terms = (
    await pool.query<{ terms: Record<string, unknown> }>(
      "SELECT terms FROM simple_invoice_plans WHERE id=$1",
      [ready(await invoices.propose(admin, proposal(m.id, "monthly"))).planId],
    )
  ).rows[0]!.terms;
  const planId = randomUUID();
  await pool.query(
    "INSERT INTO simple_invoice_plans(id,owner_id,workspace_id,terms,state,accepted_at,recipient_name,recipient_email,next_cycle) VALUES($1,$2,$2,$3,'active',clock_timestamp(),'Invented student','invented-student@example.invalid',1)",
    [planId, m.id, JSON.stringify({ ...terms, startsOn })],
  );
  let created = ready(await invoices.generateScheduled()).created;
  while (created) created = ready(await invoices.generateScheduled()).created;
  expect(
    (
      await pool.query("SELECT 1 FROM simple_invoices WHERE plan_id=$1", [
        planId,
      ])
    ).rowCount,
  ).toBe(0);
});

it("INVLIST-01 an administrator reaches the 101st invoice and the 101st student", async () => {
  const m = await member();
  const first = await accepted();
  await pool.query(
    `INSERT INTO simple_invoices(id,owner_id,cycle,document,sample,total_cents,created_at)
     SELECT gen_random_uuid(),$1,0,jsonb_set(document,'{number}',to_jsonb('SAMPLE-P'||n)),true,total_cents,created_at+n*interval '1 second'
       FROM simple_invoices, generate_series(1,100) n WHERE id=$2`,
    [m.id, first.invoiceId],
  );
  const one = ready(await invoices.adminOverview(admin, m.id, "all", 1));
  const two = ready(await invoices.adminOverview(admin, m.id, "all", 2));
  expect(one.summary.all).toBe(100);
  expect(one.invoices).toHaveLength(100);
  expect(two.invoices).toHaveLength(0);
  const everyone = ready(await invoices.adminOverview(admin));
  expect(everyone.invoices).toHaveLength(100);
  expect(everyone.summary.all).toBeGreaterThan(100);
  const rest = ready(await invoices.adminOverview(admin, undefined, "all", 2));
  expect(rest.invoices.length).toBe(everyone.summary.all - 100);
  expect(
    new Set([...everyone.invoices, ...rest.invoices].map((i) => i.id)).size,
  ).toBe(everyone.summary.all);
  for (let n = 0; n < 101; n++) await member();
  const students = ready(await invoices.adminOverview(admin)).members;
  expect(students.length).toBeGreaterThan(101);
});

it("INVAGE-01 Outstanding counts the real money its aging lines add up to; samples are apart", async () => {
  const configured = simpleInvoiceStore(pool, { ...settings, sample: false });
  await accepted("one_time", configured);
  await accepted();
  const s = ready(await invoices.adminOverview(admin)).summary;
  expect(s.outstandingCents).toBe(
    s.notYetDueCents + s.overdue1to30Cents + s.overdueOver30Cents,
  );
  expect(s.outstandingCents).toBeGreaterThan(0);
  expect(s.sampleOutstandingCents).toBeGreaterThan(0);
});
// #858 (owner, 30 November and 3 December 2026): recover an invoice whose
// email did not go through.
it("RESEND-01/02/03/04 sends an unconfirmed invoice again to a corrected address, marks a stuck one sent and voids an unconfirmed one", async () => {
  const revision = async (invoiceId: string) =>
    ready(await invoices.invoice(admin, invoiceId, true)).revision;
  const attempt = async (invoiceId: string, to?: string) => {
    const operationId = randomUUID();
    const claimed = await invoices.claimEmail(admin, {
      invoiceId,
      expectedRevision: await revision(invoiceId),
      operationId,
      ...(to === undefined ? {} : { to }),
    });
    return { claimed, operationId };
  };
  // RESEND-01: the first email's outcome is unknown.
  const m = await accepted();
  const first = await attempt(m.invoiceId);
  expect(ready(first.claimed).to).toBe("invented-student@example.invalid");
  ready(
    await invoices.finishEmail(admin, m.invoiceId, first.operationId, false),
  );
  expect(ready(await invoices.invoice(admin, m.invoiceId, true)).delivery).toBe(
    "unconfirmed",
  );
  // A first-send form, or an invalid address, changes nothing.
  expect((await attempt(m.invoiceId)).claimed.kind).toBe("conflict");
  expect((await attempt(m.invoiceId, "not an email")).claimed.kind).toBe(
    "invalid",
  );
  const input = {
    invoiceId: m.invoiceId,
    expectedRevision: await revision(m.invoiceId),
    operationId: randomUUID(),
    to: "Corrected@Example.Invalid",
  };
  const again = ready(await invoices.claimEmail(admin, input));
  expect([again.send, again.to]).toEqual([true, "corrected@example.invalid"]);
  // A retried form doesn't send twice.
  expect(ready(await invoices.claimEmail(admin, input)).send).toBe(false);
  ready(
    await invoices.finishEmail(admin, m.invoiceId, input.operationId, true),
  );
  const resent = ready(await invoices.invoice(admin, m.invoiceId, true));
  expect(resent.delivery).toBe("sent");
  expect(resent.deliveries!.map((d) => [d.email, d.again, d.outcome])).toEqual([
    ["invented-student@example.invalid", false, "unconfirmed"],
    ["corrected@example.invalid", true, "sent"],
  ]);
  // The issued document keeps its own recipient.
  expect((resent.document as { recipientEmail?: string }).recipientEmail).toBe(
    "invented-student@example.invalid",
  );
  // A sent invoice is not sent again here (reminders are #883).
  expect(
    (await attempt(m.invoiceId, "corrected@example.invalid")).claimed.kind,
  ).toBe("conflict");

  // RESEND-03: a send left Sending holds the invoice for 10 minutes.
  const stuck = await accepted();
  const pending = await attempt(stuck.invoiceId);
  expect(ready(pending.claimed).send).toBe(true);
  const hold = {
    invoiceId: stuck.invoiceId,
    expectedRevision: await revision(stuck.invoiceId),
    operationId: randomUUID(),
  };
  expect((await invoices.markSent(admin, hold)).kind).toBe("conflict");
  expect(
    (await attempt(stuck.invoiceId, "x@example.invalid")).claimed.kind,
  ).toBe("conflict");
  expect(
    (await invoices.voidInvoice(admin, { ...hold, reason: "Invented" })).kind,
  ).toBe("conflict");
  expect(
    ready(await invoices.invoice(admin, stuck.invoiceId, true)).sendingStuck,
  ).toBe(false);
  await pool.query(
    "UPDATE simple_invoice_deliveries SET started_at=started_at-interval '11 minutes' WHERE invoice_id=$1",
    [stuck.invoiceId],
  );
  expect(
    ready(await invoices.invoice(admin, stuck.invoiceId, true)).sendingStuck,
  ).toBe(true);
  // RESEND-02: the student confirmed it arrived.
  ready(await invoices.markSent(admin, hold));
  const marked = ready(await invoices.invoice(admin, stuck.invoiceId, true));
  expect(marked.delivery).toBe("sent");
  expect(marked.deliveries!.at(-1)).toMatchObject({
    email: null,
    outcome: "marked_sent",
  });
  // The interrupted request finishing late changes nothing.
  expect(
    (
      await invoices.finishEmail(
        admin,
        stuck.invoiceId,
        pending.operationId,
        true,
      )
    ).kind,
  ).toBe("conflict");
  expect(
    (
      await pool.query(
        "SELECT 1 FROM billing_change_events WHERE action='invoice_marked_sent' AND invoice_id=$1",
        [stuck.invoiceId],
      )
    ).rowCount,
  ).toBe(1);

  // RESEND-04: an unconfirmed, unpaid invoice can be voided.
  const lost = await accepted();
  const lostSend = await attempt(lost.invoiceId);
  ready(
    await invoices.finishEmail(
      admin,
      lost.invoiceId,
      lostSend.operationId,
      false,
    ),
  );
  ready(
    await invoices.voidInvoice(admin, {
      invoiceId: lost.invoiceId,
      expectedRevision: await revision(lost.invoiceId),
      operationId: randomUUID(),
      reason: "Invented: sent to the wrong address",
    }),
  );
  expect(
    ready(await invoices.invoice(admin, lost.invoiceId, true)).voidReason,
  ).toBe("Invented: sent to the wrong address");
  // Only an administrator.
  expect((await invoices.markSent(lost.token, hold)).kind).toBe("denied");
});
// #921 (owner, 3 December 2026): an administrator corrects a student's
// billing details.
it("ADMINBILL-01/02/03/04 an administrator corrects a student's billing details; issued invoices keep theirs and a restart keeps the history", async () => {
  const m = await accepted();
  ready(
    await profiles.save(m.token, {
      name: "Invented student",
      email: "wrong@example.invalid",
      company: "Invented Co",
      revision: 0,
    }),
  );
  const input = {
    ownerId: m.id,
    name: "Invented student",
    email: "Right@Example.Invalid",
    company: "Invented Co",
    expectedRevision: 1,
    operationId: randomUUID(),
  };
  // ADMINBILL-02: blank or invalid values change nothing.
  for (const change of [{ company: " " }, { email: "not an email" }])
    expect(
      (
        await invoices.setStudentBilling(admin, {
          ...input,
          ...change,
          operationId: randomUUID(),
        })
      ).kind,
    ).toBe("invalid");
  // ADMINBILL-03: a member can't.
  expect((await invoices.setStudentBilling(m.token, input)).kind).toBe(
    "denied",
  );
  expect((await invoices.studentBilling(m.token, m.id)).kind).toBe("denied");
  expect(ready(await profiles.read(m.token))!.email).toBe(
    "wrong@example.invalid",
  );
  // ADMINBILL-01: the student's own My account reads the correction.
  expect(ready(await invoices.setStudentBilling(admin, input))).toEqual({
    name: "Invented student",
    email: "right@example.invalid",
    company: "Invented Co",
    revision: 2,
  });
  expect(ready(await profiles.read(m.token))).toEqual({
    name: "Invented student",
    email: "right@example.invalid",
    company: "Invented Co",
    revision: 2,
  });
  expect(ready(await invoices.studentBilling(admin, m.id))!.revision).toBe(2);
  // A stale form is refused.
  expect(
    (
      await invoices.setStudentBilling(admin, {
        ...input,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  const history = await pool.query<{ reason: string }>(
    "SELECT reason FROM billing_change_events WHERE action='billing_details_set' AND member_id=$1",
    [m.id],
  );
  expect(history.rows).toEqual([{ reason: "invoice email" }]);
  // ADMINBILL-04: the issued invoice keeps its recipient.
  expect(
    (
      ready(await invoices.invoice(admin, m.invoiceId, true)).document as {
        recipientEmail?: string;
      }
    ).recipientEmail,
  ).toBe("invented-student@example.invalid");
  // #858: Send again is prefilled with the corrected address.
  expect(
    ready(await invoices.invoice(admin, m.invoiceId, true)).billingEmail,
  ).toBe("right@example.invalid");
  // Migrations re-run at each start; the new kinds of entry survive it.
  await migrate(pool);
  expect(
    (
      await pool.query(
        "SELECT 1 FROM billing_change_events WHERE action IN ('billing_details_set','invoice_marked_sent')",
      )
    ).rowCount,
  ).toBeGreaterThanOrEqual(1);
});

// #883 (owner, 4 December 2026): payment reminders an administrator sends by
// hand. This site issues samples, so the email service is simulated.
it("REMIND-01/03/04/05/07/08 a sent invoice with a balance due gets a reminder by hand, one sent every 7 days, each attempt recorded", async () => {
  const m = await accepted();
  const current = async () =>
    ready(await invoices.invoice(admin, m.invoiceId, true));
  const form = async (operationId = randomUUID()) => ({
    confirm: "remind",
    operationId,
    revision: String((await current()).revision),
  });
  const path = `/operator/invoices/${m.invoiceId}/remind`;
  // REMIND-03: not sent yet, so no reminder.
  expect((await post(path, admin, await form())).status).toBe(409);
  const send = {
    invoiceId: m.invoiceId,
    expectedRevision: (await current()).revision,
    operationId: randomUUID(),
  };
  ready(await invoices.claimEmail(admin, send));
  ready(await invoices.finishEmail(admin, m.invoiceId, send.operationId, true));
  // Partly paid: a balance is still due.
  ready(
    await invoices.pay(admin, {
      invoiceId: m.invoiceId,
      expectedRevision: (await current()).revision,
      operationId: randomUUID(),
      amountCents: 1000,
      receivedOn: today,
      evidence: "Invented bank reference",
    }),
  );
  const before = await current();
  expect(before.reminders).toEqual([]);
  expect(
    (await get(`/operator/invoices/${m.invoiceId}`, admin)).text,
  ).toContain('href="#remind"');
  // REMIND-07: a student can't send one, even for their own invoice.
  expect((await post(path, m.token, await form())).status).toBe(403);

  // REMIND-01/08: one reminder to the student's invoice email, with the PDF.
  const sends = sent.length,
    first = await form();
  const response = await post(path, admin, first);
  expect(response.status).toBe(303);
  expect(sent.length).toBe(sends + 1);
  expect(sent.at(-1)).toBe("invented-student@example.invalid");
  expect(pdfText(sentPdfs.at(-1)!.content)).toContain(before.document.number);
  expect(sentReminders.at(-1)).toEqual({
    subject: `Reminder: invoice ${before.document.number}`,
    text: expect.stringMatching(
      new RegExp(
        `^Reminder: invoice ${before.document.number} for CAD 30\\.00 is due on .+ and has a balance of CAD 20\\.00\\.\\n\\nSample only; do not pay\\.`,
      ),
    ),
  });
  // The submitted form again sends nothing more.
  expect((await post(path, admin, first)).status).toBe(303);
  expect(sent.length).toBe(sends + 1);
  const after = await current();
  // The invoice's delivery and revision don't change.
  expect([after.delivery, after.revision]).toEqual(["sent", before.revision]);
  expect(after.reminders).toEqual([
    {
      on: after.today,
      email: "invented-student@example.invalid",
      outcome: "sent",
    },
  ]);
  const page = (await get(`/operator/invoices/${m.invoiceId}`, admin)).text;
  expect(page).toContain("Reminder simulated; no email sent");
  expect(page).not.toContain('href="#remind"');
  expect(page).toContain('<p class="reminder-next" role="status">');
  const history = async () =>
    (
      await pool.query<{ action: string; amount: string }>(
        "SELECT action,amount_cents AS amount FROM billing_change_events WHERE invoice_id=$1 AND action LIKE 'invoice_reminder%' ORDER BY id",
        [m.invoiceId],
      )
    ).rows.map((r) => [r.action, Number(r.amount)]);
  expect(await history()).toEqual([["invoice_reminder_simulated", 2000]]);

  // REMIND-04: another within 7 days is refused and nothing is sent.
  expect((await post(path, admin, await form())).status).toBe(409);
  expect(sent.length).toBe(sends + 1);
  await pool.query(
    "UPDATE simple_invoice_reminders SET started_at=started_at-interval '6 days' WHERE invoice_id=$1",
    [m.invoiceId],
  );
  expect((await post(path, admin, await form())).status).toBe(409);
  await pool.query(
    "UPDATE simple_invoice_reminders SET started_at=started_at-interval '1 day' WHERE invoice_id=$1",
    [m.invoiceId],
  );

  // REMIND-05: from day 7 one is claimed; a failed one doesn't count.
  const claim = async () => {
    const operationId = randomUUID();
    const r = await invoices.claimReminder(admin, {
      invoiceId: m.invoiceId,
      expectedRevision: (await current()).revision,
      operationId,
    });
    return { r, operationId };
  };
  const failed = await claim();
  expect(ready(failed.r).send).toBe(true);
  // One at a time.
  expect((await claim()).r.kind).toBe("conflict");
  ready(
    await invoices.finishReminder(
      admin,
      m.invoiceId,
      failed.operationId,
      "failed",
    ),
  );
  // Finishing it twice changes nothing.
  expect(
    (
      await invoices.finishReminder(
        admin,
        m.invoiceId,
        failed.operationId,
        "sent",
      )
    ).kind,
  ).toBe("conflict");
  const unconfirmed = await claim();
  ready(
    await invoices.finishReminder(
      admin,
      m.invoiceId,
      unconfirmed.operationId,
      "unconfirmed",
    ),
  );
  // An interrupted one reads as unconfirmed after 10 minutes.
  const interrupted = await claim();
  expect((await claim()).r.kind).toBe("conflict");
  await pool.query(
    "UPDATE simple_invoice_reminders SET started_at=started_at-interval '11 minutes' WHERE operation_id=$1",
    [interrupted.operationId],
  );
  const retried = await claim();
  ready(
    await invoices.finishReminder(
      admin,
      m.invoiceId,
      retried.operationId,
      "sent",
    ),
  );
  // Oldest first: the interrupted one started 11 minutes earlier.
  expect((await current()).reminders!.map((r) => r.outcome)).toEqual([
    "sent",
    "unconfirmed",
    "failed",
    "unconfirmed",
    "sent",
  ]);
  expect((await current()).delivery).toBe("sent");
  expect(await history()).toEqual([
    ["invoice_reminder_simulated", 2000],
    ["invoice_reminder_failed", 2000],
    ["invoice_reminder_unconfirmed", 2000],
    ["invoice_reminder_simulated", 2000],
  ]);
  expect((await claim()).r.kind).toBe("conflict");

  // A restart keeps the reminders and their Change history entries.
  await migrate(pool);
  expect((await current()).reminders).toHaveLength(5);
  expect(await history()).toHaveLength(4);

  // REMIND-03: nothing is due once paid in full, nor on a void invoice.
  ready(
    await invoices.pay(admin, {
      invoiceId: m.invoiceId,
      expectedRevision: (await current()).revision,
      operationId: randomUUID(),
      amountCents: 2000,
      receivedOn: today,
      evidence: "Invented bank reference",
    }),
  );
  await pool.query(
    "UPDATE simple_invoice_reminders SET started_at=started_at-interval '8 days' WHERE invoice_id=$1",
    [m.invoiceId],
  );
  expect((await claim()).r.kind).toBe("conflict");
  const voided = await accepted();
  const voidSend = {
    invoiceId: voided.invoiceId,
    expectedRevision: 1,
    operationId: randomUUID(),
  };
  ready(await invoices.claimEmail(admin, voidSend));
  ready(
    await invoices.finishEmail(
      admin,
      voided.invoiceId,
      voidSend.operationId,
      true,
    ),
  );
  const v = ready(await invoices.invoice(admin, voided.invoiceId, true));
  ready(
    await invoices.voidInvoice(admin, {
      invoiceId: voided.invoiceId,
      expectedRevision: v.revision,
      operationId: randomUUID(),
      reason: "Invented: wrong course",
    }),
  );
  expect(
    (
      await invoices.claimReminder(admin, {
        invoiceId: voided.invoiceId,
        expectedRevision: v.revision + 1,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
});
