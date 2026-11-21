import { Link, useNavigate, useParams } from 'react-router-dom';
import type { QuotationDetail, QuotationStatus } from '@gs/shared';
import { useAuth } from '../../auth/AuthProvider';
import { useApiMutation, useQuotation } from '../../features/admin';
import { BackLink, backRow } from '../../components/BackLink';
import { ErrorBanner } from '../../components/ui';
import { Pill } from '../../components/StatusPill';
import { PrintLink } from '../../components/PrintLink';
import { confirmDialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { api, ApiError } from '../../lib/api';
import { QUOTE_STATUS } from '../QuotationsPage';
import { QuotationSheet } from './QuotationSheet';
import { sheetFromDetail } from './sheet';
import d from './QuotationDetail.module.css';

/** Where a quotation can go from its status, and what the button says. */
const NEXT: Partial<Record<QuotationStatus, QuotationStatus[]>> = {
  DRAFT: ['PENDING_APPROVAL', 'SENT'],
  PENDING_APPROVAL: ['DRAFT', 'SENT'],
  SENT: ['ACCEPTED', 'REJECTED', 'EXPIRED', 'SUPERSEDED'],
};
const VERB: Record<QuotationStatus, string> = {
  PENDING_APPROVAL: 'Submit for approval',
  DRAFT: 'Return to draft',
  SENT: 'Mark as sent',
  ACCEPTED: 'Client approved',
  REJECTED: 'Client rejected',
  EXPIRED: 'Mark expired',
  SUPERSEDED: 'Mark superseded',
};
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** One rate quotation for one port can be edited row by row; the others are made in the wizard. */
export const editableInPlace = (q: QuotationDetail) =>
  q.kind === 'RATE_SHEET' && q.sections.length <= 1;

/**
 * A saved quotation ("GS Quotation – Create Quotation preview" › details): the document, the
 * actions its status allows (approval, sent, client approved / rejected, expired), Print,
 * Duplicate, and who changed its status when.
 */
export function QuotationDetailPage() {
  const { id = '' } = useParams();
  const q = useQuotation(id);
  if (q.isLoading)
    return (
      <section className="view active">
        <div className="card">Loading…</div>
      </section>
    );
  if (q.error || !q.data)
    return (
      <section className="view active">
        <ErrorBanner error={q.error} />
      </section>
    );
  return <Detail key={`${q.data.id}-${q.data.status}`} q={q.data} />;
}

function Detail({ q }: { q: QuotationDetail }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const write = can('quotations:write');
  const latest = q.versions[0]?.id === q.id;
  const status = useApiMutation(
    (s: QuotationStatus) =>
      api<QuotationDetail>(`/quotations/${q.id}/status`, { method: 'POST', json: { status: s } }),
    [['quotations']],
  );
  const duplicate = useApiMutation(
    () => api<QuotationDetail>(`/quotations/${q.id}/duplicate`, { method: 'POST' }),
    [['quotations']],
  );
  const revise = useApiMutation(
    () => api<QuotationDetail>(`/quotations/${q.id}/revise`, { method: 'POST' }),
    [['quotations']],
  );
  const del = useApiMutation(
    () => api(`/quotations/${q.id}`, { method: 'DELETE' }),
    [['quotations']],
  );
  const err = status.error ?? duplicate.error ?? revise.error ?? del.error;
  const label = `${q.quoteNo}${q.version > 1 ? ` v${q.version}` : ''}`;
  const backTo = q.clientId ? `/quotations/client/${q.clientId}` : '/quotations';

  return (
    <section className="view active">
      <div className={d.wrap}>
        <div className={`${backRow} ${d.head}`}>
          <BackLink to={backTo} label={q.clientId ? 'Client quotations' : 'Quotations'} />
          <div className={d.title}>
            <h1>
              {label} <Pill tone={QUOTE_STATUS[q.status].tone}>{QUOTE_STATUS[q.status].label}</Pill>
            </h1>
            <p>
              {q.kind === 'ESTIMATE' ? 'Shipment estimate' : 'Rate quotation'} ·{' '}
              {q.sections.map((s) => s.code).join(', ')}
              {q.versions.length > 1 && (
                <>
                  {' · '}Versions{' '}
                  {q.versions.map((v) => (
                    <Link
                      key={v.id}
                      to={`/quotations/${v.id}`}
                      className={d.version}
                      aria-current={v.id === q.id ? 'page' : undefined}
                    >
                      v{v.version}
                    </Link>
                  ))}
                </>
              )}
            </p>
          </div>
          <div className={d.toolbar}>
            <PrintLink className="filter-btn" href={`/print/quotation/${q.id}`}>
              Print or save as PDF
            </PrintLink>
            {write && (
              <button
                type="button"
                className="filter-btn"
                disabled={duplicate.isPending}
                onClick={() =>
                  void duplicate.mutateAsync(undefined).then((c) => {
                    toast(`Duplicated as draft ${c.quoteNo}.`);
                    navigate(`/quotations/${c.id}`);
                  })
                }
              >
                Duplicate
              </button>
            )}
            {write && q.status === 'DRAFT' && editableInPlace(q) && (
              <Link className="filter-btn" to={`/quotations/${q.id}/edit`}>
                Edit
              </Link>
            )}
            {write && latest && ['SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'].includes(q.status) && (
              <button
                type="button"
                className="filter-btn"
                disabled={revise.isPending}
                onClick={() =>
                  void revise.mutateAsync(undefined).then((v) => {
                    toast(`Version ${v.version} created.`);
                    navigate(
                      editableInPlace(v) ? `/quotations/${v.id}/edit` : `/quotations/${v.id}`,
                    );
                  })
                }
              >
                Revise (new version)
              </button>
            )}
            {write &&
              (NEXT[q.status] ?? []).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={
                    s === 'SENT' || s === 'ACCEPTED' ? 'btn-create-submit' : 'btn-cancel-shipment'
                  }
                  disabled={status.isPending}
                  onClick={() => void status.mutateAsync(s).then(() => toast(`${VERB[s]}: done.`))}
                >
                  {VERB[s]}
                </button>
              ))}
            {write && (
              <button
                type="button"
                className={d.delete}
                disabled={del.isPending}
                onClick={async () =>
                  (await confirmDialog(`Delete ${label}? Bills already made keep their prices.`)) &&
                  void del.mutateAsync(undefined).then(() => navigate(backTo))
                }
              >
                Delete
              </button>
            )}
          </div>
        </div>
        <ErrorBanner error={err instanceof ApiError ? err : null} />
        {write && q.status === 'DRAFT' && !editableInPlace(q) && (
          <p className={d.note}>
            Quotations of several services and shipment estimates are made in the wizard. To change
            this draft, Duplicate it or delete it and make a new one.
          </p>
        )}
        <QuotationSheet m={sheetFromDetail(q, QUOTE_STATUS[q.status].label)} />
        <section className={d.history}>
          <h2>History</h2>
          {q.history.length === 0 ? (
            <p className={d.note}>No status changes recorded yet.</p>
          ) : (
            <ol>
              {q.history.map((h, i) => (
                <li key={i}>
                  <strong>{QUOTE_STATUS[h.status].label}</strong>
                  {h.by ? ` by ${h.by}` : ''}, {when(h.at)}
                  {h.note ? ` (${h.note})` : ''}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </section>
  );
}
