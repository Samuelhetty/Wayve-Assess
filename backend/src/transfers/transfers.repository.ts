import { Injectable } from '@nestjs/common';
import { ErrorCode } from '../common/errors';
import { DatabaseService, Queryable } from '../database/database.service';

export interface Transaction {
  id: string;
  reference: string;
  senderAccountId: string;
  recipientAccountId: string;
  amount: bigint;
  currency: string;
  status: 'SUCCESS' | 'FAILED';
  failureCode: ErrorCode | null;
  createdAt: Date;
}

export type NewTransaction = Omit<Transaction, 'id' | 'createdAt'>;

export interface TransactionView extends Transaction {
  senderName: string;
  senderAccountNumber: string;
  recipientName: string;
  recipientAccountNumber: string;
}

export interface FailedAttempt {
  userId: string;
  reference: string;
  senderAccountId: string;
  recipientAccountId: string;
  amount: bigint;
}

export interface IdempotencyRecord {
  requestHash: string;
  reference: string;
}

const COLUMNS = `t.id, t.reference, t.sender_account_id AS "senderAccountId",
  t.recipient_account_id AS "recipientAccountId", t.amount, t.currency, t.status,
  t.failure_code AS "failureCode", t.created_at AS "createdAt"`;

const VIEW = `SELECT ${COLUMNS},
    su.name AS "senderName", s.account_number AS "senderAccountNumber",
    ru.name AS "recipientName", r.account_number AS "recipientAccountNumber"
  FROM transactions t
  JOIN accounts s ON s.id = t.sender_account_id    JOIN users su ON su.id = s.user_id
  JOIN accounts r ON r.id = t.recipient_account_id JOIN users ru ON ru.id = r.user_id`;

@Injectable()
export class TransfersRepository {
  constructor(private readonly db: DatabaseService) {}

  async insert(client: Queryable, t: NewTransaction): Promise<void> {
    await client.query(
      `INSERT INTO transactions
         (reference, sender_account_id, recipient_account_id, amount, currency, status, failure_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [t.reference, t.senderAccountId, t.recipientAccountId, t.amount, t.currency, t.status, t.failureCode],
    );
  }

  /**
   * Records an attempt whose own transaction was rolled back. Does nothing if the reference already
   * exists: that means the original COMMIT went through after all and must stand. Also does nothing
   * unless both accounts exist and the sender belongs to the user.
   */
  async insertFailureIfAbsent(attempt: FailedAttempt): Promise<void> {
    await this.db.pool.query(
      `INSERT INTO transactions
         (reference, sender_account_id, recipient_account_id, amount, currency, status, failure_code)
       SELECT $1, s.id, r.id, $4, s.currency, 'FAILED', 'TRANSFER_FAILED'
         FROM accounts s, accounts r
        WHERE s.id = $2 AND s.user_id = $5 AND r.id = $3
       ON CONFLICT (reference) DO NOTHING`,
      [attempt.reference, attempt.senderAccountId, attempt.recipientAccountId, attempt.amount, attempt.userId],
    );
  }

  async findByReference(client: Queryable, reference: string): Promise<Transaction | undefined> {
    const { rows } = await client.query<Transaction>(
      `SELECT ${COLUMNS} FROM transactions t WHERE t.reference = $1`,
      [reference],
    );
    return rows[0];
  }

  /** The sender sees every attempt; the recipient only sees money that actually arrived. */
  async findVisible(reference: string, userId: string): Promise<TransactionView | undefined> {
    const { rows } = await this.db.pool.query<TransactionView>(
      `${VIEW} WHERE t.reference = $1 AND (s.user_id = $2 OR (r.user_id = $2 AND t.status = 'SUCCESS'))`,
      [reference, userId],
    );
    return rows[0];
  }

  async findPage(accountId: string, limit: number, offset: number) {
    const filter = `(t.sender_account_id = $1 OR (t.recipient_account_id = $1 AND t.status = 'SUCCESS'))`;
    const [page, count] = await Promise.all([
      this.db.pool.query<TransactionView>(
        `${VIEW} WHERE ${filter} ORDER BY t.created_at DESC, t.id DESC LIMIT $2 OFFSET $3`,
        [accountId, limit, offset],
      ),
      this.db.pool.query<{ total: bigint }>(`SELECT count(*) AS total FROM transactions t WHERE ${filter}`, [
        accountId,
      ]),
    ]);
    return { rows: page.rows, total: Number(count.rows[0].total) };
  }

  /**
   * Returns undefined when the key was claimed for this request, or the existing record when it
   * was already used. If another transaction holds the key uncommitted, the INSERT waits for it:
   * on its commit we see the record, on its rollback we claim the key.
   */
  async claimIdempotencyKey(
    client: Queryable,
    userId: string,
    key: string,
    requestHash: string,
    reference: string,
  ): Promise<IdempotencyRecord | undefined> {
    const claimed = await client.query(
      `INSERT INTO idempotency_keys (user_id, key, request_hash, transaction_reference)
       VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, key) DO NOTHING`,
      [userId, key, requestHash, reference],
    );
    if (claimed.rowCount === 1) return undefined;

    // A new statement under READ COMMITTED takes a new snapshot, so it sees the winner's row.
    const { rows } = await client.query<IdempotencyRecord>(
      `SELECT request_hash AS "requestHash", transaction_reference AS reference
         FROM idempotency_keys WHERE user_id = $1 AND key = $2`,
      [userId, key],
    );
    return rows[0];
  }
}
