import { sql } from 'drizzle-orm';
import {
  recordSummaryItems,
  chargeLineUnit,
  containerUnit,
  billingUnit,
  recordSummaryLedgerGroup,
  isThcLine,
  shipmentChargeUnit,
  type BillingDocType,
  type BillingLineInput,
  type BillingPackType,
} from '@gs/shared';
import { env } from '../../config/env';
import { db } from '../../db/client';
import { badRequest, notFound } from '../../lib/errors';
import { issueDateFor } from '../../lib/issueDate';
import { queryRows } from '../../lib/listing';
import { shipmentCbm, shipmentGw } from '../../lib/shipmentCbm';
import { rateOn, vatRateOn } from './ledger';
import { quotationServiceChoices } from './quotationServiceChoices';

interface Ctx {
  /** SERVICE, or AGENCY: the agency invoice / THC's own DIS. Null without a ledger row. */
  kind: 'SERVICE' | 'AGENCY' | null;
  /** Null for a declaration not in the Monthly Ledger yet (record summaries only). */
  recordId: string | null;
  clientId: string;
  /** Null without a ledger row. */
  invDate: string | null;
  /** Null for a record summary of a shipment not declared yet. */
  declareDate: string | null;
  exchangeRate: string;
  /** The ledger row's VAT percent (10 without a row). */
  vatRate: string;
  invNo: string | null;
  disNo: string | null;
  dnNo: string | null;
  /** The ledger's typed number when no document has it yet (the new document takes it). */
  freeInvNo: string | null;
  freeDisNo: string | null;
  freeDnNo: string | null;
  clearFee: string;
  thc: string;
  otherPay: string;
  invRevenue: string;
  disTotal: string;
  dnTotal: string;
  declareNo: string | null;
  shipmentReference: string;
  direction: 'IMPORT' | 'EXPORT';
  transportMode: string;
  loadType: string;
  flightNo: string | null;
  forwarderId: string | null;
  portId: string | null;
  portName: string | null;
  portKind: string | null;
  originName: string | null;
  destinationName: string | null;
  clientName: string;
  legalName: string | null;
  legalNameKm: string | null;
  address: string | null;
  vattin: string | null;
  shipper: string | null;
  consignee: string | null;
  hbl: string | null;
  hblLabel: string;
  quantity: string | null;
  quantityUnit: string | null;
  containers: string | null;
  containerSize: string | null;
  cbm: string;
  gw: string;
  ctns: string;
}

type QuoteRef = { quoteNo: string; version: number };
type QuoteCharge = {
  description: string;
  unitPrice: string | null;
  /** Per what (Set, Shipment…), for the quotation's extra charges. */
  unit?: string | null;
  /** 'rate' = a row of the rates table; 'extra' = an extra charge under it. */
  kind?: 'rate' | 'extra';
};
export type QuoteContext = Pick<
  Ctx,
  | 'clientId'
  | 'direction'
  | 'transportMode'
  | 'loadType'
  | 'portName'
  | 'portKind'
  | 'containerSize'
  | 'gw'
>;
type DraftLine = Record<string, unknown> & { description: string };
type QuotationColumn = { key: string; label: string; type: string };

const n = (v: string | null | undefined) =>
  v === null || v === undefined ? '' : String(Number(v));

/**
 * The waybill a bill prints for shipment `s`. By sea: the HBL. By air: the HAWB (hbl_no), or the
 * MAWB (booking_no) when the shipment has no HAWB. Kept in step with sync_draft_bills_waybill()
 * (migration 0083), which updates draft bills when the plan changes.
 */
export const billWaybill = () =>
  sql`(CASE WHEN s.transport_mode = 'AIR'
            THEN coalesce(nullif(trim(s.hbl_no), ''), nullif(trim(s.booking_no), ''))
            ELSE s.hbl_no END)`;
/** What billWaybill() holds: HBL, HAWB or MAWB, printed before it on the bill. */
export const billWaybillLabel = () =>
  sql`(CASE WHEN s.transport_mode <> 'AIR' OR s.transport_mode IS NULL THEN 'HBL'
            WHEN nullif(trim(s.hbl_no), '') IS NULL AND nullif(trim(s.booking_no), '') IS NOT NULL THEN 'MAWB'
            ELSE 'HAWB' END)`;

