import { FormEvent, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Account, AccountHolder, api, ApiError } from '../api';
import { Details } from '../components/Details';
import { ErrorNotice } from '../components/ErrorNotice';
import { formatMoney, newIdempotencyKey, parseAmount } from '../format';
import { useAsync } from '../useAsync';

interface Draft {
  sender: Account;
  recipient: AccountHolder;
  amount: number;
  /** Created once per reviewed transfer and reused on every retry, so it can only be paid once. */
  idempotencyKey: string;
}

type Step =
  | { name: 'form' }
  | { name: 'review'; draft: Draft }
  | { name: 'success'; draft: Draft; reference: string }
  | { name: 'failure'; draft: Draft; message: string; reference?: string }
  | { name: 'unknown'; draft: Draft };

export function TransferPage() {
  const { data: accounts, error, reload } = useAsync(api.accounts);
  if (error) return <ErrorNotice message={error} onRetry={reload} />;
  if (!accounts) return <p className="muted">Loading…</p>;
  if (accounts.length === 0) return <p className="muted">You have no account to send from.</p>;
  return <TransferFlow accounts={accounts} onDone={reload} />;
}

function TransferFlow({ accounts, onDone }: { accounts: Account[]; onDone: () => void }) {
  const [params] = useSearchParams();
  const [step, setStep] = useState<Step>({ name: 'form' });
  const [senderId, setSenderId] = useState(
    () => accounts.find((a) => a.id === params.get('from'))?.id ?? accounts[0].id,
  );
  const [accountNumber, setAccountNumber] = useState('');
  const [amountText, setAmountText] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false); // state updates are too late to stop a double click

  const sender = accounts.find((a) => a.id === senderId) ?? accounts[0];

  async function review(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    const amount = parseAmount(amountText);
    if (!/^\d{10}$/.test(accountNumber)) return setError('Enter a 10-digit account number.');
    if (accountNumber === sender.accountNumber) return setError('You cannot send money to the same account.');
    if (amount === null) return setError('Enter an amount greater than zero, with at most 2 decimal places.');
    if (amount > sender.balance) return setError('Insufficient account balance.');

    setBusy(true);
    try {
      const recipient = await api.lookup(accountNumber);
      if (recipient.currency !== sender.currency) {
        return setError(`That account holds ${recipient.currency}; you can only send ${sender.currency}.`);
      }
      setStep({ name: 'review', draft: { sender, recipient, amount, idempotencyKey: newIdempotencyKey() } });
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(draft: Draft) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const result = await api.transfer(
        { senderAccountId: draft.sender.id, recipientAccountId: draft.recipient.accountId, amount: draft.amount },
        draft.idempotencyKey,
      );
      setStep({ name: 'success', draft, reference: result.reference });
    } catch (reason) {
      const failure = reason as ApiError;
      // Without a definite answer the money may have moved: offer a retry with the same key only.
      const settled = (failure.status >= 400 && failure.status < 500 && failure.status !== 429) || failure.reference;
      if (settled) setStep({ name: 'failure', draft, message: failure.message, reference: failure.reference });
      else setStep({ name: 'unknown', draft });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (step.name === 'form') {
    return (
      <form className="card" onSubmit={review} noValidate>
        <h1>Send money</h1>
        {error && <ErrorNotice message={error} />}
        {accounts.length > 1 && (
          <label>
            From
            <select value={sender.id} onChange={(e) => setSenderId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.accountNumber} ({formatMoney(a.balance, a.currency)})
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="muted">Available: {formatMoney(sender.balance, sender.currency)}</p>
        <label>
          Recipient account number
          <input
            name="accountNumber"
            inputMode="numeric"
            maxLength={10}
            autoComplete="off"
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        <label>
          Amount ({sender.currency})
          <input
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
          />
        </label>
        <button disabled={busy}>{busy ? 'Checking…' : 'Continue'}</button>
      </form>
    );
  }

  const { draft } = step;
  const amount = formatMoney(draft.amount, draft.sender.currency);

  if (step.name === 'review') {
    return (
      <section className="card">
        <h1>Review transfer</h1>
        <p className="figure">{amount}</p>
        <Details
          rows={[
            ['To', draft.recipient.accountName],
            ['Account number', draft.recipient.accountNumber],
            ['From', draft.sender.accountNumber],
            ['Fee', formatMoney(0, draft.sender.currency)],
          ]}
        />
        <div className="actions">
          <button type="button" disabled={busy} onClick={() => confirm(draft)}>
            {busy ? 'Sending…' : `Confirm and send ${amount}`}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => setStep({ name: 'form' })}>
            Edit
          </button>
        </div>
      </section>
    );
  }

  if (step.name === 'unknown') {
    return (
      <section className="card" role="alert">
        <h1>We could not confirm this transfer</h1>
        <p>
          No clear answer came back for {amount} to {draft.recipient.accountName}. Checking again is safe: you will not
          be charged twice.
        </p>
        <div className="actions">
          <button type="button" disabled={busy} onClick={() => confirm(draft)}>
            {busy ? 'Checking…' : 'Check again'}
          </button>
          <Link to={`/transactions?account=${draft.sender.id}`}>View history</Link>
        </div>
      </section>
    );
  }

  // onDone reloads the accounts, which remounts this flow with a fresh balance and an empty form.
  return (
    <section className="card" role="status">
      {step.name === 'success' ? (
        <>
          <span className="badge success">SUCCESS</span>
          <h1>Transfer successful</h1>
          <p>
            You sent {amount} to {draft.recipient.accountName}.
          </p>
          <p>
            Reference: <Link to={`/transactions/${step.reference}`}>{step.reference}</Link>
          </p>
        </>
      ) : (
        <>
          <span className="badge failed">FAILED</span>
          <h1>Transfer failed</h1>
          <ErrorNotice message={step.message} />
          <p>No money left your account.</p>
          {step.reference && <p>Reference: {step.reference}</p>}
        </>
      )}
      <div className="actions">
        <button type="button" onClick={onDone}>
          Make another transfer
        </button>
        <Link to="/">Go home</Link>
      </div>
    </section>
  );
}
