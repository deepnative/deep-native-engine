-- #892 (owner, 30 November 2026): at the official launch, the guarded
-- launch cleanup deletes every sample invoice, including ones on the
-- administrator accounts it keeps. Sample invoices are not billing records,
-- so the six-year retention does not apply to them. Only a transaction that
-- sets dne.sample_invoice_cleanup='on' (the launch cleanup) may delete a
-- sample invoice that still has an account. Real invoices are unchanged.
-- Every migration re-runs at each start, so this file only replaces.
BEGIN;
CREATE OR REPLACE FUNCTION guard_simple_invoice_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.owner_id IS NULL AND (OLD.sample OR simple_invoice_retained_until(OLD.document) < toronto_today()) THEN
   RETURN OLD;
  END IF;
  IF OLD.sample AND current_setting('dne.sample_invoice_cleanup', true) = 'on' THEN
   RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Issued invoice is retained';
 END IF;
 IF NEW.owner_id IS DISTINCT FROM OLD.owner_id AND NOT
  (NEW.owner_id IS NULL AND NOT EXISTS(SELECT 1 FROM learners WHERE id=OLD.owner_id))
 THEN RAISE EXCEPTION 'Invoice ownership cannot change'; END IF;
 RETURN NEW;
END $$;
-- The automatic launch cleanup runs once per database: its row here means
-- later starts skip it, and staff Change history shows it with its counts.
-- Counts only; no names, emails or ids. Rows can't be edited or deleted.
CREATE TABLE IF NOT EXISTS launch_cleanup_runs (
 id bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 name text PRIMARY KEY,
 completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 accounts_deleted integer NOT NULL CHECK(accounts_deleted >= 0),
 sample_invoices_deleted integer NOT NULL CHECK(sample_invoices_deleted >= 0),
 real_invoices_kept integer NOT NULL CHECK(real_invoices_kept >= 0)
);
DROP TRIGGER IF EXISTS launch_cleanup_runs_append_only ON launch_cleanup_runs;
CREATE TRIGGER launch_cleanup_runs_append_only BEFORE UPDATE OR DELETE ON launch_cleanup_runs
 FOR EACH ROW EXECUTE FUNCTION preserve_staff_change_event();
INSERT INTO schema_migrations(version) VALUES(145) ON CONFLICT DO NOTHING;
COMMIT;
