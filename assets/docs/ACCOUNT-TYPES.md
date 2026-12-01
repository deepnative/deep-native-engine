# Account types

Every signed-in account is a **student**. The stored `account_roles` table (migration094, keyed by verified-email hash) can add **coach** and **admin**. It is seeded once for shi@deepnative.io and tom@deepnative.io. A role removed later is not restored when the service restarts. Administrators manage roles on the **Roles** page (`/operator/roles`, [#684](https://github.com/deepnative/deep-native-engine/issues/684)).

| View    | Header link            | Lands on                                     |
| ------- | ---------------------- | -------------------------------------------- |
| Student | Monthly coaching hours | `/learn`                                     |
| Coach   | Coaching               | `/coach`: saved hours and status, no billing |
| Admin   | Administration         | `/admin`: deliberate entry, unchanged        |

An account with more than one role sees **Switch to … view** buttons in the header. The choice is saved in an HttpOnly `dne_view` cookie, checked against the account's roles on every request. Without a saved choice, the highest role applies. Sign-in goes to `/home`, which redirects to the current view's page unless an earlier invoice or program selection is being resumed.

A view only changes what is shown. Switching to the admin view grants nothing until **Enter administration**. Switching away does not end an administrator session. `/coach` checks the coach role on the server. Admin entry and the `authorized_staff_profiles` fence check the admin role, so removing a role also stops a session that is already open. Roles are only read when administrator entry is enabled and the mode is not live. Otherwise everyone sees the student view.

## Roles page and coach assignment (#684)

After **Enter administration**, an administrator opens **Roles** from Administration or the console:

- **Give a role:** type a verified email and tick Coach and/or Admin. Only the email's hash is stored. The role applies as soon as someone signs in with that email, so it can be given before the person signs up. Giving Admin first shows the full typed address and the accounts signed up with it, or says nobody has, and waits for **Give role** ([#870](https://github.com/deepnative/deep-native-engine/issues/870)). The full address is only shown back on that page, never stored.
- **Pending roles:** a role for an email nobody has verified yet is marked **Pending** on Roles. It counts for nothing until someone verifies that email, and it can be removed like any other.
- **Remove a role:** each held role has a Remove button, which first names the person and what they lose, then waits for **Remove role**. Nobody can remove their own admin role, and the last live account holding Admin can't lose it (#870): a pending Admin grant, or an account being deleted, doesn't count. Every change that can lower the number of administrators, including archiving or deleting a student (#881), runs under one database lock and re-checks the acting administrator after it, so two administrators removing each other at once leave one.
- **Set coaches:** on the console's selected learner, the **Coaches** checkboxes pick any coach-role holders; saving with none ticked leaves the learner without a coach. `/coach` shows a coach only the learners assigned to them; an unassigned learner appears to no coach. Removing someone's coach role removes their assignments (`coach_assignments` foreign key, migration095).
- **Default coaches ([#689](https://github.com/deepnative/deep-native-engine/issues/689)):** migration097 lets a learner have several coaches and seeds `default_coaches` with shi@ and tom@deepnative.io. Every learner that existed when it first ran was assigned to both, and a database trigger assigns each new learner to every default coach who still holds the coach role. Automatic assignments have no `assigned_by`. An assignment an administrator removes is not restored on restart.
- **Telling roles apart ([#696](https://github.com/deepnative/deep-native-engine/issues/696)):** migration 103 saves a masked hint with each role (the first two letters and the domain, such as `co…@example.test`) and the grant date. Roles shows them for an email nobody has signed up with yet, and the console coach picker uses the same hint. Role records still keep only the fingerprint and this hint, never the full address. Separately, since #796 a member's own verified sign-in email is kept readable beside its fingerprint, as their default invoice email (see [billing profiles](BILLING-PROFILES.md)). A coach with no assigned learners is told so on `/coach` and asked to contact an administrator.

Every grant, removal, assignment and clear is recorded in `account_role_events` with the administrator and time. That includes each assignment lost when a coach's role is removed. Administrators read these entries, with billing changes from `billing_change_events`, on Change history (`/operator/changes`). Entries are append-only, hold no email or reason, and stay when an account is deleted; a deleted member shows as "a deleted account". Writes require the current administrator session, the same origin and the CSRF token.

## Reviewer, operator, moderator and editor on the hosted site (#860)

Owner decision of 30 November 2026, option (C): users are internal and there are no experts yet ([#784](https://github.com/deepnative/deep-native-engine/issues/784)), so the hosted site offers none of these flows for now, and the Roles page still grants only Coach and Admin. On the hosted site the paste-a-credential staff sign-in (`/staff/sign-in`), every `/editor`, `/review` and `/moderate` page, and the administration pages that assign work to those roles or grant them time (handing a support request to an operator and the operator's assignment ID, support test effort, sample assignments and feedback requests, workflow-review assignment, circle moderation grants, review- and support-minute permissions) answer **Not offered on this site** before anything is read, and More doesn't link them. A refused staff page and **Sign out of staff tools** point to Administration instead of staff sign-in. The local preview keeps every flow.

Administrators keep every page they use: Administration, Enter and End administration, Students, Invoices, Roles, History, Coaching and their own support desk (ADMSUP-01..04, [#39](https://github.com/deepnative/deep-native-engine/issues/39)): the support intake inbox, **Answer this request myself**, the request they took (note, acknowledge, reply, resolve), its assignment history and revocation. On the hosted site the inbox and the assignments page offer no operator check, and Work waiting lists only support requests. The list is in `src/hosted-staff-flows.ts`.

Not changed: the member pages that ask for reviewer or moderator work (sample feedback, workflow reviews, proposals) still accept requests; nobody on the hosted site can act on them until these roles return.

## BDD mapping

| Scenario                                                             | Executable evidence                                                                                                                           |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| ROLES-01 a student lands on Learning with student links              | `account-views` and `account-navigation` units, `account-roles` PostgreSQL test, L290                                                         |
| ROLES-02 an owner lands on Administration with the switch            | `account-views` units (view choice, `/home`), app NAV-08, L290                                                                                |
| ROLES-03 the coach view shows hours only and is remembered           | `coach-view` units, `account-roles` PostgreSQL summary, L290                                                                                  |
| ROLES-04 a student is refused Coaching and other views               | `coach-view` and `account-views` units, `account-roles` PostgreSQL test, L290                                                                 |
| ROLES-05 switching neither grants nor ends administration            | `account-views` units (no credential cookies), L290 `/operator` 403 then 200                                                                  |
| ROLES-06 admin entry and the fence follow the stored role            | `administrator-entry-owner` unit, `account-roles` PostgreSQL test (removing the role denies entry and an open session)                        |
| ROLES-07 forged switches are refused                                 | `account-views` units (CSRF, origin, unknown view, extra fields, query, non-form body)                                                        |
| ROLEADMIN-01..05 list, grant, remove, keep own admin, audit          | `account-role-admin` units, `role-admin` PostgreSQL test, L292                                                                                |
| COACHLINK-01..04 assign one coach; each coach sees theirs            | `account-role-admin`, `administrator-entry-routes` and `coach-view` units, `role-admin` and `account-roles` PostgreSQL tests, L290, L292      |
| DEFCOACH-01..05 default coaches; several coaches per learner         | `account-role-admin` and `administrator-entry-routes` units, `role-admin`, `account-roles` and `simple-invoices` PostgreSQL tests, L290, L292 |
| ROLE-LABEL-01..03 recognisable unlinked roles; empty coach           | `account-role-admin` and `coach-view` units, `role-admin` and `account-roles` PostgreSQL tests, L292                                          |
| LASTADMIN-01 the last live administrator keeps Admin                 | `account-role-admin` units, `role-admin` PostgreSQL test, L342                                                                                |
| LASTADMIN-02 two removals at once leave one administrator            | `account-role-admin` units (lock before the actor), `role-admin` PostgreSQL test (both removals held on the lock)                             |
| LASTADMIN-03 Admin shows the full address and is confirmed           | `account-role-admin` units, `role-admin` PostgreSQL test (lookup), L342                                                                       |
| LASTADMIN-04 a pending grant is marked and can be removed            | `account-role-admin` units, `role-admin` PostgreSQL test, L342                                                                                |
| LASTADMIN-05 removing a role asks for a confirmation                 | `account-role-admin` units, L292, L301, L342                                                                                                  |
| STAFFHIDE-01 the hosted site answers not found for those flows       | `tests/unit/app.test.ts` (hosted and local app)                                                                                               |
| STAFFHIDE-02 More links none of them on the hosted site              | `tests/unit/app.test.ts`                                                                                                                      |
| STAFFHIDE-03 administrators keep their pages and support desk        | `tests/unit/app.test.ts` (hosted app: admin pages, support desk, sign-out returns to Administration)                                          |
| STAFFHIDE-04 the hosted inbox offers only Answer this request myself | `tests/unit/support-assignment-views.test.ts`                                                                                                 |
| STAFFHIDE-05 hosted Work waiting lists only support requests         | `tests/unit/administrator-entry-routes.test.ts`                                                                                               |
