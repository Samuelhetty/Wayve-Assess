import { randomUUID } from 'crypto';
import request from 'supertest';
import { DatabaseService } from '../src/database/database.service';
import { createTestApp, TestAccount } from './test-app';

let t: Awaited<ReturnType<typeof createTestApp>>;
let a: TestAccount;
let b: TestAccount;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t?.app.close());
beforeEach(async () => {
  await t.reset();
  a = await t.account(100_000);
  b = await t.account(50_000);
});

function post(body: object, token: string, key?: string) {
  const req = request(t.url).post('/transfers').set('Authorization', `Bearer ${token}`);
  return (key === undefined ? req : req.set('Idempotency-Key', key)).send(body);
}
const send = (from: TestAccount, to: TestAccount, amount: unknown, key?: string) =>
  post({ senderAccountId: from.id, recipientAccountId: to.id, amount }, from.token, key);
const get = (path: string, token: string) => request(t.url).get(path).set('Authorization', `Bearer ${token}`);

async function expectUnchanged() {
  expect(await t.balance(a)).toBe(100_000);
  expect(await t.balance(b)).toBe(50_000);
}

describe('successful transfer', () => {
  it('moves the money, records it and returns the reference', async () => {
    const res = await send(a, b, 20_000);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      success: true,
      reference: expect.stringMatching(/^TRX-[0-9A-Z]{26}$/),
      status: 'SUCCESS',
    });
    expect(await t.balance(a)).toBe(80_000);
    expect(await t.balance(b)).toBe(70_000);

    const found = await get(`/transfers/${res.body.reference}`, a.token);
    expect(found.status).toBe(200);
    expect(found.body).toMatchObject({
      reference: res.body.reference,
      senderAccountId: a.id,
      recipientAccountId: b.id,
      amount: 20_000,
      currency: 'NGN',
      status: 'SUCCESS',
    });
  });

  it('handles kobo exactly and allows the full balance to be sent', async () => {
    expect((await send(a, b, 0.29)).status).toBe(201);
    expect(await t.balance(a)).toBe(99_999.71);
    expect((await send(a, b, 99_999.71)).status).toBe(201);
    expect(await t.balance(a)).toBe(0);
    expect(await t.balance(b)).toBe(150_000);
  });
});

describe('validation', () => {
  it.each(['senderAccountId', 'recipientAccountId', 'amount'])('rejects a missing %s', async (field) => {
    const body: Record<string, unknown> = { senderAccountId: a.id, recipientAccountId: b.id, amount: 10 };
    delete body[field];
    const res = await post(body, a.token);
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('INVALID_REQUEST');
    expect(res.body.error.message).toContain(field);
  });

  it.each([0, -5, 1.234, '100', true, null, 1e15, 1e300])('rejects amount %p', async (amount) => {
    const res = await send(a, b, amount);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_REQUEST');
    await expectUnchanged();
  });

  it('rejects malformed JSON, an empty body and an oversized body with structured errors', async () => {
    const raw = (body: string) =>
      request(t.url).post('/transfers').set('Authorization', `Bearer ${a.token}`).type('json').send(body);
    for (const [body, status] of [
      ['{', 400],
      ['', 400],
      [`{"x":"${'x'.repeat(20_000)}"}`, 413],
    ] as const) {
      const res = await raw(body);
      expect(res.status).toBe(status);
      expect(res.body.error.code).toBe('INVALID_REQUEST');
    }
  });

  it('rejects the same sender and recipient, whatever the letter case', async () => {
    for (const recipientAccountId of [a.id, a.id.toUpperCase()]) {
      const res = await post({ senderAccountId: a.id, recipientAccountId, amount: 10 }, a.token);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_REQUEST');
    }
    await expectUnchanged();
  });

  it.each([randomUUID(), 'acc-404'])('rejects non-existent account %p on either side', async (missing) => {
    for (const ids of [
      { senderAccountId: missing, recipientAccountId: b.id },
      { senderAccountId: a.id, recipientAccountId: missing },
    ]) {
      const res = await post({ ...ids, amount: 10 }, a.token);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('ACCOUNT_NOT_FOUND');
    }
    await expectUnchanged();
  });

  it('rejects insufficient funds and records the failed attempt', async () => {
    const res = await send(a, b, 100_000.01);
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'INSUFFICIENT_FUNDS', message: 'Insufficient account balance' },
    });
    await expectUnchanged();
    expect((await get(`/transfers/${res.body.reference}`, a.token)).body).toMatchObject({
      status: 'FAILED',
      failureCode: 'INSUFFICIENT_FUNDS',
    });
  });

  it('rejects different currencies', async () => {
    const usd = await t.account(10, 'USD');
    const res = await send(a, usd, 10);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CURRENCY_MISMATCH');
    expect(await t.balance(usd)).toBe(10);
    await expectUnchanged();
  });
});

