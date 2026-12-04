import { randomUUID } from "node:crypto";
import type { ToolDescription, ToolResult } from "./mcp-protocol.ts";
import type * as Reads from "./mcp-tools.ts";
import type * as Writes from "./mcp-write-tools.ts";
import type { Outcome, WriteTool } from "./mcp-write-tools.ts";
import type { SupportAssignmentStore } from "./support-assignment.ts";
import {
  supportTextValid,
  type SupportOperatorDetail,
  type SupportOperatorScope,
  type SupportOperatorSummary,
  type SupportRequestStore,
  type SupportRequestSummary,
} from "./support-requests.ts";

/**
 * #937 (slice 5 of #915): support requests for a student's key, and the
 * support desk for a key its owner, an administrator, has allowed. Each tool
 * calls the store method its page calls with the same value, so the stores'
 * own checks (the member's own requests; a current exact grant for staff)
 * decide every call. Every change takes two calls.
 *
 * The modules that list these tools hand in the helpers they share (a
 * "kit"), so this module loads none of them and can be listed by all four.
 */
export type ReadKit = Pick<
  typeof Reads,
  "data" | "exactly" | "refused" | "READ_ONLY"
>;
export type WriteKit = Pick<typeof Reads, "refused"> &
  Pick<typeof Writes, "CODE" | "TWO_CALLS" | "changing"> & {
    /** What a key that may no longer make administrator changes is told. */
    ended?: string;
  };
type Assignment = NonNullable<SupportStores["assignment"]>;
/** Enough pages to find one request or grant; the pages hold 20 each. */
const PAGES = 25;
export interface SupportStores {
  requests?: Pick<
    SupportRequestStore,
    | "ownerHistory"
    | "memberDetail"
    | "create"
    | "withdraw"
    | "operatorWorklist"
    | "operatorDetail"
    | "acknowledge"
    | "reply"
    | "note"
    | "resolve"
    | "reviewCoverage"
  >;
  /** Present only where the browser has the assignment pages. */
  assignment?: Pick<
    SupportAssignmentStore,
    "admin" | "inbox" | "history" | "take" | "revoke"
  >;
  /** Which statement the new-request form asks the member to confirm. */
  privateIntake?: boolean;
}
type Holder = { support?: SupportStores };
interface ReadTool extends ToolDescription {
  run(
    stores: Holder,
    token: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult>;
}
type Write<B> = WriteTool<B, Holder>;
/** Typed loosely here; each store validates what it is given. */
const write = <B>(definition: Write<B>) =>
  definition as unknown as Write<unknown>;

const SUBJECT_MAX = 120,
  TEXT_MAX = 2000;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const id = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);
const says = (text: string): ToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});
const at = (value: Date | null) => (value ? value.toISOString() : null);
const NOT_YOURS =
  "That request can't be read: it isn't one of your requests, or this key can't read this account any more.";
const NO_GRANT =
  "That request can't be read or changed. Either administrator tools are no longer allowed for this key, or you hold no current grant for that request (see admin_list_my_support_requests, or take it with admin_take_support_request).";
const WITHDRAWN =
  "Nothing can be read or changed: the member withdrew that request, which removed its text.";
const DESK_ENDED =
  "That can't be read: administrator tools are no longer allowed for this key.";
const NO_REQUEST =
  "That can't be read or changed: there is no such support request, its member's account is closing, or administrator tools are no longer allowed for this key.";
/** The assignment pages refuse an answer that outlived the session it was read under. */
const live = <T extends { kind: string }>(result: T): T | { kind: "denied" } =>
  result.kind === "ready" &&
  !(
    Number.isFinite((result as unknown as { deadline: number }).deadline) &&
    performance.now() < (result as unknown as { deadline: number }).deadline
  )
    ? { kind: "denied" }
    : result;
/** The four forms a granted request's page has a tool for. */
const ACTIONS = ["acknowledge", "note", "reply", "resolve", "coverage-review"];
const CANT_TAKE =
  "Nothing was changed: that request can't be taken. It may be withdrawn or resolved, or its member's account may be closing.";

