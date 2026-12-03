import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from './auth/auth.guard';
import { DatabaseService } from './database/database.service';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DatabaseService) {}

  @Public()
  @SkipThrottle()
  @Get()
  async check() {
    await this.db.pool.query('SELECT 1');
    return { status: 'ok' };
  }
}
