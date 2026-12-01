-- #868 (owner, 30 November 2026): an administrator may enter hours, with a
-- reason, for a started billing period the student left empty. The period is
-- created submitted at revision 1, and its change record says "new": the
-- period had no hours before. This reverses OVR832-03 from #832. Every
-- migration re-runs at each start, so this file only replaces constraints.
BEGIN;
ALTER TABLE coaching_hours_overrides DROP CONSTRAINT IF EXISTS coaching_hours_overrides_state_check;
ALTER TABLE coaching_hours_overrides ADD CONSTRAINT coaching_hours_overrides_state_check
 CHECK(state IN ('draft','submitted','new'));
-- A change makes revision 2 or later; an entry creates the period at 1.
ALTER TABLE coaching_hours_overrides DROP CONSTRAINT IF EXISTS coaching_hours_overrides_revision_check;
ALTER TABLE coaching_hours_overrides ADD CONSTRAINT coaching_hours_overrides_revision_check
 CHECK(revision>1 OR (revision=1 AND state='new' AND previous_minutes=0));
-- Staff change history gains hours an administrator entered.
-- Every migration re-runs at each start; 146 widens this, and its rows must survive a restart.
DO $$ BEGIN
IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=146) THEN
ALTER TABLE billing_change_events DROP CONSTRAINT IF EXISTS billing_change_events_action_check;
ALTER TABLE billing_change_events ADD CONSTRAINT billing_change_events_action_check
 CHECK(action IN ('plan_offered','rate_set','hours_returned','hours_overridden','hours_entered','billing_period_set','coaching_invoice_issued','monthly_invoice_issued','payment_recorded','payment_refunded','invoice_voided','test_payment_received','test_payment_failed','test_refund_recorded','issued_from_draft'));
END IF;
END $$;
INSERT INTO schema_migrations(version) VALUES(143) ON CONFLICT DO NOTHING;
COMMIT;
