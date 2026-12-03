import { Injectable } from '@nestjs/common';
import { accountNotFound } from '../common/errors';
import { toMajor } from '../common/money';
import { normalizeUuid } from '../common/uuid';
import { Account, AccountHolder, AccountsRepository } from './accounts.repository';

@Injectable()
export class AccountsService {
  constructor(private readonly accounts: AccountsRepository) {}

  async list(userId: string) {
    const accounts = await this.accounts.findByUser(userId);
    return accounts.map((account) => ({
      id: account.id,
      accountNumber: account.accountNumber,
      balance: toMajor(account.balance),
      currency: account.currency,
      createdAt: account.createdAt.toISOString(),
    }));
  }

  async balance(accountId: string, userId: string) {
    const account = await this.getOwned(accountId, userId);
    return {
      accountId: account.id,
      accountNumber: account.accountNumber,
      balance: toMajor(account.balance),
      currency: account.currency,
    };
  }

  async lookup(accountNumber: string): Promise<AccountHolder> {
    const holder = await this.accounts.findHolder(accountNumber);
    if (!holder) throw accountNotFound('No account found with that account number');
    return holder;
  }

  /** Someone else's account looks exactly like a missing one, so ids cannot be probed. */
  async getOwned(accountId: string, userId: string): Promise<Account> {
    const id = normalizeUuid(accountId);
    const account = id ? await this.accounts.findOwned(id, userId) : undefined;
    if (!account) throw accountNotFound();
    return account;
  }
}
