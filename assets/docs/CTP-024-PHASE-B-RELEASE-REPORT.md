# Phase B release report

Issue [#44](https://github.com/deepnative/deep-native-engine/issues/44) (CTP-024). Written 11 November 2026 for main `92015e5a`, and brought up to main `f918d421` (tree `d369a530`) the same day, after the fixes for the independent review merged in [PR #827](https://github.com/deepnative/deep-native-engine/pull/827). The gate result for the commit that makes this update is in the #44 note for it. The owner's acceptance of the full-MVP coverage as demo evidence, given the same day for main `c9030536` ([PR #828](https://github.com/deepnative/deep-native-engine/pull/828)), was added afterwards; nothing else in the report was re-measured for that update.

**Result: Phase B is built and rehearsed as a demo with invented data. On 11 November 2026 the owner accepted the 100-test full-MVP coverage as demo evidence, with its stated limits. That is not a release or launch approval, and launch is no-go.** The automated register passes in full. An independent review of the 100 full-MVP browser tests found 37 weaknesses, six of them blocking; all 37 were fixed and the formal run passed again. A read-only re-review confirmed the six blocking fixes and 28 of the 31 weak ones, found no regression, and added 16 weak observations; its follow-up fixes are self-reviewed ([below](#re-review-of-the-fixes)). The owner accepted two remaining gaps as known limits, and then accepted the coverage as demo evidence with the limits listed [below](#owner-acceptance-11-november-2026). Nothing here was checked with real members, real experts, a real AI provider, payment processing or a signed-in session on the hosted site.

## What this report does not establish

Read these before any number below.

- **Invented data only.** Every person, amount, submission and file in every test and walk is invented. No real member has used the product.
- **Simulated AI.** AI answers come from a deterministic local simulation. No live AI provider is connected ([#783](https://github.com/deepnative/deep-native-engine/issues/783), parked), so provider faults, real cost and real output quality are untested.
- **No real experts.** Reviewers, coaches, moderators and operators in tests are invented staff accounts. There is no expert roster, booking engine or staffed response time ([#784](https://github.com/deepnative/deep-native-engine/issues/784), parked).
- **No formal assessment or appeal** ([#648](https://github.com/deepnative/deep-native-engine/issues/648), parked). Feedback is one reviewer's private comment.
- **No payment processing.** Deep Native Inc. issues invoices; payment is offline and in full, and staff record it by hand. No card or bank is ever charged, and there are no cancellation or refund rules (students write to info@deepnative.io).
- **No signed-in hosted run.** Workers never sign in on engine.deepnative.io. The hosted demo was checked signed out only, after each deploy. [#97](https://github.com/deepnative/deep-native-engine/issues/97) and [#545](https://github.com/deepnative/deep-native-engine/issues/545) were closed on automated evidence without a signed-in hosted demonstration.
- **Self-review.** Each change was reviewed by the worker that wrote it. The only independent reviews are of the full-MVP case wording, of the 100 full-MVP tests and of the fixes to those tests (below).
- **Not legally reviewed.** The terms and privacy text is accepted for the demo only ([#12](https://github.com/deepnative/deep-native-engine/issues/12)).
- **Backups.** The 30-day backup period is decided but not yet applied in Azure. No production restore has been rehearsed ([#45](https://github.com/deepnative/deep-native-engine/issues/45)).
- **Browsers.** The register runs on desktop Chromium and Pixel 7 (Chromium). Firefox and WebKit run the accessibility spec only.

## What was run

In the shared Linux gate container (Node 24.21.0, PostgreSQL 18.6, Playwright 1.63.0), first attempt, no retries. Three revisions are named, because two changes merged after the counts were taken:

- **Main `49713a7d`** (gated as `5df88b07`, the same tree): the counts in the table.
- **Main `92015e5a`**, which adds per-student session length and practice-conversation limit ([#823](https://github.com/deepnative/deep-native-engine/issues/823), journey L337). Its full gate passed on `3237a707`, the same tree, in 36m25s ([PR #825](https://github.com/deepnative/deep-native-engine/pull/825)); I did not read that run's raw counts. The formal release run and the walk below were repeated on `92015e5a`. The full gate then ran on the commit that added this report (`4d84c632`, passed).
- **Main `f918d421`**, which adds the review fixes ([PR #827](https://github.com/deepnative/deep-native-engine/pull/827)): tests, plus the two product changes described below. Its full gate passed on `2b7c7df4`, the same tree, in 36m24s; I did not read that run's raw counts either. The formal release run was repeated on `2b7c7df4`. The walk was not repeated on this revision.

| Check                                                   | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit tests with coverage                                | 6223 of 6223 passed. Statements 99.93%, branches 99.76%, functions 99.97%, lines 99.96% (each must be at least 99%)                                                                                                                                                                                                                                                                                                                                                                                                        |
| PostgreSQL integration tests                            | 3351 of 3351 passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Local journey register, desktop Chromium and Pixel 7    | 666 of 666 passed: 333 of 333 journeys on both sizes, none skipped or flaky                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Firefox and WebKit accessibility checks                 | 6 of 6 passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Full-MVP tests in the ordinary gate (provisional stage) | 200 of 200 passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Formal full-MVP release run (`npm run verify:full-e2e`) | On `2b7c7df4`, with the review fixes: 100 of 100 cases, 94 of 94 critical, 200 executions, nothing uncovered. Run `29a10b9c-299d-4881-b9b1-82271696de91`, report sha256 `6fc8885f…b101266f`. After the re-review's follow-up fixes, the same result on `2d66ddab` (run `4abb5f68-c614-4416-a272-893723b80f02`), which is the run the owner's acceptance names. Before the fixes, the same result on `92015e5a` (run `20b358fd-8579-4317-a84e-a5a011e7524b`) and on `5df88b07` (run `9b6e6308-fc2d-49a5-93a1-b6680520e413`) |
| Production build and dependency audit                   | Passed; no high-severity finding in production dependencies. GitHub lists one moderate dependency alert on the repository, not looked into here                                                                                                                                                                                                                                                                                                                                                                            |

The local register had 333 journeys on `49713a7d` and has 334 on `92015e5a` and on `f918d421`; 321 are critical. The full-MVP register has 100 cases in 27 requirement families, 94 of them critical, under mapping digest `686cb90f…`. Coverage here means distinct passing scenario IDs out of all approved IDs.

"First slice alone fails this gate" holds: the release runner takes no outside report, and it fails if any of the 100 cases is missing, skipped, failed or retried on either browser. Its first run on 11 November failed (196 of 200) for a missing test-clock setting and is recorded in [QA-002](QA-002-JOURNEY-TRACEABILITY.md#first-full-release-runs-11-november-2026-utc).

## Independent review of the 100 full-MVP tests

Ten read-only reviewers read all 100 tests on main `1a641e88` on 11 November 2026 and judged whether each test proves every required check or could pass with the product broken. They ran nothing and changed nothing. The result is on [#94](https://github.com/deepnative/deep-native-engine/issues/94#issuecomment-6803283598).

|                         | Cases |
| ----------------------- | ----- |
| Reviewed                | 100   |
| Judged fully sound      | 68    |
| With a blocking finding | 6     |
| With weak findings only | 26    |

The 100 of 100 run stood as a technical result, but six passing tests did not prove a required check:

- **F-BUILD-01-D:** the unverified demo expert was ineligible for four reasons at once, so the test would still have passed if the product stopped requiring verification.
- **F-BUILD-06-B and F-ROADMAP-05-D:** the "insufficient evidence" sentence the tests looked for was fixed text on every practice page. The product had no feedback specific to a sparse answer.
- **F-BUILD-08-C:** no AI-derived record existed when the deletion ran, so the test did not show that deletion removes one.
- **F-ECO-05-A:** the early publish request was refused for a missing Origin header, before the publication rule ran.
- **F-ROADMAP-05-B:** the request past the conversation limit was refused as a malformed form, not for the limit.

The 26 other cases carried 31 weak findings between them. The reviewers did not treat the limits listed at the top as findings.

### Fixes

All 37 findings were checked against the code, found real and fixed in [PR #827](https://github.com/deepnative/deep-native-engine/pull/827) (main `f918d421`). No case wording changed, and the mapping digest is still `686cb90f…`. The detail is in [QA-002](QA-002-JOURNEY-TRACEABILITY.md#11-november-2026-fixes-after-the-independent-review-of-the-100-tests).

- **Six blocking findings:** each test now fails if the product drops the required behaviour.
- **31 weak findings:** the tests now drive the product through its pages or HTTP where they used store calls, add a positive control or a contrast beside each denial, and assert product output instead of fixed page copy.
- **Two product changes came out of the review:**
  - A practice response of fewer than five words now gets an "Insufficient evidence" line in its own comparison. F-BUILD-06-B and F-ROADMAP-05-D assert it against a fuller response, which does not get it.
  - The "Test spending ceiling reached" page now links to the member's test units and AI requests.

The formal release run passed on the fixed tests: `2b7c7df4`, 100 of 100, run `29a10b9c-299d-4881-b9b1-82271696de91`. The review's 32 lesser notes were not worked through.

### Known limits accepted by the owner

Two gaps were left after the fixes. On 11 November 2026 the owner decided to record both as known limits and not build them ([decision](https://github.com/deepnative/deep-native-engine/issues/94#issuecomment-6807271423)):

- **F-BUILD-07-D:** a workflow template's supported status is declared by the editor. It is not derived from a failed test record.
- **F-ROADMAP-08-D:** catalog content has no delivery-role field, so role fit is by the member's goal and background only.

### Re-review of the fixes

Three read-only reviewers re-read the PR #827 fixes on main `f918d421` on 11 November 2026, one each for the BUILD, ECO and ROADMAP families, with the two product changes. **They ran nothing:** their verdicts come from reading the tests and the product code.

|                                | Result                                          |
| ------------------------------ | ----------------------------------------------- |
| Blocking findings (6)          | 6 confirmed fixed                               |
| Weak findings (31)             | 28 confirmed fixed, 2 partly fixed, 1 not fixed |
| Regressions or new blocking    | None                                            |
| New weak observations          | 16                                              |
| First review's 32 lesser notes | Outside the fix scope; mostly not addressed     |

- **Partly fixed:** F-ROADMAP-02-A (a refusal with no positive control) and F-ROADMAP-08-D (an assertion that matched nothing the product shows). Both are fixed in the follow-up below. The role-fit part of F-ROADMAP-08-D is the known limit.
- **Not fixed:** F-BUILD-07-D, the other known limit.

**Follow-up fixes.** The reviewers listed 13 items to fix. Each was checked against the code: 12 were real and are fixed, and one (F-ECO-05-A) needed no change because the test's split follows where the product records the rights confirmation. Seven more items are recorded without change. The list is in [QA-002](QA-002-JOURNEY-TRACEABILITY.md#11-november-2026-independent-re-review-of-the-fixes).

- One product change: the "Insufficient evidence" line counts an empty response as no words, and the response that fills a conversation is told the conversation is full, not to respond again.
- A limit of that line, recorded and not fixed: it counts runs of characters between spaces, so five filler words escape it and a sentence in a script without spaces counts as one word.
- The rest are test changes: positive controls, a contrast for participation measures, page actions in place of store calls and hand-built requests, and waits before two database reads.

**These follow-up fixes are self-reviewed.** The delivery session wrote and reviewed them; no independent reviewer has read them. The full gate and the formal release run on the commit that carries them are reported on [#94](https://github.com/deepnative/deep-native-engine/issues/94) and #44.

## Owner acceptance, 11 November 2026

The owner accepted the full-MVP coverage on 11 November 2026, in these words: "accept the 100-test coverage (#94) as demo evidence with its stated limits". The record is on [#94](https://github.com/deepnative/deep-native-engine/issues/94#issuecomment-6809159129), which is now closed.

**What is accepted** (main `c9030536`, [PR #828](https://github.com/deepnative/deep-native-engine/pull/828)), as the record states it:

- Formal run `npm run verify:full-e2e` on `2d66ddab`: 100/100 cases, 94/94 critical, 200 executions on desktop Chromium and Pixel 7, run `4abb5f68-c614-4416-a272-893723b80f02`, mapping digest `686cb90f…` unchanged.
- Independent review by 10 reviewers (6 blocking, 31 weak) fixed in PR #827; read-only re-review by 3 reviewers confirmed all 6 blocking fixes with no regressions; 12 of its 13 follow-up items fixed in PR #828, one judged not real.

**Limits the acceptance carries**, quoted from the record:

- Demo conditions: invented data, simulated AI, no real experts, no payment processing, no signed-in run on the hosted site.
- Known limits accepted by the owner: F-BUILD-07-D (workflow status is editor-declared) and F-ROADMAP-08-D (role fit by goal and background only).
- The "Insufficient evidence" line counts words by whitespace.
- The 12 follow-up fixes in PR #828 are self-reviewed; the re-review ran nothing.
- This is not a launch decision. Launch stays no-go.

**What this acceptance is not.** It accepts the browser coverage as evidence for a demo. It is not a release approval, a launch decision, qualified content or legal review, or the owner's stage decision on the Phase B gate ([#3](https://github.com/deepnative/deep-native-engine/issues/3)). Every limit under [What this report does not establish](#what-this-report-does-not-establish) still stands. The register entries in `tests/e2e/scenarios.json` keep their `outstanding` status, because the gate requires it and no acceptance field exists there.

## Rehearsal walk

A scripted Playwright walk on main `92015e5a`, 11 November 2026 19:25–19:26 UTC (and the same walk, with the same result, on `49713a7d` at 18:36 UTC), on a local listener in test mode with one throwaway in-memory database, plus a second listener on the same database with configured Deep Native Inc. invoicing. Desktop Chrome (1280) and Pixel 7, a separate browser context per actor, a sideways-scroll check and a full-page screenshot on every page. The script is not committed. Nothing was done on the hosted site.

| Walk                                                                                                                                                                                                                                                                                                                  | Desktop | Pixel 7 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| Signed out: home, terms, workflows, programs and the email sign-in page open; My courses, coaching, Download my records and every staff page are refused (401, 303 or 403)                                                                                                                                            | OK      | OK      |
| Three people join as an IT practitioner, a professional in another field and a general learner, and each reaches their own learning space                                                                                                                                                                             | OK      | OK      |
| A member opens the starter lesson, a library lesson and 38 member pages: progress, milestones, practice, evidence, assignments, circles, contributions, events, support, availability, readiness, programs, My courses, account, billing, sharing, allowances and notebooks                                           | OK      | OK      |
| An administrator saves the student's coaching terms (CAD 1,500.00, 90 review minutes, 4 sessions, 25 AI requests); the student sees them on My courses and on the coaching page                                                                                                                                       | OK      | OK      |
| "Your coaching" on My courses lines up with the page heading (x 34 on desktop, 20 on Pixel 7), so the earlier indent is gone                                                                                                                                                                                          | OK      | OK      |
| The student saves a billing recipient; the administrator issues the invoice from Deep Native Inc. with HST (13%), total CAD 1,695.00, records an offline payment, and the balance is CAD 0.00                                                                                                                         | OK      | OK      |
| A platform administrator opens 17 staff pages; `/admin` answers "Administration unavailable" (403) to a local staff credential, because it has its own administrator entry. An operator, editor, reviewer, moderator and coach each open their own page, and the operator is refused the administration console (403) | OK      | OK      |
| Download my records returns format v50 with 78 sections                                                                                                                                                                                                                                                               | OK      | OK      |
| The student deletes the account; the administrator then gets "Student account not found" (404) for that student, and the issued invoice is still there                                                                                                                                                                | OK      | OK      |

82 page visits on each size. No page scrolled sideways and none returned a server error. I looked at the Pixel 7 screenshots of My courses and the paid invoice myself.

The walk is shallow next to the automated register: it opens pages and follows one coaching and billing path. Submitting an assignment, private feedback, circle discussion and moderation, simulated AI practice, support and events were not repeated by hand; they rest on the 334 journeys and 100 cases above, which run on both sizes.

## State of each capability

"Local test" is what the gate exercises. "Hosted demo" is what engine.deepnative.io is configured to do; when this report was written it showed a "Demo site · Test data only" banner on every page. The owner removed that banner on 30 November 2026 and kept demo mode ([#876](https://github.com/deepnative/deep-native-engine/issues/876)).

| Capability                                      | Local test                                                | Hosted demo                                    | Real or live                                          |
| ----------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------- |
| Join, return, learn, save progress              | Tested                                                    | On                                             | No real members; hosted sign-in email was not checked |
| Foundation lessons and assignments              | Tested with the reviewed version 2 pack                   | On                                             | Editorial review only; no qualified sign-off          |
| Assignment submission and private feedback copy | Tested                                                    | On                                             | No real reviewers                                     |
| AI study help and practice                      | Tested with simulated AI                                  | Simulated only (demo mode)                     | No live provider (#783)                               |
| Learning circles, reports and moderation        | Tested                                                    | On                                             | No staffed moderation                                 |
| Member contributions                            | Tested                                                    | On                                             | Contact is info@deepnative.io; no staffed review time |
| Events and attendance                           | Tested                                                    | Registration and scheduling on; attendance off | No real events                                        |
| Support requests                                | Tested                                                    | Staff assignment on; member intake off         | No staffed support                                    |
| Per-student coaching terms and allowances       | Tested                                                    | On                                             | Set by an administrator; no real students             |
| Invoices                                        | Tested, sample and configured (Deep Native Inc., 13% HST) | Sample only: not payable, no email sent        | No real invoice issued                                |
| Payments                                        | Staff-recorded offline payments tested                    | Same                                           | No payment processing, by owner decision              |
| Expert sessions and booking                     | Sample holds only                                         | Sample holds only                              | No booking engine, no experts (#784)                  |
| Formal assessment and appeal                    | Not built                                                 | Not built                                      | Parked (#648)                                         |
| Download my records and account deletion        | Tested                                                    | On                                             | Hosted storage and backup erasure not reconciled      |
| Staff sign-in                                   | Tested with local staff credentials                       | On                                             | No production identity provider                       |

## Open defects and gaps

No release-blocking product defect is open from the gate, the release run or the walk. Open items:

- **Two known limits, accepted by the owner and not built:** a template's supported status is declared by the editor (F-BUILD-07-D), and catalog content has no delivery-role field (F-ROADMAP-08-D).
- **Follow-up fixes from the re-review are self-reviewed**, and seven recorded observations are left as they are (QA-002).
- **The five-word rule for a sparse practice response** counts runs of characters between spaces.
- **Metrics disclosure.** A reviewed production disclosure policy and a repeated-snapshot inference check were never done (QA-004 row M17). No issue is parked for this; it needs the privacy review on #12 before real data.
- **Nothing checked at all** for AI context injection (QA-004 M11, #783) and the formal review transaction (M22, #648), because neither exists.
- **Cosmetic, not fixed:** on Pixel 7 the "Local enrollment simulation" note on My courses has no gap under the header line, and the invoice's payment table is wider than the screen and scrolls inside its own box.
- **Human coverage:** no reviewer, coach, moderator, operator or support person is staffed. info@deepnative.io is the only contact. No response time is promised.

The final state of each risk row is in [QA-004](QA-004-RISK-TEST-MATRIX.md#final-state-of-every-row-11-november-2026).

## Acceptance criteria of #44

| Criterion                                                                                                  | State                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run all applicable source journeys plus ECO-01 to ECO-08 for IT, non-IT professional and general learners  | Done with invented data: the full-MVP register covers the ROADMAP, BUILD and ECO families, and the walk used all three starting points. The six cases the review found unproven are fixed, and the read-only re-review confirmed all six. |
| Desktop, mobile and keyboard checks cover complete flows                                                   | Desktop Chromium and Pixel 7 cover every journey. Keyboard is covered only by L53 and the accessibility spec ([QA-005](QA-005-LOCAL-KEYBOARD.md)); the owner excluded wider accessibility work from this release.                         |
| Report live, test, manual and disabled state separately; defects and human-coverage gaps explicit          | The tables above.                                                                                                                                                                                                                         |
| First slice alone fails this gate                                                                          | Yes, see above.                                                                                                                                                                                                                           |
| At least 99% journey coverage, 100% critical, all required tests passing, at least 99% on each unit metric | Met by the automated counts above. "Passing" was not the same as "proven" for six cases until the fixes, which the re-review confirmed. The owner accepted this coverage as demo evidence, with its stated limits, on 11 November 2026.   |

## What a release would still need

1. If the owner wants it, an independent read of the follow-up fixes made after the re-review ([#94](https://github.com/deepnative/deep-native-engine/issues/94)).
2. Done as far as a demo goes: the owner accepted the full-MVP coverage as demo evidence with its limits, including the two known limits, on 11 November 2026 ([#94](https://github.com/deepnative/deep-native-engine/issues/94#issuecomment-6809159129)). A release would still need the owner's stage decision on the Phase B gate ([#3](https://github.com/deepnative/deep-native-engine/issues/3)) and a launch decision; neither has been made.
3. Launch prerequisites: legal review of the terms, the Azure backup setting, a production restore rehearsal and hosted storage reconciliation (#12, #45).
4. A signed-in demonstration on the hosted site by someone allowed to sign in there.
5. Decisions to unpark live AI (#783), real experts (#784) and formal assessment (#648), if they are wanted.

This report is evidence for the Phase B gate ([#3](https://github.com/deepnative/deep-native-engine/issues/3)). It is not a launch decision.
