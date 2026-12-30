import {
  createAuctionState,
  resolveBid,
  type AuctionState,
  type BidAction,
} from '../../src/domain';
import { inc } from '../../src/domain/increments';
import {
  evaluateFraud,
  type FraudFeatures,
  type FraudOptions,
  type FraudRuleId,
} from '../../src/fraud/rules';
import { createRng, type Rng } from '../seed/rng';

/**
 * Fixed-seed fraud simulation (§7.7, P5.10, T-6).
 *
 * Sellers get several auctions, honest bidders get random valuations, and planted shill bidders
 * carry ground-truth labels. Every auction is run through the same pure `domain.resolveBid` engine
 * with synthetic timestamps, then the production detector (`evaluateFraud`) scores the result.
 * No database or network is used, so the same seed always prints the same numbers (EC-P5-21).
 */

export interface SimUser {
  id: number;
  displayName: string;
  signupIp: string;
  cardFingerprint: string | null;
  accountAgeMinutes: number;
  isShill: boolean;
}

export interface SimBidRow {
  bidderId: number;
  amount: number;
  kind: 'MANUAL' | 'PROXY';
  atMs: number;
}

export interface SimAuction {
  id: number;
  seller: SimUser;
  startingPrice: number;
  bids: SimBidRow[];
  finalPrice: number;
  winnerId: number | null;
  participants: Set<number>;
  shills: Set<number>;
}

export interface SimulationResult {
  auctions: SimAuction[];
  users: SimUser[];
  usersById: Map<number, SimUser>;
  sellerAuctionsTotal: Map<number, number>;
  userAuctionsBySeller: Map<string, Set<number>>;
  winsBySeller: Map<string, number>;
}

export interface FraudTestOptions {
  auctions: number;
  shillsPerSeller: number;
  seed: number | string;
  fraud: FraudOptions;
}

export interface FraudTestReport {
  auctions: number;
  planted: number;
  caught: number;
  missed: number;
  falseAlarms: number;
  precision: number;
  recall: number;
  signalCounts: Record<FraudRuleId, number>;
}

