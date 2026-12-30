import { Prisma, type PrismaClient } from '@prisma/client';
import type { Logger } from '../logger';
import { collectFraudFeatures } from './features';
import { evaluateFraud, type FraudEvaluation, type FraudOptions } from './rules';

export interface FraudServiceDeps {
  prisma: PrismaClient;
  logger: Logger;
  options: FraudOptions;
}

export interface FraudScoreResult {
  userId: number;
  evaluation: FraudEvaluation;
  alertId: number | null;
}

/**
 * Fraud scoring worker logic (P5.7, §7.7): scores one bidder on one auction, and at close scores
 * every bidder with a valid bid. When the score reaches the threshold, exactly one OPEN alert per
 * (user, auction) is kept and updated with the latest score, signals and explanation (OP-10).
 */
export class FraudService {
  constructor(private readonly deps: FraudServiceDeps) {}

  async scoreBid(auctionId: number, bidderId: number): Promise<FraudScoreResult | null> {
    return this.scoreUser(auctionId, bidderId);
  }

  async scoreClose(auctionId: number): Promise<FraudScoreResult[]> {
    const rows = await this.deps.prisma.bid.findMany({
      where: { auctionId, status: 'VALID' },
      distinct: ['bidderId'],
      select: { bidderId: true },
    });
    const results: FraudScoreResult[] = [];
    for (const row of rows) {
      const result = await this.scoreUser(auctionId, row.bidderId);
      if (result) results.push(result);
    }
    return results;
  }

  private async scoreUser(auctionId: number, userId: number): Promise<FraudScoreResult | null> {
    const features = await collectFraudFeatures(
      this.deps.prisma,
      auctionId,
      userId,
      undefined,
      this.deps.options.rules.r5WindowMin,
    );
    if (!features) return null;

    const evaluation = evaluateFraud(features, this.deps.options);
    if (!evaluation.flagged) return { userId, evaluation, alertId: null };

    const data = {
      score: evaluation.score,
      signals: evaluation.signals as unknown as Prisma.InputJsonValue,
      explanation: evaluation.explanation,
    };
    const existing = await this.deps.prisma.fraudAlert.findFirst({
      where: { userId, auctionId, status: 'OPEN' },
      select: { id: true },
    });

    const alert = existing
      ? await this.deps.prisma.fraudAlert.update({ where: { id: existing.id }, data })
      : await this.createOpenAlert(auctionId, userId, data);

    this.deps.logger.info(
      { auctionId, userId, score: evaluation.score, alertId: alert.id },
      'fraud alert raised/updated',
    );
    return { userId, evaluation, alertId: alert.id };
  }

  private async createOpenAlert(
    auctionId: number,
    userId: number,
    data: { score: number; signals: Prisma.InputJsonValue; explanation: string },
  ) {
    try {
      return await this.deps.prisma.fraudAlert.create({
        data: { auctionId, userId, status: 'OPEN', ...data },
      });
    } catch (err) {
      // A concurrent score for the same (user, auction) won the partial unique index: update it.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const open = await this.deps.prisma.fraudAlert.findFirstOrThrow({
          where: { userId, auctionId, status: 'OPEN' },
        });
        return this.deps.prisma.fraudAlert.update({ where: { id: open.id }, data });
      }
      throw err;
    }
  }
}
