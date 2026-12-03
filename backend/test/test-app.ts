import 'dotenv/config';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { migrate } from '../src/database/migrate';

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://wayve:wayve_local_only@localhost:5433/wayve_test';

export interface TestAccount {
  id: string;
  userId: string;
  accountNumber: string;
  token: string;
}

async function ensureTestDatabase(): Promise<void> {
  const url = new URL(TEST_URL);
  const name = url.pathname.slice(1);
  // The tests truncate every table, so refuse anything that is not clearly a test database.
  if (!/^[a-z0-9_]+_test$/.test(name)) throw new Error('TEST_DATABASE_URL must name a database ending in "_test"');
  url.pathname = '/postgres';
  const admin = new Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (existing.rowCount === 0) await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  await migrate(TEST_URL);
}

/** The real application against a real PostgreSQL database. */
export async function createTestApp() {
  await ensureTestDatabase();
  process.env.DATABASE_URL = TEST_URL;
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-test';
  process.env.RATE_LIMIT_PER_MINUTE = '100000';
  process.env.LOGIN_RATE_LIMIT_PER_MINUTE = '3';

  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = module.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const { pool } = app.get(DatabaseService);
  const jwt = app.get(JwtService);

  return {
    app,
    pool,
    url: await app.getUrl(),
    reset: () =>
      pool.query('TRUNCATE idempotency_keys, transactions, accounts, user_credentials, users CASCADE'),
    async account(balance: number, currency = 'NGN'): Promise<TestAccount> {
      const user = await pool.query("INSERT INTO users (name, email) VALUES ('Test User', $1) RETURNING id", [
        `${randomUUID()}@example.com`,
      ]);
      const userId: string = user.rows[0].id;
      const accountNumber = String(Math.floor(Math.random() * 1e10)).padStart(10, '0');
      const account = await pool.query(
        'INSERT INTO accounts (user_id, account_number, balance, currency) VALUES ($1, $2, $3, $4) RETURNING id',
        [userId, accountNumber, balance * 100, currency],
      );
      return { id: account.rows[0].id, userId, accountNumber, token: await jwt.signAsync({ sub: userId }) };
    },
    /** In major units, read straight from the database. */
    async balance(account: TestAccount): Promise<number> {
      const { rows } = await pool.query('SELECT balance FROM accounts WHERE id = $1', [account.id]);
      return Number(rows[0].balance) / 100;
    },
    async transactions() {
      const { rows } = await pool.query('SELECT * FROM transactions ORDER BY created_at');
      return rows;
    },
  };
}
