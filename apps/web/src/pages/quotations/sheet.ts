import {
  fmtMoney,
  type EstimateMeta,
  type EstimateTotals,
  type QuotationDetail,
  type QuotationKind,
  type QuotationTemplate,
  type QuotationTerm,
} from '@gs/shared';

/** One port of the printed quotation (I., II., …). */
export interface SheetSection {
  title: string;
  titleZh: string | null;
  /** Rate sheets: the price columns used, in order. */
  columns: { key: string; label: string }[];
  rows: SheetRow[];
}
export interface SheetRow {
  no: string;
  desc: string;
  descZh: string;
  cells: Record<string, string>;
  other: string;
  remark: string;
  meta: EstimateMeta | null;
}

/** Everything the quotation document shows: from a saved quotation or the wizard's draft. */
export interface SheetModel {
  kind: QuotationKind;
  number: string | null;
  status: string | null;
  date: string;
  to: string;
  attn: string | null;
  subject: string | null;
  sections: SheetSection[];
  totals: EstimateTotals | null;
  discountLabel: string | null;
  vatRate: number;
  terms: QuotationTerm[];
  paymentTermDays: number | null;
  latePenaltyPctPerDay: string | null;
  validFrom: string;
  validTo: string | null;
  untilFurtherNotice: boolean;
  notes: string | null;
  signedBy: string | null;
  draft: boolean;
}

type Column = QuotationTemplate['columns'][number];

/** A section's rows, with the rate sheet price columns any row uses. */
export function sheetSection(
  section: { title: string; titleZh: string | null; columns: readonly Column[] },
  lines: { cells: Record<string, string>; meta: EstimateMeta | null; no?: string }[],
): SheetSection {
  const desc = section.columns.find((c) => c.type === 'wide')?.key ?? 'desc';
  const remark = section.columns.find((c) => c.type === 'remark')?.key ?? 'remark';
  const nums = section.columns.filter((c) => c.type === 'num');
  return {
    title: section.title,
    titleZh: section.titleZh,
    columns: nums
      .filter((c) => lines.some((l) => (l.cells[c.key] ?? '').trim()))
      .map((c) => ({ key: c.key, label: c.label })),
    rows: lines.map((l, i) => ({
      no: l.no ?? l.cells.no ?? String(i + 1),
      desc: l.cells[desc] ?? '',
      descZh: l.cells.descZh ?? '',
      cells: l.cells,
      other: l.cells.other ?? '',
      remark: l.cells[remark] ?? '',
      meta: l.meta,
    })),
  };
}

/** Older quotations: their extra charges, as the conditions printed under the rates. */
const chargeTerms = (d: QuotationDetail): QuotationTerm[] =>
  d.charges.map((c) => ({
    en:
      c.description +
      (c.amount !== null ? `: US$${fmtMoney(Number(c.amount))}` : '') +
      (c.unit ? ` per ${c.unit.toLowerCase()}` : '') +
      (c.remark && !c.remark.startsWith(c.description)
        ? ` (${c.remark})`
        : c.remark
          ? ` ${c.remark.slice(c.description.length).replace(/^[\s:,*-]+/, '')}`
          : ''),
    zh: '',
  }));

export const discountLabel = (type: string, value: number) =>
  type === 'PERCENT' ? `Discount (${value}%)` : type === 'AMOUNT' ? 'Discount' : null;

export function sheetFromDetail(d: QuotationDetail, statusLabel: string | null): SheetModel {
  const sections = d.sections.map((s) =>
    sheetSection(
      s,
      d.lines
        .map((cells, i) => ({ cells, meta: d.lineMeta[i] ?? null, key: d.lineSections[i] }))
        .filter((l) => (l.key ?? d.templateKey) === s.templateKey),
    ),
  );
  return {
    kind: d.kind,
    number: `${d.quoteNo}${d.version > 1 ? ` v${d.version}` : ''}`,
    status: statusLabel,
    date: d.quoteDate,
    to: d.toName,
    attn: d.attn,
    subject: d.subject ?? d.docTitle,
    sections,
    totals: d.totals,
    discountLabel: discountLabel(d.discountType, d.discountValue),
    vatRate: d.vatRate,
    terms: d.terms ?? chargeTerms(d),
    paymentTermDays: d.paymentTermDays,
    latePenaltyPctPerDay: d.latePenaltyPctPerDay,
    validFrom: d.validFrom ?? d.quoteDate,
    validTo: d.validTo,
    untilFurtherNotice: d.untilFurtherNotice,
    notes: d.notes,
    signedBy: d.createdByName,
    draft: d.status === 'DRAFT' || d.status === 'PENDING_APPROVAL',
  };
}
