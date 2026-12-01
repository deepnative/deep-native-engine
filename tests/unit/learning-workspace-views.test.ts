import { withAdministration } from "../../src/administration-presentation.ts";
import { expect, it } from "vitest";
import { withAccountView } from "../../src/account-view.ts";
import { learningWorkspacePage } from "../../src/learning-workspace-views.ts";
import { LEARNING_WORKSPACE_ASSET_BASE } from "../../src/learning-workspace-assets.ts";

it("LWORK-01/07 gives the account reader its private context and preserves earlier learning and account recovery", () => {
  for (const route of ["everyday", "work", "technical"] as const) {
    const html = withAdministration(true, () =>
      learningWorkspacePage(route, '"<unsafe>'),
    );
    expect(html).toContain(`data-workspace-route="${route}"`);
    expect(html).toContain(
      `data-workspace-module-base="${LEARNING_WORKSPACE_ASSET_BASE}"`,
    );
    expect(html).toContain('data-workspace-csrf="&quot;&lt;unsafe&gt;"');
    expect(html).toContain(`${LEARNING_WORKSPACE_ASSET_BASE}/style.css`);
    expect(html).toContain('src="/assets/learning-workspace.js"');
    expect(html).toContain('aria-label="Account and learning services"');
    expect(html).toContain('class="workspace-brand"');
    expect(html).toContain('aria-label="Deep Native learning home"');
    for (const path of [
      "/account",
      "/account/sign-out",
      "/account/coaching",
      "/learn/notebooks",
      "/learn/records",
      "/my-courses",
      "/support",
      "/member/export",
    ])
      expect(html).toContain(`href="${path}"`);
    expect(html).toContain("Signed in");
    // ROLES-02: Administration is the admin view's header link.
    expect(
      withAccountView(
        { roles: ["student", "admin"], view: "admin", csrf: "c".repeat(64) },
        () => learningWorkspacePage(route, "x"),
      ),
    ).toContain('href="/admin"');
    expect(html).toContain("<noscript>");
    expect(html).not.toContain("local-entry.mjs");
  }
});

it("#867 WORDING-03 the workspace header uses the standard page names", () => {
  const html = learningWorkspacePage("everyday", "x");
  expect(html).toContain('<a href="/account">Account</a>');
  expect(html).toContain('<a href="/support">Support</a>');
  expect(html).not.toMatch(/>My account<\/a>|>Course support<\/a>/);
});
