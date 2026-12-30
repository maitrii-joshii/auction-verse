# DECISIONS

Design decisions K1–K14 (from [systemArchitecture.md §12](docs/systemArchitecture.md)), the approved
open points OP-1 – OP-12 (from [edgeCase.md §9](docs/edgeCase.md)) and the planning decisions.

## Architecture decisions

| ID  | Decision                                                       | Alternatives considered                               | Why / trade-off                                                                                                                                                  |
| --- | -------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | Node.js + TypeScript + Express                                 | Fastify, NestJS, FastAPI, Go                          | One language for backend, bots and frontend; good Socket.IO support. Less built-in structure than NestJS.                                                        |
| K2  | PostgreSQL row lock (`FOR UPDATE`) serializes bids per auction | Redis Lua bid engine; single-writer partitioned queue | One durable source of truth, easiest to prove correct across 2 instances. Per-auction throughput is bounded by lock hold time, far above what 200 bidders need.  |
| K3  | Socket.IO + Redis adapter                                      | Raw `ws` + custom pub/sub; SSE + REST                 | Rooms, acks, reconnection and cross-instance broadcast without custom code. Protocol overhead vs raw WebSocket.                                                   |
| K4  | Nginx `least_conn`, WebSocket-only clients                     | Traefik, HAProxy; sticky sessions                     | `least_conn` suits long-lived connections; forcing WebSocket removes the need for stickiness.                                                                    |
| K5  | BullMQ delayed jobs + idempotent close under the lock          | Postgres polling worker with `SKIP LOCKED`            | Precise close timing and reuse for payment jobs; correctness comes from DB state, not job delivery (reconciliation recovers lost jobs).                          |
| K6  | Absolute `endsAt` + NTP-style offset on the client             | Server broadcasts remaining seconds every tick        | Independent of device clock and latency; low bandwidth; makes the clock-skew demo simple.                                                                        |
| K7  | Groq free tier with template fallback                          | Gemini free tier; local Ollama                        | Fast, vision-capable, OpenAI-compatible; the fallback keeps one-command start working without a key. Depends on an external free tier.                           |
| K8  | Event-driven auctioneer: the LLM only rephrases, a numeric/alias validator gates every line | Template-only auctioneer | An announcement can never carry a wrong price, while still using AI.                                                                                              |
| K9  | Price = median of trigram-similar comparables, never the LLM   | pgvector embeddings                                   | Deterministic and explainable, no embedding service. Weaker semantic matching.                                                                                   |
| K10 | Rule-based fraud scoring (R1–R5, weighted)                     | LLM classification; rules + statistical anomaly       | Reproducible caught / false-alarm numbers and plain explanations for admins.                                                                                     |
| K11 | React + Vite SPA, no UI library                                | htmx/Alpine; Next.js                                  | Light, quick, good for real-time UI; no SSR needed.                                                                                                              |
| K12 | Prisma + JWT with seeded users                                 | Drizzle, plain SQL                                    | Quick schema and migrations, raw SQL for locks and trigram queries. Interactive transactions hold a pooled connection.                                          |
| K13 | Payments via Stripe test mode + BullMQ workers + Mailpit       | n8n self-hosted; omit payments                        | No extra service; reuses the queue. No n8n export is needed (D5 is conditional).                                                                                 |
| K14 | Pure domain module shared by engine and verifiers              | Verifier with its own logic                           | Engine and replay verifier run identical rules. A shared bug would show in both, so independent invariant checks (top-two ceilings, monotonic prices, gap-free `seq`) are added. |

## Resolved open points (all approved)

| ID    | Decision                                                                                                                                                  |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OP-1  | A bid with exactly 30 s remaining counts as an extension toward the cap even though `ends_at` does not change.                                             |
| OP-2  | Reconciliation runs on worker startup and every `RECONCILE_INTERVAL_SEC`, so a Redis restart without a worker restart is recovered.                         |
| OP-3  | A close job that finds `now < ends_at` enqueues a close job for the current `ends_at` (deterministic ID), covering a crash between commit and reschedule.   |
| OP-4  | Scheduling with `starts_at` in the past is rejected. Price, reserve and timing can be edited only while `DRAFT` or `SCHEDULED`.                             |
| OP-5  | Use all comparables found (1..k); none → no suggestion. Even count → mean of the two middle values, rounded down to cents.                                  |
| OP-6  | Before charging, check the attempt is not already `SUCCEEDED`; use the Stripe idempotency key `payment_attempt:{id}` on every `PaymentIntent`.               |
| OP-7  | The leader's manual bid above their own winning bid is rejected (`ALREADY_LEADING`); the leader raises their max bid instead.                               |
| OP-8  | Sellers cannot bid on their own auctions (`OWN_AUCTION`).                                                                                                  |
| OP-9  | After an admin cancels a bid, the auctioneer announces a correction with the new price, checked by the same validator.                                     |
| OP-10 | One `OPEN` fraud alert per (user, auction) (or per user when there is no auction); new evidence updates it.                                                 |
| OP-11 | Bids cannot be cancelled after an auction ends. Suspension affects only live and future auctions and offer eligibility; payments already made are untouched. |
| OP-12 | Admin reinstate action added (`POST /admin/users/:id/reinstate`). Max bids deactivated by the suspension stay off.                                          |
## Other resolved points

| Topic              | Decision                                                                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Increment bands    | Below 100.00: 1.00 · below 500.00: 5.00 · below 1,000.00: 10.00 · below 5,000.00: 25.00 · otherwise 100.00 (integer cents, `backend/src/domain/increments.ts`). |
| Snipe window / cap | 30 s window (`SNIPE_WINDOW_SEC`), at most 10 extensions (`SNIPE_MAX_EXTENSIONS`).                                                                          |
| Fraud thresholds   | Alert at score >= 0.5; weights R1 0.35, R2 0.20, R3 0.15, R4 0.10, R5 0.20; rule parameters are `FRAUD_*` variables (see `.env.example`).                  |
| Dataset size       | About 200 sold items in 8 categories, 2 sellers, 4 demo bidders, 1 admin, 200 bot users and 3 demo auctions, from a fixed-seed script.                      |
| Time authority     | All deadlines use the database clock (`clock_timestamp()`); the client countdown is display-only.                                                           |

## Planning decisions (implementation plan section 1)

| ID  | Decision                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PD3 | Pure domain and fraud rules have Vitest unit tests written alongside each phase. API integration tests (Vitest + Supertest, separate test database and Redis) were written at the end (P7). |
| P7  | Integration tests call the real Express app and the real engine against PostgreSQL and Redis. Stripe is an in-memory fake and Socket.IO broadcasts are recorded by a fake publisher, so the suite needs no network. The WebSocket transport itself is covered by the P2 scripts and the load test. A guard refuses to run against anything that is not the test database. |
