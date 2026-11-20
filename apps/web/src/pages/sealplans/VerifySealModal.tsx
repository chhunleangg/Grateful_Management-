import { useState } from 'react';
import type { SealPlanRow } from '@gs/shared';
import { useVerifySeals } from '../../features/hooks';
import { ErrorBanner, Modal, ui } from '../../components/ui';
import { useToast } from '../../components/Toast';
import { fmtDate } from '../../lib/format';
import { fmtTare } from './sealPlanFormat';
import { LOAD_LABEL, loadStatus, relDays } from './loadStatus';
import v from './SealPlans.module.css';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const dayDate = (iso: string | null) =>
  iso ? `${WEEKDAY[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${fmtDate(iso)}` : '-';
const stamp = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Phnom_Penh',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

/**
 * The customs broker's seal check: everything needed to compare with the container at the
 * factory (container, seals, booking, vessel, truck), then Verify. A verified one can be undone.
 */
export function VerifySealModal({ row, onClose }: { row: SealPlanRow; onClose: () => void }) {
  const toast = useToast();
  const verify = useVerifySeals();
  const [checked, setChecked] = useState(false);
  const st = loadStatus(row);
  const verified = !!row.sealVerifiedAt;
  const missingSeal = !row.linerSeal || !row.customsSeal;
  const target =
    row.id && !row.shipmentId
      ? { id: row.id }
      : {
          shipmentId: row.shipmentId!,
          containerNo: row.containerNo,
        };
  const save = (on: boolean) =>
    verify.mutate(
      { ...target, verified: on },
      {
        onSuccess: () => {
          toast(on ? `${row.containerNo} seals verified.` : `${row.containerNo} un-verified.`);
          onClose();
        },
      },
    );

  const fact = (label: string, value: string | null | undefined, strong = false) => (
    <div className={v.fact}>
      <span>{label}</span>
      <b className={strong ? v.factStrong : undefined}>{value || '-'}</b>
    </div>
  );

  return (
    <Modal
      title={verified ? 'Seals verified' : 'Verify container seals'}
      sub={`${row.clientName} · ${row.invNo ?? row.shipmentReference ?? 'No invoice yet'}`}
      onClose={onClose}
      width={620}
      className="caps-values"
    >
      <ErrorBanner error={verify.error} />
      <div className={v.verifyHero}>
        <div>
          <span>Container</span>
          <b>{row.containerNo}</b>
          <small>{row.size ?? 'Size not set'}</small>
        </div>
        <div data-missing={!row.linerSeal || undefined}>
          <span>Carrier seal</span>
          <b>{row.linerSeal ?? 'Missing'}</b>
        </div>
        <div data-missing={!row.customsSeal || undefined}>
          <span>Customs seal</span>
          <b>{row.customsSeal ?? 'Missing'}</b>
        </div>
      </div>

      <div className={v.facts}>
        {fact('SO / Booking', row.bookingNo, true)}
        {fact('Carrier', row.carrier)}
        {fact('Vessel', row.vesselName)}
        {fact('ETD', dayDate(row.etd), true)}
        {fact(
          'Cut-off',
          st.cutoff
            ? `${dayDate(st.cutoff)} 12:00${st.daysLeft !== null ? ` · ${relDays(st.daysLeft)}` : ''}`
            : null,
          true,
        )}
        {fact('Loading date', dayDate(row.loadingDate), true)}
        {fact('Port', row.portName)}
        {fact('Destination', row.destination ?? row.destinationCountry)}
        {fact('Truck no.', row.truckNo)}
        {fact('Driver phone', row.driverPhone)}
        {fact('Truck by', row.truckBy)}
        {fact('Tare weight', fmtTare(row.tareWeightKg))}
      </div>

      <p className={`${v.verifyState} ${v.toned}`} data-state={st.state}>
        {LOAD_LABEL[st.state]}
        {st.onCutoffDay && ' · loads on cut-off day, must be in before 12:00'}
      </p>

      {verified ? (
        <p className={v.verifiedNote}>
          Verified by <b>{row.sealVerifiedBy ?? 'someone'}</b> on {stamp(row.sealVerifiedAt!)}.
          Changing a seal or the container no. clears it.
        </p>
      ) : missingSeal ? (
        <p className={v.warnNote}>
          Both seals must be entered in the seal plan before they can be verified.
        </p>
      ) : (
        <label className={v.confirm}>
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          I checked the container no. and both seal numbers against the container.
        </label>
      )}

      <div className={ui.actions}>
        <button type="button" className="btn-cancel-shipment" onClick={onClose}>
          Close
        </button>
        {verified ? (
          <button
            type="button"
            className="btn-cancel-shipment"
            disabled={verify.isPending}
            onClick={() => save(false)}
          >
            Undo verification
          </button>
        ) : (
          <button
            type="button"
            className="btn-create-submit"
            disabled={missingSeal || !checked || verify.isPending}
            onClick={() => save(true)}
          >
            Verify seals
          </button>
        )}
      </div>
    </Modal>
  );
}
