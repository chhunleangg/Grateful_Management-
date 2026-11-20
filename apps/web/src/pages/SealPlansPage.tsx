import { Fragment, useMemo, useState, type ReactNode } from 'react';
import type { SealPlanRow } from '@gs/shared';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { useLookups, useSealPlans } from '../features/hooks';
import { HeaderFilter } from '../components/HeaderFilter';
import { TableState, ui } from '../components/ui';
import { useLocalHeaderFilters, type LocalColumn } from '../components/useLocalHeaderFilters';
import { SearchBox } from '../components/SearchBox';
import { fmtDate } from '../lib/format';
import { NewSealPlanModal } from './sealplans/NewSealPlanModal';
import { SealPlanModal, type SealPlanTarget } from './sealplans/SealPlanModal';
import { SealPlansMenu } from './sealplans/SealPlansMenu';
import { VerifySealModal, dayDate } from './sealplans/VerifySealModal';
import { groupByMonth, monthHeading, MONTHS } from './sealplans/sealPlanFormat';
import {
  LOAD_LABEL,
  LOAD_ORDER,
  loadStatus,
  phnomPenhNow,
  relDays,
  type LoadState,
  type LoadStatus,
} from './sealplans/loadStatus';
import v from './sealplans/SealPlans.module.css';

type Row = SealPlanRow & { st: LoadStatus };

/** Follow-up leaves out containers whose ETD is more than two weeks gone (history). */
const FOLLOW_UP_DAYS = 14;

/** The columns after No., with what each one's header filter keeps. */
const FILTER_COLS: LocalColumn<Row>[] = [
  { key: 'status', label: 'Status', value: (r) => LOAD_LABEL[r.st.state] },
  { key: 'containerNo', label: 'Container', value: (r) => r.containerNo },
  { key: 'client', label: 'Client · INV', value: (r) => r.clientCode },
  { key: 'bookingNo', label: 'SO No. · Carrier', value: (r) => r.bookingNo },
  { key: 'etd', label: 'Vessel · ETD', kind: 'date', format: fmtDate, value: (r) => r.etd },
  {
    key: 'cutoff',
    label: 'Cut-off (Fri 12:00)',
    kind: 'date',
    format: fmtDate,
    value: (r) => r.st.cutoff,
  },
  {
    key: 'loadingDate',
    label: 'Loading',
    kind: 'date',
    format: fmtDate,
    value: (r) => r.loadingDate,
  },
  { key: 'seals', label: 'Seals', value: (r) => r.customsSeal },
  {
    key: 'verified',
    label: 'Seal check',
    value: (r) => (r.sealVerifiedAt ? 'Verified' : 'Not verified'),
  },
  { key: 'truckNo', label: 'Truck · Driver', value: (r) => r.truckNo },
  { key: 'port', label: 'Port → Destination', value: (r) => r.portName },
];
const COLS = FILTER_COLS.length + 1;

/** Summary tiles: each one a filter on the load state. */
const TILES: { state: LoadState; hint: string }[] = [
  { state: 'missed', hint: 'Cut-off passed, not loaded' },
  { state: 'late-plan', hint: 'Loading date after cut-off' },
  { state: 'due', hint: 'Cut-off within 3 days' },
  { state: 'verify', hint: 'Loaded, waiting for broker' },
  { state: 'unscheduled', hint: 'No loading date yet' },
  { state: 'done', hint: 'Loaded and verified' },
];

const two = (main: ReactNode, sub?: ReactNode) => (
  <span className={v.stack}>
    <span>{main}</span>
    {sub && <span className={v.sub}>{sub}</span>}
  </span>
);

/**
 * Seal Plan — container shipment schedule. "Follow-up" lists the containers still to load or
 * verify, most urgent first, against their cut-off (the Friday before ETD, 12:00); "All
 * containers" is the full SEAL PLAN sheet by month. The broker verifies each container's seals.
 */
