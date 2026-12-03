import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Response } from 'express';
import { AppError, ErrorCode } from './errors';

const CODE_BY_STATUS: Record<number, ErrorCode> = {
  401: 'UNAUTHORIZED',
  404: 'NOT_FOUND',
  429: 'RATE_LIMITED',
};

/** Turns every error into { success: false, error: { code, message } } without leaking internals. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof AppError) {
      res.status(exception.getStatus()).json({
        success: false,
        ...(exception.reference && { reference: exception.reference, status: 'FAILED' }),
        error: { code: exception.code, message: exception.message },
      });
      return;
    }

    const status = clientErrorStatus(exception);
    if (status) {
      const message = status === 429 ? 'Too many requests, please try again later' : (exception as Error).message;
      res.status(status).json({
        success: false,
        error: { code: CODE_BY_STATUS[status] ?? 'INVALID_REQUEST', message },
      });
      return;
    }

    this.logger.error('Unhandled error', exception instanceof Error ? exception.stack : String(exception));
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
  }
}

/** Covers Nest exceptions and the plain errors thrown by the body parser (e.g. 413). */
function clientErrorStatus(exception: unknown): number | undefined {
  const status =
    exception instanceof HttpException ? exception.getStatus() : (exception as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}
