import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Account, api } from '../api';
import { ErrorNotice } from '../components/ErrorNotice';
import { TransactionList } from '../components/TransactionList';
import { useAsync } from '../useAsync';

const PAGE_SIZE = 20;

export function HistoryPage() {
  const { data: accounts, error, reload } = useAsync(api.accounts);
  if (error) return <ErrorNotice message={error} onRetry={reload} />;
  if (!accounts) return <p className="muted">Loading…</p>;
  if (accounts.length === 0) return <p className="muted">You have no accounts yet.</p>;
  return <History accounts={accounts} />;
}

function History({ accounts }: { accounts: Account[] }) {
  const [params, setParams] = useSearchParams();
  const account = accounts.find((a) => a.id === params.get('account')) ?? accounts[0];
  const page = Math.max(1, Math.trunc(Number(params.get('page'))) || 1);
  const load = useCallback(() => api.history(account.id, page, PAGE_SIZE), [account.id, page]);
  const { data, error, reload } = useAsync(load);
  const goTo = (accountId: string, nextPage: number) => setParams({ account: accountId, page: String(nextPage) });

  return (
    <section className="card">
      <h1>Transaction history</h1>
      {accounts.length > 1 && (
        <label>
          Account
          <select value={account.id} onChange={(e) => goTo(e.target.value, 1)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.accountNumber} ({a.currency})
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <ErrorNotice message={error} onRetry={reload} />}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <>
          <TransactionList items={data.data} />
          {data.pagination.totalPages > 1 && (
            <div className="pager">
              <button
                type="button"
                className="secondary"
                disabled={page <= 1}
                onClick={() => goTo(account.id, page - 1)}
              >
                Previous
              </button>
              <span>
                Page {page} of {data.pagination.totalPages}
              </span>
              <button
                type="button"
                className="secondary"
                disabled={page >= data.pagination.totalPages}
                onClick={() => goTo(account.id, page + 1)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
