-- #920 (owner decisions on #915, 2 and 3 December 2026): an administrator can
-- allow one of their own agent keys to use administrator tools. The allowance
-- points at the administrator session it was made in and gives nothing by
-- itself: every administrator read still goes through
-- authorized_staff_profiles, so it ends when that session ends or expires,
-- when the member signs out, or when the Admin role is removed. It also ends
-- when the administrator ends it, or when the key is revoked or expires.
-- Every migration re-runs at each start, so this file only adds.
BEGIN;
CREATE TABLE IF NOT EXISTS agent_key_administration (
 key_id uuid PRIMARY KEY REFERENCES agent_keys(id) ON DELETE CASCADE,
 staff_id uuid NOT NULL REFERENCES administrator_sessions(staff_id) ON DELETE CASCADE,
 allowed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 ended_at timestamptz
);
CREATE INDEX IF NOT EXISTS agent_key_administration_staff ON agent_key_administration(staff_id);
-- Change history: who allowed or ended it and the latest time the allowance
-- could last. These rows are kept after the account is deleted, so they hold
-- no key, fingerprint, credential or name the member typed.
CREATE TABLE IF NOT EXISTS agent_key_administration_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('allowed','ended')),
 until timestamptz,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((action='allowed')=(until IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS agent_key_administration_events_time
 ON agent_key_administration_events(occurred_at DESC,id DESC);
DROP TRIGGER IF EXISTS agent_key_administration_events_append_only ON agent_key_administration_events;
CREATE TRIGGER agent_key_administration_events_append_only BEFORE UPDATE OR DELETE ON agent_key_administration_events
 FOR EACH ROW EXECUTE FUNCTION preserve_staff_change_event();
INSERT INTO schema_migrations(version) VALUES(153) ON CONFLICT DO NOTHING;
COMMIT;
