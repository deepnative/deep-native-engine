import {
  AGENT_CHANGES_LISTED,
  AGENT_KEY_DAYS,
  AGENT_KEY_LIMIT,
  AGENT_KEY_NAME_LENGTH,
  type AgentChangeEntry,
  type AgentKeyEntry,
} from "./agent-keys.ts";
import { ADMIN_CHANGE_TITLES } from "./mcp-admin-tool-titles.ts";
import { WRITE_TOOL_TITLES } from "./mcp-write-tools.ts";

const TOOL_TITLES: Record<string, string> = {
  ...WRITE_TOOL_TITLES,
  ...ADMIN_CHANGE_TITLES,
};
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
    return `<p>Administrator tools are allowed until ${time(item.administratorUntil)}, or until you end administration. ${item.administratorChanges ? "This key can also make administrator changes." : "It reads only."}</p><form method="post" action="${action}/end">${hidden(csrf)}<button type="submit" class="secondary">End administrator tools for ${escape(item.name)}</button></form>`;
  return administration
    ? `<form method="post" action="${action}">${hidden(csrf)}${item.canChange ? '<label class="check"><input type="checkbox" name="changes" value="yes"><span>Also let this key make administrator changes: record payments and refunds, void and email invoices, propose and end course billing, archive and rename students, give the Coach role and set coaches, and do coaching administration: rates, billing periods, hours, coaching terms and issuing coaching invoices; and work the support desk: take, answer, resolve and revoke support requests.</span></label>' : ""}<button type="submit" class="secondary">Allow administrator tools for ${escape(item.name)} until ${time(administration)}</button></form>`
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
  // #929: which keys can make changes is said for every key.
  const may = item.canChange ? "Can make changes." : "Read only.";
  return `<li><strong>${escape(item.name)}</strong><p>${may} Created ${time(item.createdAt)}. ${state} ${used}</p>${administratorControl(item, csrf, administration)}${revoke}</li>`;
}

/** Shown once, in the answer to the form that created the key. */
function created(
  key: string,
  name: string,
  origin: string,
  canChange: boolean,
) {
  return `<section class="reading" aria-labelledby="agent-key-created"><h2 id="agent-key-created">Copy your new key now</h2><p role="status">Key “${escape(name)}” created. This is the only time it is shown. If you lose it, revoke it and create another.</p><p><code>${escape(key)}</code></p><p>In your agent's MCP settings, add a remote (HTTP) server with this address and header:</p><p>Address: <code>${escape(origin)}/mcp</code><br>Header: <code>Authorization: Bearer ${escape(key)}</code></p><p>Anyone with this key can read ${canChange ? "and change " : ""}your account until you revoke it. Don't paste it into chats, email or shared files.</p></section>`;
}

const OUTCOMES = {
  changed: "Done",
  refused: "Refused; nothing changed",
  uncertain: "Outcome uncertain",
  started: "Outcome not recorded",
};
/** #929 MCPWRITE-02: the member's agents' latest changes, newest first. */
function changesSection(changes: AgentChangeEntry[]) {
  return changes.length
    ? `<section class="reading" aria-labelledby="agent-keys-changes"><h2 id="agent-keys-changes">Changes your agents made</h2><p>The latest ${AGENT_CHANGES_LISTED}, newest first. Each is a change an agent asked for with one of your keys.</p><ul>${changes.map((item) => `<li>${time(item.occurredAt)}: ${escape(TOOL_TITLES[item.tool] ?? item.tool)}, with key “${escape(item.keyName)}”. ${OUTCOMES[item.outcome]}.</li>`).join("")}</ul></section>`
    : "";
}

/** #916 MCP-07: the member's own agent keys; every change is a form here. */
export function agentKeysPage(
  entries: AgentKeyEntry[],
  csrf: string,
  origin: string,
  fresh?: { key: string; name: string; entry?: AgentKeyEntry },
  problem?: "invalid" | "limit",
  /** #920: when this browser's administrator session ends, if it has one. */
  administration: Date | null = null,
  /** #929: the latest changes made with this member's keys. */
  changes: AgentChangeEntry[] = [],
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
      ? `<form method="post" action="${AGENT_KEYS_PATH}">${hidden(csrf)}<label for="agent-key-name">Name, so you can tell your keys apart</label><input id="agent-key-name" name="name" maxlength="${AGENT_KEY_NAME_LENGTH}" required autocomplete="off" placeholder="For example: Laptop"><label class="check"><input type="checkbox" name="changes" value="yes"><span>This key can also make changes: save your billing details and draft hours, request or recall an invoice, accept a course proposal, cancel future billing, enrol in or withdraw from the course, send or withdraw a support request, start, save or delete a learning notebook, update your profile, allow or stop operator downloads of your records, and do what your community pages do: join or leave a circle, choose circle sharing and post in a circle discussion, register for a practice event, save, submit and share a contribution, and save a private workflow note; and do what your older learning pages do: open, start and complete a lesson, save a practice note, run a practice session, choose an assignment and work an attempt, and keep milestones, career planning and the starter exercise; and do what Private evidence does: save, revise, send for review and delete a text sample, permit and run an AI simulation, and make a private copy of a provided example or a submitted assignment.</span></label><button type="submit">Create a key for ${AGENT_KEY_DAYS} days</button></form>`
      : `<p>You have ${AGENT_KEY_LIMIT} working keys. Revoke one to create another.</p>`;
  return page(
    TITLE,
    `<section class="reading"><p class="eyebrow">My account</p><h1>${TITLE}</h1><p class="lead">An agent key lets an AI agent you run, such as Claude or Codex, read your own account here through MCP: your billing details, coaching hours, invoices, courses, support requests, learning notebooks and saved records.</p><p>${administratorTools ? "A key only reads unless you tick the box below when you create it." : "A key only reads unless you tick the box below when you create it. It can't open anyone else's records and is never an administrator."} A key that can make changes can't delete your account, change how you sign in or create another key. What the agent reads goes to the AI service you use it with. A key works for ${AGENT_KEY_DAYS} days, stops when you revoke it or delete your account, and needs you to be signed in on at least one browser.</p></section>${fresh ? created(fresh.key, fresh.name, origin, fresh.entry?.canChange === true) : ""}${
      administration
        ? `<section class="reading" aria-labelledby="agent-keys-administrator"><h2 id="agent-keys-administrator">Administrator tools</h2><p>You have administration open in this browser until ${time(administration)}. Until then you can allow one of your working keys to read what the administration pages show: Students, a student's coaching page, Invoices, Roles, Change history and the support desk. It changes nothing unless you tick the box when you allow it, and that box is offered only for a key that can make changes. Each change then takes two calls from the agent and is listed in Change history. No key can delete a student or give the Admin role.</p><p>An agent using an allowed key can read every student's records, and what it reads goes to the AI service you use it with. The <a href="/terms">Terms and privacy</a> page tells students this. Allowing stops when you end it here, when you end administration, when your administrator session runs out or when you sign out. It is recorded in Change history.</p></section>`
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
    }${changesSection(changes)}<section class="reading"><p><a href="/account">My account</a></p></section>`,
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
