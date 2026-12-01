import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { administratorEntry } from "../../src/administrator-entry.ts";
import { coachViewStore } from "../../src/coach-view.ts";
import { memberEmailAccess } from "../../src/member-email-access.ts";
import { migrate, store, hash } from "../../src/store.ts";
import { testPool } from "../support/database.ts";

const pool = testPool(),
  members = store(pool),
  entry = administratorEntry(pool),
  coach = coachViewStore(pool);
beforeAll(() => migrate(pool));
beforeEach(() => pool.query("TRUNCATE principals CASCADE"));
afterAll(() => pool.end());

async function fixture(address = "shi@deepnative.io", verify = true) {
  const token = randomBytes(32).toString("hex");
  await members.create(token, { background: "explorer", goal: "everyday" });
  const session = await members.session(token);
  if (session.kind !== "active") throw Error("No invented member");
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
  if (verify) {
    const code = new URL(link).searchParams.get("code")!;
    expect((await email.consume(code, token)).kind).toBe("attached");
  }
  return { token, id: session.learner.id };
}

it("ROLES-01/06 stores coach and admin for the two owners only; everyone else is a student", async () => {
  // The seeded owner roles. Earlier files in the same integration lane may
  // grant roles to invented addresses, so count only the two owners.
  const seeded = await pool.query<{ role: string; count: number }>(
    `SELECT role,count(*)::integer AS count FROM account_roles
      WHERE email_hash IN (SELECT encode(sha256(convert_to(a,'UTF8')),'hex')
        FROM unnest(ARRAY['shi@deepnative.io','tom@deepnative.io']) AS a)
      GROUP BY role ORDER BY role`,
  );
  expect(seeded.rows).toEqual([
    { role: "admin", count: 2 },
    { role: "coach", count: 2 },
  ]);
  // An unverified owner address grants nothing yet.
  const unverified = await fixture("tom@deepnative.io", false);
  expect(await entry.accountRoles!(unverified.token)).toEqual(["student"]);
  // The verified address is normalized before it is matched.
  const owner = await fixture(" Shi@DeepNative.io ");
  expect(await entry.accountRoles!(owner.token)).toEqual([
    "student",
    "coach",
    "admin",
  ]);
  const learner = await fixture("member@example.test");
  expect(await entry.accountRoles!(learner.token)).toEqual(["student"]);
  expect(await entry.accountRoles!("not-a-token")).toEqual([]);
  expect(await entry.accountRoles!("f".repeat(64))).toEqual([]);

  await pool.query("UPDATE principals SET revoked_at=now() WHERE id=$1", [
    owner.id,
  ]);
  expect(await entry.accountRoles!(owner.token)).toEqual([]);
});

it("ROLES-06 administrator entry follows the stored admin role", async () => {
  const owner = await fixture("shi@deepnative.io");
  const shi = hash("shi@deepnative.io");
  const entered = await entry.enter(owner.token);
  if (entered.kind !== "ready" || !entered.credential) throw Error("No entry");
  expect((await entry.console!(entered.credential)).kind).toBe("ready");
  await pool.query(
    "DELETE FROM account_roles WHERE email_hash=$1 AND role='admin'",
    [shi],
  );
  try {
    expect(await entry.accountRoles!(owner.token)).toEqual([
      "student",
      "coach",
    ]);
    // The open session loses its authority as soon as the role is removed.
    expect((await entry.console!(entered.credential)).kind).toBe("denied");
    expect((await entry.status(owner.token)).kind).toBe("denied");
    expect((await entry.enter(owner.token)).kind).toBe("denied");
  } finally {
    await pool.query(
      "INSERT INTO account_roles(email_hash,role) VALUES($1,'admin') ON CONFLICT DO NOTHING",
      [shi],
    );
  }
  await entry.end(owner.token);
  expect((await entry.enter(owner.token)).kind).toBe("ready");
  // A role row can only name a known role for a well-formed email hash.
  await expect(
    pool.query(
      "INSERT INTO account_roles(email_hash,role) VALUES($1,'owner')",
      [shi],
    ),
  ).rejects.toThrow();
  await expect(
    pool.query(
      "INSERT INTO account_roles(email_hash,role) VALUES('shi@deepnative.io','coach')",
    ),
  ).rejects.toThrow();
});

