-- #883 (owner, 4 December 2026): an administrator sends a payment reminder
-- by hand for a sent invoice with a balance due. Each attempt is kept with
-- the address it went to, so the invoice's timeline lists them; only a sent
-- one counts towards the one-reminder-every-7-days limit. A reminder never
-- changes the invoice's own delivery.
-- Every migration re-runs at each start, so this file only adds or replaces.
BEGIN;
CREATE TABLE IF NOT EXISTS simple_invoice_reminders (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 invoice_id uuid NOT NULL REFERENCES simple_invoices(id) ON DELETE CASCADE,
 operation_id uuid NOT NULL,
 actor_id uuid,
 email text NOT NULL CHECK(length(email) BETWEEN 3 AND 320),
 -- None while the email is being handed over.
 outcome text CHECK(outcome IS NULL OR outcome IN ('sent','failed','unconfirmed')),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 UNIQUE(invoice_id,operation_id)
);
CREATE INDEX IF NOT EXISTS simple_invoice_reminders_invoice
 ON simple_invoice_reminders(invoice_id,started_at);
-- Staff change history lists each reminder attempt.
ALTER TABLE billing_change_events DROP CONSTRAINT IF EXISTS billing_change_events_action_check;
ALTER TABLE billing_change_events ADD CONSTRAINT billing_change_events_action_check
 CHECK(action IN ('plan_offered','rate_set','hours_returned','hours_overridden','hours_entered','billing_period_set','coaching_invoice_issued','monthly_invoice_issued','payment_recorded','payment_refunded','invoice_voided','test_payment_received','test_payment_failed','test_refund_recorded','issued_from_draft',
  'invoice_emailed','invoice_email_unconfirmed','invoice_email_simulated','terms_saved','agreed_early_release','agreed_refund','agreed_other','monthly_plan_cancelled','one_time_plan_cancelled',
  'plan_withdrawn','agreement_cancelled','payment_reversed','billing_item_set','invoice_marked_sent','billing_details_set',
  'period_opened','period_closed','student_period_opened','student_period_closed',
  'invoice_reminder_sent','invoice_reminder_simulated','invoice_reminder_failed','invoice_reminder_unconfirmed'));
INSERT INTO schema_migrations(version) VALUES(159) ON CONFLICT DO NOTHING;
COMMIT;
