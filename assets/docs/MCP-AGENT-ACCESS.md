# Agent access (MCP)

A student can let an AI agent they run, such as Claude or Codex, read their own account through the [Model Context Protocol](https://modelcontextprotocol.io). This is the first slice of [#915](https://github.com/deepnative/deep-native-engine/issues/915), delivered in [#916](https://github.com/deepnative/deep-native-engine/issues/916): agent keys and read-only student tools. Nothing can be changed through MCP yet, and there are no administrator tools.

It is off unless the site is started with `DNE_MCP=enabled`. The hosted site does not set it; switching it on there is a separate owner decision (#915, decision 7).

## For a student

1. Open **My account → Agent access**.
2. Give the key a name, for example the computer it is for, and press **Create a key for 30 days**.
3. Copy the key. It is shown once. If you lose it, revoke it and create another.
4. In your agent's MCP settings, add a remote (HTTP) server:
   - Address: the site's address followed by `/mcp`
   - Header: `Authorization: Bearer <your key>`

You can have five working keys. The page keeps your 15 most recently ended keys for reference; older ones are removed. The page lists each key with when it was created, when it ends and when it was last used, and a **Revoke** button.

A key:

- reads only your own account: the same records your own pages show you;
- can't change anything;
- is never an administrator, whatever roles your account has;
- stops after 30 days, when you revoke it, when you delete your account, or when you are signed out of every browser.

What the agent reads goes to the AI service you use the agent with. Don't paste a key into chats, email or shared files.

## Tools

| Tool                  | What it reads                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| `whoami`              | Your display name, student reference, starting point and goal                                   |
| `get_billing_details` | The name, company and invoice email printed on your invoices, and whether you have saved them   |
| `get_coaching_hours`  | Your hours for a period, your rate, coaching terms, agreed changes and any administrator change |
| `list_invoices`       | Your invoices with totals, balance and state, and your course proposals                         |
| `get_invoice`         | One invoice: its lines, totals, and recorded payments and refunds                               |
| `get_invoice_pdf`     | The same PDF the invoice page downloads                                                         |
| `list_courses`        | Your course enrolment and its lessons                                                           |
| `export_my_records`   | Download my records, one page at a time                                                         |

Every tool is marked read-only, takes no student reference and refuses arguments it doesn't know. A tool for a feature the site hasn't set up says so.

## How it is kept safe

- **A key is not a sign-in.** A key is `dne_agent_` followed by 64 characters; a browser session is exactly 64 characters, so a key can't be sent as a cookie, and the endpoint never reads cookies. The value the server uses internally for a key is derived with a secret that exists only in the running process and is never sent anywhere.
- **Only a fingerprint is stored.** The `agent_keys` table holds the SHA-256 of each key, never the key.
- **The existing checks still run.** Each tool calls the same store method as the student's own page, which authorizes the student itself. No store was changed.
- **No administrator authority.** A key never creates or uses an administrator session, so the time-limited administrator entry and the `platform_admin` boundary are untouched.
- **Same-site and CSRF checks are unchanged** for every page. `/mcp` takes only `POST` with a key, refuses a request carrying another site's `Origin`, limits each key to 120 calls a minute and bodies to 64 KB.
- **A key never outlasts your sign-in.** An account with an email or password needs at least one browser still signed in. A browser-only account has one browser; signing it out ends every key made before.
- **One answer for every bad key.** A missing, malformed, unknown, expired or revoked key, or a deleted account, gets the same `401`.

## Protocol

`POST /mcp` speaks JSON-RPC without sessions or streaming. It accepts the stateless revision `2026-07-28` (`server/discover`, version in each request's `_meta`) and the earlier `2025-11-25`, `2025-06-18` and `2025-03-26` revisions, which start with `initialize`. It offers tools only.

## Not yet

Changing anything (saving hours, billing details, accepting a proposal), administrator tools, and recording in history whether a change came from the web or an agent are later slices on #915. Account deletion, the Admin role and entering administration stay browser-only by owner decision.
