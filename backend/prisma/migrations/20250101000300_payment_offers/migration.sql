-- P6 (payments + automation): an offered attempt (rank >= 2 in the next-highest-bidder flow)
-- expires at this time (OFFER_TTL_SEC, §7.8). Null for the rank-1 (winner) attempt.
ALTER TABLE "payment_attempts" ADD COLUMN "offer_expires_at" TIMESTAMPTZ(3);

-- Offers are looked up by status (pending/offered) and by auction in the payment flow.
CREATE INDEX "payment_attempts_status_idx" ON "payment_attempts"("status");

-- Money is integer cents and must be positive; rank starts at 1.
ALTER TABLE "payment_attempts"
  ADD CONSTRAINT "payment_attempts_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "payment_attempts_rank_positive" CHECK ("rank" > 0);