function schema(
  properties: Record<string, { type: string; description: string }>,
  required: string[] = [],
) {
  return {
    type: "object" as const,
    properties,
    ...(required.length ? { required } : {}),
    additionalProperties: false as const,
  };
}
const CURSOR = {
  cursor: {
    type: "string",
    description: "`nextCursor` from the previous page.",
  },
};
const REQUEST = {
  type: "string",
  description: "The request's id, from list_support_requests.",
};
const DESK_REQUEST = {
  type: "string",
  description:
    "The request's id, from admin_list_support_inbox or admin_list_my_support_requests.",
};
const GRANT = {
  type: "string",
  description:
    "Your grant for that request, from admin_list_my_support_requests or admin_take_support_request.",
};

const state = (r: {
  requestId: string;
  receivedAt: Date;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  withdrawnAt: Date | null;
}) => ({
  requestId: r.requestId,
  receivedAt: at(r.receivedAt),
  acknowledgedAt: at(r.acknowledgedAt),
  resolvedAt: at(r.resolvedAt),
  withdrawnAt: at(r.withdrawnAt),
});
/** A member's request as their Support page lists it. */
const own = (r: SupportRequestSummary) => {
  const { requestId, ...rest } = state(r);
  return { requestId, subject: r.subject, ...rest };
};
/** A request granted to this administrator, as their list shows it. */
const granted = (r: SupportOperatorSummary) => ({
  ...own(r),
  grantId: r.grantId,
  grantExpiresAt: at(r.operatorContext.grantExpiresAt),
  allowedActions: r.operatorContext.allowedActions.filter((action) =>
    ACTIONS.includes(action),
  ),
});
/** The three lines every desk preview opens with. */
const named = (r: SupportOperatorDetail) => ({
  requestId: r.requestId,
  subject: r.subject,
  receivedAt: at(r.receivedAt),
});

/** What a student's key reads: the Support pages. */
export function studentSupportReads({
  data,
  exactly,
  refused,
  READ_ONLY,
}: ReadKit): ReadTool[] {
  return [
    {
      name: "list_support_requests",
      title: "My support requests",
      description:
        "The student's own support requests, newest first, as the Support page lists them: subject and when each was received, acknowledged, resolved or withdrawn. Pass `nextCursor` back as `cursor` to read on.",
      inputSchema: schema(CURSOR),
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, { cursor: "string" })) return refused("invalid");
        if (!stores.support?.requests) return refused("not-set-up");
        const result = await stores.support.requests.ownerHistory(
          token,
          args.cursor as string | undefined,
        );
        if (result.kind !== "ready") return refused(result.kind);
        return data({
          requests: result.value.items.map(own),
          nextCursor: result.value.nextCursor,
        });
      },
    },
    {
      name: "get_support_request",
      title: "One support request",
      description:
        "One of the student's own support requests with its text and the replies from support, as its page shows. A withdrawn request has no text.",
      inputSchema: schema({ requestId: REQUEST, ...CURSOR }, ["requestId"]),
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (
          !exactly(args, { requestId: "string", cursor: "string" }) ||
          !id(args.requestId)
        )
          return refused("invalid");
        if (!stores.support?.requests) return refused("not-set-up");
        const result = await stores.support.requests.memberDetail(
          token,
          args.requestId,
          args.cursor as string | undefined,
        );
        if (result.kind === "denied") return says(NOT_YOURS);
        if (result.kind !== "ready") return refused("unavailable");
        return data({
          request: {
            ...own(result.value),
            body: result.value.body,
            replies: result.value.replies.items.map((reply) => ({
              body: reply.body,
              sentAt: at(reply.createdAt),
              from: reply.attribution,
            })),
            nextCursor: result.value.replies.nextCursor,
          },
        });
      },
    },
  ];
}

