import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // `tests/**/*.unit.test.ts` are pure checks that live next to the integration tests; the
    // database-backed `*.test.ts` files there run only through vitest.integration.config.ts.
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'tests/**/*.unit.test.ts'],
    passWithNoTests: true,
  },
});