export function SealPlansPage() {
  const { can } = useAuth();
  const lookups = useLookups();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<SealPlanTarget | null>(null);
  const [verifying, setVerifying] = useState<SealPlanRow | null>(null);
  const [picking, setPicking] = useState(false);
  const canVerify = can('sealplans:verify');

  const thisYear = new Date().getFullYear();
  const year = Number(params.get('year')) || thisYear;
  const month = params.get('month') ?? '';
  const clientId = params.get('clientId') ?? '';
  const q = params.get('q') ?? '';
  const view = params.get('view') === 'all' ? 'all' : 'follow';
  const stateFilter = (params.get('state') as LoadState | null) ?? null;
  const list = useSealPlans({
    year,
    month: month || undefined,
    clientId: clientId || undefined,
    q: q || undefined,
  });

  const set = (k: string, val: string) => {
    const next = new URLSearchParams(params);
    if (val) next.set(k, val);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const now = phnomPenhNow();
  const since = new Date(Date.parse(`${now.date}T00:00:00Z`) - FOLLOW_UP_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const all = useMemo<Row[]>(
    () => (list.data ?? []).map((r) => ({ ...r, st: loadStatus(r, now) })),
    // `now` changes every render; the date and hour are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list.data, now.date, now.hour],
  );
  const followUp = useMemo(
    () => all.filter((r) => r.st.state !== 'done' && (!r.etd || r.etd >= since)),
    [all, since],
  );
  const base = view === 'all' ? all : followUp;
  const counts = useMemo(() => {
    const c = {} as Record<LoadState, number>;
    for (const r of view === 'all'
      ? all
      : [...followUp, ...all.filter((x) => x.st.state === 'done')])
      c[r.st.state] = (c[r.st.state] ?? 0) + 1;
    return c;
  }, [all, followUp, view]);
  const scoped = useMemo(
    () => (stateFilter ? base.filter((r) => r.st.state === stateFilter) : base),
    [base, stateFilter],
  );
  const header = useLocalHeaderFilters(scoped, FILTER_COLS, params, setParams);
  const sorted = !!params.get('sort');

  // Follow-up: one group per state, most urgent first, each by cut-off. All: by month.
  const groups = useMemo(() => {
    if (view === 'all') {
      const order = new Map<string, number>();
      for (const r of all) if (!order.has(r.month)) order.set(r.month, order.size);
      const byMonth = [...header.rows].sort((a, b) => order.get(a.month)! - order.get(b.month)!);
      return groupByMonth(byMonth).map((g) => ({
        key: g.month,
        title: monthHeading(g.month),
        tone: undefined as LoadState | undefined,
        rows: g.rows as Row[],
      }));
    }
    return LOAD_ORDER.map((state) => {
      const rows = header.rows.filter((r) => r.st.state === state);
      if (!sorted)
        rows.sort(
          (a, b) =>
            (a.st.cutoff ?? '9999').localeCompare(b.st.cutoff ?? '9999') ||
            (a.loadingDate ?? '9999').localeCompare(b.loadingDate ?? '9999'),
        );
      return { key: state, title: LOAD_LABEL[state], tone: state, rows };
    }).filter((g) => g.rows.length > 0);
  }, [view, all, header.rows, sorted]);

  const verifyCell = (r: Row) => {
    if (r.sealVerifiedAt)
      return (
        <button
          type="button"
          className={v.verifiedBtn}
          title={`Verified by ${r.sealVerifiedBy ?? '-'}`}
          onClick={(e) => {
            e.stopPropagation();
            setVerifying(r);
          }}
        >
          ✓ Verified
          <span className={v.sub}>{r.sealVerifiedBy ?? ''}</span>
        </button>
      );
    if (!canVerify)
      return (
        <span className={v.pending}>
          {r.linerSeal && r.customsSeal ? 'Not verified' : 'Seals missing'}
        </span>
      );
    return (
      <button
        type="button"
        className={v.verifyBtn}
        onClick={(e) => {
          e.stopPropagation();
          setVerifying(r);
        }}
      >
        Verify
      </button>
    );
  };

  return (
    <section className="view active caps-values caps-heads" id="view-sealplans">
      <div className="card">
        <div className="card-header-row">
          <h3 style={{ margin: 0 }}>Seal Plan — Container Shipment Schedule</h3>
          <div className={ui.toolbar}>
            <SearchBox
              grow
              placeholder="Search container, seal, SO no…"
              defaultValue={q}
              onChange={(e) => set('q', e.target.value.trim())}
              aria-label="Search seal plans"
            />
            <select
              className={ui.input}
              value={year}
              onChange={(e) =>
                set('year', e.target.value === String(thisYear) ? '' : e.target.value)
              }
              aria-label="Year"
            >
              {[thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <select
              className={ui.input}
              value={month}
              onChange={(e) => set('month', e.target.value)}
              aria-label="Month"
            >
              <option value="">All months</option>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m.charAt(0) + m.slice(1).toLowerCase()}
                </option>
              ))}
            </select>
            <select
              className={ui.input}
              value={clientId}
              onChange={(e) => set('clientId', e.target.value)}
              aria-label="Client"
            >
              <option value="">All clients</option>
              {lookups.data?.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {can('sealplans:write') && (
              <button type="button" className="new-shipment-btn" onClick={() => setPicking(true)}>
                + New Seal Plan
              </button>
            )}
            <SealPlansMenu
              filters={{ year: String(year), month, clientId, q }}
              count={list.data?.length ?? 0}
            />
          </div>
        </div>

        <div className={v.bar}>
          <div className={v.tabs} role="tablist" aria-label="View">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'follow'}
              onClick={() => set('view', '')}
            >
              Follow-up <span>{followUp.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'all'}
              onClick={() => set('view', 'all')}
            >
              All containers <span>{all.length}</span>
            </button>
          </div>
        </div>

        <div className={v.tiles}>
          {TILES.filter((t) => view === 'all' || t.state !== 'done').map((t) => (
            <button
              key={t.state}
              type="button"
              className={`${v.tile} ${v.toned}`}
              data-state={t.state}
              aria-pressed={stateFilter === t.state}
              onClick={() => set('state', stateFilter === t.state ? '' : t.state)}
            >
              <span className={v.tileLabel}>{LOAD_LABEL[t.state]}</span>
              <b>{counts[t.state] ?? 0}</b>
              <span className={v.sub}>{t.hint}</span>
            </button>
          ))}
        </div>

        <div className="plans-table-scroll">
          <table className={`data-table-clean seal-plan-table ${v.table}`}>
            <thead>
              <tr>
                <th>No.</th>
                {FILTER_COLS.map((c) => (
                  <th key={c.key}>
                    <HeaderFilter {...header.headProps(c)} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <TableState
                cols={COLS}
                loading={list.isLoading}
                error={list.error}
                empty={!!list.data && groups.length === 0}
                emptyText={
                  view === 'follow' && !q && !clientId && !header.active && !stateFilter
                    ? 'Nothing to follow up: every container is loaded and verified.'
                    : q || clientId || month || header.active || stateFilter
                      ? 'No containers match these filters.'
                      : `No seal plans in ${year} yet. Containers of export CY/CY Shipping Plans appear here; “+ New Seal Plan” adds one.`
                }
              />
              {groups.map((g) => (
                <Fragment key={g.key}>
                  <tr
                    className={`seal-plan-month${g.tone ? ` ${v.toned}` : ''}`}
                    data-state={g.tone}
                  >
                    <td colSpan={COLS}>
                      <span className={`${v.groupHead} ${v.toned}`} data-state={g.tone}>
                        {g.title} · {g.rows.length} container{g.rows.length === 1 ? '' : 's'}
                      </span>
                    </td>
                  </tr>
                  {g.rows.map((r, i) => (
                    <tr
                      key={r.id ?? `${r.shipmentId}:${r.containerNo}`}
                      className="plans-row-clickable"
                      tabIndex={0}
                      onClick={() => setOpen({ kind: 'row', row: r })}
                      onKeyDown={(e) => e.key === 'Enter' && setOpen({ kind: 'row', row: r })}
                    >
                      <td className={v.muted}>{i + 1}</td>
                      <td>
                        <span className={`${v.pill} ${v.toned}`} data-state={r.st.state}>
                          {LOAD_LABEL[r.st.state]}
                        </span>
                      </td>
                      <td>{two(<b>{r.containerNo}</b>, r.size ?? 'Size -')}</td>
                      <td>
                        {two(
                          <b title={r.clientName}>{r.clientCode}</b>,
                          r.invNo ?? <span className={v.muted}>INV TBA</span>,
                        )}
                      </td>
                      <td>{two(r.bookingNo ?? '-', r.carrier ?? 'Carrier -')}</td>
                      <td>{two(r.vesselName ?? '-', dayDate(r.etd))}</td>
                      <td>
                        {r.st.cutoff ? (
                          two(
                            <span data-state={r.st.state} className={`${v.cutoff} ${v.toned}`}>
                              {dayDate(r.st.cutoff)} 12:00
                            </span>,
                            r.st.daysLeft !== null && !r.st.loaded
                              ? relDays(r.st.daysLeft)
                              : undefined,
                          )
                        ) : (
                          <span className={v.muted}>No ETD</span>
                        )}
                      </td>
                      <td>
                        {r.loadingDate ? (
                          two(
                            <span
                              className={
                                r.st.state === 'late-plan'
                                  ? v.bad
                                  : r.st.onCutoffDay
                                    ? v.warn
                                    : undefined
                              }
                            >
                              {dayDate(r.loadingDate)}
                            </span>,
                            r.st.onCutoffDay ? 'Cut-off day: before 12:00' : (r.depot ?? undefined),
                          )
                        ) : (
                          <span className={v.pending}>Not set</span>
                        )}
                      </td>
                      <td>
                        {two(
                          r.customsSeal ?? <span className={v.pending}>Customs -</span>,
                          r.linerSeal ? `Carrier ${r.linerSeal}` : 'Carrier -',
                        )}
                      </td>
                      <td>{verifyCell(r)}</td>
                      <td>{two(r.truckNo ?? '-', r.driverPhone ?? r.truckBy ?? undefined)}</td>
                      <td>
                        {two(r.portName ?? '-', r.destination ?? r.destinationCountry ?? undefined)}
                      </td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {picking && (
        <NewSealPlanModal
          onPick={(shipmentId) => {
            setPicking(false);
            setOpen({ kind: 'shipment', shipmentId });
          }}
          onBlank={() => {
            setPicking(false);
            setOpen({ kind: 'blank' });
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {open && <SealPlanModal target={open} onClose={() => setOpen(null)} />}
      {verifying && <VerifySealModal row={verifying} onClose={() => setVerifying(null)} />}
    </section>
  );
}
