import express from "express";
import request from "supertest";
import type { Pool } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import {
  adminTermsInvoiceSection,
  adminTermsSection,
  coachingTermsStore,
  memberTermsSection,
  parseCoachingTerms,
  renewalsSection,
  type CoachingTerms,
  type CoachingTermsStore,
} from "../../src/coaching-terms.ts";
import { mountCoachingRoutes } from "../../src/coaching-routes.ts";
import {
  practiceTransaction,
  PracticeLifetimeFailure,
  type PracticeTransaction,
} from "../../src/practice-session-lifetime.ts";
import { invoiceDigest } from "../../src/simple-invoice-values.ts";
import { csrf } from "../../src/session.ts";
import type { SimpleInvoiceStore } from "../../src/simple-invoice-store.ts";
import { withLoopback } from "../support/loopback-server.ts";

// #316 TERMS316-01..06 without a database; PostgreSQL behaviour is in
// tests/integration/coaching-terms.test.ts.
vi.mock("../../src/practice-session-lifetime.ts", async () => ({
  ...(await vi.importActual<
    typeof import("../../src/practice-session-lifetime.ts")
  >("../../src/practice-session-lifetime.ts")),
  practiceTransaction: vi.fn(),
}));
const id = "11111111-1111-4111-8111-111111111111",
  key = "22222222-2222-4222-8222-222222222222",
  token = "a".repeat(64),
  origin = "http://127.0.0.1:3000",
  secret = "terms-unit";
const values = {
  priceCents: 120000,
  startsOn: "2026-12-01",
  endsOn: "2027-05-31",
  renewsOn: "2027-06-01",
  reviewMinutes: 120,
  coachingSessions: 6,
  aiRequests: 200,
};
const standard = { sessionMinutes: 60, practiceExchanges: 15 };
const saved: CoachingTerms = {
  ...values,
  version: 1,
  savedAt: new Date("2026-11-09T12:00:00Z"),
};
const form = {
  price: "1200.00",
  startsOn: "2026-12-01",
  endsOn: "2027-05-31",
  renewsOn: "2027-06-01",
  reviewMinutes: "120",
  coachingSessions: "6",
  aiRequests: "200",
};
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ ([.,])/g, "$1");

function fixture(
  o: {
    kind?: "staff" | "member" | null;
    role?: string;
    student?: boolean;
    /** #881: the student is archived. */
    archived?: boolean;
    current?: CoachingTerms | null;
    earlier?: { digest: string; version: number };
    due?: unknown[];
    fail?: Error;
  } = {},
) {
  const query = vi.fn(async (sql: string, _args?: unknown[]) => {
    let rows: unknown[] = [];
    if (sql.includes(" AS archived"))
      rows = [{ archived: o.archived ?? false }];
    else if (sql.includes("FROM principals WHERE token_hash"))
      rows =
        o.kind === null
          ? []
          : [
              {
                id: key,
                kind: o.kind ?? "staff",
                expires: new Date("2099-01-01"),
              },
            ];
    else if (sql.includes("FROM authorized_staff_profiles"))
      rows = [{ role: o.role ?? "platform_admin" }];
    else if (sql.includes("FROM principals p JOIN learners"))
      rows = o.student === false ? [] : [{ "?column?": 1 }];
    else if (sql.includes("WHERE actor_id=$1 AND operation_id=$2"))
      rows = o.earlier ? [o.earlier] : [];
    else if (sql.includes("DISTINCT ON (owner_id)")) rows = o.due ?? [];
    else if (sql.includes("FROM coaching_terms WHERE owner_id"))
      rows = o.current ? [o.current] : [];
    // #27: no open period here; tests/unit/coaching-allowances.test.ts covers units.
    else if (sql.includes("AT TIME ZONE 'America/Toronto'"))
      rows = [{ starts: new Date(), expires: new Date(), open: false }];
    return { rows, rowCount: rows.length };
  });
  vi.mocked(practiceTransaction).mockImplementation(async (_pool, use) => {
    if (o.fail) throw o.fail;
    return use({
      query,
      observe: async () => {},
    } as unknown as PracticeTransaction);
  });
  return { terms: coachingTermsStore({} as Pool), query };
}
const input = (over: Record<string, unknown> = {}) => ({
  ...values,
  ownerId: id,
  expectedVersion: 0,
  operationId: key,
  ...over,
});
beforeEach(() => vi.clearAllMocks());

