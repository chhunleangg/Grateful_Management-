import { Fragment, useMemo, useState } from 'react';
import type { AssignmentRow, DriverRow, VehicleRow } from '@gs/shared';
import { useAuth } from '../../auth/AuthProvider';
import { useAssign, useAssignments } from '../../features/fleet';
import { ErrorBanner, TableState } from '../../components/ui';
import { useToast } from '../../components/Toast';
import { fmtDate } from '../../lib/format';
import { LOAD_LABEL, loadStatus, relDays } from '../sealplans/loadStatus';
import { addDays, mondayOf, today, weekday } from './fleetUi';
import d from './Drivers.module.css';

const key = (r: AssignmentRow) => r.planId ?? `${r.shipmentId}:${r.containerNo}`;
/** The day the truck goes: the loading date, else the ETD. */
export const tripDay = (r: AssignmentRow) => r.loadingDate ?? r.etd ?? '';

/**
 * Containers to drive in a two-week window, by day: pick the driver, the truck (the driver's
 * usual one is filled in) and the trip cost, then Save. Unassigned rows are marked.
 */
export function AssignTab({ drivers, vehicles }: { drivers: DriverRow[]; vehicles: VehicleRow[] }) {
  const { can } = useAuth();
  const editable = can('drivers:write');
  const [from, setFrom] = useState(() => mondayOf(today()));
  const to = addDays(from, 13);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const list = useAssignments(from, to);
  const rows = useMemo(
    () => (list.data ?? []).filter((r) => !onlyOpen || !r.driverId || !r.vehicleId),
    [list.data, onlyOpen],
  );
  const days = useMemo(() => {
    const out: { day: string; rows: AssignmentRow[] }[] = [];
    for (const r of rows) {
      const day = tripDay(r);
      const last = out[out.length - 1];
      if (last?.day === day) last.rows.push(r);
      else out.push({ day, rows: [r] });
    }
    return out;
  }, [rows]);
  const open = (list.data ?? []).filter((r) => !r.driverId || !r.vehicleId).length;
  const activeDrivers = drivers.filter((x) => x.status === 'ACTIVE');
  const activeVehicles = vehicles.filter((x) => x.status === 'ACTIVE');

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
        <span className={d.grow} />
        <label className={d.check}>
          <input
            type="checkbox"
            checked={onlyOpen}
            onChange={(e) => setOnlyOpen(e.target.checked)}
          />
          Only without driver or truck ({open})
        </label>
      </div>
      <div className="plans-table-scroll">
        <table className={`data-table-clean ${d.table}`}>
          <thead>
            <tr>
              <th>Container</th>
              <th>Client · SO</th>
              <th>Loading · Cut-off</th>
              <th>Deliver to · Depot</th>
              <th>Driver</th>
              <th>Truck</th>
              <th className={d.num}>Trip cost ($)</th>
              {editable && <th aria-label="Save" />}
            </tr>
          </thead>
          <tbody>
            <TableState
              cols={editable ? 8 : 7}
              loading={list.isLoading}
              error={list.error}
              empty={!!list.data && rows.length === 0}
              emptyText={
                onlyOpen
                  ? 'Every container in these two weeks has a driver and a truck.'
                  : 'No containers to drive in these two weeks.'
              }
            />
            {days.map((g) => (
              <Fragment key={g.day || 'none'}>
                <tr className={d.dayRow}>
                  <td colSpan={editable ? 8 : 7}>
                    {g.day ? `${weekday(g.day)} ${fmtDate(g.day)}` : 'No date'} · {g.rows.length}{' '}
                    container{g.rows.length === 1 ? '' : 's'}
                  </td>
                </tr>
                {g.rows.map((r) => (
                  <AssignRow
                    key={key(r)}
                    row={r}
                    drivers={activeDrivers}
                    vehicles={activeVehicles}
                    editable={editable}
                  />
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function AssignRow({
  row,
  drivers,
  vehicles,
  editable,
}: {
  row: AssignmentRow;
  drivers: DriverRow[];
  vehicles: VehicleRow[];
  editable: boolean;
}) {
  const toast = useToast();
  const assign = useAssign();
  const [driverId, setDriverId] = useState(row.driverId ?? '');
  const [vehicleId, setVehicleId] = useState(row.vehicleId ?? '');
  const [cost, setCost] = useState(row.tripCost ? String(Number(row.tripCost)) : '');
  const dirty =
    driverId !== (row.driverId ?? '') ||
    vehicleId !== (row.vehicleId ?? '') ||
    cost !== (row.tripCost ? String(Number(row.tripCost)) : '');
  const st = loadStatus({
    etd: row.etd,
    loadingDate: row.loadingDate,
    sealVerifiedAt: row.sealVerifiedAt,
  });
  const late = st.state === 'missed' || st.state === 'late-plan';
  // A driver or truck that's been made inactive still shows on the rows it drove.
  const driverOpts =
    row.driverId && !drivers.some((x) => x.id === row.driverId)
      ? [...drivers, { id: row.driverId, fullName: row.driverName ?? 'Driver' } as DriverRow]
      : drivers;
  const vehicleOpts =
    row.vehicleId && !vehicles.some((x) => x.id === row.vehicleId)
      ? [...vehicles, { id: row.vehicleId, plateNo: row.plateNo ?? 'Truck' } as VehicleRow]
      : vehicles;

  const save = () =>
    assign.mutate(
      {
        ...(row.planId && !row.shipmentId
          ? { id: row.planId }
          : { shipmentId: row.shipmentId!, containerNo: row.containerNo }),
        driverId: driverId || null,
        vehicleId: vehicleId || null,
        tripCost: cost || null,
      },
      { onSuccess: () => toast(`${row.containerNo} saved.`) },
    );

  return (
    <tr className={!row.driverId || !row.vehicleId ? d.unassigned : undefined}>
      <td>
        <span className={d.stack}>
          <span className={d.strong}>{row.containerNo}</span>
          <span className={d.sub}>{row.size ?? '-'}</span>
        </span>
      </td>
      <td>
        <span className={d.stack}>
          <span title={row.clientName}>{row.clientCode}</span>
          <span className={d.sub}>{row.bookingNo ?? row.shipmentReference ?? '-'}</span>
        </span>
      </td>
      <td>
        <span className={d.stack}>
          <span className={late ? d.bad : undefined}>
            {row.loadingDate
              ? `${weekday(row.loadingDate)} ${fmtDate(row.loadingDate)}`
              : 'Not set'}
          </span>
          <span className={d.sub} title={LOAD_LABEL[st.state]}>
            {st.cutoff
              ? `Cut-off ${weekday(st.cutoff)} ${fmtDate(st.cutoff)} 12:00${
                  st.daysLeft !== null && !st.loaded ? ` · ${relDays(st.daysLeft)}` : ''
                }`
              : 'No ETD'}
          </span>
        </span>
      </td>
      <td>
        <span className={d.stack}>
          <span>{row.deliverTo ?? '-'}</span>
          <span className={d.sub}>{row.depot ?? ''}</span>
        </span>
      </td>
      <td>
        {editable ? (
          <select
            className={d.cellSelect}
            value={driverId}
            onChange={(e) => {
              setDriverId(e.target.value);
              // Fill in the driver's usual truck when none is picked yet.
              const usual = drivers.find((x) => x.id === e.target.value)?.defaultVehicleId;
              if (!vehicleId && usual) setVehicleId(usual);
            }}
            aria-label={`Driver for ${row.containerNo}`}
          >
            <option value="">— Driver —</option>
            {driverOpts.map((x) => (
              <option key={x.id} value={x.id}>
                {x.fullName}
              </option>
            ))}
          </select>
        ) : (
          (row.driverName ?? <span className={d.muted}>-</span>)
        )}
      </td>
      <td>
        {editable ? (
          <select
            className={d.cellSelect}
            value={vehicleId}
            onChange={(e) => setVehicleId(e.target.value)}
            aria-label={`Truck for ${row.containerNo}`}
          >
            <option value="">— Truck —</option>
            {vehicleOpts.map((x) => (
              <option key={x.id} value={x.id}>
                {x.plateNo}
              </option>
            ))}
          </select>
        ) : (
          (row.plateNo ?? <span className={d.muted}>-</span>)
        )}
      </td>
      <td className={d.num}>
        {editable ? (
          <input
            className={d.cellInput}
            inputMode="decimal"
            value={cost}
            placeholder="0.00"
            onChange={(e) => setCost(e.target.value)}
            aria-label={`Trip cost for ${row.containerNo}`}
          />
        ) : row.tripCost ? (
          Number(row.tripCost).toFixed(2)
        ) : (
          '-'
        )}
      </td>
      {editable && (
        <td>
          <button
            type="button"
            className={d.saveBtn}
            disabled={!dirty || assign.isPending}
            onClick={save}
          >
            {assign.isPending ? 'Saving…' : 'Save'}
          </button>
          {assign.error && <ErrorBanner error={assign.error} />}
        </td>
      )}
    </tr>
  );
}
