# Verified owner administration

Only verified member identities holding the stored **admin** role may enter administration; migration094 seeds it for **shi@deepnative.io** and **tom@deepnative.io** only, and both entry and the shared `authorized_staff_profiles` fence read it ([account types](ACCOUNT-TYPES.md)). Addresses use the existing email verifier's lowercase/outer-whitespace normalization; aliases, lookalikes, a matching domain or an address typed into a form grant nothing. This is a synthetic-preview capability, not payment activation or commercial readiness.

## Owner journey

1. Sign into the existing learning account using its verified selected email. An unlinked account can use **Link an email** and confirm the ordinary one-use link. This never merges accounts or replaces an existing linked identity.
2. Open **My account → Administration**, then deliberately choose **Enter administration**. A separate HttpOnly staff cookie represents a server-checked session lasting at most eight hours and never beyond the member session. The learner cookie and saved work remain unchanged.
3. Use **Courses and invoices** to compose the already-supported course bundle proposals. Member acceptance, invoice state and access remain distinct; entering administration creates no proposal, enrollment, invoice or charge.
4. **End administration for this sign-in** revokes its bindings. **Sign out of staff tools** (on More) does the same for an administrator and returns to Administration ([#872](https://github.com/deepnative/deep-native-engine/issues/872)); an administration page opened afterwards says to enter administration, not to open staff sign-in. Signing out of the member account also makes its old administrator credentials unusable, including copied old cookies. A new email sign-in requires deliberate new administrator entry; authority is never silently renewed.

If entry cannot be confirmed, no credential is returned and no operation is automatically replayed. Inspect the current administration page. End the uncertain session deliberately before entering again.

**When the session has ended ([#861](https://github.com/deepnative/deep-native-engine/issues/861), owner decision of 30 November 2026).** A form on an administration page (`/operator`) submitted after the session ended, whether the browser has dropped the staff cookie at the natural end or the cookie is still there but its session expired or was ended, gets one page: **Your administrator session has ended**, nothing was changed, with **Open Administration**. It comes before any form's own checks, so coaching, invoice and role forms all say the same; a still-current session goes through, and a session check that can't be read leaves the form to answer. A student's own stale form keeps the existing refresh message. **Enter administration** now ends this sign-in's expired session by itself and enters, so there is no Enter, refusal, End, Enter loop; a session that is still running (for example, an entry whose confirmation was lost) must still be ended deliberately first. Database/network failure is not proof of rollback. Real owner inbox verification and hosted acceptance must be observed separately from invented local tests.

## Enforcement and preservation

Migration083 adds `administrator_sessions` and the shared `authorized_staff_profiles` read view. It preserves physical staff profiles, principals, grants, audit records, member work and invoice history. Every application staff-profile authorization read uses the view. Non-administrator staff roles retain their existing scoped checks; an administrator needs a current verified selected member, current member token hash, non-deleting workspace and unrevoked finite binding. Materialized fences acquire member, workspace, identity and binding row locks in that order, matching signout and explicit ending. A reproduced native ending/read deadlock regression checks that revocation completes and the waiting read is denied. Existing actor expiry/deadline checks still apply.

Legacy/unattributed administrator tokens are intentionally denied, including direct backend reads, invoice writes and grant operations. Private CLI bootstrap alone no longer establishes usable administrator authority. Neither profile metadata nor a staff sign-in page can create the verified binding. Migration applies no grandfathered bindings and deletes no historical records. Inventory existing hosted authority before release; use only the normal Azure preservation/release workflow.

Local test/rehearsal setup explicitly models verified synthetic authority in newly generated loopback-only databases. Those identities and credentials do not exist in the hosted database, send no email and prove no real owner inbox possession. Historical-schema tests model the original pre-identity surface only in their isolated legacy schemas; the current migration replaces that surface and requires explicit verified authority thereafter. There is no runtime test bypass or configurable domain-wide administrator policy.

## Acceptance map

| Contract                                                        | Evidence                                                                                           |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| ADMINONLY01 verified deliberate finite entry                    | `tests/unit/administrator-entry.test.ts`, native administrator-entry, browser L269                 |
| ADMINONLY02 exact identity and request denial                   | entry/route unit tests, native administrator-entry, browser L270                                   |
| ADMINONLY03 legacy/revoked/expired denial and serialization     | staff-entry unit, native administrator-entry, shared authorization regressions, browsers L270–L271 |
| ADMINONLY04 retained learner identity/work and signout          | native administrator-entry, browsers L269/L271                                                     |
| ADMINONLY05 unknown transaction outcome and deliberate recovery | entry/route unit tests, native administrator-entry, browser L272                                   |
| ADMINEXP-03 stale form after the cookie expired names the cause | `tests/unit/app.test.ts`, browser L348                                                             |
| ADMINEXP-04 the same on coaching, invoice and role forms        | `tests/unit/app.test.ts`, `tests/unit/coaching-routes.test.ts`, browser L348                       |
| ADMINEXP-05 a student's stale form keeps the refresh message    | `tests/unit/app.test.ts`, browser L348                                                             |
| ADMINEXP-06 Enter ends an expired session by itself             | `tests/unit/administrator-entry.test.ts`, native administrator-entry, browser L348                 |
| ADMINNAV-01 every administrator page is in the menu or removed  | `tests/unit/program-routes.test.ts`, browser L349                                                  |
| ADMINNAV-02 Sign out of staff tools ends administration         | `tests/unit/staff-entry-security.test.ts`, browser L349                                            |
| ADMINNAV-03 a closed administration page points to Enter        | `tests/unit/app.test.ts`, browser L349                                                             |

These are executable scenario mappings, not a claim that a particular revision has passed or deployed. Consult issue565's original verification and release evidence. Console570 and billing profiles571 are separate dependent features. Payable invoices, invoice email, payments, new providers and qualified/full-MVP acceptance remain outside this slice.
