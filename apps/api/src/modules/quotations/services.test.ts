import request from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { QuotationDetail, QuotationService, QuotationTemplate, RoleCode } from '@gs/shared';
import { createApp } from '../../app';
import { db, pool } from '../../db/client';
import { quotationTemplates, quotationServices } from '../../db/schema';
import { ensureQuotationServices, ensureQuotationSetup } from '../../db/quotationServices';
import { createUser, resetDb, TEST_PASSWORD } from '../../test/helpers';

const app = createApp();
let tokens: Partial<Record<RoleCode, string>> = {};
async function as(role: RoleCode) {
  if (!tokens[role]) {
    const u = await createUser(role);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: u.email, password: TEST_PASSWORD });
    tokens[role] = res.body.accessToken as string;
  }
  return { Authorization: `Bearer ${tokens[role]}` };
}

const SEA_COLS = [
  { key: 'desc', label: 'Description', type: 'wide' as const },
  { key: 'ccy', label: 'Currency', type: 'text' as const },
  { key: 'c20', label: "20'GP", type: 'num' as const },
  { key: 'remark', label: 'Remark', type: 'remark' as const },
];
const AIR_COLS = [
  { key: 'desc', label: 'Description', type: 'wide' as const },
  { key: 'ccy', label: 'Currency', type: 'text' as const },
  { key: 'w500', label: '-500K', type: 'num' as const },
  { key: 'remark', label: 'Remark', type: 'remark' as const },
];

