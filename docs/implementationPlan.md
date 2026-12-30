# Implementation Plan — AuctionVerse: AI-Powered Live Auction House

> **References:** [problemStatement.md](problemStatement.md) (requirement IDs: O-x, P1-x, P2-x, P3-x, T-x, D-x) and [systemArchitecture.md](systemArchitecture.md) (section numbers §x, design decisions K-x).
> **Status:** The phases, their order and the planning decisions below were discussed and approved before writing.
> **Time budget:** 6 hours in total. Phases are listed in order with their dependencies; no phase has its own time limit.

---

## 1. Planning Decisions (Approved)

| #   | Decision                | Approved choice                                                                                                                                     |
| --- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| PD1 | Phase structure         | Eight phases, **P0 → P7**, run in order (§2).                                                                                                        |
| PD2 | Backend-first           | The frontend (P4) starts only after the bidding engine passes its load test (P3). AI screens are added in P5.                                       |
| PD3 | Testing                 | **Vitest** unit tests for the pure domain and fraud rules, written alongside each phase. **API integration tests (Supertest + a test database)** are written and run **after all implementation is finished** (P7). The load-test and fraud-test scripts provide end-to-end proof. |
| PD4 | Scope                   | **No fallback cuts.** All phases, including bonus Phase 3 (P6), are implemented.                                                                     |
| PD5 | Milestones              | Every phase ends with an **exit check**: a command and its expected pass result. When the check passes, the phase is committed to git.               |
| PD6 | Time-boxing             | None. The plan gives order and dependencies only.                                                                                                    |
| PD7 | Seed data               | A **fixed-seed generator script**: about 200 sold items across about 8 categories, demo users (seller, bidders, admin), 200 bot users, 3 demo auctions. |

### 1.1 Commit Convention

When a phase's exit check passes, commit with the message `phase(Pn): <short summary>`, for example `phase(P2): real-time bid engine across 2 instances`. Smaller commits within a phase are allowed.

---

## 2. Phase Overview

```mermaid
flowchart LR
    P0[P0 Foundation] --> P1[P1 Bidding Domain]
    P1 --> P2[P2 Real-time Engine]
    P2 --> P3[P3 Verification Tools]
    P3 --> P4[P4 Lightweight Frontend]
    P4 --> P5[P5 AI]
    P5 --> P6[P6 Payments + Automation]
    P6 --> P7[P7 Integration Tests + Submission]
```

| Phase | Name                              | Objective                                                                                     | Requirements covered                         |
| ----- | --------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------- |
| P0    | Foundation                        | One command starts the whole stack with 2 API instances, a load balancer and seed data.       | T-1, P1-8, P2-2, D1                          |
| P1    | Bidding Domain                    | Correct, pure, unit-tested auction rules.                                                     | P1-2, P1-3, P1-4, P1-5                       |
| P2    | Real-time Engine                  | Server-decided, serialized bidding across 2 instances, with live updates and a shared clock.  | P1-1, P1-6, P1-7, P1-8, T-2                  |
| P3    | Verification Tools                | Bots and a self-verifying 200-bidder load test.                                                | P1-9, T-3, T-4, O4                           |
| P4    | Lightweight Frontend              | Minimal Seller, Bidder and Admin screens on top of the existing APIs, with the clock-skew demo. | §5.1–5.3 of problem statement, T-5           |
| P5    | AI                                | Listing assistant, verified auctioneer, fraud detection with a measurable test.               | P2-1 – P2-6, T-6                             |
| P6    | Payments + Automation (bonus)     | Stripe test-mode charging with fallback to the next-highest bidder; automated emails.        | P3-1 – P3-7                                  |
| P7    | Integration Tests + Submission    | API integration test suite run on the finished system; README, DECISIONS.md, prompts, demo.   | T-7, D2 – D6, O10                            |

---

## 3. Phase Details

### P0 — Foundation

