import { expect, it } from "vitest";
import { starterGuidanceExample } from "../../src/starter-guidance-views.ts";
import { withAdministration } from "../../src/administration-presentation.ts";
import { withCurrentPath } from "../../src/navigation-presentation.ts";
import { withAccountView, type AccountRole } from "../../src/account-view.ts";
import { withHosting } from "../../src/hosting-presentation.ts";
import {
  accountPage,
  dashboard,
  deleteAccountPage,
  deleteConfirmed,
  page,
} from "../../src/views.ts";

const views = (view: AccountRole) => ({
  roles: ["student", "coach", "admin"] as AccountRole[],
  view,
  csrf: "c".repeat(64),
});
it("NAV-01 exposes account, logout, coaching and administration in shared navigation", () => {
  const nav = (view: AccountRole) =>
    withAdministration(true, () =>
      withAccountView(views(view), () => page("Learning", "<h1>Learning</h1>")),
    ).match(
      /<nav[^>]*aria-label="Main navigation"[^>]*>([\s\S]*?)<\/nav>/,
    )?.[1];
  const navigation = nav("student");
  expect(navigation).toBeDefined();
  expect(navigation).toContain('href="/account/coaching">Coaching</a>');
  for (const path of [
    "/learn",
    "/account",
    "/account/coaching",
    "/account/sign-out",
  ])
    expect(navigation).toContain(`href="${path}"`);
  // ROLES-02: Administration belongs to the admin view's header.
  expect(nav("admin")).toContain('href="/admin">Admin</a>');
  const guidance = (view: AccountRole) =>
    withAdministration(true, () =>
      withAccountView(views(view), () => starterGuidanceExample("everyday")),
    );
  for (const path of ["/account", "/account/sign-out", "/account/coaching"])
    expect(guidance("student")).toContain(`href="${path}"`);
  expect(guidance("admin")).toContain('href="/admin"');
  expect(guidance("coach")).toContain('href="/coach"');
});
it.each(["unlinked", "unavailable"] as const)(
  "NAV-03 makes logout available to %s accounts",
  (status) => {
    const html = accountPage(
      { id: "invented", background: "explorer", goal: "everyday" },
      "a".repeat(64),
      status,
    );
    expect(html).toContain('href="/account/sign-out"');
    expect(html).not.toContain("Sign-out requires a verified email");
  },
);
it.each(["linked", "unlinked", "unavailable"] as const)(
  "ACCT-LAYOUT-02 renders the %s account page in its own account layout",
  (status) => {
    const html = withAdministration(true, () =>
      accountPage(
        { id: "invented", background: "explorer", goal: "everyday" },
        "a".repeat(64),
        status,
      ),
    );
    const main = html.match(/<main id="main">([\s\S]*)<\/main>/)?.[1] ?? "";
    expect(main).toMatch(/^<div class="account-page">/);
    expect(main).not.toContain('class="reading"');
    expect(main).toMatch(
      /<section class="account-recovery"[^>]*><h2>(Verified email linked|This browser only|Email recovery is unavailable)<\/h2>/,
    );
    // #846 ACCOUNT-01: the header carries the destinations; no button row.
    expect(main).not.toContain('class="account-links"');
    // The two buttons are the export and (#911) the delete confirmation page.
    expect(
      [...main.matchAll(/<a class="button secondary" href="([^"]+)"/g)].map(
        (m) => m[1],
      ),
    ).toEqual(["/member/export", "/account/delete"]);
  },
);
it.each(["linked", "unlinked", "unavailable"] as const)(
  "NAV-05 hides Administration from the %s account page when entry is off",
  (status) => {
    const render = () =>
      accountPage(
        { id: "invented", background: "explorer", goal: "everyday" },
        "a".repeat(64),
        status,
      );
    expect(withAdministration(false, render)).not.toContain('href="/admin"');
    expect(withAdministration(false, render)).toContain(
      'href="/account/coaching">Coaching</a>',
    );
    expect(withAdministration(true, render)).toContain('href="/admin"');
  },
);
it.each([
  ["/learn", "Learning"],
  ["/learn/notebooks", "Learning"],
  ["/account", "Account"],
  ["/account/purchases", "Account"],
  ["/account/coaching", "Coaching"],
  ["/account/coaching/save", "Coaching"],
  ["/admin", "Admin"],
  ["/operator/coaching", "Admin"],
  ["/account/sign-out", "Sign out"],
  ["/readiness", null],
])("NAV-07 marks only the header destination that owns %s", (path, label) => {
  const html = withAdministration(true, () =>
    withAccountView(views(label === "Admin" ? "admin" : "student"), () =>
      withCurrentPath(path, () => page("Page", "<h1>Page</h1>")),
    ),
  );
  const current = [...html.matchAll(/aria-current="page">([^<]+)</g)].map(
    (m) => m[1],
  );
  expect(current).toEqual(label ? [label] : []);
});
it("NAV-07 marks nothing when rendered outside a request", () => {
  expect(page("Page", "<h1>Page</h1>")).not.toContain("aria-current");
});