it("TERMS316-04 parses whole, bounded form values and refuses anything else", () => {
  // LIMITS823-03: a form without the two #823 values keeps 60 and 15.
  expect(parseCoachingTerms(form)).toEqual({ ...values, ...standard });
  // LIMITS823-01/02: both are whole numbers within their bounds.
  expect(
    parseCoachingTerms({
      ...form,
      sessionMinutes: "15",
      practiceExchanges: "50",
    }),
  ).toEqual({ ...values, sessionMinutes: 15, practiceExchanges: 50 });
  for (const wrong of [
    { sessionMinutes: "14" },
    { sessionMinutes: "61" },
    { sessionMinutes: "" },
    { sessionMinutes: 45 },
    { practiceExchanges: "0" },
    { practiceExchanges: "51" },
    { practiceExchanges: "1.5" },
    { price: "" },
    { price: "0" },
    { price: "-1" },
    { price: 12 },
    { startsOn: "2026-02-30" },
    { endsOn: "2026-11-30" },
    { renewsOn: "2026-11-30" },
    { reviewMinutes: "100001" },
    { reviewMinutes: "01" },
    { coachingSessions: "1001" },
    { coachingSessions: 6 },
    { aiRequests: "1.5" },
  ])
    expect(
      parseCoachingTerms({ ...form, ...wrong }),
      JSON.stringify(wrong),
    ).toBeNull();
  expect(
    parseCoachingTerms({
      ...form,
      endsOn: "2026-12-01",
      renewsOn: "2026-12-01",
    }),
  ).toMatchObject({ endsOn: "2026-12-01", renewsOn: "2026-12-01" });
});

it("TERMS316-01/03 saves a new version, replays the same operation and refuses stale or reused ones", async () => {
  let f = fixture();
  expect(await f.terms.save(token, input())).toEqual({
    kind: "ready",
    value: { version: 1 },
  });
  const insert = f.query.mock.calls.find(([sql]) =>
    String(sql).startsWith("INSERT INTO coaching_terms"),
  )!;
  expect(insert[1]).toEqual(
    expect.arrayContaining([id, 1, 120000, "2026-12-01", key]),
  );
  f = fixture({ current: saved });
  expect(await f.terms.save(token, input({ expectedVersion: 1 }))).toEqual({
    kind: "ready",
    value: { version: 2 },
  });
  expect(await f.terms.save(token, input())).toEqual({ kind: "conflict" });
  const digest = invoiceDigest({
    ownerId: id,
    expectedVersion: 0,
    terms: { ...values, ...standard },
  });
  f = fixture({ earlier: { digest, version: 1 }, current: saved });
  expect(await f.terms.save(token, input())).toEqual({
    kind: "ready",
    value: { version: 1 },
  });
  expect(
    f.query.mock.calls.some(([sql]) => String(sql).startsWith("INSERT")),
  ).toBe(false);
  f = fixture({ earlier: { digest: "0".repeat(64), version: 1 } });
  expect(await f.terms.save(token, input())).toEqual({ kind: "conflict" });
});

it("TERMS316-04/05 refuses invalid input, the wrong people and failures without saving", async () => {
  const f = fixture();
  for (const wrong of [
    { ownerId: "nope" },
    { operationId: "nope" },
    { expectedVersion: -1 },
    { expectedVersion: 0.5 },
    { priceCents: 0 },
    { priceCents: 1_000_000_001 },
    { priceCents: 1.5 },
    { reviewMinutes: -1 },
    { aiRequests: 1_000_001 },
    { endsOn: "2026-11-01" },
  ])
    expect(
      await f.terms.save(token, input(wrong)),
      JSON.stringify(wrong),
    ).toEqual({
      kind: "invalid",
    });
  expect(await f.terms.save(token, null as never)).toEqual({ kind: "invalid" });
  expect(await f.terms.save("short", input())).toEqual({ kind: "denied" });
  expect(await fixture({ kind: null }).terms.save(token, input())).toEqual({
    kind: "denied",
  });
  expect(await fixture({ kind: "member" }).terms.save(token, input())).toEqual({
    kind: "denied",
  });
  expect(
    await fixture({ role: "reviewer" }).terms.save(token, input()),
  ).toEqual({
    kind: "denied",
  });
  expect(await fixture({ student: false }).terms.save(token, input())).toEqual({
    kind: "denied",
  });
  expect(
    await fixture({ fail: new Error("lost") }).terms.save(token, input()),
  ).toEqual({ kind: "unavailable" });
  expect(
    await fixture({
      fail: new PracticeLifetimeFailure("unavailable"),
    }).terms.save(token, input()),
  ).toEqual({ kind: "unavailable" });
  expect(f.query).not.toHaveBeenCalled();
});

