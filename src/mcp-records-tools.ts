import type { EvidenceStore } from "./evidence.ts";
import type { ToolDescription, ToolResult } from "./mcp-protocol.ts";
import type * as Reads from "./mcp-tools.ts";
import {
  RECORD_SCOPES,
  isRecordScope,
  type MemberRecordAccess,
  type RecordScope,
} from "./member-record-access.ts";

/**
 * #950 (slice 11 of #915; owner, 4 December 2026): records an agent reads
 * as files. A student's key lists, exports and fetches the student's own
 * private evidence. An administrator's allowed key downloads one kind of a
 * member's records, only where that member allowed it, a page at a time so
 * an agent can work through them. Each tool calls the store method its page
 * calls; the stores decide what may leave. Nothing here changes a record.
 * The download is shown to the member, as a browser download is.
 *
 * As with the other tool modules, the modules that list these hand in the
 * helpers they share, so this module loads none of them.
 */
export interface EvidenceStores {
  evidence?: Pick<
    EvidenceStore,
    "owned" | "exportOwned" | "issueDownload" | "download"
  >;
}
export interface MemberRecordStores {
  memberRecords?: Pick<MemberRecordAccess, "download">;
}
export type RecordsKit = Pick<
  typeof Reads,
  "data" | "exactly" | "refused" | "READ_ONLY"
>;
interface ReadTool<S> extends ToolDescription {
  run(
    stores: S,
    token: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult>;
}

const says = (text: string): ToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const at = (value: Date | null) => (value ? value.toISOString() : null);
const KINDS = Object.keys(RECORD_SCOPES) as RecordScope[];
/** The download page's own refusal: one answer for every reason. */
const NOT_ALLOWED =
  "Nothing was downloaded. Either this student hasn't allowed operators to download these records right now, the reference is wrong, or administrator tools are no longer allowed for this key. The student allows it on Let operators download my records on their account.";
const TOO_LARGE =
  "Nothing was downloaded. One record is larger than a download can hold.";
const NO_FILE =
  "This file can't be downloaded. It may still be being checked, it may have been deleted, or it isn't one of this student's files.";

/** What a student's key reads of their own private evidence. */
export function evidenceReads({
  data,
  exactly,
  refused,
  READ_ONLY,
}: RecordsKit): ReadTool<EvidenceStores>[] {
  // The evidence store throws when the database fails; a tool says so.
  const tools: ReadTool<EvidenceStores>[] = [
    {
      name: "list_evidence",
      title: "Private evidence",
      description:
        "The student's own private evidence files, as their Private evidence page lists them: name, type, whether the file has been checked and can be downloaded, whether private review is allowed and whether it was sent for review. It changes nothing.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, {})) return refused("invalid");
        if (!stores.evidence) return refused("not-set-up");
        const owned = await stores.evidence.owned(token);
        return data({
          evidence: owned.map((item) => ({
            evidenceId: item.id,
            name: item.name,
            mediaType: item.mediaType,
            state: item.quarantineState,
            canDownload: item.quarantineState === "clean",
            privateReviewAllowed: item.privateReviewAllowed,
            privateReviewStoppedAt: at(item.privateReviewRevokedAt),
            reviewStatus: item.submissionStatus,
            createdAt: at(item.createdAt),
            revisionOf: item.revisionParentId,
            revisionNumber: item.revisionNumber,
            hasRevision: item.hasRevision,
          })),
        });
      },
    },
    {
      name: "export_evidence",
      title: "Export my evidence",
      description:
        "The student's own private evidence with the files' contents, one page at a time, as the evidence export gives it: up to 20 files or 4 MB a page, each file base64-encoded in `contentBase64` (null for a file that isn't ready). A page with large files is several megabytes; for one file use get_evidence_file. Pass `page.nextCursor` back as `cursor` within 15 minutes to read the next page.",
      inputSchema: {
        type: "object",
        properties: {
          cursor: {
            type: "string",
            description: "`page.nextCursor` from the previous page.",
          },
        },
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, { cursor: "string" })) return refused("invalid");
        if (!stores.evidence) return refused("not-set-up");
        const result = await stores.evidence.exportOwned(
          token,
          args.cursor as string | undefined,
        );
        if (result.kind !== "ready") return refused(result.kind);
        const { number, itemCount, sourceBytes, complete, nextCursor } =
          result.page;
        return data({
          version: result.version,
          items: result.items.map((item) => ({
            evidenceId: item.id,
            name: item.name,
            mediaType: item.mediaType,
            state: item.quarantineState,
            privateReviewAllowed: item.privateReviewAllowed,
            privateReviewStoppedAt: at(item.privateReviewRevokedAt),
            createdAt: at(item.createdAt),
            revisionOf: item.revisionParentId,
            revisionNumber: item.revisionNumber,
            contentBase64: item.sourceBase64,
          })),
          page: { number, itemCount, sourceBytes, complete, nextCursor },
        });
      },
    },
    {
      name: "get_evidence_file",
      title: "Download an evidence file",
      description:
        "One of the student's own private evidence files, as Download on the Private evidence page gives it: the file itself, up to 1 MB. Only a file list_evidence shows with canDownload true; never a file someone else shared with the student.",
      inputSchema: {
        type: "object",
        properties: {
          evidenceId: {
            type: "string",
            description: "The file's id, from list_evidence.",
          },
        },
        required: ["evidenceId"],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      async run(stores, token, args) {
        const id = args.evidenceId;
        if (
          !exactly(args, { evidenceId: "string" }) ||
          typeof id !== "string" ||
          !UUID.test(id)
        )
          return refused("invalid");
        if (!stores.evidence) return refused("not-set-up");
        // Only the student's own files: the browser's download also serves
        // a file a learning circle shares with them, and this tool doesn't.
        const owned = await stores.evidence.owned(token);
        if (!owned.some((item) => item.id === id)) return says(NO_FILE);
        const issued = await stores.evidence.issueDownload(token, id);
        if (issued.kind !== "issued") return says(NO_FILE);
        const file = await stores.evidence.download(
          token,
          id,
          issued.capability,
        );
        if (file.kind !== "allowed") return says(NO_FILE);
        return {
          content: [
            {
              type: "text",
              text: `${file.name} (${file.data.length} bytes, ${file.mediaType})`,
            },
            {
              type: "resource",
              resource: {
                uri: `dne://evidence/${id}/${encodeURIComponent(file.name)}`,
                mimeType: file.mediaType,
                blob: file.data.toString("base64"),
              },
            },
          ],
        };
      },
    },
  ];
  return tools.map((tool) => ({
    ...tool,
    run: (stores, token, args) =>
      tool.run(stores, token, args).catch(() => refused("unavailable")),
  }));
}

