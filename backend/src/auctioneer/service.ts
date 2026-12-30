import type { PrismaClient } from '@prisma/client';
import type { Logger } from '../logger';
import type { AuctioneerJob } from '../engine/jobs';
import type { AuctioneerSayEvent, Publisher } from '../engine/publisher';
import type { GroqClient, GroqMessage } from '../ai/groq';
import { templateAnnouncement, type TemplateFacts } from './templates';
import { validateAnnouncement, type AnnouncementFacts } from './validator';

const PEOPLE = {
  seller: { select: { displayName: true } },
  leader: { select: { displayName: true } },
  winner: { select: { displayName: true } },
} as const;

export interface AuctioneerDeps {
  prisma: PrismaClient;
  groq: GroqClient;
  publisher: Publisher;
  logger: Logger;
  textModel: string;
  timeoutMs: number;
}

export type SpeakResult =
  | { status: 'SAID'; source: 'LLM' | 'TEMPLATE' }
  | {
      status:
        | 'SKIPPED_NOT_FOUND'
        | 'SKIPPED_NOT_LIVE'
        | 'SKIPPED_STALE'
        | 'SKIPPED_NOT_ENDED'
        | 'SKIPPED_NO_COMMITTED_BID';
    };

/**
 * The verified live auctioneer (P5.5, §7.6):
 *  - every trigger comes from committed state (a bid, the close, an admin correction) or a
 *    time tick whose `ends_at` is still current;
 *  - a stale "new high bid" job is dropped if the price moved on;
 *  - the LLM only rephrases the facts, and its output passes the numeric/alias validator;
 *  - the template is used when there is no key, on timeout, or on any invalid answer.
 */
export class AuctioneerService {
  constructor(private readonly deps: AuctioneerDeps) {}

  async speak(job: AuctioneerJob): Promise<SpeakResult> {
    const auction = await this.deps.prisma.auction.findUnique({
      where: { id: job.auctionId },
      include: PEOPLE,
    });
    if (!auction) return { status: 'SKIPPED_NOT_FOUND' };

    const nowPrice = auction.currentPrice;
    const leaderAlias = auction.leader?.displayName ?? null;

    if (job.type === 'GOING_ONCE' || job.type === 'GOING_TWICE') {
      if (auction.status !== 'LIVE') return { status: 'SKIPPED_NOT_LIVE' };
      if (!auction.endsAt || auction.endsAt.getTime() !== job.endsAtMs) {
        return { status: 'SKIPPED_STALE' };
      }
      if (auction.leaderId === null) return { status: 'SKIPPED_NO_COMMITTED_BID' };
    } else if (job.type === 'ENDED') {
      if (auction.status !== 'ENDED') return { status: 'SKIPPED_NOT_ENDED' };
    } else {
      if (auction.status !== 'LIVE') return { status: 'SKIPPED_NOT_LIVE' };
      // A bid/correction event is stale when a newer version changed the price. The template for
      // the latest committed bid will be produced by the newer job.
      if (job.version !== auction.version && job.price !== nowPrice) {
        return { status: 'SKIPPED_STALE' };
      }
    }

    const templateFacts: TemplateFacts = {
      type: job.type,
      amount:
        job.type === 'ENDED'
          ? auction.finalPrice
          : auction.leaderId !== null && auction.bidSeq > 0
            ? nowPrice
            : null,
      alias: job.type === 'ENDED' ? (auction.winner?.displayName ?? null) : leaderAlias,
      outcome: auction.outcome,
    };

    if (job.type === 'BID' || job.type === 'GOING_ONCE' || job.type === 'GOING_TWICE') {
      if (templateFacts.amount !== null) {
        // The announced amount must be a committed bid row, never a computed or pending value.
        const committed = await this.deps.prisma.bid.findFirst({
          where: {
            auctionId: auction.id,
            status: 'VALID',
            amount: templateFacts.amount,
          },
          select: { id: true },
        });
        if (!committed) return { status: 'SKIPPED_NO_COMMITTED_BID' };
      }
    }

    const template = templateAnnouncement(templateFacts);
    const facts: AnnouncementFacts = {
      amounts: templateFacts.amount === null ? [] : [templateFacts.amount],
      aliases: templateFacts.alias ? [templateFacts.alias] : [],
      maxLength: 240,
    };

    let text = template;
    let source: 'LLM' | 'TEMPLATE' = 'TEMPLATE';
    if (this.deps.groq.available) {
      const raw = await this.deps.groq.complete(
        this.deps.textModel,
        this.buildMessages(templateFacts),
        { timeoutMs: this.deps.timeoutMs, maxTokens: 80, temperature: 0.4 },
      );
      if (raw !== null && validateAnnouncement(raw, facts).ok) {
        text = raw.trim();
        source = 'LLM';
      }
    }

    await this.deps.prisma.announcement.create({
      data: {
        auctionId: auction.id,
        eventVersion: auction.version,
        type: job.type,
        text,
        source,
      },
    });

    const event: AuctioneerSayEvent = {
      auctionId: auction.id,
      text,
      eventVersion: auction.version,
      source,
    };
    this.deps.publisher.auctioneerSay(event);
    this.deps.logger.info(
      { auctionId: auction.id, type: job.type, source, version: auction.version },
      'auctioneer announcement',
    );
    return { status: 'SAID', source };
  }

  private buildMessages(facts: TemplateFacts): GroqMessage[] {
    return [
      {
        role: 'system',
        content: [
          'You are a live auctioneer. Rephrase the given facts in one short, energetic sentence.',
          'Use only the amount and bidder alias in the facts. Never invent a number, a bid, a winner or another name.',
          'Do not use HTML. Maximum 180 characters.',
        ].join(' '),
      },
      {
        role: 'user',
        content: JSON.stringify({
          type: facts.type,
          amountCents: facts.amount,
          bidderAlias: facts.alias,
          outcome: facts.outcome ?? null,
        }),
      },
    ];
  }
}
