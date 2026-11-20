import { useMemo, useState } from 'react';
import type { AssignmentRow, DriverRow } from '@gs/shared';
import { useAssignments } from '../../features/fleet';
import { ErrorBanner } from '../../components/ui';
import { fmtDate } from '../../lib/format';
import { tripDay } from './AssignTab';
import { addDays, mondayOf, today, weekday } from './fleetUi';
import d from './Drivers.module.css';

/**
 * A week at a glance: one row per driver, one column per day, each container they drive that
 * day. Two or more containers on one day are highlighted (check the driver isn't double-booked);
 * the last row lists the containers nobody drives yet. Friday is the loading cut-off.
 */
export function ScheduleTab({ drivers }: { drivers: DriverRow[] }) {
  const [from, setFrom] = useState(() => mondayOf(today()));
  const to = addDays(from, 6);
  const list = useAssignments(from, to);
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const byCell = useMemo(() => {
    const m = new Map<string, AssignmentRow[]>();
    for (const r of list.data ?? []) {
      const k = `${r.driverId ?? ''}|${tripDay(r)}`;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  }, [list.data]);
  // Active drivers, plus any inactive one still on this week's containers.
  const shown = drivers.filter(
    (x) => x.status === 'ACTIVE' || (list.data ?? []).some((r) => r.driverId === x.id),
  );
  const rows: { id: string; name: string; sub?: string | null }[] = [
    ...shown.map((x) => ({ id: x.id, name: x.fullName, sub: x.defaultPlateNo ?? x.phone })),
    { id: '', name: 'No driver yet' },
  ];
  const now = today();

  return (
    <>
      <div className={d.toolbar}>
        <div className={d.weekNav}>
          <button type="button" onClick={() => setFrom(addDays(from, -7))} aria-label="Week before">
            ‹
          </button>
          <span>
            {fmtDate(from)} – {fmtDate(to)}
          </span>
          <button type="button" onClick={() => setFrom(addDays(from, 7))} aria-label="Week after">
            ›
          </button>
          <button type="button" onClick={() => setFrom(mondayOf(today()))}>
            This week
          </button>
        </div>
      </div>
      <ErrorBanner error={list.error} />
      <div className={d.gridScroll}>
        <div className={d.grid} role="table" aria-label="Driver schedule">
          <div className={d.gridHead} role="columnheader">
            Driver
          </div>
          {days.map((day) => (
            <div
              key={day}
              className={d.gridHead}
              role="columnheader"
              data-today={day === now}
              data-friday={weekday(day) === 'Fri'}
            >
              {weekday(day)} {fmtDate(day).slice(0, 6)}
            </div>
          ))}
          {rows.map((drv) => (
            <Row key={drv.id || 'none'} drv={drv} days={days} byCell={byCell} />
          ))}
        </div>
      </div>
      <p className={d.legend}>
        Highlighted day: the driver has two or more containers that day. Friday (underlined) is the
        loading cut-off, 12:00.
      </p>
    </>
  );
}

function Row({
  drv,
  days,
  byCell,
}: {
  drv: { id: string; name: string; sub?: string | null };
  days: string[];
  byCell: Map<string, AssignmentRow[]>;
}) {
  return (
    <>
      <div className={d.gridName} role="rowheader">
        <span className={d.stack}>
          <span>{drv.name}</span>
          {drv.sub && <span className={d.sub}>{drv.sub}</span>}
        </span>
      </div>
      {days.map((day) => {
        const items = byCell.get(`${drv.id}|${day}`) ?? [];
        return (
          <div
            key={day}
            className={d.gridCell}
            role="cell"
            data-busy={!!drv.id && items.length > 1}
          >
            {items.map((r) => (
              <span
                key={r.planId ?? `${r.shipmentId}:${r.containerNo}`}
                className={d.chip}
                data-unassigned={!drv.id}
                title={`${r.clientName} · ${r.deliverTo ?? ''}`}
              >
                {r.containerNo}
                <span>
                  {r.clientCode}
                  {r.plateNo ? ` · ${r.plateNo}` : ''}
                </span>
              </span>
            ))}
          </div>
        );
      })}
    </>
  );
}