**Objective:** One command (`docker compose up`) starts Nginx, `api-1`, `api-2`, `worker`, `automation`, PostgreSQL, Redis, Mailpit, and a one-time `init` service that runs migrations and the seed script.

**Depends on:** —

**Tasks**

| #     | Task                                                                                                                                                      | Ref           |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| P0.1  | Repository layout: `/app`, `/backend`, `/automation`, `/infra`, `/docs`; npm workspaces; shared `tsconfig`; ESLint + Prettier.                             | §3.3          |
| P0.2  | Backend skeleton: Express app, pino logger with `INSTANCE_ID`, zod config loader, `helmet`, error handler, `GET /api/health`, `GET /api/time`.              | §3.2, §11     |
| P0.3  | Prisma schema for all tables in §4 (`users`, `auctions`, `bids`, `max_bids`, `sold_items`, `announcements`, `fraud_alerts`, `payment_attempts`), with unique constraints (`(auction_id, seq)`, `(bidder_id, client_bid_id)`), plus a migration that enables `pg_trgm` and adds a GIN trigram index on `sold_items.title`. | §4            |
| P0.4  | Fixed-seed generator: ~200 sold items across ~8 categories, demo seller/bidders/admin, 200 bot users, 3 demo auctions (short duration). The category list is exported for reuse by the AI prompt. | PD7, P2-2     |
| P0.5  | Auth: bcrypt passwords, JWT login (`POST /api/auth/login`, `GET /api/me`), role middleware (`SELLER`/`BIDDER`/`ADMIN`), suspended-user check.               | §10           |
| P0.6  | Dockerfiles (backend image shared by api, worker and automation; app build stage) and `docker-compose.yml` with health checks, `depends_on` conditions, and an uploads volume. | §3.1          |
| P0.7  | `infra/nginx.conf`: `least_conn` upstream for both API instances, WebSocket upgrade for `/socket.io/`, `/api/` proxy, static SPA, `/uploads/`, `X-Upstream` header. | K4            |
| P0.8  | `.env.example` with every variable from §11; `.gitignore`.                                                                                                 | §11           |

**Deliverables:** running stack, database schema, seed data, login API.

**Exit check (M0)**

| Command                                                            | Expected                                                                   |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `docker compose up -d` and `docker compose ps`                     | All services healthy; `init` exited with code 0.                           |
| Call `GET http://localhost:8080/api/health` repeatedly              | Responses show both `api-1` and `api-2` (`instanceId` / `X-Upstream`).     |
| `POST /api/auth/login` with a seeded user                          | JWT returned.                                                              |
| Mailpit UI at `http://localhost:8025`                              | Reachable.                                                                 |

Commit: `phase(P0): …`

---

### P1 — Bidding Domain

**Objective:** All auction rules as pure, side-effect-free functions in `backend/src/domain`, fully unit-tested. The bid engine (P2), the load-test verifier (P3), bid cancellation (P5) and the fraud simulator (P5) all use this module.

**Depends on:** P0 (project setup only; no database).

**Tasks**

| #    | Task                                                                                                                                              | Ref        |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| P1.1 | `increments.ts`: price bands → increment; `minNextBid(state)`. Integer cents.                                                                    | §5, P1-2   |
| P1.2 | `resolve.ts`: one-step resolution of manual and max bids using ceilings, earliest-`set_at` tie-break, leader manual bids rejected (`ALREADY_LEADING`), output = list of bid rows + new price/leader. | §5.1, P1-3 |
| P1.3 | `antiSnipe.ts`: extend if within the window, respecting the extension cap.                                                                       | P1-4       |
| P1.4 | `outcome.ts`: `NO_BIDS` / `RESERVE_NOT_MET` / `SOLD`, with winner and final price.                                                               | P1-5       |
| P1.5 | `replay.ts`: rebuild auction state from a list of valid bids and max bids (used for cancellation and by the verifier).                           | §7.4, §7.7 |
| P1.6 | Vitest unit tests: band edges, tie between equal maximums, raising one's own max, manual bid against a higher proxy, the §5.1 worked example, snipe extension and cap, reserve met/not met, replay producing the same state as step-by-step updates. | PD3        |