function quoteTemplateKey(c: QuoteContext): string {
  if (c.transportMode === 'AIR') return c.direction === 'IMPORT' ? 'import_air' : 'export_air';
  if (c.direction === 'IMPORT') {
    if (c.portKind === 'DRY' && c.loadType === 'LCL') return 'dryport_lcl';
    return c.portName?.toUpperCase().includes('PNH') ? 'import_pnh' : 'import_sih';
  }
  if (c.portName?.toUpperCase().includes('BAVET')) return 'export_bavet';
  if (c.portName?.toUpperCase().includes('PNH')) return 'export_pnh';
  return 'export_shv';
}

function rateColumnKey(templateKey: string, c: QuoteContext): string | null {
  const weight = Number(c.gw);
  if (templateKey === 'dryport_lcl') {
    if (!weight || weight > 5000) return null;
    return weight <= 1500 ? 't15' : weight <= 2500 ? 't25' : 't5';
  }
  if (templateKey.endsWith('_air')) {
    if (!weight || weight > 5000) return null;
    return weight <= 500
      ? 'w500'
      : weight <= 1000
        ? 'w1000'
        : weight <= 2000
          ? 'w2000'
          : weight <= 3000
            ? 'w3000'
            : 'w5000';
  }
  if (c.loadType === 'LCL') return 'lcl';
  if (c.containerSize?.startsWith('20')) return 'c20';
  if (/^(40|45)/.test(c.containerSize ?? '')) return 'c40';
  return null;
}

