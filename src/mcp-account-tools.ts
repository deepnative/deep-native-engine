import type { LearnerProfile } from "./content.ts";
import type { ToolDescription, ToolResult } from "./mcp-protocol.ts";
import type * as Reads from "./mcp-tools.ts";
import type * as Writes from "./mcp-write-tools.ts";
import type { WriteTool } from "./mcp-write-tools.ts";
import {
  RECORD_ACCESS_DAYS,
  RECORD_SCOPES,
  isRecordScope,
  type MemberRecordAccess,
  type RecordAccessEntry,
  type RecordScope,
} from "./member-record-access.ts";
import {
  RECORD_SCOPE_DETAILS,
  RECORD_SCOPE_NAMES,
} from "./member-record-access-views.ts";
import type { MemberSharing } from "./member-sharing.ts";
import type { Store } from "./store.ts";
import { profileEdit, type Fields } from "./validation.ts";

/**
 * #941 (slice 7 of #915): a student's own account settings through their
 * agent key: who can see their work, when staff opened it, which records
 * operators may download, and their profile. Each tool calls the store
 * method its page calls, as the key's owner. The profile goes through the
 * profile form's own parser. Allowing operator downloads widens who can read
 * the student's records, so it takes two calls; stopping one and updating
 * the profile take one.
 *
 * As with the support and notebook tools, the modules that list these hand
 * in the helpers they share, so this module loads none of them.
 */
export interface AccountStores {
  sharing?: Pick<MemberSharing, "summary" | "staffAccess">;
  recordAccess?: Pick<MemberRecordAccess, "list" | "grant" | "revoke">;
  profiles?: Pick<Store, "session" | "updateProfile">;
}
export type AccountReadKit = Pick<
  typeof Reads,
  "data" | "exactly" | "refused" | "READ_ONLY"
>;
export type AccountWriteKit = Pick<typeof Reads, "refused"> &
  Pick<typeof Writes, "CODE" | "TWO_CALLS" | "changing">;
interface ReadTool extends ToolDescription {
  run(
    stores: AccountStores,
    token: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult>;
}
type Write<B> = WriteTool<B, AccountStores>;
const write = <B>(definition: Write<B>) =>
  definition as unknown as Write<unknown>;

const says = (text: string): ToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});
const NO_ARGUMENTS = {
  type: "object" as const,
  properties: {},
  additionalProperties: false as const,
};
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KINDS = Object.keys(RECORD_SCOPES) as RecordScope[];
const KIND = {
  type: "string",
  enum: KINDS,
  description: "The kind of record: learning, support or billing.",
};

/** What a student's key reads about their own account's sharing. */
export function accountReads({
  data,
  exactly,
  refused,
  READ_ONLY,
}: AccountReadKit): ReadTool[] {
  return [
    {
      name: "get_sharing",
      title: "Who can see my work",
      description:
        "What the student is sharing right now, as their Who can see my work page states it: circles joined and posts other members can read, work sent for review, their coaches' display names (null for a coach who hasn't chosen one), and how many staff have access to their private work. It changes nothing.",
      inputSchema: NO_ARGUMENTS,
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, {})) return refused("invalid");
        if (!stores.sharing) return refused("not-set-up");
        const result = await stores.sharing.summary(token);
        if (result.kind !== "ready") return refused(result.kind);
        const v = result.value;
        return data({
          circles: v.circles.map(({ id, ...circle }) => ({
            circleId: id,
            ...circle,
          })),
          evidenceAllowedForReview: v.evidence,
          workflowNotesInReview: v.workflowReviews,
          eventAttendancePermissions: v.eventPermissions,
          openSupportRequests: v.openSupport,
          publishedContributions: v.publishedContributions,
          coaches: v.coaches,
          staffWithAccess: v.staffWithAccess,
        });
      },
    },
    {
      name: "list_staff_access",
      title: "When staff opened my work",
      description:
        "Each time staff were given access to the student's private work, or opened it, newest first, as their When staff opened my work page lists it. No staff names are given. `source` and `action` say what happened, `via` how, and `file` names the student's own file where one was opened. Pass `older` back as `before` to read on.",
      inputSchema: {
        type: "object",
        properties: {
          before: {
            type: "string",
            description: "`older` from the previous page.",
          },
        },
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, { before: "string" })) return refused("invalid");
        if (!stores.sharing) return refused("not-set-up");
        const result = await stores.sharing.staffAccess(
          token,
          args.before as string | undefined,
        );
        if (result.kind !== "ready") return refused(result.kind);
        return data({
          entries: result.value.entries.map(({ at, ...entry }) => ({
            ...entry,
            at: at.toISOString(),
          })),
          older: result.value.older,
        });
      },
    },
    {
      name: "list_record_download_permissions",
      title: "Operator download permissions",
      description: `The permissions the student gave operators to download their records, as their Allow or stop operator downloads page lists them: the kind, when it was allowed, when it ends or was stopped, whether it works now and how many downloads were made. A permission lasts ${RECORD_ACCESS_DAYS} days at most. \`kinds\` says what each kind of record contains.`,
      inputSchema: NO_ARGUMENTS,
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, {})) return refused("invalid");
        if (!stores.recordAccess) return refused("not-set-up");
        const result = await stores.recordAccess.list(token);
        if (result.kind !== "ready") return refused(result.kind);
        return data({
          permissions: result.value.map((item) => ({
            permissionId: item.id,
            kind: item.scope,
            allowedAt: item.createdAt.toISOString(),
            endsAt: item.expiresAt.toISOString(),
            stoppedAt: item.revokedAt?.toISOString() ?? null,
            current: item.current,
            downloads: item.downloads,
          })),
          kinds: KINDS.map((kind) => ({
            kind,
            records: RECORD_SCOPE_NAMES[kind],
            contains: RECORD_SCOPE_DETAILS[kind],
          })),
        });
      },
    },
  ];
}

