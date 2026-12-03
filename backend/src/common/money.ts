/**
 * The API speaks major units (20000 = NGN 20,000.00); the database stores minor units.
 * Conversion goes through the decimal string, so no floating-point arithmetic is involved.
 * Only currencies with two decimal places are supported.
 */
const DECIMALS = 2;
const SCALE = 10n ** BigInt(DECIMALS);

/** Matches the balance ceiling in the schema; every value below it survives a JSON number exactly. */
export const MAX_MINOR = 100_000_000_000_000n;

/** Returns null unless `value` is a non-negative number with at most two decimals. */
export function toMinor(value: number): bigint | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return null;
  return BigInt(match[1]) * SCALE + BigInt((match[2] ?? '').padEnd(DECIMALS, '0'));
}

export function toMajor(minor: bigint): number {
  const fraction = (minor % SCALE).toString().padStart(DECIMALS, '0');
  return Number(`${minor / SCALE}.${fraction}`);
}
