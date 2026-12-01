/**
 * #860 option C (owner, 30 November 2026): users are internal and there are
 * no experts yet (#784), so the hosted site offers no reviewer, operator,
 * moderator or editor flows: not their pages, not the administrator pages
 * that assign work to those roles or grant them time, and not the
 * paste-a-credential staff sign-in that is the only way into those roles.
 * The local preview keeps every flow.
 *
 * Administrators keep their own support desk (ADMSUP-01..04, #39): the
 * intake inbox, "Answer this request myself", the request they took, its
 * history and revocation. Only handing a request to an operator, and the
 * operator's own assignment reference, are hidden.
 */
const HIDDEN = [
  /^\/staff\/sign-in\/?$/i,
  /^\/(?:editor|review|moderate)(?:\/|$)/i,
  /^\/operator\/(?:support-time|support-time-grants|sample-assignments|workflow-reviews|circle-grants|review-time-grants|assignment-id)(?:\/|$)/i,
  /^\/operator\/support-assignment\/(?:check|assign)\/?$/i,
];
export function hiddenOnHostedSite(path: string): boolean {
  return HIDDEN.some((pattern) => pattern.test(path));
}
export const NOT_OFFERED_BODY =
  '<section class="error-page"><h1>Not offered on this site</h1><p class="lead">This tool isn’t offered on this site for now. Administrators work from Administration.</p><a class="button" href="/">Home</a></section>';