const member = { id: "invented", background: "explorer", goal: "everyday" };
const accountText = (
  status: "linked" | "unlinked" | "unavailable",
  passwordSet = false,
) =>
  accountPage(member as never, "a".repeat(64), status, passwordSet)
    .match(/<main id="main">([\s\S]*)<\/main>/)![1]!
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
const statuses = [
  ["linked", false],
  ["unlinked", true],
  ["unlinked", false],
  ["unavailable", false],
] as const;

it.each(statuses)(
  "ACCT-PLAIN-02 hosted %s account page (password %s) has no local-preview wording",
  (status, passwordSet) => {
    const hosted = withHosting(true, () => accountText(status, passwordSet));
    // #911: My account links to the confirmation page, with no checkbox.
    expect(hosted).toContain("Delete my account");
    expect(hosted).toContain("Appointments are not scheduled here.");
    expect(hosted).not.toMatch(/preview/i);
    const local = withHosting(false, () => accountText(status, passwordSet));
    expect(local).toContain("Delete this preview");
    expect(local).toContain("This preview does not schedule appointments.");
  },
);
it.each(statuses)(
  "ACCT-PLAIN-03/#846 ACCOUNT-01 the %s account page (password %s) leaves signing out to the header",
  (status, passwordSet) => {
    const html = accountPage(
      member as never,
      "a".repeat(64),
      status,
      passwordSet,
    );
    const main = html.match(/<main id="main">([\s\S]*)<\/main>/)![1]!;
    expect(main).not.toContain("Sign out");
    expect(main).not.toContain("/account/sign-out");
    expect(html).toContain('<a href="/account/sign-out">Sign out</a>');
  },
);
it.each(statuses)(
  "ACCT-PLAIN-04 %s account page (password %s) avoids technical terms",
  (status, passwordSet) => {
    const text = accountText(status, passwordSet);
    for (const term of [
      /\btoken\b/i,
      /\bcookies?\b/i,
      /\bsession\b/i,
      /self-reported/i,
      /location-style/i,
      /verified identity/i,
      /ending access/i,
      /grant staff/i,
    ])
      expect(text).not.toMatch(term);
  },
);
it("ACCT-PLAIN-05 the export paragraph lists the same records in plain language", () => {
  const paragraph = withHosting(true, () =>
    dashboard(member as never, undefined, "a".repeat(64)),
  )
    .match(/<a href="\/member\/export">[\s\S]*?<\/p>/)![0]
    .replace(/<[^>]+>/g, "");
  expect(paragraph).toBe(
    "Download my structured records. You get JSON files with your current profile, learning, plans and saved proposal records. Evidence samples download separately. Each file holds up to 100 records and 256 KiB, and shows your records as they are when you download it. It includes when staff opened your work. It leaves out other audit records, billing records, files made from your evidence, copies held by service providers and backups.",
  );
});

