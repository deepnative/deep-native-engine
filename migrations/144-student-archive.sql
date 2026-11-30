-- #881 (owner, 30 November 2026): an administrator archives, unarchives or
-- deletes a student. Archive is reversible and goes with the account. Each
-- archive, unarchive and delete is kept in staff change history with the
-- administrator's reason; unlike billing changes, these entries carry the
-- reason, because a deleted student has no page left to hold it. No foreign
-- keys: an entry outlives the student and the administrator it names, and
-- keeps no name of a deleted student. Every migration re-runs at each start.
BEGIN;
CREATE TABLE IF NOT EXISTS student_archives (
 owner_id uuid PRIMARY KEY REFERENCES learners(id) ON DELETE CASCADE,
 archived_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS student_account_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('archived','unarchived','deleted')),
 member_id uuid NOT NULL,
 reason text CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- An archive and a delete always say why.
 CHECK(action='unarchived' OR reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS student_account_events_time
 ON student_account_events(occurred_at DESC,id DESC);
DROP TRIGGER IF EXISTS student_account_events_append_only ON student_account_events;
CREATE TRIGGER student_account_events_append_only BEFORE UPDATE OR DELETE ON student_account_events
 FOR EACH ROW EXECUTE FUNCTION preserve_staff_change_event();
INSERT INTO schema_migrations(version) VALUES(144) ON CONFLICT DO NOTHING;
COMMIT;
