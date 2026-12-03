import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';
import { hashPassword } from '../auth/password';
import { toMinor } from '../common/money';

interface SeedFile {
  password: string;
  customers: {
    name: string;
    email: string;
    accounts: { accountNumber: string; currency: string; balance: number }[];
  }[];
}

/** Loads demo customers. Safe to re-run: existing customers and balances are left alone. */
async function seed(databaseUrl: string): Promise<void> {
  const data: SeedFile = JSON.parse(readFileSync(join(__dirname, '..', '..', 'seeds', 'demo.json'), 'utf8'));
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    for (const customer of data.customers) {
      const inserted = await client.query<{ id: string }>(
        'INSERT INTO users (name, email) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id',
        [customer.name, customer.email],
      );
      if (inserted.rowCount === 0) continue;
      const userId = inserted.rows[0].id;
      await client.query('INSERT INTO user_credentials (user_id, password_hash) VALUES ($1, $2)', [
        userId,
        await hashPassword(data.password),
      ]);
      for (const account of customer.accounts) {
        const balance = toMinor(account.balance);
        if (balance === null) throw new Error(`Invalid seed balance for ${account.accountNumber}`);
        await client.query(
          'INSERT INTO accounts (user_id, account_number, currency, balance) VALUES ($1, $2, $3, $4)',
          [userId, account.accountNumber, account.currency, balance],
        );
      }
      console.log(`Seeded ${customer.email}`);
    }
    await client.query('COMMIT');
  } finally {
    await client.end(); // an uncommitted transaction is rolled back here
  }
}

if (process.env.NODE_ENV === 'production') throw new Error('Refusing to load demo data in production');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
seed(process.env.DATABASE_URL).catch((error) => {
  console.error('Seeding failed:', error);
  process.exit(1);
});
