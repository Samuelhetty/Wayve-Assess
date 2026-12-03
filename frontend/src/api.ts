export interface User {
  id: string;
  name: string;
  email: string;
}

export interface Session {
  accessToken: string;
  user: User;
}

export interface Account {
  id: string;
  accountNumber: string;
  balance: number;
  currency: string;
  createdAt: string;
}

export interface AccountHolder {
  accountId: string;
  accountNumber: string;
  accountName: string;
  currency: string;
}

export interface Party {
  name: string;
  accountNumber: string;
}

export interface Transaction {
  reference: string;
  senderAccountId: string;
  recipientAccountId: string;
  amount: number;
  currency: string;
  status: 'SUCCESS' | 'FAILED';
  createdAt: string;
  failureCode?: string;
  sender: Party;
  recipient: Party;
}

export interface HistoryItem extends Transaction {
  direction: 'DEBIT' | 'CREDIT';
}

export interface HistoryPage {
  data: HistoryItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface TransferResult {
  success: true;
  reference: string;
  status: 'SUCCESS';
}

/** status 0 means that no readable answer arrived. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly reference?: string,
  ) {
    super(message);
  }
}

const BASE_URL = import.meta.env.VITE_API_URL ?? '/api';
const SESSION_KEY = 'wayvepay.session';

export function loadSession(): Session | null {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null');
  } catch {
    return null;
  }
}

export function saveSession(session: Session | null): void {
  if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else sessionStorage.removeItem(SESSION_KEY);
}

let onSessionExpired = () => {};
export function setSessionExpiredHandler(handler: () => void): void {
  onSessionExpired = handler;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = loadSession()?.accessToken;
  let response: Response;
  let body;
  try {
    response = await fetch(BASE_URL + path, {
      ...init,
      signal: AbortSignal.timeout(30_000),
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
    body = await response.json();
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach Wayvepay. Check your connection and try again.');
  }
  if (!response.ok) {
    if (response.status === 401 && token) onSessionExpired();
    throw new ApiError(
      response.status,
      body?.error?.code ?? 'UNKNOWN',
      body?.error?.message ?? 'Something went wrong',
      body?.reference,
    );
  }
  return body;
}

export const api = {
  login: (email: string, password: string) =>
    request<Session>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),

  accounts: async () => (await request<{ data: Account[] }>('/accounts')).data,

  lookup: (accountNumber: string) =>
    request<AccountHolder>(`/accounts/lookup?accountNumber=${encodeURIComponent(accountNumber)}`),

  history: (accountId: string, page: number, limit: number) =>
    request<HistoryPage>(`/accounts/${accountId}/transactions?page=${page}&limit=${limit}`),

  transaction: (reference: string) => request<Transaction>(`/transfers/${encodeURIComponent(reference)}`),

  transfer: (
    body: { senderAccountId: string; recipientAccountId: string; amount: number },
    idempotencyKey: string,
  ) =>
    request<TransferResult>('/transfers', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(body),
    }),
};