/** What a student's key that can make changes may do on the Support pages. */
export function studentSupportWrites({
  refused,
  CODE,
  TWO_CALLS,
  changing,
}: WriteKit): Write<unknown>[] {
  return [
    write<{ idempotencyKey: string; subject: string; body: string }>({
      name: "send_support_request",
      title: "Send a support request",
      description: `Send a new support request for the student, as the Support page's form does. The subject is up to ${SUBJECT_MAX} characters and the text up to 2,000. Support staff read it. ${TWO_CALLS}`,
      inputSchema: schema(
        {
          subject: {
            type: "string",
            description: `What it is about, up to ${SUBJECT_MAX} characters.`,
          },
          body: {
            type: "string",
            description: "The request, up to 2,000 characters.",
          },
          ...CODE,
        },
        ["subject", "body"],
      ),
      annotations: changing(false),
      twoStep: true,
      types: { subject: "string", body: "string" },
      async prepare(stores, _token, args) {
        if (
          !supportTextValid(args.subject, SUBJECT_MAX) ||
          !supportTextValid(args.body, TEXT_MAX)
        )
          return refused("invalid");
        if (!stores.support?.requests) return refused("not-set-up");
        return {
          summary: {
            subject: args.subject,
            body: args.body,
            // The statement the form has the member tick.
            statement: stores.support.privateIntake
              ? "This sends a private request to support, without a guaranteed response time."
              : "Use only invented or sample information in this request.",
          },
          bound: {
            idempotencyKey: randomUUID(),
            subject: args.subject,
            body: args.body,
          },
        };
      },
      async apply(stores, token, bound): Promise<Outcome> {
        const result = await stores.support!.requests!.create(token, bound);
        if ("receipt" in result)
          return { kind: "ready", value: { request: state(result.receipt) } };
        return result.kind === "withdrawn"
          ? {
              kind: "explained",
              text: "Nothing was sent: that request was already sent and then withdrawn.",
            }
          : result;
      },
    }),
    write<{ requestId: string }>({
      name: "withdraw_support_request",
      title: "Withdraw a support request",
      description: `Withdraw one of the student's own support requests, as Withdraw on its page does. Its subject, text and replies are removed and can't be restored. ${TWO_CALLS}`,
      inputSchema: schema({ requestId: REQUEST, ...CODE }, ["requestId"]),
      annotations: changing(true),
      twoStep: true,
      types: { requestId: "string" },
      async prepare(stores, token, args) {
        if (!id(args.requestId)) return refused("invalid");
        if (!stores.support?.requests) return refused("not-set-up");
        const read = await stores.support.requests.memberDetail(
          token,
          args.requestId,
        );
        if (read.kind === "denied") return says(NOT_YOURS);
        if (read.kind !== "ready") return refused("unavailable");
        if (read.value.withdrawnAt)
          return says(
            "Nothing was changed: that request is already withdrawn.",
          );
        return {
          summary: {
            ...own(read.value),
            removes:
              "The request's subject, text and replies are removed and can't be restored. The record that a request was made stays.",
          },
          bound: { requestId: args.requestId },
        };
      },
      async apply(stores, token, bound): Promise<Outcome> {
        const result = await stores.support!.requests!.withdraw(
          token,
          bound.requestId,
        );
        return result.kind === "withdrawn" ||
          result.kind === "already-withdrawn"
          ? { kind: "ready", value: { requestId: bound.requestId } }
          : result;
      },
    }),
  ];
}

/** One request's line in the inbox, looking through its pages. */
async function inInbox(assignment: Assignment, token: string, id: string) {
  let cursor: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    const read = live(await assignment.inbox(token, cursor));
    if (read.kind !== "ready") return undefined;
    const found = read.value.items.find((item) => item.requestId === id);
    if (found || !read.value.nextCursor) return found;
    cursor = read.value.nextCursor;
  }
  return undefined;
}

/** A desk read that was refused. */
function deskUnread(kind: string, refused: ReadKit["refused"]): ToolResult {
  if (kind === "denied") return says(NO_GRANT);
  if (kind === "withdrawn") return says(WITHDRAWN);
  return refused(kind === "invalid" ? "invalid" : "unavailable");
}

