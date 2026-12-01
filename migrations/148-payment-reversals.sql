-- #859 (owner, 30 November 2026): an administrator reverses a payment that
-- was recorded by mistake, with a reason. The balance is due again, and the
-- payment and its reversal both stay listed. The student sees the reversal;
-- the reason is for staff only. A reversal is not a refund: no money moved.
-- Only a staff-recorded receipt can be reversed, once, and only while it
-- isn't needed to cover a recorded refund. Every migration re-runs at each
-- start, so this file only adds or replaces.
BEGIN;
CREATE TABLE IF NOT EXISTS simple_invoice_payment_reversals (
 payment_id uuid PRIMARY KEY REFERENCES simple_invoice_payments(id) ON DELETE CASCADE,
 invoice_id uuid NOT NULL REFERENCES simple_invoices(id) ON DELETE CASCADE,
 actor_id uuid REFERENCES principals(id) ON DELETE SET NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 reversed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE FUNCTION require_reversible_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM simple_invoice_payments WHERE id=NEW.payment_id AND invoice_id=NEW.invoice_id
   AND kind='receipt' AND verification='manual_unverified')
 THEN RAISE EXCEPTION 'Only a staff-recorded receipt can be reversed'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS simple_invoice_reversal_receipt ON simple_invoice_payment_reversals;
CREATE TRIGGER simple_invoice_reversal_receipt BEFORE INSERT ON simple_invoice_payment_reversals
 FOR EACH ROW EXECUTE FUNCTION require_reversible_payment();
-- Like the payments it reverses: kept as written, cleared only with its
-- invoice or when the staff account behind it is deleted.
CREATE OR REPLACE FUNCTION preserve_simple_invoice_reversal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM simple_invoices WHERE id=OLD.invoice_id) THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND OLD.actor_id IS NOT NULL AND NEW.actor_id IS NULL
  AND NOT EXISTS(SELECT 1 FROM principals WHERE id=OLD.actor_id)
  AND (to_jsonb(NEW)-'actor_id')=(to_jsonb(OLD)-'actor_id') THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Payment reversals are immutable';
END $$;
DROP TRIGGER IF EXISTS simple_invoice_reversal_immutable ON simple_invoice_payment_reversals;
CREATE TRIGGER simple_invoice_reversal_immutable BEFORE UPDATE OR DELETE ON simple_invoice_payment_reversals
 FOR EACH ROW EXECUTE FUNCTION preserve_simple_invoice_reversal();
-- Replaces the 106 guard: the paid total may fall only to exactly the
-- receipts that weren't reversed. Refunds still never decrease.
CREATE OR REPLACE FUNCTION preserve_simple_invoice_money() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.refunded_cents<OLD.refunded_cents
 THEN RAISE EXCEPTION 'Recorded invoice totals cannot decrease'; END IF;
 IF NEW.paid_cents<OLD.paid_cents AND NEW.paid_cents<>(
   SELECT COALESCE(sum(p.amount_cents),0) FROM simple_invoice_payments p
    WHERE p.invoice_id=NEW.id AND p.kind='receipt'
      AND NOT EXISTS(SELECT 1 FROM simple_invoice_payment_reversals r WHERE r.payment_id=p.id))
 THEN RAISE EXCEPTION 'Recorded invoice totals cannot decrease'; END IF;
 RETURN NEW;
END $$;
-- Staff change history gains the reversal.
-- Every migration re-runs at each start; 150 widens this, and its rows must survive a restart.
DO $$ BEGIN
IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=150) THEN
ALTER TABLE billing_change_events DROP CONSTRAINT IF EXISTS billing_change_events_action_check;
ALTER TABLE billing_change_events ADD CONSTRAINT billing_change_events_action_check
 CHECK(action IN ('plan_offered','rate_set','hours_returned','hours_overridden','hours_entered','billing_period_set','coaching_invoice_issued','monthly_invoice_issued','payment_recorded','payment_refunded','invoice_voided','test_payment_received','test_payment_failed','test_refund_recorded','issued_from_draft',
  'invoice_emailed','invoice_email_unconfirmed','invoice_email_simulated','terms_saved','agreed_early_release','agreed_refund','agreed_other','monthly_plan_cancelled','one_time_plan_cancelled',
  'plan_withdrawn','agreement_cancelled','payment_reversed'));
END IF;
END $$;
INSERT INTO schema_migrations(version) VALUES(148) ON CONFLICT DO NOTHING;
COMMIT;
