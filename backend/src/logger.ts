import pino, { type Logger } from 'pino';

export type { Logger };

/** JSON logger; every line carries `instanceId` (and `service`) so the load test can show per-instance traffic. */
export function createLogger(opts: { level: string; instanceId: string; service: string }): Logger {
  return pino({
    level: opts.level,
    base: { instanceId: opts.instanceId, service: opts.service },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
