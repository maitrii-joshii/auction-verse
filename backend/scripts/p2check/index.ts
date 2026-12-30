import { Reporter } from './lib';
import { loadActors } from './fixtures';
import { runOrdering } from './ordering';
import { runRules } from './rules';
import { runSecurity } from './security';
import { runLifecycle } from './lifecycle';
import { runRest } from './rest';

/**
 * Phase 2 / M2 verification (docs/eval/phase-2-eval.md): talks to the running stack through Nginx
 * (BASE_URL, default http://localhost:8080) with socket.io-client, and reads the database through
 * `docker compose exec postgres psql` for the row-level assertions.
 *
 *   npm run p2check -w backend
 * Destructive scenarios (stopping instances, Redis, worker) live in failover.ts: `npm run p2check:failover`.
 */
async function main(): Promise<void> {
  const reporter = new Reporter();
  const actors = await loadActors();
  const only = process.argv[2];
  const groups: Record<string, () => Promise<void>> = {
    ordering: () => runOrdering(reporter, actors),
    rules: () => runRules(reporter, actors),
    security: () => runSecurity(reporter, actors),
    rest: () => runRest(reporter, actors),
    lifecycle: () => runLifecycle(reporter, actors),
  };
  for (const [name, run] of Object.entries(groups)) {
    if (only && only !== name) continue;
    console.log(`\n== ${name} ==`);
    await run();
  }
  process.exit(reporter.summary());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
