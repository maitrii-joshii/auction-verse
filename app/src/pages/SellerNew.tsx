import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch, apiUpload } from '../lib/api';
import { SEEDED_CATEGORIES } from '../lib/categories';
import { formatCents, parseDollarsToCents } from '../lib/format';
import type { ListingComparable, ListingDraftResponse } from '../lib/types';

/**
 * `/seller/new`: photo upload → AI draft + comparables → edit → publish and schedule (P5.4).
 * The AI only fills text fields; the suggested starting price comes from the sold-item comparables
 * returned by the server. Nothing here computes a price or a result.
 */
export function SellerNew() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string>(SEEDED_CATEGORIES[0]);
  const [starting, setStarting] = useState('100.00');
  const [reserve, setReserve] = useState('');
  const [durationSec, setDurationSec] = useState('120');
  const [photos, setPhotos] = useState<File[]>([]);
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [comparables, setComparables] = useState<ListingComparable[]>([]);
  const [draftSource, setDraftSource] = useState<'AI' | 'FALLBACK' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  function onPhotos(e: ChangeEvent<HTMLInputElement>) {
    setPhotos(Array.from(e.target.files ?? []).slice(0, 4));
  }

  async function onGenerateDraft() {
    setError(null);
    const hint = [title, description]
      .map((v) => v.trim())
      .filter(Boolean)
      .join('. ');
    if (photos.length === 0 && hint === '') {
      setError('Add at least one photo or a title/description first.');
      return;
    }
    setAiBusy(true);
    try {
      const form = new FormData();
      for (const photo of photos) form.append('photos', photo);
      if (hint !== '') form.append('hint', hint);
      const res = await apiUpload<ListingDraftResponse>('/listings/draft', form);

      setTitle(res.draft.title);
      setDescription(res.draft.description);
      setCategory(res.draft.category);
      setImageUrls(res.imageUrls);
      setComparables(res.suggestions.comparables);
      setDraftSource(res.suggestions.source);
      if (res.suggestions.startingPrice !== null) {
        setStarting((res.suggestions.startingPrice / 100).toFixed(2));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The AI draft failed.');
    } finally {
      setAiBusy(false);
    }
  }

  /** Creates the auction as a DRAFT and returns its id, or null when a field is invalid. */
  async function createDraft(): Promise<number | null> {
    const startingPrice = parseDollarsToCents(starting);
    if (startingPrice === null) {
      setError('Enter a valid starting price (e.g. 100 or 99.50).');
      return null;
    }
    let reservePrice: number | null = null;
    if (reserve.trim() !== '') {
      reservePrice = parseDollarsToCents(reserve);
      if (reservePrice === null) {
        setError('Enter a valid reserve price, or leave it empty for no reserve.');
        return null;
      }
    }
    const created = await apiFetch<{ auction: { id: number } }>('/auctions', {
      method: 'POST',
      body: { title, description, category, imageUrls, startingPrice, reservePrice },
    });
    return created.auction.id;
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const seconds = Number(durationSec);
    if (!Number.isInteger(seconds) || seconds <= 0) {
      setError('Duration must be a positive number of seconds.');
      return;
    }

    setBusy(true);
    try {
      const id = await createDraft();
      if (id === null) return;
      // Schedule with the chosen duration; the server starts it immediately.
      await apiFetch(`/auctions/${id}/schedule`, {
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

  /** Creates the listing but leaves it as a DRAFT, to schedule (or cancel) later from My listings. */
  async function onSaveDraft() {
    setError(null);
    setBusy(true);
    try {
      const id = await createDraft();
      if (id === null) return;
      navigate('/seller/listings');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the draft.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="seller-new">
      <h1>New listing</h1>
      <p className="muted">
        Upload 1–4 photos, let the assistant draft the listing, check the comparables-based price
        suggestion, edit anything, then publish and schedule — or save it as a draft to schedule
        later from My listings.
      </p>

      <form className="panel form" onSubmit={onCreate}>
        <div className="form-row">
          <label>
            Photos (JPEG, PNG or WebP; max 4 × 5 MB)
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={onPhotos}
            />
          </label>
          <button type="button" onClick={() => void onGenerateDraft()} disabled={aiBusy}>
            {aiBusy ? 'Drafting…' : 'Generate AI draft'}
          </button>
        </div>
        {draftSource && (
          <p className="muted">
            Draft source: {draftSource === 'AI' ? 'Groq vision model' : 'text fallback'} ·{' '}
            {comparables.length} comparable{comparables.length === 1 ? '' : 's'} used
          </p>
        )}
        {comparables.length > 0 && (
          <div className="comparables">
            <table className="bids">
              <thead>
                <tr>
                  <th>Comparable sold item</th>
                  <th>Sold for</th>
                  <th>Similarity</th>
                </tr>
              </thead>
              <tbody>
                {comparables.map((c) => (
                  <tr key={c.id}>
                    <td>{c.title}</td>
                    <td>{formatCents(c.soldPrice)}</td>
                    <td>{c.similarity.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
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

        <div className="row">
          <button type="submit" disabled={busy}>
            {busy ? 'Creating…' : 'Create and schedule'}
          </button>
          <button type="button" onClick={() => void onSaveDraft()} disabled={busy}>
            Save as draft
          </button>
        </div>
      </form>
    </div>
  );
}
