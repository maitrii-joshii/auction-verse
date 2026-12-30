-- Stored acks for idempotent bid / max-bid requests (EC-P2-02).
CREATE TABLE "bid_receipts" (
    "id" SERIAL NOT NULL,
    "auction_id" INTEGER NOT NULL,
    "bidder_id" INTEGER NOT NULL,
    "client_bid_id" TEXT NOT NULL,
    "request" JSONB NOT NULL,
    "ack" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bid_receipts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "bid_receipts_bidder_id_client_bid_id_key" ON "bid_receipts"("bidder_id", "client_bid_id");
CREATE INDEX "bid_receipts_auction_id_idx" ON "bid_receipts"("auction_id");
