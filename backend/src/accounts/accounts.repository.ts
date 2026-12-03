import { Injectable } from '@nestjs/common';
import { DatabaseService, Queryable } from '../database/database.service';

export interface Account {
  id: string;
  userId: string;
  accountNumber: string;
  balance: bigint;
  currency: string;
  createdAt: Date;
}

export interface AccountHolder {
  accountId: string;
  accountNumber: string;
  accountName: string;
  currency: string;
}

const COLUMNS = `id, user_id AS "userId", account_number AS "accountNumber", balance, currency,
                 created_at AS "createdAt"`;

@Injectable()
export class AccountsRepository {
  constructor(private readonly db: DatabaseService) {}

  async findByUser(userId: string): Promise<Account[]> {
    const { rows } = await this.db.pool.query<Account>(
      `SELECT ${COLUMNS} FROM accounts WHERE user_id = $1 ORDER BY created_at, id`,
      [userId],
    );
    return rows;
  }

  async findOwned(accountId: string, userId: string): Promise<Account | undefined> {
    const { rows } = await this.db.pool.query<Account>(
      `SELECT ${COLUMNS} FROM accounts WHERE id = $1 AND user_id = $2`,
      [accountId, userId],
    );
    return rows[0];
  }

  async findHolder(accountNumber: string): Promise<AccountHolder | undefined> {
    const { rows } = await this.db.pool.query<AccountHolder>(
      `SELECT a.id AS "accountId", a.account_number AS "accountNumber", u.name AS "accountName", a.currency
         FROM accounts a JOIN users u ON u.id = a.user_id
        WHERE a.account_number = $1`,
      [accountNumber],
    );
    return rows[0];
  }

  /**
   * Locks the rows until the surrounding transaction ends. Always in id order: if A->B and
   * B->A run together, both want the same row first, so neither can wait on the other in a cycle.
   */
  async lockForTransfer(client: Queryable, ids: string[]): Promise<Account[]> {
    const { rows } = await client.query<Account>(
      `SELECT ${COLUMNS} FROM accounts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    return rows;
  }

  /** Returns false when funds are insufficient. The guard repeats the caller's check in SQL. */
  async debit(client: Queryable, accountId: string, amount: bigint): Promise<boolean> {
    const result = await client.query(
      'UPDATE accounts SET balance = balance - $1 WHERE id = $2 AND balance >= $1',
      [amount, accountId],
    );
    return result.rowCount === 1;
  }

  async credit(client: Queryable, accountId: string, amount: bigint): Promise<boolean> {
    const result = await client.query('UPDATE accounts SET balance = balance + $1 WHERE id = $2', [
      amount,
      accountId,
    ]);
    return result.rowCount === 1;
  }
}
