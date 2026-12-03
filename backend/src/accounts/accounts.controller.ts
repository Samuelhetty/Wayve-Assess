import { Controller, Get, Param, Query } from '@nestjs/common';
import { Matches } from 'class-validator';
import { CurrentUserId } from '../auth/auth.guard';
import { AccountsService } from './accounts.service';

export class LookupQuery {
  @Matches(/^[0-9]{10}$/, { message: 'accountNumber must be exactly 10 digits' })
  accountNumber: string;
}

@Controller('accounts')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  async list(@CurrentUserId() userId: string) {
    return { data: await this.accounts.list(userId) };
  }

  /** Name enquiry: lets the sender confirm who they are paying. Never exposes a balance. */
  @Get('lookup')
  lookup(@Query() query: LookupQuery) {
    return this.accounts.lookup(query.accountNumber);
  }

  @Get(':accountId/balance')
  balance(@Param('accountId') accountId: string, @CurrentUserId() userId: string) {
    return this.accounts.balance(accountId, userId);
  }
}
