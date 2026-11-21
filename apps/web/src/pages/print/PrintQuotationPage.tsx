import { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useQuotation } from '../../features/admin';
import { useCompany } from '../../features/accounting';
import { QUOTE_STATUS } from '../QuotationsPage';
import { QuotationSheet } from '../quotations/QuotationSheet';
import { sheetFromDetail } from '../quotations/sheet';
import s from './print.module.css';
import { useAutoPrint } from './useAutoPrint';

/** The quotation as printed / saved as PDF: the same document as on its page. */
export function PrintQuotationPage() {
  const { id = '' } = useParams();
  const q = useQuotation(id);
  const company = useCompany();
  useEffect(() => {
    if (q.data) document.title = `${q.data.quoteNo} v${q.data.version} — Quotation`;
  }, [q.data]);
  useAutoPrint(!!q.data && !company.isLoading);
  if (q.isLoading || company.isLoading) return <div className={s.page}>Loading…</div>;
  if (!q.data) return <div className={s.page}>Quotation not found.</div>;
  return (
    <div className={s.page}>
      <div className={s.toolbar}>
        <button type="button" className={s.btn} onClick={() => window.close()}>
          Close
        </button>
        <button type="button" className={s.btnPrimary} onClick={() => window.print()}>
          Print / Save as PDF
        </button>
      </div>
      <QuotationSheet m={sheetFromDetail(q.data, QUOTE_STATUS[q.data.status].label)} />
    </div>
  );
}
