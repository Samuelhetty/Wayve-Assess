import { useCallback } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { Details } from '../components/Details';
import { ErrorNotice } from '../components/ErrorNotice';
import { failureReason, formatDate, formatMoney } from '../format';
import { useAsync } from '../useAsync';

export function TransactionPage() {
  const { reference = '' } = useParams();
  const load = useCallback(() => api.transaction(reference), [reference]);
  const { data: t, error, reload } = useAsync(load);

  return (
    <section className="card">
      <h1>Transaction details</h1>
      {error && <ErrorNotice message={error} onRetry={reload} />}
      {!t && !error && <p className="muted">Loading…</p>}
      {t && (
        <>
          <p className="figure">{formatMoney(t.amount, t.currency)}</p>
          <Details
            rows={[
              ['Status', <span className={`badge ${t.status.toLowerCase()}`}>{t.status}</span>],
              ...(t.failureCode ? [['Reason', failureReason(t.failureCode)] as [string, string]] : []),
              ['Reference', t.reference],
              ['From', `${t.sender.name} · ${t.sender.accountNumber}`],
              ['To', `${t.recipient.name} · ${t.recipient.accountNumber}`],
              ['Currency', t.currency],
              ['Date', formatDate(t.createdAt)],
            ]}
          />
        </>
      )}
      <p>
        <Link to="/transactions">Back to history</Link>
      </p>
    </section>
  );
}
