import { Link } from 'react-router-dom';
import { HistoryItem } from '../api';
import { formatDate, formatMoney } from '../format';

export function TransactionList({ items }: { items: HistoryItem[] }) {
  if (items.length === 0) return <p className="muted">No transactions yet.</p>;
  return (
    <ul className="transactions">
      {items.map((item) => {
        const credit = item.direction === 'CREDIT';
        const failed = item.status === 'FAILED';
        return (
          <li key={item.reference}>
            <Link to={`/transactions/${item.reference}`}>
              <span>
                <strong>{credit ? `From ${item.sender.name}` : `To ${item.recipient.name}`}</strong>
                <small>{formatDate(item.createdAt)}</small>
              </span>
              <span className={`amount ${failed ? 'failed' : credit ? 'credit' : ''}`}>
                <strong>
                  {credit ? '+' : '−'}
                  {formatMoney(item.amount, item.currency)}
                </strong>
                {failed && <small>Failed</small>}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
