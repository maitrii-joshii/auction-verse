import { defineConfig } from 'vitest/config';

/**
 * API integration tests (P7.1). Run with `npm run test:integration` against the separate test
 * database and Redis (Compose profile `test`). Suites run one after another because they share one
 * database; each suite resets it first.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/integration/**/*.test.ts'],
    exclude: ['**/*.unit.test.ts', '**/node_modules/**'],
    globalSetup: ['tests/integration/globalSetup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