const BASE_MS = Date.UTC(2026, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;
const STARTING_PRICE = 10_000;

class Ids {
  private next = 1;
  take(): number {
    return this.next++;
  }
}

function makeHonest(ids: Ids, rng: Rng): SimUser {
  const id = ids.take();
  return {
    id,
    displayName: `Bidder-${id}`,
    signupIp: `10.9.${Math.floor(id / 250)}.${(id % 250) + 1}`,
    cardFingerprint: `card_${id}_${rng.int(1000, 9999)}`,
    accountAgeMinutes: rng.int(7 * 24 * 60, 365 * 24 * 60),
    isShill: false,
  };
}

function makeShill(ids: Ids, rng: Rng, index: number): SimUser {
  const id = ids.take();
  return {
    id,
    displayName: `Bidder-${id}`,
    // Half the shills share the seller's IP (R1); the other half have no linked signal (EC-P5-15).
    signupIp: `10.7.${index}.${rng.int(1, 250)}`,
    cardFingerprint: `card_shill_${id}`,
    accountAgeMinutes: rng.int(5, 45),
    isShill: true,
  };
}

interface RunContext {
  state: AuctionState;
  bids: SimBidRow[];
  rng: Rng;
  atMs: number;
}

function applyAction(ctx: RunContext, action: BidAction): boolean {
  const result = resolveBid(ctx.state, action);
  if (!result.accepted) return false;
  ctx.state = result.state;
  for (const bid of result.newBids) {
    ctx.bids.push({
      bidderId: bid.bidderId,
      amount: bid.amount,
      kind: bid.kind,
      atMs: bid.createdAt,
    });
  }
  return true;
}

const minNext = (state: AuctionState): number =>
  state.bids.length === 0 ? state.startingPrice : state.currentPrice + inc(state.currentPrice);

export function runFraudSimulation(options: FraudTestOptions): FraudTestReport {
  const rng = createRng(options.seed);
  const ids = new Ids();
  const users: SimUser[] = [];
  const auctions: SimAuction[] = [];
  const sellerAuctionsTotal = new Map<number, number>();
  const userAuctionsBySeller = new Map<string, Set<number>>();
  const winsBySeller = new Map<string, number>();

  const sellerCount = Math.max(1, Math.min(6, Math.ceil(options.auctions / 5)));
  const perSeller = distribute(options.auctions, sellerCount);

  let auctionIndex = 0;
  for (let s = 0; s < sellerCount; s++) {
    const seller: SimUser = {
      id: ids.take(),
      displayName: `Seller-${s + 1}`,
      signupIp: `10.5.0.${s + 1}`,
      cardFingerprint: null,
      accountAgeMinutes: 365 * 24 * 60,
      isShill: false,
    };
    users.push(seller);
    sellerAuctionsTotal.set(seller.id, perSeller[s]);

    // The pacer is an old honest account that outbids the shills in the end (and wins).
    const pacer = makeHonest(ids, rng);
    const shills = Array.from({ length: options.shillsPerSeller }, (_, i) => {
      const shill = makeShill(ids, rng, s * 10 + i);
      if (i % 2 === 0) shill.signupIp = seller.signupIp;
      users.push(shill);
      return shill;
    });
    users.push(pacer);

    for (let a = 0; a < perSeller[s]; a++) {
      const auctionId = ++auctionIndex;
      const ctx: RunContext = {
        state: createAuctionState(STARTING_PRICE),
        bids: [],
        rng,
        atMs: BASE_MS + auctionIndex * DAY_MS,
      };
      const participants = new Set<number>();
      const honest = Array.from({ length: rng.int(3, 6) }, () => {
        const user = makeHonest(ids, rng);
        users.push(user);
        return user;
      });

      runHonestBids(ctx, honest, participants);
      runShillBursts(ctx, shills, pacer, participants);

      // The pacer wins one increment above the last shill bid (R4 for the shill).
      ctx.atMs += 2_000;
      applyAction(ctx, {
        type: 'MAX',
        bidderId: pacer.id,
        amount: ctx.state.currentPrice + 50 * inc(Math.max(1, ctx.state.currentPrice)),
        at: ctx.atMs,
      });
      participants.add(pacer.id);

      const winnerId = ctx.state.leaderId;
      auctions.push({
        id: auctionId,
        seller,
        startingPrice: STARTING_PRICE,
        bids: ctx.bids,
        finalPrice: ctx.state.currentPrice,
        winnerId,
        participants,
        shills: new Set(shills.map((shill) => shill.id)),
      });

      for (const userId of participants) {
        const key = `${userId}:${seller.id}`;
        const set = userAuctionsBySeller.get(key) ?? new Set<number>();
        set.add(auctionId);
        userAuctionsBySeller.set(key, set);
      }
      if (winnerId !== null) {
        const key = `${winnerId}:${seller.id}`;
        winsBySeller.set(key, (winsBySeller.get(key) ?? 0) + 1);
      }
    }
  }

  return scoreSimulation(
    {
      auctions,
      users,
      usersById: new Map(users.map((u) => [u.id, u])),
      sellerAuctionsTotal,
      userAuctionsBySeller,
      winsBySeller,
    },
    options.fraud,
  );
}

function runHonestBids(ctx: RunContext, honest: SimUser[], participants: Set<number>): void {
  for (const user of honest) {
    const valuation = STARTING_PRICE * ctx.rng.int(2, 6);
    const actions = ctx.rng.int(1, 3);
    for (let i = 0; i < actions; i++) {
      ctx.atMs += ctx.rng.int(2_000, 20_000);
      const minimum = minNext(ctx.state);
      const action: BidAction =
        ctx.rng.int(1, 100) <= 50
          ? {
              type: 'MANUAL',
              bidderId: user.id,
              amount: Math.max(minimum, Math.min(valuation, minimum)),
              at: ctx.atMs,
            }
          : {
              type: 'MAX',
              bidderId: user.id,
              amount: Math.max(valuation, minimum),
              at: ctx.atMs,
            };
      if (applyAction(ctx, action)) participants.add(user.id);
    }
  }
}

function runShillBursts(
  ctx: RunContext,
  shills: SimUser[],
  pacer: SimUser,
  participants: Set<number>,
): void {
  for (const shill of shills) {
    // Every shill pushes 10 minimum increments, each right after a pacer bid (R3 + R5).
    for (let i = 0; i < 10; i++) {
      ctx.atMs += ctx.rng.int(500, 1_500);
      if (
        applyAction(ctx, {
          type: 'MANUAL',
          bidderId: pacer.id,
          amount: minNext(ctx.state),
          at: ctx.atMs,
        })
      ) {
        participants.add(pacer.id);
      }

      ctx.atMs += ctx.rng.int(200, 2_500);
      if (
        applyAction(ctx, {
          type: 'MANUAL',
          bidderId: shill.id,
          amount: minNext(ctx.state),
          at: ctx.atMs,
        })
      ) {
        participants.add(shill.id);
      }
    }
  }
}

function distribute(total: number, groups: number): number[] {
  const base = Math.floor(total / groups);
  const remainder = total % groups;
  return Array.from({ length: groups }, (_, i) => base + (i < remainder ? 1 : 0));
}

function scoreSimulation(sim: SimulationResult, fraud: FraudOptions): FraudTestReport {
  const flagged = new Set<string>();
  const signalCounts: Record<FraudRuleId, number> = { R1: 0, R2: 0, R3: 0, R4: 0, R5: 0 };

  for (const auction of sim.auctions) {
    const bidders = new Set<number>([
      ...auction.participants,
      ...auction.bids.map((b) => b.bidderId),
    ]);
    for (const userId of bidders) {
      const user = sim.usersById.get(userId);
      if (!user) continue;
      const features = featuresForAuction(auction, user, sim, fraud);
      const evaluation = evaluateFraud(features, fraud);
      for (const signal of evaluation.signals) signalCounts[signal.rule]++;
      if (evaluation.flagged) flagged.add(`${auction.id}:${userId}`);
    }
  }

  let planted = 0;
  let caught = 0;
  for (const auction of sim.auctions) {
    for (const shillId of auction.shills) {
      planted++;
      if (flagged.has(`${auction.id}:${shillId}`)) caught++;
    }
  }
  const falseAlarms = [...flagged].filter((key) => {
    const [auctionId, userId] = key.split(':').map(Number);
    const auction = sim.auctions.find((a) => a.id === auctionId);
    return !auction || !auction.shills.has(userId);
  }).length;
  const missed = planted - caught;
  const precision = caught + falseAlarms === 0 ? 1 : caught / (caught + falseAlarms);
  const recall = planted === 0 ? 1 : caught / planted;

  return {
    auctions: sim.auctions.length,
    planted,
    caught,
    missed,
    falseAlarms,
    precision,
    recall,
    signalCounts,
  };
}

function featuresForAuction(
  auction: SimAuction,
  user: SimUser,
  sim: SimulationResult,
  fraud: FraudOptions,
): FraudFeatures {
  const rows = auction.bids;
  const userRows = rows.filter((bid) => bid.bidderId === user.id);
  let runningPrice = 0;
  let hasBids = false;
  let minIncrementBidCount = 0;

  rows.forEach((bid) => {
    const expected = hasBids ? runningPrice + inc(runningPrice) : auction.startingPrice;
    if (bid.bidderId === user.id && bid.amount === expected) minIncrementBidCount++;
    runningPrice = bid.amount;
    hasBids = true;
  });

  const delays: number[] = [];
  rows.forEach((bid, index) => {
    if (bid.bidderId !== user.id) return;
    const previous = index > 0 ? rows[index - 1] : null;
    if (previous && previous.bidderId !== user.id) {
      delays.push(Math.max(0, bid.atMs - previous.atMs));
    }
  });
  delays.sort((a, b) => a - b);
  const medianDelaySec =
    delays.length === 0
      ? null
      : delays.length % 2 === 1
        ? delays[Math.floor(delays.length / 2)] / 1000
        : (delays[delays.length / 2 - 1] + delays[delays.length / 2]) / 2000;

  const times = userRows.map((bid) => bid.atMs).sort((a, b) => a - b);
  const windowMs = fraud.rules.r5WindowMin * 60_000;
  const anchor = times.length > 0 ? times[times.length - 1] : 0;
  const bidsInWindowCount = times.filter((t) => t >= anchor - windowMs).length;
  const highestBid = userRows.length === 0 ? null : Math.max(...userRows.map((b) => b.amount));
  const participation = sim.userAuctionsBySeller.get(`${user.id}:${auction.seller.id}`)?.size ?? 0;
  const wins = sim.winsBySeller.get(`${user.id}:${auction.seller.id}`) ?? 0;

  return {
    sellerId: auction.seller.id,
    userId: user.id,
    sharesSignupIp:
      auction.seller.signupIp !== '' &&
      user.signupIp !== '' &&
      auction.seller.signupIp === user.signupIp,
    sharesCardFingerprint:
      auction.seller.cardFingerprint !== null &&
      user.cardFingerprint !== null &&
      auction.seller.cardFingerprint === user.cardFingerprint,
    sellerAuctionsParticipated: participation,
    sellerAuctionsTotal: sim.sellerAuctionsTotal.get(auction.seller.id) ?? 0,
    winsFromSeller: wins,
    bidCount: userRows.length,
    minIncrementBidCount,
    minIncrementMedianDelaySec: medianDelaySec,
    highestBid,
    finalPrice: auction.finalPrice,
    accountAgeMinutes: user.accountAgeMinutes,
    bidsInWindowCount,
  };
}