**Deliverables:** `backend/src/domain/*` with unit tests.

**Exit check (M1)**

| Command                                  | Expected                       |
| ---------------------------------------- | ------------------------------ |
| `npm test -w backend -- domain`          | All domain unit tests pass.    |

Commit: `phase(P1): …`

---

### P2 — Real-time Engine

**Objective:** The server decides bid order across both instances using a PostgreSQL row lock; live updates are broadcast through Socket.IO with the Redis adapter; auctions start and close through BullMQ; all clients share the server clock.

**Depends on:** P0, P1.

**Tasks**

| #     | Task                                                                                                                                                                                                         | Ref        |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| P2.1  | Bid service: Prisma interactive transaction → `SELECT … FOR UPDATE` on the auction row → idempotency check on `client_bid_id` → validation (status, deadline using `clock_timestamp()`, user active, bidder is not the seller, min next bid) → `domain.resolve` + `antiSnipe` → insert bids with sequential `seq` → update auction (`version+1`) → commit. Set the Prisma connection pool size. | §7.1, K2   |
| P2.2  | Max-bid service (set or raise) using the same transaction path.                                                                                                                                              | P1-3       |
| P2.3  | Socket.IO server: JWT check in the handshake, WebSocket-only transport, Redis adapter, `room:join`/`room:leave`, `bid:place` and `maxbid:set` with acks `{status, reason, seq, version, instanceId}`, `time:ping`. | §6.1, K3   |
| P2.4  | Post-commit side effects: broadcast `auction:update` (with `endsAt`, `serverNow`, `version`, `reserveMet`); enqueue placeholder `auctioneer` and `fraud-score` jobs (consumers built in P5).                 | §7.1       |
| P2.5  | Auction REST endpoints: create, update (only while `DRAFT`/`SCHEDULED`), schedule (configurable duration; past `starts_at` rejected), list live/upcoming, snapshot, bid history; seller's own listings. | §6.1, T-2  |
| P2.6  | Worker: `auction-start` and `auction-close` delayed jobs with deterministic IDs; close is idempotent under the row lock; reschedule on extension; a close job that finds `now < ends_at` enqueues a job for the current `ends_at`; broadcast via `@socket.io/redis-emitter`; reconciliation on startup and every `RECONCILE_INTERVAL_SEC` re-creates close jobs for `LIVE` auctions. | §7.2, §9   |
| P2.7  | Clock-sync server side: `serverNow` in every update and snapshot; `time:ping` handler.                                                                                                                       | §7.3, K6   |
| P2.8  | Test-only audit endpoint `GET /api/auctions/:id/audit` (enabled by `ENABLE_TEST_ENDPOINTS`).                                                                                                                 | §6.1       |
| P2.9  | Per-user rate limit on bid events; zod validation on all payloads.                                                                                                                                          | §10        |

**Deliverables:** working bidding backend running on 2 instances.

**Exit check (M2)** — using a small manual script (two `socket.io-client` connections through Nginx):

| Check                                                                                       | Expected                                                                        |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Client A (on `api-1`) bids; client B (on `api-2`)                                            | B receives `auction:update` with the new price and `version`.                   |
| Two competing max bids                                                                      | Result matches `domain.resolve`.                                                |
| Bid in the final 30 s                                                                       | `endsAt` extended; `extensionCount` increases; stops at the cap.                |
| Auction reaches `ends_at`                                                                   | Exactly one `auction:ended` with the correct outcome; reserve rule respected.   |
| Same `clientBidId` sent twice                                                               | Same ack returned; only one bid row stored.                                      |

Commit: `phase(P2): …`

---

### P3 — Verification Tools

