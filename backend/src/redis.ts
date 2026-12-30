import { Redis } from 'ioredis';
import type { Logger } from './logger';

export type { Redis };

/** Shared Redis connection (Socket.IO adapter and BullMQ are added in P2). Holds no authoritative state. */
export function createRedis(url: string, logger: Logger): Redis {
  const redis = new Redis(url, { lazyConnect: false });
  redis.on('error', (err: Error) => logger.error({ err: err.message }, 'redis error'));
  return redis;
}