/** What an administrator's allowed key reads at the support desk. */
export function adminSupportReads({
  data,
  exactly,
  refused,
  READ_ONLY,
}: ReadKit): ReadTool[] {
  return [
    {
      name: "admin_list_support_inbox",
      title: "Support intake inbox",
      description:
        "Administrator: the support intake inbox. Each request's id and when it was received, acknowledged, resolved or withdrawn; no subject or text, as on the page. Take one with admin_take_support_request to read it.",
      inputSchema: schema(CURSOR),
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, { cursor: "string" })) return refused("invalid");
        if (!stores.support?.assignment) return refused("not-set-up");
        const result = live(
          await stores.support.assignment.inbox(
            token,
            args.cursor as string | undefined,
          ),
        );
        if (result.kind === "denied") return says(DESK_ENDED);
        if (result.kind !== "ready") return deskUnread(result.kind, refused);
        return data({
          requests: result.value.items.map(state),
          nextCursor: result.value.nextCursor,
        });
      },
    },
    {
      name: "admin_list_my_support_requests",
      title: "Support requests granted to me",
      description:
        "Administrator: the support requests this administrator holds a current grant for, with each grant's id, when it ends and the actions the request's state allows.",
      inputSchema: schema(CURSOR),
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (!exactly(args, { cursor: "string" })) return refused("invalid");
        if (!stores.support?.requests) return refused("not-set-up");
        const result = await stores.support.requests.operatorWorklist(
          token,
          args.cursor as string | undefined,
        );
        if (result.kind !== "ready") return deskUnread(result.kind, refused);
        return data({
          requests: result.value.items.map(granted),
          nextCursor: result.value.nextCursor,
        });
      },
    },
    {
      name: "admin_get_support_request",
      title: "One granted support request",
      description:
        "Administrator: one support request this administrator holds a current grant for, with the member's private text, replies and internal notes. Each call is recorded in the request's history as a read, as opening its page is.",
      inputSchema: schema(
        { requestId: DESK_REQUEST, grantId: GRANT, ...CURSOR },
        ["requestId", "grantId"],
      ),
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (
          !exactly(args, {
            requestId: "string",
            grantId: "string",
            cursor: "string",
          }) ||
          !id(args.requestId) ||
          !id(args.grantId)
        )
          return refused("invalid");
        if (!stores.support?.requests) return refused("not-set-up");
        const result = await stores.support.requests.operatorDetail(
          token,
          { requestId: args.requestId, grantId: args.grantId },
          args.cursor as string | undefined,
        );
        if (result.kind !== "ready") return deskUnread(result.kind, refused);
        return data({
          request: {
            ...granted(result.value),
            body: result.value.body,
            messages: result.value.messages.items.map((message) => ({
              kind: message.kind,
              body: message.body,
              sentAt: at(message.createdAt),
            })),
            nextCursor: result.value.messages.nextCursor,
          },
        });
      },
    },
    {
      name: "admin_get_support_assignment_history",
      title: "Support assignment history",
      description:
        "Administrator: every grant made for one support request, as its assignment history page lists them: role, when it starts and ends, and whether it is current, expired or revoked.",
      inputSchema: schema({ requestId: DESK_REQUEST, ...CURSOR }, [
        "requestId",
      ]),
      annotations: READ_ONLY,
      async run(stores, token, args) {
        if (
          !exactly(args, { requestId: "string", cursor: "string" }) ||
          !id(args.requestId)
        )
          return refused("invalid");
        if (!stores.support?.assignment) return refused("not-set-up");
        const result = live(
          await stores.support.assignment.history(
            token,
            args.requestId,
            args.cursor as string | undefined,
          ),
        );
        if (result.kind === "denied") return says(NO_REQUEST);
        if (result.kind !== "ready") return deskUnread(result.kind, refused);
        return data({
          requestId: result.value.requestId,
          withdrawn: result.value.withdrawn,
          grants: result.value.items.map((grant) => ({
            grantId: grant.grantId,
            role: grant.role,
            state: grant.state,
            startsAt: at(grant.startsAt),
            expiresAt: at(grant.expiresAt),
            revokedAt: at(grant.revokedAt),
          })),
          nextCursor: result.value.nextCursor,
        });
      },
    },
  ];
}

