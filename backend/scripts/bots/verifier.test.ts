import { describe, expect, it } from 'vitest';
import { verifyLoadTest } from './verifier';
import type {
  AuditAuction,
  AuditBid,
  AuditData,
  AuditMaxBid,
  AuditReceipt,
  BotSend,
  VerifyInput,
  VerifyResult,
} from './types';

/**
 * Unit tests for the load-test verifier (EV-P3-02, EV-P3-05): the verifier must pass a correct log
 * and must catch altered audit data (a removed accepted bid, a seq gap, a wrong final price, a
 * lost bid), exiting non-zero.
 */

const BASE_MS = 1_700_000_000_000;
const iso = (sec: number): string => new Date(BASE_MS + sec * 1000).toISOString();
const at = (sec: number): number => BASE_MS + sec * 1000;

const A = 101;
const B = 102;
const C = 103;

function input(audit: AuditData, sends: BotSend[], lost = 0): VerifyInput {
  return { audit, sends, lost, maxExtensions: 10 };
}

function checkOk(result: VerifyResult, id: string): boolean {
  const check = result.checks.find((c) => c.id === id);
  if (!check) throw new Error(`no check "${id}"`);
  return check.ok;
}

function expectAllPass(result: VerifyResult): void {
  const failed = result.checks.filter((c) => !c.ok);
  expect(failed, JSON.stringify(failed)).toEqual([]);
  expect(result.ok).toBe(true);
}

/**
 * A hand-built, fully consistent SOLD log (verified by hand against the domain rules):
 *   A max 5000 -> price 1000, leader A            (seq 1)
 *   B max 4000 -> price 4100, leader A            (seq 2,3)
 *   C manual 4200 -> price 4300, leader A (wins)  (seq 4,5)
 */
function soldFixture(): { audit: AuditData; sends: BotSend[] } {
  const bids: AuditBid[] = [
    {
      id: 1,
      auctionId: 1,
      bidderId: A,
      amount: 1_000,
      kind: 'PROXY',
      seq: 1,
      clientBidId: 'a1',
      status: 'VALID',
      createdAt: iso(1),
    },
    {
      id: 2,
      auctionId: 1,
      bidderId: B,
      amount: 4_000,
      kind: 'PROXY',
      seq: 2,
      clientBidId: 'b1',
      status: 'VALID',
      createdAt: iso(2),
    },
    {
      id: 3,
      auctionId: 1,
      bidderId: A,
      amount: 4_100,
      kind: 'PROXY',
      seq: 3,
      clientBidId: null,
      status: 'VALID',
      createdAt: iso(2),
    },
    {
      id: 4,
      auctionId: 1,
      bidderId: C,
      amount: 4_200,
      kind: 'MANUAL',
      seq: 4,
      clientBidId: 'c1',
      status: 'VALID',
      createdAt: iso(3),
    },
    {
      id: 5,
      auctionId: 1,
      bidderId: A,
      amount: 4_300,
      kind: 'PROXY',
      seq: 5,
      clientBidId: null,
      status: 'VALID',
      createdAt: iso(3),
    },
  ];
  const maxBids: AuditMaxBid[] = [
    { auctionId: 1, bidderId: A, maxAmount: 5_000, setAt: iso(1), active: true },
    { auctionId: 1, bidderId: B, maxAmount: 4_000, setAt: iso(2), active: true },
  ];
  const receipts: AuditReceipt[] = [
    {
      bidderId: A,
      clientBidId: 'a1',
      request: { kind: 'MAX', amount: 5_000, atMs: at(1) },
      ack: { status: 'ACCEPTED', seq: 1, version: 1, instanceId: 'api-1' },
    },
    {
      bidderId: B,
      clientBidId: 'b1',
      request: { kind: 'MAX', amount: 4_000, atMs: at(2) },
      ack: { status: 'ACCEPTED', seq: 2, version: 2, instanceId: 'api-2' },
    },
    {
      bidderId: C,
      clientBidId: 'c1',
      request: { kind: 'MANUAL', amount: 4_200, atMs: at(3) },
      ack: { status: 'ACCEPTED', seq: 4, version: 3, instanceId: 'api-1' },
    },
  ];
  const auction: AuditAuction = {
    id: 1,
    startingPrice: 1_000,
    reservePrice: null,
    currentPrice: 4_300,
    leaderId: A,
    bidSeq: 5,
    version: 3,
    extensionCount: 0,
    status: 'ENDED',
    outcome: 'SOLD',
    winnerId: A,
    finalPrice: 4_300,
  };
  const sends: BotSend[] = [
    {
      bidderId: A,
      clientBidId: 'a1',
      event: 'maxbid:set',
      amount: 5_000,
      ack: { status: 'ACCEPTED', seq: 1, version: 1, instanceId: 'api-1' },
      latencyMs: 10,
    },
    {
      bidderId: B,
      clientBidId: 'b1',
      event: 'maxbid:set',
      amount: 4_000,
      ack: { status: 'ACCEPTED', seq: 2, version: 2, instanceId: 'api-2' },
      latencyMs: 20,
    },
    {
      bidderId: C,
      clientBidId: 'c1',
      event: 'bid:place',
      amount: 4_200,
      ack: { status: 'ACCEPTED', seq: 4, version: 3, instanceId: 'api-1' },
      latencyMs: 30,
    },
  ];
  return { audit: { auction, bids, maxBids, receipts }, sends };
}

