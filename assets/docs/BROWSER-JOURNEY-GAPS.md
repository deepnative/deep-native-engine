# Browser journeys for states once seeded or untested (#874)

[#874](https://github.com/deepnative/deep-native-engine/issues/874) listed states that browser tests only seeded through SQL or never drove. The owner decided on 30 November 2026 to add journeys as the related issues land. This table says where each state is now driven in a browser on desktop Chromium and Pixel 7, or why it is left to unit and PostgreSQL tests.

| State | Browser journey, or reason |
| --- | --- |
| A student saves hours in the UI and their coach then sees them | L350 ([#862](https://github.com/deepnative/deep-native-engine/issues/862)) |
| A coach-only account signs in and lands on `/coach` | L355 |
| The student's view of a returned month, and of a void invoice not yet returned | L351 ([#865](https://github.com/deepnative/deep-native-engine/issues/865)) |
| A student reads a staff support reply | L352 ([#866](https://github.com/deepnative/deep-native-engine/issues/866)) |
| "Link unavailable" (used and malformed links), `/home` after sign-in | L355 |
| "Session expired" while linking an email | Unit test only (`member-email-access-http`, #867 WORDING-01): it needs the session to end between opening the form and posting it, which a browser can't arrange without editing the database mid-journey. |
| Reviewer and operator accounts created through the UI | Not offered on the hosted site since [#860](https://github.com/deepnative/deep-native-engine/issues/860); the refusal is covered by `app` unit tests (STAFFHIDE-01/02). |
| An administrator session expiring before a form post | L348 ([#861](https://github.com/deepnative/deep-native-engine/issues/861)). |
| A genuinely overdue invoice; Due on receipt and Net 30; partial payment | Left to the 30 November invoicing batch; today they are covered by unit and PostgreSQL tests. "Unconfirmed" delivery and Send again are L364 ([#858](https://github.com/deepnative/deep-native-engine/issues/858)); Mark as sent and a stuck Sending are unit and PostgreSQL tests. |
| Double submit of a payment or an issue | Unit and PostgreSQL tests: every write carries an operation key and replays its first answer, which those tests check directly; a browser double click adds no other path. |
| The hosted wording of account deletion ("Delete my account") | Unit tests of the hosted wording (`hostingText`); browser tests run in test mode, which shows the preview label by design. |
| Coaching terms lifecycle, agreed changes, Generate due, `/tailored-review` | Stay in the full-MVP suite (`tests/full-e2e`), which the full gate runs. |

## Settings the browser tests share with the hosted site

The default browser-test server enables only settings the hosted site enables too. A repository test (`HostedBrowserSettings` in `tests/repository/test_repo.py`) fails when any Playwright config enables a `DNE_*` setting that `scripts/azure-release.py` or `infra/app.tf` doesn't, unless it is a listed test-only switch (`DNE_TEST_AI_FAULTS`, `DNE_TEST_EVIDENCE_CLOCK`) with its reason.

On the owner's decision, `DNE_SUPPORT_TIME_GRANT_ADMINISTRATION` and `DNE_LOCAL_AI_HOLD_INSPECTION` stay off, as on the hosted site, and the browser journeys of their pages were removed: L166–L168, L305 and L312 (local hold inspection) and L207–L209 (support-time grant administration). Their unit and PostgreSQL tests still run.

## Administrator journeys on the hosted presentation

Browser tests run on http loopback, which is never detected as the hosted site, so L310 kept passing while the hosted site hid the support desk ([#895](https://github.com/deepnative/deep-native-engine/pull/895)). The app option `hostedPresentation` gives a loopback test server the hosted site's presentation and hidden flows; the runtime never sets it, and a unit test checks that a plain http origin is still never hosted. L356 uses it: it shows staff sign-in is not offered, then an administrator enters administration, opens Invoices, Roles, History and Students from the Administration menu, and answers a support request through the support desk as in L310. Before the support-desk hotfix, L356 failed at the support desk link on desktop and Pixel 7 while L310 passed.