function normalizedDescription(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

async function applyQuotationRates(
  c: QuoteContext,
  lines: DraftLine[],
): Promise<{
  lines: DraftLine[];
  quotation: QuoteRef | null;
  quotationCharges: QuoteCharge[];
  /** The accepted quotation found for this service, whether or not a line matched it. */
  source?: QuoteRef | null;
}> {
  const templateKey = quoteTemplateKey(c);
  const rateKey = rateColumnKey(templateKey, c);

  const [template] = await queryRows<{
    columns: QuotationColumn[];
    defaultRows: string[][];
  }>(
    db,
    sql`SELECT columns, default_rows AS "defaultRows"
        FROM quotation_templates WHERE key = ${templateKey}`,
  );
  if (!template) return { lines, quotation: null, quotationCharges: [] };

  const [quote] = await queryRows<{
    id: string;
    quoteNo: string;
    version: number;
  }>(
    db,
    sql`
    SELECT q.id, q.quote_no AS "quoteNo", q.version
    FROM quotations q
    WHERE q.client_id = ${c.clientId}
      AND (q.template_key = ${templateKey} OR coalesce(q.sections, '[]'::jsonb) ? ${templateKey})
      AND q.kind = 'RATE_SHEET' AND q.status = 'ACCEPTED' AND q.deleted_at IS NULL
    ORDER BY q.quote_date DESC, q.version DESC, q.created_at DESC
    LIMIT 1`,
  );

  const descriptionKey =
    template.columns.find((column) => column.key === 'desc')?.key ??
    template.columns.find((column) => /description/i.test(column.label))?.key ??
    template.columns[0]?.key;
  const currencyKey = template.columns.find(
    (column) => column.key === 'ccy' || /currency/i.test(column.label),
  )?.key;
  if (!descriptionKey) return { lines, quotation: null, quotationCharges: [] };

  const quoteLines = quote
    ? await queryRows<{ cells: Record<string, string> }>(
        db,
        // Only this port's rows on a quotation of several.
        sql`SELECT l.cells FROM quotation_lines l JOIN quotations q ON q.id = l.quotation_id
            WHERE l.quotation_id = ${quote.id} AND coalesce(l.template_key, q.template_key) = ${templateKey}
            ORDER BY l.line_no`,
      )
    : [];
  const quotedCharges = quoteLines
    .map(({ cells }) => {
      const price =
        rateKey && template.columns.some((column) => column.key === rateKey)
          ? String(cells[rateKey] ?? '')
              .trim()
              .replace(/,/g, '')
          : '';
      const currency = currencyKey
        ? String(cells[currencyKey] ?? '')
            .trim()
            .toUpperCase()
        : 'USD';
      return {
        description: String(cells[descriptionKey] ?? ''),
        unitPrice:
          (!currencyKey || currency === 'USD') && /^\d+(?:\.\d+)?$/.test(price) ? price : null,
      };
    })
    .filter((charge) => charge.description);
  const descriptionIndex = template.columns.findIndex((column) => column.key === descriptionKey);
  const quotationCharges: QuoteCharge[] = quotationServiceChoices(
    template.defaultRows.map((row) => row[descriptionIndex] ?? ''),
    quotedCharges,
  ).map((c) => ({ ...c, kind: 'rate' as const }));
  // The quotation's extra charges (Red signal, Document fee…), with their price and per what.
  if (quote) {
    const extras = await queryRows<{
      description: string;
      amount: string | null;
      unit: string | null;
    }>(
      db,
      sql`SELECT description, amount::text AS amount, unit FROM quotation_charges
          WHERE quotation_id = ${quote.id} ORDER BY line_no`,
    );
    for (const x of extras)
      if (
        !quotationCharges.some(
          (c) => normalizedDescription(c.description) === normalizedDescription(x.description),
        )
      )
        quotationCharges.push({
          description: x.description,
          unitPrice: x.amount === null ? null : String(Number(x.amount)),
          unit: x.unit,
          kind: 'extra',
        });
  }
  let matched = false;
  const pricedLines = lines.map((line) => {
    const description = normalizedDescription(line.description);
    const charge = quotationCharges.find((row) => {
      const quotedDescription = normalizedDescription(row.description);
      return (
        description.length >= 5 &&
        quotedDescription.length >= 5 &&
        (description.includes(quotedDescription) || quotedDescription.includes(description))
      );
    });
    if (!charge) return line;
    if (charge.unitPrice === null) return { ...line, description: charge.description };
    matched = true;
    return { ...line, description: charge.description, unitPrice: charge.unitPrice };
  });
  return {
    lines: pricedLines,
    quotation: matched && quote ? { quoteNo: quote.quoteNo, version: quote.version } : null,
    quotationCharges,
    source: quote ? { quoteNo: quote.quoteNo, version: quote.version } : null,
  };
}

/**
 * A client's quoted charges for one shipment's service (by port, direction and load): the rates
 * table priced for its container size / weight, then the extra charges. For pick lists on
 * record summaries and bills, so a charge and its price are chosen, not typed.
 */
export async function quotationChoicesFor(c: QuoteContext) {
  const { source, quotationCharges } = await applyQuotationRates(c, []);
  return { quotation: source ?? null, templateKey: quoteTemplateKey(c), charges: quotationCharges };
}

/** Reapply accepted quote prices after Bill to Clients copies a previous document's lines. */
export async function applyQuotationRatesToRecord(
  recordId: string,
  lines: DraftLine[],
): Promise<{ lines: DraftLine[]; quotation: QuoteRef | null }> {
  const [c] = await queryRows<QuoteContext>(
    db,
    sql`
    SELECT a.client_id AS "clientId", s.direction, s.transport_mode AS "transportMode",
           s.load_type AS "loadType", p.short_name AS "portName", p.kind AS "portKind",
           (SELECT size::text FROM containers WHERE shipment_id = s.id ORDER BY sort_order LIMIT 1) AS "containerSize",
           ${shipmentGw()}::text AS gw
    FROM accounting_records a
    JOIN customs_declarations d ON d.id = a.declaration_id
    JOIN shipments s ON s.id = d.shipment_id
    LEFT JOIN ports p ON p.id = coalesce(d.port_id, s.clearance_port_id)
    WHERE a.id = ${recordId}`,
  );
  if (!c) throw notFound('Ledger entry');
  const priced = await applyQuotationRates(c, lines);
  return { lines: priced.lines, quotation: priced.quotation };
}

/**
 * A ready-to-edit draft for a document type, built from a ledger row and its shipment. A record
 * summary can also start from a declaration not in the Monthly Ledger yet (`declarationId`).
 */
export async function prefill(
  type: BillingDocType,
  recordId: string | null,
  declarationId: string | null = null,
  /** A record summary found by the shipping plan's reference: its first declaration, if any. */
  shipmentId: string | null = null,
): Promise<Record<string, unknown>> {
  if (type === 'credit-notes') {
    const [r] = await queryRows<{ declarationId: string }>(
      db,
      sql`SELECT declaration_id AS "declarationId" FROM accounting_records WHERE id = ${recordId}`,
    );
    if (!r) throw notFound('Ledger entry');
    return creditNotePrefill(r.declarationId);
  }
  if (!recordId && type !== 'record-summaries')
    throw badRequest('Start this document from a ledger entry');
  const [c] = await queryRows<Ctx>(
    db,
    sql`
    SELECT a.id AS "recordId", a.kind, c.id AS "clientId", to_char(a.inv_date, 'YYYY-MM-DD') AS "invDate",
           to_char(d.declare_date, 'YYYY-MM-DD') AS "declareDate", a.exchange_rate::text AS "exchangeRate",
           coalesce(a.vat_rate, 10)::text AS "vatRate", a.inv_no AS "invNo", a.dis_no AS "disNo", a.dn_no AS "dnNo",
           CASE WHEN NOT EXISTS (SELECT 1 FROM tax_invoices t WHERE upper(t.invoice_no) = upper(a.inv_no)) THEN a.inv_no END AS "freeInvNo",
           CASE WHEN NOT EXISTS (SELECT 1 FROM disbursements t WHERE upper(t.dis_no) = upper(a.dis_no) AND extract(year FROM t.dis_date) = extract(year FROM a.inv_date)) THEN a.dis_no END AS "freeDisNo",
           CASE WHEN NOT EXISTS (SELECT 1 FROM debit_notes t WHERE upper(t.dn_no) = upper(a.dn_no)) THEN a.dn_no END AS "freeDnNo",
           a.clear_fee::text AS "clearFee", a.thc::text AS thc,
           a.other_pay::text AS "otherPay", a.inv_revenue::text AS "invRevenue", a.dis_total::text AS "disTotal", a.dn_total::text AS "dnTotal",
           d.declare_no AS "declareNo", s.reference AS "shipmentReference", s.direction, s.transport_mode AS "transportMode", s.load_type AS "loadType", s.flight_no AS "flightNo", s.forwarder_id AS "forwarderId",
           coalesce(d.port_id, s.clearance_port_id) AS "portId", p.short_name AS "portName", p.kind AS "portKind", oc.name AS "originName", dc.name AS "destinationName",
           c.name AS "clientName", c.legal_name AS "legalName", c.legal_name_km AS "legalNameKm", c.address, c.vattin,
           s.shipper_name AS shipper, cn.name AS consignee, ${billWaybill()} AS hbl, ${billWaybillLabel()} AS "hblLabel", s.quantity::text AS quantity, s.quantity_unit AS "quantityUnit",
           -- LCL: no container of its own, the bill prints LCL.
           CASE WHEN s.load_type = 'LCL' THEN 'LCL' ELSE (SELECT string_agg(container_no, ', ' ORDER BY sort_order) FROM containers WHERE shipment_id = s.id) END AS containers,
           CASE WHEN s.load_type <> 'LCL' THEN (SELECT size::text FROM containers WHERE shipment_id = s.id ORDER BY sort_order LIMIT 1) END AS "containerSize",
           ${shipmentCbm()}::text AS cbm,
           ${shipmentGw()}::text AS gw,
           coalesce((SELECT sum(l.ctns) FROM cargo_invoice_lines l JOIN cargo_invoices ci ON ci.id = l.invoice_id WHERE ci.shipment_id = s.id), 0)::text AS ctns
    FROM shipments s LEFT JOIN customs_declarations d ON d.shipment_id = s.id ${
      shipmentId
        ? sql`AND d.id = (SELECT x.id FROM customs_declarations x WHERE x.shipment_id = s.id
                          ORDER BY x.declare_date NULLS LAST, x.id LIMIT 1)`
        : sql``
    }
    LEFT JOIN accounting_records a ON a.declaration_id = d.id AND ${recordId ? sql`true` : sql`a.kind = 'SERVICE'`} JOIN clients c ON c.id = coalesce(a.client_id, s.client_id)
    LEFT JOIN ports p ON p.id = coalesce(d.port_id, s.clearance_port_id) LEFT JOIN consignees cn ON cn.id = s.consignee_id
    LEFT JOIN countries oc ON oc.iso2 = s.origin_country_iso2 LEFT JOIN countries dc ON dc.iso2 = s.destination_country_iso2
    WHERE ${
      recordId
        ? sql`a.id = ${recordId}`
        : declarationId
          ? sql`d.id = ${declarationId} AND s.deleted_at IS NULL`
          : sql`s.id = ${shipmentId} AND s.deleted_at IS NULL`
    }`,
  );
  if (!c) throw notFound(recordId ? 'Ledger entry' : declarationId ? 'Declaration' : 'Shipment');

  const isImport = c.direction === 'IMPORT';
  const ship = {
    // POL / POD print in capitals (UNITED STATES, SHV PORT).
    pol: (isImport ? c.originName : c.portName)?.toUpperCase() ?? null,
    pod: (isImport ? c.portName : c.destinationName)?.toUpperCase() ?? null,
    // By air the Container No. holds the flight no. (it prints as FLIGHT NO).
    containerNo: c.transportMode === 'AIR' ? (c.flightNo ?? c.containers) : c.containers,
    volumeCbm: n(c.cbm),
    // Not a document field: lets a preview print "NON" as the volume by air.
    transportMode: c.transportMode,
    // Not a document field either: an LCL shipment prints "CTNR NO: LCL".
    loadType: c.loadType,
    // Nor this: by air the CTNR NO line is the FLIGHT NO.
    flightNo: c.flightNo,
    grossWeightKg: n(c.gw),
    shipper: c.shipper,
    consignee: c.consignee,
    hbl: c.hbl ?? 'NON',
    // Not a document field: the bill prints it before the waybill (HBL, HAWB or MAWB).
    hblLabel: c.hblLabel,
    containerSize: c.containerSize,
    // The Cargo quantity and unit typed on the shipping plan (82 PKGS, 22 ROLLS…), so the bill
    // reads exactly what was entered. Only a plan with no quantity falls back to its lines' Pkgs.
    // Draft bills keep following the plan afterwards (trigger in migration 0082).
    pkgs: Number(c.quantity) ? n(c.quantity) : Number(c.ctns) ? n(c.ctns) : null,
    pkgsUnit: Number(c.quantity)
      ? (c.quantityUnit ?? (isImport ? 'PKGS' : 'CTNS'))
      : Number(c.ctns)
        ? isImport
          ? 'PKGS'
          : 'CTNS'
        : null,
  };
  const customer = {
    customerNameEn: (c.legalName ?? c.clientName).toUpperCase(),
    customerNameKm: c.legalNameKm,
    customerAddress: c.address,
    customerVattin: c.vattin,
  };
  const base = { accountingRecordId: c.recordId, clientId: c.clientId };
  const line = (description: string, price: string, unit = 'SHIP') => ({
    description,
    qty: '1',
    unit,
    unitPrice: n(price) || '0',
    mark: '',
  });
  const fee = isImport
    ? 'កំរៃសេវាបំពេញបែបបទនាំចូល / IMPORT PROCESSING FEE'
    : 'កំរៃសេវាបំពេញបែបបទនាំចេញ / EXPORT PROCESSING FEE';
  // Billed per container (40H), or per shipment (SHIP) by air / LCL.
  const shipUnit = billingUnit(null, shipmentChargeUnit(c));
  const applyRates = async (draft: Record<string, unknown>) => {
    const priced = await applyQuotationRates(c, draft.lines as DraftLine[]);
    return {
      ...draft,
      lines: priced.lines,
      quotationCharges: priced.quotationCharges,
      ...(priced.quotation ? { quotation: priced.quotation } : {}),
    };
  };

  switch (type) {
    case 'tax-invoices':
      return applyRates({
        ...base,
        ...customer,
        ...ship,
        invoiceNo: c.freeInvNo,
        invoiceDate: c.invDate,
        exchangeRate: c.exchangeRate,
        vatRate: c.vatRate,
        lines: [line(fee, c.invRevenue, shipUnit)],
      });
    case 'disbursements':
      return applyRates({
        ...base,
        ...customer,
        ...ship,
        disNo: c.freeDisNo,
        disDate: c.invDate,
        exchangeRate: c.exchangeRate,
        reference: c.declareNo,
        lines: (await summaryLines('disbursements', recordId)) ?? [
          c.kind === 'AGENCY'
            ? line('THC FEE (as per agency invoice)', c.disTotal, shipUnit)
            : line('CUSTOMS PROCESSING FEE (as per receipt)', c.disTotal, shipUnit),
        ],
      });
    case 'debit-notes':
      return applyRates({
        ...base,
        ...ship,
        dnNo: c.freeDnNo,
        dnDate: c.invDate,
        billTo: customer.customerNameEn,
        address: c.address,
        reference: c.declareNo,
        lines: (await summaryLines('debit-notes', recordId)) ?? [
          line('CLEARANCE, TRUCKING & HANDLING CHARGES', c.dnTotal, shipUnit),
        ],
      });
    case 'record-summaries': {
      // Not in the ledger yet: the issue date it will get (next working day after clearance);
      // not declared yet either: today, changed on the summary as needed.
      const summaryDate =
        c.invDate ??
        (c.declareDate
          ? await issueDateFor(db, c.declareDate)
          : new Intl.DateTimeFormat('en-CA', { timeZone: env.BUSINESS_TIMEZONE }).format(
              new Date(),
            ));
      const vatRate = await vatRateOn(db, summaryDate);
      return {
        ...base,
        direction: c.direction,
        transportMode: c.transportMode,
        loadType: c.loadType,
        invNo: c.invNo,
        disNo: c.disNo,
        dnNo: c.dnNo,
        forwarderId: c.forwarderId,
        portId: c.portId,
        declareNo: c.declareNo,
        // Not a document field: shown in the editor's Shipment Ref box.
        shipmentReference: c.shipmentReference,
        summaryDate,
        vatRate,
        quantityText: ship.pkgs && `${ship.pkgs} ${ship.pkgsUnit ?? ''}`.trim(),
        refType: c.transportMode === 'AIR' ? 'HAWB_NO' : 'BILL_NO',
        blNo: c.hbl,
        containerNo: c.containers,
        containerSize: c.containerSize,
        grossWeightKg: n(c.gw),
        cbm: c.transportMode === 'AIR' ? 'NON' : n(c.cbm),
        // Only what the client's accepted quotation prices for this shipment (its port,
        // container size or weight), already priced; the rest (receipt items, extras) are
        // added on the summary when they apply. No quotation: the processing fee alone.
        lines: await quotedSummaryLines(c, vatRate),
      };
    }
  }
}

/** A new record summary's lines: the quotation's priced rates, with the standard Marks. */
async function quotedSummaryLines(c: Ctx, vatRate: string | null) {
  const standard = recordSummaryItems(c.direction, vatRate ?? undefined);
  const markFor = (description: string) => {
    const k = normalizedDescription(description);
    return (
      standard.find(([d]) => {
        const s = normalizedDescription(d);
        return s === k || (s.length >= 5 && k.length >= 5 && (s.includes(k) || k.includes(s)));
      })?.[1] ?? ''
    );
  };
  const unit = shipmentChargeUnit(c);
  const { quotationCharges } = await applyQuotationRates(c, []);
  const priced = quotationCharges.filter(
    (q) => q.kind !== 'extra' && q.unitPrice !== null && Number(q.unitPrice) > 0,
  );
  if (priced.length)
    return priced.map((q) => ({
      description: q.description.toUpperCase(),
      qty: '1',
      unit: chargeLineUnit(q.description, unit),
      unitPrice: String(Number(q.unitPrice)),
      mark: markFor(q.description),
    }));
  // No quotation for this service yet: the processing fee at the ledger's service fee.
  const [description, mark] = standard[0]!;
  return [
    {
      description,
      qty: '1',
      unit: chargeLineUnit(description, unit),
      unitPrice: n(c.invRevenue) || '0',
      mark,
    },
  ];
}

/**
 * A shipment's Disbursement or Debit Note lines from its checked record summary: the priced
 * receipt lines (DIS) or the other charges (DN), as on the summary. Null without one.
 * With the agency invoice / THC billed apart (an AGENCY ledger row), the agency row's DIS has
 * the THC / HBL lines alone and the services' DIS and DN leave them out.
 */
export async function summaryLines(
  type: 'disbursements' | 'debit-notes',
  recordId: string | null,
): Promise<BillingLineInput[] | null> {
  if (!recordId) return null;
  const [rec] = await queryRows<{ agency: boolean; apart: boolean }>(
    db,
    sql`SELECT a.kind = 'AGENCY' AS agency,
               EXISTS (SELECT 1 FROM accounting_records g WHERE g.declaration_id = a.declaration_id
                         AND g.kind = 'AGENCY') AS apart
        FROM accounting_records a WHERE a.id = ${recordId}`,
  );
  if (!rec) return null;
  if (rec.agency && type !== 'disbursements') return null;
  const rows = await queryRows<
    BillingLineInput & { description: string; mark: string; ledgerType: string | null }
  >(
    db,
    sql`SELECT l.description, l.qty::text AS qty, coalesce(l.unit, '') AS unit,
               l.unit_price::text AS "unitPrice", coalesce(l.mark, '') AS mark,
               l.ledger_type AS "ledgerType"
        FROM record_summary_lines l JOIN record_summaries t ON t.id = l.record_summary_id
        JOIN accounting_records a ON a.id = t.accounting_record_id AND a.kind = 'SERVICE'
        WHERE a.declaration_id = (SELECT declaration_id FROM accounting_records WHERE id = ${recordId})
          AND t.status = 'ISSUED' AND t.review_status = 'CHECKED'
        ORDER BY l.line_no`,
  );
  const want = type === 'disbursements' ? 'DIS' : 'DN';
  const keep = (l: { description: string; mark: string; ledgerType: string | null }) =>
    rec.agency
      ? isThcLine(l.description)
      : recordSummaryLedgerGroup(l.description, l.mark, l.ledgerType) === want &&
        !(rec.apart && isThcLine(l.description));
  const lines = rows
    .filter((l) => Number(l.unitPrice) > 0 && keep(l))
    .map((l) => ({
      ...l,
      qty: n(String(l.qty)),
      unit: billingUnit(l.description, l.unit),
      unitPrice: n(String(l.unitPrice)),
    }));
  return lines.length ? lines : null;
}

/**
 * A draft Credit Note (the customs broker's payment voucher) for a declaration. It bills
 * Grateful Solutions; the shipper is the client's factory. Works with or without a Monthly
 * Ledger row (submitting it creates one when missing).
 */
export async function creditNotePrefill(declarationId: string): Promise<Record<string, unknown>> {
  const [c] = await queryRows<{
    recordId: string | null;
    clientId: string;
    declareNo: string;
    declareDate: string;
    direction: 'IMPORT' | 'EXPORT';
    transportMode: string;
    loadType: string;
    portId: string | null;
    shipper: string;
    hbl: string | null;
    hblLabel: string;
    quantity: string | null;
    quantityUnit: string | null;
    containers: string | null;
    containerSize: string | null;
    containerCount: number;
    cbm: string;
    gw: string;
    company: { nameEn?: string; addressEn?: string } | null;
  }>(
    db,
    sql`
    SELECT a.id AS "recordId", s.client_id AS "clientId", d.declare_no AS "declareNo", to_char(d.declare_date, 'YYYY-MM-DD') AS "declareDate",
           s.direction, s.transport_mode AS "transportMode", s.load_type AS "loadType",
           coalesce(d.port_id, s.clearance_port_id) AS "portId", upper(coalesce(c.legal_name, c.name)) AS shipper,
           ${billWaybill()} AS hbl, ${billWaybillLabel()} AS "hblLabel", s.quantity::text AS quantity, s.quantity_unit AS "quantityUnit",
           -- LCL: no container of its own, the bill prints LCL.
           CASE WHEN s.load_type = 'LCL' THEN 'LCL' ELSE (SELECT string_agg(container_no, ', ' ORDER BY sort_order) FROM containers WHERE shipment_id = s.id) END AS containers,
           CASE WHEN s.load_type <> 'LCL' THEN (SELECT size::text FROM containers WHERE shipment_id = s.id ORDER BY sort_order LIMIT 1) END AS "containerSize",
           (SELECT count(*)::int FROM containers WHERE shipment_id = s.id) AS "containerCount",
           ${shipmentCbm()}::text AS cbm,
           ${shipmentGw()}::text AS gw,
           (SELECT value FROM settings WHERE key = 'company') AS company
    FROM customs_declarations d JOIN shipments s ON s.id = d.shipment_id AND s.deleted_at IS NULL JOIN clients c ON c.id = s.client_id
    LEFT JOIN accounting_records a ON a.declaration_id = d.id AND a.kind = 'SERVICE'
    WHERE d.id = ${declarationId}`,
  );
  if (!c) throw notFound('Declaration');
  const size = c.containerSize ?? '';
  // "MRKU8974303 (1X20'GP)" as on the broker's voucher; the editor reads the unit back from it.
  const containerNo = c.containers
    ? `${c.containers}${size ? ` (${c.containerCount}X${containerUnit(size)})` : ''}`
    : null;
  const unit = shipmentChargeUnit(c);
  const line = (description: string) => ({
    description,
    qty: '1',
    unit: chargeLineUnit(description, unit),
    unitPrice: '',
    mark: '',
  });
  return {
    accountingRecordId: c.recordId ?? '',
    clientId: c.clientId,
    cnDate: c.declareDate,
    vatRate: await vatRateOn(db, c.declareDate),
    billTo: (c.company?.nameEn ?? 'GRATEFUL SOLUTIONS (CAMBODIA) CO.,LTD').toUpperCase(),
    address: c.company?.addressEn ?? null,
    shipper: c.shipper,
    portId: c.portId,
    containerNo,
    refType: c.transportMode === 'AIR' ? 'HAWB_NO' : 'BILL_NO',
    refNo: c.hbl,
    quantityText: c.quantity ? `${n(c.quantity)} ${c.quantityUnit ?? ''}`.trim() : null,
    grossWeightKg: n(c.gw),
    cbm: n(c.cbm),
    declareNo: c.declareNo,
    // The broker's usual charges; prices are filled in per shipment.
    lines: [
      line(c.direction === 'IMPORT' ? 'IMPORT-CLEARANCE' : 'EXPORT-CLEARANCE'),
      line('TRUCKING'),
      line('CUSTOMS ACC'),
      line('CUSTOM PROCESSING FEE'),
      line('LOLO'),
    ],
  };
}

/**
 * A draft for a document that belongs to no shipment (e.g. a monthly service-fee debit
 * note): the client's billing details, the date, and no lines yet.
 */
export async function clientPrefill(
  type: BillingDocType,
  clientId: string,
  date: string,
): Promise<Record<string, unknown>> {
  const [c] = await queryRows<{
    name: string;
    legalName: string | null;
    legalNameKm: string | null;
    address: string | null;
    vattin: string | null;
  }>(
    db,
    sql`SELECT name, legal_name AS "legalName", legal_name_km AS "legalNameKm", address, vattin
        FROM clients WHERE id = ${clientId} AND deleted_at IS NULL`,
  );
  if (!c) throw notFound('Client');
  const billTo = (c.legalName ?? c.name).toUpperCase();
  const customer = {
    customerNameEn: billTo,
    customerNameKm: c.legalNameKm,
    customerAddress: c.address,
    customerVattin: c.vattin,
  };
  switch (type) {
    case 'tax-invoices':
      return {
        clientId,
        ...customer,
        invoiceDate: date,
        exchangeRate: await rateOn(db, date),
        vatRate: await vatRateOn(db, date),
        lines: [],
      };
    case 'disbursements':
      return {
        clientId,
        ...customer,
        disDate: date,
        exchangeRate: await rateOn(db, date),
        lines: [],
      };
    case 'debit-notes':
      return { clientId, billTo, address: c.address, dnDate: date, lines: [] };
    default:
      throw badRequest('Start this document from a ledger entry');
  }
}

const LINES_SQL: Record<
  BillingPackType,
  { doc: string; lines: string; fk: string; date: string; no: string }
> = {
  'tax-invoices': {
    doc: 'tax_invoices',
    lines: 'tax_invoice_lines',
    fk: 'tax_invoice_id',
    date: 'invoice_date',
    no: 'invoice_no',
  },
  disbursements: {
    doc: 'disbursements',
    lines: 'disbursement_lines',
    fk: 'disbursement_id',
    date: 'dis_date',
    no: 'dis_no',
  },
  'debit-notes': {
    doc: 'debit_notes',
    lines: 'debit_note_lines',
    fk: 'debit_note_id',
    date: 'dn_date',
    no: 'dn_no',
  },
};

/**
 * The line items of the client's last issued shipment document of a type, to start a new
 * one from: same direction (import/export) as the ledger entry, the same container size
 * first, then the most recent. Null when the client has none yet.
 */
export async function previousLines(
  type: BillingPackType,
  clientId: string,
  recordId: string | null,
): Promise<{ number: string | null; lines: BillingLineInput[] } | null> {
  const t = LINES_SQL[type];
  const firstSize = (shipment: string) =>
    sql.raw(
      `(SELECT size FROM containers WHERE shipment_id = ${shipment} ORDER BY sort_order LIMIT 1)`,
    );
  const [src] = await queryRows<{ id: string; number: string | null }>(
    db,
    sql`
    WITH target AS (
      SELECT s.direction, ${firstSize('s.id')} AS size
      FROM accounting_records a JOIN customs_declarations d ON d.id = a.declaration_id
      JOIN shipments s ON s.id = d.shipment_id
      WHERE a.id = ${recordId}::uuid
    )
    SELECT t.id, t.${sql.raw(t.no)} AS number
    FROM ${sql.raw(t.doc)} t
    JOIN accounting_records a ON a.id = t.accounting_record_id
    JOIN customs_declarations d ON d.id = a.declaration_id JOIN shipments s ON s.id = d.shipment_id
    LEFT JOIN target ON true
    WHERE t.client_id = ${clientId} AND t.status = 'ISSUED'
      -- Import and export lines differ (IMPORT vs EXPORT PROCESSING FEE, THC vs HBL fee…).
      AND (target.direction IS NULL OR s.direction = target.direction)
    ORDER BY (${firstSize('s.id')} = target.size) DESC NULLS LAST,
             t.${sql.raw(t.date)} DESC, t.created_at DESC
    LIMIT 1`,
  );
  if (!src) return null;
  const lines = await queryRows<BillingLineInput>(
    db,
    sql`SELECT description, qty::text AS qty, coalesce(unit, '') AS unit, unit_price::text AS "unitPrice", coalesce(mark, '') AS mark
        FROM ${sql.raw(t.lines)} WHERE ${sql.raw(t.fk)} = ${src.id} ORDER BY line_no`,
  );
  return lines.length
    ? {
        number: src.number,
        lines: lines.map((l) => ({
          ...l,
          qty: n(String(l.qty)),
          unitPrice: n(String(l.unitPrice)),
        })),
      }
    : null;
}
