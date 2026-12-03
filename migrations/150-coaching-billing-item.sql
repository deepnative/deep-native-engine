-- #904 (owner, 1 December 2026): an administrator sets each student's billing
-- item, the words that start the line of their coaching invoices. Without
-- one the line reads "Coaching services". Issued invoices keep the line they
-- were issued with; each change is listed in staff change history, with the
-- new item in the entry's reason column. Every migration re-runs at each
-- start, so this file only adds or replaces.
BEGIN;
CREATE TABLE IF NOT EXISTS coaching_billing_items (
 owner_id uuid PRIMARY KEY REFERENCES learners(id) ON DELETE CASCADE,
 item text NOT NULL CHECK(item=btrim(item) AND length(item) BETWEEN 1 AND 100 AND item !~ '[\n\r\t]'),
 revision integer NOT NULL CHECK(revision>0),
 actor_id uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Every migration re-runs at each start; 154 and 155 widen this, and its rows must survive a restart.
DO $$ BEGIN
IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=154) THEN
ALTER TABLE billing_change_events DROP CONSTRAINT IF EXISTS billing_change_events_action_check;
ALTER TABLE billing_change_events ADD CONSTRAINT billing_change_events_action_check
 CHECK(action IN ('plan_offered','rate_set','hours_returned','hours_overridden','hours_entered','billing_period_set','coaching_invoice_issued','monthly_invoice_issued','payment_recorded','payment_refunded','invoice_voided','test_payment_received','test_payment_failed','test_refund_recorded','issued_from_draft',
  'invoice_emailed','invoice_email_unconfirmed','invoice_email_simulated','terms_saved','agreed_early_release','agreed_refund','agreed_other','monthly_plan_cancelled','one_time_plan_cancelled',
  'plan_withdrawn','agreement_cancelled','payment_reversed','billing_item_set'));
END IF;
END $$;
INSERT INTO schema_migrations(version) VALUES(150) ON CONFLICT DO NOTHING;
COMMIT;