**Objective:** A configurable bot engine and a self-verifying load test that proves the Phase 1 correctness claims.

**Depends on:** P2.

**Tasks**

| #    | Task                                                                                                                                                                                                       | Ref        |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| P3.1 | Bot engine (`backend/scripts/bots`): logs in seeded bot users, connects through Nginx, behaves according to a valuation, mix of manual and max bids, configurable timing including last-second bids; records every send and ack with `instanceId`. | T-3        |
| P3.2 | `npm run bots -- --auction <id> --bots N --max <range> --timing <profile>` for manual demos.                                                                                                               | T-3        |
| P3.3 | `npm run load-test -- --bots 200 --duration <sec> --snipe-pct <n>`: creates an auction, runs the bots, waits for `auction:ended`, fetches the audit data.                                                   | T-4        |
| P3.4 | Verifier: sent = acked; accepted acks = bot bid rows in the DB (by `client_bid_id`); `seq` 1..N with no gaps; prices never go down; exactly one winner (or correct no-sale outcome); final price and winner equal `domain.replay`; top-two-ceiling check; extensions ≤ cap; both instances served traffic. | §7.4, K14  |
| P3.5 | Summary table (sent / accepted / rejected by reason / split per instance / extensions / winner / final price / p50 and p95 ack latency) and a non-zero exit code on any failure.                            | T-4        |

**Deliverables:** bot and load-test scripts.

**Exit check (M3)**

| Command                                  | Expected                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| `npm run load-test -- --bots 200`        | Exit code 0; every check `PASS`; both `api-1` and `api-2` appear in the per-instance split. |

Record the measured results for the README. Commit: `phase(P3): …`

---

### P4 — Lightweight Frontend

**Objective:** A minimal React + Vite SPA that only shows server state and sends user actions; no business logic on the client.

**Depends on:** P3 (backend Phase 1 proven).

**Tasks**

| #    | Task                                                                                                                                                                      | Ref           |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| P4.1 | App setup: Vite + React + TypeScript, router, small API client (JWT), Socket.IO client (WebSocket only), minimal CSS, built into the Nginx image.                         | §8, K11       |
| P4.2 | `/login` with quick-pick buttons for seeded users; role-based route guards.                                                                                               | §8            |
| P4.3 | `/auctions`: live and upcoming lists.                                                                                                                                     | §5.2          |
| P4.4 | `/auctions/:id`: countdown from `endsAt` with the client clock offset, current price, reserve met/not met, bid history, bid box (shows the minimum next bid), max-bid box, version-gap check → request a snapshot. | §7.3, §9      |
| P4.5 | Clock-skew dev setting: `?clockSkewMs=` / dev panel toggle (saved in `localStorage`); debug overlay showing skew, offset and round-trip time.                              | T-5           |
| P4.6 | `/seller/listings` (manage listings, live bids, results) and a basic `/seller/new` form (manual entry; AI draft added in P5).                                              | §5.1          |
| P4.7 | `/admin/fraud` page skeleton (data and actions connected in P5).                                                                                                          | §5.3          |

**Deliverables:** SPA served at `http://localhost:8080`.

**Exit check (M4)**

| Check                                                                                                 | Expected                                                      |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Two browser windows (different bidders) in one room; one opened with `?clockSkewMs=120000`             | Countdowns match; bids appear live in both windows.          |
| Seller creates and schedules an auction with a short duration                                          | It goes live, can be bid on, and shows its final result.      |

Commit: `phase(P4): …`

---

### P5 — AI

**Objective:** Listing assistant, verified live auctioneer, and rule-based fraud detection with a reproducible caught/false-alarm report; admin actions connected end to end.

**Depends on:** P2 (job queue and events), P3 (bot engine reused by the fraud simulator), P4 (screens to extend).

**Tasks**

