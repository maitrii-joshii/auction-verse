/**
 * Automation queue contract. This must stay in sync with `backend/src/engine/jobs.ts`
 * (AUTOMATION_QUEUE, EmailJob, RelistSuggestion): the backend worker enqueues the jobs and this
 * service consumes them (§3.2, §7.8). Duplicated on purpose — the two packages are built and shipped
 * independently, so they cannot import each other's sources.
 */

export const AUTOMATION_QUEUE = 'automation-email';

export type EmailKind = 'WINNER' | 'INVOICE' | 'PAYOUT' | 'RELIST' | 'OFFER';

export interface RelistSuggestion {
  startPrice: number | null;
  reserveHint: number | null;
  highestBid: number | null;
}

export interface EmailJob {
  kind: EmailKind;
  auctionId: number;
  attemptId?: number;
  suggestion?: RelistSuggestion;
}
