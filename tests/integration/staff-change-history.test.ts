import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { accountRoleAdmin } from "../../src/account-role-admin.ts";
import { coachingAgreedChangesStore } from "../../src/coaching-agreed-changes.ts";
import { coachingTermsStore } from "../../src/coaching-terms.ts";
import { administratorEntry } from "../../src/administrator-entry.ts";
import { catalogStore, seedDraftPack } from "../../src/catalog.ts";
import { foundationImportStore } from "../../src/foundation-import.ts";
import { reviewedFoundation } from "../../src/foundation-pack.ts";
import { memberEmailAccess } from "../../src/member-email-access.ts";
import {
  simpleInvoiceStore,
  type InvoiceResult,
} from "../../src/simple-invoice-store.ts";
import {
  changeHistoryBody,
  changeText,
  type ChangeHistory,
} from "../../src/staff-change-history.ts";
import { readInvoiceReconciliation } from "../../src/invoice-reconciliation.ts";
import { hash, migrate, store } from "../../src/store.ts";
import { authorizationStore } from "../support/administrator-fixture.ts";
import { testPool } from "../support/database.ts";
import { openStartedPeriods } from "../support/billing-periods.ts";

const pool = testPool(),
  members = store(pool),
  auth = authorizationStore(pool),
  catalog = catalogStore(pool),
  entry = administratorEntry(pool),
  admin = accountRoleAdmin(pool),
  settings = {
    sample: true,
    issuer: "Invented issuer",
    instructions: "Sample only; do not pay.",
  },
  invoices = simpleInvoiceStore(pool, settings),
  real = simpleInvoiceStore(pool, { ...settings, sample: false }),
  terms = coachingTermsStore(pool),
  agreements = coachingAgreedChangesStore(pool);
let tom: { token: string; id: string; credential: string },
  today: string,
  month: string;

const ready = <T>(result: InvoiceResult<T>): T => {
  if (result.kind !== "ready") throw Error(result.kind);
  return result.value;
};
async function account(name?: string, address?: string) {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const session = await members.session(token, "account");
  if (session.kind !== "active") throw Error("No invented member");
  const id = session.learner.id;
  if (address) {
    let link = "";
    const email = memberEmailAccess(
      pool,
      {
        async send(_address, value) {
          link = value;
        },
      },
      "http://127.0.0.1:3000",
    );
    expect(await email.requestAttach(token, address)).toBe("sent");
    const code = new URL(link).searchParams.get("code")!;
    expect((await email.consume(code, token)).kind).toBe("attached");
  }
  if (name)
    await pool.query("UPDATE learners SET display_name=$2 WHERE id=$1", [
      id,
      name,
    ]);
  return { token, id };
}
async function history(before?: string): Promise<ChangeHistory> {
  const result = await admin.changes(tom.credential, before);
  if (result.kind !== "ready") throw Error(result.kind);
  return result.value;
}
const sentences = async () =>
  (await history()).entries.map((entry) => changeText(entry));
