import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { ulid } from 'ulid';
import { AccountsRepository } from '../accounts/accounts.repository';
import { AccountsService } from '../accounts/accounts.service';
import { accountNotFound, AppError, ErrorCode, invalidRequest } from '../common/errors';
import { MAX_MINOR, toMajor, toMinor } from '../common/money';
import { normalizeUuid } from '../common/uuid';
import { DatabaseService, Queryable } from '../database/database.service';
import { CreateTransferDto } from './transfers.dto';
import { NewTransaction, Transaction, TransactionView, TransfersRepository } from './transfers.repository';

interface TransferCommand {
  userId: string;
  reference: string;
  senderAccountId: string;
  recipientAccountId: string;
  amount: bigint;
  idempotencyKey?: string;
}

type Outcome = Pick<Transaction, 'reference' | 'status' | 'failureCode'>;

const FAILURE_MESSAGES: Partial<Record<ErrorCode, string>> = {
  INSUFFICIENT_FUNDS: 'Insufficient account balance',
  CURRENCY_MISMATCH: 'Sender and recipient accounts have different currencies',
};

@Injectable()
export class TransfersService {
  private readonly logger = new Logger(TransfersService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly accounts: AccountsRepository,
    private readonly accountsService: AccountsService,
    private readonly transfers: TransfersRepository,
  ) {}

  async create(userId: string, dto: CreateTransferDto, idempotencyKey?: string) {
    const command = this.toCommand(userId, dto, idempotencyKey);
    const { outcome, replayed } = await this.execute(command);
    const error =
      outcome.status === 'FAILED'
        ? this.toError(outcome.reference, outcome.failureCode ?? 'TRANSFER_FAILED')
        : undefined;
    return { replayed, error, body: { success: true, reference: outcome.reference, status: outcome.status } };
  }

  async get(reference: string, userId: string) {
    const transaction = await this.transfers.findVisible(reference, userId);
    if (!transaction) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found');
    return this.present(transaction);
  }