describe('atomicity', () => {
  /** Makes PostgreSQL itself fail at a chosen step, for real. */
  async function withFailure(event: string, work: () => Promise<void>) {
    const table = event.includes('transactions') ? 'transactions' : 'accounts';
    await t.pool.query(`CREATE OR REPLACE FUNCTION test_fail() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$`);
    await t.pool.query(`CREATE TRIGGER test_fail ${event} EXECUTE FUNCTION test_fail()`);
    try {
      await work();
    } finally {
      await t.pool.query(`DROP TRIGGER test_fail ON ${table}`);
    }
  }

  const steps = {
    'the recipient credit': 'BEFORE UPDATE ON accounts FOR EACH ROW WHEN (NEW.balance > OLD.balance)',
    'the transaction insert': "BEFORE INSERT ON transactions FOR EACH ROW WHEN (NEW.status = 'SUCCESS')",
  };

  it.each(Object.entries(steps))('rolls everything back when %s fails', async (_, event) => {
    const key = randomUUID();
    await withFailure(event, async () => {
      const res = await send(a, b, 20_000, key);
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('TRANSFER_FAILED');
      expect(JSON.stringify(res.body)).not.toContain('injected');
      await expectUnchanged();
      expect(await t.transactions()).toMatchObject([
        { reference: res.body.reference, status: 'FAILED', failure_code: 'TRANSFER_FAILED' },
      ]);
    });
    // The key was rolled back too, so the client's retry succeeds.
    expect((await send(a, b, 20_000, key)).status).toBe(201);
    expect(await t.balance(a)).toBe(80_000);
  });

  it('reports the real result when COMMIT succeeds but its reply is lost', async () => {
    const db = t.app.get(DatabaseService);
    const original = db.transaction.bind(db);
    const spy = jest.spyOn(db, 'transaction').mockImplementationOnce(async (work) => {
      await original(work);
      throw new Error('Connection terminated');
    });
    const res = await send(a, b, 20_000);
    spy.mockRestore();
    expect(res.status).toBe(201);
    expect(await t.balance(a)).toBe(80_000);
    expect(await t.transactions()).toHaveLength(1);
  });

  it('enforces integrity in the database itself', async () => {
    await expect(t.pool.query('UPDATE accounts SET balance = -1 WHERE id = $1', [a.id])).rejects.toThrow(
      'accounts_balance_range',
    );
    await send(a, b, 1);
    await expect(t.pool.query('DELETE FROM transactions')).rejects.toThrow('immutable');
  });
});

