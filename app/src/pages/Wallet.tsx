import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import { formatCents, formatTime } from '../lib/format';
import { Countdown } from '../components/Countdown';
import {
  getStripe,
  loadStripeJs,
  type StripeCardElement,
  type StripeInstance,
} from '../lib/stripe';
import type { SetupIntentResult, WalletAttempt, WalletOffer, WalletView } from '../lib/types';

/**
 * `/wallet` (P6.1, P6.5): save a card through Stripe Elements and answer pending next-highest-bidder
 * offers. The page only shows server state and sends actions; the amount of every offer comes from
 * the server. With payments disabled (or no Stripe key) the card section explains that payments are
 * off and only the offers are shown.
 */
export function Wallet() {
  const [wallet, setWallet] = useState<WalletView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [cardBusy, setCardBusy] = useState(false);
  const [saveState, setSaveState] = useState<string | null>(null);
  const [cardReady, setCardReady] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const cardMount = useRef<HTMLDivElement | null>(null);
  const cardElement = useRef<StripeCardElement | null>(null);
  const stripeRef = useRef<StripeInstance | null>(null);
  const clientSecretRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      setWallet(await apiFetch<WalletView>('/wallet'));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load your wallet');
    }
  }, []);

  useEffect(() => {
    void load();
    // Poll so a new offer (or a status change) appears without a manual refresh.
    const id = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(id);
  }, [load]);

  /**
   * Creates a fresh SetupIntent (which also returns the publishable key) and stores the Stripe
   * instance. Returns false and records a message when payments/Stripe are unavailable.
   */
  const createIntent = useCallback(async (): Promise<boolean> => {
    try {
      const res = await apiFetch<SetupIntentResult>('/payments/setup-intent', { method: 'POST' });
      if (!res.available || !res.clientSecret || !res.publishableKey) {
        setCardError(
          res.reason === 'PAYMENTS_DISABLED'
            ? 'Payments are disabled on this server (PAYMENTS_ENABLED=false).'
            : 'No Stripe test key is configured, so card setup is unavailable.',
        );
        return false;
      }
      clientSecretRef.current = res.clientSecret;
      stripeRef.current = getStripe(res.publishableKey);
      return true;
    } catch (e) {
      setCardError(e instanceof Error ? e.message : 'Could not start card setup');
      return false;
    }
  }, []);

  // Mount the card element as soon as payments are enabled, and only enable Save once the element
  // has emitted `ready`. Calling confirmCardSetup before `ready` throws "the Element you are
  // attempting to use is mounted and the ready event has been emitted".
  useEffect(() => {
    if (!wallet?.paymentsEnabled) return;
    let cancelled = false;
    void (async () => {
      try {
        await loadStripeJs();
        if (cancelled) return;
        const ok = await createIntent();
        if (cancelled || !ok || !stripeRef.current || !cardMount.current) return;
        const element = stripeRef.current.elements().create('card', { hidePostalCode: true });
        element.on('ready', () => setCardReady(true));
        element.on('change', (event) => setCardError(event.error?.message ?? null));
        element.mount(cardMount.current);
        cardElement.current = element;
      } catch (e) {
        if (!cancelled)
          setCardError(e instanceof Error ? e.message : 'Could not load the card form');
      }
    })();
    return () => {
      cancelled = true;
      cardElement.current?.destroy();
      cardElement.current = null;
      setCardReady(false);
    };
  }, [wallet?.paymentsEnabled, createIntent]);

  async function onSaveCard() {
    const element = cardElement.current;
    const stripe = stripeRef.current;
    if (!element || !stripe || !cardReady) {
      setCardError('The card form is still loading. Please wait a moment and try again.');
      return;
    }
    setError(null);
    setNotice(null);
    setSaveState(null);
    setCardError(null);
    setCardBusy(true);
    try {
      if (!clientSecretRef.current && !(await createIntent())) return;
      const clientSecret = clientSecretRef.current;
      if (!clientSecret) return;

      const result = await stripe.confirmCardSetup(clientSecret, {
        payment_method: { card: element },
      });
      if (result.error) {
        setSaveState(result.error.message ?? 'Card setup failed');
        // A failed confirm consumes the intent; get a fresh one so the next attempt works.
        clientSecretRef.current = null;
        await createIntent();
        return;
      }
      if (result.setupIntent) {
        await apiFetch('/payments/confirm-setup', {
          method: 'POST',
          body: { setupIntentId: result.setupIntent.id },
        });
        setNotice('Card saved. You can bid on card-required auctions now.');
        element.clear();
        clientSecretRef.current = null;
        await createIntent();
        await load();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the card');
    } finally {
      setCardBusy(false);
    }
  }

  async function onOffer(offer: WalletOffer, action: 'accept' | 'decline') {
    setBusyId(offer.id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ status: string }>(`/offers/${offer.id}/${action}`, {
        method: 'POST',
      });
      setNotice(`Offer #${offer.id}: ${res.status.toLowerCase()}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The offer action failed');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="wallet">
      <h1>Wallet</h1>

      {error && <p className="error">{error}</p>}
      {notice && <p className="ok">{notice}</p>}
      {!wallet && !error && <p className="muted">Loading…</p>}

      {wallet && (
        <>
          <section className="panel">
            <h2>Payment card</h2>
            <p className="muted">
              {wallet.paymentsEnabled
                ? 'Payments are enabled: a saved card is required before bidding.'
                : 'Payments are disabled on this server; bidding needs no card.'}
            </p>
            <p>
              Status:{' '}
              {wallet.hasCard ? (
                <strong>Card on file</strong>
              ) : (
                <strong className="muted">No card saved</strong>
              )}
              {wallet.cardBrand && wallet.cardLast4 && (
                <span className="muted">
                  {' '}
                  · {wallet.cardBrand} •••• {wallet.cardLast4}
                </span>
              )}
            </p>

            {wallet.paymentsEnabled ? (
              <>
                <label>
                  Card details
                  <div ref={cardMount} className="card-element" />
                </label>
                {cardError && <p className="error">{cardError}</p>}
                {saveState && <p className="error">{saveState}</p>}
                <button
                  type="button"
                  onClick={() => void onSaveCard()}
                  disabled={cardBusy || !cardReady}
                >
                  {cardBusy
                    ? 'Working…'
                    : !cardReady
                      ? 'Loading card form…'
                      : wallet.hasCard
                        ? 'Replace card'
                        : 'Save card'}
                </button>
              </>
            ) : (
              <p className="muted">Card setup is unavailable while payments are disabled.</p>
            )}
          </section>

          <section className="panel">
            <h2>Pending offers</h2>
            {wallet.offers.length === 0 ? (
              <p className="muted">No pending offers.</p>
            ) : (
              <table className="offers">
                <thead>
                  <tr>
                    <th>Auction</th>
                    <th>Your price</th>
                    <th>Expires</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {wallet.offers.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <Link to={`/auctions/${o.auctionId}`}>{o.auctionTitle}</Link>
                      </td>
                      <td>{formatCents(o.amount)}</td>
                      <td>
                        {o.offerExpiresAt ? (
                          <>
                            <Countdown endsAt={o.offerExpiresAt} />{' '}
                            <span className="muted">({formatTime(o.offerExpiresAt)})</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="row">
                        <button
                          type="button"
                          disabled={busyId === o.id}
                          onClick={() => void onOffer(o, 'accept')}
                        >
                          Accept &amp; pay
                        </button>
                        <button
                          type="button"
                          disabled={busyId === o.id}
                          onClick={() => void onOffer(o, 'decline')}
                        >
                          Decline
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="panel">
            <h2>Recent activity</h2>
            {wallet.history.length === 0 ? (
              <p className="muted">No payment activity yet.</p>
            ) : (
              <table className="offers">
                <thead>
                  <tr>
                    <th>Auction</th>
                    <th>Amount</th>
                    <th>Rank</th>
                    <th>Status</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {wallet.history.map((h) => (
                    <tr key={h.id}>
                      <td>
                        <Link to={`/auctions/${h.auctionId}`}>{h.auctionTitle}</Link>
                      </td>
                      <td>{formatCents(h.amount)}</td>
                      <td>{h.rank === 1 ? 'winner' : `#${h.rank}`}</td>
                      <td className={attemptClass(h.status)}>{attemptLabel(h.status)}</td>
                      <td className="muted">{formatTime(h.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function attemptLabel(status: WalletAttempt['status']): string {
  switch (status) {
    case 'SUCCEEDED':
      return 'paid';
    case 'FAILED':
      return 'payment failed';
    case 'OFFERED':
      return 'offered to you';
    case 'DECLINED':
      return 'declined';
    case 'EXPIRED':
      return 'offer expired';
    case 'PENDING':
      return 'pending';
  }
}

function attemptClass(status: WalletAttempt['status']): string | undefined {
  if (status === 'SUCCEEDED') return 'ok';
  return status === 'OFFERED' ? undefined : 'muted';
}