| #     | Task                                                                                                                                                                                                          | Ref                |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| P5.1  | Groq client (OpenAI-compatible): vision and text model names from environment variables, timeout, structured output parsing, and fallback when `GROQ_API_KEY` is missing.                                      | §7.5, K7           |
| P5.2  | `POST /api/listings/draft`: upload checks (type, size, count, random file names) → vision prompt limited to seeded categories → zod validation → fallback to a draft built from the seller's hint.            | §7.5, §10, P2-1    |
| P5.3  | Comparables: trigram similarity within the category, top-k (use all if fewer; none → no suggestion), median price (even count → mean of the middle two, rounded down to cents) → suggested starting price plus the comparables used. | §7.5, K9, P2-2     |
| P5.4  | Seller UI: photo upload → AI draft + comparables → edit → publish and schedule.                                                                                                                              | §8                 |
| P5.5  | Auctioneer worker: event and time triggers ("going once/twice", bid-cancellation correction), freshness check against `version`/`ends_at`, LLM rewording, **numeric/alias validator**, template fallback, save to `announcements`, emit `auctioneer:say`. | §7.6, K8, P2-3, P2-4 |
| P5.6  | Vitest unit tests for the auctioneer validator (wrong amount, made-up amount, wrong alias, too long → template used).                                                                                         | PD3, P2-4          |
| P5.7  | Fraud rules R1–R5 as pure functions + weighted score + explanation generator; `fraud-score` worker (per bid and at close) → `fraud_alerts`, keeping one `OPEN` alert per (user, auction) and updating it.                                                                   | §7.7, K10, P2-5    |
| P5.8  | Vitest unit tests for each fraud rule and the scoring threshold.                                                                                                                                             | PD3                |
| P5.9  | Admin API and UI: list alerts with explanations; cancel bid on live auctions only (state rebuilt with `domain.replay` under the lock and broadcast); suspend account (deactivate max bids, recompute live auctions, disconnect sockets); reinstate account; dismiss alert. | §7.7, §5.3         |
| P5.10 | `npm run fraud-test -- --auctions N --shills M --seed S`: fixed-seed simulator with planted shill bidders → production detector → prints planted / caught / missed / false alarms / precision / recall. | §7.7, P2-6, T-6    |
| P5.11 | Auctioneer feed in the auction room UI.                                                                                                                                                                       | §8                 |

**Deliverables:** AI features, fraud-test command, working admin actions.

**Exit check (M5)**

| Command / check                                                    | Expected                                                                                          |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `npm test -w backend`                                              | Domain, auctioneer-validator and fraud-rule unit tests pass.                                      |
| Upload photos in `/seller/new` (with and without `GROQ_API_KEY`)   | Draft fields filled; price suggestion shown with its comparables.                                 |
| Run bots on a live auction                                         | Every announcement's amount matches a committed bid; none appear for rejected bids.               |
| `npm run fraud-test -- --seed 42`                                  | Prints caught / false-alarm counts; same numbers on every run.                                    |
| Admin cancels the leading bid; suspends a user                     | Price and leader recomputed and broadcast; the suspended user's bids are rejected.                |
| `npm run load-test -- --bots 200`                                  | Still passes (no regression from the new background jobs).                                        |

Record the fraud-test results for the README. Commit: `phase(P5): …`

---

### P6 — Payments + Automation (Bonus)

**Objective:** Charge the winner in Stripe test mode, fall back to the next-highest bidder when payment fails, and automate post-auction emails through Mailpit.

**Depends on:** P2 (close job and its follow-up jobs), P4 (wallet screen), P5 (suspension affects who is eligible).

**Tasks**