/** #873 HISTORY-02: an invoice's number, linked to its administrator page. */
const linked = async (invoiceId: string) => {
  const number = (
    await pool.query<{ number: string }>(
      "SELECT document->>'number' AS number FROM simple_invoices WHERE id=$1",
      [invoiceId],
    )
  ).rows[0]!.number;
  return `<a href="/operator/invoices/${invoiceId}">${number}</a>`;
};
const proposal = (
  ownerId: string,
  cadence: "one_time" | "monthly" = "one_time",
) => ({
  ownerId,
  operationId: randomUUID(),
  courses: [{ id: "FND-001", version: 2, amountCents: 1000 }],
  cadence,
  startsOn: today,
  taxCents: 0,
});
async function acceptedInvoice(
  ownerToken: string,
  ownerId: string,
  store = invoices,
  cadence: "one_time" | "monthly" = "one_time",
) {
  const plan = ready(
    await store.propose(tom.credential, proposal(ownerId, cadence)),
  );
  const { invoiceId } = ready(
    await store.accept(ownerToken, {
      planId: plan.planId,
      expectedRevision: 1,
      operationId: randomUUID(),
      name: "Invented recipient",
      email: "invented-recipient@example.invalid",
      company: "Invented Co",
    }),
  );
  return { planId: plan.planId, invoiceId };
}
async function coachingInvoice(ownerToken: string, ownerId: string) {
  const rate = ready(
    await invoices.setCoachingRate(tom.credential, {
      ownerId,
      effectiveMonth: month.slice(0, 7),
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  const saved = ready(
    await invoices.saveCoaching(ownerToken, {
      month,
      minutes: 90,
      expectedRevision: 0,
      operationId: randomUUID(),
      name: "Invented recipient",
      email: "invented-recipient@example.invalid",
      company: "Invented Co",
    }),
  );
  const submitted = ready(
    await invoices.submitCoaching(ownerToken, {
      month,
      rateId: rate.rateId,
      sample: settings.sample,
      expectedRevision: saved.revision,
      operationId: randomUUID(),
    }),
  );
  return submitted.revision;
}

beforeAll(async () => {
  await migrate(pool);
  // A lane shares one database; an earlier file may already have imported it.
  await pool.query("TRUNCATE content_versions CASCADE");
  await openStartedPeriods(pool);
  await seedDraftPack(pool);
  const token = randomBytes(32).toString("hex");
  const editor = randomBytes(32).toString("hex"),
    reviewer = randomBytes(32).toString("hex"),
    expiry = new Date(Date.now() + 3_600_000);
  await auth.provisionStaff(editor, "editor", expiry);
  await auth.provisionStaff(reviewer, "reviewer", expiry);
  expect(await foundationImportStore(pool).import(editor)).toBe("imported");
  for (const item of await reviewedFoundation()) {
    expect(await catalog.submit(editor, item.id, item.version)).toBe(true);
    expect(await catalog.approve(reviewer, item.id, item.version, true)).toBe(
      true,
    );
    expect(await catalog.publish(editor, item.id, item.version)).toBe(true);
  }
  await members.create(token, { background: "explorer", goal: "everyday" });
  const session = await members.session(token, "account");
  if (session.kind !== "active") throw Error("No invented administrator");
  let link = "";
  const email = memberEmailAccess(
    pool,
    {
      async send(_address, value) {
        link = value;
      },
    },
    "http://127.0.0.1:3000",
  );
  expect(await email.requestAttach(token, "tom@deepnative.io")).toBe("sent");
  expect(
    (await email.consume(new URL(link).searchParams.get("code")!, token)).kind,
  ).toBe("attached");
  await pool.query("UPDATE learners SET display_name=$2 WHERE id=$1", [
    session.learner.id,
    "Invented Tom",
  ]);
  const entered = await entry.enter(token);
  if (entered.kind !== "ready" || !entered.credential)
    throw Error("No administrator session");
  tom = { token, id: session.learner.id, credential: entered.credential };
  const now = (
    await pool.query<{ day: string; month: string }>(
      `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,
              to_char(('2026-11-01'::date+14*((toronto_today()-'2026-11-01'::date)/14))-14,'YYYY-MM-DD') AS month`,
    )
  ).rows[0]!;
  today = now.day;
  // #902: a student with no setting reports per company-wide two weeks;
  // the previous period has ended.
  month = now.month;
});
beforeEach(() =>
  pool.query(
    "TRUNCATE account_role_events, billing_change_events, student_account_events",
  ),
);
// Integration files share a lane's database: leave only the seeded owner roles.
afterAll(async () => {
  await pool.query("DELETE FROM account_roles WHERE NOT email_hash=ANY($1)", [
    ["shi@deepnative.io", "tom@deepnative.io"].map(hash),
  ]);
  await pool.end();
});

it("CHANGELOG-01 says nothing is recorded when nothing changed", async () => {
  const value = await history();
  expect(value).toEqual({ entries: [], older: null });
  expect(changeHistoryBody(value, true)).toContain("No changes are recorded.");
});

it("CHANGELOG-02 lists role and coach changes with who, whom and when, newest first", async () => {
  const coach = await account("Invented Coach", "coach-02@example.test"),
    ada = await account("Invented Ada");
  const coachHash = hash("coach-02@example.test");
  // New learners start with the default coaches; start this learner from none.
  await admin.setCoaches(tom.credential, { learnerId: ada.id, coaches: [] });
  await pool.query("TRUNCATE account_role_events");
  expect(
    await admin.grant(tom.credential, {
      email: "coach-02@example.test",
      roles: ["coach"],
    }),
  ).toEqual({ kind: "ready" });
  expect(
    await admin.setCoaches(tom.credential, {
      learnerId: ada.id,
      coaches: [coachHash],
    }),
  ).toEqual({ kind: "ready" });
  expect(
    await admin.setCoaches(tom.credential, { learnerId: ada.id, coaches: [] }),
  ).toEqual({ kind: "ready" });
  expect(await sentences()).toEqual([
    "Invented Tom removed Invented Coach as a coach for Invented Ada.",
    "Invented Tom made Invented Coach a coach for Invented Ada.",
    "Invented Tom gave Invented Coach the Coach role.",
  ]);
  expect(coach.id).toBeTruthy();
});

it("CHANGELOG-03 logs each assignment a coach loses with their role", async () => {
  await account("Invented Coach Three", "coach-03@example.test");
  const ada = await account("Invented Ada Three"),
    bo = await account("Invented Bo Three"),
    coachHash = hash("coach-03@example.test");
  await admin.grant(tom.credential, {
    email: "coach-03@example.test",
    roles: ["coach"],
  });
  for (const learner of [ada, bo])
    await admin.setCoaches(tom.credential, {
      learnerId: learner.id,
      coaches: [coachHash],
    });
  expect(
    await admin.remove(tom.credential, {
      emailHash: coachHash,
      role: "coach",
    }),
  ).toEqual({ kind: "ready" });
  const now = await sentences();
  expect(now[0]).toBe(
    "Invented Tom removed the Coach role from Invented Coach Three.",
  );
  expect(now.slice(1, 3).sort()).toEqual([
    "Invented Tom removed Invented Coach Three as a coach for Invented Ada Three.",
    "Invented Tom removed Invented Coach Three as a coach for Invented Bo Three.",
  ]);
  expect(
    (
      await pool.query(
        "SELECT 1 FROM coach_assignments WHERE coach_email_hash=$1",
        [coachHash],
      )
    ).rowCount,
  ).toBe(0);
});

it("CHANGELOG-04 logs each staff billing change once, with its amount", async () => {
  const m = await account("Invented Payer");
  const { invoiceId } = await acceptedInvoice(m.token, m.id);
  const open = ready(await invoices.invoice(tom.credential, invoiceId, true));
  ready(
    await invoices.pay(tom.credential, {
      invoiceId,
      expectedRevision: open.revision,
      operationId: randomUUID(),
      amountCents: 400,
      receivedOn: today,
      evidence: "Invented bank reference",
    }),
  );
  const second = await account("Invented Voided");
  const voided = await acceptedInvoice(second.token, second.id);
  ready(
    await invoices.voidInvoice(tom.credential, {
      invoiceId: voided.invoiceId,
      expectedRevision: 1,
      operationId: randomUUID(),
      reason: "Invented private void reason",
    }),
  );
  const third = await account("Invented Hours");
  const revision = await coachingInvoice(third.token, third.id);
  const returned = ready(
    await invoices.returnCoaching(tom.credential, {
      ownerId: third.id,
      month,
      expectedRevision: revision,
      operationId: randomUUID(),
      reason: "Invented private return reason",
    }),
  );
  const saved = ready(
    await invoices.saveCoaching(third.token, {
      month,
      minutes: 60,
      expectedRevision: returned.revision,
      operationId: randomUUID(),
      name: "Invented recipient",
      email: "invented-recipient@example.invalid",
      company: "Invented Co",
    }),
  );
  const rate = (
    await pool.query<{ id: string }>(
      "SELECT id FROM coaching_rates WHERE owner_id=$1",
      [third.id],
    )
  ).rows[0]!.id;
  const resubmitted = ready(
    await invoices.submitCoaching(third.token, {
      month,
      rateId: rate,
      sample: settings.sample,
      expectedRevision: saved.revision,
      operationId: randomUUID(),
    }),
  );
  const coaching = ready(
    await invoices.issueCoaching(tom.credential, {
      ownerId: third.id,
      month,
      expectedRevision: resubmitted.revision,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  );
  expect((await sentences()).reverse()).toEqual([
    "Invented Tom offered Invented Payer a course plan of CAD 10.00.",
    `Invented Tom recorded a payment of CAD 4.00 from Invented Payer for invoice ${await linked(invoiceId)}.`,
    "Invented Tom offered Invented Voided a course plan of CAD 10.00.",
    `Invented Tom voided invoice ${await linked(voided.invoiceId)} of CAD 10.00 for Invented Voided. Reason: Invented private void reason`,
    `Invented Tom set the coaching rate for Invented Hours to CAD 120.00 per hour from ${month.slice(0, 7)}.`,
    `Invented Tom returned the coaching hours for Invented Hours for the period starting ${month}. Reason: Invented private return reason`,
    `Invented Tom issued Invented Hours a coaching invoice ${await linked(coaching.invoiceId)} of CAD 120.00 for the period starting ${month}.`,
  ]);
});

it("CHANGELOG-05 a replay or refusal logs nothing extra, and a failed log write undoes the change", async () => {
  const m = await account("Invented Replay");
  const input = proposal(m.id);
  const planId = ready(await invoices.propose(tom.credential, input)).planId;
  expect(ready(await invoices.propose(tom.credential, input)).planId).toBe(
    planId,
  );
  const { invoiceId } = ready(
    await invoices.accept(m.token, {
      planId,
      expectedRevision: 1,
      operationId: randomUUID(),
      name: "Invented recipient",
      email: "invented-recipient@example.invalid",
      company: "Invented Co",
    }),
  );
  const pay = {
    invoiceId,
    expectedRevision: ready(
      await invoices.invoice(tom.credential, invoiceId, true),
    ).revision,
    operationId: randomUUID(),
    amountCents: 100,
    receivedOn: today,
    evidence: "Invented bank reference",
  };
  ready(await invoices.pay(tom.credential, pay));
  ready(await invoices.pay(tom.credential, pay));
  expect(
    (
      await invoices.pay(tom.credential, {
        ...pay,
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  expect(await sentences()).toHaveLength(2);

  await pool.query(
    "ALTER TABLE billing_change_events ADD CONSTRAINT invented_log_failure CHECK(amount_cents<>4242) NOT VALID",
  );
  try {
    const failed = await invoices.pay(tom.credential, {
      ...pay,
      expectedRevision: pay.expectedRevision + 1,
      operationId: randomUUID(),
      amountCents: 4242,
    });
    expect(failed.kind).not.toBe("ready");
  } finally {
    await pool.query(
      "ALTER TABLE billing_change_events DROP CONSTRAINT invented_log_failure",
    );
  }
  expect(
    (
      await pool.query<{ paid: string }>(
        "SELECT paid_cents::text AS paid FROM simple_invoices WHERE id=$1",
        [invoiceId],
      )
    ).rows[0]!.paid,
  ).toBe("100");
  expect(await sentences()).toHaveLength(2);
});

it("CHANGELOG-06 the scheduled run isn't a staff change, and a student's cancelled plan is theirs (#873)", async () => {
  const m = await account("Invented Monthly");
  const { planId } = await (async () => {
    const offered = ready(
      await invoices.propose(tom.credential, proposal(m.id, "monthly")),
    );
    ready(
      await invoices.accept(m.token, {
        planId: offered.planId,
        expectedRevision: 1,
        operationId: randomUUID(),
        name: "Invented recipient",
        email: "invented-recipient@example.invalid",
        company: "Invented Co",
      }),
    );
    return offered;
  })();
  // Backdate an accepted agreement, as OFFPUR-10 does, so a later cycle is due.
  const row = (
    await pool.query<{ terms: Record<string, unknown>; staff: string }>(
      "SELECT terms,created_by AS staff FROM simple_invoice_plans WHERE id=$1",
      [planId],
    )
  ).rows[0]!;
  const anchor = (
    await pool.query<{ day: string }>(
      "SELECT to_char(date_trunc('month',toronto_today())-interval '1 month','YYYY-MM-DD') AS day",
    )
  ).rows[0]!.day;
  const makeDue = async (owner: string) => {
    const id = randomUUID();
    await pool.query(
      "INSERT INTO simple_invoice_plans(id,owner_id,workspace_id,terms,state,created_by,accepted_at,recipient_name,recipient_email) VALUES($1,$2,$2,$3,'active',$4,clock_timestamp()-interval '1 month','Invented student','invented-student@example.invalid')",
      [
        id,
        owner,
        JSON.stringify({ ...row.terms, startsOn: anchor }),
        row.staff,
      ],
    );
  };
  await pool.query(
    "UPDATE simple_invoice_plans SET state='cancelled',revision=revision+1 WHERE id=$1",
    [planId],
  );
  await makeDue(m.id);
  await pool.query("TRUNCATE billing_change_events");
  // One cycle per run, so a backdated agreement needs running until caught up.
  let created = ready(await invoices.generateScheduled()).created;
  expect(created).toBeGreaterThan(0);
  while (created) created = ready(await invoices.generateScheduled()).created;
  expect(await sentences()).toEqual([]);

  const other = await account("Invented Admin Run");
  await makeDue(other.id);
  ready(await invoices.generateDue(tom.credential));
  const listed = await sentences();
  expect(listed.length).toBeGreaterThan(0);
  for (const line of listed)
    expect(line).toMatch(
      /^Invented Tom issued Invented Admin Run a monthly invoice <a href="\/operator\/invoices\/[0-9a-f-]{36}">SAMPLE-\d{4}<\/a> of CAD 10\.00\.$/,
    );

  const cancelling = await account("Invented Canceller");
  const plan = await acceptedInvoice(cancelling.token, cancelling.id);
  await pool.query("TRUNCATE billing_change_events");
  ready(
    await invoices.cancel(cancelling.token, {
      planId: plan.planId,
      expectedRevision: (
        await pool.query<{ revision: number }>(
          "SELECT revision FROM simple_invoice_plans WHERE id=$1",
          [plan.planId],
        )
      ).rows[0]!.revision,
      operationId: randomUUID(),
    }),
  );
  expect(await sentences()).toEqual([
    "Invented Canceller cancelled their one-time course plan of CAD 10.00.",
  ]);
});

it("CHANGELOG-07 earlier plan offers, payments and voids carry over when the log is created", async () => {
  const m = await account("Invented Earlier");
  const paid = await acceptedInvoice(m.token, m.id);
  ready(
    await invoices.pay(tom.credential, {
      invoiceId: paid.invoiceId,
      expectedRevision: ready(
        await invoices.invoice(tom.credential, paid.invoiceId, true),
      ).revision,
      operationId: randomUUID(),
      amountCents: 500,
      receivedOn: today,
      evidence: "Invented bank reference",
    }),
  );
  const v = await account("Invented Earlier Void");
  const voided = await acceptedInvoice(v.token, v.id);
  ready(
    await invoices.voidInvoice(tom.credential, {
      invoiceId: voided.invoiceId,
      expectedRevision: 1,
      operationId: randomUUID(),
      reason: "Invented private void reason",
    }),
  );
  await pool.query("TRUNCATE billing_change_events");
  await pool.query("DROP TABLE billing_change_events CASCADE");
  await pool.query(
    "DROP TRIGGER account_role_events_append_only ON account_role_events",
  );
  await pool.query("DROP INDEX account_role_events_time");
  await pool.query("DELETE FROM schema_migrations WHERE version=102");
  await migrate(pool);
  const carried = await sentences();
  for (const line of [
    "Invented Tom offered Invented Earlier a course plan.",
    "Invented Tom recorded a payment of CAD 5.00 from Invented Earlier.",
    "Invented Tom voided an invoice of CAD 10.00 for Invented Earlier Void.",
  ])
    expect(carried).toContain(line);
  await migrate(pool);
  expect(
    (await sentences()).filter((line) => line === carried[0]),
  ).toHaveLength(1);
});

it("CHANGELOG-08 entries can't be edited or deleted", async () => {
  const m = await account("Invented Fixed");
  ready(await invoices.propose(tom.credential, proposal(m.id)));
  await admin.grant(tom.credential, {
    email: "someone-08@example.test",
    roles: ["coach"],
  });
  for (const table of ["billing_change_events", "account_role_events"]) {
    await expect(
      pool.query(`UPDATE ${table} SET actor_id=$1`, [randomUUID()]),
    ).rejects.toThrow("append-only");
    await expect(pool.query(`DELETE FROM ${table}`)).rejects.toThrow(
      "append-only",
    );
  }
  expect(await sentences()).toHaveLength(2);
});

it("CHANGELOG-09 entries outlive a deleted member and a former administrator without their names", async () => {
  const gone = await account("Invented Gone Member");
  ready(await invoices.propose(tom.credential, proposal(gone.id)));
  await pool.query("DELETE FROM simple_invoice_plans WHERE owner_id=$1", [
    gone.id,
  ]);
  await pool.query("DELETE FROM workspaces WHERE owner_principal_id=$1", [
    gone.id,
  ]);
  await pool.query("DELETE FROM learners WHERE id=$1", [gone.id]);
  await pool.query(
    "INSERT INTO billing_change_events(actor_id,action,member_id,amount_cents) VALUES($1,'plan_offered',$2,100)",
    [randomUUID(), tom.id],
  );
  const lines = await sentences();
  expect(lines).toEqual([
    "A former administrator offered Invented Tom a course plan of CAD 1.00.",
    "Invented Tom offered a deleted account a course plan of CAD 10.00.",
  ]);
  expect(lines.join()).not.toContain("Invented Gone Member");
});

it("CHANGELOG-13 a current administrator with no member profile isn't called a former administrator", async () => {
  // As in the local preview: a local credential bound to a member principal
  // that has no learner profile, so there is no name to show.
  const staff = randomUUID(),
    owner = randomUUID(),
    session = randomBytes(32).toString("hex"),
    expires = new Date(Date.now() + 3_600_000);
  await pool.query(
    "INSERT INTO principals(id,token_hash,kind,expires_at) VALUES($1,$2,'staff',$4),($3,$5,'member',$4)",
    [staff, hash(randomBytes(32).toString("hex")), owner, expires, session],
  );
  await pool.query(
    "INSERT INTO staff_profiles(principal_id,role) VALUES($1,'platform_admin')",
    [staff],
  );
  await pool.query(
    "INSERT INTO administrator_sessions(staff_id,member_id,member_token_hash,expires_at) VALUES($1,$2,$3,$4)",
    [staff, owner, session, expires],
  );
  await pool.query(
    "INSERT INTO billing_change_events(actor_id,action,member_id,amount_cents) VALUES($1,'plan_offered',$2,100)",
    [staff, tom.id],
  );
  expect(await sentences()).toEqual([
    "An administrator with no name set offered Invented Tom a course plan of CAD 1.00.",
  ]);
  // CHANGELOG-09 still holds once that member account is gone.
  await pool.query("DELETE FROM workspaces WHERE owner_principal_id=$1", [
    owner,
  ]);
  await pool.query("DELETE FROM principals WHERE id=$1", [owner]);
  expect(await sentences()).toEqual([
    "A former administrator offered Invented Tom a course plan of CAD 1.00.",
  ]);
});

it("CHANGELOG-10 shows no email, fingerprint or credential", async () => {
  const address = "private-10@example.test";
  await account("Invented Holder", address);
  await admin.grant(tom.credential, { email: address, roles: ["coach"] });
  await admin.grant(tom.credential, {
    email: "nobody-10@example.test",
    roles: ["coach"],
  });
  const m = await account("Invented Ten");
  const voided = await acceptedInvoice(m.token, m.id);
  ready(
    await invoices.voidInvoice(tom.credential, {
      invoiceId: voided.invoiceId,
      expectedRevision: 1,
      operationId: randomUUID(),
      reason: "Invented private void reason",
    }),
  );
  const value = await history();
  const html = changeHistoryBody(value, true);
  expect(html).toContain(
    "gave an email not linked to an account the Coach role",
  );
  for (const secret of [
    address,
    hash(address),
    "nobody-10@example.test",
    hash("nobody-10@example.test"),
    "invented-recipient@example.invalid",
    tom.credential,
    tom.token,
    tom.id,
    m.id,
  ]) {
    expect(html).not.toContain(secret);
    expect(JSON.stringify(value)).not.toContain(secret);
  }
});

it("CHANGELOG-11 paging neither repeats nor skips and refuses a bad link", async () => {
  // All at one instant in each source, so only the tie-break keeps them apart.
  await pool.query(
    `INSERT INTO billing_change_events(actor_id,action,member_id,amount_cents,occurred_at)
     SELECT $1,'payment_recorded',$2,n,'2026-11-01 12:00:00.123456+00' FROM generate_series(1,40) n`,
    [randomUUID(), tom.id],
  );
  await pool.query(
    `INSERT INTO account_role_events(actor_id,action,email_hash,role,occurred_at)
     SELECT $1,'granted',$2,'coach','2026-11-01 12:00:00.123456+00' FROM generate_series(1,25)`,
    [randomUUID(), hash("paging@example.test")],
  );
  const seen: string[] = [];
  let before: string | undefined,
    pages = 0;
  do {
    const value = await history(before);
    pages++;
    for (const item of value.entries)
      seen.push(`${item.source}:${item.amountCents}`);
    before = value.older ?? undefined;
    if (before) expect(value.entries).toHaveLength(30);
  } while (before);
  expect(pages).toBe(3);
  expect(seen).toHaveLength(65);
  expect(seen.slice(0, 25)).toEqual(Array(25).fill("role:null"));
  expect(new Set(seen.slice(25)).size).toBe(40);
  for (const bad of [
    "nope",
    Buffer.from("2026-11-01T12:00:00.123456Z|invoice|1").toString("base64url"),
    Buffer.from("not a date|role|1").toString("base64url"),
  ])
    expect(await admin.changes(tom.credential, bad)).toEqual({
      kind: "invalid",
    });
});

// #873: sends, coaching terms, agreed changes and a cancelled plan are listed,
// an invoice is named and linked, and a required reason is shown.
const coachingTerms = {
  priceCents: 120000,
  startsOn: "2026-12-01",
  endsOn: "2027-05-31",
  renewsOn: "2027-06-01",
  reviewMinutes: 120,
  coachingSessions: 6,
  aiRequests: 200,
};
async function email(store: typeof invoices, invoiceId: string, sent: boolean) {
  const operationId = randomUUID(),
    input = {
      invoiceId,
      expectedRevision: ready(
        await store.invoice(tom.credential, invoiceId, true),
      ).revision,
      operationId,
    };
  expect(ready(await store.claimEmail(tom.credential, input)).send).toBe(true);
  ready(await store.finishEmail(tom.credential, invoiceId, operationId, sent));
  return input;
}

it("HISTORY-01 each listed action adds one entry", async () => {
  const sent = await account("Invented Emailed"),
    unsure = await account("Invented Unsure"),
    sampled = await account("Invented Sampled"),
    student = await account("Invented Termed"),
    leaver = await account("Invented Leaver");
  const realInvoice = await acceptedInvoice(sent.token, sent.id, real),
    unsureInvoice = await acceptedInvoice(unsure.token, unsure.id, real),
    sampleInvoice = await acceptedInvoice(sampled.token, sampled.id);
  const monthly = await acceptedInvoice(
    leaver.token,
    leaver.id,
    invoices,
    "monthly",
  );
  await pool.query("TRUNCATE billing_change_events");
  await email(real, realInvoice.invoiceId, true);
  await email(real, unsureInvoice.invoiceId, false);
  await email(invoices, sampleInvoice.invoiceId, true);
  ready(
    await terms.save(tom.credential, {
      ...coachingTerms,
      ownerId: student.id,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  ready(
    await agreements.record(tom.credential, {
      ownerId: student.id,
      kind: "early_release",
      agreed: "Invented end on 31 March",
      reason: "Invented new job",
      operationId: randomUUID(),
    }),
  );
  ready(
    await invoices.cancel(leaver.token, {
      planId: monthly.planId,
      expectedRevision: (
        await pool.query<{ revision: number }>(
          "SELECT revision FROM simple_invoice_plans WHERE id=$1",
          [monthly.planId],
        )
      ).rows[0]!.revision,
      operationId: randomUUID(),
    }),
  );
  // Every migration re-runs at each start; the new kinds of entry survive it.
  await migrate(pool);
  expect((await sentences()).reverse()).toEqual([
    `Invented Tom emailed invoice ${await linked(realInvoice.invoiceId)} of CAD 10.00 to Invented Emailed.`,
    `Invented Tom tried to email invoice ${await linked(unsureInvoice.invoiceId)} of CAD 10.00 to Invented Unsure; it isn't known whether the email was sent.`,
    `Invented Tom simulated emailing sample invoice ${await linked(sampleInvoice.invoiceId)} of CAD 10.00 to Invented Sampled; no email went out.`,
    "Invented Tom saved new coaching terms for Invented Termed of CAD 1200.00 starting 2026-12-01.",
    "Invented Tom recorded an early release agreed with Invented Termed. Reason: Invented new job",
    "Invented Leaver cancelled their monthly course plan of CAD 10.00.",
  ]);
});

it("HISTORY-02 an entry keeps its invoice number once the invoice is gone, without a link", async () => {
  const m = await account("Invented Removed");
  const { invoiceId } = await acceptedInvoice(m.token, m.id);
  ready(
    await invoices.voidInvoice(tom.credential, {
      invoiceId,
      expectedRevision: 1,
      operationId: randomUUID(),
      reason: "Invented duplicate",
    }),
  );
  const link = await linked(invoiceId),
    number = link.replace(/<[^>]+>/g, "");
  expect((await sentences())[0]).toBe(
    `Invented Tom voided invoice ${link} of CAD 10.00 for Invented Removed. Reason: Invented duplicate`,
  );
  // As when retention removes it; its guards are tested in their own files.
  await pool.query("ALTER TABLE simple_invoices DISABLE TRIGGER USER");
  try {
    await pool.query("DELETE FROM simple_invoices WHERE id=$1", [invoiceId]);
  } finally {
    await pool.query("ALTER TABLE simple_invoices ENABLE TRIGGER USER");
  }
  expect((await sentences())[0]).toBe(
    `Invented Tom voided invoice ${number} of CAD 10.00 for Invented Removed. Reason: Invented duplicate`,
  );
});

it("HISTORY-03 a required reason is shown as written text, not markup", async () => {
  const m = await account("Invented Reasoned");
  ready(
    await agreements.record(tom.credential, {
      ownerId: m.id,
      kind: "refund",
      agreed: "Invented half refund",
      reason: '<b>Invented</b> "moved" & left',
      operationId: randomUUID(),
    }),
  );
  const value = await history();
  expect(changeText(value.entries[0]!)).toBe(
    "Invented Tom recorded a refund agreed with Invented Reasoned. Reason: &lt;b&gt;Invented&lt;/b&gt; &quot;moved&quot; &amp; left",
  );
  expect(changeHistoryBody(value, true)).not.toContain("<b>Invented</b>");
});

it("HISTORY-04 a retried form adds one entry", async () => {
  const m = await account("Invented Retry"),
    leaver = await account("Invented Retry Leaver");
  const { invoiceId } = await acceptedInvoice(m.token, m.id, real);
  const monthly = await acceptedInvoice(
    leaver.token,
    leaver.id,
    invoices,
    "monthly",
  );
  await pool.query("TRUNCATE billing_change_events");
  const termsInput = {
    ...coachingTerms,
    ownerId: m.id,
    expectedVersion: 0,
    operationId: randomUUID(),
  };
  const agreedInput = {
    ownerId: m.id,
    kind: "other" as const,
    agreed: "Invented pause",
    reason: "Invented travel",
    operationId: randomUUID(),
  };
  const cancelInput = {
    planId: monthly.planId,
    expectedRevision: (
      await pool.query<{ revision: number }>(
        "SELECT revision FROM simple_invoice_plans WHERE id=$1",
        [monthly.planId],
      )
    ).rows[0]!.revision,
    operationId: randomUUID(),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    ready(await terms.save(tom.credential, termsInput));
    ready(await agreements.record(tom.credential, agreedInput));
    ready(await invoices.cancel(leaver.token, cancelInput));
  }
  const sent = await email(real, invoiceId, true);
  // The retried send is answered from its first result and sends nothing.
  expect(ready(await real.claimEmail(tom.credential, sent)).send).toBe(false);
  expect(
    (await real.finishEmail(tom.credential, invoiceId, sent.operationId, true))
      .kind,
  ).toBe("conflict");
  expect((await sentences()).reverse()).toEqual([
    "Invented Tom saved new coaching terms for Invented Retry of CAD 1200.00 starting 2026-12-01.",
    "Invented Tom recorded a change agreed with Invented Retry. Reason: Invented travel",
    "Invented Retry Leaver cancelled their monthly course plan of CAD 10.00.",
    `Invented Tom emailed invoice ${await linked(invoiceId)} of CAD 10.00 to Invented Retry.`,
  ]);
});

// #869: an administrator withdraws a proposal or cancels a monthly agreement.
const planRevision = async (planId: string) =>
  (
    await pool.query<{ revision: number }>(
      "SELECT revision FROM simple_invoice_plans WHERE id=$1",
      [planId],
    )
  ).rows[0]!.revision;

it("PLANADMIN-01/02 a withdrawn proposal can't be accepted, and the student sees why", async () => {
  const m = await account("Invented Withdrawn");
  const { planId } = ready(
    await invoices.propose(tom.credential, proposal(m.id)),
  );
  const input = {
    planId,
    expectedRevision: 1,
    operationId: randomUUID(),
    reason: "Invented: wrong amount",
  };
  expect(ready(await invoices.endPlan(tom.credential, input))).toEqual({
    ownerId: m.id,
    state: "withdrawn",
  });
  // The retried form is answered from its first result.
  expect(ready(await invoices.endPlan(tom.credential, input)).state).toBe(
    "withdrawn",
  );
  expect(
    (
      await invoices.accept(m.token, {
        planId,
        expectedRevision: await planRevision(planId),
        operationId: randomUUID(),
        name: "Invented recipient",
        email: "invented-recipient@example.invalid",
      })
    ).kind,
  ).toBe("conflict");
  expect(
    (
      await invoices.cancel(m.token, {
        planId,
        expectedRevision: await planRevision(planId),
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  const own = ready(await invoices.overview(m.token)).plans.find(
    (p) => p.id === planId,
  )!;
  expect(own).toMatchObject({
    state: "withdrawn",
    endReason: "Invented: wrong amount",
  });
  expect(
    ready(await invoices.adminOverview(tom.credential, m.id)).openPlans,
  ).toEqual([]);
  // A student can't end it, and it can't be ended twice.
  expect(
    (await invoices.endPlan(m.token, { ...input, operationId: randomUUID() }))
      .kind,
  ).toBe("denied");
  expect(
    (
      await invoices.endPlan(tom.credential, {
        ...input,
        expectedRevision: await planRevision(planId),
        operationId: randomUUID(),
      })
    ).kind,
  ).toBe("conflict");
  await expect(
    pool.query("UPDATE simple_invoice_plans SET state='offered' WHERE id=$1", [
      planId,
    ]),
  ).rejects.toThrow("Billing cannot resume without new consent");
  await expect(
    pool.query(
      "UPDATE simple_invoice_plans SET end_reason='Rewritten' WHERE id=$1",
      [planId],
    ),
  ).rejects.toThrow("How a plan ended is immutable");
});

it("PLANADMIN-03/04/05 a cancelled monthly agreement issues nothing more, keeps its invoices, and both actions are in history", async () => {
  const m = await account("Invented Agreement");
  const { planId, invoiceId } = await acceptedInvoice(
    m.token,
    m.id,
    invoices,
    "monthly",
  );
  const before = (
    await pool.query("SELECT * FROM simple_invoices WHERE id=$1", [invoiceId])
  ).rows[0];
  expect(
    ready(await invoices.adminOverview(tom.credential, m.id)).openPlans,
  ).toMatchObject([{ id: planId, state: "active", cadence: "monthly" }]);
  // A one-time plan that was accepted has nothing left to cancel.
  const once = await account("Invented Once");
  const oneTime = await acceptedInvoice(once.token, once.id);
  expect(
    (
      await invoices.endPlan(tom.credential, {
        planId: oneTime.planId,
        expectedRevision: await planRevision(oneTime.planId),
        operationId: randomUUID(),
        reason: "Invented",
      })
    ).kind,
  ).toBe("conflict");
  const withdrawn = ready(
    await invoices.propose(tom.credential, proposal(m.id)),
  ).planId;
  await pool.query("TRUNCATE billing_change_events");
  ready(
    await invoices.endPlan(tom.credential, {
      planId: withdrawn,
      expectedRevision: 1,
      operationId: randomUUID(),
      reason: "Invented: duplicate offer",
    }),
  );
  ready(
    await invoices.endPlan(tom.credential, {
      planId,
      expectedRevision: await planRevision(planId),
      operationId: randomUUID(),
      reason: "Invented: course ended",
    }),
  );
  // Backdate the agreement so a later cycle would be due if it were active.
  await pool.query(
    "ALTER TABLE simple_invoice_plans DISABLE TRIGGER simple_invoice_terms_immutable",
  );
  try {
    await pool.query(
      "UPDATE simple_invoice_plans SET terms=jsonb_set(terms,'{startsOn}',to_jsonb(to_char(clock_timestamp()-interval '3 months','YYYY-MM-DD'))) WHERE id=$1",
      [planId],
    );
  } finally {
    await pool.query(
      "ALTER TABLE simple_invoice_plans ENABLE TRIGGER simple_invoice_terms_immutable",
    );
  }
  ready(await invoices.generateDue(tom.credential));
  expect(
    (
      await pool.query("SELECT id FROM simple_invoices WHERE plan_id=$1", [
        planId,
      ])
    ).rows,
  ).toEqual([{ id: invoiceId }]);
  expect(
    (await pool.query("SELECT * FROM simple_invoices WHERE id=$1", [invoiceId]))
      .rows[0],
  ).toEqual(before);
  const own = ready(await invoices.overview(m.token)).plans.find(
    (p) => p.id === planId,
  )!;
  expect(own).toMatchObject({
    state: "cancelled",
    endReason: "Invented: course ended",
  });
  // Other students' agreements from earlier tests may come due in that run.
  expect(
    (await sentences())
      .filter((line) => line.includes("Invented Agreement"))
      .reverse(),
  ).toEqual([
    "Invented Tom withdrew a course proposal of CAD 10.00 for Invented Agreement. Reason: Invented: duplicate offer",
    "Invented Tom cancelled the monthly course agreement of CAD 10.00 for Invented Agreement from its next invoice. Reason: Invented: course ended",
  ]);
});

// #859: an administrator reverses a staff-recorded payment made by mistake.
async function recordPayment(invoiceId: string, amountCents: number) {
  ready(
    await invoices.pay(tom.credential, {
      invoiceId,
      expectedRevision: ready(
        await invoices.invoice(tom.credential, invoiceId, true),
      ).revision,
      operationId: randomUUID(),
      amountCents,
      receivedOn: today,
      evidence: "Invented bank reference",
    }),
  );
  const payments = ready(
    await invoices.invoice(tom.credential, invoiceId, true),
  ).payments!;
  return payments.at(-1)!.id!;
}
const reverseInput = async (
  invoiceId: string,
  paymentId: string,
  reason = "Invented: recorded on the wrong invoice",
) => ({
  invoiceId,
  paymentId,
  expectedRevision: ready(
    await invoices.invoice(tom.credential, invoiceId, true),
  ).revision,
  operationId: randomUUID(),
  reason,
});

it("PAYFIX-01/04 a reversed payment reopens the balance, both entries stay, a retry reverses once, and history names the invoice", async () => {
  const m = await account("Invented Reversed");
  const { invoiceId } = await acceptedInvoice(m.token, m.id);
  const paymentId = await recordPayment(invoiceId, 400);
  await pool.query("TRUNCATE billing_change_events");
  const input = await reverseInput(invoiceId, paymentId);
  ready(await invoices.reversePayment(tom.credential, input));
  ready(await invoices.reversePayment(tom.credential, input));
  expect(
    (
      await invoices.reversePayment(tom.credential, {
        ...(await reverseInput(invoiceId, paymentId)),
      })
    ).kind,
  ).toBe("conflict");
  const staff = ready(await invoices.invoice(tom.credential, invoiceId, true));
  expect(staff.paidCents).toBe(0);
  expect(staff.payments).toMatchObject([
    {
      id: paymentId,
      kind: "receipt",
      amountCents: 400,
      reverseReason: "Invented: recorded on the wrong invoice",
    },
  ]);
  expect(staff.payments![0]!.reversedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // The student sees the reversal, never the reason.
  const own = ready(await invoices.invoice(m.token, invoiceId));
  expect(own.payments![0]!.reversedOn).toBe(staff.payments![0]!.reversedOn);
  expect(own.payments![0]!.reverseReason).toBeNull();
  // The balance is due again: the full amount can be recorded now.
  await recordPayment(invoiceId, 1000);
  expect(
    ready(await invoices.invoice(tom.credential, invoiceId, true)).paidCents,
  ).toBe(1000);
  expect((await sentences()).reverse()).toEqual([
    `Invented Tom reversed a payment of CAD 4.00 from Invented Reversed on invoice ${await linked(invoiceId)} recorded by mistake; no money moved. Reason: Invented: recorded on the wrong invoice`,
    `Invented Tom recorded a payment of CAD 10.00 from Invented Reversed for invoice ${await linked(invoiceId)}.`,
  ]);
  // A student can't reverse; neither can anyone reverse what was refunded.
  expect(
    (
      await invoices.reversePayment(
        m.token,
        await reverseInput(invoiceId, paymentId),
      )
    ).kind,
  ).toBe("denied");
  await expect(
    pool.query(
      "UPDATE simple_invoice_payment_reversals SET reason='Rewritten' WHERE payment_id=$1",
      [paymentId],
    ),
  ).rejects.toThrow("Payment reversals are immutable");
  await expect(
    pool.query("UPDATE simple_invoices SET paid_cents=0 WHERE id=$1", [
      invoiceId,
    ]),
  ).rejects.toThrow("Recorded invoice totals cannot decrease");
});

it("PAYFIX-01 funds that were refunded can't be reversed, and a signed test receipt can't be reversed", async () => {
  const m = await account("Invented Refunded");
  const { invoiceId } = await acceptedInvoice(m.token, m.id);
  const paymentId = await recordPayment(invoiceId, 1000);
  ready(
    await invoices.refund(tom.credential, {
      invoiceId,
      expectedRevision: ready(
        await invoices.invoice(tom.credential, invoiceId, true),
      ).revision,
      operationId: randomUUID(),
      amountCents: 200,
      refundedOn: today,
      evidence: "Invented refund reference",
    }),
  );
  expect(
    (
      await invoices.reversePayment(
        tom.credential,
        await reverseInput(invoiceId, paymentId),
      )
    ).kind,
  ).toBe("conflict");
  await expect(
    pool.query(
      "INSERT INTO simple_invoice_payment_reversals(payment_id,invoice_id,reason) SELECT id,invoice_id,'x' FROM simple_invoice_payments WHERE invoice_id=$1 AND kind='refund'",
      [invoiceId],
    ),
  ).rejects.toThrow("Only a staff-recorded receipt can be reversed");
});

it("PAYFIX-02 an invoice whose only payment was reversed can be voided and its coaching month returned and invoiced again", async () => {
  const m = await account("Invented Coaching Fix");
  const revision = await coachingInvoice(m.token, m.id);
  const issued = ready(
    await invoices.issueCoaching(tom.credential, {
      ownerId: m.id,
      month,
      expectedRevision: revision,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  );
  const paymentId = await recordPayment(issued.invoiceId, 18000);
  ready(
    await invoices.reversePayment(
      tom.credential,
      await reverseInput(issued.invoiceId, paymentId),
    ),
  );
  ready(
    await invoices.voidInvoice(tom.credential, {
      invoiceId: issued.invoiceId,
      expectedRevision: ready(
        await invoices.invoice(tom.credential, issued.invoiceId, true),
      ).revision,
      operationId: randomUUID(),
      reason: "Invented: wrong hours",
    }),
  );
  const current = (
    await pool.query<{ revision: number }>(
      "SELECT revision FROM coaching_months WHERE owner_id=$1 AND month=$2",
      [m.id, month],
    )
  ).rows[0]!.revision;
  expect(
    (
      await invoices.returnCoaching(tom.credential, {
        ownerId: m.id,
        month,
        expectedRevision: current,
        operationId: randomUUID(),
        reason: "Invented: correct the hours",
      })
    ).kind,
  ).toBe("ready");
});

it("PAYFIX-03 a reversed payment counts as no money received and no refund in reconciliation", async () => {
  const m = await account("Invented Reconciled");
  const { invoiceId } = await acceptedInvoice(m.token, m.id);
  const before = await readInvoiceReconciliation(pool);
  const paymentId = await recordPayment(invoiceId, 600);
  ready(
    await invoices.reversePayment(
      tom.credential,
      await reverseInput(invoiceId, paymentId),
    ),
  );
  const after = await readInvoiceReconciliation(pool);
  for (const index of [0, 1] as const) {
    expect(after.groups[index].receiptCents).toBe(
      before.groups[index].receiptCents,
    );
    expect(after.groups[index].refundCents).toBe(
      before.groups[index].refundCents,
    );
  }
  expect(after.flagged.map((f) => f.id)).not.toContain(invoiceId);
  expect(after.manual.mismatchCents).toBe(before.manual.mismatchCents);
});

// #863 (owner, 30 November 2026): the student sees the due date and Overdue.
it("STUDUE-01..04 the student's invoices and saved periods carry the due date once sent, and overdue once it passed", async () => {
  const m = await account("Invented Due");
  const rate = ready(
    await real.setCoachingRate(tom.credential, {
      ownerId: m.id,
      effectiveMonth: month.slice(0, 7),
      cents: 12000,
      expectedVersion: 0,
      operationId: randomUUID(),
    }),
  );
  const saved = ready(
    await real.saveCoaching(m.token, {
      month,
      minutes: 60,
      expectedRevision: 0,
      operationId: randomUUID(),
      name: "Invented recipient",
      email: "invented-recipient@example.invalid",
      company: "Invented Co",
    }),
  );
  const submitted = ready(
    await real.submitCoaching(m.token, {
      month,
      rateId: rate.rateId,
      sample: false,
      expectedRevision: saved.revision,
      operationId: randomUUID(),
    }),
  );
  const { invoiceId } = ready(
    await real.issueCoaching(tom.credential, {
      ownerId: m.id,
      month,
      expectedRevision: submitted.revision,
      taxCents: 0,
      operationId: randomUUID(),
    }),
  );
  const period = async () =>
    ready(await real.coachingOverview(m.token, month)).months.find(
      (row) => row.month === month,
    )!;
  // STUDUE-04: not sent yet, so no due date and never overdue.
  expect(await period()).toMatchObject({ dueOn: null, overdue: false });
  await pool.query("UPDATE simple_invoices SET delivery='sent' WHERE id=$1", [
    invoiceId,
  ]);
  const dueOn = (
    await pool.query<{ due: string }>(
      "SELECT document->>'dueOn' AS due FROM simple_invoices WHERE id=$1",
      [invoiceId],
    )
  ).rows[0]!.due;
  expect(await period()).toMatchObject({ dueOn, overdue: false });
  // A sent real invoice three days past its due date is overdue.
  const late = randomUUID();
  await pool.query(
    `INSERT INTO simple_invoices(id,owner_id,cycle,document,sample,total_cents,delivery)
     SELECT $2,owner_id,0,jsonb_set(document,'{dueOn}',to_jsonb(to_char(toronto_today()-3,'YYYY-MM-DD'))),false,total_cents,'sent'
       FROM simple_invoices WHERE id=$1`,
    [invoiceId, late],
  );
  const listed = ready(await real.overview(m.token)).invoices;
  expect(listed.find((i) => i.id === late)!.overdueDays).toBe(3);
  expect(listed.find((i) => i.id === invoiceId)!.overdueDays).toBeNull();
});
