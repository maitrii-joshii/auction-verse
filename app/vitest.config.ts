import { defineConfig } from 'vitest/config';

// P4 unit tests cover only the pure client logic (clock sync, formatting). The UI itself is checked
// manually in the browser (docs/eval/phase-4-eval.md).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
