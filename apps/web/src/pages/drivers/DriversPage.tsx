import { useSearchParams } from 'react-router-dom';
import { useAssignments, useDrivers, useVehicles } from '../../features/fleet';
import { AssignTab } from './AssignTab';
import { DriversTab } from './DriversTab';
import { PaymentsTab } from './PaymentsTab';
import { ScheduleTab } from './ScheduleTab';
import { VehiclesTab } from './VehiclesTab';
import { addDays, expiryTone, mondayOf, today } from './fleetUi';
import d from './Drivers.module.css';

const TABS = [
  { key: 'assign', label: 'Assign containers' },
  { key: 'schedule', label: 'Schedule' },
  { key: 'drivers', label: 'Drivers' },
  { key: 'trucks', label: 'Trucks' },
  { key: 'payments', label: 'Payments' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

/**
 * Drivers & trucks — the customs broker's page: assign a driver and truck to each container
 * before its cut-off, see the week's schedule, keep each driver's and truck's details and
 * documents, and track trip costs and payments.
 */
export function DriversPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'assign') as TabKey;
  const drivers = useDrivers();
  const vehicles = useVehicles();
  // The counts on the tabs: this fortnight's containers without a driver or truck, expiring files.
  const from = mondayOf(today());
  const open = useAssignments(from, addDays(from, 13));
  const unassigned = (open.data ?? []).filter((r) => !r.driverId || !r.vehicleId).length;
  const expiring = (list: { nextExpiry: string | null; status: string }[]) =>
    list.filter((x) => x.status === 'ACTIVE' && expiryTone(x.nextExpiry)).length;
  const driverAlerts = expiring(drivers.data ?? []);
  const truckAlerts = expiring(vehicles.data ?? []);
  const owed = (drivers.data ?? []).filter((x) => Number(x.balance) > 0).length;
  const badge: Partial<Record<TabKey, { n: number; alert: boolean }>> = {
    assign: { n: unassigned, alert: unassigned > 0 },
    drivers: { n: drivers.data?.length ?? 0, alert: driverAlerts > 0 },
    trucks: { n: vehicles.data?.length ?? 0, alert: truckAlerts > 0 },
    payments: { n: owed, alert: false },
  };

  return (
    <section className="view active caps-values">
      <div className="card">
        <div className={d.head}>
          <h3>Drivers &amp; Trucks</h3>
        </div>
        <nav className={d.tabs} role="tablist" aria-label="Drivers sections">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => {
                const next = new URLSearchParams(params);
                if (t.key === 'assign') next.delete('tab');
                else next.set('tab', t.key);
                setParams(next, { replace: true });
              }}
              title={
                t.key === 'drivers' && driverAlerts
                  ? `${driverAlerts} driver(s) with a licence or file expiring within 30 days`
                  : t.key === 'trucks' && truckAlerts
                    ? `${truckAlerts} truck(s) with papers expiring within 30 days`
                    : undefined
              }
            >
              {t.label}
              {badge[t.key] && (
                <span className={d.count} data-alert={badge[t.key]!.alert}>
                  {badge[t.key]!.n}
                </span>
              )}
            </button>
          ))}
        </nav>
        {tab === 'assign' && (
          <AssignTab drivers={drivers.data ?? []} vehicles={vehicles.data ?? []} />
        )}
        {tab === 'schedule' && <ScheduleTab drivers={drivers.data ?? []} />}
        {tab === 'drivers' && (
          <DriversTab
            drivers={drivers.data ?? []}
            vehicles={vehicles.data ?? []}
            loading={drivers.isLoading}
            error={drivers.error}
          />
        )}
        {tab === 'trucks' && (
          <VehiclesTab
            vehicles={vehicles.data ?? []}
            loading={vehicles.isLoading}
            error={vehicles.error}
          />
        )}
        {tab === 'payments' && <PaymentsTab drivers={drivers.data ?? []} />}
      </div>
    </section>
  );
}