const PROFILE = {
  displayName: "string",
  background: "string",
  goal: "string",
  backgroundTags: "list",
  domainTags: "list",
  itRoles: "list",
  experience: "optional-string",
  exploratory: "boolean",
  timezone: "optional-string",
  weeklyMinutes: "optional-integer",
} as const;
/** The shape only; the profile form's parser decides the values. */
function profileShape(args: Record<string, unknown>) {
  const given = Object.entries(args);
  return (
    given.length > 0 &&
    given.every(([key, value]) => {
      const type = PROFILE[key as keyof typeof PROFILE] as string | undefined;
      if (type === "list")
        return (
          Array.isArray(value) && value.every((v) => typeof v === "string")
        );
      if (type === "optional-string")
        return value === null || typeof value === "string";
      if (type === "optional-integer")
        return value === null || Number.isSafeInteger(value);
      return type !== undefined && typeof value === type;
    })
  );
}
/** The profile as the form would post it. */
function form(profile: Record<string, unknown>): Fields {
  return {
    display_name: profile.displayName ?? "",
    background: profile.background,
    goal: profile.goal,
    background_tags: profile.backgroundTags ?? [],
    domain_tags: profile.domainTags ?? [],
    it_roles: profile.itRoles ?? [],
    experience: profile.experience ?? "",
    ...(profile.exploratory ? { exploratory: "yes" } : {}),
    timezone: profile.timezone ?? "",
    weekly_minutes:
      profile.weeklyMinutes == null ? "" : String(profile.weeklyMinutes),
  } as Fields;
}

const allowedNow = (entries: RecordAccessEntry[], kind: RecordScope) =>
  entries.find((item) => item.current && item.scope === kind);
const already = (current: RecordAccessEntry) =>
  `Nothing was changed: operators can already download the student's ${RECORD_SCOPE_NAMES[current.scope]} until ${current.expiresAt.toISOString()}. To start a new ${RECORD_ACCESS_DAYS} days, stop that permission first (stop_record_downloads).`;

