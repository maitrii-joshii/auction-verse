import type { PrismaClient } from '@prisma/client';
import type { Logger } from '../logger';
import type { PaymentJob } from '../engine/jobs';
import type { JobQueues } from '../engine/queues';
import type { Publisher } from '../engine/publisher';
import { dbNow } from '../engine/snapshot';
import { AppError } from '../http/errors';
import { findComparables, medianCents } from '../ai/comparables';
import { rankCandidates, highestBid as maxBidAmount, type ValidBid } from './candidates';
import { isOfferActionable, isOfferExpired, type AttemptStatus } from './offers';
import { relistSuggestion } from './relist';
import type { StripeGateway } from './stripe';

export interface PaymentServiceDeps {
  prisma: PrismaClient;
  stripe: StripeGateway;
  queues: JobQueues;
  publisher: Publisher;
  logger: Logger;
  /** From config.payments: enabled, offerTtlSec, publishableKey. */
  payments: { enabled: boolean; offerTtlSec: number; publishableKey: string | undefined };
  comparablesK: number;
}

export interface WalletOffer {
  id: number;
  auctionId: number;
  auctionTitle: string;
  amount: number;
  rank: number;
  offerExpiresAt: string | null;
  createdAt: string;
}

/** One row in the bidder's payment history (any status), so the wallet can show what happened. */
export interface WalletAttempt {
  id: number;
  auctionId: number;
  auctionTitle: string;
  amount: number;
  rank: number;
  status: AttemptStatus;
  offerExpiresAt: string | null;
  createdAt: string;
}

export interface WalletView {
  paymentsEnabled: boolean;
  hasCard: boolean;
  cardFingerprint: string | null;
  /** Brand and last four digits of the saved card (best-effort, read from Stripe). */
  cardBrand: string | null;
  cardLast4: string | null;
  /** Live, actionable offers (OFFERED and not yet expired). */
  offers: WalletOffer[];
  /** Recent payment attempts of any status, newest first (winner charges, offers, declines, ...). */
  history: WalletAttempt[];
}

export interface SetupIntentResult {
  available: boolean;
  reason?: 'PAYMENTS_DISABLED' | 'STRIPE_NOT_CONFIGURED' | 'STRIPE_ERROR';
  setupIntentId?: string;
  clientSecret?: string | null;
  publishableKey?: string;
}

export type ChargeOutcome = 'SUCCEEDED' | 'FAILED';

/**
 * Payments + fallback flow (P6.1 – P6.6, §7.8):
 *  - card saving through a Stripe SetupIntent (Stripe Elements on the /wallet page);
 *  - the payment worker charges the winner off-session, and on failure offers the item to the next
 *    distinct eligible bidder at their highest valid bid (skipping suspended users);
 *  - an offer can be accepted or declined, and expires after OFFER_TTL_SEC;
 *  - when nobody is left, the auction is treated as unsold and a relisting email is enqueued.
 *
 * When payments are disabled or no Stripe key is set, every payment step is skipped and logged; the
 * relisting email (which needs no Stripe) is still sent (EC-P6-11).
 */
export class PaymentService {
  constructor(private readonly deps: PaymentServiceDeps) {}

  /** Worker entry point for the `payment` queue. */
  async handleJob(job: PaymentJob): Promise<string> {
    try {
      switch (job.action) {
        case 'start':
          return await this.startPayment(job.auctionId);
        case 'expire':
          return job.attemptId !== undefined
            ? await this.expireOffer(job.auctionId, job.attemptId)
            : 'SKIPPED';
        case 'relist':
          await this.relist(job.auctionId);
          return 'RELISTED';
      }
    } catch (err) {
      // Unexpected error (for example the database is briefly unreachable): log it and rethrow so
      // BullMQ retries. Every step is idempotent (attempt statuses + Stripe idempotency keys).
      this.deps.logger.error(
        { err: (err as Error).message, auctionId: job.auctionId, action: job.action },
        'payment job failed; will retry',
      );
      throw err;
    }
  }

  /** GET /wallet: card status and the bidder's live offers (P6.5). */
  async getWallet(userId: number): Promise<WalletView> {
    const user = await this.deps.prisma.user.findUnique({
      where: { id: userId },
      select: { paymentMethodId: true, cardFingerprint: true },
    });
    // Best-effort: show the saved card's brand/last4. A Stripe hiccup must not break the page.
    let cardBrand: string | null = null;
    let cardLast4: string | null = null;
    if (user?.paymentMethodId && this.deps.stripe.configured) {
      const pm = await this.deps.stripe.retrievePaymentMethod(user.paymentMethodId);
      cardBrand = pm?.brand ?? null;
      cardLast4 = pm?.last4 ?? null;
    }
    return {
      paymentsEnabled: this.deps.payments.enabled,
      hasCard: user?.paymentMethodId != null,
      cardFingerprint: user?.cardFingerprint ?? null,
      cardBrand,
      cardLast4,
      offers: await this.listOffers(userId),
      history: await this.listHistory(userId),
    };
  }

