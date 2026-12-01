-- #869 (owner, 30 November 2026): an administrator withdraws a course
-- proposal the student hasn't accepted, or cancels an accepted monthly
-- agreement from the next cycle, each with a reason the student sees. A
-- withdrawn proposal can't be accepted; invoices already issued are unchanged.
-- Every migration re-runs at each start, so this file only adds or replaces.
BEGIN;
ALTER TABLE simple_invoice_plans ADD COLUMN IF NOT EXISTS ended_by uuid REFERENCES principals(id) ON DELETE SET NULL;
ALTER TABLE simple_invoice_plans ADD COLUMN IF NOT EXISTS end_reason text;
ALTER TABLE simple_invoice_plans ADD COLUMN IF NOT EXISTS ended_at timestamptz;
ALTER TABLE simple_invoice_plans DROP CONSTRAINT IF EXISTS simple_invoice_plans_state_check;
ALTER TABLE simple_invoice_plans ADD CONSTRAINT simple_invoice_plans_state_check
 CHECK(state IN ('offered','active','cancelled','withdrawn'));
-- A withdrawn proposal was never accepted; an administrator's end has a reason.
ALTER TABLE simple_invoice_plans DROP CONSTRAINT IF EXISTS simple_invoice_plans_withdrawn_check;
ALTER TABLE simple_invoice_plans ADD CONSTRAINT simple_invoice_plans_withdrawn_check
 CHECK(state<>'withdrawn' OR (accepted_at IS NULL AND end_reason IS NOT NULL));
ALTER TABLE simple_invoice_plans DROP CONSTRAINT IF EXISTS simple_invoice_plans_end_reason_check;
ALTER TABLE simple_invoice_plans ADD CONSTRAINT simple_invoice_plans_end_reason_check
 CHECK(end_reason IS NULL OR (length(btrim(end_reason)) BETWEEN 1 AND 500 AND ended_at IS NOT NULL AND state IN ('cancelled','withdrawn')));
-- Replaces the 082 guard: a withdrawn proposal stays withdrawn, and how a plan
-- ended can't be rewritten. Everything else is unchanged.
CREATE OR REPLACE FUNCTION preserve_simple_invoice_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.owner_id,NEW.workspace_id,NEW.terms,NEW.created_at)
 IS DISTINCT FROM ROW(OLD.owner_id,OLD.workspace_id,OLD.terms,OLD.created_at)
 THEN RAISE EXCEPTION 'Course billing terms are immutable'; END IF;
 IF OLD.accepted_at IS NOT NULL AND ROW(NEW.accepted_at,NEW.recipient_name,NEW.recipient_email) IS DISTINCT FROM ROW(OLD.accepted_at,OLD.recipient_name,OLD.recipient_email)
 THEN RAISE EXCEPTION 'Accepted billing consent is immutable'; END IF;
 IF (OLD.state IN ('cancelled','withdrawn') AND NEW.state<>OLD.state) OR NEW.next_cycle<OLD.next_cycle
 THEN RAISE EXCEPTION 'Billing cannot resume without new consent'; END IF;
 IF OLD.ended_at IS NOT NULL AND ROW(NEW.ended_by,NEW.end_reason,NEW.ended_at) IS DISTINCT FROM ROW(OLD.ended_by,OLD.end_reason,OLD.ended_at)
  AND NOT (NEW.ended_by IS NULL AND OLD.ended_by IS NOT NULL AND ROW(NEW.end_reason,NEW.ended_at)=ROW(OLD.end_reason,OLD.ended_at))
 THEN RAISE EXCEPTION 'How a plan ended is immutable'; END IF;
 RETURN NEW;
END $$;
-- Staff change history gains both actions.
-- Every migration re-runs at each start; 147 widens this, and its rows must survive a restart.
DO $$ BEGIN
IF NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=147) THEN
ALTER TABLE billing_change_events DROP CONSTRAINT IF EXISTS billing_change_events_action_check;
ALTER TABLE billing_change_events ADD CONSTRAINT billing_change_events_action_check
 CHECK(action IN ('plan_offered','rate_set','hours_returned','hours_overridden','hours_entered','billing_period_set','coaching_invoice_issued','monthly_invoice_issued','payment_recorded','payment_refunded','invoice_voided','test_payment_received','test_payment_failed','test_refund_recorded','issued_from_draft',
  'invoice_emailed','invoice_email_unconfirmed','invoice_email_simulated','terms_saved','agreed_early_release','agreed_refund','agreed_other','monthly_plan_cancelled','one_time_plan_cancelled',
  'plan_withdrawn','agreement_cancelled'));
END IF;
END $$;
INSERT INTO schema_migrations(version) VALUES(146) ON CONFLICT DO NOTHING;
COMMIT;
