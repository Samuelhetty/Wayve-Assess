import { Body, Controller, Get, Headers, Param, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { CurrentUserId } from '../auth/auth.guard';
import { CreateTransferDto, PageQuery } from './transfers.dto';
import { TransfersService } from './transfers.service';

@Controller()
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Post('transfers')
  async create(
    @CurrentUserId() userId: string,
    @Body() dto: CreateTransferDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { replayed, error, body } = await this.transfers.create(userId, dto, idempotencyKey);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    if (error) throw error;
    return body;
  }

  @Get('transfers/:reference')
  get(@Param('reference') reference: string, @CurrentUserId() userId: string) {
    return this.transfers.get(reference, userId);
  }

  @Get('accounts/:accountId/transactions')
  history(@Param('accountId') accountId: string, @Query() query: PageQuery, @CurrentUserId() userId: string) {
    return this.transfers.history(accountId, userId, query.page, query.limit);
  }
}
