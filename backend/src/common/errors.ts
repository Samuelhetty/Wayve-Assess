import { HttpException } from '@nestjs/common';

export type ErrorCode =
  | 'INVALID_REQUEST'
  | 'UNAUTHORIZED'
  | 'ACCOUNT_NOT_FOUND'
  | 'TRANSACTION_NOT_FOUND'
  | 'NOT_FOUND'
  | 'INSUFFICIENT_FUNDS'
  | 'CURRENCY_MISMATCH'
  | 'DUPLICATE_REQUEST'
  | 'TRANSFER_FAILED'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

/** An expected failure with a stable code. `reference` is set once a transfer was attempted. */
export class AppError extends HttpException {
  constructor(
    status: number,
    readonly code: ErrorCode,
    message: string,
    readonly reference?: string,
  ) {
    super(message, status);
  }
}

export const invalidRequest = (message: string, reference?: string) =>
  new AppError(400, 'INVALID_REQUEST', message, reference);
export const unauthorized = (message = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', message);
export const accountNotFound = (message = 'Account not found', reference?: string) =>
  new AppError(404, 'ACCOUNT_NOT_FOUND', message, reference);
