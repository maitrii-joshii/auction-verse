# AuctionVerse — AI-Powered Live Auction House

Real-time auctions with server-decided bid order across two API instances, proxy (max) bidding,
anti-sniping, a listing assistant, a verified AI auctioneer, rule-based fraud detection, and
Stripe test-mode payments with next-highest-bidder fallback.

Design documents: [problem statement](docs/problemStatement.md) ·
[architecture](docs/systemArchitecture.md) · [implementation plan](docs/implementationPlan.md) ·
[edge cases](docs/edgeCase.md) · [DECISIONS.md](DECISIONS.md) · [prompts used](docs/prompts.md) ·
[demo script](docs/demoScript.md)

## Prerequisites

- Docker with Compose v2
- Node.js 20+ and npm (only for the test and verification scripts; run `npm install` once)
- Optional: a Groq API key (AI features fall back to templates without it) and Stripe test keys
  (payment steps are skipped and logged without them)

## Start

```bash
cp .env.example .env        # optional: every value has a development default
docker compose up -d --build
docker compose ps           # all services healthy; `init` exited with code 0
```

`init` applies the migrations (including `pg_trgm`) and runs the fixed-seed generator before the API
instances, worker and automation service start. Re-running it is safe.

| URL                              | What                                                 |
| -------------------------------- | ---------------------------------------------------- |
| http://localhost:8080            | The app (SPA, API and WebSocket through Nginx)       |
| http://localhost:8080/api/health | Repeat it: `instanceId` alternates `api-1` / `api-2` |
| http://localhost:8025            | Mailpit (all outgoing emails)                        |

### Seeded accounts (password `password123`)

| Role   | Emails                                                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Seller | `seller1@auctionverse.test`, `seller2@auctionverse.test`                                                                                                |
| Bidder | `bidder1` … `bidder3@auctionverse.test` (working test card); `bidder4@auctionverse.test` (always-declining test card, for the payment-fallback demo)    |
| Admin  | `admin@auctionverse.test`                                                                                                                               |
| Bots   | `bot001` … `bot200@auctionverse.test`                                                                                                                   |

The seed also contains about 200 sold items in 8 categories and 3 demo auctions (created as `DRAFT`
so each demo starts with a fresh countdown).

## Reproduce every feature

| Feature                           | How                                                                                                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Concurrent live auctions          | Log in as `seller1`, schedule two demo auctions from `/seller/listings`; open both in `/auctions`.                                                              |
| Two instances, one result         | Open an auction in two windows as different bidders; bids appear in both. `curl` `/api/health` repeatedly.                                                      |
| Max (proxy) bidding, anti-sniping | Use the max-bid box; bid in the last 30 s and watch `endsAt` move (capped at 10 extensions).                                                                    |
| Clock skew                        | Open `/auctions/<id>?clockSkewMs=120000`: the countdown still matches the other window.                                                                         |
| Bots                              | `npm run bots -- --auction <id> --bots 20 --max 10000-50000 --timing backloaded` (PowerShell: `npm run bots -- -- --auction ...`)                              |
| Load test                         | `npm run load-test -- --bots 200`                                                                                                                               |
| AI listing                        | `/seller/new`: add photos and/or a hint → draft, comparables and a median price suggestion.                                                                     |
| AI auctioneer                     | Run the bots on a live auction; the feed in the room shows announcements validated against committed bids.                                                      |
| Fraud detection                   | `npm run fraud-test -- --seed 42`; alerts and actions in `/admin/fraud` (cancel bid, suspend, reinstate, dismiss).                                              |
| Payment fallback                  | Set `PAYMENTS_ENABLED=true` and Stripe test keys, let `bidder4` win an auction: rank 1 `FAILED`, rank 2 `OFFERED`; accept it in `/wallet`. Emails land in Mailpit. |

## Tests

```bash
npm test -w backend                 # unit tests: domain, auctioneer validator, fraud rules, payments, ...
npm run test:integration:up         # start the separate test Postgres + Redis (Compose profile `test`)
npm run test:integration            # API integration tests (Vitest + Supertest)
npm run test:integration:down       # remove the test containers
npm run load-test -- --bots 200     # self-verifying load test (stack must be running)
npm run fraud-test -- --seed 42     # fixed-seed fraud simulation
```

The integration tests use their own database (`auctionverse_test`, port 55432) and Redis (port
56379). A guard refuses to run if the database name does not end in `_test` or if the URLs equal the
development `DATABASE_URL` / `REDIS_URL`. The suite migrates and seeds the test database itself, and
every suite resets the volatile tables first. Stripe is replaced by an in-memory fake, so no network
access is needed. Override the targets with `TEST_DATABASE_URL` / `TEST_REDIS_URL`.

What the integration suite covers (`backend/tests/integration`):

| Suite                                             | Scenarios                                                                               |
| ------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `auth`                                            | EV-P0-08 – 11: login, JWT checks, role guards, suspended user                           |
| `auctions`, `auctionViews`                        | EV-P2-25: CRUD, scheduling rules, listings, snapshots, reserve hidden                   |
| `bidding`, `idempotency`, `concurrency`           | EV-P2-21 – 23: rejection reasons, idempotent retries, 40 parallel bids, gap-free `seq`  |
| `lifecycle`                                       | EV-P2-24: SOLD / RESERVE_NOT_MET / NO_BIDS, exactly-once close, start job               |
| `listings`                                        | EV-P5-22: draft fallback without a Groq key, upload checks                              |
| `admin`, `adminSuspend`                           | EV-P5-23: cancel bid, suspend, reinstate, dismiss alert                                 |
| `payments`, `paymentsOffers`, `payments.cardRule` | EV-P6-16: Stripe mocked; fail → offer → accept, decline, expiry, card rule              |

## Measured results

These numbers come from fresh runs on a clean stack (`docker compose down -v` then `up`) during phase 7
(see also the logs in [phase 3](docs/eval/phase-3-eval.md) and [phase 5](docs/eval/phase-5-eval.md)).
Latency depends on the machine; re-run the commands above to compare. The fraud-test numbers are deterministic for a given seed and must match a fresh run
(EC-P7-03).

**Load test** (`npm run load-test -- --bots 200`; PowerShell: `-- -- --bots 200`), fresh run in phase 7
(counts, prices and latencies vary a little per run because bot timing is random; the 13 checks
must always pass): 242 sent, 242 acked, 0 lost; 114
accepted, 128 rejected (`BELOW_MINIMUM`); `api-1` 118 / `api-2` 124; 10/10 snipe extensions; SOLD
at 199,500 cents; ack latency p50 37 ms, p95 237 ms; exit 0, 13/13 checks passed.

**Fraud test** (`npm run fraud-test -- --seed 42`; PowerShell: `-- -- --seed 42`; re-run in phase 7
with identical output, signals R1=120 R2=240 R3=301 R4=30 R5=240; defaults `--auctions 30 --shills 8`): planted 240,
caught 240, missed 0, false alarms 0, precision 100.0 %, recall 100.0 %. The simulator plants shills
with the signatures the detector looks for, so the perfect score demonstrates reproducibility and
correct wiring, not real-world accuracy.

## Repository layout

`/app` React + Vite SPA · `/backend` API, worker, Prisma schema, seed, bots, fraud simulator, tests ·
`/automation` BullMQ email consumers · `/infra` Nginx · `/docs` plans, evaluations, prompts.
There is no n8n export: automation uses BullMQ workers (decision K13).
