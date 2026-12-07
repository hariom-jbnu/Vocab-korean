import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config';

describe('config', () => {
  it('works with no settings at all', () => {
    const c = loadConfig({});
    expect(c.apiPort).toBe(8787);
    expect(c.host).toBe('0.0.0.0');
    expect(c.production).toBe(false);
    expect(c.logFormat).toBe('pretty');
    expect(c.trustProxy).toBe(false);
    expect(c.secureCookies).toBe(false);
    expect(c.dbFile.endsWith('.data/vocab.db')).toBe(true);
    expect(c.backupDir.endsWith('.data/backups')).toBe(true);
    expect(c.housekeepingMinutes).toBe(60);
  });

  it('reads production defaults and PORT as a fallback', () => {
    const c = loadConfig({ NODE_ENV: 'production', PORT: '3000', PUBLIC_URL: 'https://vocab.example.com' });
    expect(c.apiPort).toBe(3000);
    expect(c.logFormat).toBe('json');
    expect(c.secureCookies).toBe(true);
  });

  it('parses yes/no flags and treats empty values as unset', () => {
    expect(loadConfig({ TRUST_PROXY: 'yes' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: '0' }).trustProxy).toBe(false);
    expect(loadConfig({ API_PORT: '' }).apiPort).toBe(8787);
    expect(loadConfig({ PUBLIC_URL: 'https://x.dev', SECURE_COOKIES: 'off' }).secureCookies).toBe(false);
  });

  it('is silent in tests', () => {
    expect(loadConfig({ NODE_ENV: 'test' }).logLevel).toBe('silent');
  });

  it('turns metrics on only with a long enough token', () => {
    expect(loadConfig({}).metricsToken).toBeUndefined();
    expect(loadConfig({ METRICS_TOKEN: '' }).metricsToken).toBeUndefined();
    expect(loadConfig({ METRICS_TOKEN: 'a'.repeat(24) }).metricsToken).toBe('a'.repeat(24));
    expect(() => loadConfig({ METRICS_TOKEN: 'short' })).toThrow(/METRICS_TOKEN must be at least 16 characters/);
  });

  it('lists every bad setting at once', () => {
    try {
      loadConfig({ API_PORT: '99999', LOG_LEVEL: 'loud', TRUST_PROXY: 'maybe' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const msg = (e as Error).message;
      expect(msg).toContain('API_PORT');
      expect(msg).toContain('LOG_LEVEL');
      expect(msg).toContain('TRUST_PROXY');
    }
  });
});