beforeEach(async () => {
  await resetDb();
  tokens = {};
  await db.insert(quotationTemplates).values([
    {
      key: 'import_pnh',
      label: 'I. IMPORT PNH PORT',
      docTitle: 'Import PNH',
      columns: SEA_COLS,
      defaultRows: [
        ['TRUCKING FEE 拖車費', 'USD', '250.00', 'Per CTNR'],
        ['LOLO PORT', 'USD', '', ''],
      ],
      sortOrder: 1,
    },
    {
      key: 'export_air',
      label: 'I. EXPORT AIRPORT-TECHO',
      docTitle: 'Export Air',
      columns: AIR_COLS,
      defaultRows: [
        ['TRUCKING FEE', 'USD', '', ''],
        ['INSPECTION FEE', 'USD', '25.00', ''],
      ],
      sortOrder: 2,
    },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe('quotation service catalog', () => {
  it('is filled once from the ports, with sea / air and import / export worked out', async () => {
    expect(await ensureQuotationServices(db)).toBe(3);
    expect(await ensureQuotationServices(db)).toBe(0);
    const res = await request(app)
      .get('/api/v1/quotations/services')
      .set(await as('SALES_MANAGER'));
    expect(res.status).toBe(200);
    const by = Object.fromEntries((res.body as QuotationService[]).map((s) => [s.name, s]));
    expect(by['TRUCKING FEE']).toMatchObject({ mode: 'ALL', direction: 'ALL', remark: 'Per CTNR' });
    expect(by['LOLO PORT']).toMatchObject({ mode: 'SEA', direction: 'IMPORT' });
    expect(by['INSPECTION FEE']).toMatchObject({ mode: 'AIR', direction: 'EXPORT' });
  });

  it('tells each port its charge basis', async () => {
    const res = await request(app)
      .get('/api/v1/quotations/templates')
      .set(await as('SALES_MANAGER'));
    expect(res.body.map((t: { key: string; mode: string }) => [t.key, t.mode])).toEqual([
      ['import_pnh', 'SEA'],
      ['export_air', 'AIR'],
    ]);
  });

  it('adds, edits and deletes services; names stay unique', async () => {
    const h = await as('SALES_MANAGER');
    const add = await request(app)
      .post('/api/v1/quotations/services')
      .set(h)
      .send({ name: 'Scan fee', mode: 'SEA', direction: 'IMPORT', remark: 'Per CTNR' });
    expect(add.status).toBe(201);
    const dup = await request(app)
      .post('/api/v1/quotations/services')
      .set(h)
      .send({ name: 'SCAN FEE' });
    expect(dup.status).toBe(409);

    const edit = await request(app)
      .put(`/api/v1/quotations/services/${add.body.id}`)
      .set(h)
      .send({ name: 'Scan fee', mode: 'ALL', direction: 'ALL', remark: null });
    expect(edit.body).toMatchObject({ mode: 'ALL', direction: 'ALL', remark: null });

    const del = await request(app).delete(`/api/v1/quotations/services/${add.body.id}`).set(h);
    expect(del.status).toBe(204);
    const list = await request(app).get('/api/v1/quotations/services').set(h);
    expect(list.body).toEqual([]);
    // Deleted on purpose: the starter list doesn't bring the catalog back, and the name is free.
    expect(await ensureQuotationServices(db)).toBe(0);
    const again = await request(app)
      .post('/api/v1/quotations/services')
      .set(h)
      .send({ name: 'Scan fee' });
    expect(again.status).toBe(201);
  });

  it('keeps the valid-from date and who signs the quotation', async () => {
    const h = await as('SALES_MANAGER');
    const res = await request(app)
      .post('/api/v1/quotations')
      .set(h)
      .send({
        templateKey: 'import_pnh',
        toName: 'JR Apparel',
        quoteDate: '2026-11-21',
        paymentTermDays: 30,
        latePenaltyPctPerDay: '0.40',
        validFrom: '2026-01-02',
        lines: [{ desc: 'TRUCKING FEE', ccy: 'USD', c20: '250.00', remark: 'Per CTNR' }],
      });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      validFrom: '2026-01-02',
      paymentTermDays: 30,
      createdByName: 'Test SALES_MANAGER',
    });
    const blank = await request(app).put(`/api/v1/quotations/${res.body.id}`).set(h).send({
      templateKey: 'import_pnh',
      toName: 'JR Apparel',
      quoteDate: '2026-11-21',
      validFrom: '',
      lines: res.body.lines,
      charges: [],
    });
    expect(blank.status).toBe(200);
    expect(blank.body.validFrom).toBeNull();
  });

  it('needs quotations:write to change the catalog', async () => {
    const res = await request(app)
      .post('/api/v1/quotations/services')
      .set(await as('VIEWER'))
      .send({ name: 'Scan fee' });
    expect(res.status).toBe(403);
  });
});

describe('quotation setup (services, charges, rates)', () => {
  it('fills codes, Chinese names, conditions and rates from the old port tables, once', async () => {
    await db
      .update(quotationTemplates)
      .set({
        notes: '1 - Red signal: US$45 per shipment\n2 - Truck detention: US$69 per truck per night',
      })
      .where(eq(quotationTemplates.key, 'import_pnh'));
    const first = await ensureQuotationSetup(db);
    expect(first).toEqual({ charges: 3, lanes: 2, rates: 4 });
    expect(await ensureQuotationSetup(db)).toEqual({ charges: 0, lanes: 0, rates: 0 });

    const h = await as('SALES_MANAGER');
    const lanes = (await request(app).get('/api/v1/quotations/templates').set(h))
      .body as QuotationTemplate[];
    expect(lanes.map((l) => [l.code, l.direction, l.mode, l.port])).toEqual([
      ['IMP-SEA-PNH', 'IMPORT', 'SEA', 'PNH'],
      ['EXP-AIR-TECHO', 'EXPORT', 'AIR', 'TECHO'],
    ]);
    expect(lanes[0]!.terms).toEqual([
      { en: 'Red signal: US$45 per shipment', zh: '' },
      { en: 'Truck detention: US$69 per truck per night', zh: '' },
    ]);
    const charges = (await request(app).get('/api/v1/quotations/services').set(h))
      .body as QuotationService[];
    const truck = charges.find((c) => c.code === 'TRUCK');
    expect(truck).toMatchObject({ name: 'TRUCKING FEE', nameZh: '拖車費', category: 'Trucking' });
    expect(charges.find((c) => c.code === 'LOLOPORT')).toMatchObject({
      passThrough: true,
      taxable: true,
    });
    expect(charges.some((c) => c.code === 'OVERWEIGHT')).toBe(true);

    const rates = (await request(app).get('/api/v1/quotations/rates?templateKey=import_pnh').set(h))
      .body;
    expect(rates[0]).toMatchObject({
      label: '1',
      chargeId: truck!.id,
      values: [{ b: '20GP', m: 'PerContainer', a: 250 }],
      remark: 'Per CTNR',
    });
  });

  it('keeps the port standard rows in step with its rates', async () => {
    await ensureQuotationSetup(db);
    const h = await as('SALES_MANAGER');
    const [charge] = await db
      .select()
      .from(quotationServices)
      .where(eq(quotationServices.code, 'SCAN'));
    const scan =
      charge ??
      (
        await request(app)
          .post('/api/v1/quotations/services')
          .set(h)
          .send({ code: 'SCAN', name: 'Scan fee', passThrough: true })
      ).body;
    const add = await request(app)
      .post('/api/v1/quotations/rates')
      .set(h)
      .send({
        templateKey: 'import_pnh',
        chargeId: scan.id,
        label: '9',
        values: [
          { b: '20GP', m: 'PerContainer', a: 11 },
          { b: 'LCL', m: 'Text', text: 'As per receipt' },
        ],
      });
    expect(add.status).toBe(201);
    const [t] = await db
      .select()
      .from(quotationTemplates)
      .where(eq(quotationTemplates.key, 'import_pnh'));
    expect(t!.defaultRows.at(-1)).toEqual([
      'Scan fee',
      'USD',
      '11.00',
      'As per receipt',
    ]);

    // A charge priced in Rates can't be deleted (hide it instead) until its rates go.
    expect(
      (await request(app).delete(`/api/v1/quotations/services/${scan.id}`).set(h)).status,
    ).toBe(409);
    expect(
      (await request(app).delete(`/api/v1/quotations/rates/${add.body.id}`).set(h)).status,
    ).toBe(204);
    expect(
      (await request(app).delete(`/api/v1/quotations/services/${scan.id}`).set(h)).status,
    ).toBe(204);
  });

  it('adds a service with the columns of its mode', async () => {
    const h = await as('SALES_MANAGER');
    const res = await request(app)
      .post('/api/v1/quotations/setup/lanes')
      .set(h)
      .send({
        code: 'imp-sea-kpt',
        direction: 'IMPORT',
        mode: 'SEA',
        port: 'kpt',
        title: 'IMPORT KAMPOT PORT',
      });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      key: 'imp_sea_kpt',
      code: 'IMP-SEA-KPT',
      port: 'KPT',
      mode: 'SEA',
    });
    expect(res.body.columns.map((c: { key: string }) => c.key)).toEqual([
      'desc',
      'ccy',
      'c20',
      'c40',
      'lcl',
      'remark',
    ]);
    const dup = await request(app)
      .post('/api/v1/quotations/setup/lanes')
      .set(h)
      .send({ code: 'IMP-SEA-KPT', direction: 'IMPORT', mode: 'SEA', port: 'KPT', title: 'Again' });
    expect(dup.status).toBe(409);
    const air = await request(app)
      .put('/api/v1/quotations/setup/lanes/imp_sea_kpt')
      .set(h)
      .send({ code: 'IMP-SEA-KPT', direction: 'IMPORT', mode: 'AIR', port: 'KPT', title: 'IMPORT KAMPOT' });
    expect(air.status).toBe(409);
  });
});