/** What a student's key that can make changes may change on their account. */
export function accountWrites({
  refused,
  CODE,
  TWO_CALLS,
  changing,
}: AccountWriteKit): Write<unknown>[] {
  return [
    write<LearnerProfile>({
      name: "update_profile",
      title: "Update my profile",
      description:
        "Change the student's profile, as the profile form on My account does. Only the fields given change; whoami shows the rest. An account with no display name yet must be given one. `background` is explorer, professional or technical; `goal` is everyday, work or build (it sets which learning route the student sees). `experience`, `timezone` (a region and city such as America/Toronto) and `weeklyMinutes` (15, 30, 60 or 120) may be null to clear them.",
      inputSchema: {
        type: "object",
        properties: {
          displayName: {
            type: "string",
            description: "1–80 characters.",
          },
          background: { type: "string" },
          goal: { type: "string" },
          backgroundTags: { type: "array", items: { type: "string" } },
          domainTags: { type: "array", items: { type: "string" } },
          itRoles: { type: "array", items: { type: "string" } },
          experience: { type: ["string", "null"] },
          exploratory: { type: "boolean" },
          timezone: { type: ["string", "null"] },
          weeklyMinutes: { type: ["integer", "null"] },
        },
        additionalProperties: false,
      },
      annotations: changing(false),
      twoStep: false,
      types: {},
      accepts: profileShape,
      async prepare(stores, token, args) {
        if (!stores.profiles) return refused("not-set-up");
        const session = await stores.profiles.session(token, "account");
        if (session.kind !== "active") return refused("denied");
        const edit = profileEdit(form({ ...session.learner, ...args }));
        if (!edit.input)
          return says(
            `Nothing was changed. ${edit.errors.map((e) => e.message).join(" ")}`,
          );
        return { summary: {}, bound: edit.input };
      },
      async apply(stores, token, bound) {
        return (await stores.profiles!.updateProfile(token, bound))
          ? { kind: "ready", value: { profile: bound } }
          : { kind: "denied" };
      },
    }),
    write<RecordScope>({
      name: "allow_record_downloads",
      title: "Allow operator downloads",
      description: `Let operators download one kind of the student's records for ${RECORD_ACCESS_DAYS} days, as "Allow or stop operator downloads" does. This lets staff read those records. A kind that is allowed now is refused: stop it first to start a new ${RECORD_ACCESS_DAYS} days. ${TWO_CALLS}`,
      inputSchema: {
        type: "object",
        properties: { kind: KIND, ...CODE },
        required: ["kind"],
        additionalProperties: false,
      },
      annotations: changing(false),
      twoStep: true,
      types: { kind: "string" },
      async prepare(stores, token, args) {
        if (!isRecordScope(args.kind)) return refused("invalid");
        if (!stores.recordAccess) return refused("not-set-up");
        const listed = await stores.recordAccess.list(token);
        if (listed.kind !== "ready") return refused(listed.kind);
        const current = allowedNow(listed.value, args.kind);
        if (current) return says(already(current));
        return {
          summary: {
            kind: args.kind,
            records: RECORD_SCOPE_NAMES[args.kind],
            contains: RECORD_SCOPE_DETAILS[args.kind],
            days: RECORD_ACCESS_DAYS,
            effect: `Operators can download these records for ${RECORD_ACCESS_DAYS} days, or until you stop it. Each download is listed in When staff opened my work.`,
          },
          bound: args.kind,
        };
      },
      async apply(stores, token, bound) {
        // Allowed since the first call (in the browser, say): the store
        // would add nothing, so say so rather than report a change.
        const before = await stores.recordAccess!.list(token);
        if (before.kind !== "ready") return before;
        const current = allowedNow(before.value, bound);
        if (current) return { kind: "explained", text: already(current) };
        const result = await stores.recordAccess!.grant(token, bound);
        return result.kind === "ready"
          ? { kind: "ready", value: { kind: bound, days: RECORD_ACCESS_DAYS } }
          : result;
      },
    }),
    write<string>({
      name: "stop_record_downloads",
      title: "Stop operator downloads",
      description:
        "Stop one permission for operators to download the student's records, as the Stop button on that page does. Give its `permissionId` from list_record_download_permissions. One that already ended or was stopped is left as it is.",
      inputSchema: {
        type: "object",
        properties: {
          permissionId: {
            type: "string",
            description: "From list_record_download_permissions.",
          },
        },
        required: ["permissionId"],
        additionalProperties: false,
      },
      annotations: changing(false),
      twoStep: false,
      types: { permissionId: "string" },
      async prepare(stores, token, args) {
        if (
          typeof args.permissionId !== "string" ||
          !UUID.test(args.permissionId)
        )
          return refused("invalid");
        if (!stores.recordAccess) return refused("not-set-up");
        const listed = await stores.recordAccess.list(token);
        if (listed.kind !== "ready") return refused(listed.kind);
        const found = listed.value.find(
          (item) => item.id === args.permissionId,
        );
        // One that ended or was stopped stays as it is, as on the page,
        // which offers Stop only for a permission that works now.
        if (found && !found.current)
          return says("Nothing was changed: that permission already ended.");
        return { summary: {}, bound: args.permissionId };
      },
      async apply(stores, token, bound) {
        const result = await stores.recordAccess!.revoke(token, bound);
        if (result.kind === "ready")
          return { kind: "ready", value: { permissionId: bound } };
        // The id is well formed, so the store's "invalid" is "not theirs".
        return result.kind === "invalid" ? { kind: "not-found" } : result;
      },
    }),
  ];
}
