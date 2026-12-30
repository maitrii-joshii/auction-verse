import { z } from 'zod';

/**
 * Typed, validated configuration (systemArchitecture.md §11).
 *
 * Required: DATABASE_URL, REDIS_URL, JWT_SECRET. A missing or invalid required variable stops the
 * service at startup with a clear message and a non-zero exit code (EC-P0-05).
 * Optional variables (GROQ_API_KEY, Stripe keys, ...) never stop startup (EC-P0-06, G5).
 *
 * Empty strings are treated as "not set", because Docker Compose passes `VAR=` for unset optional
 * variables.
 */

const positiveInt = z.coerce.number().int().positive();
const nonNegativeNumber = z.coerce.number().min(0);
const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  INSTANCE_ID: z.string().min(1).default('local'),
  PORT: positiveInt.default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z
    .string({ required_error: 'is required' })
    .url()
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must start with postgresql://'),
  REDIS_URL: z
    .string({ required_error: 'is required' })
    .url()
    .refine((v) => /^rediss?:\/\//.test(v), 'must start with redis:// or rediss://'),
  JWT_SECRET: z.string({ required_error: 'is required' }).min(16, 'must be at least 16 characters'),
  JWT_EXPIRES_SEC: positiveInt.default(12 * 60 * 60),

  DEFAULT_AUCTION_DURATION_SEC: positiveInt.default(120),
  RECONCILE_INTERVAL_SEC: positiveInt.default(30),
  SNIPE_WINDOW_SEC: positiveInt.default(30),
  SNIPE_MAX_EXTENSIONS: z.coerce.number().int().min(0).default(10),

  GROQ_API_KEY: z.string().optional(),
  GROQ_VISION_MODEL: z.string().default('meta-llama/llama-4-scout-17b-16e-instruct'),
  GROQ_TEXT_MODEL: z.string().default('llama-3.3-70b-versatile'),
  AI_TIMEOUT_MS: positiveInt.default(1500),
  COMPARABLES_K: positiveInt.default(5),

  FRAUD_THRESHOLD: nonNegativeNumber.default(0.5),
  FRAUD_WEIGHTS_R1: nonNegativeNumber.default(0.35),
  FRAUD_WEIGHTS_R2: nonNegativeNumber.default(0.2),
  FRAUD_WEIGHTS_R3: nonNegativeNumber.default(0.15),
  FRAUD_WEIGHTS_R4: nonNegativeNumber.default(0.1),
  FRAUD_WEIGHTS_R5: nonNegativeNumber.default(0.2),

  PAYMENTS_ENABLED: booleanString,
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  OFFER_TTL_SEC: positiveInt.default(300),

  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: positiveInt.default(1025),

  ENABLE_TEST_ENDPOINTS: booleanString,
  UPLOAD_DIR: z.string().default('./uploads'),
});

export interface Config {
  env: 'development' | 'test' | 'production';
  instanceId: string;
  port: number;
  logLevel: string;
  databaseUrl: string;
  redisUrl: string;
  jwt: { secret: string; expiresInSec: number };
  auction: {
    defaultDurationSec: number;
    reconcileIntervalSec: number;
    snipeWindowSec: number;
    snipeMaxExtensions: number;
  };
  ai: {
    groqApiKey: string | undefined;
    visionModel: string;
    textModel: string;
    timeoutMs: number;
    comparablesK: number;
  };
  fraud: {
    threshold: number;
    weights: { R1: number; R2: number; R3: number; R4: number; R5: number };
  };
  payments: {
    enabled: boolean;
    stripeSecretKey: string | undefined;
    stripePublishableKey: string | undefined;
    offerTtlSec: number;
  };
  smtp: { host: string; port: number };
  enableTestEndpoints: boolean;
  uploadDir: string;
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/** Parses the given environment. Throws ConfigError listing every problem. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && value.trim() !== '') cleaned[key] = value.trim();
  }

  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  const e = parsed.data;

  return {
    env: e.NODE_ENV,
    instanceId: e.INSTANCE_ID,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    jwt: { secret: e.JWT_SECRET, expiresInSec: e.JWT_EXPIRES_SEC },
    auction: {
      defaultDurationSec: e.DEFAULT_AUCTION_DURATION_SEC,
      reconcileIntervalSec: e.RECONCILE_INTERVAL_SEC,
      snipeWindowSec: e.SNIPE_WINDOW_SEC,
      snipeMaxExtensions: e.SNIPE_MAX_EXTENSIONS,
    },
    ai: {
      groqApiKey: e.GROQ_API_KEY,
      visionModel: e.GROQ_VISION_MODEL,
      textModel: e.GROQ_TEXT_MODEL,
      timeoutMs: e.AI_TIMEOUT_MS,
      comparablesK: e.COMPARABLES_K,
    },
    fraud: {
      threshold: e.FRAUD_THRESHOLD,
      weights: {
        R1: e.FRAUD_WEIGHTS_R1,
        R2: e.FRAUD_WEIGHTS_R2,
        R3: e.FRAUD_WEIGHTS_R3,
        R4: e.FRAUD_WEIGHTS_R4,
        R5: e.FRAUD_WEIGHTS_R5,
      },
    },
    payments: {
      enabled: e.PAYMENTS_ENABLED,
      stripeSecretKey: e.STRIPE_SECRET_KEY,
      stripePublishableKey: e.STRIPE_PUBLISHABLE_KEY,
      offerTtlSec: e.OFFER_TTL_SEC,
    },
    smtp: { host: e.SMTP_HOST, port: e.SMTP_PORT },
    enableTestEndpoints: e.ENABLE_TEST_ENDPOINTS,
    uploadDir: e.UPLOAD_DIR,
  };
}

/**
 * Entry-point helper: loads the config or prints a clear error and exits with code 1.
 * Library code and tests should call loadConfig() instead.
 */
export function loadConfigOrExit(env: NodeJS.ProcessEnv = process.env): Config {
  try {
    return loadConfig(env);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
}
