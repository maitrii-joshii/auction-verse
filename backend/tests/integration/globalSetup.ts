import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { SEED_PASSWORD, testEnv } from './support/env';

const backendRoot = path.resolve(__dirname, '..', '..');
const requireFromBackend = createRequire(path.join(backendRoot, 'package.json'));

function run(label: string, script: string, args: string[], databaseUrl: string): void {
  try {
    execFileSync(process.execPath, [script, ...args], {
      cwd: backendRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl, SEED_PASSWORD },
      stdio: 'pipe',
    });
  } catch (err) {
    const e = err as { stdout?: Buffer; stderr?: Buffer; message: string };
    throw new Error(
      `${label} failed. Is the test stack running? (npm run test:integration:up)\n` +
        `${e.stderr?.toString() ?? ''}${e.stdout?.toString() ?? ''}${e.message}`,
    );
  }
}

/**
 * Once per run: verify the targets are the test database/Redis, apply migrations (including pg_trgm)
 * and load the fixed-seed data (users, sold items). Suites then reset the volatile tables.
 */
export default function setup(): void {
  const { databaseUrl } = testEnv();
  run(
    'prisma migrate deploy',
    requireFromBackend.resolve('prisma/build/index.js'),
    ['migrate', 'deploy'],
    databaseUrl,
  );
  run(
    'seed',
    requireFromBackend.resolve('tsx/cli'),
    [path.join('scripts', 'seed', 'index.ts')],
    databaseUrl,
  );
}