/**
 * A consistent RESERVE_NOT_MET log (EV-P3-05): the price ends below the reserve, so the correct
 * outcome has no winner. A max 3000 -> 1000; B max 2000 -> 2100; reserve 5000.
 */
function reserveNotMetFixture(): { audit: AuditData; sends: BotSend[] } {
  const bids: AuditBid[] = [
    {
      id: 1,
      auctionId: 1,
      bidderId: A,
      amount: 1_000,
      kind: 'PROXY',
      seq: 1,
      clientBidId: 'a1',
      status: 'VALID',
      createdAt: iso(1),
    },
    {
      id: 2,
      auctionId: 1,
      bidderId: B,
      amount: 2_000,
      kind: 'PROXY',
      seq: 2,
      clientBidId: 'b1',
      status: 'VALID',
      createdAt: iso(2),
    },
    {
      id: 3,
      auctionId: 1,
      bidderId: A,
      amount: 2_100,
      kind: 'PROXY',
      seq: 3,
      clientBidId: null,
      status: 'VALID',
      createdAt: iso(2),
    },
  ];
  const maxBids: AuditMaxBid[] = [
    { auctionId: 1, bidderId: A, maxAmount: 3_000, setAt: iso(1), active: true },
    { auctionId: 1, bidderId: B, maxAmount: 2_000, setAt: iso(2), active: true },
  ];
  const receipts: AuditReceipt[] = [
    {
      bidderId: A,
      clientBidId: 'a1',
      request: { kind: 'MAX', amount: 3_000, atMs: at(1) },
      ack: { status: 'ACCEPTED', seq: 1, version: 1, instanceId: 'api-1' },
    },
    {
      bidderId: B,
      clientBidId: 'b1',
      request: { kind: 'MAX', amount: 2_000, atMs: at(2) },
      ack: { status: 'ACCEPTED', seq: 2, version: 2, instanceId: 'api-2' },
    },
  ];
  const auction: AuditAuction = {
    id: 1,
    startingPrice: 1_000,
    reservePrice: 5_000,
    currentPrice: 2_100,
    leaderId: A,
    bidSeq: 3,
    version: 2,
    extensionCount: 0,
    status: 'ENDED',
    outcome: 'RESERVE_NOT_MET',
    winnerId: null,
    finalPrice: 2_100,
  };
  const sends: BotSend[] = [
    {
      bidderId: A,
      clientBidId: 'a1',
      event: 'maxbid:set',
      amount: 3_000,
      ack: { status: 'ACCEPTED', seq: 1, version: 1, instanceId: 'api-1' },
      latencyMs: 10,
    },
    {
      bidderId: B,
      clientBidId: 'b1',
      event: 'maxbid:set',
      amount: 2_000,
      ack: { status: 'ACCEPTED', seq: 2, version: 2, instanceId: 'api-2' },
      latencyMs: 20,
    },
  ];
  return { audit: { auction, bids, maxBids, receipts }, sends };
}

describe('verifyLoadTest — a correct log passes', () => {
  it('passes every check on a SOLD log', () => {
    const { audit, sends } = soldFixture();
    expectAllPass(verifyLoadTest(input(audit, sends)));
  });
});

describe('verifyLoadTest — EV-P3-02 detects altered audit data', () => {
  it('detects a removed accepted bid (seq gap)', () => {
    const { audit, sends } = soldFixture();
    audit.bids = audit.bids.filter((b) => b.seq !== 3);
    const result = verifyLoadTest(input(audit, sends));
    expect(result.ok).toBe(false);
    expect(checkOk(result, 'seq-contiguous')).toBe(false);
    expect(checkOk(result, 'replay-match')).toBe(false);
  });

  it('detects a seq gap', () => {
    const { audit, sends } = soldFixture();
    audit.bids = audit.bids.map((b) => (b.seq === 5 ? { ...b, seq: 7 } : b));
    const result = verifyLoadTest(input(audit, sends));
    expect(result.ok).toBe(false);
    expect(checkOk(result, 'seq-contiguous')).toBe(false);
  });

  it('detects a wrong final price', () => {
    const { audit, sends } = soldFixture();
    audit.auction.finalPrice = 9_999;
    const result = verifyLoadTest(input(audit, sends));
    expect(result.ok).toBe(false);
    expect(checkOk(result, 'outcome-valid')).toBe(false);
    expect(checkOk(result, 'replay-match')).toBe(false);
  });

  it('detects a bid that got no ack', () => {
    const { audit, sends } = soldFixture();
    const result = verifyLoadTest(input(audit, sends, 1));
    expect(result.ok).toBe(false);
    expect(checkOk(result, 'sent-eq-acked')).toBe(false);
  });

  it('detects traffic that only reached one instance', () => {
    const { audit, sends } = soldFixture();
    const single = sends.map((s) => ({ ...s, ack: { ...s.ack, instanceId: 'api-1' } }));
    const result = verifyLoadTest(input(audit, single));
    expect(result.ok).toBe(false);
    expect(checkOk(result, 'both-instances')).toBe(false);
  });
});

describe('verifyLoadTest — EV-P3-05 reserve not met is a valid outcome', () => {
  it('passes with no winner', () => {
    const { audit, sends } = reserveNotMetFixture();
    expect(audit.auction.outcome).toBe('RESERVE_NOT_MET');
    expect(audit.auction.winnerId).toBeNull();
    expectAllPass(verifyLoadTest(input(audit, sends)));
  });
});