type Action = "acknowledge" | "reply" | "note" | "resolve" | "coverage-review";
type Acting = { scope: SupportOperatorScope; key: string; body?: string };
/** A desk change the store refused, in words that say why. */
function deskOutcome(result: { kind: string }): Outcome {
  if (result.kind === "denied")
    return { kind: "explained", text: `Nothing was changed. ${NO_GRANT}` };
  if (result.kind === "withdrawn")
    return { kind: "explained", text: WITHDRAWN };
  return result;
}
/** One of the four forms on a granted request's page. */
function act(
  { refused, CODE, TWO_CALLS, changing }: WriteKit,
  action: Action,
  name: string,
  title: string,
  description: string,
  effect: string,
  destructive: boolean,
) {
  const message = action === "reply" || action === "note";
  return write<Acting>({
    name,
    title,
    description: `Administrator: ${description} Needs a current grant for the request. The first call opens the request, which is recorded in its history as a read, as opening its page is. ${TWO_CALLS}`,
    inputSchema: schema(
      {
        requestId: DESK_REQUEST,
        grantId: GRANT,
        ...(message
          ? {
              body: {
                type: "string",
                description: "The text, up to 2,000 characters.",
              },
            }
          : {}),
        ...CODE,
      },
      ["requestId", "grantId", ...(message ? ["body"] : [])],
    ),
    annotations: changing(destructive),
    twoStep: true,
    types: {
      requestId: "string",
      grantId: "string",
      ...(message ? { body: "string" as const } : {}),
    },
    async prepare(stores, token, args) {
      if (
        !id(args.requestId) ||
        !id(args.grantId) ||
        (message && !supportTextValid(args.body, TEXT_MAX))
      )
        return refused("invalid");
      if (!stores.support?.requests) return refused("not-set-up");
      const scope = { requestId: args.requestId, grantId: args.grantId };
      const read = await stores.support.requests.operatorDetail(token, scope);
      if (read.kind !== "ready") return deskUnread(read.kind, refused);
      if (!read.value.operatorContext.allowedActions.includes(action))
        return says(
          `Nothing was changed: "${title}" isn't offered for that request now. Its page allows: ${
            read.value.operatorContext.allowedActions
              .filter((allowed) => ACTIONS.includes(allowed))
              .join(", ") || "nothing"
          }.`,
        );
      return {
        summary: {
          ...named(read.value),
          ...(message ? { body: args.body } : {}),
          effect,
        },
        bound: {
          scope,
          key: randomUUID(),
          ...(message ? { body: args.body as string } : {}),
        },
      };
    },
    async apply(stores, token, bound): Promise<Outcome> {
      const requests = stores.support!.requests!;
      const result =
        action === "reply" || action === "note"
          ? await requests[action](token, bound.scope, bound.key, bound.body!)
          : await requests[
              action === "coverage-review" ? "reviewCoverage" : action
            ](token, bound.scope, bound.key);
      return "receipt" in result
        ? {
            kind: "ready",
            value: {
              requestId: result.receipt.requestId,
              at: at(result.receipt.occurredAt),
            },
          }
        : deskOutcome(result);
    },
  });
}