it("TERMS316-06 a student reads only their own terms; an administrator reads one student's", async () => {
  expect(
    await fixture({ kind: "member", current: saved }).terms.own(token),
  ).toEqual({
    kind: "ready",
    value: { ...saved, balances: null },
  });
  expect(await fixture({ kind: "member" }).terms.own(token)).toEqual({
    kind: "ready",
    value: null,
  });
  expect(await fixture().terms.own(token)).toEqual({ kind: "denied" });
  expect(await fixture({ current: saved }).terms.forStudent(token, id)).toEqual(
    {
      kind: "ready",
      value: { ...saved, balances: null },
    },
  );
  expect(await fixture().terms.forStudent(token, "nope")).toEqual({
    kind: "invalid",
  });
  expect(await fixture({ kind: "member" }).terms.forStudent(token, id)).toEqual(
    {
      kind: "denied",
    },
  );
});

it("LIMITS823-01/02 the store saves the student's session length and practice limit, and refuses values out of bounds", async () => {
  const f = fixture();
  expect(
    await f.terms.save(
      token,
      input({ sessionMinutes: 45, practiceExchanges: 3 }),
    ),
  ).toEqual({ kind: "ready", value: { version: 1 } });
  const insert = f.query.mock.calls.find(([sql]) =>
    String(sql).startsWith("INSERT INTO coaching_terms"),
  )!;
  expect(String(insert[0])).toContain("session_minutes,practice_exchanges");
  expect((insert[1] as unknown[]).slice(9, 12)).toEqual([200, 45, 3]);
  for (const wrong of [
    { sessionMinutes: 14 },
    { sessionMinutes: 61 },
    { sessionMinutes: 45.5 },
    { practiceExchanges: 0 },
    { practiceExchanges: 51 },
  ])
    expect(
      await f.terms.save(token, input(wrong)),
      JSON.stringify(wrong),
    ).toEqual({
      kind: "invalid",
    });
});

it("TERMS316-01/06 show the terms read-only to the student and with a prefilled form to an administrator", () => {
  const member = text(memberTermsSection(saved));
  for (const shown of [
    "Your coaching terms",
    "Price CAD 1,200.00",
    "Coaching period December 1, 2026 to May 31, 2027",
    "Renewal date June 1, 2027",
    "Expert review time 120 minutes",
    "Coaching sessions 6",
    "AI requests 200",
    "Your coaching price covers these allowances.",
    "There are no cancellation or refund rules. To ask about changes, contact info@deepnative.io.",
  ])
    expect(member).toContain(shown);
  expect(memberTermsSection(saved)).not.toContain("<form");
  expect(text(memberTermsSection(null))).toContain(
    "Your administrator hasn't set your coaching terms yet.",
  );
  const admin = adminTermsSection(saved, "/operator/coaching/x/terms", "<i>");
  expect(text(admin)).toContain("Current terms, version 1:");
  expect(admin).toContain(
    '<form method="post" action="/operator/coaching/x/terms"><i>',
  );
  expect(admin).toContain(
    'name="price" inputmode="decimal" value="1200.00" required',
  );
  expect(admin).toContain(
    'name="aiRequests" type="number" min="0" max="1000000" step="1" value="200" required',
  );
  // LIMITS823-01/02/03: both people see the two #823 values; the form starts
  // from the saved or standard ones and explains the bounds.
  expect(member).toContain("Session length 60 minutes");
  expect(member).toContain("Practice conversation limit 15 exchanges");
  expect(member).toContain(
    "a change applies to new holds and new conversations only.",
  );
  const own = { ...saved, sessionMinutes: 45, practiceExchanges: 1 };
  expect(text(memberTermsSection(own))).toContain(
    "Session length 45 minutes Practice conversation limit 1 exchange ",
  );
  const set = adminTermsSection(own, "/a", "");
  expect(set).toContain(
    'name="sessionMinutes" type="number" min="15" max="60" step="1" value="45" required',
  );
  expect(set).toContain(
    'name="practiceExchanges" type="number" min="1" max="50" step="1" value="1" required',
  );
  expect(text(set)).toContain(
    "Session length is 15 to 60 minutes, because an expert's time slot is one hour. A practice conversation can have 1 to 50 exchanges. New values apply to new session holds and new practice conversations only.",
  );
  const empty = adminTermsSection(null, "/a", "");
  expect(empty).toContain(
    'name="sessionMinutes" type="number" min="15" max="60" step="1" value="60" required',
  );
  expect(empty).toContain(
    'name="practiceExchanges" type="number" min="1" max="50" step="1" value="15" required',
  );
  expect(text(empty)).toContain("No coaching terms are set for this student.");
  expect(empty).toContain('name="price" inputmode="decimal" value="" required');
});

