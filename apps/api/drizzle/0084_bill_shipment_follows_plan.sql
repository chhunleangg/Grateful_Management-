-- Draft bills follow their shipping plan's container, size, shipper and consignee, as they already
-- follow its quantity (0082) and waybill (0083). Same rules as the bill prefill (prefill.ts):
--   container no.: LCL -> 'LCL'; by air -> the flight no. (else the containers); else the containers
--   container size: none for LCL; else the first container's
-- Runs when a shipment or its containers change. Issued bills are left as they were sent.
CREATE OR REPLACE FUNCTION sync_draft_bills_shipment(p_shipment uuid) RETURNS void AS $$
DECLARE
  s record;
  ctnrs text;
  ctnr text;
  sz text;
BEGIN
  SELECT sh.load_type::text AS load_type, sh.transport_mode::text AS transport_mode, sh.flight_no,
         nullif(trim(sh.shipper_name), '') AS shipper, cn.name AS consignee
    INTO s
    FROM shipments sh LEFT JOIN consignees cn ON cn.id = sh.consignee_id
   WHERE sh.id = p_shipment AND sh.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT string_agg(container_no, ', ' ORDER BY sort_order) INTO ctnrs FROM containers WHERE shipment_id = p_shipment;
  ctnr := CASE WHEN s.load_type = 'LCL' THEN 'LCL'
               WHEN s.transport_mode = 'AIR' THEN coalesce(s.flight_no, ctnrs)
               ELSE ctnrs END;
  sz := CASE WHEN s.load_type = 'LCL' THEN NULL
             ELSE (SELECT size::text FROM containers WHERE shipment_id = p_shipment ORDER BY sort_order LIMIT 1) END;

  UPDATE tax_invoices t SET container_no = ctnr, container_size = sz::container_size,
         shipper = coalesce(s.shipper, t.shipper), consignee = coalesce(s.consignee, t.consignee)
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT'
     AND (t.container_no IS DISTINCT FROM ctnr OR t.container_size::text IS DISTINCT FROM sz
          OR t.shipper IS DISTINCT FROM coalesce(s.shipper, t.shipper) OR t.consignee IS DISTINCT FROM coalesce(s.consignee, t.consignee));
  UPDATE disbursements t SET container_no = ctnr, container_size = sz::container_size,
         shipper = coalesce(s.shipper, t.shipper), consignee = coalesce(s.consignee, t.consignee)
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT'
     AND (t.container_no IS DISTINCT FROM ctnr OR t.container_size::text IS DISTINCT FROM sz
          OR t.shipper IS DISTINCT FROM coalesce(s.shipper, t.shipper) OR t.consignee IS DISTINCT FROM coalesce(s.consignee, t.consignee));
  UPDATE debit_notes t SET container_no = ctnr, container_size = sz::container_size,
         shipper = coalesce(s.shipper, t.shipper), consignee = coalesce(s.consignee, t.consignee)
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT'
     AND (t.container_no IS DISTINCT FROM ctnr OR t.container_size::text IS DISTINCT FROM sz
          OR t.shipper IS DISTINCT FROM coalesce(s.shipper, t.shipper) OR t.consignee IS DISTINCT FROM coalesce(s.consignee, t.consignee));
  -- Record summaries: by air their container no. is the shipment's containers, not the flight.
  UPDATE record_summaries t
     SET container_no = CASE WHEN s.load_type = 'LCL' THEN 'LCL' ELSE ctnrs END, container_size = sz::container_size
    FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
   WHERE t.accounting_record_id = a.id AND d.shipment_id = p_shipment AND t.status = 'DRAFT'
     AND (t.container_no IS DISTINCT FROM (CASE WHEN s.load_type = 'LCL' THEN 'LCL' ELSE ctnrs END)
          OR t.container_size::text IS DISTINCT FROM sz);
END $$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE OR REPLACE FUNCTION shipments_sync_draft_bills_shipment() RETURNS trigger AS $$
BEGIN
  PERFORM sync_draft_bills_shipment(NEW.id);
  RETURN NULL;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS shipments_sync_draft_bills_shipment ON shipments;--> statement-breakpoint
CREATE TRIGGER shipments_sync_draft_bills_shipment
  AFTER UPDATE OF shipper_name, consignee_id, load_type, transport_mode, flight_no ON shipments
  FOR EACH ROW WHEN (OLD.shipper_name IS DISTINCT FROM NEW.shipper_name OR OLD.consignee_id IS DISTINCT FROM NEW.consignee_id
                     OR OLD.load_type IS DISTINCT FROM NEW.load_type OR OLD.transport_mode IS DISTINCT FROM NEW.transport_mode
                     OR OLD.flight_no IS DISTINCT FROM NEW.flight_no)
  EXECUTE FUNCTION shipments_sync_draft_bills_shipment();--> statement-breakpoint
CREATE OR REPLACE FUNCTION containers_sync_draft_bills() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM sync_draft_bills_shipment(OLD.shipment_id); END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR NEW.shipment_id IS DISTINCT FROM OLD.shipment_id) THEN
    PERFORM sync_draft_bills_shipment(NEW.shipment_id);
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS containers_sync_draft_bills ON containers;--> statement-breakpoint
CREATE TRIGGER containers_sync_draft_bills AFTER INSERT OR DELETE OR UPDATE OF container_no, size, sort_order, shipment_id ON containers
  FOR EACH ROW EXECUTE FUNCTION containers_sync_draft_bills();--> statement-breakpoint
SELECT sync_draft_bills_shipment(id) FROM shipments WHERE deleted_at IS NULL;
