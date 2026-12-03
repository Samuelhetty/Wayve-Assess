import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Account, api } from '../api';
import { ErrorNotice } from '../components/ErrorNotice';
import { TransactionList } from '../components/TransactionList';
import { formatDate, formatMoney } from '../format';
import { useAsync } from '../useAsync';

export function HomePage() {
  const { data: accounts, error, reload } = useAsync(api.accounts);
  if (error) return <ErrorNotice message={error} onRetry={reload} />;
  if (!accounts) return <p className="muted">Loading…</p>;
  if (accounts.length === 0) return <p className="muted">You have no accounts yet.</p>;
  return (
    <>
      <h1>Your accounts</h1>
      {accounts.map((account) => (
        <AccountOverview key={account.id} account={account} />
      ))}
    </>
  );
}

function AccountOverview({ account }: { account: Account }) {
  const load = useCallback(() => api.history(account.id, 1, 5), [account.id]);
  const { data: history, error, reload } = useAsync(load);
  return (
    <>
      <section className="card balance">
        <small>Available balance</small>
        <p className="figure">{formatMoney(account.balance, account.currency)}</p>
        <p>
          Account {account.accountNumber} · {account.currency} · Opened {formatDate(account.createdAt)}
        </p>
        <Link className="button" to={`/transfer?from=${account.id}`}>
          Send money
        </Link>
      </section>
      <section className="card">
        <div className="heading">
          <h2>Recent transactions</h2>
          <Link to={`/transactions?account=${account.id}`}>View all</Link>
        </div>
        {error && <ErrorNotice message={error} onRetry={reload} />}
        {history ? <TransactionList items={history.data} /> : !error && <p className="muted">Loading…</p>}
      </section>
    </>
  );
}