  async history(accountId: string, userId: string, page: number, limit: number) {
    const account = await this.accountsService.getOwned(accountId, userId);
    const { rows, total } = await this.transfers.findPage(account.id, limit, (page - 1) * limit);
    return {
      data: rows.map((row) => ({
        ...this.present(row),
        direction: row.senderAccountId === account.id ? 'DEBIT' : 'CREDIT',
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  private toCommand(userId: string, dto: CreateTransferDto, idempotencyKey?: string): TransferCommand {
    const reference = `TRX-${ulid()}`;
    if (dto.amount <= 0) throw invalidRequest('amount must be greater than zero', reference);
    const amount = toMinor(dto.amount);
    if (amount === null) throw invalidRequest('amount must be a plain number with at most 2 decimal places', reference);
    if (amount > MAX_MINOR) throw invalidRequest('amount exceeds the maximum allowed', reference);
    if (idempotencyKey !== undefined && !/^[\x21-\x7e]{1,255}$/.test(idempotencyKey)) {
      throw invalidRequest('Idempotency-Key must be 1 to 255 printable characters without spaces', reference);
    }
    if (dto.senderAccountId.trim().toLowerCase() === dto.recipientAccountId.trim().toLowerCase()) {
      throw invalidRequest('Sender and recipient accounts must be different', reference);
    }

    const senderAccountId = normalizeUuid(dto.senderAccountId);
    const recipientAccountId = normalizeUuid(dto.recipientAccountId);
    if (!senderAccountId) throw accountNotFound('Sender account not found', reference);
    if (!recipientAccountId) throw accountNotFound('Recipient account not found', reference);
    return { userId, reference, senderAccountId, recipientAccountId, amount, idempotencyKey };
  }

  private async execute(command: TransferCommand): Promise<{ outcome: Outcome; replayed: boolean }> {
    try {
      return await this.db.transaction((client) => this.runInTransaction(client, command));
    } catch (error) {
      // Expected rejections have been rolled back; there is nothing to record.
      if (error instanceof AppError) throw error;
      return { outcome: await this.recoverFromUnexpected(command, error), replayed: false };
    }
  }

  /**
   * BEGIN has been issued. Claiming the key, both balance changes and the transaction record
   * commit together or not at all.
   */
  private async runInTransaction(
    client: Queryable,
    command: TransferCommand,
  ): Promise<{ outcome: Outcome; replayed: boolean }> {
    const { userId, reference, senderAccountId, recipientAccountId, amount, idempotencyKey } = command;

    if (idempotencyKey !== undefined) {
      const hash = requestHash(command);
      const existing = await this.transfers.claimIdempotencyKey(client, userId, idempotencyKey, hash, reference);
      if (existing) {
        if (existing.requestHash !== hash) {
          throw new AppError(409, 'DUPLICATE_REQUEST', 'Idempotency-Key was already used for a different transfer');
        }
        const original = await this.transfers.findByReference(client, existing.reference);
        if (!original) throw new Error(`Missing transaction ${existing.reference}`);
        return { outcome: original, replayed: true };
      }
    }

    const locked = await this.accounts.lockForTransfer(client, [senderAccountId, recipientAccountId]);
    const sender = locked.find((account) => account.id === senderAccountId && account.userId === userId);
    const recipient = locked.find((account) => account.id === recipientAccountId);
    if (!sender) throw accountNotFound('Sender account not found', reference);
    if (!recipient) throw accountNotFound('Recipient account not found', reference);

    const record = async (failureCode: ErrorCode | null) => {
      const transaction: NewTransaction = {
        reference,
        senderAccountId,
        recipientAccountId,
        amount,
        currency: sender.currency,
        status: failureCode ? 'FAILED' : 'SUCCESS',
        failureCode,
      };
      await this.transfers.insert(client, transaction);
      return { outcome: transaction, replayed: false };
    };

    // Business failures commit a FAILED record (and the key) without touching any balance.
    if (sender.currency !== recipient.currency) return record('CURRENCY_MISMATCH');
    if (sender.balance < amount) return record('INSUFFICIENT_FUNDS');

    if (!(await this.accounts.debit(client, sender.id, amount))) throw new Error('Debit affected no row');
    if (!(await this.accounts.credit(client, recipient.id, amount))) throw new Error('Credit affected no row');
    return record(null);
  }

  /**
   * An infrastructure error rolled the transfer back, or lost the connection during COMMIT so that
   * the outcome is unknown. Recording the failure under the same unique reference settles it:
   * if the commit did succeed, the insert is a no-op and the real result is returned.
   */
  private async recoverFromUnexpected(command: TransferCommand, cause: unknown): Promise<Outcome> {
    const { reference } = command;
    this.logger.error(`Transfer ${reference} failed`, cause instanceof Error ? cause.stack : String(cause));
    let recorded: Transaction | undefined;
    try {
      await this.transfers.insertFailureIfAbsent(command);
      recorded = await this.transfers.findByReference(this.db.pool, reference);
    } catch (error) {
      this.logger.error(`Could not record failure of ${reference}: ${String(error)}`);
      throw new AppError(
        503,
        'TRANSFER_FAILED',
        'The transfer could not be confirmed. Retry with the same Idempotency-Key.',
      );
    }
    if (recorded && recorded.failureCode !== 'TRANSFER_FAILED') return recorded;
    throw this.toError(reference, 'TRANSFER_FAILED');
  }

  private toError(reference: string, code: ErrorCode): AppError {
    const message = FAILURE_MESSAGES[code] ?? 'The transfer could not be completed and no money was moved';
    return new AppError(code === 'TRANSFER_FAILED' ? 500 : 422, code, message, reference);
  }

  private present(t: TransactionView) {
    return {
      reference: t.reference,
      senderAccountId: t.senderAccountId,
      recipientAccountId: t.recipientAccountId,
      amount: toMajor(t.amount),
      currency: t.currency,
      status: t.status,
      createdAt: t.createdAt.toISOString(),
      ...(t.failureCode && { failureCode: t.failureCode }),
      sender: { name: t.senderName, accountNumber: t.senderAccountNumber },
      recipient: { name: t.recipientName, accountNumber: t.recipientAccountNumber },
    };
  }
}

/** Identifies "the same transfer", so that a key reused for a different one is detected. */
function requestHash(command: TransferCommand): string {
  return createHash('sha256')
    .update([command.senderAccountId, command.recipientAccountId, command.amount].join('|'))
    .digest('hex');
}
