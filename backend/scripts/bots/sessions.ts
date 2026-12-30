import { BOT_COUNT, botEmail } from '../seed/users';
import { login } from './net';
import type { Session } from './types';

/**
 * Logs in seeded bot users (bot001..botNNN, PD7). Bcrypt is CPU-bound, so logins run in small
 * batches instead of all at once. Throws a clear error before any bidding when more bots are
 * requested than were seeded (EC-P3-06).
 */
export async function loginBots(count: number, batch = 25): Promise<Session[]> {
  if (count < 1) throw new Error('--bots must be at least 1');
  if (count > BOT_COUNT) {
    throw new Error(
      `--bots ${count} exceeds the ${BOT_COUNT} seeded bot users (reseed or use <= ${BOT_COUNT})`,
    );
  }

  const sessions: Session[] = [];
  for (let start = 1; start <= count; start += batch) {
    const end = Math.min(count, start + batch - 1);
    const group = await Promise.all(
      Array.from({ length: end - start + 1 }, (_, i) => login(botEmail(start + i))),
    );
    sessions.push(...group);
  }
  return sessions;
}
