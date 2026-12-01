-- #871 (owner, 30 November 2026): a coaching billing period counts as ended
-- by the Toronto date on every issue path, as issuing from a draft already
-- did. Replaces the 141 guard, which used the UTC date. Every migration
-- re-runs at each start, so this file only replaces.
BEGIN;
CREATE OR REPLACE FUNCTION require_ended_coaching_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.coaching_month ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND NOT EXISTS(
   SELECT 1 FROM coaching_months m WHERE m.owner_id=NEW.owner_id AND m.month=NEW.coaching_month
     AND m.period_end<toronto_today())
 THEN RAISE EXCEPTION 'A coaching period is invoiced only after it has ended'; END IF;
 RETURN NEW;
END $$;
INSERT INTO schema_migrations(version) VALUES(148) ON CONFLICT DO NOTHING;
COMMIT;
