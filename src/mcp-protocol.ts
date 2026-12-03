/**
 * #916: the Model Context Protocol messages this service answers, as plain
 * functions with no HTTP or database in them.
 *
 * One endpoint serves both eras of the protocol. A request that carries the
 * per-request protocol version in `params._meta` is answered by the
 * stateless 2026-07-28 revision. Any other request is answered the earlier
 * way, which starts with `initialize`. Nothing is remembered between
 * requests in either case. Only tools are offered.
 */
export const MODERN_VERSION = "2026-07-28";
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER = "io.modelcontextprotocol/serverInfo";
const LIST_TTL_MS = 5 * 60_000;

export type ToolContent =
  | { type: "text"; text: string }
  | {
      type: "resource";
      resource: { uri: string; mimeType: string; blob: string };
    };
export interface ToolResult {
  content: ToolContent[];
  structuredContent?: Record<string, unknown>;
  isError?: true;
}
export interface ToolDescription {
  name: string;
  title: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
    additionalProperties: false;
  };
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}
export interface McpServer {
  info: { name: string; title: string; version: string };
  instructions: string;
  tools: ToolDescription[];
  /** Null when no tool has this name. */
  call(name: string, args: Record<string, unknown>): Promise<ToolResult> | null;
}
/** The three request headers the 2026-07-28 transport adds, when sent. */
export interface McpHeaders {
  version?: string;
  method?: string;
  name?: string;
}
export interface McpReply {
  status: number;
  body?: Record<string, unknown>;
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function failure(
  status: number,
  id: unknown,
  code: number,
  message: string,
  data?: Record<string, unknown>,
): McpReply {
  return {
    status,
    body: {
      jsonrpc: "2.0",
      id: typeof id === "string" || typeof id === "number" ? id : null,
      error: { code, message, ...(data ? { data } : {}) },
    },
  };
}
export const parseFailure = () => failure(400, null, -32700, "Parse error");

/** A tool name that isn't plain ASCII travels as `=?base64?...?=`. */
function headerName(value: string) {
  const encoded = /^=\?base64\?(.*)\?=$/.exec(value);
  return encoded ? Buffer.from(encoded[1]!, "base64").toString("utf8") : value;
}

export async function answer(
  message: unknown,
  headers: McpHeaders,
  server: McpServer,
): Promise<McpReply> {
  // One message per request: batches left the protocol in 2025-06-18.
  if (!record(message) || message.jsonrpc !== "2.0")
    return failure(400, null, -32600, "Invalid request");
  const { id, method } = message;
  if (typeof method !== "string")
    // A client's reply to something this server never asks is only accepted.
    return "result" in message || "error" in message
      ? { status: 202 }
      : failure(400, id, -32600, "Invalid request");
  if (id === undefined) return { status: 202 };
  if (typeof id !== "string" && typeof id !== "number")
    return failure(400, null, -32600, "Invalid request");
  const given = message.params === undefined ? {} : message.params;
  if (!record(given)) return failure(400, id, -32602, "Invalid params");
  const params = given;
  const givenMeta = params._meta === undefined ? {} : params._meta;
  if (!record(givenMeta)) return failure(400, id, -32602, "Invalid params");
  const meta = givenMeta;
  const modern = meta[META_VERSION] !== undefined;
  const supported = [MODERN_VERSION, ...LEGACY_VERSIONS];
  if (modern) {
    if (meta[META_VERSION] !== MODERN_VERSION)
      return failure(400, id, -32022, "Unsupported protocol version", {
        supported,
        requested: meta[META_VERSION],
      });
    if (!record(meta[META_CAPABILITIES]))
      return failure(400, id, -32602, "Invalid params");
    // The headers repeat the body so that proxies can route on them. A
    // header that disagrees with the body is refused; one that is missing is
    // not, since the body is what this server acts on.
    if (
      (headers.version !== undefined && headers.version !== MODERN_VERSION) ||
      (headers.method !== undefined && headers.method !== method) ||
      (method === "tools/call" &&
        headers.name !== undefined &&
        headerName(headers.name) !== params.name)
    )
      return failure(400, id, -32020, "Header mismatch");
  } else if (
    headers.version !== undefined &&
    !LEGACY_VERSIONS.includes(headers.version)
  )
    return failure(400, id, -32600, "Unsupported protocol version", {
      supported,
    });
  const result = (value: Record<string, unknown>): McpReply => ({
    status: 200,
    body: {
      jsonrpc: "2.0",
      id,
      result: modern ? { resultType: "complete", ...value } : value,
    },
  });
  const capabilities = { tools: {} };
  switch (method) {
    case "initialize":
      if (modern) break;
      return result({
        protocolVersion: LEGACY_VERSIONS.includes(
          params.protocolVersion as string,
        )
          ? params.protocolVersion
          : LEGACY_VERSIONS[0],
        capabilities,
        serverInfo: server.info,
        instructions: server.instructions,
      });
    case "server/discover":
      return result({
        supportedVersions: supported,
        capabilities,
        _meta: { [META_SERVER]: server.info },
        instructions: server.instructions,
        ttlMs: LIST_TTL_MS,
        cacheScope: "public",
      });
    case "ping":
      return result({});
    case "tools/list":
      return result({
        tools: server.tools,
        ...(modern ? { ttlMs: LIST_TTL_MS, cacheScope: "public" } : {}),
      });
    case "tools/call": {
      const { name, arguments: args = {} } = params;
      if (typeof name !== "string" || !record(args))
        return failure(200, id, -32602, "Invalid params");
      const called = server.call(name, args);
      if (!called) return failure(200, id, -32602, `Unknown tool: ${name}`);
      try {
        return result({ ...(await called) });
      } catch {
        return failure(500, id, -32603, "Internal error");
      }
    }
  }
  // An earlier client reads HTTP 404 as "start again", so only the stateless
  // revision gets that status for a method this server doesn't have.
  return failure(modern ? 404 : 200, id, -32601, "Method not found");
}
