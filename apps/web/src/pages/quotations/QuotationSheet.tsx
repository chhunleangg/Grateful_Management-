import { QUOTE_WORDING, fmtMoney } from '@gs/shared';
import { useCompany } from '../../features/accounting';
import { fmtDateFull } from '../../lib/format';
import type { SheetModel, SheetRow } from './sheet';
import s from './QuotationSheet.module.css';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const qty = (v: number | null) => (v == null ? '' : String(Math.round(v * 100) / 100));

function Desc({ r }: { r: SheetRow }) {
  return (
    <>
      {r.desc} {r.descZh && <span lang="zh">{r.descZh}</span>}
      {r.meta?.pass && <small className={s.tag}>estimate, billed as per receipt</small>}
      {r.meta && r.remark && <small className={s.sub}>{r.remark}</small>}
    </>
  );
}

/**
 * The quotation as the client receives it ("GS Quotation – Create Quotation preview"): the same
 * document in the wizard's Preview step, on the quotation's page and when printed.
 */
export function QuotationSheet({ m }: { m: SheetModel }) {
  const company = useCompany().data ?? {};
  const from = company.nameEn ?? 'Grateful Solutions Cambodia Co., Ltd.';
  return (
    <article className={s.sheet}>
      {m.draft && <div className={s.stamp}>DRAFT</div>}
      <header className={s.head}>
        <img className={s.logo} src="/logo-full.png" alt={from} />
        <div className={s.id}>
          <h2>Quotation</h2>
          <dl>
            <dt>No.</dt>
            <dd>{m.number ?? 'Assigned on save'}</dd>
            <dt>Date</dt>
            <dd>{fmtDateFull(m.date)}</dd>
            {m.status && (
              <>
                <dt>Status</dt>
                <dd>{m.status}</dd>
              </>
            )}
          </dl>
        </div>
      </header>
      <table className={s.parties}>
        <tbody>
          <tr>
            <th>To</th>
            <td>{m.to}</td>
          </tr>
          {m.attn && (
            <tr>
              <th>Attn</th>
              <td>{m.attn}</td>
            </tr>
          )}
          <tr>
            <th>From</th>
            <td>{from}</td>
          </tr>
          {m.subject && (
            <tr>
              <th>Subject</th>
              <td>
                <strong>{m.subject}</strong>
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <p className={s.intro}>{QUOTE_WORDING.intro}</p>

      {m.sections.map((sec, i) => {
        const hasOther = sec.rows.some((r) => r.other);
        return (
          <section key={i} className={s.section}>
            <h3>
              {ROMAN[i] ?? i + 1}. {sec.title} {sec.titleZh && <span lang="zh">{sec.titleZh}</span>}
            </h3>
            <div className={s.scroll}>
              {m.kind === 'RATE_SHEET' ? (
                <table className={s.table}>
                  <thead>
                    <tr>
                      <th>No</th>
                      <th>Description</th>
                      <th>Cur.</th>
                      {sec.columns.map((c) => (
                        <th key={c.key} className={s.num}>
                          {c.label}
                        </th>
                      ))}
                      {hasOther && <th>Other rates</th>}
                      <th>Remark</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sec.rows.map((r, j) => (
                      <tr key={j}>
                        <td>{r.no}</td>
                        <td>
                          <Desc r={r} />
                        </td>
                        <td>{r.cells.ccy || 'USD'}</td>
                        {sec.columns.map((c) => (
                          <td key={c.key} className={s.num}>
                            {r.cells[c.key]}
                          </td>
                        ))}
                        {hasOther && (
                          <td className={s.other}>
                            {r.other.split(' · ').map((o, k) => (
                              <span key={k}>{o}</span>
                            ))}
                          </td>
                        )}
                        <td className={s.remark}>{r.remark}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className={s.table}>
                  <thead>
                    <tr>
                      <th>No</th>
                      <th>Description</th>
                      <th>Basis</th>
                      <th className={s.num}>Qty</th>
                      <th className={s.num}>Unit price</th>
                      <th className={s.num}>Amount (USD)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sec.rows.map((r, j) => (
                      <tr key={j} className={r.meta?.pass ? s.pass : undefined}>
                        <td>{r.no}</td>
                        <td>
                          <Desc r={r} />
                        </td>
                        <td>{r.meta?.basisLabel}</td>
                        <td className={s.num}>{qty(r.meta?.qty ?? null)}</td>
                        <td className={s.num}>
                          {r.meta?.tba ? (r.meta.rateText ?? 'TBA') : fmtMoney(r.meta?.unitPrice)}
                        </td>
                        <td className={s.num}>{r.meta?.tba ? 'TBA' : fmtMoney(r.meta?.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        );
      })}

      {m.kind === 'ESTIMATE' && m.totals && (
        <table className={s.totals}>
          <tbody>
            <tr>
              <th>Service charges</th>
              <td>{fmtMoney(m.totals.sub)}</td>
            </tr>
            {m.totals.discount > 0 && (
              <tr>
                <th>{m.discountLabel ?? 'Discount'}</th>
                <td>-{fmtMoney(m.totals.discount)}</td>
              </tr>
            )}
            {m.vatRate > 0 && (
              <tr>
                <th>VAT {Math.round(m.vatRate * 100)}%</th>
                <td>{fmtMoney(m.totals.vat)}</td>
              </tr>
            )}
            <tr>
              <th>Government and port charges (estimate)</th>
              <td>{fmtMoney(m.totals.pass)}</td>
            </tr>
            <tr className={s.grand}>
              <th>Estimated total (USD)</th>
              <td>{fmtMoney(m.totals.total)}</td>
            </tr>
          </tbody>
        </table>
      )}

      {m.terms.length > 0 && (
        <>
          <h3 className={s.termsHead}>{QUOTE_WORDING.subjectTo}</h3>
          <ol className={s.terms}>
            {m.terms.map((t, i) => (
              <li key={i}>
                {t.en} {t.zh && <span lang="zh">{t.zh}</span>}
              </li>
            ))}
          </ol>
        </>
      )}

      <footer className={s.foot}>
        {(m.paymentTermDays !== null || m.latePenaltyPctPerDay) && (
          <p>
            {m.paymentTermDays !== null &&
              `Payment credit term ${m.paymentTermDays} days after invoice issue date. `}
            {m.latePenaltyPctPerDay &&
              `Any late payment will be subject to a penalty of ${Number(m.latePenaltyPctPerDay).toFixed(2)}% on the total due amount per day.`}
          </p>
        )}
        <p>
          {m.untilFurtherNotice || !m.validTo
            ? `This quotation is valid from ${fmtDateFull(m.validFrom)} until further notice.`
            : `This quotation is valid from ${fmtDateFull(m.validFrom)} to ${fmtDateFull(m.validTo)}.`}
        </p>
        <p>{QUOTE_WORDING.extraCharge}</p>
        {m.notes && <p className={s.notes}>{m.notes}</p>}
        <div className={s.signoff}>
          <p className={s.sign}>
            Best regards,
            <br />
            <strong>{m.signedBy ?? from}</strong>
            {m.signedBy && (
              <>
                <br />
                {from}
              </>
            )}
          </p>
          <div className={s.seal}>
            COMPANY
            <br />
            SEAL &amp;
            <br />
            SIGNATURE
          </div>
        </div>
      </footer>
    </article>
  );
}
