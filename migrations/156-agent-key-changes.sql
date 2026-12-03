-- #929 (owner decisions 3 and 4 on #915): a student's agent key can make
-- changes only when its owner chose that as the key was created. Every key
-- made before this stays read-only. agent_change_events is the record of each
-- change an agent's key was used to make: which key, the name its owner gave
-- it, which tool, the outcome and the time. It holds no argument and no text
-- a tool was given. The row is written before the change is tried and its
-- outcome is filled in once. The rows go with the account.
-- Every migration re-runs at each start, so this file only adds.
BEGIN;
ALTER TABLE agent_keys ADD COLUMN IF NOT EXISTS can_change boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS agent_change_events (
 id uuid PRIMARY KEY,
 principal_id uuid NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
 -- Not a reference: ended keys are removed from agent_keys in time.
 key_id uuid NOT NULL,
 key_name text NOT NULL,
 tool text NOT NULL CHECK(tool ~ '^[a-z_]{1,60}$'),
 outcome text NOT NULL DEFAULT 'started' CHECK(outcome IN ('started','changed','refused','uncertain')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS agent_change_events_owner
 ON agent_change_events(principal_id,occurred_at DESC,id DESC);
-- The only update a row ever takes is its outcome, once.
CREATE OR REPLACE FUNCTION agent_change_event_outcome_once() RETURNS trigger AS $$
BEGIN
 IF OLD.outcome<>'started' OR NEW.outcome='started'
   OR (NEW.id,NEW.principal_id,NEW.key_id,NEW.key_name,NEW.tool,NEW.occurred_at)
     IS DISTINCT FROM (OLD.id,OLD.principal_id,OLD.key_id,OLD.key_name,OLD.tool,OLD.occurred_at) THEN
  RAISE EXCEPTION 'agent change events only take their outcome, once';
 END IF;
 RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS agent_change_events_outcome_once ON agent_change_events;
CREATE TRIGGER agent_change_events_outcome_once BEFORE UPDATE ON agent_change_events
 FOR EACH ROW EXECUTE FUNCTION agent_change_event_outcome_once();
INSERT INTO schema_migrations(version) VALUES(156) ON CONFLICT DO NOTHING;
COMMIT;
