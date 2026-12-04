-- #923 (owner, 3 December 2026): students enter coaching hours only in
-- billing periods an administrator has opened. A row with no owner opens or
-- closes one company-wide two-week period (by its first day); a row with an
-- owner does so for that student only and takes precedence for them. A
-- period with no row is closed. At release only 1-14 Nov 2026 is open.
-- Every migration re-runs at each start, so this file only adds or replaces,
-- and the seed never reopens a period an administrator has since closed.
BEGIN;
CREATE TABLE IF NOT EXISTS coaching_period_openings (
 owner_id uuid REFERENCES learners(id) ON DELETE CASCADE,
 period_start date NOT NULL,
 open boolean NOT NULL,
 actor_id uuid,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE NULLS NOT DISTINCT (owner_id,period_start),
 CHECK(owner_id IS NOT NULL OR (period_start>=date '2026-11-01' AND (period_start-date '2026-11-01')%14=0))
);
INSERT INTO coaching_period_openings(owner_id,period_start,open)
 VALUES(NULL,date '2026-11-01',true) ON CONFLICT DO NOTHING;
-- Staff change history lists each open and close. 159 widens this later,
-- and its rows must survive a restart.
DO $$ BEGIN
IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=159) THEN
ALTER TABLE billing_change_events DROP CONSTRAINT IF EXISTS billing_change_events_action_check;
ALTER TABLE billing_change_events ADD CONSTRAINT billing_change_events_action_check
 CHECK(action IN ('plan_offered','rate_set','hours_returned','hours_overridden','hours_entered','billing_period_set','coaching_invoice_issued','monthly_invoice_issued','payment_recorded','payment_refunded','invoice_voided','test_payment_received','test_payment_failed','test_refund_recorded','issued_from_draft',
  'invoice_emailed','invoice_email_unconfirmed','invoice_email_simulated','terms_saved','agreed_early_release','agreed_refund','agreed_other','monthly_plan_cancelled','one_time_plan_cancelled',
  'plan_withdrawn','agreement_cancelled','payment_reversed','billing_item_set','invoice_marked_sent','billing_details_set',
  'period_opened','period_closed','student_period_opened','student_period_closed'));
END IF;
END $$;
INSERT INTO schema_migrations(version) VALUES(155) ON CONFLICT DO NOTHING;
COMMIT;
