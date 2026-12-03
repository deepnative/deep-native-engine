import { createHash, randomBytes } from "node:crypto";

/**
 * #929 MCPWRITE-03/04 (owner decision 3 on #915): the second step of a
 * sensitive tool call. The first call changes nothing and gets a code; the
 * second call presents it. A code works once, for the key it was given to,
 * the tool it was given for and the same arguments, for five minutes. It
 * carries what the first call read, so the second call applies exactly that
 * or is refused by the store.
 *
 * Codes are kept in this process only, like the form tokens: a restart ends
 * them. The server cannot prove a person read the preview.
 */
export const CONFIRMATION_MINUTES = 5;
/** Codes one key may hold at once; the oldest goes first. */
export const CONFIRMATIONS_PER_KEY = 20;
const HELD = 10_000;

interface Held {
  keyId: string;
  tool: string;
  print: string;
  expires: number;
  bound: unknown;
}
export interface Confirmations {
  issue(
    keyId: string,
    tool: string,
    args: Record<string, unknown>,
    bound: unknown,
  ): { code: string; expiresInSeconds: number };
  /** Whether `redeem` would accept this code now. Spends nothing. */
  holds(
    keyId: string,
    tool: string,
    args: Record<string, unknown>,
    code: unknown,
  ): boolean;
  /** What the code's first call read, or null; a code that matches is spent. */
  redeem(
    keyId: string,
    tool: string,
    args: Record<string, unknown>,
    code: unknown,
  ): { bound: unknown } | null;
}

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
/** The arguments apart from the code itself, in one order. */
const print = (args: Record<string, unknown>) =>
  sha(
    JSON.stringify(
      Object.entries(args)
        .filter(([name]) => name !== "confirmationCode")
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    ),
  );

export function confirmations(
  now: () => number = Date.now,
  random: () => string = () => randomBytes(16).toString("hex"),
): Confirmations {
  // Keyed by the code's fingerprint, oldest first.
  const held = new Map<string, Held>();
  const find = (
    keyId: string,
    tool: string,
    args: Record<string, unknown>,
    code: unknown,
  ) => {
    if (typeof code !== "string") return null;
    const id = sha(code),
      item = held.get(id);
    if (!item) return null;
    if (item.expires <= now()) {
      held.delete(id);
      return null;
    }
    // Someone else's key, another tool or other arguments spend nothing.
    return item.keyId === keyId &&
      item.tool === tool &&
      item.print === print(args)
      ? { id, item }
      : null;
  };
  return {
    issue(keyId, tool, args, bound) {
      const at = now();
      for (const [id, item] of held) if (item.expires <= at) held.delete(id);
      const own = [...held].filter(([, item]) => item.keyId === keyId);
      if (own.length >= CONFIRMATIONS_PER_KEY) held.delete(own[0]![0]);
      if (held.size >= HELD) held.delete(held.keys().next().value!);
      const code = random();
      held.set(sha(code), {
        keyId,
        tool,
        print: print(args),
        expires: at + CONFIRMATION_MINUTES * 60_000,
        bound,
      });
      return { code, expiresInSeconds: CONFIRMATION_MINUTES * 60 };
    },
    holds: (keyId, tool, args, code) => find(keyId, tool, args, code) !== null,
    redeem(keyId, tool, args, code) {
      const found = find(keyId, tool, args, code);
      if (!found) return null;
      held.delete(found.id);
      return { bound: found.item.bound };
    },
  };
}
