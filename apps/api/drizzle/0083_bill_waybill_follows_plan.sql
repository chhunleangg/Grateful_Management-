-- By air a bill prints the shipment's HAWB (hbl_no), or its MAWB (booking_no) when it has no HAWB.
-- Draft bills follow the plan: when an air shipment's HAWB or MAWB changes, every DRAFT tax
-- invoice, disbursement, debit note (hbl), credit note (ref_no) and record summary (bl_no) of it is
-- updated. Issued bills are left as they were sent. Same rule as billWaybill() in prefill.ts.
CREATE OR REPLACE FUNCTION sync_draft_bills_waybill(p_shipment uuid) RETURNS void AS $$
DECLARE
  w text;
BEGIN
  SELECT coalesce(nullif(trim(hbl_no), ''), nullif(trim(booking_no), '')) INTO w
    FROM shipments WHERE id = p_shipment AND transport_mode = 'AIR';
  IF w IS NULL THEN RETURN; END IF;

  UPDATE tax_invoices t SET hbl = w
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT' AND t.hbl IS DISTINCT FROM w;
  UPDATE disbursements t SET hbl = w
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT' AND t.hbl IS DISTINCT FROM w;
  UPDATE debit_notes t SET hbl = w
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT' AND t.hbl IS DISTINCT FROM w;
  UPDATE credit_notes t SET ref_no = w
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT' AND t.ref_no IS DISTINCT FROM w;
  UPDATE record_summaries t SET bl_no = w
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT' AND t.bl_no IS DISTINCT FROM w;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE OR REPLACE FUNCTION shipments_sync_draft_bills_waybill() RETURNS trigger AS $$
BEGIN
  PERFORM sync_draft_bills_waybill(NEW.id);
  RETURN NULL;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS shipments_sync_draft_bills_waybill ON shipments;--> statement-breakpoint
CREATE TRIGGER shipments_sync_draft_bills_waybill AFTER UPDATE OF hbl_no, booking_no, transport_mode ON shipments
  FOR EACH ROW WHEN (OLD.hbl_no IS DISTINCT FROM NEW.hbl_no OR OLD.booking_no IS DISTINCT FROM NEW.booking_no
                     OR OLD.transport_mode IS DISTINCT FROM NEW.transport_mode)
  EXECUTE FUNCTION shipments_sync_draft_bills_waybill();--> statement-breakpoint
SELECT sync_draft_bills_waybill(id) FROM shipments WHERE deleted_at IS NULL AND transport_mode = 'AIR';