const overview = {
  ownerId: id,
  month: "2026-10",
  today: "2026-10",
  rates: [],
  rate: null,
  rateVersion: 0,
  entry: null,
  months: [],
  overrides: [],
  period: { key: "2026-10", start: "2026-10-01", end: "2026-10-31", days: 31 },
  periods: [],
  date: "2026-10-20",
  billing: { schedules: [], version: 0, nextStart: null },
  // #902/#904: no started periods and no billing item set.
  years: [],
  periodGroups: [],
  year: 2026,
  current: null,
  billingItem: { item: "Coaching services", revision: 0 },
  sample: true,
};
function routes(
  terms?: Partial<CoachingTermsStore>,
  extra: Record<string, unknown> = {},
) {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((_req, res, next) => {
    res.locals.token = token;
    next();
  });
  const invoices = {
    coachingDashboard: vi.fn().mockResolvedValue({
      kind: "ready",
      value: {
        month: "2026-10",
        today: "2026-10",
        contractors: [],
        summary: {
          submittedMinutes: 0,
          contractorsSubmitted: 0,
          awaitingReview: 0,
          oldestWaitingDays: null,
          invoicedCents: 0,
          invoicesNotSent: 0,
          outstandingCents: 0,
        },
      },
    }),
    adminOverview: vi.fn().mockResolvedValue({
      kind: "ready",
      value: { members: [], coachingPending: [] },
    }),
    coachingOverview: vi
      .fn()
      .mockResolvedValue({ kind: "ready", value: overview }),
    // #921: the student's billing details on their admin page.
    studentBilling: vi.fn().mockResolvedValue({ kind: "ready", value: null }),
    // #318: the terms-invoice section reads the current version and recipient.
    coachingTermsInvoice: vi.fn().mockResolvedValue({
      kind: "ready",
      value: { terms: null, recipient: null, invoiceId: null, earlier: [] },
    }),
    ...extra,
  };
  mountCoachingRoutes(app, invoices as unknown as SimpleInvoiceStore, {
    origin,
    secret,
    billingProfiles: {
      read: vi.fn().mockResolvedValue({ kind: "ready", value: null }),
      // #796: a new month starts from the saved or registered recipient.
      suggest: vi.fn().mockResolvedValue({
        kind: "ready",
        value: { name: "", email: "", company: null, revision: 0 },
      }),
    } as never,
    coachingTerms: terms as CoachingTermsStore | undefined,
  });
  return {
    raw: (use: Parameters<typeof withLoopback<request.Response>>[1]) =>
      withLoopback(app, use),
    get: (path: string) => withLoopback(app, (s) => request(s).get(path)),
    post: (fields: Record<string, string>) =>
      withLoopback(app, (s) =>
        request(s)
          .post(`/operator/coaching/${id}/terms`)
          .set("Origin", origin)
          .type("form")
          .send({
            csrf: csrf(token, secret),
            operationId: key,
            revision: "0",
            ...form,
            ...fields,
          }),
      ),
  };
}

