import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import { SEEDED_CATEGORIES } from '../lib/categories';
import { parseDollarsToCents } from '../lib/format';

/**
 * `/seller/new`: the basic listing form (P4.6). Manual entry creates a DRAFT and immediately
 * schedules it with the chosen duration (start now). The AI draft + comparables and photo upload
 * are added in P5; the fields here are the ones that endpoint will pre-fill.
 */
export function SellerNew() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string>(SEEDED_CATEGORIES[0]);
  const [starting, setStarting] = useState('100.00');
  const [reserve, setReserve] = useState('');
  const [durationSec, setDurationSec] = useState('120');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const startingPrice = parseDollarsToCents(starting);
    if (startingPrice === null) {
      setError('Enter a valid starting price (e.g. 100 or 99.50).');
      return;
    }
    let reservePrice: number | null = null;
    if (reserve.trim() !== '') {
      reservePrice = parseDollarsToCents(reserve);
      if (reservePrice === null) {
        setError('Enter a valid reserve price, or leave it empty for no reserve.');
        return;
      }
    }
    const seconds = Number(durationSec);
    if (!Number.isInteger(seconds) || seconds <= 0) {
      setError('Duration must be a positive number of seconds.');
      return;
    }

    setBusy(true);
    try {
      const created = await apiFetch<{ auction: { id: number } }>('/auctions', {
        method: 'POST',
        body: { title, description, category, startingPrice, reservePrice },
      });
      // Schedule with the chosen duration; the server starts it immediately.
      await apiFetch(`/auctions/${created.auction.id}/schedule`, {
        method: 'POST',
        body: { durationSec: seconds },
      });
      navigate('/seller/listings');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the listing.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="seller-new">
      <h1>New listing</h1>
      <p className="muted">
        Enter the details and schedule it. The AI draft, comparables and photo upload arrive in
        Phase 5.
      </p>

      <form className="panel form" onSubmit={onCreate}>
        <label>
          Title
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            required
          />
        </label>
        <label>
          Description
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={4}
            maxLength={2000}
            required
          />
        </label>
        <label>
          Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {SEEDED_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <div className="form-row">
          <label>
            Starting price ($)
            <input
              type="text"
              inputMode="decimal"
              value={starting}
              onChange={(e) => setStarting(e.target.value)}
              required
            />
          </label>
          <label>
            Reserve ($, optional)
            <input
              type="text"
              inputMode="decimal"
              value={reserve}
              onChange={(e) => setReserve(e.target.value)}
            />
          </label>
          <label>
            Duration (seconds)
            <input
              type="number"
              min={1}
              value={durationSec}
              onChange={(e) => setDurationSec(e.target.value)}
              required
            />
          </label>
        </div>

        {error && <p className="error">{error}</p>}

        <button type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create and schedule'}
        </button>
      </form>
    </div>
  );
}
