-- #906 (owner, 1 December 2026): new real invoices are numbered DN-YYYY-NNNN,
-- a counter per Toronto issue year that starts at 0001 each January. The
-- year's row is updated inside the issuing transaction, so two concurrent
-- issues never share a number and a rolled-back issue uses none; a number is
-- never reused, voided invoices included. Invoices issued before keep their
-- INV- or DN- numbers. Samples keep the SAMPLE- series. Every migration
-- re-runs at each start, so this file only adds.
BEGIN;
CREATE TABLE IF NOT EXISTS simple_invoice_year_numbers (
 year integer PRIMARY KEY CHECK(year BETWEEN 2000 AND 9999),
 next integer NOT NULL CHECK(next BETWEEN 1 AND 10000)
);
-- The next number for an invoice issued on `issued` (a Toronto date). The
-- counter row is created or locked and advanced in the caller's transaction.
CREATE OR REPLACE FUNCTION allocate_invoice_number(issued date) RETURNS text
LANGUAGE sql AS $$
 INSERT INTO simple_invoice_year_numbers AS y(year,next)
 VALUES(extract(year FROM issued)::integer,2)
 ON CONFLICT(year) DO UPDATE SET next=y.next+1
 RETURNING 'DN-'||y.year||'-'||lpad((y.next-1)::text,4,'0')
$$;
INSERT INTO schema_migrations(version) VALUES(151) ON CONFLICT DO NOTHING;
COMMIT;