it("TERMS316-01/05/06 routes show the sections, save through the store and map every refusal", async () => {
  const store = {
    own: vi.fn().mockResolvedValue({ kind: "ready", value: saved }),
    forStudent: vi.fn().mockResolvedValue({ kind: "ready", value: null }),
    save: vi.fn().mockResolvedValue({ kind: "ready", value: { version: 1 } }),
  };
  const r = routes(store);
  expect(text((await r.get("/account/coaching")).text)).toContain(
    "Price CAD 1,200.00",
  );
  const admin = await r.get(`/operator/coaching/${id}/package`);
  expect(admin.text).toContain(`action="/operator/coaching/${id}/terms"`);
  expect(admin.text).toContain('name="revision" value="0"');
  store.forStudent.mockResolvedValueOnce({ kind: "ready", value: saved });
  expect((await r.get(`/operator/coaching/${id}/package`)).text).toContain(
    'name="revision" value="1"',
  );
  store.own.mockResolvedValueOnce({ kind: "unavailable" });
  expect((await r.get("/account/coaching")).status).toBe(503);
  store.forStudent.mockResolvedValueOnce({ kind: "invalid" });
  expect((await r.get(`/operator/coaching/${id}/package`)).status).toBe(403);
  const ok = await r.post({});
  expect(ok.status).toBe(303);
  expect(ok.headers.location).toBe(`/operator/coaching/${id}/package`);
  expect(store.save).toHaveBeenCalledWith(token, {
    ...values,
    ...standard,
    ownerId: id,
    expectedVersion: 0,
    operationId: key,
  });
  expect((await r.post({ price: "nope" })).status).toBe(422);
  // LIMITS823-02: the refusal names the bounds.
  const bounds = await r.post({ sessionMinutes: "61" });
  expect(bounds.status).toBe(422);
  expect(text(bounds.text)).toContain(
    "The coaching terms were not saved. Check the price, dates and whole-number allowances, and that session length (15 to 60 minutes) and practice-conversation limit (1 to 50 exchanges) are within their bounds.",
  );
  expect((await r.post({ revision: "-1" })).status).toBe(422);
  expect((await r.post({ sponsor: "x" })).status).toBe(403);
  store.save.mockResolvedValueOnce({ kind: "conflict" });
  expect((await r.post({})).status).toBe(409);
  expect(store.save).toHaveBeenCalledTimes(2);
  const off = routes();
  expect((await off.post({})).status).toBe(503);
  expect((await off.get("/account/coaching")).text).not.toContain(
    "Your coaching terms",
  );
});

it("TERMSINV318-07 the terms-invoice section explains each state and only offers the form when it can be issued", () => {
  const terms = {
      id: "22222222-2222-4222-8222-222222222222",
      version: 2,
      priceCents: 120000,
      startsOn: "2026-12-01",
      endsOn: "2027-05-31",
    },
    recipient = {
      name: "Invented <Student>",
      email: "s@example.test",
      company: null,
    },
    hst = {
      label: "HST" as const,
      registration: "713254472RT0001",
      rateBasisPoints: 1300,
    };
  const none = adminTermsInvoiceSection(
    { terms: null, recipient, invoiceId: null, earlier: [] },
    "/a",
    "",
    hst,
    false,
  );
  expect(text(none)).toContain("Set coaching terms first.");
  expect(none).not.toContain("<form");
  const noRecipient = adminTermsInvoiceSection(
    { terms, recipient: null, invoiceId: null, earlier: [] },
    "/a",
    "",
    hst,
    false,
  );
  expect(text(noRecipient)).toContain("hasn't saved a billing recipient yet");
  expect(noRecipient).not.toContain("<form");
  const done = adminTermsInvoiceSection(
    {
      terms,
      recipient,
      invoiceId: "33333333-3333-4333-8333-333333333333",
      earlier: [],
    },
    "/a",
    "",
    hst,
    false,
  );
  expect(done).toContain(
    'href="/operator/invoices/33333333-3333-4333-8333-333333333333"',
  );
  expect(done).not.toContain("<form");
  const ready = adminTermsInvoiceSection(
    { terms, recipient, invoiceId: null, earlier: [] },
    "/a",
    "<x>",
    hst,
    false,
  );
  expect(text(ready)).toContain(
    "Issue an invoice for terms version 2: CAD 1,200.00 plus HST (13%) CAD 156.00, total CAD 1,356.00, to Invented &lt;Student&gt; · s@example.test.",
  );
  expect(ready).toContain('<form method="post" action="/a"><x>');
  // #904 ITEM-05: the line is prefilled, default item first.
  expect(ready).toContain(
    'name="item" maxlength="100" value="Coaching services"',
  );
  expect(ready).toMatch(
    /name="description" maxlength="200" value="[^"]+ · terms version 2"/,
  );
  expect(
    adminTermsInvoiceSection(
      { terms, recipient, invoiceId: null, earlier: [] },
      "/a",
      "",
      hst,
      false,
      "AI <coaching>",
    ),
  ).toContain('name="item" maxlength="100" value="AI &lt;coaching&gt;"');
  expect(ready).not.toContain('name="tax"');
  expect(ready).not.toContain("already invoiced");
  // TERMSINV318-08: an earlier version's live invoice is named above the form.
  const corrected = adminTermsInvoiceSection(
    {
      terms,
      recipient,
      invoiceId: null,
      earlier: [
        {
          version: 1,
          startsOn: "2026-12-01",
          endsOn: "2027-05-31",
          invoiceId: "44444444-4444-4444-8444-444444444444",
        },
      ],
    },
    "/a",
    "",
    hst,
    false,
  );
  expect(text(corrected)).toContain(
    "Terms version 1 covers an overlapping coaching period (December 1, 2026 to May 31, 2027) and is already invoiced: view that invoice. Issue another invoice only if the student owes both. To replace the earlier invoice, void it first.",
  );
  expect(corrected).toContain(
    'href="/operator/invoices/44444444-4444-4444-8444-444444444444"',
  );
  expect(corrected.indexOf("already invoiced")).toBeLessThan(
    corrected.indexOf("<form"),
  );
  const sample = adminTermsInvoiceSection(
    { terms, recipient, invoiceId: null, earlier: [] },
    "/a",
    "",
    undefined,
    true,
  );
  expect(sample).toContain(
    'name="tax" inputmode="decimal" value="0.00" required',
  );
  expect(text(sample)).toContain("SAMPLE · NOT PAYABLE.");
  // A configured service without HST asks for an explicit tax; a company prints.
  const explicit = adminTermsInvoiceSection(
    {
      terms,
      recipient: { ...recipient, company: "Invented Co" },
      invoiceId: null,
      earlier: [],
    },
    "/a",
    "",
    undefined,
    false,
  );
  expect(text(explicit)).toContain(
    "CAD 1,200.00 plus the explicit tax below, to Invented &lt;Student&gt; · Invented Co · s@example.test.",
  );
  expect(explicit).toContain(
    '<label>Explicit tax amount (CAD)<input name="tax" inputmode="decimal"  required>',
  );
  expect(text(explicit)).toContain("Issuing doesn't take payment.");
});