| #     | Task                                                                                                                                                                                       | Ref          |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ |
| P6.1  | Card saving: `POST /api/payments/setup-intent`, `confirm-setup` storing `payment_method_id` and `card_fingerprint`; `/wallet` page with Stripe Elements.                                    | §7.8, P3-1   |
| P6.2  | Bid rule: when `PAYMENTS_ENABLED=true`, bidders without a saved card are rejected. Seeded demo and bot users get test cards; Stripe customers are created only when a charge is needed. One seeded bidder uses a declining test card. | §7.8         |
| P6.3  | `payment` worker: skip if the attempt is already `SUCCEEDED`; off-session `PaymentIntent` (`confirm=true`, idempotency key `payment_attempt:{id}`) for rank 1; on failure, offer to the next distinct bidder at their highest valid bid if it still meets the reserve; offer expiry (`OFFER_TTL_SEC`); accept/decline endpoints; mark unsold when no candidates are left. | §7.8, P3-2, P3-3 |
| P6.4  | `automation` service: email templates and BullMQ consumers for winner notification, invoice, seller payout summary, and relisting suggestion (new start price from the highest bid received and the comparables median, plus a reserve hint). | §7.8, P3-4 – P3-7 |
| P6.5  | Pending offers on `/wallet`.                                                                                                                                                               | §8           |
| P6.6  | Payment steps skipped and logged cleanly when Stripe keys are missing.                                                                                                                     | G5           |

**Deliverables:** Stripe test-mode payment flow, automation emails.

**Exit check (M6)**

| Check                                                                       | Expected                                                                                  |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Auction won by a bidder with a working test card                            | `payment_attempts` rank 1 `SUCCEEDED`; winner, invoice and payout emails in Mailpit.      |
| Auction won by the bidder with the declining test card                      | Rank 1 `FAILED`; rank 2 `OFFERED`; after accepting → `SUCCEEDED` and emails sent.         |
| Auction ends below the reserve / with no bids                               | Relisting suggestion email in Mailpit.                                                    |
| `docker compose up` without Stripe keys                                     | Phase 1–2 features work; payment steps logged as skipped.                                 |

Commit: `phase(P6): …`

---

### P7 — Integration Tests + Submission

**Objective:** Run the API integration tests against the finished system, re-run all proofs from a clean start, and produce the submission documents.

**Depends on:** P0–P6 (all implementation finished).

**Tasks**

| #    | Task                                                                                                                                                                                                             | Ref             |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| P7.1 | Integration test setup: Vitest + Supertest against a separate test database and Redis (Compose profile `test`), reset and seed before each suite.                                                                 | PD3             |
| P7.2 | Integration tests: auth and role guards; auction CRUD and scheduling; bid acceptance and rejection reasons; idempotency; concurrent bids on one auction (no gaps in `seq`); close outcomes (sold / reserve not met / no bids); listing draft fallback path; admin cancel and suspend; payment fallback with Stripe mocked. | PD3             |
| P7.3 | Fix any defects the integration tests find; re-run unit tests, the load test and the fraud test.                                                                                                                | —               |
| P7.4 | Clean-start check: `docker compose down -v` then `docker compose up` → follow the README from scratch.                                                                                                          | T-1, T-7        |
| P7.5 | `README.md`: prerequisites, one-command start, URLs, seeded accounts, how to reproduce every feature, test commands, **measured results** (load test and fraud test).                                             | D2, T-7         |
| P7.6 | `DECISIONS.md`: decisions K1–K14 with alternatives and trade-offs, plus resolved open points (increment bands, snipe cap, fraud thresholds, dataset size).                                                        | D3              |
| P7.7 | Prompt sharing: `docs/prompts.md` (or a chat link).                                                                                                                                                              | D4              |
| P7.8 | Demo script and recording (≤ 5 minutes): concurrent auctions, load test, clock skew, AI listing, auctioneer, fraud test + admin, payment fallback + Mailpit.                                                      | D6              |

D5 (n8n export) does not apply, because automation uses BullMQ workers (K13).

**Deliverables:** integration test suite, README.md, DECISIONS.md, prompts, demo video.

**Exit check (M7)**

