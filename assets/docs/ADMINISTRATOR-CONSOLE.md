# Administrator console

Only a current finite administrator session bound to verified shi@deepnative.io or tom@deepnative.io may open `/operator`. Enter deliberately through `/admin`; this does not replace the learning identity or renew expired authority. Ending administration or signing out revokes access. The console uses the landing palette and compact task layout.

Learners, Courses/services and Invoices share one workspace. The Learners card is a table of name, starting point, goal, joined date and account reference, sorted by name with unnamed accounts last, 25 per page with Previous/Next and a total. One search box matches part of a name, case-insensitive and literal, or an exact account reference. Selecting a learner keeps the page and search (ADMINTABLE-01..05, #641, journey L287). The console reveals enrollment titles, course-bundle state and invoice summaries, never private writing, files or email addresses. These are read-only summaries, not proof of a payment or active entitlement.

For the selected learner, **Compose courses for this learner** opens the existing invoice engine with that exact server-checked account selected. Review current published lesson/version, entered CAD amounts, one-time/monthly cadence, UTC start date and explicit tax before preparing the proposal. The learner still accepts the exact immutable terms separately; a proposal is not enrollment or a charge. Existing stale-source eligibility, authority, CSRF, original-operation inspection and replay protections apply. Planned services and unpublished content are not invented offers. Members manage reusable billing recipients separately in [Billing profiles](BILLING-PROFILES.md). Since #921 (owner, 3 December 2026) an administrator can read and correct a student's billing details under **Billing details** on the student's coaching page; each change is listed in Change history by field, without the address.

With invoicing disabled, the console remains a read-only administration workspace with explicit unavailable billing actions. It never enables invoice mode, publishes content, renews staff authority, sends correspondence or charges money. No new database schema, provider or role is introduced.

## BDD mapping

| Scenario                                                         | Executable evidence                                                                                                                     |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| ADMINCON01 coherent workspace and honest empty/disabled state    | Administrator entry route units, real PostgreSQL directory test, L277 desktop/mobile                                                    |
| ADMINCON02 exact learner selection and private-writing isolation | Administrator entry units/native, selected `adminOverview` units/native, L277 proposal ownership/no invoice                             |
| ADMINCON03 exact course/version/cadence/amount/date review       | Existing simple-invoice values/store/routes/native and L269 course proposal baseline; L277 reaches the same engine for an exact learner |
| ADMINCON04 direct denial/revocation/uncertainty/recovery         | Console units/native, L277 end/direct denial, retained L270–L272 and existing invoice operation-recovery tests                          |

Missing `/operator` failed expected200/actual404 before implementation. Existing billing and administrator behavior has passing baseline evidence; it was reused rather than reimplemented. L277 appends one critical scenario, moving v127→v128,273→274 scenarios and546→548 primary browser executions without changing any existing ID, full-MVP denominator or gate. Actual final source, original reports, review, merge/main readback, demo and release performance review belong to the live #570 delivery record; this document alone is not proof of completion.

## Required display names — #600

Registration and profile updates require a user-supplied display name (1–80 characters). Names are escaped, may repeat and are not verified identities or billing recipients. The bounded directory and coaching/course selectors show names; exact account references remain authoritative. The directory uses ordinary native links and expandable references. Existing unnamed accounts are labelled **Name needed** and receive an Account completion prompt without losing sessions or saved work. Names are included only in their owner's structured export and these existing administrator projections; sign-in email, private writing and files remain excluded from the directory. Migration087 adds a nullable legacy column without backfilling names and records marker87.

NAME01–05 maps to unit `display-name`, administrator route, store/domain/export tests; native `display-names`/`profile-boundary`; and critical L282 desktop/mobile. Existing L53 and F-BUILD-10-A retain native keyboard entry and all original actions. The prior register objects are preserved; version133 appends L282. Local focused results do not establish clean-source full verification, merge, deployment or qualified identity acceptance.

## Learner table — #641

ADMINTABLE-01..04 map to `administrator-entry-routes` units and real PostgreSQL `administrator-entry` tests, all of which failed before implementation. ADMINTABLE-05 and the browser journey are critical L287 on desktop and mobile. L277 and L282 now reach learners through the table. A malformed page falls back to page 1, and an out-of-range page clamps to the last one. A repeated parameter or a search over 120 characters is refused.

## Coaching months in the learner table — #732

Each learner row shows **This month** and **Last month**: that month's saved coaching hours and status, linking to that month's coaching page, or "—" when nothing is saved. Months are UTC calendar months read from the database clock, like the coaching pages, and each header names its month. **Earlier coaching** (formerly Latest coaching, #654) now shows the latest saved month before last month, so it never repeats the two new columns. All three come with the page of learners in one query. CONSOLEMONTHS-01..03 map to `administrator-entry-routes` units, the PostgreSQL `administrator-entry` test and L287 on desktop and mobile; the unit and PostgreSQL tests failed before implementation.

## Archive, unarchive and delete a student — #881

Owner decision of 30 November 2026. On the student's page (Students → the student), **Archive or delete** in the side column:

- **Archive student** needs a **Reason for archiving**. The student leaves Students, Coaching hours by month, the awaiting-review lists and the plan picker; **Show archived students** on Students lists them, and **Show active students** returns. While archived nothing new is created for them: no hours (theirs or an administrator's), rate, billing period, coaching terms, agreed change, plan offer or acceptance, invoice, or monthly invoice from an existing plan. Their page says so and offers none of those forms; a posted form is refused. Existing invoices, payments and history stay viewable, and payments, refunds and voids on existing invoices still work. The student can still sign in; their Coaching page says coaching is paused.
- The separate Coaching package page is read only while archived: its records stay, its forms are hidden.
- **Unarchive student** restores the student and every action.
- **Delete student account** is offered only when the student has no invoice of any kind (issued, paid, void or sample); otherwise the section says how many invoices are kept for the tax record and offers archive only. It needs a **Reason for deleting** and the confirmation box, then deletes the account the same way the student's own deletion does: the workspace is marked, private files removed, then the account with its coaching data. If that stops part way, the deletion recovery sweep finishes it.
- Neither archive nor delete is offered for the administrator's own account or for the last account holding the Admin role; a posted form is refused with the reason. Checks run under one lock for administrators, so two requests at once can't remove the last one (consistent with #870).
- **Change history** says who archived, unarchived or deleted a student, with the reason. A deleted student is not named. These entries outlive the account (see [what stays after deletion](MEMBER-DELETION-RETENTION.md)). Because deletion needs no invoices, it never leaves a retained invoice behind (#875).

Scenarios ARCH881-01..04, DEL881-01/02, GUARD881-01: `tests/unit/student-accounts.test.ts`, `tests/unit/coaching-routes.test.ts`, `tests/unit/coaching-store.test.ts`, `tests/unit/simple-invoice-store.test.ts`, `tests/unit/administrator-entry*.test.ts`, `tests/integration/student-accounts.test.ts` and browser journey L341 (`tests/e2e/student-archive-delete.spec.ts`, desktop and Pixel 7). Migration 144.

## Change history: sends, terms, agreed changes and invoice numbers — #873

Owner direction of 30 November 2026. **History** (Change history) now also lists:

- an invoice emailed, an email whose outcome isn't known, and a sample invoice's simulated email (no email goes out);
- coaching terms saved, with the price and start date;
- an agreed change (early release, refund or other), with its reason;
- a student cancelling their own course plan, named as the one who acted.

An entry about one invoice (issued, emailed, paid, refunded, voided, signed test events, issued from a draft) names the invoice number and links to the invoice. The number is kept on the entry, so it still reads after the invoice is removed under retention; the link goes with the invoice. An action that needed a reason (void, return, change or enter hours, issue from a draft, agreed change, archive, delete) shows it. A retried form adds no second entry. Entries made before this change keep no number or reason.

Scenarios HISTORY-01..04: `tests/integration/staff-change-history.test.ts`, `tests/unit/account-role-admin.test.ts` and browser journey L343 (`tests/e2e/change-history-invoices.spec.ts`, desktop and Pixel 7). Migration 146.

## Withdraw a proposal or cancel a monthly agreement — #869

Owner direction of 30 November 2026. **Invoices → More actions → Course proposals and agreements** lists each proposal a student hasn't accepted and each accepted monthly agreement still invoicing (for the chosen student, or everyone).

- **Withdraw proposal** needs a reason and the confirmation. The student can no longer accept it; their Invoices page says the administrator withdrew it, with the reason.
- **Cancel agreement** needs a reason and the confirmation. No further monthly invoice is issued, by the scheduled run or **Generate due recurring invoices**. Invoices already issued are unchanged and still payable or voidable as before. The student sees the cancellation with the reason.
- A one-time plan that was accepted has nothing left to cancel; void its invoice instead.
- Both actions are in Change history with the reason, and Download my records (export v54) gives the student the reason and when, never who.

Scenarios PLANADMIN-01..05: `tests/unit/simple-invoice-store.test.ts`, `tests/unit/simple-invoice-routes.test.ts`, `tests/integration/staff-change-history.test.ts` and browser journey L345 (`tests/e2e/admin-plan-withdraw.spec.ts`, desktop and Pixel 7). Migration 147.

## Reverse a payment recorded by mistake — #859

Owner decision of 30 November 2026. On an invoice, **More → Reverse a payment** lists each staff-recorded receipt that can be reversed, each with a required **Reason** and the confirmation.

- The balance is due again; the receipt and its reversal both stay in the payment record, the timeline and the PDF. No money moves, and it is not a refund.
- The student sees "Payment reversed — Recorded by mistake; no money moved", but not the reason. Download my records (export v55) includes when it was reversed.
- A receipt is reversed once. Signed test events can't be reversed, and neither can funds that cover a recorded refund.
- With nothing paid, the invoice can be voided and a coaching month returned and invoiced again.
- Invoice and cash reconciliation counts a reversed receipt as no money received and no refund. Change history lists it with the invoice number and reason.
- Issued invoices are not edited: changing a due date or terms means void and reissue.

Scenarios PAYFIX-01..04: `tests/unit/simple-invoice-store.test.ts`, `tests/unit/simple-invoice-routes.test.ts`, `tests/unit/simple-invoice-pdf.test.ts`, `tests/integration/staff-change-history.test.ts` and browser journey L346 (`tests/e2e/payment-reversal.spec.ts`, desktop and Pixel 7). Migration 148.

## A deleted student's kept invoice — #875

Owner decision of 30 November 2026. When a student deletes their account, a configured (not sample) invoice is kept for the tax record with no link to the account. On its page:

- A notice says the account was deleted and that payments, refunds and voids can still be recorded, but it can't be emailed.
- **Record payment**, **Record refund** and **Void** work as before. **Send** isn't offered, and a posted send form is refused before anything is claimed or sent.

Scenarios DELINV-01..03: `tests/unit/simple-invoice-store.test.ts`, `tests/unit/simple-invoice-routes.test.ts`, `tests/integration/simple-invoices.test.ts` and browser journey L347 (`tests/e2e/deleted-account-invoice.spec.ts`, desktop and Pixel 7). No migration.

## Toronto dates, invoices past 100 and Outstanding totals — #871

Owner decision of 30 November 2026.

- A coaching billing period counts as ended by the Toronto date on every issue path (reviewed hours, issue from draft, and the database guard). Before, the reviewed path used the UTC date, so between 19:00 or 20:00 and midnight Toronto time it could invoice a period ending that day. Calendar-month keys are unchanged: once submitted, a month can be invoiced as before #832.
- A monthly cycle falls due on its first day in Toronto, the date its invoice is printed with, so it is never dated before its period. Course and monthly invoices stay Net 15, with no terms choice.
- **Invoices** lists 100 per page in each view, with **Newer invoices** / **Older invoices** and "Showing 101–200 of N". The student list in **Prepare course billing** and the **Awaiting review** list show every active student and every submitted period.
- **Outstanding** is real money, so Not yet due, 1–30 days overdue and Over 30 days overdue add up to it. Unpaid samples show on a separate "Samples, not money" line.

Scenarios INVDATE-01/02, INVLIST-01, INVAGE-01: `tests/unit/simple-invoice-store.test.ts`, `tests/unit/simple-invoice-routes.test.ts`, `tests/unit/coaching-store.test.ts`, `tests/integration/simple-invoices.test.ts` and browser journey L353 (`tests/e2e/invoice-list-paging.spec.ts`, desktop and Pixel 7). Migration 149.

## Due dates on the student's lists — #863

Owner decision of 30 November 2026. The student's **Invoices** list adds "· due 15 Dec 2026" to each sent invoice with a balance, and says **Overdue** (no day count) once a sent real invoice is past its due date. **Saved periods** on the Coaching page reads "Invoiced · CAD 203.40 due 15 Dec 2026", or "Invoiced · Overdue · …". An invoice not yet sent, or issued before due dates existed, shows no due date and is never overdue; samples are never overdue.

Scenarios STUDUE-01..04: `tests/unit/simple-invoice-routes.test.ts`, `tests/unit/coaching-routes.test.ts`, `tests/integration/staff-change-history.test.ts` and browser journey L354 (`tests/e2e/student-due-dates.spec.ts`, desktop and Pixel 7). No migration.

## Administration link — #656

The header and `/account` show **Administration** only to a verified owner: the existing approved-owner check, with a current account and workspace. An ended or expired administrator session keeps the link, so an owner can enter again. The link appears from the first page after email verification. It grants nothing: `/admin` and the console still authorize every request and still refuse everyone else. The check is one read-only query on signed-in pages. Signed-out visitors and static assets make no query, and a failed check hides the link while the page still renders. Tests: ADMINLINK-01/02/03 in `tests/unit/app.test.ts` and `tests/integration/administrator-entry.test.ts`, with browser coverage in L281 and L284.

## Diagnostics

`/operator/diagnostics` (linked from the console footer) holds fixed, read-only checks for troubleshooting the hosted engine without opening its database (DIAG-01..03, [#669](https://github.com/deepnative/deep-native-engine/issues/669), journey L288). It needs a current administrator session, and every read runs in a read-only transaction. Each email lookup first records the administrator session and the address hash, never the address, and shows nothing if that record can't be saved ([#687](https://github.com/deepnative/deep-native-engine/issues/687)). No-account notices are deleted after 30 days.

- **Look up an email.** The address is posted, never put in a URL. The result shows the verified or unverified account it belongs to, its latest emailed links (used, open or expired) and any no-account notices. A listed link was handed to the email service; if it never arrived, check spam or quarantine.
- **Site.** Accounts, verified and unverified emails, accounts with a password, the last 24 hours of email links and no-account notices, and the latest database migration.
