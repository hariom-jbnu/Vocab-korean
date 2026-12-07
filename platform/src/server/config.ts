/**
 * Settings, read once from the environment (and an optional .env file) and
 * checked with zod, so a typo fails at start-up with a clear message instead
 * of misbehaving later. Every setting has a default: no .env file is needed.
 */
import { resolve } from 'node:path';
import { z } from 'zod';

// Read .env if there is one (Node 20.12+). Everything has a default, so the file is optional.
try {
  process.loadEnvFile?.('.env');
} catch {
  // No .env file: use the defaults below.
}

const flag = z.stringbool({ truthy: ['1', 'true', 'yes', 'on'], falsy: ['0', 'false', 'no', 'off', ''] });
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATA_DIR: z.string().min(1).default('.data'),
  API_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  HOST: z.string().min(1).default('0.0.0.0'),
  BASE_DOMAIN: z.string().min(1).default('localhost'),
  PUBLIC_URL: z.url({ protocol: /^https?$/ }).optional(),
  GOOGLE_PROVIDER: z.enum(['mock', 'google']).default('mock'),
  LOG_LEVEL: z.enum(LOG_LEVELS).optional(),
  LOG_FORMAT: z.enum(['json', 'pretty']).optional(),
  TRUST_PROXY: flag.default(false),
  SECURE_COOKIES: flag.optional(),
  BACKUP_DIR: z.string().min(1).optional(),
  BACKUP_KEEP: z.coerce.number().int().min(1).max(1000).default(14),
  MEDIA_QUOTA_MB: z.coerce.number().int().min(1).max(1_000_000).default(500),
  HOUSEKEEPING_MINUTES: z.coerce
    .number()
    .int()
    .min(0)
    .max(24 * 60)
    .default(60),
  /** Turns on GET /metrics for callers sending it as a Bearer token. */
  METRICS_TOKEN: z.string().min(16, 'METRICS_TOKEN must be at least 16 characters (try: openssl rand -hex 24).').optional(),
});

export type LogLevel = (typeof LOG_LEVELS)[number];

export interface Config {
  env: 'development' | 'production' | 'test';
  production: boolean;
  dataDir: string;
  dbFile: string;
  mediaDir: string;
  backupDir: string;
  backupKeep: number;
  /** Most bytes of uploads one account may store. */
  mediaQuotaBytes: number;
  apiPort: number;
  host: string;
  baseDomain: string;
  publicUrl?: string;
  googleProvider: 'mock' | 'google';
  logLevel: LogLevel;
  logFormat: 'json' | 'pretty';
  /** Read the client address from X-Forwarded-For (only behind a proxy you run). */
  trustProxy: boolean;
  /** Mark cookies Secure (https only). */
  secureCookies: boolean;
  /** How often to prune expired sessions and old rate-limit rows. 0 turns it off. */
  housekeepingMinutes: number;
  /** Bearer token for GET /metrics; unset turns metrics off. */
  metricsToken?: string;
}

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid settings:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Empty strings in .env mean "not set".
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`));
  }
  const e = parsed.data;
  const production = e.NODE_ENV === 'production';
  const dataDir = resolve(e.DATA_DIR);
  return {
    env: e.NODE_ENV,
    production,
    dataDir,
    dbFile: resolve(dataDir, 'vocab.db'),
    mediaDir: resolve(dataDir, 'media'),
    backupDir: resolve(e.BACKUP_DIR ?? resolve(dataDir, 'backups')),
    backupKeep: e.BACKUP_KEEP,
    mediaQuotaBytes: e.MEDIA_QUOTA_MB * 1024 * 1024,
    apiPort: e.API_PORT ?? e.PORT ?? 8787,
    host: e.HOST,
    baseDomain: e.BASE_DOMAIN,
    publicUrl: e.PUBLIC_URL,
    googleProvider: e.GOOGLE_PROVIDER,
    logLevel: e.LOG_LEVEL ?? (e.NODE_ENV === 'test' ? 'silent' : 'info'),
    logFormat: e.LOG_FORMAT ?? (production ? 'json' : 'pretty'),
    trustProxy: e.TRUST_PROXY,
    secureCookies: e.SECURE_COOKIES ?? !!e.PUBLIC_URL?.startsWith('https://'),
    housekeepingMinutes: e.HOUSEKEEPING_MINUTES,
    metricsToken: e.METRICS_TOKEN,
  };
}
