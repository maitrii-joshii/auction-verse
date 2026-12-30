# Phase 1 Evaluation â€” Bidding Domain

> **References:** [implementationPlan.md Â§ P1](../implementationPlan.md#p1--bidding-domain), [systemArchitecture.md](../systemArchitecture.md) Â§5, Â§5.1, Â§7.4, [edgeCase.md Â§ P1](../edgeCase.md#2-p1--bidding-domain).

## 1. Scope and References

| Item         | Value                                    |
| ------------ | ---------------------------------------- |
| Plan tasks   | P1.1 â€“ P1.6                              |
| Requirements | P1-2, P1-3, P1-4, P1-5                   |
| Edge cases   | EC-P1-01 â€“ EC-P1-16                      |
| Milestone    | M1                                       |

## 2. Entry Criteria

- [ ] P0 completed (project setup and test tooling available).
- [ ] OP-1 and OP-7 decisions available ([edgeCase.md Â§9](../edgeCase.md#9-open-points-to-resolve-in-decisionsmd)) â€” both approved.

## 3. Evaluation Criteria

| Area          | Criterion                                                                                    |
| ------------- | -------------------------------------------------------------------------------------------- |
| Correctness   | Every rule in Â§5 and the resolution algorithm in Â§5.1 is implemented exactly as written.      |
| Purity        | `backend/src/domain` has no I/O (no database, Redis, network or clock reads; time is passed in). |
| Money         | All amounts are integer cents; no floating-point arithmetic.                                  |
| Consistency   | `replay` gives the same state as applying the bids one at a time.                             |

## 4. Test Scenarios

All scenarios are Vitest unit tests (`npm test -w backend -- domain`).

| ID        | Severity | Scenario                                    | Input / steps                                                                                       | Expected result                                                                      | Type | Edge cases |
| --------- | -------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---- | ---------- |
| EV-P1-01  | Critical | Band edges                                  | `inc()` at 0, 9,999, 10,000, 49,999, 50,000, 99,999, 100,000, 499,999, 500,000 cents                | 100, 100, 500, 500, 1,000, 1,000, 2,500, 2,500, 10,000 cents.                        | Unit | EC-P1-01   |
| EV-P1-02  | High     | First bid                                   | `minNextBid` with no bids                                                                            | Equals `starting_price`.                                                             | Unit | EC-P1-02   |
| EV-P1-03  | High     | Below minimum                               | Manual bid = minNext âˆ’ 1                                                                             | Rejected; state unchanged.                                                           | Unit | EC-P1-03   |
| EV-P1-04  | Critical | Equal max bids                              | A sets max 30,000 at t1; B sets max 30,000 at t2 > t1                                                | A leads at 30,000.                                                                   | Unit | EC-P1-04   |
| EV-P1-05  | Critical | Leader raises own max                       | A leads; A raises max                                                                                | No new bid; price unchanged; A's ceiling raised.                                     | Unit | EC-P1-05   |
| EV-P1-06  | Critical | Manual bid below an existing max            | A max 30,000 leading at 20,000; B bids 25,000 manually                                               | B's bid recorded; A's proxy bid at 25,500; A leads.                                  | Unit | EC-P1-06   |
| EV-P1-07  | High     | Ceilings within one increment               | A max 30,000; B max 29,800 (band $5)                                                                 | A leads at 30,000 (capped at A's max).                                               | Unit | EC-P1-07   |
| EV-P1-08  | High     | Max bid below minimum                       | Set max = minNext âˆ’ 1                                                                                | Rejected.                                                                            | Unit | EC-P1-08   |
| EV-P1-09  | Critical | Snipe window boundary                       | Bid at `ends_at âˆ’ 30,000 ms`, `âˆ’ 29,999 ms`, `âˆ’ 30,001 ms`                                           | Extended for the first two; the exactly-30 s bid leaves `ends_at` unchanged but increments `extension_count` (OP-1). Not extended for the third. | Unit | EC-P1-09   |
| EV-P1-10  | High     | Extension cap                               | Bids in the snipe window after `extension_count == cap`                                              | Accepted; no extension; count stays at the cap.                                      | Unit | EC-P1-10   |
| EV-P1-11  | Critical | Reserve exactly met                         | Final price == reserve                                                                               | `SOLD`.                                                                              | Unit | EC-P1-11   |
| EV-P1-12  | High     | Reserve not met / no reserve                | Final price < reserve; then no reserve                                                               | `RESERVE_NOT_MET`; then `SOLD`.                                                      | Unit | EC-P1-12   |
| EV-P1-13  | High     | No bids                                     | Close with zero bids                                                                                 | `NO_BIDS`, no winner.                                                                | Unit | EC-P1-13   |
| EV-P1-14  | High     | Invalid amounts                             | Non-integer, 0, negative, above the upper limit                                                      | Rejected.                                                                            | Unit | EC-P1-14   |
| EV-P1-15  | Critical | Replay matches step-by-step state           | Randomized sequences (fixed seed) of manual and max bids; compare step-by-step state with `replay` | Identical price, leader and bid list for every sequence.                             | Unit | EC-P1-15   |
| EV-P1-16  | Critical | Worked example from Â§5.1                    | A max 30,000; price 20,000; B max 25,000                                                             | B's 25,000 recorded; A leads at 25,500.                                              | Unit | â€”          |
| EV-P1-17  | High     | Leader bids manually above own lead         | A leads; A places a manual bid â‰¥ minNext                                                             | Rejected (`ALREADY_LEADING`); state unchanged.                                       | Unit | EC-P1-16   |

## 5. Acceptance Conditions

- All scenarios pass.
- Domain module contains no imports of Prisma, Redis, Socket.IO, or network/clock APIs.
- Milestone M1 passes.

## 6. Completion Checklist

- [x] EV-P1-01 â€“ EV-P1-17 passed
- [x] OP-1 and OP-7 implemented as approved
- [x] M1 exit check passed (`npm test -w backend -- domain`)
- [ ] Git commit `phase(P1): â€¦`

## 7. Results Log

| Date | Run by | Scenario IDs | Result (Pass/Fail) | Notes |
| ---- | ------ | ------------ | ------------------ | ----- |
|      |        |              |                    |       |
| 2026-12-30 | Cline  | EV-P1-01 – EV-P1-17 | Pass | `npm test -w backend -- domain`: 55 tests pass (25 baseline + 30 invariant/edge tests); full backend suite 82 pass. Typecheck, build, ESLint and Prettier clean. Domain imports only relative modules; no clock, random or env reads; no float rounding helpers (enforced by a purity test). Randomized fixed-seed test (50 runs x 40 steps) checks monotonic price, contiguous seq, price <= leader ceiling, and replay == step-by-step state. |