// #40 ERASE-06: before deleting, a member reads what stays afterwards.
const KEPT_AFTER_DELETION = [
  "Deleting removes your profile, learning records, saved work, files and sharing choices, and signs you out on every browser.",
  "Some records stay after deletion:",
  // #12 RETAIN-01: the owner set six-year billing retention on 10 Nov 2026.
  "Issued invoices and the payments and refunds recorded against them are kept after the account is deleted, following Canada Revenue Agency record-keeping rules: until December 31, 6 years after the tax year of the invoice (Deep Native Inc.'s tax year ends on December 31). An invoice from 2026 is kept until December 31, 2032. Then the invoice and its payment records are removed automatically.",
  "They hold only what the invoice needs: its number and date, the issuer, the billing name, company and email, the items, amounts and tax, whether it was voided, and the payments and refunds recorded.",
  "Change history entries for staff changes to your coaches or billing, with your student reference and any amount, but no name or email.",
  "A note that an administrator looked up your email address, which keeps a fingerprint of the address, not the address.",
  "Counts that limit repeated sign-in and email attempts, tied to a fingerprint of your email address. Later sign-in activity on the site clears them once they are a day or 30 days old.",
  "A coach or administrator role you were given stays with your email address until an administrator removes it.",
  // #12 TERMS-05: the owner set 30-day backup retention on 9 Nov 2026.
  "Copies in service backups are kept for up to 30 days, then they expire.",
];
it.each([true, false])(
  "ERASE-06 the account page (hosted %s) says what stays after deletion before the delete button",
  (hosted) => {
    const text = withHosting(hosted, () => accountText("linked"));
    const section = text.slice(text.indexOf("Delete your account"));
    let at = 0;
    for (const sentence of KEPT_AFTER_DELETION) {
      const found = section.indexOf(sentence, at);
      expect(found, sentence).toBeGreaterThanOrEqual(at);
      at = found + sentence.length;
    }
    expect(
      section.indexOf(hosted ? "Delete my account" : "Delete this preview"),
    ).toBeGreaterThan(at);
    if (hosted) expect(section).not.toMatch(/preview/i);
  },
);
it("ERASE-06/#846 PROFILE-01 the learning path has no delete form of its own", () => {
  const html = withHosting(true, () =>
    dashboard(member as never, undefined, "a".repeat(64)),
  );
  expect(html).not.toContain('action="/delete"');
  expect(html).not.toContain("deletion-note");
  expect(html).not.toContain("Delete my account");
});

// #911 (owner, 1 December 2026): the separate page before a student deletes.
const deletePageText = (unpaid: number | null, error = false) =>
  withHosting(true, () => deleteAccountPage("a".repeat(64), unpaid, error))
    .match(/<main id="main">([\s\S]*)<\/main>/)![1]!
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ ([.,:?])/g, "$1");
it("DELCONF-02 the confirmation page lists what is deleted and kept, and warns only about unpaid invoices", () => {
  const text = deletePageText(0);
  for (const sentence of [
    "Delete your account?",
    "This cannot be undone.",
    "What is deleted",
    "Your profile and billing details",
    "Your saved work, files and sharing choices",
    "Your coaching hours and drafts",
    "You are signed out on every browser.",
    "What is kept",
    "Issued invoices, for 6 years for tax records, no longer linked to your account",
    "Backup copies, for up to 30 days, then they expire",
    "Everything that is kept",
    ...KEPT_AFTER_DELETION,
    "Type DELETE to confirm",
    "Permanently delete my account",
    "Keep my account",
  ])
    expect(text, sentence).toContain(sentence);
  expect(text).not.toMatch(/preview|unpaid/i);
  expect(deletePageText(1)).toContain(
    "You have an unpaid invoice Deleting your account does not cancel it: it stays owing and is kept. Contact info@deepnative.io about paying it.",
  );
  expect(deletePageText(3)).toContain(
    "You have 3 unpaid invoices Deleting your account does not cancel them: they stay owing and are kept. Contact info@deepnative.io about paying them.",
  );
  // Unknown: a conditional reminder, never silence.
  expect(deletePageText(null)).toContain(
    "If you have unpaid invoices, deleting does not cancel them: they stay owing and are kept. Contact info@deepnative.io about paying them.",
  );
  const html = withHosting(true, () => deleteAccountPage("a".repeat(64), 0));
  expect(html).toContain(
    '<form class="delete-confirm-form" method="post" action="/delete">',
  );
  expect(html).toContain('name="csrf" value="' + "a".repeat(64) + '"');
  expect(html).toContain(
    '<a class="button secondary" href="/account#your-data">Keep my account</a>',
  );
  expect(html).not.toContain('type="checkbox"');
  expect(html).not.toContain("aria-invalid");
  const error = withHosting(true, () =>
    deleteAccountPage("a".repeat(64), 0, true),
  );
  expect(error).toContain("<title>Error in your delete confirmation");
  expect(error).toContain('role="alert"');
  expect(error).toContain('aria-invalid="true"');
  expect(error).toContain(
    'aria-describedby="delete_confirm_help delete_confirm_error"',
  );
  expect(deletePageText(0, true)).toContain(
    "Type DELETE in capital letters to delete your account. Nothing was deleted.",
  );
});
it("DELCONF-03 only DELETE, trimmed and case-sensitive, confirms", () => {
  for (const value of ["DELETE", " DELETE ", "\tDELETE\n"])
    expect(deleteConfirmed(value), value).toBe(true);
  for (const value of [
    undefined,
    "",
    "delete",
    "Delete",
    "DELETED",
    "DE LETE",
    "yes",
    ["DELETE"],
    1,
  ])
    expect(deleteConfirmed(value), String(value)).toBe(false);
});
