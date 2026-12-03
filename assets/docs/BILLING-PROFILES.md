# Private billing recipient and course proposal return

Open **My account** and use **Billing details** to save a recipient name, a company name and an invoice email. Since #903 (owner, 1 December 2026) all three are required: a blank company name or invoice email saves nothing, and the invoice email starts as the verified sign-in email until one is saved. A coaching invoice request is refused, with a link here, until both are saved. The old `/account/billing` address redirects there. These fields are private to the current member and never replace the verified sign-in email. No card, CVV, bank credential, payment preference machinery or provider is collected. Saving a profile creates no charge, enrollment or agreement, and remains available while invoicing is disabled.

Course proposals suggest the saved recipient; the learner can edit it before explicitly accepting the displayed courses, published versions, CAD amounts, tax, one-time/monthly cadence and start date. Acceptance snapshots those submitted details through the existing invoice engine. Since #921 (owner, 3 December 2026) an administrator can correct a student's billing details on the student's coaching page (`/operator/coaching/:ownerId`, **Billing details**), with the same rules as the student's own save; Change history names the fields changed, never the address. Profile changes never rewrite accepted invoices, recurring agreement recipients or submitted coaching periods. A coaching period that is still a draft, or was returned for correction, shows the current billing details as its **Invoice to** and is saved and requested with them ([#864](https://github.com/deepnative/deep-native-engine/issues/864)); new coaching periods use them too. Payment, invoice and learning/access state remain separate; sample invoices are not payable and do not grant paid service.

The **Reopen this proposal after sign-in** link remembers only a proposal UUID in an authenticated, HttpOnly,15-minute selection cookie. It exposes no proposal contents before account authorization. Existing registration and verified-email recovery return to that selection; account creation does not transfer another member’s proposal. Reopen the link after signing in when the cookie expires or another device is used, or inspect Courses and invoices from My account. Existing public program selection/confirmation remains unchanged.

Recipient edits use a revision and the existing member→workspace lifetime/erasure fences. Two concurrent edits cannot silently overwrite one another. Validation or stale forms retain attempted text with a recovery message. An uncertain storage response is not proof of a save: inspect the current profile before another action. Current member token, origin and CSRF protect writes; unknown fields/owner IDs are rejected. No administrator recipient editor was needed for this bounded member outcome.

Migration086 creates only the member-owned billing_profiles table with cascade erasure. Private export v30 appends section55 after all existing sections; previous cursor section identities remain stable. Learning-account removal erases the reusable profile. Existing issued financial history follows its separate sample/configured retention policy; profile edits/deletion do not silently change financial history.

## Registered defaults, coaching edits and company name (#796)

- **Defaults before a recipient is saved.** Billing recipient, coaching months and course proposals suggest the member's registered display name and verified sign-in email. A saved recipient always wins over the defaults.
- **Readable sign-in email (owner decision, 9 November 2026: "it should go with sign in email").**
  - Migration 129 keeps the verified address readable on the member's own `member_email_identities` row, beside the unchanged fingerprint. Sign-in, session and verification checks still use only the fingerprint.
  - The address is captured when a link that proves it is used: linking an email, or an email sign-in. A successful password sign-in also keeps it (#801) when the typed email hashes to the member's verified fingerprint and no address is kept yet; it never overwrites one, and an unverified sign-up email changes nothing. Members verified earlier get theirs at their next email-link or password sign-in; until then the invoice email starts empty.
  - A waiting link holds the address only until it is used (a trigger clears it) or expires (later email activity clears it).
  - The address goes with the identity row, so it is removed with the account and replaced with the identity. It is in the member's own records download (`signInEmail`, v46).
  - Only the member's own pages and records download read it; nothing writes it to logs, metrics, URLs or change history.
  - Changing the invoice email never changes the sign-in email.
- **Coaching edits become the reusable recipient.** Saving a coaching draft also saves its name, email and company as the reusable billing recipient.
  - This happens in the same transaction as the draft.
  - The revision moves only when a value changed, so an open Billing recipient form reports the edit as a conflict instead of overwriting it.
  - Sessions and other drafts never change.
- **Company name.** Required on Billing details since #903; coaching months and course acceptance keep an optional **Company name**: one line, up to 200 characters, blank meaning none.
  - It is snapshotted with a coaching submission and a course acceptance.
  - It is printed under **Bill to** on the invoice and in invoice email text only when set.
  - Issued invoices and earlier snapshots never change.
- **Schema and export.** Migration 129 also adds nullable company columns to `billing_profiles`, `coaching_months` and `simple_invoice_plans` (`recipient_company`). The private export includes them in the existing sections.

| Scenario                                                                  | Executable evidence                                                                      |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| RECIPIENT-01 registered name until saved                                  | billing-profile and route units; coaching-invoices PostgreSQL; L280                      |
| RECIPIENT-02 saved recipient wins                                         | billing-profile and coaching route units; coaching-invoices PostgreSQL; L280             |
| RECIPIENT-03 coaching edits saved for later months                        | coaching-store unit; coaching-invoices PostgreSQL; L280                                  |
| RECIPIENT-04 optional company validation                                  | simple-invoice-values, billing-profile and route units; simple-invoices PostgreSQL; L280 |
| PWEMAIL-01..04 capture at password sign-in (#801)                         | member-password-access unit (real DB); L285                                              |
| SIGNEMAIL-01..05 readable verified email, capture, clearing, logs, export | member-email-access and billing-profile units; coaching-invoices PostgreSQL; L280        |
| RECIPIENT-05 company on the invoice                                       | views, email, coaching-store and simple-invoice-store units; both PostgreSQL files; L280 |
| RECIP-01 changed details reach a draft period and its request (#864)      | coaching route units; L344                                                               |
| RECIP-02 the same for a period returned for correction                    | coaching route units; L344                                                               |
| RECIP-03 a submitted or invoiced period keeps its recipient               | coaching route units; L344                                                               |

## Acceptance mapping

| Stable scenario                                                             | Executable evidence                                                                                                                            |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| BILLPROFILE01 selection/ordinary same-account recovery, no implied purchase | invoice-selection units; L280 desktop/mobile; retained public-program registration/confirmation cases                                          |
| BILLPROFILE02 private validation/revision/isolation/export/deletion         | billing-profile and invoice route units; simple-invoices real PostgreSQL tests and member-export/study-unit export cases; L280                 |
| BILLPROFILE03 exact explicit confirmation and immutable snapshots           | existing invoice acceptance/idempotency/stale-source tests plus new one-time/monthly native snapshot/profile tests; coaching route units; L280 |
| BILLPROFILE04 honest sample/pending/cancel/recovery and retained work       | existing invoice operation/failure tests and account states; profile uncertainty/validation units; L280 cancellation and retained private work |

Original missing profile route failed expected200/actual404 before implementation. Existing identity/invoice/program behavior is reused with honest passing baselines. L280 appends one critical case: v131,277local scenarios276critical,554primary desktop/mobile executions; all prior IDs, full-MVP/provisional inventories and thresholds remain unchanged. Actual exact-revision proof, review, merge/source readback, dedicated demo and hosted verification are recorded on #571; this document alone does not assert deployment, full-MVP or qualified commercial acceptance.

BILLPROFILE05 checks the actual migration inventory and ordinary rerun preservation: admission migration085 and billing migration086 record their own markers with idempotent inserts, while the same account and recipient remain readable. This corrects the inherited missing085 marker and the unpublished billing migration's renumbered marker; no table, row, constraint, retained invoice or staff authority is reset. Earlier deployed preservation evidence truthfully records the previous marker84.
