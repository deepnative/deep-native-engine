-- #858 (owner, 30 November and 3 December 2026): an invoice whose email is
-- Unconfirmed, or left Sending for more than 10 minutes, can be sent again,
-- to an address the administrator may correct for that send, or marked as
-- sent once the student confirmed they received it. Each attempt is kept
-- with the address it went to, so the invoice's timeline lists them. The
-- issued document keeps its frozen recipient.
-- #921 (owner, 3 December 2026): an administrator edits a student's billing
-- details; each edit is listed in staff change history, naming the fields
-- changed but not the address.
-- Every migration re-runs at each start, so this file only adds or replaces.
BEGIN;
CREATE TABLE IF NOT EXISTS simple_invoice_deliveries (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 invoice_id uuid NOT NULL REFERENCES simple_invoices(id) ON DELETE CASCADE,
 operation_id uuid NOT NULL,
 actor_id uuid,
 -- The address this attempt went to; none when an administrator marked it sent.
 email text CHECK(email IS NULL OR length(email) BETWEEN 3 AND 320),
 again boolean NOT NULL DEFAULT false,
 outcome text CHECK(outcome IS NULL OR outcome IN ('sent','unconfirmed','marked_sent')),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 CHECK((outcome='marked_sent')=(email IS NULL)),
 UNIQUE(invoice_id,operation_id)
);
CREATE INDEX IF NOT EXISTS simple_invoice_deliveries_invoice
 ON simple_invoice_deliveries(invoice_id,started_at);
-- 155 widens this later, and its rows must survive a restart.
DO $$ BEGIN
IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=155) THEN
ALTER TABLE billing_change_events DROP CONSTRAINT IF EXISTS billing_change_events_action_check;
ALTER TABLE billing_change_events ADD CONSTRAINT billing_change_events_action_check
 CHECK(action IN ('plan_offered','rate_set','hours_returned','hours_overridden','hours_entered','billing_period_set','coaching_invoice_issued','monthly_invoice_issued','payment_recorded','payment_refunded','invoice_voided','test_payment_received','test_payment_failed','test_refund_recorded','issued_from_draft',
  'invoice_emailed','invoice_email_unconfirmed','invoice_email_simulated','terms_saved','agreed_early_release','agreed_refund','agreed_other','monthly_plan_cancelled','one_time_plan_cancelled',
  'plan_withdrawn','agreement_cancelled','payment_reversed','billing_item_set','invoice_marked_sent','billing_details_set'));
END IF;
END $$;
INSERT INTO schema_migrations(version) VALUES(154) ON CONFLICT DO NOTHING;
COMMIT;
