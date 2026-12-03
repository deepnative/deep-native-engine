-- #932 (owner decisions 3 and 4 on #915): an administrator can let an allowed
-- agent key also make administrator changes. That is chosen on the Allow form
-- each time a key is allowed, so every allowance made before this reads only.
-- agent_administrator_change_events is what Change history shows for each
-- such change: the acting administrator session, which tool, the outcome and
-- the time. These rows are kept after an account is deleted, so they hold no
-- key, key name, argument or text a tool was given. The row is written before
-- the change is tried and its outcome is filled in once.
-- Every migration re-runs at each start, so this file only adds.
BEGIN;
ALTER TABLE agent_key_administration ADD COLUMN IF NOT EXISTS can_change boolean NOT NULL DEFAULT false;
ALTER TABLE agent_key_administration_events ADD COLUMN IF NOT EXISTS changes boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS agent_administrator_change_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 -- The owner's own record of the same change (agent_change_events.id). Not a
 -- reference: that row goes with the account and this one stays.
 change_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL,
 tool text NOT NULL CHECK(tool ~ '^[a-z_]{1,60}$'),
 outcome text NOT NULL DEFAULT 'started' CHECK(outcome IN ('started','changed','refused','uncertain')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS agent_administrator_change_events_time
 ON agent_administrator_change_events(occurred_at DESC,id DESC);
-- The only update a row ever takes is its outcome, once. It is never deleted.
CREATE OR REPLACE FUNCTION agent_administrator_change_event_kept() RETURNS trigger AS $$
BEGIN
 IF TG_OP='DELETE' OR OLD.outcome<>'started' OR NEW.outcome='started'
   OR (NEW.id,NEW.change_id,NEW.actor_id,NEW.tool,NEW.occurred_at)
     IS DISTINCT FROM (OLD.id,OLD.change_id,OLD.actor_id,OLD.tool,OLD.occurred_at) THEN
  RAISE EXCEPTION 'agent administrator change events only take their outcome, once';
 END IF;
 RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS agent_administrator_change_events_kept ON agent_administrator_change_events;
CREATE TRIGGER agent_administrator_change_events_kept BEFORE UPDATE OR DELETE ON agent_administrator_change_events
 FOR EACH ROW EXECUTE FUNCTION agent_administrator_change_event_kept();
INSERT INTO schema_migrations(version) VALUES(158) ON CONFLICT DO NOTHING;
COMMIT;
