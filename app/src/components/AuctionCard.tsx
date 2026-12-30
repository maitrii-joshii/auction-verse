import { Link } from 'react-router-dom';
import { formatCents } from '../lib/format';
import { Countdown } from './Countdown';
import type { AuctionView, SellerAuctionView } from '../lib/types';

/** One auction summary row. All values are rendered as received from the server. */
export function AuctionCard({
  auction,
  showReserve = false,
  myBid = null,
}: {
  auction: AuctionView | SellerAuctionView;
  showReserve?: boolean;
  /** The current bidder's own highest bid on this auction, when known (bidder history). */
  myBid?: number | null;
}) {
  const reserve = showReserve ? (auction as SellerAuctionView).reservePrice : null;
  const live = auction.status === 'LIVE';
  const cover = auction.imageUrls[0];

  return (
    <Link className="auction-card" to={`/auctions/${auction.id}`}>
      {cover ? (
        <img className="auction-card-image" src={cover} alt={auction.title} loading="lazy" />
      ) : (
        <div className="auction-card-image placeholder" aria-hidden="true">
          no photo
        </div>
      )}
      <div className="auction-card-head">
        <span className={`badge badge-${auction.status.toLowerCase()}`}>{auction.status}</span>
        {live && <Countdown endsAt={auction.endsAt} />}
      </div>
      <h3>{auction.title}</h3>
      <p className="muted">
        {auction.category} · by {auction.sellerAlias}
      </p>
      <div className="auction-card-prices">
        <span>
          price <strong>{formatCents(auction.currentPrice)}</strong>
        </span>
        <span className="muted">{auction.bidCount} bids</span>
      </div>
      {myBid !== null && <p className="muted">your bid {formatCents(myBid)}</p>}
      {auction.status === 'SCHEDULED' && auction.startsAt && (
        <p className="muted">starts {new Date(auction.startsAt).toLocaleTimeString()}</p>
      )}
      {showReserve && reserve !== null && <p className="muted">reserve {formatCents(reserve)}</p>}
      {auction.status === 'ENDED' && (
        <p className={auction.outcome === 'SOLD' ? 'ok' : 'muted'}>
          {auction.outcome === 'SOLD'
            ? `SOLD to ${auction.winnerAlias} for ${formatCents(auction.finalPrice)}`
            : (auction.outcome ?? 'ENDED').replace('_', ' ')}
        </p>
      )}
    </Link>
  );
}