| Command / check                                         | Expected                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------ |
| `npm run test:integration`                              | All integration tests pass.                                  |
| `npm test -w backend`                                   | All unit tests pass.                                         |
| `npm run load-test -- --bots 200`                       | Exit code 0.                                                 |
| `npm run fraud-test -- --seed 42`                       | Numbers match those in the README.                           |
| Fresh clone → README steps                              | Every demoed feature can be reproduced.                      |

Commit: `phase(P7): …`

---

## 4. Requirement Traceability

| Requirement                         | Implemented in   | Verified by                                         |
| ----------------------------------- | ---------------- | --------------------------------------------------- |
| P1-1 Multiple live auctions         | P2               | M2, M4, integration tests                           |
| P1-2 Increment bands                | P1               | Unit tests, M3 verifier                             |
| P1-3 Max (proxy) bidding            | P1, P2           | Unit tests, M2, M3 replay                           |
| P1-4 Anti-sniping with cap          | P1, P2           | Unit tests, M2, M3 (`--snipe-pct`)                  |
| P1-5 Reserve                        | P1, P2           | Unit tests, M2, integration tests                   |
| P1-6 Matching countdown             | P2, P4           | M4 (clock-skew demo)                                |
| P1-7 Server decides order/winner    | P2               | M3                                                  |
| P1-8 2 instances                    | P0, P2           | M0, M3 per-instance split                           |
| P1-9 200-bidder load test           | P3               | M3                                                  |
| P2-1 Listing assistant              | P5               | M5                                                  |
| P2-2 Seeded sold-items dataset      | P0, P5           | M0, M5                                              |
| P2-3 / P2-4 Verified auctioneer     | P5               | Validator unit tests, M5                            |
| P2-5 / P2-6 Fraud detection + test  | P5               | Rule unit tests, M5 fraud-test                      |
| P3-1 – P3-3 Payments + fallback     | P6               | M6, integration tests (Stripe mocked)               |
| P3-4 – P3-7 Automation              | P6               | M6 (Mailpit)                                        |
| T-1 – T-7                           | P0, P2–P5, P7    | M0, M3, M4, M5, M7                                  |
| D1 – D6                             | P0, P7           | M7                                                  |

---

## 5. Cross-Phase Dependencies

| Item                                        | Produced in | Used in              |
| ------------------------------------------- | ----------- | -------------------- |
| Prisma schema and seed (users, sold items)  | P0          | All phases           |
| Pure domain module (`resolve`, `replay`)    | P1          | P2, P3, P5, P7       |
| Post-commit job hooks (`auctioneer`, `fraud-score`) | P2  | P5                   |
| Close-job follow-up jobs (deterministic IDs) | P2         | P5, P6               |
| Audit endpoint                              | P2          | P3, P7               |
| Bot engine                                  | P3          | P5 (fraud simulator), P7 demo |
| SPA shell, auction room, admin skeleton     | P4          | P5, P6               |
| Category list export                        | P0          | P5 (vision prompt)   |

---

## 6. Risks and Mitigations

| Risk                                                                 | Mitigation                                                                                                                   |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Connection pool runs out under 200 concurrent bids                   | Set the Prisma `connection_limit` per instance and keep the locked transaction short (P2.1); M3 measures ack latency.       |
| Groq free-tier rate limits or outages during the demo                | Template fallbacks (P5.1); the auctioneer never waits on the LLM longer than `AI_TIMEOUT_MS`.                                |
| Unreliable timing in Docker on Windows/macOS                          | All deadlines use the database clock; the client countdown is display-only.                                                  |
| Stripe test API unreachable                                           | Payment steps skip cleanly (P6.6); integration tests mock Stripe.                                                            |
| Integration tests run only at the end (PD3) and may find defects late | Unit tests and exit checks M0–M6 catch most defects earlier; P7.3 includes time for fixes and re-runs of every proof.        |
| No fallback cuts (PD4) within the 6-hour budget                       | Strict phase order with backend first, so the required phases are complete before the bonus phase starts.                    |
