# Phase 4 Evaluation — Lightweight Frontend

> **References:** [implementationPlan.md § P4](../implementationPlan.md#p4--lightweight-frontend), [systemArchitecture.md](../systemArchitecture.md) §7.3, §8, §9, [edgeCase.md § P4](../edgeCase.md#5-p4--lightweight-frontend).

## 1. Scope and References

| Item         | Value                                                         |
| ------------ | ------------------------------------------------------------- |
| Plan tasks   | P4.1 – P4.7                                                   |
| Requirements | Problem statement §5.1 – §5.3 (UI parts), P1-6, T-5           |
| Edge cases   | EC-P4-01 – EC-P4-09                                           |
| Milestone    | M4                                                            |

## 2. Entry Criteria

- [ ] P3 completed (backend correctness proven).
- [ ] Stack running with seed data.

## 3. Evaluation Criteria

| Area          | Criterion                                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| Thin client   | The UI calculates no prices, winners or deadlines; it only shows server state and sends actions.           |
| Time          | The countdown uses `endsAt` plus the estimated offset; skewed clients match unskewed ones.                 |
| Resilience    | Reconnects, version gaps and expired sessions are handled as in §9 and §10.                                 |
| Access        | Route guards match the server's role checks.                                                               |
| Lightweight   | React + Vite + TypeScript, minimal CSS, no UI component library.                                          |

## 4. Test Scenarios

All scenarios are manual browser checks at `http://localhost:8080`.

| ID        | Severity | Scenario                              | Steps                                                                                       | Expected result                                                                         | Type   | Edge cases |
| --------- | -------- | ------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------ | ---------- |
| EV-P4-01  | Critical | Clock skew                            | Window A normal; window B with `?clockSkewMs=120000`; then `-120000`                        | Countdowns match; overlay shows that the offset cancels the skew.                       | Manual | EC-P4-01   |
| EV-P4-02  | Medium   | Slow network                          | Throttle B to "Slow 3G" in DevTools                                                         | Countdown stays aligned with A; overlay shows the round-trip time.                      | Manual | EC-P4-02   |
| EV-P4-03  | High     | Countdown reaches 0 before close      | Watch the end of an auction with a last-second bid from the bot script                      | No winner shown until `auction:ended`; then the server's result is shown.               | Manual | EC-P4-03   |
| EV-P4-04  | Medium   | Extension shown                       | Bid in the final 30 s                                                                       | Countdown jumps up; extension count increases in all windows.                           | Manual | EC-P4-04   |
| EV-P4-05  | Medium   | Rejected bid                          | Bid below the minimum; bid after the end                                                    | Reason shown; minimum next bid refreshed.                                               | Manual | EC-P4-05   |
| EV-P4-06  | Medium   | Network drop / sleeping tab           | DevTools "Offline" for 10 s, then online                                                    | Reconnects; state matches other windows.                                                | Manual | EC-P4-06   |
| EV-P4-07  | Medium   | Session expiry                        | Use an expired token (shorten the expiry in dev)                                            | Sent back to `/login`.                                                                  | Manual | EC-P4-07   |
| EV-P4-08  | High     | Route guard                           | As a bidder, open `/admin/fraud` and `/seller/new`                                          | Blocked in the UI; API returns `403`.                                                   | Manual | EC-P4-08   |
| EV-P4-09  | Low      | Bad skew parameter                    | `?clockSkewMs=abc`                                                                          | Ignored (skew 0).                                                                       | Manual | EC-P4-09   |
| EV-P4-10  | High     | Seller flow                           | Seller creates, schedules (short duration) and watches an auction in `/seller/listings`     | Goes live, receives bids, shows the final result.                                       | Manual | —          |
| EV-P4-11  | High     | Live bidding in two windows           | Two bidders bid alternately; also set a max bid                                             | Price, leader, history and minimum next bid update live in both windows.                | Manual | —          |
| EV-P4-12  | Medium   | Browse                                | Open `/auctions`                                                                            | Live and upcoming auctions listed correctly.                                            | Manual | —          |
| EV-P4-13  | Low      | Login quick-pick                      | Use the quick-pick buttons for seller, bidder and admin                                     | Each lands on the correct role's pages.                                                 | Manual | —          |

## 5. Acceptance Conditions

- All scenarios pass.
- Milestone M4 passes.

## 6. Completion Checklist

- [ ] EV-P4-01 – EV-P4-13 passed
- [ ] No price, winner or deadline logic in `/app` (code review)
- [ ] M4 exit check passed
- [ ] Git commit `phase(P4): …`

## 7. Results Log

| Date | Run by | Scenario IDs | Result (Pass/Fail) | Notes |
| ---- | ------ | ------------ | ------------------ | ----- |
| 2026-12-30 | Cline | EV-P4-01, EV-P4-09 (automated); thin-client / access / lightweight (code review) | Pass (automated) | `npm test -w app` → 19/19 unit tests: skew cancellation (skewed vs unskewed client map to the same server time / remaining), lowest-RTT offset of the last 5 samples, `clockSkewMs` parse (valid, ±, non-numeric → 0), version-gap decision, cents formatting + bid input parsing. `tsc --noEmit` and `vite build` clean; no price/winner/deadline logic in `app`. EV-P4-02…-13 are manual browser checks against the running stack (pending a live run); the UI reads `minNextBid`, price, `reserveMet`, outcome and `endsAt` from the server only. |
