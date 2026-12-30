import type { Socket } from 'socket.io-client';
import { connect, emit, newId, waitUntil } from './net';
import { planBots } from './plan';
import type { BidAck, BotPlan, BotRunOptions, BotSend, Session } from './types';

/**
 * The bot engine (P3.1): logs in seeded bot users, connects through Nginx, and bids according to
 * each bot's valuation and schedule. Every send and its ack (with `instanceId` and latency) is
 * recorded; a request without an ack is counted as `lost` (a hard failure for the verifier).
 */

/** The engine queues requests behind the auction row lock (P2), so under 200-way contention a
 * correct ack can be slow. It is still an ack, not a lost bid. */
export const ACK_TIMEOUT_MS = 30_000;

export interface BotRunResult {
  sends: BotSend[];
  lost: number;
}

export async function runBots(sessions: Session[], opts: BotRunOptions): Promise<BotRunResult> {
  const plans = planBots(opts);
  if (plans.length !== sessions.length) {
    throw new Error(`plan/session mismatch: ${plans.length} plans for ${sessions.length} sessions`);
  }

  const sends: BotSend[] = [];
  let lost = 0;

  const runOne = async (session: Session, plan: BotPlan): Promise<void> => {
    let socket: Socket;
    try {
      socket = await connect(session.token);
    } catch {
      lost += 1;
      return;
    }

    try {
      // Join the room so the bot sees live updates (proves fan-out across instances).
      await emit(socket, 'room:join', { auctionId: opts.auctionId }).catch(() => undefined);

      const actions = [plan.primary, ...(plan.snipe ? [plan.snipe] : [])].sort(
        (a, b) => a.atMs - b.atMs,
      );

      for (const action of actions) {
        await waitUntil(action.atMs);
        const event = action.kind === 'MAX' ? 'maxbid:set' : 'bid:place';
        const clientBidId = newId();
        const payload = {
          auctionId: opts.auctionId,
          clientBidId,
          ...(action.kind === 'MAX' ? { maxAmount: action.amount } : { amount: action.amount }),
        };
        const startedAt = Date.now();
        try {
          const ack = await emit<BidAck>(socket, event, payload, ACK_TIMEOUT_MS);
          sends.push({
            bidderId: session.user.id,
            clientBidId,
            event,
            amount: action.amount,
            ack,
            latencyMs: Date.now() - startedAt,
          });
        } catch {
          lost += 1;
        }
      }
    } finally {
      socket.close();
    }
  };

  await Promise.all(sessions.map((session, i) => runOne(session, plans[i])));
  return { sends, lost };
}
