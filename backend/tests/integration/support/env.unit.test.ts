import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEST_DATABASE_URL,
  DEFAULT_TEST_REDIS_URL,
  assertSafeTargets,
  type TestEnv,
} from './env';

const ok: TestEnv = { databaseUrl: DEFAULT_TEST_DATABASE_URL, redisUrl: DEFAULT_TEST_REDIS_URL };

/** EV-P7-01 / EC-P7-02: the integration tests must never touch the development database or Redis. */
describe('integration test target guard (EC-P7-02)', () => {
  it('accepts the default test database and Redis', () => {
    expect(() => assertSafeTargets(ok, {})).not.toThrow();
  });

  it('refuses a database whose name does not end with _test', () => {
    const dev = { ...ok, databaseUrl: 'postgresql://auction:auction@localhost:5432/auctionverse' };
    expect(() => assertSafeTargets(dev, {})).toThrow(/_test/);
  });

  it('refuses the same URL as DATABASE_URL, even with a _test name', () => {
    expect(() => assertSafeTargets(ok, { DATABASE_URL: ok.databaseUrl })).toThrow(/dev database/);
  });

  it('refuses the same URL as REDIS_URL', () => {
    expect(() => assertSafeTargets(ok, { REDIS_URL: ok.redisUrl })).toThrow(/dev Redis/);
  });

  it('allows a dev environment that points elsewhere', () => {
    const dev = {
      DATABASE_URL: 'postgresql://auction:auction@postgres:5432/auctionverse',
      REDIS_URL: 'redis://redis:6379',
    };
    expect(() => assertSafeTargets(ok, dev)).not.toThrow();
  });
});
