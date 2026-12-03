export const formatMoney = (amount: number, currency: string) =>
  new Intl.NumberFormat('en-NG', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(amount);

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' });

/** Returns null unless the text is a positive amount with at most two decimals. */
export function parseAmount(text: string): number | null {
  const clean = text.replaceAll(',', '').trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(clean)) return null;
  const amount = Number(clean);
  return amount > 0 ? amount : null;
}

const FAILURE_REASONS: Record<string, string> = {
  INSUFFICIENT_FUNDS: 'Insufficient account balance',
  CURRENCY_MISMATCH: 'The accounts use different currencies',
  TRANSFER_FAILED: 'The transfer could not be completed',
};
export const failureReason = (code: string) => FAILURE_REASONS[code] ?? code;

/** crypto.randomUUID only exists on secure origins; getRandomValues works everywhere. */
export const newIdempotencyKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