/** What an administrator's allowed key downloads, where a member allowed it. */
export function memberRecordReads({
  data,
  exactly,
  refused,
  READ_ONLY,
}: RecordsKit): ReadTool<MemberRecordStores>[] {
  return [
    {
      name: "admin_download_member_records",
      title: "Download a student's records",
      description:
        "Administrator: one page of one kind of a student's records, as Download a student's records gives it. It works only while that student allows operators to download that kind of record (they do this on their own account, for seven days at a time). Each download is shown to the student. Pass `page.nextCursor` back as `cursor` within 15 minutes to read the next page of the same download.",
      inputSchema: {
        type: "object",
        properties: {
          studentReference: {
            type: "string",
            description:
              "The student's reference, from admin_list_students or from the student.",
          },
          records: {
            type: "string",
            enum: KINDS,
            description: "The kind of record: learning, support or billing.",
          },
          cursor: {
            type: "string",
            description: "`page.nextCursor` from the previous page.",
          },
        },
        required: ["studentReference", "records"],
        additionalProperties: false,
      },
      // It changes no record, but each new download adds a line the
      // student sees, so repeating it is not free.
      annotations: { ...READ_ONLY, idempotentHint: false },
      async run(stores, token, args) {
        const reference = args.studentReference;
        if (
          !exactly(args, {
            studentReference: "string",
            records: "string",
            cursor: "string",
          }) ||
          typeof reference !== "string" ||
          !UUID.test(reference) ||
          !isRecordScope(args.records)
        )
          return refused("invalid");
        if (!stores.memberRecords) return refused("not-set-up");
        const result = await stores.memberRecords.download(
          token,
          reference,
          args.records,
          args.cursor as string | undefined,
        );
        if (result.kind === "denied") return says(NOT_ALLOWED);
        if (result.kind === "limit") return says(TOO_LARGE);
        if (result.kind !== "ready") return refused(result.kind);
        const { payload } = result;
        return data({
          version: payload.version,
          studentReference: payload.reference,
          records: payload.scope,
          accessExpiresAt: at(payload.accessExpiresAt),
          sections: payload.records,
          page: payload.page,
        });
      },
    },
  ];
}
