-- All money columns are BIGINT counts of the currency's minor unit (kobo, cents).
-- Integers are exact: no floating point, and no silent rounding of extra decimals.

CREATE TABLE users (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  email      TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Emails are case-insensitive identifiers.
CREATE UNIQUE INDEX users_email_unique ON users (lower(email));

-- Kept apart from users so that profile queries can never return a password hash.
CREATE TABLE user_credentials (
  user_id       UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL
);

CREATE TABLE accounts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users (id),
  account_number TEXT NOT NULL UNIQUE CHECK (account_number ~ '^[0-9]{10}$'),
  -- Last line of defence against overdrafts, whatever the application does.
  -- The upper bound keeps every balance exactly representable as a JSON number.
  balance        BIGINT NOT NULL DEFAULT 0
                 CONSTRAINT accounts_balance_range CHECK (balance BETWEEN 0 AND 100000000000000),
  currency       CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX accounts_user_id_idx ON accounts (user_id);

CREATE TABLE transactions (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference            TEXT NOT NULL UNIQUE,
  sender_account_id    UUID NOT NULL REFERENCES accounts (id),
  recipient_account_id UUID NOT NULL REFERENCES accounts (id),
  amount               BIGINT NOT NULL CHECK (amount > 0),
  currency             CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status               TEXT NOT NULL CHECK (status IN ('SUCCESS', 'FAILED')),
  failure_code         TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT transactions_distinct_accounts CHECK (sender_account_id <> recipient_account_id),
  CONSTRAINT transactions_failure_code_matches_status
    CHECK ((status = 'FAILED') = (failure_code IS NOT NULL))
);
-- One index per side of the transfer, both matching the history sort order.
CREATE INDEX transactions_sender_history_idx
  ON transactions (sender_account_id, created_at DESC, id DESC);
CREATE INDEX transactions_recipient_history_idx
  ON transactions (recipient_account_id, created_at DESC, id DESC);

-- The transaction log is append-only.
CREATE FUNCTION reject_transaction_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'transactions are immutable';
END $$;
CREATE TRIGGER transactions_immutable
  BEFORE UPDATE OR DELETE ON transactions
  FOR EACH ROW EXECUTE FUNCTION reject_transaction_change();

-- A key is claimed by INSERT in the same database transaction as the transfer.
-- The primary key makes a concurrent duplicate wait for the first to finish.
-- The foreign key is deferred because the key is claimed before the transaction row exists.
CREATE TABLE idempotency_keys (
  user_id               UUID NOT NULL REFERENCES users (id),
  key                   TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 255),
  request_hash          TEXT NOT NULL,
  transaction_reference TEXT NOT NULL
    REFERENCES transactions (reference) DEFERRABLE INITIALLY DEFERRED,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
