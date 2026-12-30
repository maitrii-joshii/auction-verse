import { Reporter } from './lib';
import { loadActors } from './fixtures';
import { runTiming } from './timing';
import { runInfra } from './infra';

/** Destructive Phase 2 scenarios: stops/kills containers, restarts Redis. Run on a dev stack only. */
async function main(): Promise<void> {
  const reporter = new Reporter();
  const actors = await loadActors();
  const only = process.argv[2];
  console.log('\n== timing ==');
  if (!only || only === 'timing') await runTiming(reporter, actors);
  console.log('\n== infra ==');
  if (!only || only === 'infra') await runInfra(reporter, actors);
  process.exit(reporter.summary());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
