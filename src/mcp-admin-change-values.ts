import type { ToolResult } from "./mcp-protocol.ts";
import { refused } from "./mcp-tools.ts";
import { says } from "./mcp-write-tools.ts";

// #932, #935: what the administrator write tools share, kept apart so the
// two tool modules don't depend on each other.
export const ADMIN_CHANGES_ENDED =
  "Nothing was changed: administrator changes aren't allowed for this key right now. An administrator can allow them on Agent access while administration is open.";
const GONE =
  "Nothing was changed. Either administrator tools are no longer allowed for this key, or that student's account is no longer active.";
export const line = (value: unknown, most: number) =>
  typeof value === "string" && value.trim().length >= 1 && value.length <= most;

/** A read that was refused, in the words the read tools use. */
export function unread(kind: string, namedStudent = false): ToolResult {
  if (kind === "denied") return says(namedStudent ? GONE : ADMIN_CHANGES_ENDED);
  return refused(
    kind === "invalid" || kind === "not-found" || kind === "conflict"
      ? kind
      : "unavailable",
  );
}
export const STUDENT = {
  type: "string",
  description: "The student's reference, from admin_list_students.",
};
export const REASON = {
  type: "string",
  description:
    "Why, in up to 500 characters. Change history keeps it; the student does not see it.",
};
