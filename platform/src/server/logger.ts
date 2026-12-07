/**
 * Structured logs (pino). JSON lines in production, so any log collector can
 * read them; readable colored lines in development. Secrets are redacted.
 */
import { createRequire } from 'node:module';
import pino, { type Logger } from 'pino';
import type { LogLevel } from './config';

export type { Logger };

export interface LoggerOptions {
  level?: LogLevel;
  format?: 'json' | 'pretty';
}

/** Paths that must never reach a log line. */
export const REDACT_PATHS = [
  'password',
  '*.password',
  'token',
  '*.token',
  'headers.cookie',
  '*.headers.cookie',
  'headers.authorization',
  '*.headers.authorization',
  'passwordHash',
  '*.passwordHash',
  'metricsToken',
  '*.metricsToken',
];

/**
 * pino-pretty is a development package: production installs (Docker,
 * npm ci --omit=dev) do not have it, and then logs stay JSON.
 */
export function prettyAvailable(): boolean {
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

export function createLogger(opts: LoggerOptions = {}): Logger {
  const level = opts.level ?? 'info';
  return pino({
    level,
    base: { service: 'vocab-platform' },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(opts.format === 'pretty' && level !== 'silent' && prettyAvailable()
      ? { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname,service' } } }
      : {}),
  });
}

/** A logger that drops everything: the default for tests and scripts. */
export const silentLogger = (): Logger => pino({ level: 'silent' });
