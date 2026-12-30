import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'a-sufficiently-long-secret',
};

describe('loadConfig', () => {
  it('loads a minimal valid environment with defaults', () => {
    const c = loadConfig(valid);
    expect(c.instanceId).toBe('local');
    expect(c.port).toBe(3000);
    expect(c.auction.snipeWindowSec).toBe(30);
    expect(c.auction.snipeMaxExtensions).toBe(10);
    expect(c.payments.enabled).toBe(false);
    expect(c.enableTestEndpoints).toBe(false);
    expect(c.ai.groqApiKey).toBeUndefined();
  });

  it.each(['DATABASE_URL', 'REDIS_URL', 'JWT_SECRET'])(
    'fails with a clear error when %s is missing (EC-P0-05)',
    (name) => {
      const env: Record<string, string | undefined> = { ...valid, [name]: undefined };
      expect(() => loadConfig(env)).toThrow(ConfigError);
      expect(() => loadConfig(env)).toThrow(name);
    },
  );

  it('treats empty strings as unset (Compose passes VAR= for unset variables)', () => {
    expect(() => loadConfig({ ...valid, JWT_SECRET: '' })).toThrow(/JWT_SECRET/);
    const c = loadConfig({ ...valid, GROQ_API_KEY: '', STRIPE_SECRET_KEY: '' });
    expect(c.ai.groqApiKey).toBeUndefined();
    expect(c.payments.stripeSecretKey).toBeUndefined();
  });

  it('rejects an invalid database URL scheme and a short JWT secret', () => {
    expect(() => loadConfig({ ...valid, DATABASE_URL: 'mysql://x/y' })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...valid, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('does not require optional keys (EC-P0-06)', () => {
    expect(() => loadConfig(valid)).not.toThrow();
  });

  it('parses booleans and numbers', () => {
    const c = loadConfig({
      ...valid,
      PAYMENTS_ENABLED: 'true',
      ENABLE_TEST_ENDPOINTS: 'true',
      SNIPE_MAX_EXTENSIONS: '3',
    });
    expect(c.payments.enabled).toBe(true);
    expect(c.enableTestEndpoints).toBe(true);
    expect(c.auction.snipeMaxExtensions).toBe(3);
  });
});
