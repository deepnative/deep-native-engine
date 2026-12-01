import { AsyncLocalStorage } from "node:async_hooks";

// Rendering follows this request's validated runtime, including async errors.
// A hostname, forwarded header or another app instance cannot select hosting.
const hosting = new AsyncLocalStorage<boolean>();
export function withHosting<T>(hosted: boolean, render: () => T): T {
  return hosting.run(hosted, render);
}
/** True while rendering for the hosted site. */
export function hostedSite(): boolean {
  return hosting.getStore() === true;
}
export function hostingText(local: string, hosted: string): string {
  return hosting.getStore() === true ? hosted : local;
}
/**
 * LAUNCH-02..05 (#892): only a site that runs as the demo site (DNE_DEMO_SITE)
 * says it is a demo or holds test data. The owner launched the hosted site on
 * 30 Nov 2026, so any other site reads as the real service.
 */
const demoSite = new AsyncLocalStorage<boolean>();
export function withDemoSite<T>(enabled: boolean, render: () => T): T {
  return demoSite.run(enabled, render);
}
export function demoSiteOn(): boolean {
  return demoSite.getStore() === true;
}
/** Staff snapshot eyebrows: local preview, the demo site, or the real site. */
export function staffRecordsLabel(): string {
  return hostingText(
    "PREVIEW RECORDS",
    demoSiteOn() ? "TEST DATA" : "SITE RECORDS",
  );
}
/**
 * #717 Event text is versioned content, and titles are also stored in saved
 * registrations, so hosted pages reword it when shown and the records stay as
 * they are. Text with no entry here reads the same on every site.
 */
const HOSTED_EVENT_TEXT = new Map([
  ["Read a synthetic example", "Read an invented example"],
  ["Local event registration rehearsal", "Event registration practice"],
  ["Local platform administrator", "Platform administrator"],
]);
export function eventText(text: string): string {
  return hostingText(text, HOSTED_EVENT_TEXT.get(text) ?? text);
}
/**
 * #730 Provided-sample labels and practice comparisons are saved or exported as
 * written, so hosted pages reword them when shown. Only the fixed start and end
 * of a comparison change, never the member's or the source's words between them.
 */
export function providedSampleLabel(label: string): string {
  return hostingText(label, "Provided invented example · unreviewed");
}
export function practiceComparison(saved: string): string {
  return hostingText(
    saved,
    saved
      .replace(
        /^Simulation — unreviewed local comparison\./,
        "Simulation — unreviewed comparison.",
      )
      .replace(
        /This deterministic comparison (does not verify accuracy and cannot judge competence\. Uncertainty remains; no qualified review has occurred\.)(\n[^\n]*)?$/,
        "This comparison $1$2",
      ),
  );
}
export function privateRecordsLabel(): string {
  return hostingText(
    "Download private preview records",
    "Download my private records",
  );
}
/**
 * #653 Members may use real information on hosted private learning forms. The
 * local preview still takes invented data only, and this request's validated
 * runtime is the only thing that selects between them.
 */
export function inventedInputOnly(): boolean {
  return hosting.getStore() !== true;
}
// WFB-NORMAL-03 (#115): proposal pages follow whether member contributions
// (intake, editorial acceptance and member sharing) are on for this app.
const contributions = new AsyncLocalStorage<boolean>();
export function withMemberContributions<T>(
  enabled: boolean,
  render: () => T,
): T {
  return contributions.run(enabled, render);
}
export function memberContributionsOn(): boolean {
  return contributions.getStore() === true;
}
