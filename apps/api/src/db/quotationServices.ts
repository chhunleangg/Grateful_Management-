import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import {
  basisForColumn,
  rateSheetCells,
  templateDirection,
  templateMode,
  toEnglish,
  valueFromCell,
  type QuotationTerm,
  type RateValue,
} from '@gs/shared';
import type { DbOrTx } from './client';
import {
  quotationRates,
  quotationServices,
  quotationTemplates,
  quotationTextBackup,
} from './schema';

const key = (name: string) =>
  toEnglish(name)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
const count = async (db: DbOrTx, table: string) =>
  (await db.execute<{ n: number }>(sql.raw(`SELECT count(*)::int AS n FROM ${table}`))).rows[0]
    ?.n ?? 0;

/** The Chinese in a text ("TRUCKING FEE 拖車費" → "拖車費"), kept apart for the zh name. */
const chineseOf = (text: string | null | undefined) =>
  (String(text ?? '').match(/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]+/g) ?? [])
    .join(' ')
    .replace(/^[\uff08(\uff1a:\uff0c,\u3001\s]+|[\uff08(\uff1a:\uff0c,\u3001\s]+$/g, '')
    .trim();

/** Codes, categories and "as per receipt" for the charges every rate card has. */
const KNOWN: [RegExp, string, string, boolean?][] = [
  [/^TRUCKING/, 'TRUCK', 'Trucking'],
  [/^IMPORT PROCESSING/, 'IMPPROC', 'Clearance'],
  [/^EXPORT PROCESSING/, 'EXPPROC', 'Clearance'],
  [/^HANDLING/, 'HANDLING', 'Handling'],
  [/^MISSING INSURANCE/, 'MISSINS', 'Surcharge'],
  [/^INSPECTION/, 'INSPECT', 'Clearance'],
  [/^CUSTOMS PROCESSING/, 'CPF', 'Government', true],
  [/^LOLO EMPTY/, 'LOLOEMPTY', 'Port', true],
  [/^LOLO PORT/, 'LOLOPORT', 'Port', true],
  [/^SCAN/, 'SCAN', 'Port', true],
  [/^THC/, 'THC', 'Port', true],
  [/^RETURN EMPTY/, 'RETEMPTY', 'Trucking'],
  [/^FUEL/, 'FUEL', 'Surcharge'],
  [/^PERMIT/, 'PERMIT', 'Clearance'],
  [/^DOCUMENT/, 'DOC', 'Handling'],
  [/^PETROL/, 'PETROL', 'Surcharge'],
  [/^SERVICE TAX/, 'SVCTAX', 'Government'],
  [/^OVERWEIGHT/, 'OVERWEIGHT', 'Surcharge'],
];
function classify(name: string, taken: Set<string>) {
  const k = key(name);
  const hit = KNOWN.find(([re]) => re.test(k));
  let code = hit?.[1] ?? k.replace(/\s+/g, '').slice(0, 16);
  for (let i = 2; taken.has(code); i++) code = `${hit?.[1] ?? code.replace(/\d+$/, '')}${i}`;
  taken.add(code);
  return { code, category: hit?.[2] ?? 'Other', passThrough: !!hit?.[3] };
}

/**
 * Fills the charge catalog once, from the services every port already lists (its standard rows):
 * a service only on air ports is AIR, only on sea / land ports SEA, on both ALL; the same for
 * import / export. Does nothing once the catalog has rows (deleted ones count, so a service
 * deleted on purpose doesn't come back).
 */
export async function ensureQuotationServices(db: DbOrTx): Promise<number> {
  if ((await count(db, 'quotation_services')) > 0) return 0;
  const found = new Map<
    string,
    { name: string; modes: Set<string>; directions: Set<string>; remark: string; order: number }
  >();
  const templates = await db
    .select()
    .from(quotationTemplates)
    .orderBy(quotationTemplates.sortOrder);
  for (const t of templates) {
    const descCol = t.columns.findIndex((c) => c.type === 'wide');
    const remarkCol = t.columns.findIndex((c) => c.type === 'remark');
    for (const row of t.defaultRows) {
      const name = toEnglish(row[descCol] ?? '');
      if (!name) continue;
      const k = key(name);
      const s = found.get(k) ?? {
        name,
        modes: new Set<string>(),
        directions: new Set<string>(),
        remark: '',
        order: found.size + 1,
      };
      s.modes.add(templateMode(t));
      s.directions.add(templateDirection(t));
      if (!s.remark && remarkCol >= 0 && templateMode(t) === 'SEA')
        s.remark = toEnglish(row[remarkCol] ?? '');
      found.set(k, s);
    }
  }
  if (!found.size) return 0;
  await db.insert(quotationServices).values(
    [...found.values()].map((s) => ({
      name: s.name,
      mode: s.modes.size === 1 ? [...s.modes][0]! : 'ALL',
      direction: s.directions.size === 1 ? [...s.directions][0]! : 'ALL',
      remark: s.remark || null,
      sortOrder: s.order * 10,
    })),
  );
  return found.size;
}

/** "1 - Apply CO 申請產地證 US$40/set" → { en: "Apply CO US$40/set", zh: "申請產地證" }. */
function termsOf(notes: string | null, original: string | null): QuotationTerm[] {
  const strip = (l: string) => l.replace(/^\s*\d+\s*[-.)]\s*/, '').trim();
  const en = String(notes ?? '')
    .split(/\r?\n/)
    .map(strip)
    .filter(Boolean)
    .map((l) => toEnglish(l));
  const zh = String(original ?? '')
    .split(/\r?\n/)
    .map(strip)
    .filter(Boolean)
    .map(chineseOf);
  return en.filter(Boolean).map((t, i) => ({ en: t, zh: zh[i] ?? '' }));
}

const PORT_OF: [RegExp, string][] = [
  [/air/, 'TECHO'],
  [/sih/, 'SIH'],
  [/shv/, 'SHV'],
  [/pnh/, 'PNH'],
  [/bavet/, 'BAVET'],
  [/dryport/, 'DRY'],
];

/** A port's standard rows (what the old editor and bills read) from its every-client rates. */
export async function syncTemplateRows(db: DbOrTx, templateKey: string) {
  const [t] = await db
    .select()
    .from(quotationTemplates)
    .where(eq(quotationTemplates.key, templateKey));
  if (!t) return;
  const rates = await db
    .select({ r: quotationRates, c: quotationServices })
    .from(quotationRates)
    .innerJoin(quotationServices, eq(quotationServices.id, quotationRates.chargeId))
    .where(
      and(
        eq(quotationRates.templateKey, templateKey),
        isNull(quotationRates.clientId),
        isNull(quotationRates.deletedAt),
      ),
    )
    .orderBy(asc(quotationRates.sortOrder), asc(quotationRates.label));
  const rows = rates.map(({ r, c }) => {
    const cells = rateSheetCells(t.columns, r, c);
    return t.columns.map((col) => cells[col.key] ?? '');
  });
  await db
    .update(quotationTemplates)
    .set({ defaultRows: rows, updatedAt: new Date() })
    .where(eq(quotationTemplates.key, templateKey));
}

/**
 * Quotation setup as in "GS Quotation – Create Quotation preview": the charge catalog (codes,
 * categories, Chinese names, as per receipt), the ports as services (code, direction, mode, the
 * section title, conditions) and their rates, from what the old port tables held. Each part is
 * filled once (only where still empty), so changes made in Setup are kept.
 */
export async function ensureQuotationSetup(db: DbOrTx) {
  const out = { charges: await ensureQuotationServices(db), lanes: 0, rates: 0 };
  const backup = new Map(
    (
      await db
        .select({ ref: quotationTextBackup.ref, data: quotationTextBackup.data })
        .from(quotationTextBackup)
        .where(eq(quotationTextBackup.kind, 'template'))
    ).map((b) => [
      b.ref,
      b.data as { label?: string; notes?: string | null; defaultRows?: string[][] },
    ]),
  );
  const templates = await db
    .select()
    .from(quotationTemplates)
    .orderBy(quotationTemplates.sortOrder);

  // Charges: code, category, as per receipt and the Chinese name, where not set yet.
  const charges = await db.select().from(quotationServices);
  const zhByName = new Map<string, string>();
  for (const t of templates) {
    const original = backup.get(t.key)?.defaultRows ?? t.defaultRows;
    const d = t.columns.findIndex((c) => c.type === 'wide');
    for (const row of original) {
      const zh = chineseOf(row[d]);
      if (zh && !zhByName.has(key(row[d] ?? ''))) zhByName.set(key(row[d] ?? ''), zh);
    }
  }
  const taken = new Set(charges.map((c) => c.code).filter((c): c is string => !!c));
  const unset = charges.filter((c) => !c.code);
  for (const c of unset) {
    const k = classify(c.name, taken);
    await db
      .update(quotationServices)
      .set({ ...k, nameZh: c.nameZh ?? (zhByName.get(key(c.name)) || null) })
      .where(eq(quotationServices.id, c.id));
  }
  // The estimate's 40' overweight line needs a charge of its own (added with the codes, once).
  if (unset.length && !charges.some((c) => /^OVERWEIGHT/i.test(c.name)))
    await db.insert(quotationServices).values({
      name: 'Overweight charge',
      nameZh: '超重費',
      code: taken.has('OVERWEIGHT') ? 'OVERWEIGHT2' : 'OVERWEIGHT',
      category: 'Surcharge',
      mode: 'SEA',
      remark: 'Per ton over 21 t',
      sortOrder: 990,
    });

  // Ports as services.
  const laneCodes = new Set(templates.map((t) => t.code).filter(Boolean));
  for (const t of templates.filter((x) => !x.code)) {
    const mode = templateMode(t);
    const direction = templateDirection(t);
    const port = PORT_OF.find(([re]) => re.test(t.key))?.[1] ?? t.key.toUpperCase();
    let code = `${direction === 'EXPORT' ? 'EXP' : 'IMP'}-${mode}-${port}`;
    for (let i = 2; laneCodes.has(code); i++) code = `${code.replace(/-\d+$/, '')}-${i}`;
    laneCodes.add(code);
    const old = backup.get(t.key);
    await db
      .update(quotationTemplates)
      .set({
        code,
        direction,
        mode,
        port,
        title: toEnglish(t.label).replace(/^[IVX]+\.\s*/, ''),
        titleZh: chineseOf(old?.label ?? t.label) || null,
        terms: t.terms?.length ? t.terms : termsOf(t.notes, old?.notes ?? null),
      })
      .where(eq(quotationTemplates.key, t.key));
    out.lanes++;
  }

  // Rates, once, from each port's standard rows.
  if ((await count(db, 'quotation_rates')) === 0) {
    const byName = new Map(
      (await db.select().from(quotationServices).where(isNull(quotationServices.deletedAt))).map(
        (c) => [key(c.name), c],
      ),
    );
    const values: (typeof quotationRates.$inferInsert)[] = [];
    for (const t of templates) {
      const d = t.columns.find((c) => c.type === 'wide')?.key;
      const r = t.columns.find((c) => c.type === 'remark')?.key;
      t.defaultRows.forEach((row, i) => {
        const cells = Object.fromEntries(t.columns.map((c, j) => [c.key, row[j] ?? '']));
        const charge = byName.get(key(cells[d ?? 'desc'] ?? ''));
        if (!charge) return;
        const vals = t.columns
          .filter((c) => c.type === 'num')
          .map((c) => {
            const b = basisForColumn(c.key);
            return b ? valueFromCell(b, cells[c.key] ?? '') : null;
          })
          .filter((v): v is RateValue => !!v);
        if (!vals.length)
          vals.push({ b: 'SHPT', m: charge.passThrough ? 'Text' : 'Tba', text: 'As per receipt' });
        values.push({
          templateKey: t.key,
          chargeId: charge.id,
          label: String(i + 1),
          remark: (r && toEnglish(cells[r])) || null,
          optional: /^MISSING INSURANCE/.test(key(charge.name)),
          values: vals,
          sortOrder: (i + 1) * 10,
        });
      });
    }
    if (values.length) await db.insert(quotationRates).values(values);
    out.rates = values.length;
  }
  return out;
}
