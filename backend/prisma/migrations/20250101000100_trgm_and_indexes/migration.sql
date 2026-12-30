-- Enable trigram similarity (comparables for the AI listing assistant, §7.5).
-- If the extension is unavailable this migration fails, and so does the `init` service (EC-P0-11).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- GIN trigram index on sold_items.title (P0.3).
CREATE INDEX "sold_items_title_trgm_idx" ON "sold_items" USING GIN ("title" gin_trgm_ops);

-- One OPEN fraud alert per (user, auction), and one per user when there is no auction (§7.7).
CREATE UNIQUE INDEX "fraud_alerts_open_user_auction_key"
  ON "fraud_alerts" ("user_id", "auction_id")
  WHERE "status" = 'OPEN' AND "auction_id" IS NOT NULL;

CREATE UNIQUE INDEX "fraud_alerts_open_user_no_auction_key"
  ON "fraud_alerts" ("user_id")
  WHERE "status" = 'OPEN' AND "auction_id" IS NULL;

-- Defensive data checks. Money is integer cents and must be positive; seq starts at 1.
ALTER TABLE "auctions"
  ADD CONSTRAINT "auctions_starting_price_positive" CHECK ("starting_price" > 0),
  ADD CONSTRAINT "auctions_reserve_price_positive" CHECK ("reserve_price" IS NULL OR "reserve_price" > 0),
  ADD CONSTRAINT "auctions_duration_positive" CHECK ("duration_sec" > 0);

ALTER TABLE "bids"
  ADD CONSTRAINT "bids_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "bids_seq_positive" CHECK ("seq" > 0);

ALTER TABLE "max_bids"
  ADD CONSTRAINT "max_bids_amount_positive" CHECK ("max_amount" > 0);
