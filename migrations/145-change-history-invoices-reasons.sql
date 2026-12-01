-- #873 (owner, 30 November 2026): staff change history names the invoice an
-- entry is about and links to it, shows the reason an action required, and
-- lists invoice emails, coaching terms, agreed changes and a student
-- cancelling a plan. The number is kept on the entry, so it still reads after
-- the invoice itself is removed. Entries written earlier have no number or
-- reason; the append-only trigger keeps them as they were. A student who
-- cancels is the one who acted, so the entry names them as its actor.
-- Every migration re-runs at each start, so this file only adds or replaces.
BEGIN;
ALTER TABLE billing_change_events ADD COLUMN IF NOT EXISTS invoice_id uuid;
ALTER TABLE billing_change_events ADD COLUMN IF NOT EXISTS invoice_number text;
ALTER TABLE billing_change_events ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE billing_change_events DROP CONSTRAINT IF EXISTS billing_change_events_invoice_number_check;
ALTER TABLE billing_change_events ADD CONSTRAINT billing_change_events_invoice_number_check
 CHECK(invoice_number IS NULL OR (invoice_id IS NOT NULL AND length(invoice_number) BETWEEN 1 AND 40));
ALTER TABLE billing_change_events DROP CONSTRAINT IF EXISTS billing_change_events_reason_check;
ALTER TABLE billing_change_events ADD CONSTRAINT billing_change_events_reason_check
 CHECK(reason IS NULL OR length(btrim(reason)) BETWEEN 1 AND 1000);
-- Every migration re-runs at each start; 146 widens this, and its rows must survive a restart.
DO $$ BEGIN
IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=146) THEN
ALTER TABLE billing_change_events DROP CONSTRAINT IF EXISTS billing_change_events_action_check;
ALTER TABLE billing_change_events ADD CONSTRAINT billing_change_events_action_check
 CHECK(action IN ('plan_offered','rate_set','hours_returned','hours_overridden','hours_entered','billing_period_set','coaching_invoice_issued','monthly_invoice_issued','payment_recorded','payment_refunded','invoice_voided','test_payment_received','test_payment_failed','test_refund_recorded','issued_from_draft',
  'invoice_emailed','invoice_email_unconfirmed','invoice_email_simulated','terms_saved','agreed_early_release','agreed_refund','agreed_other','monthly_plan_cancelled','one_time_plan_cancelled'));
END IF;
END $$;
INSERT INTO schema_migrations(version) VALUES(145) ON CONFLICT DO NOTHING;
COMMIT;
