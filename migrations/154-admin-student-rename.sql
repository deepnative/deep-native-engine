-- #922 (owner, 3 December 2026): an administrator changes a student's display
-- name. Each change is listed in staff change history with the previous name
-- in its reason column (none when the student had no name). The student can
-- still change their own name. Every migration re-runs at each start, so this
-- file only adds or replaces.
BEGIN;
ALTER TABLE student_account_events DROP CONSTRAINT IF EXISTS student_account_events_action_check;
ALTER TABLE student_account_events ADD CONSTRAINT student_account_events_action_check
 CHECK(action IN ('archived','unarchived','deleted','renamed'));
-- An archive and a delete always say why; a rename keeps the previous name, if any.
ALTER TABLE student_account_events DROP CONSTRAINT IF EXISTS student_account_events_check;
ALTER TABLE student_account_events ADD CONSTRAINT student_account_events_check
 CHECK(action IN ('unarchived','renamed') OR reason IS NOT NULL);
INSERT INTO schema_migrations(version) VALUES(154) ON CONFLICT DO NOTHING;
COMMIT;