describe('concurrency', () => {
  it('never lets two transfers overspend one account', async () => {
    const results = await Promise.all([send(a, b, 80_000), send(a, b, 70_000)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    const won = results[0].status === 201 ? 80_000 : 70_000;
    expect(await t.balance(a)).toBe(100_000 - won);
    expect(await t.balance(b)).toBe(50_000 + won);
  });

  it('lets exactly as many transfers through as the balance covers', async () => {
    const results = await Promise.all(Array.from({ length: 30 }, () => send(a, b, 10_000)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(10);
    expect(results.filter((r) => r.body.error?.code === 'INSUFFICIENT_FUNDS')).toHaveLength(20);
    expect(await t.balance(a)).toBe(0);
    expect(await t.balance(b)).toBe(150_000);
  });

  it('does not deadlock on opposite transfers', async () => {
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => (i % 2 ? send(a, b, 100) : send(b, a, 100))),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    await expectUnchanged();
  });
});

describe('idempotency', () => {
  it('returns the original result without debiting again', async () => {
    const first = await send(a, b, 20_000, 'abc123');
    const second = await send(a, b, 20_000, 'abc123');
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(await t.balance(a)).toBe(80_000);
    expect(await t.transactions()).toHaveLength(1);
  });

  it('processes simultaneous duplicates once', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => send(a, b, 20_000, 'same')));
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(new Set(results.map((r) => r.body.reference)).size).toBe(1);
    expect(await t.balance(a)).toBe(80_000);
  });

  it('replays failures too, even once funds have arrived', async () => {
    const first = await send(a, b, 120_000, 'k');
    await send(b, a, 50_000);
    const second = await send(a, b, 120_000, 'k');
    expect(second.status).toBe(422);
    expect(second.body).toEqual(first.body);
    expect(await t.balance(a)).toBe(150_000);
  });

  it('rejects a key reused for a different transfer', async () => {
    await send(a, b, 20_000, 'k');
    const res = await send(a, b, 30_000, 'k');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_REQUEST');
    expect(await t.balance(a)).toBe(80_000);
  });

  it('scopes keys to the customer', async () => {
    await send(a, b, 20_000, 'k');
    expect((await send(b, a, 10_000, 'k')).status).toBe(201);
  });
});

describe('security', () => {
  it('requires a valid token', async () => {
    for (const res of [await request(t.url).post('/transfers').send({}), await post({}, 'bad')]) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    }
  });

  it("does not let a customer spend from or look into another's account", async () => {
    const body = { senderAccountId: a.id, recipientAccountId: b.id, amount: 10 };
    expect((await post(body, b.token)).body.error.code).toBe('ACCOUNT_NOT_FOUND');
    expect((await get(`/accounts/${a.id}/balance`, b.token)).status).toBe(404);
    expect((await get(`/accounts/${a.id}/transactions`, b.token)).status).toBe(404);
    await expectUnchanged();
  });

  it('hides transactions from outsiders, and failed attempts from the recipient', async () => {
    const ok = await send(a, b, 10);
    const failed = await send(a, b, 999_999);
    const outsider = await t.account(0);
    expect((await get(`/transfers/${ok.body.reference}`, outsider.token)).status).toBe(404);
    expect((await get(`/transfers/${ok.body.reference}`, b.token)).status).toBe(200);
    expect((await get(`/transfers/${failed.body.reference}`, b.token)).status).toBe(404);
    expect((await get(`/accounts/${b.id}/transactions`, b.token)).body.pagination.total).toBe(1);
  });

  it('gives the same answer for unknown users and limits login attempts', async () => {
    const login = () => request(t.url).post('/auth/login').send({ email: 'nobody@example.com', password: 'wrong' });
    for (let i = 0; i < 3; i++) expect((await login()).status).toBe(401);
    const limited = await login();
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('accounts', () => {
  it('lists, looks up and shows the balance', async () => {
    const list = await get('/accounts', a.token);
    expect(list.body.data).toMatchObject([{ id: a.id, balance: 100_000, currency: 'NGN' }]);
    const lookup = await get(`/accounts/lookup?accountNumber=${b.accountNumber}`, a.token);
    expect(lookup.body).toEqual({
      accountId: b.id,
      accountNumber: b.accountNumber,
      accountName: 'Test User',
      currency: 'NGN',
    });
    expect((await get(`/accounts/${a.id}/balance`, a.token)).body.balance).toBe(100_000);
  });

  it('paginates history newest first', async () => {
    for (const amount of [1, 2, 3]) await send(a, b, amount);
    const page1 = await get(`/accounts/${a.id}/transactions?page=1&limit=2`, a.token);
    expect(page1.body.data.map((x: { amount: number }) => x.amount)).toEqual([3, 2]);
    expect(page1.body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    const page2 = await get(`/accounts/${b.id}/transactions?page=2&limit=2`, b.token);
    expect(page2.body.data).toMatchObject([{ amount: 1, direction: 'CREDIT' }]);
    expect((await get(`/accounts/${a.id}/transactions?limit=1000`, a.token)).status).toBe(400);
  });
});
