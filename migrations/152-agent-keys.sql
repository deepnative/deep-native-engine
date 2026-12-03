-- #916 (owner decisions on #915, 2 December 2026): a signed-in member can
-- create named agent keys for the MCP endpoint. Only the key's SHA-256 is
-- kept; the key itself is shown once. A key ends when it expires, when the
-- member revokes it, or with the account (the rows go with the principal).
-- Every migration re-runs at each start, so this file only adds.
BEGIN;
CREATE TABLE IF NOT EXISTS agent_keys (
 id uuid PRIMARY KEY,
 principal_id uuid NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
 name text NOT NULL CHECK(name=btrim(name) AND length(name) BETWEEN 1 AND 60 AND name !~ '[[:cntrl:]]'),
 key_hash text NOT NULL UNIQUE CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 -- The owner's account value when the key was made. Signing out of an account
 -- whose one browser holds that value replaces it, which ends the key.
 account_hash text NOT NULL CHECK(account_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 last_used_at timestamptz,
 CHECK(expires_at>created_at)
);
CREATE INDEX IF NOT EXISTS agent_keys_principal ON agent_keys(principal_id,created_at DESC);
INSERT INTO schema_migrations(version) VALUES(152) ON CONFLICT DO NOTHING;
COMMIT;