it("ROLES-03/04 a coach reads each person's saved hours for a month; a student is refused", async () => {
  const owner = await fixture("tom@deepnative.io");
  const learner = await fixture("member@example.test");
  const today = (
    await pool.query<{ month: string }>(
      "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM') AS month",
    )
  ).rows[0]!.month;
  await pool.query(
    "UPDATE learners SET display_name='Invented Ada' WHERE id=$1",
    [learner.id],
  );
  await pool.query(
    `INSERT INTO coaching_months(owner_id,month,minutes,name,email,state,revision,submitted_revision)
     VALUES($1,$2,90,'Invented Ada','member@example.test','submitted',1,1)`,
    [learner.id, today],
  );
  // #684 COACHLINK-02: an unassigned learner is shown to no coach.
  await pool.query("DELETE FROM coach_assignments WHERE learner_id=$1", [
    learner.id,
  ]);
  const unassigned = await coach.summary(owner.token);
  // #862 COACHVIEW-04: still not listed, now the roster lists every assigned
  // student; and a coach is not listed as their own student.
  expect(unassigned.kind === "ready" && unassigned.value.rows).toEqual([]);
  // #696 ROLE-LABEL-03: the summary knows nobody else is assigned to this coach.
  const own = await pool.query<{ count: number }>(
    "SELECT count(*)::integer AS count FROM coach_assignments WHERE coach_email_hash=$1 AND learner_id<>$2",
    [hash("tom@deepnative.io"), owner.id],
  );
  const assignedOn = (
    await pool.query<{ day: string }>(
      "SELECT to_char(clock_timestamp() AT TIME ZONE 'America/Toronto','YYYY-MM-DD') AS day",
    )
  ).rows[0]!.day;
  expect(unassigned.kind === "ready" && unassigned.value.assigned).toBe(
    own.rows[0]!.count,
  );
  await pool.query(
    "INSERT INTO coach_assignments(learner_id,coach_email_hash,assigned_by) VALUES($1,$2,$1)",
    [learner.id, hash("tom@deepnative.io")],
  );
  const ready = await coach.summary(owner.token);
  expect(ready).toEqual({
    kind: "ready",
    value: {
      month: today,
      today,
      assigned: own.rows[0]!.count + 1,
      rows: [
        {
          name: "Invented Ada",
          assignedOn,
          minutes: 90,
          status: "Submitted",
          notes: [],
        },
      ],
    },
  });
  expect(await coach.summary(learner.token)).toEqual({ kind: "denied" });
  expect(await coach.summary(owner.token, "2999-01")).toEqual({
    kind: "invalid",
  });
  const earlier = await coach.summary(owner.token, "2020-01");
  expect(earlier).toEqual({
    kind: "ready",
    value: {
      month: "2020-01",
      today,
      assigned: own.rows[0]!.count + 1,
      // #862 COACHVIEW-02: an assigned student with nothing saved is listed.
      rows: [
        {
          name: "Invented Ada",
          assignedOn,
          minutes: null,
          status: "No hours saved",
          notes: [],
        },
      ],
    },
  });
});

it("#862 COACHVIEW-02/03/04 a coach sees every assigned student and each administrator change with its reason", async () => {
  const owner = await fixture("tom@deepnative.io");
  const ada = await fixture("ada@example.test");
  const twin = await fixture("twin@example.test");
  const other = await fixture("other@example.test");
  const today = (
    await pool.query<{ month: string }>(
      "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM') AS month",
    )
  ).rows[0]!.month;
  // Only Ada and her same-named twin are this coach's students.
  await pool.query("DELETE FROM coach_assignments WHERE coach_email_hash=$1", [
    hash("tom@deepnative.io"),
  ]);
  for (const [learner, at] of [
    [ada, "2026-10-01T12:00:00Z"],
    [twin, "2026-10-20T12:00:00Z"],
  ] as const) {
    await pool.query(
      "UPDATE learners SET display_name='Invented Ada' WHERE id=$1",
      [learner.id],
    );
    await pool.query(
      "INSERT INTO coach_assignments(learner_id,coach_email_hash,assigned_by,assigned_at) VALUES($1,$2,$1,$3)",
      [learner.id, hash("tom@deepnative.io"), at],
    );
  }
  // Ada's hours were returned for changes; the other student's were changed
  // by an administrator but she is not assigned to this coach.
  await pool.query(
    `INSERT INTO coaching_months(owner_id,month,minutes,name,email,state,revision,return_reason)
     VALUES($1,$2,60,'Invented Ada','ada@example.test','draft',2,'Split the two sessions')`,
    [ada.id, today],
  );
  await pool.query(
    `INSERT INTO coaching_months(owner_id,month,minutes,name,email,state,revision,submitted_revision)
     VALUES($1,$2,90,'Invented Other','other@example.test','submitted',1,1)`,
    [other.id, today],
  );
  await pool.query(
    `INSERT INTO coaching_hours_overrides(id,owner_id,month,previous_minutes,minutes,reason,state,revision,actor_id)
     VALUES(gen_random_uuid(),$1,$2,90,60,'Invented other reason','submitted',2,$1)`,
    [other.id, today],
  );
  const ready = await coach.summary(owner.token);
  if (ready.kind !== "ready") throw Error(ready.kind);
  expect(ready.value.assigned).toBe(2);
  expect(ready.value.rows).toEqual([
    {
      name: "Invented Ada",
      assignedOn: "2026-10-01",
      minutes: 60,
      status: "Returned for changes",
      notes: [{ kind: "returned", reason: "Split the two sessions" }],
    },
    {
      name: "Invented Ada",
      assignedOn: "2026-10-20",
      minutes: null,
      status: "No hours saved",
      notes: [],
    },
  ]);
  // Once assigned, the other student's change shows with its latest reason.
  await pool.query(
    "INSERT INTO coach_assignments(learner_id,coach_email_hash,assigned_by,assigned_at) VALUES($1,$2,$1,'2026-10-25T12:00:00Z')",
    [other.id, hash("tom@deepnative.io")],
  );
  await pool.query(
    `INSERT INTO coaching_hours_overrides(id,owner_id,month,previous_minutes,minutes,reason,state,revision,actor_id)
     VALUES(gen_random_uuid(),$1,$2,60,45,'Invented later reason','submitted',3,$1)`,
    [other.id, today],
  );
  const later = await coach.summary(owner.token);
  expect(later.kind === "ready" && later.value.rows.at(-1)).toEqual({
    name: null,
    assignedOn: "2026-10-25",
    minutes: 90,
    status: "Submitted",
    notes: [{ kind: "changed", reason: "Invented later reason" }],
  });
});
