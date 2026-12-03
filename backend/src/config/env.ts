import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

function integer(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a non-negative integer`);
  return value;
}

export interface Env {
  port: number;
  databaseUrl: string;
  dbPoolMax: number;
  jwtSecret: string;
  jwtExpiresInSeconds: number;
  corsOrigins: string[];
  trustProxyHops: number;
  rateLimitPerMinute: number;
}

/** Reads and validates configuration. Throws so that a misconfigured server never starts. */
export function loadEnv(): Env {
  const jwtSecret = required('JWT_SECRET');
  if (jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
  return {
    port: integer('PORT', 3000),
    databaseUrl: required('DATABASE_URL'),
    dbPoolMax: integer('DB_POOL_MAX', 10),
    jwtSecret,
    jwtExpiresInSeconds: integer('JWT_EXPIRES_IN_SECONDS', 3600),
    corsOrigins: (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',').map((o) => o.trim()),
    trustProxyHops: integer('TRUST_PROXY_HOPS', 0),
    rateLimitPerMinute: integer('RATE_LIMIT_PER_MINUTE', 120),
  };
}

export const loginRateLimitPerMinute = () => integer('LOGIN_RATE_LIMIT_PER_MINUTE', 10);

export const ENV = Symbol('ENV');
