import { flagInt, flagStr, parseFlags } from '../bots/args';
import { DEFAULT_FRAUD_RULES, type FraudOptions } from '../../src/fraud/rules';
import { runFraudSimulation } from './simulate';

/**
 * `npm run fraud-test -- --auctions 30 --shills 8 --seed 42` (P5.10, EV-P5-13/19)
 *
 * Fixed-seed simulation → the production detector → planted / caught / missed / false alarms /
 * precision / recall. The same seed always prints the same numbers; record them for the README.
 */
function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function fraudOptions(): FraudOptions {
  return {
    threshold: envNumber('FRAUD_THRESHOLD', 0.5),
    weights: {
      R1: envNumber('FRAUD_WEIGHTS_R1', 0.35),
      R2: envNumber('FRAUD_WEIGHTS_R2', 0.2),
      R3: envNumber('FRAUD_WEIGHTS_R3', 0.15),
      R4: envNumber('FRAUD_WEIGHTS_R4', 0.1),
      R5: envNumber('FRAUD_WEIGHTS_R5', 0.2),
    },
    rules: {
      ...DEFAULT_FRAUD_RULES,
      r2MinAuctions: envNumber('FRAUD_R2_MIN_AUCTIONS', DEFAULT_FRAUD_RULES.r2MinAuctions),
      r2MaxWinRate: envNumber('FRAUD_R2_MAX_WIN_RATE', DEFAULT_FRAUD_RULES.r2MaxWinRate),
      r3MinBids: envNumber('FRAUD_R3_MIN_BIDS', DEFAULT_FRAUD_RULES.r3MinBids),
      r3MinIncrementShare: envNumber(
        'FRAUD_R3_MIN_INCREMENT_SHARE',
        DEFAULT_FRAUD_RULES.r3MinIncrementShare,
      ),
      r3MaxMedianDelaySec: envNumber(
        'FRAUD_R3_MAX_MEDIAN_DELAY_SEC',
        DEFAULT_FRAUD_RULES.r3MaxMedianDelaySec,
      ),
      r4WithinIncrements: envNumber(
        'FRAUD_R4_WITHIN_INCREMENTS',
        DEFAULT_FRAUD_RULES.r4WithinIncrements,
      ),
      r5MaxAccountAgeMin: envNumber(
        'FRAUD_R5_MAX_ACCOUNT_AGE_MIN',
        DEFAULT_FRAUD_RULES.r5MaxAccountAgeMin,
      ),
      r5MinBids: envNumber('FRAUD_R5_MIN_BIDS', DEFAULT_FRAUD_RULES.r5MinBids),
      r5WindowMin: envNumber('FRAUD_R5_WINDOW_MIN', DEFAULT_FRAUD_RULES.r5WindowMin),
    },
  };
}

function main(): number {
  const flags = parseFlags(process.argv.slice(2));
  const auctions = flagInt(flags, 'auctions', 30);
  const shills = flagInt(flags, 'shills', 8);
  const seed = flagStr(flags, 'seed', '42');

  if (auctions < 1) throw new Error('--auctions must be at least 1');
  if (shills < 0) throw new Error('--shills must be 0 or more');

  const options = fraudOptions();
  console.log(
    `[fraud-test] auctions=${auctions} shillsPerSeller=${shills} seed=${seed} threshold=${options.threshold}`,
  );
  const report = runFraudSimulation({
    auctions,
    shillsPerSeller: shills,
    seed,
    fraud: options,
  });

  console.log('\n── Fraud test ───────────────────────────────────────────');
  console.log(`auctions       ${report.auctions}`);
  console.log(`planted        ${report.planted}`);
  console.log(`caught         ${report.caught}`);
  console.log(`missed         ${report.missed}`);
  console.log(`false alarms   ${report.falseAlarms}`);
  console.log(`precision      ${(report.precision * 100).toFixed(1)}%`);
  console.log(`recall         ${(report.recall * 100).toFixed(1)}%`);
  console.log(
    `signals        R1=${report.signalCounts.R1} R2=${report.signalCounts.R2} R3=${report.signalCounts.R3} R4=${report.signalCounts.R4} R5=${report.signalCounts.R5}`,
  );
  return 0;
}

try {
  process.exit(main());
} catch (err) {
  console.error(`[fraud-test] FAILED: ${(err as Error).message}`);
  process.exit(1);
}
