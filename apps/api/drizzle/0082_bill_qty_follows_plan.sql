-- A bill's quantity (Pkgs + unit) is the Cargo quantity typed on its shipping plan.
-- Draft bills follow the plan: when the plan's quantity or unit changes, every DRAFT tax
-- invoice, disbursement, debit note, credit note and record summary of that shipment is updated.
-- Issued bills are left as they were sent to the client.
CREATE OR REPLACE FUNCTION shipment_qty_text(q numeric, unit text) RETURNS text AS $$
  SELECT CASE WHEN q IS NULL OR q = 0 THEN NULL ELSE trim(concat_ws(' ', trim_scale(q)::text, unit)) END
$$ LANGUAGE sql IMMUTABLE;--> statement-breakpoint
CREATE OR REPLACE FUNCTION sync_draft_bills_qty(p_shipment uuid) RETURNS void AS $$
DECLARE
  q numeric;
  u text;
  dir text;
BEGIN
  SELECT quantity, quantity_unit, direction::text INTO q, u, dir FROM shipments WHERE id = p_shipment;
  IF q IS NULL OR q = 0 THEN RETURN; END IF;
  u := coalesce(u, CASE WHEN dir = 'IMPORT' THEN 'PKGS' ELSE 'CTNS' END);

  UPDATE tax_invoices t SET pkgs = trim_scale(q)::text, pkgs_unit = u
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT'
     AND (t.pkgs IS DISTINCT FROM trim_scale(q)::text OR t.pkgs_unit IS DISTINCT FROM u);
  UPDATE disbursements t SET pkgs = trim_scale(q)::text, pkgs_unit = u
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT'
     AND (t.pkgs IS DISTINCT FROM trim_scale(q)::text OR t.pkgs_unit IS DISTINCT FROM u);
  UPDATE debit_notes t SET pkgs = trim_scale(q)::text, pkgs_unit = u
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT'
     AND (t.pkgs IS DISTINCT FROM trim_scale(q)::text OR t.pkgs_unit IS DISTINCT FROM u);
  UPDATE credit_notes t SET quantity_text = shipment_qty_text(q, u)
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT'
     AND t.quantity_text IS DISTINCT FROM shipment_qty_text(q, u);
  UPDATE record_summaries t SET quantity_text = shipment_qty_text(q, u)
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT'
     AND t.quantity_text IS DISTINCT FROM shipment_qty_text(q, u);
END $$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE OR REPLACE FUNCTION shipments_sync_draft_bills_qty() RETURNS trigger AS $$
BEGIN
  PERFORM sync_draft_bills_qty(NEW.id);
  RETURN NULL;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS shipments_sync_draft_bills_qty ON shipments;--> statement-breakpoint
CREATE TRIGGER shipments_sync_draft_bills_qty AFTER UPDATE OF quantity, quantity_unit ON shipments
  FOR EACH ROW WHEN (OLD.quantity IS DISTINCT FROM NEW.quantity OR OLD.quantity_unit IS DISTINCT FROM NEW.quantity_unit)
  EXECUTE FUNCTION shipments_sync_draft_bills_qty();--> statement-breakpoint
-- Bring today's draft bills in line with their plans.
SELECT sync_draft_bills_qty(id) FROM shipments WHERE deleted_at IS NULL AND quantity > 0;
