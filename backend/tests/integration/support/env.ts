/**
 * Test targets (P7.1, EC-P7-02). The integration tests only ever touch the databases started by the
 * Compose `test` profile (`postgres-test`, `redis-test`), never the development stack.
 */

export const DEFAULT_TEST_DATABASE_URL =
  'postgresql://auction:auction@localhost:55432/auctionverse_test?connection_limit=20';
export const DEFAULT_TEST_REDIS_URL = 'redis://localhost:56379';

export const JWT_SECRET = 'integration-test-secret-0123456789';
export const SEED_PASSWORD = 'password123';

export interface TestEnv {
  databaseUrl: string;
  redisUrl: string;
}

/** The database name must end in `_test`; Redis must not be the development instance. */
export function assertSafeTargets(env: TestEnv, dev: NodeJS.ProcessEnv = process.env): void {
  const dbName = new URL(env.databaseUrl).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `Refusing to run integration tests: database "${dbName}" does not end with "_test". ` +
        'Set TEST_DATABASE_URL to the test database (docker compose --profile test up -d).',
    );
  }
  if (dev.DATABASE_URL && dev.DATABASE_URL.trim() === env.databaseUrl) {
    throw new Error('Refusing to run integration tests against DATABASE_URL (the dev database).');
  }
  if (dev.REDIS_URL && dev.REDIS_URL.trim() === env.redisUrl) {
    throw new Error('Refusing to run integration tests against REDIS_URL (the dev Redis).');
  }
}

export function testEnv(): TestEnv {
  const env: TestEnv = {
    databaseUrl: process.env.TEST_DATABASE_URL?.trim() || DEFAULT_TEST_DATABASE_URL,
    redisUrl: process.env.TEST_REDIS_URL?.trim() || DEFAULT_TEST_REDIS_URL,
  };
  assertSafeTargets(env);
  return env;
}