describe('quotations of several services, estimates, status and history', () => {
  const base = {
    toName: 'VFL Apparel',
    quoteDate: '2026-11-21',
    validFrom: '2026-12-01',
    paymentTermDays: 30,
    latePenaltyPctPerDay: '0.40',
    charges: [],
  };

  it('saves one rate quotation for two ports, each line in its section', async () => {
    const h = await as('SALES_MANAGER');
    const res = await request(app)
      .post('/api/v1/quotations')
      .set(h)
      .send({
        ...base,
        templateKey: 'import_pnh',
        sections: ['import_pnh', 'export_air'],
        subject: 'Import & Export Clearance Quotation (BY SEA & AIR)',
        lines: [
          {
            desc: 'Trucking fee',
            descZh: '拖車費',
            ccy: 'USD',
            c20: '250.00',
            remark: 'Per CTNR',
            no: '1',
          },
          { desc: 'Inspection fee', ccy: 'USD', w500: '25.00', remark: '', no: '1' },
        ],
        lineSections: ['import_pnh', 'export_air'],
        terms: [{ en: 'Red signal: US$45 per shipment', zh: '解決海關系統顯示紅燈' }],
      });
    expect(res.status).toBe(201);
    const q = res.body as QuotationDetail;
    expect(q.sections.map((s) => s.templateKey)).toEqual(['import_pnh', 'export_air']);
    expect(q.lineSections).toEqual(['import_pnh', 'export_air']);
    expect(q.lines[0]!.descZh).toBe('拖車費');
    expect(q.terms).toEqual([{ en: 'Red signal: US$45 per shipment', zh: '解決海關系統顯示紅燈' }]);
    // The conditions are the extra charges bills pick by name.
    expect(q.charges[0]).toMatchObject({ description: 'Red signal', amount: '45.00' });
    expect(q.history.map((x) => [x.status, x.note])).toEqual([['DRAFT', 'Created']]);

    const list = await request(app).get('/api/v1/quotations?templateKey=export_air').set(h);
    expect(list.body.data[0]).toMatchObject({
      id: q.id,
      laneCodes: ['IMPORT_PNH', 'EXPORT_AIR'],
      sectionKeys: ['import_pnh', 'export_air'],
    });
  });

  it('works out an estimate total from its lines', async () => {
    const h = await as('SALES_MANAGER');
    const meta = (amount: number, pass = false) => ({
      basis: '20GP',
      basisLabel: "20'GP",
      qty: 1,
      unitPrice: amount,
      original: amount,
      amount,
      pass,
      taxable: !pass,
      tba: false,
      rateText: null,
      chargeId: null,
      reason: '',
    });
    const res = await request(app)
      .post('/api/v1/quotations')
      .set(h)
      .send({
        ...base,
        kind: 'ESTIMATE',
        templateKey: 'import_pnh',
        lines: [{ desc: 'Trucking fee' }, { desc: 'LOLO port' }],
        lineMeta: [meta(500), meta(60, true)],
        shipment: { c20: 1, w20: 10 },
        discountType: 'AMOUNT',
        discountValue: 100,
        vatRate: 0.1,
      });
    expect(res.status).toBe(201);
    expect(res.body.totals).toEqual({ sub: 500, pass: 60, discount: 100, vat: 40, total: 500 });

    // A changed price needs a reason.
    const bad = await request(app)
      .post('/api/v1/quotations')
      .set(h)
      .send({
        ...base,
        kind: 'ESTIMATE',
        templateKey: 'import_pnh',
        lines: [{ desc: 'Trucking fee' }],
        lineMeta: [{ ...meta(500), unitPrice: 450, amount: 450 }],
      });
    expect(bad.status).toBe(400);
  });

  it('goes draft → approval → sent → client approved, logged; duplicates as a new draft', async () => {
    const h = await as('SALES_MANAGER');
    const q = (
      await request(app)
        .post('/api/v1/quotations')
        .set(h)
        .send({
          ...base,
          templateKey: 'import_pnh',
          lines: [{ desc: 'Trucking fee', c20: '250.00' }],
        })
    ).body as QuotationDetail;
    for (const status of ['PENDING_APPROVAL', 'SENT', 'ACCEPTED'])
      expect(
        (await request(app).post(`/api/v1/quotations/${q.id}/status`).set(h).send({ status }))
          .status,
      ).toBe(200);
    const done = await request(app)
      .post(`/api/v1/quotations/${q.id}/status`)
      .set(h)
      .send({ status: 'EXPIRED' });
    expect(done.status).toBe(409);
    const d = (await request(app).get(`/api/v1/quotations/${q.id}`).set(h)).body as QuotationDetail;
    expect(d.history.map((x) => x.status)).toEqual([
      'DRAFT',
      'PENDING_APPROVAL',
      'SENT',
      'ACCEPTED',
    ]);
    expect(d.history[1]!.by).toBe('Test SALES_MANAGER');

    const copy = await request(app).post(`/api/v1/quotations/${q.id}/duplicate`).set(h);
    expect(copy.status).toBe(201);
    expect(copy.body).toMatchObject({ status: 'DRAFT', version: 1, lines: d.lines });
    expect(copy.body.quoteNo).not.toBe(q.quoteNo);
    expect(copy.body.history[0].note).toBe(`Duplicated from ${q.quoteNo}`);
  });
});