/** What an allowance with changes lets an administrator's key do at the desk. */
export function adminSupportWrites(
  kit: WriteKit & { ended: string },
): Write<unknown>[] {
  const { refused, CODE, TWO_CALLS, changing } = kit,
    ended = says(kit.ended);
  return [
    write<{ requestId: string; key: string }>({
      name: "admin_take_support_request",
      title: "Answer a support request myself",
      description: `Administrator: take one open support request, as "Answer this request myself" does in the inbox. It grants this administrator the request until their administrator session ends, and returns the grantId the other support tools need. ${TWO_CALLS}`,
      inputSchema: schema({ requestId: DESK_REQUEST, ...CODE }, ["requestId"]),
      annotations: changing(false),
      twoStep: true,
      types: { requestId: "string" },
      async prepare(stores, token, args) {
        if (!id(args.requestId)) return refused("invalid");
        if (!stores.support?.assignment) return refused("not-set-up");
        const assignment = stores.support.assignment;
        const allowed = await assignment.admin(token);
        if (allowed.kind !== "ready")
          return allowed.kind === "denied" ? ended : refused("unavailable");
        // The request must exist and not be withdrawn, as the inbox's form.
        const known = live(await assignment.history(token, args.requestId));
        if (known.kind === "denied") return says(NO_REQUEST);
        if (known.kind !== "ready") return refused("unavailable");
        if (known.value.withdrawn) return says(CANT_TAKE);
        // Its dates, where the inbox still lists it.
        const listed = await inInbox(assignment, token, args.requestId);
        if (listed?.resolvedAt || listed?.withdrawnAt) return says(CANT_TAKE);
        return {
          summary: {
            requestId: args.requestId,
            ...(listed ? { receivedAt: at(listed.receivedAt) } : {}),
            effect:
              "You will be able to read and answer this request, including the member's private text, until your administrator session ends. It is recorded in the request's assignment history.",
          },
          bound: { requestId: args.requestId, key: randomUUID() },
        };
      },
      async apply(stores, token, bound): Promise<Outcome> {
        const result = await stores.support!.assignment!.take(
          token,
          bound.requestId,
          bound.key,
        );
        if (result.kind === "ready")
          return {
            kind: "ready",
            value: {
              requestId: result.value.requestId,
              grantId: result.value.grantId,
            },
          };
        return result.kind === "denied"
          ? { kind: "explained", text: CANT_TAKE }
          : result;
      },
    }),
    act(
      kit,
      "acknowledge",
      "admin_acknowledge_support_request",
      "Acknowledge a support request",
      "acknowledge a granted support request, as Acknowledge on its page does.",
      "The member will see that their request was acknowledged.",
      false,
    ),
    act(
      kit,
      "reply",
      "admin_reply_to_support_request",
      "Reply to a support request",
      "send the member a reply on a granted support request, as Reply on its page does. The member reads it.",
      "The member will read this reply.",
      false,
    ),
    act(
      kit,
      "note",
      "admin_add_support_note",
      "Add an internal support note",
      "add an internal note to a granted support request, as its page does. The member never sees it.",
      "Only staff granted this request read this note.",
      false,
    ),
    act(
      kit,
      "resolve",
      "admin_resolve_support_request",
      "Resolve a support request",
      "close a granted support request as resolved, as Resolve on its page does. It can't be reopened.",
      "The request is closed as resolved. It can't be reopened, replied to or noted afterwards.",
      true,
    ),
    act(
      kit,
      "coverage-review",
      "admin_mark_support_request_outside_support",
      "Mark a support request outside current support",
      "record that a granted support request is outside current support, as Mark outside current support on its page does. This grants no entitlement, booking, price or completion promise. It can be recorded once and can't be undone.",
      "The member will see on their receipt that this request is outside current support. It can't be undone.",
      true,
    ),
    write<SupportOperatorScope>({
      name: "admin_revoke_support_assignment",
      title: "Revoke a support assignment",
      description: `Administrator: revoke one grant for a support request, as Revoke in its assignment history does. That staff member can no longer read or answer the request. ${TWO_CALLS}`,
      inputSchema: schema(
        {
          requestId: DESK_REQUEST,
          grantId: {
            type: "string",
            description:
              "The grant, from admin_get_support_assignment_history.",
          },
          ...CODE,
        },
        ["requestId", "grantId"],
      ),
      annotations: changing(true),
      twoStep: true,
      types: { requestId: "string", grantId: "string" },
      async prepare(stores, token, args) {
        if (!id(args.requestId) || !id(args.grantId)) return refused("invalid");
        if (!stores.support?.assignment) return refused("not-set-up");
        const assignment = stores.support.assignment;
        let grant, cursor: string | undefined;
        for (let page = 0; page < PAGES && !grant; page++) {
          const read = live(
            await assignment.history(token, args.requestId, cursor),
          );
          if (read.kind === "denied") return says(NO_REQUEST);
          if (read.kind !== "ready")
            return refused(read.kind === "invalid" ? "invalid" : "unavailable");
          grant = read.value.items.find(
            (item) => item.grantId === args.grantId,
          );
          if (!read.value.nextCursor) break;
          cursor = read.value.nextCursor;
        }
        if (!grant)
          return says(
            "Nothing was changed: that grant isn't in that request's assignment history. Read it with admin_get_support_assignment_history.",
          );
        if (grant.state === "revoked")
          return says("Nothing was changed: that grant is already revoked.");
        return {
          summary: {
            requestId: args.requestId,
            grantId: args.grantId,
            role: grant.role,
            state: grant.state,
            expiresAt: at(grant.expiresAt),
            effect:
              "That staff member can no longer read or answer this request. A revoked grant can't be restored; the request can be taken or assigned again.",
          },
          bound: { requestId: args.requestId, grantId: args.grantId },
        };
      },
      async apply(stores, token, bound): Promise<Outcome> {
        const result = await stores.support!.assignment!.revoke(
          token,
          bound.requestId,
          bound.grantId,
        );
        return result.kind === "ready"
          ? {
              kind: "ready",
              value: { requestId: bound.requestId, grantId: bound.grantId },
            }
          : result.kind === "denied"
            ? { kind: "explained", text: `Nothing was changed. ${NO_REQUEST}` }
            : result;
      },
    }),
  ];
}