it("TERMSINV318-04 the terms-invoice route checks the form, passes the version and maps every refusal", async () => {
  const termsStore = {
    own: vi.fn().mockResolvedValue({ kind: "ready", value: saved }),
    forStudent: vi.fn().mockResolvedValue({ kind: "ready", value: saved }),
    save: vi.fn(),
  };
  const issue = vi
    .fn()
    .mockResolvedValue({ kind: "ready", value: { invoiceId: key } });
  const read = vi.fn().mockResolvedValue({
    kind: "ready",
    value: { terms: null, recipient: null, invoiceId: null, earlier: [] },
  });
  const send = (r: ReturnType<typeof routes>, fields: Record<string, string>) =>
    r.raw((s) =>
      request(s)
        .post(`/operator/coaching/${id}/terms-invoice`)
        .set("Origin", origin)
        .type("form")
        .send({
          csrf: csrf(token, secret),
          operationId: key,
          revision: "1",
          confirm: "terms-invoice",
          ...fields,
        }),
    );
  // Sample mode: an invented tax is required and passed through.
  const r = routes(termsStore, {
    issueCoachingTerms: issue,
    coachingTermsInvoice: read,
  });
  expect(
    text((await r.get(`/operator/coaching/${id}/package`)).text),
  ).toContain("Set coaching terms first.");
  read.mockResolvedValueOnce({ kind: "invalid" });
  expect((await r.get(`/operator/coaching/${id}/package`)).status).toBe(403);
  read.mockResolvedValueOnce({ kind: "unavailable" });
  expect((await r.get(`/operator/coaching/${id}/package`)).status).toBe(503);
  const ok = await send(r, { tax: "5.00" });
  expect(ok.status).toBe(303);
  expect(ok.headers.location).toBe(`/operator/invoices/${key}`);
  expect(issue).toHaveBeenCalledWith(token, {
    ownerId: id,
    version: 1,
    operationId: key,
    taxCents: 500,
  });
  expect((await send(r, {})).status).toBe(422);
  expect((await send(r, { tax: "x" })).status).toBe(422);
  expect((await send(r, { tax: "1.00", confirm: "issue" })).status).toBe(422);
  expect((await send(r, { tax: "1.00", revision: "0" })).status).toBe(422);
  expect((await send(r, { tax: "1.00", other: "x" })).status).toBe(403);
  issue.mockResolvedValueOnce({ kind: "conflict" });
  expect((await send(r, { tax: "1.00" })).status).toBe(409);
  // Configured HST: a typed tax is refused, and none is passed.
  const hst = routes(termsStore, {
    issueCoachingTerms: issue,
    coachingTermsInvoice: read,
    tax: {
      label: "HST",
      registration: "713254472RT0001",
      rateBasisPoints: 1300,
    },
  });
  expect((await send(hst, { tax: "1.00" })).status).toBe(403);
  issue.mockClear();
  expect((await send(hst, {})).status).toBe(303);
  expect(issue).toHaveBeenCalledWith(token, {
    ownerId: id,
    version: 1,
    operationId: key,
  });
  // #904 ITEM-05: the edited line is passed; a half-sent one is refused.
  issue.mockClear();
  expect(
    (await send(hst, { item: "Mentoring", description: "Winter terms" }))
      .status,
  ).toBe(303);
  expect(issue).toHaveBeenCalledWith(token, {
    ownerId: id,
    version: 1,
    operationId: key,
    line: { item: "Mentoring", description: "Winter terms" },
  });
  issue.mockClear();
  expect((await send(hst, { item: "Mentoring" })).status).toBe(422);
  expect(issue).not.toHaveBeenCalled();
  // Without invoicing configured, nothing can be issued.
  const off = express();
  off.use(express.urlencoded({ extended: false }));
  off.use((_req, res, next) => {
    res.locals.token = token;
    next();
  });
  mountCoachingRoutes(off, undefined, { origin, secret });
  const none = await withLoopback(off, (s) =>
    request(s)
      .post(`/operator/coaching/${id}/terms-invoice`)
      .set("Origin", origin)
      .type("form")
      .send({
        csrf: csrf(token, secret),
        operationId: key,
        revision: "1",
        confirm: "terms-invoice",
        tax: "1.00",
      }),
  );
  expect(none.status).toBe(503);
});