  /** The bidder's recent payment attempts of any status, newest first (winner charge, offers, ...). */
  async listHistory(userId: number): Promise<WalletAttempt[]> {
    const rows = await this.deps.prisma.paymentAttempt.findMany({
      where: { bidderId: userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: { auction: { select: { title: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      auctionId: r.auctionId,
      auctionTitle: r.auction.title,
      amount: r.amount,
      rank: r.rank,
      status: r.status,
      offerExpiresAt: r.offerExpiresAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** POST /payments/setup-intent: create/reuse the Stripe customer and start a SetupIntent (P6.1). */
  async startSetup(userId: number): Promise<SetupIntentResult> {
    if (!this.deps.payments.enabled) return { available: false, reason: 'PAYMENTS_DISABLED' };
    if (!this.deps.stripe.configured) return { available: false, reason: 'STRIPE_NOT_CONFIGURED' };

    const user = await this.deps.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, stripeCustomerId: true },
    });
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');

    let customerId = user.stripeCustomerId;
    if (!customerId) {
      const customer = await this.deps.stripe.createCustomer(user.email, `customer_${userId}`);
      if (!customer) return { available: false, reason: 'STRIPE_ERROR' };
      customerId = customer.id;
      await this.deps.prisma.user.update({
        where: { id: userId },
        data: { stripeCustomerId: customerId },
      });
    }

    const intent = await this.deps.stripe.createSetupIntent(customerId);
    if (!intent) return { available: false, reason: 'STRIPE_ERROR' };
    return {
      available: true,
      setupIntentId: intent.id,
      clientSecret: intent.clientSecret,
      publishableKey: this.deps.payments.publishableKey,
    };
  }

  /**
   * POST /payments/confirm-setup: only a succeeded SetupIntent saves a payment method (EC-P6-15: an
   * abandoned setup leaves the bidder without a card, so bidding stays blocked).
   */
  async confirmSetup(
    userId: number,
    setupIntentId: string,
  ): Promise<{ saved: boolean; reason?: string; cardFingerprint: string | null }> {
    if (!this.deps.stripe.configured) {
      return { saved: false, reason: 'STRIPE_NOT_CONFIGURED', cardFingerprint: null };
    }
    const intent = await this.deps.stripe.retrieveSetupIntent(setupIntentId);
    if (!intent || intent.status !== 'succeeded' || !intent.paymentMethodId) {
      return { saved: false, reason: 'SETUP_NOT_SUCCEEDED', cardFingerprint: null };
    }
    const pm = await this.deps.stripe.retrievePaymentMethod(intent.paymentMethodId);
    await this.deps.prisma.user.update({
      where: { id: userId },
      data: { paymentMethodId: intent.paymentMethodId, cardFingerprint: pm?.fingerprint ?? null },
    });
    return { saved: true, cardFingerprint: pm?.fingerprint ?? null };
  }

  /** Live (non-expired) offers for a bidder, newest first. */
  async listOffers(userId: number): Promise<WalletOffer[]> {
    const now = await dbNow(this.deps.prisma);
    const rows = await this.deps.prisma.paymentAttempt.findMany({
      where: { bidderId: userId, status: 'OFFERED' },
      orderBy: { createdAt: 'desc' },
      include: { auction: { select: { title: true } } },
    });
    return rows
      .filter((r) => !isOfferExpired({ status: r.status, offerExpiresAt: r.offerExpiresAt }, now))
      .map((r) => ({
        id: r.id,
        auctionId: r.auctionId,
        auctionTitle: r.auction.title,
        amount: r.amount,
        rank: r.rank,
        offerExpiresAt: r.offerExpiresAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      }));
  }

  /** POST /offers/:id/accept: charge the offered bidder (P6.3, EC-P6-08, EC-P6-09). */
  async acceptOffer(userId: number, attemptId: number): Promise<{ status: AttemptStatus }> {
    const attempt = await this.loadOwnedOffer(userId, attemptId);
    const auction = await this.deps.prisma.auction.findUniqueOrThrow({
      where: { id: attempt.auctionId },
    });
    const now = await dbNow(this.deps.prisma);
    const state = { status: attempt.status, offerExpiresAt: attempt.offerExpiresAt };
    if (!isOfferActionable(state, now)) {
      if (isOfferExpired(state, now)) {
        await this.expireOffer(attempt.auctionId, attempt.id);
        throw new AppError(409, 'OFFER_EXPIRED', 'This offer has expired');
      }
      throw new AppError(409, 'OFFER_NOT_ACTIVE', `Offer is ${attempt.status}`);
    }
    const outcome = await this.charge(auction, attempt);
    if (outcome === 'SUCCEEDED') return { status: 'SUCCEEDED' };
    await this.offerFallback(attempt.auctionId, attempt.rank + 1, now);
    return { status: 'FAILED' };
  }

  /** POST /offers/:id/decline: the bidder passes; the item moves to the next candidate (EC-P6-04). */
  async declineOffer(userId: number, attemptId: number): Promise<{ status: AttemptStatus }> {
    const attempt = await this.loadOwnedOffer(userId, attemptId);
    if (attempt.status !== 'OFFERED') {
      throw new AppError(409, 'OFFER_NOT_ACTIVE', `Offer is ${attempt.status}`);
    }
    const now = await dbNow(this.deps.prisma);
    await this.deps.prisma.paymentAttempt.update({
      where: { id: attempt.id },
      data: { status: 'DECLINED' },
    });
    await this.offerFallback(attempt.auctionId, attempt.rank + 1, now);
    return { status: 'DECLINED' };
  }

  /** `start` job: charge the winner, then run the fallback flow when the charge fails (P6.3). */
  private async startPayment(auctionId: number): Promise<string> {
    const auction = await this.deps.prisma.auction.findUnique({ where: { id: auctionId } });
    if (
      !auction ||
      auction.status !== 'ENDED' ||
      auction.outcome !== 'SOLD' ||
      auction.winnerId === null
    ) {
      return 'SKIPPED';
    }
    if (!this.deps.payments.enabled) {
      this.deps.logger.info({ auctionId }, 'payment skipped: PAYMENTS_ENABLED is false');
      return 'SKIPPED';
    }
    if (!this.deps.stripe.configured) {
      this.deps.logger.info({ auctionId }, 'payment skipped: no Stripe key');
      return 'SKIPPED';
    }

    const now = await dbNow(this.deps.prisma);
    const existing = await this.deps.prisma.paymentAttempt.findUnique({
      where: { auctionId_rank: { auctionId, rank: 1 } },
    });
    // A retried job must never charge again (EC-P6-06): only a fresh/again-pending attempt is charged.
    if (existing) {
      if (existing.status === 'SUCCEEDED') return 'ALREADY_SUCCEEDED';
      if (existing.status !== 'PENDING') {
        await this.offerFallback(auctionId, 2, now);
        return existing.status;
      }
    }

    const attempt =
      existing ??
      (await this.deps.prisma.paymentAttempt.create({
        data: {
          auctionId,
          bidderId: auction.winnerId,
          amount: auction.finalPrice ?? auction.currentPrice,
          rank: 1,
          status: 'PENDING',
        },
      }));

    const outcome = await this.charge(auction, attempt);
    if (outcome === 'SUCCEEDED') return 'SUCCEEDED';
    await this.offerFallback(auctionId, 2, now);
    return 'FAILED';
  }

  /** `expire` job: expire an OFFERED attempt whose TTL passed and move to the next candidate. */
  private async expireOffer(auctionId: number, attemptId: number): Promise<string> {
    const attempt = await this.deps.prisma.paymentAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.auctionId !== auctionId || attempt.status !== 'OFFERED') return 'SKIPPED';
    const now = await dbNow(this.deps.prisma);
    if (attempt.offerExpiresAt && now < attempt.offerExpiresAt.getTime()) {
      // Timer jitter: the offer is still live, so re-schedule for the real deadline.
      await this.deps.queues.scheduleOfferExpiry(
        auctionId,
        attempt.id,
        attempt.offerExpiresAt.getTime(),
        now,
      );
      return 'RESCHEDULED';
    }
    await this.deps.prisma.paymentAttempt.update({
      where: { id: attempt.id },
      data: { status: 'EXPIRED' },
    });
    await this.offerFallback(auctionId, attempt.rank + 1, now);
    return 'EXPIRED';
  }

  /**
   * Charge one attempt off-session (idempotency key `payment_attempt:{id}`, OP-6). Skips an attempt
   * that already SUCCEEDED, so a retried job can never charge twice (EC-P6-06). On success, enqueues
   * the winner, invoice and seller payout emails.
   */
  private async charge(
    auction: { id: number; title: string; sellerId: number },
    attempt: { id: number; bidderId: number; amount: number; rank: number; status: AttemptStatus },
  ): Promise<ChargeOutcome> {
    if (attempt.status === 'SUCCEEDED') return 'SUCCEEDED';

    const bidder = await this.deps.prisma.user.findUnique({
      where: { id: attempt.bidderId },
      select: { email: true, paymentMethodId: true, stripeCustomerId: true },
    });
    if (!bidder?.paymentMethodId) {
      await this.markFailed(attempt.id, null);
      this.deps.logger.warn({ attemptId: attempt.id }, 'payment failed: bidder has no saved card');
      return 'FAILED';
    }

    let customerId = bidder.stripeCustomerId;
    if (!customerId) {
      const customer = await this.deps.stripe.createCustomer(
        bidder.email,
        `customer_${attempt.bidderId}`,
      );
      if (!customer) {
        await this.markFailed(attempt.id, null);
        return 'FAILED';
      }
      customerId = customer.id;
      await this.deps.prisma.user.update({
        where: { id: attempt.bidderId },
        data: { stripeCustomerId: customerId },
      });
      await this.deps.stripe.attachPaymentMethod(customerId, bidder.paymentMethodId);
    }

    const result = await this.deps.stripe.charge({
      amount: attempt.amount,
      customerId,
      paymentMethodId: bidder.paymentMethodId,
      idempotencyKey: `payment_attempt:${attempt.id}`,
      description: `AuctionVerse #${auction.id}: ${auction.title}`,
    });

    if (result?.status === 'succeeded') {
      await this.deps.prisma.paymentAttempt.update({
        where: { id: attempt.id },
        data: { status: 'SUCCEEDED', stripePaymentIntentId: result.id },
      });
      // A fallback buyer (rank >= 2) becomes the auction's winner, so the room and the listings show
      // the bidder who actually paid instead of the one whose charge failed (P6.3).
      if (attempt.rank >= 2) await this.promoteBuyer(auction.id, attempt.bidderId, attempt.amount);
      await Promise.all([
        this.deps.queues.enqueueEmail({ kind: 'WINNER', auctionId: auction.id, attemptId: attempt.id }),
        this.deps.queues.enqueueEmail({ kind: 'INVOICE', auctionId: auction.id, attemptId: attempt.id }),
        this.deps.queues.enqueueEmail({ kind: 'PAYOUT', auctionId: auction.id, attemptId: attempt.id }),
      ]);
      this.deps.logger.info(
        { auctionId: auction.id, attemptId: attempt.id, amount: attempt.amount },
        'payment succeeded',
      );
      return 'SUCCEEDED';
    }

    await this.markFailed(attempt.id, result?.id ?? null);
    this.deps.logger.warn(
      { attemptId: attempt.id, reason: result?.failureMessage ?? 'unreachable' },
      'payment failed',
    );
    return 'FAILED';
  }

  /**
   * Offer the item to the next distinct eligible bidder at their highest valid bid, starting at
   * `nextRank` (rank 2 = first fallback). Ranks that already have a terminal attempt are skipped;
   * when no eligible candidate is left, the item is treated as unsold → relisting email (EC-P6-05).
   */
  private async offerFallback(auctionId: number, nextRank: number, now: number): Promise<void> {
    const auction = await this.deps.prisma.auction.findUnique({ where: { id: auctionId } });
    if (!auction) return;

    const candidates = await this.loadCandidates(
      auctionId,
      auction.sellerId,
      auction.winnerId,
      auction.reservePrice,
    );
    for (let rank = nextRank; ; rank++) {
      const candidate = candidates.find((c) => c.rank === rank - 1);
      if (!candidate) {
        await this.relist(auctionId);
        return;
      }
      const existing = await this.deps.prisma.paymentAttempt.findUnique({
        where: { auctionId_rank: { auctionId, rank } },
      });
      if (existing) {
        if (existing.status === 'OFFERED') {
          if (existing.offerExpiresAt) {
            await this.deps.queues.scheduleOfferExpiry(
              auctionId,
              existing.id,
              existing.offerExpiresAt.getTime(),
              now,
            );
          }
          return;
        }
        if (existing.status === 'SUCCEEDED') return;
        continue; // FAILED / DECLINED / EXPIRED → try the next rank
      }

      const expiresAt = new Date(now + this.deps.payments.offerTtlSec * 1000);
      const created = await this.deps.prisma.paymentAttempt.create({
        data: {
          auctionId,
          bidderId: candidate.bidderId,
          amount: candidate.amount,
          rank,
          status: 'OFFERED',
          offerExpiresAt: expiresAt,
        },
      });
      await this.deps.queues.scheduleOfferExpiry(auctionId, created.id, expiresAt.getTime(), now);
      // Notify the offered bidder by email so the offer is not missed before it expires (§7.8).
      await this.deps.queues.enqueueEmail({ kind: 'OFFER', auctionId, attemptId: created.id });
      this.deps.logger.info(
        { auctionId, rank, bidderId: candidate.bidderId, amount: candidate.amount },
        'payment offered to next bidder',
      );
      return;
    }
  }

  /** Compute the relisting suggestion and enqueue the seller's relisting email (P6.4, EV-P6-17). */
  private async relist(auctionId: number): Promise<void> {
    const auction = await this.deps.prisma.auction.findUnique({
      where: { id: auctionId },
      select: { id: true, category: true, title: true },
    });
    if (!auction) return;

    const bids = await this.deps.prisma.bid.findMany({
      where: { auctionId, status: 'VALID' },
      select: { bidderId: true, amount: true, seq: true },
    });
    const comparables = await findComparables(
      this.deps.prisma,
      auction.category,
      auction.title,
      this.deps.comparablesK,
    );
    const suggestion = relistSuggestion({
      highestBid: maxBidAmount(bids),
      comparablesMedian: medianCents(comparables.map((c) => c.soldPrice)),
    });
    await this.deps.queues.enqueueEmail({ kind: 'RELIST', auctionId, suggestion });
    this.deps.logger.info({ auctionId, suggestion }, 'relisting email enqueued');
  }

  /** Distinct, eligible bidders ordered by highest valid bid (seller, winner and suspended skipped). */
  private async loadCandidates(
    auctionId: number,
    sellerId: number,
    winnerId: number | null,
    reservePrice: number | null,
  ) {
    const bids = await this.deps.prisma.bid.findMany({
      where: { auctionId, status: 'VALID' },
      select: { bidderId: true, amount: true, seq: true },
    });
    const suspended = await this.deps.prisma.user.findMany({
      where: { status: 'SUSPENDED' },
      select: { id: true },
    });
    const excluded = new Set<number>(suspended.map((u) => u.id));
    if (winnerId !== null) excluded.add(winnerId);
    const validBids: ValidBid[] = bids.map((b) => ({
      bidderId: b.bidderId,
      amount: b.amount,
      seq: b.seq,
    }));
    return rankCandidates(validBids, { sellerId, excluded, reservePrice });
  }

  private async loadOwnedOffer(userId: number, attemptId: number) {
    const attempt = await this.deps.prisma.paymentAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt) throw new AppError(404, 'NOT_FOUND', 'Offer not found');
    if (attempt.bidderId !== userId) {
      // An offer belongs to one bidder only (EC-P6-09).
      throw new AppError(403, 'FORBIDDEN', 'This offer belongs to another bidder');
    }
    return attempt;
  }

  /**
   * Makes a fallback buyer (rank >= 2) the auction's winner and broadcasts the change, so live rooms
   * and the seller's listings show who actually paid instead of the bidder whose charge failed (P6.3).
   * Idempotent: only a SOLD auction is updated, and only when the winner actually changes.
   */
  private async promoteBuyer(auctionId: number, bidderId: number, amount: number): Promise<void> {
    const [auction, bidder] = await Promise.all([
      this.deps.prisma.auction.findUnique({
        where: { id: auctionId },
        select: { version: true, outcome: true, winnerId: true },
      }),
      this.deps.prisma.user.findUnique({ where: { id: bidderId }, select: { displayName: true } }),
    ]);
    if (!auction || auction.outcome !== 'SOLD' || auction.winnerId === bidderId) return;
    const version = auction.version + 1;
    await this.deps.prisma.auction.update({
      where: { id: auctionId },
      data: { winnerId: bidderId, finalPrice: amount, version },
    });
    this.deps.publisher.auctionEnded({
      auctionId,
      version,
      outcome: 'SOLD',
      finalPrice: amount,
      winnerAlias: bidder?.displayName ?? null,
      serverNow: await dbNow(this.deps.prisma),
    });
    this.deps.logger.info({ auctionId, bidderId, amount }, 'fallback buyer promoted to winner');
  }

  private async markFailed(attemptId: number, paymentIntentId: string | null): Promise<void> {
    await this.deps.prisma.paymentAttempt.update({
      where: { id: attemptId },
      data: {
        status: 'FAILED',
        ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
      },
    });
  }
}

