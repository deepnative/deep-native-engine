import { OPERATOR_STATEMENT } from "./customer-market.ts";
import { ASSIGNMENT_COPY_RETENTION } from "./assignment-evidence-values.ts";
import { BACKUP_RETENTION_DAYS } from "./retention.ts";
import { deletionKept, escape, page } from "./views.ts";
import { demoSiteOn } from "./hosting-presentation.ts";

// #12 owner decisions of 9 and 10 November 2026: the demo site's drafted text,
// accepted for the demo only. #892 (owner, 30 Nov 2026): the site is launched
// for internal users and needs no legal review, so any site that is not the
// demo site shows the same facts without the demo wording. Plain facts.
export const SERVICE_CONTACT = "info@deepnative.io";

const contact = `<a href="mailto:${SERVICE_CONTACT}">${SERVICE_CONTACT}</a>`;

const DEMO_HEADING = `<p class="eyebrow">DEMO TERMS · NOT LEGALLY REVIEWED</p><h1>Terms and privacy for this demo</h1><p class="lead" role="note"><strong>Accepted by Deep Native Inc. for this demo only. Not legally reviewed.</strong></p><p>Deep Native Engine has not launched. This is a demo with test data only, so don't enter real personal, client or payment details. A qualified legal review is needed before any launch, and these terms may change after it.</p>`;
// LAUNCH-02 (#892): the launched site's heading. The facts below are the same.
const SITE_HEADING = `<p class="eyebrow">TERMS AND PRIVACY</p><h1>Terms and privacy</h1><p class="lead" role="note">These terms cover your use of Deep Native Engine, run by Deep Native Inc. They may change; this page always shows the current version.</p>`;

/** TERMS-01..03, LAUNCH-02/03: one public page for the terms and privacy. */
export function termsPage() {
  return page(
    "Terms and privacy",
    `<section class="reading">${demoSiteOn() ? DEMO_HEADING : SITE_HEADING}
<h2>Who runs it</h2><p>${escape(OPERATOR_STATEMENT)}</p>
<h2>Your account and work</h2><p>What you save stays private to your account until you choose to share it. You can download your records or delete your account from My account.</p><p>If you share a member contribution, other signed-in members can read it until you withdraw sharing or delete your account. Withdrawing or deleting removes it and its attribution straight away. Copies someone already saved can't be recalled.</p><p>${ASSIGNMENT_COPY_RETENTION}</p>
<h2>AI agents</h2><p>Where agent access is switched on, two things apply. You can let an AI agent you run read your own account with an agent key from My account; what it reads is sent to the AI service you use it with. An administrator may use an AI agent to read student records here. What that agent reads is sent to the AI service the administrator uses. A member's agent can read what that member can read in a circle discussion and among contributions shared with members, so what you post or share there may be sent to the AI service another member uses, under your circle pseudonym or the attribution you chose. An agent reads only, unless the person whose key it is chose to let it make changes: then it can make some of the changes that person could make on these pages, and each one is recorded. An administrator's agent is allowed for a limited time, and each time is recorded.</p>
<h2>No recording</h2><p>Sessions, coaching, events and circles are not recorded. No audio or video is captured.</p>
<h2>Backups and deletion</h2><p>Database backups are kept for up to ${BACKUP_RETENTION_DAYS} days, then they expire. Deleting your account removes it from the service straight away, except for the records below. Copies in backups go when those backups expire, within ${BACKUP_RETENTION_DAYS} days.</p>${deletionKept()}
<h2>AI and payments</h2><p>No AI provider is connected; AI results here are simulated. The service takes no card or bank details.</p>
<h2>Contact</h2><p>For privacy questions, support, or to report a problem in a circle or shared space, email ${contact}.</p></section>`,
  );
}