// #317 owner decisions of 9 Nov 2026: renewal is the admin-set date only.
// Nothing renews or charges automatically; staff see whose date is near or past.
const due = [
  {
    ownerId: id,
    displayName: "Ada <Sample>",
    renewsOn: "2026-11-01",
    days: -8,
  },
  { ownerId: key, displayName: null, renewsOn: "2026-11-09", days: 0 },
  { ownerId: id, displayName: "Bo", renewsOn: "2026-11-10", days: 1 },
  { ownerId: key, displayName: "Cy", renewsOn: "2026-12-09", days: 30 },
];

it("RENEW317-01/02 lists renewals due to platform administrators only", async () => {
  const { terms, query } = fixture({ due });
  expect(await terms.renewalsDue(token)).toEqual({ kind: "ready", value: due });
  const sql = String(query.mock.calls.at(-1)![0]);
  expect(sql).toContain("ORDER BY owner_id,version DESC");
  expect(sql).toContain("renews_on<=d.today+30");
  expect(sql).toContain("w.deleting_at IS NULL");
  expect(sql).toContain("p.revoked_at IS NULL");
  expect(await fixture({ kind: "member" }).terms.renewalsDue(token)).toEqual({
    kind: "denied",
  });
  expect(await fixture({ role: "reviewer" }).terms.renewalsDue(token)).toEqual({
    kind: "denied",
  });
  expect(await fixture().terms.renewalsDue("bad")).toEqual({ kind: "denied" });
  expect(
    await fixture({ fail: new Error("down") }).terms.renewalsDue(token),
  ).toEqual({ kind: "unavailable" });
});

