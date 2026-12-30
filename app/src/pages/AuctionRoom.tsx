import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatCents, formatTime, parseDollarsToCents } from '../lib/format';
import { newClientBidId } from '../lib/ids';
import { useSocket } from '../lib/socket';
import { decideUpdate } from '../lib/time';
import { Countdown } from '../components/Countdown';
import type {
  AuctionEndedEvent,
  AuctionPaymentView,
  AuctionSnapshot,
  AuctionUpdateEvent,
  AuctioneerSay,
  BidAck,
} from '../lib/types';

/**
 * `/auctions/:id`: the live auction room (P4.4). It shows server state (price, min next bid, reserve
 * met, leader, history, deadline) and sends bid / max-bid actions. It computes no prices and never
 * shows a winner until `auction:ended` arrives. A version gap, a reconnect or a bid cancellation
 * triggers a fresh snapshot (§9, EC-P2-11, EC-P4-06).
 */
export function AuctionRoom() {
  const { id } = useParams<{ id: string }>();
  const auctionId = Number(id);
  const socket = useSocket();

  const [snapshot, setSnapshot] = useState<AuctionSnapshot | null>(null);
  const [ended, setEnded] = useState<AuctionEndedEvent | null>(null);
  const [feed, setFeed] = useState<AuctioneerSay[]>([]);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bidDollars, setBidDollars] = useState('');
  const [maxDollars, setMaxDollars] = useState('');
  const lastVersion = useRef<number | null>(null);

  const requestSnapshot = useCallback(() => {
    if (socket && Number.isInteger(auctionId)) socket.emit('snapshot:get', { auctionId });
  }, [socket, auctionId]);

  useEffect(() => {
    if (!socket) return;
    if (!Number.isInteger(auctionId) || auctionId <= 0) {
      setError('Invalid auction id');
      return;
    }
    setSnapshot(null);
    setEnded(null);
    setFeed([]);
    setNotice(null);
    lastVersion.current = null;

    const join = () => {
      socket.emit('room:join', { auctionId }, (ack: { status: string; reason?: string }) => {
        if (ack?.status === 'ERROR') setError(ack.reason ?? 'Auction not found');
      });
    };
    const onSnapshot = (snap: AuctionSnapshot) => {
      if (snap.auction.id !== auctionId) return;
      lastVersion.current = snap.auction.version;
      setSnapshot(snap);
      setError(null);
    };
    const onUpdate = (ev: AuctionUpdateEvent) => {
      if (ev.auctionId !== auctionId) return;
      const decision = decideUpdate(lastVersion.current, ev.version);
      if (decision === 'IGNORE') return;
      if (decision === 'RESYNC') {
        socket.emit('snapshot:get', { auctionId });
        return;
      }
      lastVersion.current = ev.version;
      setSnapshot((prev) => (prev ? mergeUpdate(prev, ev) : prev));
    };
    const onEnded = (ev: AuctionEndedEvent) => {
      if (ev.auctionId !== auctionId) return;
      lastVersion.current = ev.version;
      setEnded(ev);
      // The payment fallback can promote a new buyer after the first `auction:ended`; pull a fresh
      // snapshot so the winner and the payment/fallback status stay in sync.
      socket.emit('snapshot:get', { auctionId });
    };
    const onSay = (msg: AuctioneerSay) => {
      if (msg.auctionId != null && msg.auctionId !== auctionId) return;
      setFeed((prev) => [...prev, msg].slice(-20));
    };
    const onCancelled = () => socket.emit('snapshot:get', { auctionId });
    const onConnect = () => {
      setConnected(true);
      join();
    };
    const onDisconnect = () => setConnected(false);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('auction:snapshot', onSnapshot);
    socket.on('auction:update', onUpdate);
    socket.on('auction:ended', onEnded);
    socket.on('auctioneer:say', onSay);
    socket.on('bid:cancelled', onCancelled);
    setConnected(socket.connected);
    if (socket.connected) join();

    return () => {
      socket.emit('room:leave', { auctionId });
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('auction:snapshot', onSnapshot);
      socket.off('auction:update', onUpdate);
      socket.off('auction:ended', onEnded);
      socket.off('auctioneer:say', onSay);
      socket.off('bid:cancelled', onCancelled);
    };
  }, [socket, auctionId]);

  function send(kind: 'MANUAL' | 'MAX', raw: string) {
    if (!socket) return;
    const cents = parseDollarsToCents(raw);
    if (cents === null) {
      setNotice({ kind: 'error', text: 'Enter a positive dollar amount, e.g. 150 or 149.50.' });
      return;
    }
    const clientBidId = newClientBidId();
    const event = kind === 'MANUAL' ? 'bid:place' : 'maxbid:set';
    const payload =
      kind === 'MANUAL'
        ? { auctionId, amount: cents, clientBidId }
        : { auctionId, maxAmount: cents, clientBidId };
    socket.emit(event, payload, (ack: BidAck) => {
      if (ack.status === 'ACCEPTED') {
        setNotice({ kind: 'ok', text: `Bid accepted (#${ack.seq ?? '—'}).` });
      } else {
        setNotice({ kind: 'error', text: reasonText(ack.reason) });
        // The minimum next bid may have moved; pull a fresh snapshot (EC-P4-05).
        requestSnapshot();
      }
    });
  }

  if (error) {
    return (
      <section className="panel">
        <h1>Auction unavailable</h1>
        <p className="error">{error}</p>
        <Link to="/auctions">Back to auctions</Link>
      </section>
    );
  }

  if (!snapshot) {
    return (
      <section className="panel">
        <h1>Joining auction…</h1>
        <p className="muted">{connected ? 'Loading snapshot…' : 'Connecting to the server…'}</p>
      </section>
    );
  }

  const a = snapshot.auction;
  const isEnded = ended !== null || a.status === 'ENDED';
  const canBid = a.status === 'LIVE' && !isEnded;

  return (
    <div className="room">
      {!connected && (
        <div className="banner warn">
          Connection lost — reconnecting; the countdown stays aligned.
        </div>
      )}

      <header className="room-head">
        <div>
          <span className={`badge badge-${a.status.toLowerCase()}`}>{a.status}</span>
          <h1>{a.title}</h1>
          <p className="muted">
            {a.category} · seller {a.sellerAlias}
          </p>
        </div>
        <div className="room-clock">
          <Countdown endsAt={a.endsAt} ended={isEnded} />
        </div>
      </header>

      <section className="room-gallery" aria-label="Item photos">
        {a.imageUrls.length > 0 ? (
          a.imageUrls.map((url, i) => (
            <img key={url} className="room-image" src={url} alt={`${a.title} photo ${i + 1}`} />
          ))
        ) : (
          <div className="room-image placeholder" aria-hidden="true">
            no photo
          </div>
        )}
      </section>

      <section className="room-stats">
        <div className="stat">
          <span className="stat-label">Current price</span>
          <strong>{formatCents(a.currentPrice)}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">Minimum next bid</span>
          <strong>{formatCents(a.minNextBid)}</strong>
          <span className="muted">from server</span>
        </div>
        <div className="stat">
          <span className="stat-label">Leading</span>
          <strong>{a.leaderAlias ?? '—'}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">Reserve</span>
          <strong>{reserveLabel(a.reserveMet)}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">Extensions</span>
          <strong>
            {a.extensionCount} / {a.maxExtensions}
          </strong>
        </div>
        <div className="stat">
          <span className="stat-label">Version</span>
          <strong>{a.version}</strong>
        </div>
      </section>

      {isEnded && (
        <section className="panel result">
          <h2>Auction ended</h2>
          {(ended?.outcome ?? a.outcome) === 'SOLD' ? (
            <p className="ok">
              SOLD to {ended?.winnerAlias ?? a.winnerAlias} for{' '}
              {formatCents(ended?.finalPrice ?? a.finalPrice)}
            </p>
          ) : (
            <p className="muted">
              Outcome: {(ended?.outcome ?? a.outcome ?? 'ENDED').replace('_', ' ')}
            </p>
          )}
          {snapshot.payment && (
            <p className={paymentClass(snapshot.payment)}>{paymentText(snapshot.payment)}</p>
          )}
          <p className="muted">Result decided by the server.</p>
        </section>
      )}

      <section className="panel commentary">
        <h2>Live commentary</h2>
        {feed.length === 0 && (
          <p className="muted">
            Live commentary from the verified auctioneer appears here: committed bids, going
            once/twice, corrections and the result.
          </p>
        )}
        <ul className="feed feed-scroll">
          {feed.map((m, i) => (
            <li key={`${m.eventVersion ?? 'msg'}-${i}`}>
              {m.text}
              {m.source && (
                <span className="muted"> · {m.source === 'LLM' ? 'AI' : 'template'}</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <div className="room-columns">
        <section className="panel bid-panel">
          <h2>Bid</h2>
          {notice && <p className={notice.kind === 'ok' ? 'ok' : 'error'}>{notice.text}</p>}
          <form
            className="bid-form"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              send('MANUAL', bidDollars);
            }}
          >
            <label>
              Your bid ($)
              <input
                type="text"
                inputMode="decimal"
                value={bidDollars}
                onChange={(e) => setBidDollars(e.target.value)}
                placeholder={formatCents(a.minNextBid).replace('$', '')}
                disabled={!canBid}
              />
            </label>
            <button type="submit" disabled={!canBid}>
              Place bid
            </button>
          </form>

          <form
            className="bid-form"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              send('MAX', maxDollars);
            }}
          >
            <label>
              Maximum bid ($)
              <input
                type="text"
                inputMode="decimal"
                value={maxDollars}
                onChange={(e) => setMaxDollars(e.target.value)}
                placeholder="your ceiling"
                disabled={!canBid}
              />
            </label>
            <button type="submit" disabled={!canBid}>
              Set max bid
            </button>
          </form>
          <p className="muted">
            The server decides the price and the winner; the system bids for you up to your maximum.
          </p>
        </section>

        <section className="panel bid-history-panel">
          <h2>Bid history ({snapshot.bids.length})</h2>
          {snapshot.bids.length === 0 && <p className="muted">No bids yet.</p>}
          {snapshot.bids.length > 0 && (
            <div className="scroll-area">
              <table className="bids">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Amount</th>
                    <th>Bidder</th>
                    <th>Type</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {[...snapshot.bids].reverse().map((b) => (
                    <tr key={b.seq}>
                      <td>{b.seq}</td>
                      <td>{formatCents(b.amount)}</td>
                      <td>{b.bidderAlias}</td>
                      <td>{b.kind === 'PROXY' ? 'max' : 'manual'}</td>
                      <td className="muted">{formatTime(b.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** Applies an update event onto the last snapshot. Values come from the server, not recomputed. */
function mergeUpdate(snap: AuctionSnapshot, ev: AuctionUpdateEvent): AuctionSnapshot {
  const auction = {
    ...snap.auction,
    status: ev.status,
    version: ev.version,
    currentPrice: ev.price,
    minNextBid: ev.minNextBid,
    leaderAlias: ev.leaderAlias,
    endsAt: ev.endsAt,
    extensionCount: ev.extensionCount,
    reserveMet: ev.reserveMet,
    serverNow: ev.serverNow,
  };
  const bids = ev.newBids.length > 0 ? [...snap.bids, ...ev.newBids] : snap.bids;
  return { auction, bids, payment: snap.payment };
}

function reserveLabel(reserveMet: boolean | null): string {
  if (reserveMet === null) return 'no reserve';
  return reserveMet ? 'met' : 'not met';
}

/** Human text for the payment/fallback state of an ended auction (P6.3). */
function paymentText(p: AuctionPaymentView): string {
  if (p.status === 'SUCCEEDED') return 'Payment received.';
  if (p.status === 'OFFERED') {
    return `Winner's payment failed — offered to the next-highest bidder (rank #${p.rank}).`;
  }
  if (p.unsold) return 'No bidder could pay — the item is unsold and was relisted.';
  if (p.status === 'PENDING') return 'Charging the winner…';
  return `Payment ${p.status.toLowerCase()} (rank #${p.rank}).`;
}

function paymentClass(p: AuctionPaymentView): string {
  if (p.status === 'SUCCEEDED') return 'ok';
  if (p.unsold || p.status === 'OFFERED' || p.status === 'PENDING') return 'muted';
  return 'error';
}

function reasonText(reason?: string): string {
  switch (reason) {
    case 'BELOW_MINIMUM':
      return 'Rejected: below the minimum next bid.';
    case 'ALREADY_LEADING':
      return 'Rejected: you are already leading. Raise your maximum instead.';
    case 'OWN_AUCTION':
      return 'Rejected: you cannot bid on your own auction.';
    case 'AUCTION_NOT_LIVE':
      return 'Rejected: the auction is not live.';
    case 'AUCTION_NOT_FOUND':
      return 'Rejected: the auction no longer exists.';
    case 'ACCOUNT_SUSPENDED':
      return 'Rejected: your account is suspended.';
    case 'RATE_LIMITED':
      return 'Rejected: too many bids in a short time. Please slow down.';
    default:
      return `Rejected${reason ? `: ${reason.replace(/_/g, ' ').toLowerCase()}` : ''}.`;
  }
}
