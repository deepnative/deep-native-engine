import {
  AGENT_KEY_DAYS,
  AGENT_KEY_LIMIT,
  AGENT_KEY_NAME_LENGTH,
  type AgentKeyEntry,
} from "./agent-keys.ts";
import { readableTime } from "./display-time.ts";
import { escape, hidden, page } from "./views.ts";

export const AGENT_KEYS_PATH = "/account/agent-keys";
const TITLE = "Agent access";
const time = (at: Date) =>
  `<time datetime="${at.toISOString()}">${readableTime(at)}</time>`;

/** #920: allow or end administrator tools for one working key. */
function administratorControl(
  item: AgentKeyEntry,
  csrf: string,
  administration: Date | null,
) {
  if (!item.current) return "";
  const action = `${AGENT_KEYS_PATH}/${escape(item.id)}/administrator`;
  if (item.administratorUntil)
    return `<p>Administrator tools are allowed until ${time(item.administratorUntil)}, or until you end administration.</p><form method="post" action="${action}/end">${hidden(csrf)}<button type="submit" class="secondary">End administrator tools for ${escape(item.name)}</button></form>`;
  return administration
    ? `<form method="post" action="${action}">${hidden(csrf)}<button type="submit" class="secondary">Allow administrator tools for ${escape(item.name)} until ${time(administration)}</button></form>`
    : "";
}

function entry(item: AgentKeyEntry, csrf: string, administration: Date | null) {
  const state = item.current
    ? `Works until ${time(item.expiresAt)}.`
    : item.revokedAt
      ? `You revoked it on ${time(item.revokedAt)}.`
      : `Ended on ${time(item.expiresAt)}.`;
  const used = item.lastUsedAt
    ? `Last used ${time(item.lastUsedAt)}.`
    : "Never used.";
  const revoke = item.current
    ? `<form method="post" action="${AGENT_KEYS_PATH}/${escape(item.id)}/revoke">${hidden(csrf)}<button type="submit" class="secondary">Revoke ${escape(item.name)}</button></form>`
    : "";
  return `<li><strong>${escape(item.name)}</strong><p>Created ${time(item.createdAt)}. ${state} ${used}</p>${administratorControl(item, csrf, administration)}${revoke}</li>`;
}

/** Shown once, in the answer to the form that created the key. */
function created(key: string, name: string, origin: string) {
  return `<section class="reading" aria-labelledby="agent-key-created"><h2 id="agent-key-created">Copy your new key now</h2><p role="status">Key “${escape(name)}” created. This is the only time it is shown. If you lose it, revoke it and create another.</p><p><code>${escape(key)}</code></p><p>In your agent's MCP settings, add a remote (HTTP) server with this address and header:</p><p>Address: <code>${escape(origin)}/mcp</code><br>Header: <code>Authorization: Bearer ${escape(key)}</code></p><p>Anyone with this key can read your account until you revoke it. Don't paste it into chats, email or shared files.</p></section>`;
}

/** #916 MCP-07: the member's own agent keys; every change is a form here. */
export function agentKeysPage(
  entries: AgentKeyEntry[],
  csrf: string,
  origin: string,
  fresh?: { key: string; name: string },
  problem?: "invalid" | "limit",
  /** #920: when this browser's administrator session ends, if it has one. */
  administration: Date | null = null,
) {
  const current = entries.filter((item) => item.current);
  const ended = entries.filter((item) => !item.current);
  // #920: an administrator is told what an allowed key reads further down.
  const administratorTools =
    administration !== null ||
    current.some((item) => item.administratorUntil !== null);
  const notice =
    problem === "invalid"
      ? `<p class="notice" role="alert">No key was created. Give it a name of 1 to ${AGENT_KEY_NAME_LENGTH} characters on one line.</p>`
      : problem === "limit"
        ? `<p class="notice" role="alert">No key was created. You can have ${AGENT_KEY_LIMIT} working keys; revoke one first.</p>`
        : "";
  const form =
    current.length < AGENT_KEY_LIMIT
      ? `<form method="post" action="${AGENT_KEYS_PATH}">${hidden(csrf)}<label for="agent-key-name">Name, so you can tell your keys apart</label><input id="agent-key-name" name="name" maxlength="${AGENT_KEY_NAME_LENGTH}" required autocomplete="off" placeholder="For example: Laptop"><button type="submit">Create a key for ${AGENT_KEY_DAYS} days</button></form>`
      : `<p>You have ${AGENT_KEY_LIMIT} working keys. Revoke one to create another.</p>`;
  return page(
    TITLE,
    `<section class="reading"><p class="eyebrow">My account</p><h1>${TITLE}</h1><p class="lead">An agent key lets an AI agent you run, such as Claude or Codex, read your own account here through MCP: your billing details, coaching hours, invoices, courses and saved records.</p><p>${administratorTools ? "A key can't change anything." : "A key can't change anything, can't open anyone else's records and is never an administrator."} What the agent reads goes to the AI service you use it with. A key works for ${AGENT_KEY_DAYS} days, stops when you revoke it or delete your account, and needs you to be signed in on at least one browser.</p></section>${fresh ? created(fresh.key, fresh.name, origin) : ""}${
      administration
        ? `<section class="reading" aria-labelledby="agent-keys-administrator"><h2 id="agent-keys-administrator">Administrator tools</h2><p>You have administration open in this browser until ${time(administration)}. Until then you can allow one of your working keys to read what the administration pages show: Students, a student's coaching page, Invoices, Roles and Change history. It can't change anything.</p><p>An agent using an allowed key can read every student's records, and what it reads goes to the AI service you use it with. The <a href="/terms">Terms and privacy</a> page tells students this. Allowing stops when you end it here, when you end administration, when your administrator session runs out or when you sign out. It is recorded in Change history.</p></section>`
        : ""
    }
<section class="reading" aria-labelledby="agent-keys-current"><h2 id="agent-keys-current">Working keys</h2>${
      current.length
        ? `<ul>${current.map((item) => entry(item, csrf, administration)).join("")}</ul>`
        : '<p role="status">You have no working keys.</p>'
    }</section>
<section class="reading" aria-labelledby="agent-keys-new"><h2 id="agent-keys-new">Create a key</h2>${notice}${form}</section>${
      ended.length
        ? `<section class="reading" aria-labelledby="agent-keys-ended"><h2 id="agent-keys-ended">Ended</h2><ul>${ended.map((item) => entry(item, csrf, null)).join("")}</ul></section>`
        : ""
    }<section class="reading"><p><a href="/account">My account</a></p></section>`,
  );
}

export function agentKeysRefusal(
  status: "invalid" | "unavailable" | "no-administration",
): [number, string] {
  if (status === "no-administration")
    return [
      403,
      page(
        TITLE,
        `<section class="reading"><h1>Enter administration first</h1><p>Nothing changed. A key can be allowed to use administrator tools only from a browser that has administration open for your own account. Enter administration, then come back to this page.</p><p><a href="/admin">Administration</a> · <a href="${AGENT_KEYS_PATH}">${TITLE}</a></p></section>`,
      ),
    ];
  return status === "invalid"
    ? [
        400,
        page(
          TITLE,
          `<section class="reading"><h1>Nothing changed</h1><p>Open this page again from My account and use its forms.</p><p><a href="${AGENT_KEYS_PATH}">${TITLE}</a></p></section>`,
        ),
      ]
    : [
        503,
        page(
          TITLE,
          `<section class="reading"><h1>Your keys can't be checked right now</h1><p>Try again shortly. Nothing has changed.</p><p><a href="/account">My account</a></p></section>`,
        ),
      ];
}