it("RENEW317-01/03 shows each renewal's state and that nothing renews automatically", () => {
  const html = renewalsSection(due, "/operator/coaching");
  const shown = text(html);
  for (const line of [
    "Renewals due",
    "Students whose renewal date has passed or is within 30 days.",
    "Nothing renews or charges automatically.",
    "Ada &lt;Sample&gt; · renewal date November 1, 2026 · 8 days overdue",
    "Name needed · renewal date November 9, 2026 · due today",
    "Bo · renewal date November 10, 2026 · due in 1 day",
    "Cy · renewal date December 9, 2026 · due in 30 days",
  ])
    expect(shown).toContain(line);
  expect(html).toContain("Ada &lt;Sample&gt;");
  expect(html).toContain(`href="/operator/coaching/${id}/package"`);
  expect(text(renewalsSection([{ ...due[0]!, days: -1 }], "/o"))).toContain(
    "1 day overdue",
  );
  expect(text(renewalsSection(Array(200).fill(due[0]), "/o"))).toContain(
    "Showing the first 200 students.",
  );
  expect(text(renewalsSection(due, "/o"))).not.toContain("Showing the first");
  expect(text(renewalsSection([], "/o"))).toContain(
    "No renewal dates have passed or fall within the next 30 days.",
  );
  expect(text(memberTermsSection(saved))).toContain(
    "Nothing renews or charges automatically. To renew, contact info@deepnative.io.",
  );
  expect(text(adminTermsSection(saved, "/a", ""))).toContain(
    "Nothing renews or charges automatically. To renew, save new terms with the next renewal date.",
  );
  expect(text(memberTermsSection(null))).not.toContain("To renew");
});

it("RENEW317-01/04 the administration page shows renewals due and maps a failure", async () => {
  const store = {
    renewalsDue: vi.fn().mockResolvedValue({ kind: "ready", value: due }),
  };
  const r = routes(store);
  const page = await r.get("/operator/coaching");
  expect(page.status).toBe(200);
  expect(text(page.text)).toContain("Bo · renewal date November 10, 2026");
  expect(store.renewalsDue).toHaveBeenCalledWith(token);
  store.renewalsDue.mockResolvedValueOnce({ kind: "denied" });
  expect((await r.get("/operator/coaching")).status).toBe(403);
  store.renewalsDue.mockResolvedValueOnce({ kind: "invalid" });
  expect((await r.get("/operator/coaching")).status).toBe(403);
  store.renewalsDue.mockResolvedValueOnce({ kind: "unavailable" });
  expect((await r.get("/operator/coaching")).status).toBe(503);
  const off = await routes().get("/operator/coaching");
  expect(off.status).toBe(200);
  expect(off.text).not.toContain("Renewals due");
});
it("TERMS856-30/31 the coaching-terms invoice form offers payment terms and its POST passes them through", async () => {
  const section = adminTermsInvoiceSection(
    {
      terms: {
        id: "22222222-2222-4222-8222-222222222222",
        version: 2,
        priceCents: 120000,
        startsOn: "2026-12-01",
        endsOn: "2027-05-31",
      },
      recipient: { name: "Invented", email: "s@example.test", company: null },
      invoiceId: null,
      earlier: [],
    },
    "/a",
    "",
    undefined,
    true,
  );
  expect(section).toContain(
    '<label>Payment terms<select name="terms"><option value="due_on_receipt">Due on receipt</option><option value="net_15" selected>Net 15</option><option value="net_30">Net 30</option></select></label>',
  );
  const issue = vi
    .fn()
    .mockResolvedValue({ kind: "ready", value: { invoiceId: key } });
  const r = routes(
    {
      own: vi.fn().mockResolvedValue({ kind: "ready", value: saved }),
      forStudent: vi.fn().mockResolvedValue({ kind: "ready", value: saved }),
      save: vi.fn(),
    },
    { issueCoachingTerms: issue, coachingTermsInvoice: vi.fn() },
  );
  const send = (fields: Record<string, string>) =>
    r.raw((s) =>
      request(s)
        .post(`/operator/coaching/${id}/terms-invoice`)
        .set("Origin", origin)
        .type("form")
        .send({
          csrf: csrf(token, secret),
          operationId: key,
          revision: "1",
          confirm: "terms-invoice",
          tax: "0.00",
          ...fields,
        }),
    );
  expect((await send({ terms: "due_on_receipt" })).status).toBe(303);
  expect(issue).toHaveBeenCalledWith(token, {
    ownerId: id,
    version: 1,
    operationId: key,
    taxCents: 0,
    terms: "due_on_receipt",
  });
  issue.mockClear();
  expect((await send({ terms: "net_45" })).status).toBe(422);
  expect(issue).not.toHaveBeenCalled();
});

it("ARCH881-02 nothing new is recorded for an archived student", async () => {
  const f = fixture({ archived: true });
  expect(await f.terms.save(token, input())).toEqual({ kind: "conflict" });
  expect(f.query.mock.calls.some(([q]) => q.startsWith("INSERT"))).toBe(false);
});
