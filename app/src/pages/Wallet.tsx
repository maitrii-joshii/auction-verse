import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import { formatCents, formatTime } from '../lib/format';
import { getStripe, loadStripeJs, type StripeCardElement } from '../lib/stripe';
import type { SetupIntentResult, WalletOffer, WalletView } from '../lib/types';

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
  const cardMount = useRef<HTMLDivElement | null>(null);
  const cardElement = useRef<StripeCardElement | null>(null);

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
  }, [load]);

  async function onSaveCard() {
    setError(null);
    setNotice(null);
    setSaveState(null);
    setCardBusy(true);
    try {
      const intent = await apiFetch<SetupIntentResult>('/payments/setup-intent', { method: 'POST' });
      if (!intent.available || !intent.clientSecret || !intent.publishableKey) {
        setNotice(
          intent.reason === 'PAYMENTS_DISABLED'
            ? 'Payments are disabled on this server (PAYMENTS_ENABLED=false).'
            : 'No Stripe test key is configured, so card setup is unavailable.',
        );
        return;
      }

      await loadStripeJs();
      const stripe = getStripe(intent.publishableKey);
      const elements = stripe.elements();
      if (!cardElement.current && cardMount.current) {
        cardElement.current = elements.create('card');
        cardElement.current.mount(cardMount.current);
      }
      if (!cardElement.current) throw new Error('Card element could not be created');

      const result = await stripe.confirmCardSetup(intent.clientSecret, {
        payment_method: { card: cardElement.current },
      });
      if (result.error) {
        setSaveState(result.error.message ?? 'Card setup failed');
        return;
      }
      if (result.setupIntent) {
        await apiFetch('/payments/confirm-setup', {
          method: 'POST',
          body: { setupIntentId: result.setupIntent.id },
        });
        setNotice('Card saved. You can bid on card-required auctions now.');
        cardElement.current?.destroy();
        cardElement.current = null;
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
              {wallet.cardFingerprint && (
                <span className="muted"> · fingerprint {wallet.cardFingerprint}</span>
              )}
            </p>

            <div ref={cardMount} className="card-element" />
            {saveState && <p className="error">{saveState}</p>}
            <button type="button" onClick={() => void onSaveCard()} disabled={cardBusy}>
              {cardBusy ? 'Working…' : wallet.hasCard ? 'Replace card' : 'Save card'}
            </button>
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
                      <td>{o.offerExpiresAt ? formatTime(o.offerExpiresAt) : '—'}</td>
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
        </>
      )}
    </div>
  );
}
