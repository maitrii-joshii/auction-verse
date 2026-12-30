# System Architecture — AuctionVerse: AI-Powered Live Auction House

> **Reference:** [problemStatement.md](problemStatement.md). Requirement IDs (P1-x, P2-x, P3-x, T-x, O-x) refer to that document.
> **Status:** Technology and design decisions in this document were discussed and explicitly approved before writing. Items marked **(configurable)** are defaults that can be changed through environment variables.
> **Time budget:** 6 hours. The design favours the simplest approach that can be shown to be correct.

---

## 1. Architectural Goals

| #   | Goal                                                                                                       | Drives                  |
| --- | ---------------------------------------------------------------------------------------------------------- | ----------------------- |
| G1  | **Correctness first.** The server decides bid order and the winner; no bid is lost or applied twice.        | P1-3, P1-7, P1-9        |
| G2  | **Horizontal by default.** API instances are stateless; all shared state lives in PostgreSQL and Redis.     | P1-8, T-1               |
| G3  | **Single source of truth.** PostgreSQL holds all auction state. Redis is used only for fan-out and job queues. | P1-7, P1-9           |
| G4  | **AI never decides facts.** The LLMs write text; prices, bids and fraud scores come from deterministic code. | P2-1, P2-4, P2-6        |
| G5  | **Works without paid or optional keys.** AI falls back to templates when no Groq key is set; Stripe uses test mode only. | Constraints, T-1 |
| G6  | **Self-verifying.** Every claimed property can be checked by a script that returns a non-zero exit code on failure. | T-3 – T-6               |
| G7  | **Lightweight frontend.** One small SPA with almost no logic; all business rules live on the backend.       | Scope                   |

---

## 2. Technology Stack (Approved)

| Concern               | Choice                                                                 | Notes                                                                                     |
| --------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Backend runtime       | **Node.js 20 + TypeScript + Express**                                  | REST API + Socket.IO server in the same process.                                          |
| Real-time transport   | **Socket.IO** + **`@socket.io/redis-adapter`**                         | One room per auction; the Redis adapter delivers broadcasts to clients on both instances. |
| Load balancer         | **Nginx**, `least_conn`                                                | Upgrades WebSocket connections, serves the SPA and uploaded images.                       |
| Database              | **PostgreSQL 16** (+ `pg_trgm` extension)                              | Source of truth; per-auction row lock for bids; trigram similarity for comparables.       |
| ORM / data access     | **Prisma**                                                             | Interactive transactions; `$queryRaw` for `SELECT … FOR UPDATE` and trigram queries.      |
| Cache / pub-sub / queue | **Redis 7**                                                          | Socket.IO adapter, BullMQ backend. Holds no authoritative auction state.                  |
| Jobs / timers         | **BullMQ**                                                             | Auction start/close, auctioneer, fraud scoring, payments, automation.                     |
| AI provider           | **Groq free tier** (Llama vision model for listings, Llama text model for the auctioneer) | OpenAI-compatible HTTP API. Model names set through env vars. Template fallback when no key is set. |
| Auth                  | **JWT** (HS256) + bcrypt; seeded users                                 | Roles: `SELLER`, `BIDDER`, `ADMIN`.                                                       |
| Validation            | **zod**                                                                | All REST bodies and Socket.IO payloads.                                                   |
| Frontend              | **React + Vite + TypeScript** SPA, minimal CSS, no UI library          | Role-based routes; built to static files served by Nginx.                                 |
| Payments (bonus)      | **Stripe test mode** (SetupIntent + off-session PaymentIntent)         | No real money.                                                                            |
| Email (bonus)         | **Mailpit** (SMTP sink + web UI) via Nodemailer                        | Shows all automation emails.                                                              |
| Bots / load / fraud tests | **TypeScript scripts** (`socket.io-client`)                        | Same language as the backend; can reuse the pure bidding-rule module.                     |
| Orchestration         | **Docker Compose**                                                     | One command: `docker compose up`.                                                         |
| Logging               | **pino** (JSON), every line tagged with `instanceId`                   | Lets the load test show traffic on both instances.                                        |

---

## 3. System Context and Components

### 3.1 Deployment View (Docker Compose)

```mermaid
flowchart LR
    subgraph Clients
        S[Seller UI]
        B[Bidder UI]
        A[Admin UI]
        BOT[Bot / Load-test / Fraud-test scripts]
    end

    subgraph Compose["docker compose up"]
        NG[Nginx<br/>least_conn LB<br/>+ static SPA + /uploads]
        API1[api-1<br/>Express + Socket.IO]
        API2[api-2<br/>Express + Socket.IO]
        WK[worker<br/>BullMQ consumers]
        AUT[automation<br/>BullMQ consumers]
        PG[(PostgreSQL 16)]
        RD[(Redis 7)]
        MP[Mailpit]
        VOL[(uploads volume)]
        INIT[init<br/>migrate + seed<br/>one-shot]
    end

    GROQ[[Groq API<br/>free tier]]
    STRIPE[[Stripe<br/>test mode]]

    S & B & A & BOT -->|HTTP + WebSocket| NG
    NG --> API1 & API2
    API1 & API2 --> PG
    API1 & API2 <--> RD
    WK --> PG
    WK <--> RD
    AUT --> PG
    AUT <--> RD
    API1 & API2 --> VOL
    NG --> VOL
    API1 & API2 -.vision.-> GROQ
    WK -.auctioneer text.-> GROQ
    API1 & API2 -.SetupIntent.-> STRIPE
    WK -.PaymentIntent.-> STRIPE
    AUT -->|SMTP| MP
    INIT --> PG
```

### 3.2 Components

| Component        | Responsibility                                                                                                                                                                                      | Scaling / State                                                |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **Nginx**        | Single entry point (`:8080`). Serves the built SPA, proxies `/api/*` and `/socket.io/*` to `api-1`/`api-2` with `least_conn`, handles the WebSocket upgrade, serves `/uploads/*` from the shared volume. Adds an `X-Upstream` response header for debugging. | Stateless.                                                     |
| **api-1, api-2** | Same image, same code. REST API (auth, listings, auctions, admin, payments setup), Socket.IO (rooms, bids, clock sync), the bid engine (transactional), AI listing assistant calls. | Stateless. `INSTANCE_ID` env var. Health check at `/api/health`. |
| **worker**       | BullMQ consumers: `auction-start`, `auction-close`, `auctioneer`, `fraud-score`, `payment`. Sends room events to clients through `@socket.io/redis-emitter`. | Stateless; BullMQ makes sure each job is processed by only one consumer. |
| **automation**   | BullMQ consumers for post-auction automation: winner notification, invoice, seller payout summary, relisting suggestion. Sends email through Mailpit. | Stateless.                                                     |
| **PostgreSQL**   | All durable state: users, auctions, bids, max bids, sold-items dataset, fraud alerts, announcements, payments. | Single instance (enough for the 200-bidder target).            |
| **Redis**        | Socket.IO adapter pub/sub, BullMQ queues and delayed jobs. | Not authoritative; losing it loses only in-flight events and jobs, which can be recovered (§9). |
| **Mailpit**      | Catches all outgoing email; web UI at `:8025`. | Dev only.                                                      |
| **init**         | One-shot container: `prisma migrate deploy` then seed (users, sold-items dataset, demo auctions). API, worker and automation start after it succeeds. | Runs once.                                                     |

### 3.3 Repository Layout

Covers both directory lists in problemStatement §10.

```
/app            React + Vite SPA (Seller, Bidder, Admin routes)
/backend        Express API, Socket.IO, bid engine, worker, Prisma schema, seed
  /src/domain   Pure, side-effect-free rules (increments, proxy resolution, anti-sniping, fraud rules)
  /scripts      bots, load-test, fraud-test, seed
/automation     BullMQ automation consumers + email templates (npm workspace, uses backend's Prisma client)
/docs           problemStatement.md, systemArchitecture.md, prompts.md
/infra          nginx.conf
docker-compose.yml, README.md, DECISIONS.md
```

The **pure domain module** (`backend/src/domain`) has no I/O. The bid engine uses it, and the load-test verifier uses it to replay the recorded bid log independently (§7.4).

---

## 4. Data Model

All money is stored as **integer cents (USD)**. All timestamps are `timestamptz`.

```mermaid
erDiagram
    USER ||--o{ AUCTION : sells
    USER ||--o{ BID : places
    USER ||--o{ MAX_BID : sets
    AUCTION ||--o{ BID : has
    AUCTION ||--o{ MAX_BID : has
    AUCTION ||--o{ ANNOUNCEMENT : has
    AUCTION ||--o{ FRAUD_ALERT : has
    AUCTION ||--o{ PAYMENT_ATTEMPT : has
    USER ||--o{ FRAUD_ALERT : about
```

| Table              | Key columns                                                                                                                                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`            | `id`, `email` (unique), `password_hash`, `display_name`, `role`, `status` (`ACTIVE`/`SUSPENDED`), `signup_ip`, `stripe_customer_id?`, `payment_method_id?`, `card_fingerprint?`, `created_at`                                                                                               |
| `auctions`         | `id`, `seller_id`, `title`, `description`, `category`, `image_urls[]`, `starting_price`, `reserve_price?`, `status` (`DRAFT`/`SCHEDULED`/`LIVE`/`ENDED`/`CANCELLED`), `starts_at`, `ends_at`, `original_ends_at`, `extension_count`, `current_price`, `leader_id?`, `bid_seq`, `version`, `outcome?` (`SOLD`/`RESERVE_NOT_MET`/`NO_BIDS`), `winner_id?`, `final_price?` |
| `bids`             | `id`, `auction_id`, `bidder_id`, `amount`, `kind` (`MANUAL`/`PROXY`), `seq` (unique per auction, no gaps), `client_bid_id` (unique per bidder, for idempotency), `status` (`VALID`/`CANCELLED`), `created_at`                                                                               |
| `max_bids`         | `auction_id`, `bidder_id` (PK pair), `max_amount`, `set_at` (breaks ties: earlier wins), `active`                                                                                                                                                                                           |
| `sold_items`       | `id`, `title`, `description`, `category`, `sold_price`, `sold_at` — seeded dataset (P2-2), GIN trigram index on `title`                                                                                                                                                                      |
| `announcements`    | `id`, `auction_id`, `event_version`, `type`, `text`, `source` (`LLM`/`TEMPLATE`), `created_at`                                                                                                                                                                                              |
| `fraud_alerts`     | `id`, `auction_id?`, `user_id`, `score`, `signals` (jsonb: rule id, value, threshold, weight), `explanation`, `status` (`OPEN`/`DISMISSED`/`ACTIONED`), `created_at`                                                                                                                         |
| `payment_attempts` | `id`, `auction_id`, `bidder_id`, `amount`, `rank` (1 = winner, 2 = next-highest, …), `stripe_payment_intent_id?`, `status` (`PENDING`/`OFFERED`/`SUCCEEDED`/`FAILED`/`DECLINED`/`EXPIRED`), `created_at`                                                                                   |

`auctions.version` is incremented on every state change. Clients use it to spot missed events (§9).

---

## 5. Auction Rules (Approved Defaults)

| Rule                    | Default                                                                                                                       | Config                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Bid increments (P1-2)   | $0–99.99 → $1 · $100–499.99 → $5 · $500–999.99 → $10 · $1,000–4,999.99 → $25 · $5,000+ → $100. Based on the current price. | Table in `domain/increments.ts`         |
| Minimum next bid        | `starting_price` if there are no bids, otherwise `current_price + increment(current_price)`                                 | —                                       |
| Anti-sniping (P1-4)     | A bid accepted while `ends_at − now ≤ 30 s` sets `ends_at = now + 30 s`, up to **10** extensions per auction.               | `SNIPE_WINDOW_SEC`, `SNIPE_MAX_EXTENSIONS` |
| Reserve (P1-5)          | Hidden from bidders; the room shows only “reserve met / not met”. If `final_price < reserve`, the item is not sold.          | Per auction                             |
| Proxy tie (P1-3)        | Equal maximums: the one set **earlier** (`set_at`) wins.                                                                     | —                                       |
| Auction length (T-2)    | Set per auction at scheduling time; the seed uses a short default.                                                           | `DEFAULT_AUCTION_DURATION_SEC`          |
| Snipe at exactly 30 s   | Counts as an extension, even though `ends_at` doesn't move.                                                                  | —                                       |
| Leader manual bid       | Rejected (`ALREADY_LEADING`); the leader raises their max bid instead.                                                       | —                                       |
| Seller self-bidding     | Rejected (`OWN_AUCTION`).                                                                                                     | —                                       |
| Scheduling / editing    | `starts_at` in the past is rejected. Price, reserve and timing can be edited only while `DRAFT` or `SCHEDULED`.              | —                                       |
| Currency                | USD, integer cents.                                                                                                           | —                                       |

### 5.1 Bid Resolution Algorithm (P1-3)

Each bidder has a **ceiling** per auction: `max(highest valid manual bid, active max_bid)`. The current leader is never outbid by their own proxy.

After an action is accepted (a manual bid at amount `A ≥ minNext`, or a new or raised max bid), the engine resolves the result **in one step**. There is no loop of bids.

1. If the action is a manual bid by a non-leader: record `MANUAL` bid at `A`, `leader = bidder`, `price = A`.
   If the action is a max bid by a non-leader: treat the bidder as a challenger with ceiling = their max.
2. Let `L` = leader, `Lc` = leader's ceiling. Let `C` = the highest ceiling among non-leaders (earliest `set_at` on ties), and `Cc` its value.
3. If `Cc < price + inc(price)`, nothing more happens.
4. If `Cc > Lc` **or** (`Cc == Lc` and the challenger set it earlier): the challenger leads.
   `price = min(Cc, Lc + inc(Lc))`. Record a `PROXY` bid for the old leader at `Lc` (if `Lc > old price`), then a bid for the challenger at `price`.
5. Otherwise the leader keeps the lead.
   `price = min(Lc, Cc + inc(Cc))`. Record the challenger's bid at `Cc`, then a `PROXY` bid for the leader at `price`.

*Example:* A sets max $300, then B sets max $250, current price $200 ($5 increment band) → B's $250 is recorded, A leads at **$255**.

---

## 6. Interactions

### 6.1 Interfaces

**REST (`/api`, JSON, JWT bearer):**

| Area     | Endpoints (indicative)                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth     | `POST /auth/login`, `GET /me`                                                                                                               |
| Seller   | `POST /listings/draft` (multipart photos → AI draft + price suggestion), `POST /auctions`, `PATCH /auctions/:id`, `POST /auctions/:id/schedule`, `GET /seller/auctions` |
| Bidder   | `GET /auctions?status=live\|upcoming`, `GET /auctions/:id` (snapshot), `GET /auctions/:id/bids`                                             |
| Admin    | `GET /admin/fraud-alerts`, `POST /admin/bids/:id/cancel`, `POST /admin/users/:id/suspend`, `POST /admin/users/:id/reinstate`, `POST /admin/fraud-alerts/:id/dismiss`          |
| Payments | `POST /payments/setup-intent`, `POST /payments/confirm-setup`, `POST /offers/:id/accept`, `POST /offers/:id/decline`                        |
| Ops      | `GET /health`, `GET /time`                                                                                                                  |
| Test     | `GET /auctions/:id/audit` (full bid log + final state; used by the load test; available only when `ENABLE_TEST_ENDPOINTS=true`)            |

**Socket.IO (WebSocket transport only; JWT in handshake `auth`):**

| Direction        | Event                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Client → Server  | `room:join {auctionId}`, `room:leave`, `bid:place {auctionId, amount, clientBidId}` (with ack), `maxbid:set {auctionId, maxAmount, clientBidId}` (with ack), `time:ping {t0}` (with ack) |
| Server → Client  | `auction:snapshot`, `auction:update {version, price, leaderAlias, endsAt, serverNow, extensionCount, reserveMet, newBids[]}`, `auction:ended {outcome, finalPrice, winnerAlias}`, `auctioneer:say {text, eventVersion}`, `bid:cancelled` |

Bid acks always return `{status: "ACCEPTED" | "REJECTED", reason?, seq?, version, instanceId}`. **Every bid gets exactly one ack.** This is what lets the load test count bids sent against bids recorded.

### 6.2 Why `least_conn` Works With Socket.IO

Socket.IO's HTTP long-polling fallback needs sticky sessions. The client is set to `transports: ["websocket"]`, so each connection is a single long-lived TCP connection to one instance. `least_conn` then spreads those connections evenly across `api-1` and `api-2` without stickiness. Broadcasts reach clients on both instances through the Redis adapter.

---

## 7. Data Flows

### 7.1 Placing a Bid (P1-7, P1-9)

```mermaid
sequenceDiagram
    participant C as Bidder client
    participant N as Nginx
    participant I as api-1 or api-2
    participant P as PostgreSQL
    participant R as Redis (adapter + BullMQ)
    participant W as worker

    C->>N: bid:place {auctionId, amount, clientBidId}
    N->>I: (existing WebSocket)
    I->>P: BEGIN
    I->>P: SELECT * FROM auctions WHERE id=$1 FOR UPDATE
    Note over I,P: All bids for this auction are serialized here,<br/>whichever instance received them
    I->>P: check idempotency (client_bid_id), user ACTIVE,<br/>payment method (if enabled), status LIVE, now < ends_at,<br/>amount ≥ minNext
    I->>I: domain.resolve() → new price, leader, bids[]<br/>domain.antiSnipe() → new ends_at?
    I->>P: INSERT bids (seq = bid_seq+1…), UPDATE auctions (version+1)
    I->>P: COMMIT
    I-->>C: ack {ACCEPTED, seq, version}
    I->>R: emit auction:update to room (adapter → both instances)
    I->>R: enqueue auctioneer(version), fraud-score(bidId)<br/>reschedule auction-close if extended
    R->>W: jobs
```

**Key properties**

- **Serialization:** `SELECT … FOR UPDATE` on the auction row inside a Prisma interactive transaction (`$queryRaw`) makes bids on one auction run one at a time across both instances. Different auctions don't block each other (P1-1).
- **Authoritative time:** "now" for the deadline check and bid timestamps is PostgreSQL's `clock_timestamp()`, read inside the transaction, so both instances use one clock.
- **Idempotency:** `client_bid_id` is unique per bidder. If a client retries, it gets the original result instead of a duplicate bid.
- **Ordering:** `seq` is assigned under the lock, so the bid log has a strict order with no gaps.
- **Side effects after commit:** broadcasts and job enqueues happen only after `COMMIT`, so clients and the auctioneer never see uncommitted state.
- **Pool sizing:** each instance's Prisma `connection_limit` is set (configurable) so that 200 concurrent bidders queue on the lock and do not run out of connections.

### 7.2 Auction Lifecycle and Closing

```mermaid
stateDiagram-v2
    [*] --> DRAFT: seller creates (AI draft)
    DRAFT --> SCHEDULED: schedule(starts_at, duration)
    SCHEDULED --> LIVE: auction-start job at starts_at
    LIVE --> LIVE: bid in final 30s → extend (≤ cap)
    LIVE --> ENDED: auction-close job, now ≥ ends_at
    SCHEDULED --> CANCELLED: seller/admin
    ENDED --> [*]
```

- On scheduling, a delayed BullMQ job is created with a **deterministic job ID**: `close:{auctionId}:{ends_at}`. Each extension adds a new close job for the new `ends_at`.
- The **close job is idempotent and safe on either worker:** it locks the auction row, and then:
  - if `status ≠ LIVE` → it does nothing, but still makes sure the follow-up jobs were enqueued (see below);
  - if `now < ends_at` (an extension happened) → it enqueues a close job for the current `ends_at` (same deterministic ID, so BullMQ ignores it if one already exists) and stops. This covers a crash between the bid commit and the reschedule;
  - otherwise it sets `ENDED` and `outcome` (`NO_BIDS` / `RESERVE_NOT_MET` / `SOLD`), plus `winner_id` and `final_price`, then commits.
- After commit: broadcast `auction:ended`, enqueue `auctioneer` (“Sold!” / “Reserve not met”), `fraud-score` (whole auction), and Phase 3 jobs with deterministic IDs (`payment:{auctionId}:1`, `relist:{auctionId}`). If the worker crashes, the retried job re-enqueues these; BullMQ drops duplicate job IDs.
- Bids that arrive after `ends_at` are rejected under the same lock, so a bid can never be accepted after the close.

### 7.3 Clock Synchronization (P1-6, T-5)

Approach: **server-authoritative absolute deadline + NTP-style offset estimation.**

1. Every `auction:update` / `auction:snapshot` includes the absolute `endsAt` and `serverNow`.
2. The client sends `time:ping {t0}` on connect and every 30 s (configurable). The server replies with `serverNow`. The client records `t1`.
   `rtt = t1 − t0`, `offset = serverNow − (t0 + t1) / 2`. The client keeps the offset from the sample with the **lowest RTT** among the last 5.
3. Countdown: `remaining = endsAt − (clientNow() + offset)`, redrawn every 250 ms.
4. **Dev clock-skew setting:** `?clockSkewMs=120000` (or a toggle in a dev panel, stored in `localStorage`) wraps `clientNow()` as `Date.now() + skew`. The offset estimate cancels the skew, so the countdown matches other clients. A debug overlay shows `skew`, `offset`, `rtt`.
5. The client countdown is display-only. The server decides whether a bid was on time (§7.1).

### 7.4 Load Test (P1-9, T-3, T-4)

`npm run load-test -- --bots 200 --duration 120 --snipe-pct 20` (flags configurable):

1. Creates a dedicated auction through the API and logs in 200 seeded bot users.
2. Bots connect **through Nginx** and record `instanceId` from each ack, which proves both instances served traffic.
3. Each bot has a random valuation. It places manual and/or max bids at random intervals, with a configurable share firing in the **last seconds** to trigger anti-sniping.
4. After `auction:ended`, the verifier reads `/api/auctions/:id/audit` and checks:
   - `sent == acked` (no bid lost in transit) and `accepted acks == bot bids recorded in DB` (matched by `client_bid_id`);
   - `seq` runs 1..N with no gaps or duplicates, and prices never go down;
   - **exactly one** winner, or none with the correct outcome if the reserve was not met;
   - **final price and winner** equal the result of replaying the recorded log through the pure `domain.resolve()`, and are consistent with the top two ceilings;
   - extension count ≤ cap.
5. Prints a summary table (sent / accepted / rejected by reason / per-instance split / extensions / winner / final price / p50 & p95 ack latency) and exits non-zero on any failure.

`npm run bots -- --auction <id> --bots N --max <range> --timing <profile>` uses the same bot engine without the verifier, for manual demos.

### 7.5 AI Listing Assistant (P2-1, P2-2)

```mermaid
sequenceDiagram
    participant S as Seller UI
    participant I as API
    participant G as Groq (vision)
    participant P as PostgreSQL

    S->>I: POST /listings/draft (1–4 photos, optional hint)
    I->>I: validate type/size, store to uploads volume
    I->>G: photos (base64) + strict JSON prompt<br/>{title, description, category∈SEEDED_CATEGORIES, keywords[]}
    G-->>I: JSON
    I->>I: zod-validate; on failure/timeout → template draft from hint
    I->>P: comparables: same category, ORDER BY similarity(title, query) DESC LIMIT k
    I->>I: suggestedStartingPrice = median(top-k sold_price)
    I-->>S: draft + suggested price + comparables used
    S->>I: edit & POST /auctions, then schedule
```

- **The LLM never sets the price.** The price comes only from the seeded `sold_items` comparables (median of the top-k, default `k = 5`, configurable). The comparables are shown to the seller.
- **Few or no comparables:** all matches found (1..k) are used. With none, no price is suggested and the seller enters it. For an even count, the median is the mean of the two middle values, rounded down to whole cents.
- **Seeded dataset:** about 200 sold items across about 8 categories. The category list is shared with the vision prompt, so the model can only return a known category.
- **No-key fallback:** without `GROQ_API_KEY`, the draft is built from the seller's text hint, and the price suggestion still works.

### 7.6 AI Live Auctioneer (P2-3, P2-4)

Announcements are **event-driven and verified**:

1. **Triggers come only from committed state:** a committed bid (`auctioneer` job carries `{auctionId, version, type, amount, leaderAlias}`), an extension, an admin bid cancellation (correction with the new price, e.g. "A bid was withdrawn. Current price: $X"), the close, and the time-based "Going once / twice" ticks (scheduled at configurable offsets before `ends_at`).
2. **Freshness check:** before speaking, the worker re-reads the auction. A "new high bid" event is dropped if `version` has moved on and the price changed. A "going once/twice" tick is dropped if `ends_at` changed. This prevents stale or wrong announcements.
3. **LLM only rephrases:** the Groq text model gets the **facts object** and a style prompt, with a 1.5 s timeout (configurable).
4. **Validator:** every money amount and number in the output must match a value in the facts. Only the given bidder alias may appear. Maximum length is enforced. If the output fails any check, the **deterministic template** is used instead (e.g., `"New high bid: $420 by Bidder-17"`).
5. The announcement is saved (`source = LLM | TEMPLATE`) and emitted to the room as `auctioneer:say`.

As a result, no announcement can include a price or bid that is not in a committed event, even if the LLM hallucinates.

### 7.7 Fraud Detection (P2-5, P2-6)

**Deterministic rule-based scoring with human-readable explanations.** It runs per bid (incremental) and at auction close (full).

| Rule  | Signal                                                                                                       | Example evidence in explanation                                      |
| ----- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| R1    | **Linked to seller:** bidder shares `signup_ip` or `card_fingerprint` with the auction's seller.             | "Shares signup IP with seller S-3"                                   |
| R2    | **Seller affinity, low wins:** bids in ≥ N of one seller's auctions but wins ≤ X %.                          | "Bid in 6/7 of seller S-3's auctions, won 0"                         |
| R3    | **Minimum-increment pushing:** a high share of bids are exactly the minimum increment, placed soon after a rival's bid. | "92 % of bids at min increment, median 1.2 s after rival"     |
| R4    | **Stops near reserve or the leader's ceiling:** drops out just below the final price after pushing it up.    | "Last bid within 1 increment of the final price, then stopped"       |
| R5    | **New-account burst:** account age < T and bid count in a window > Y.                                       | "Account 10 min old, 25 bids in 2 min"                               |

- `score = Σ weightᵢ × ruleᵢ`. If `score ≥ threshold`, a `fraud_alert` is created with `signals` (value, threshold, weight per rule) and a generated plain-language `explanation`. Thresholds and weights are configurable.
- **One open alert per (user, auction)** (or per user when there is no auction): new evidence updates the existing `OPEN` alert's score, signals and explanation instead of creating a new alert.
- The Admin UI lists alerts with explanations and offers **Cancel bid**, **Suspend account**, and **Dismiss**.
- **Cancel bid:** under the auction row lock, mark the bid `CANCELLED`, then rebuild price and leader by replaying the remaining valid bids and active max bids through `domain.resolve()`, bump `version`, and broadcast.
- **Suspend account:** set `status = SUSPENDED`, deactivate the user's max bids (and recompute affected live auctions the same way), reject future bids, and disconnect their sockets.
- **After an auction ends:** its bids can't be cancelled. Suspension affects only live and future auctions and whether the user can be offered the item (suspended users are skipped in the next-highest-bidder flow). Payments already made aren't touched.
- **Reinstate account:** set `status = ACTIVE`. Max bids switched off by the suspension stay off.

**Fraud test (T-6):** `npm run fraud-test -- --auctions 30 --shills 8 --seed 42`

1. Uses a fixed-seed RNG to generate synthetic sellers, honest bidders (random valuations, mixed manual and proxy) and **planted shill bidders** with ground-truth labels.
2. Runs the auctions through the same domain bid engine with synthetic timestamps, so the run is fast and reproducible.
3. Runs the production detector over the results and prints **planted / caught / missed / false alarms / precision / recall**. The same seed always gives the same numbers, which go into the README.

### 7.8 Payments and Automation (Bonus, P3-1 – P3-7)

```mermaid
sequenceDiagram
    participant W as worker (payment)
    participant P as PostgreSQL
    participant ST as Stripe (test)
    participant Q as BullMQ
    participant AU as automation
    participant M as Mailpit

    Note over W: auction ENDED with outcome SOLD
    W->>P: payment_attempt rank=1 (winner, final_price)
    W->>ST: PaymentIntent (off_session, confirm=true, saved PM)
    alt succeeded
        W->>P: SUCCEEDED
        W->>Q: notify-winner, invoice, payout-summary
        Q->>AU: jobs
        AU->>M: emails
    else failed
        W->>P: FAILED
        W->>P: next distinct bidder by highest valid bid,<br/>amount = their highest bid (must still meet reserve)
        W->>P: payment_attempt rank=2 OFFERED (expires after OFFER_TTL)
        W->>Q: notify offer (email + in-app)
        Note over W: accept → charge as above; decline/expire → next rank;<br/>none left or below reserve → UNSOLD → relist suggestion
    end
```

- **Card before bidding (P3-1):** the bidder saves a card through a SetupIntent and Stripe Elements. When `PAYMENTS_ENABLED=true`, bids are rejected without a saved payment method.
- **Seeded test cards:** bot and demo users are given Stripe test payment methods, and the Stripe customer is created only when a charge is needed (avoids creating 200 customers during the load test). One seeded bidder uses `pm_card_chargeCustomerFail` to demonstrate the fallback.
- **No double charges:** before charging, the worker checks the attempt's status and skips if it is already `SUCCEEDED`. Every `PaymentIntent` is created with the Stripe idempotency key `payment_attempt:{id}`, so a retried job gets back the original result.
- **No webhooks are needed locally:** the off-session `PaymentIntent` with `confirm=true` returns the result synchronously.
- **Automation emails:** winner notification, invoice (itemised HTML), seller payout summary (sale price; platform fee configurable, default 0), and **relisting suggestion** for unsold items. The suggestion gives a new starting price based on the highest bid received and the comparables median, and a reserve hint.
- Without Stripe test keys, payment steps are skipped and logged. Phase 1 and 2 work unchanged.

---

## 8. Frontend (Simple and Lightweight)

A single React + Vite SPA with role-based routes and minimal CSS.

| Route                   | Role   | Content                                                                                           |
| ----------------------- | ------ | ------------------------------------------------------------------------------------------------- |
| `/login`                | all    | Seeded-user login (quick-pick buttons for demo users).                                            |
| `/auctions`             | bidder | Live and upcoming lists.                                                                          |
| `/auctions/:id`         | bidder | Countdown, current price, reserve met/not met, bid history, bid box (shows min next), max-bid box, auctioneer feed, dev clock-skew overlay. |
| `/wallet`               | bidder | Save card (Stripe Elements), pending offers.                                                      |
| `/seller/new`           | seller | Photo upload → AI draft + comparables → edit → schedule (start time, duration, reserve).          |
| `/seller/listings`      | seller | Manage listings; live bids and final results.                                                     |
| `/admin/fraud`          | admin  | Alerts with explanations; cancel bid / suspend / dismiss.                                         |

The frontend computes no prices or results. It shows server state, validates input only for user feedback, and sends actions to the server.

---

## 9. Reliability and Failure Handling

| Failure                                       | Behaviour                                                                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| One API instance dies                         | Nginx marks it down after failed health checks; clients reconnect (Socket.IO auto-reconnect) to the other instance, rejoin rooms, and receive a fresh snapshot. |
| Client misses an event (crash between commit and broadcast, reconnect) | Every update has `version`. If there is a gap, or after reconnecting, the client asks for `auction:snapshot`, which is read from PostgreSQL. |
| Client retries a bid after a timeout          | `client_bid_id` idempotency returns the original ack; no duplicate bid.                                                                          |
| Worker crashes mid-close                      | BullMQ retries; the close is idempotent under the row lock; follow-up jobs use deterministic IDs.                                                |
| Redis lost                                    | No auction state lost. On startup **and periodically** (`RECONCILE_INTERVAL_SEC`), the worker re-creates close jobs for all `LIVE` auctions from `ends_at` (reconciliation step; deterministic IDs prevent duplicates). |
| Groq slow, down, or rate-limited              | Timeout → template fallback (auctioneer) or hint-based draft (listing). Bidding is unaffected.                                                   |
| Stripe failure                                | Treated as a payment failure → next-highest-bidder flow.                                                                                         |

---

## 10. Security

- **AuthN/AuthZ:** bcrypt password hashes; short-lived JWT checked on every REST call and in the Socket.IO handshake; role middleware on every route and socket event; suspended users rejected at the bid lock.
- **Input validation:** zod schemas for every body and event; amounts must be positive integers in cents with an upper bound.
- **Uploads:** only JPEG, PNG and WebP; size and count limits; random server-side file names; served as static files only (never executed).
- **Abuse limits:** per-user rate limit on bid events and AI draft requests.
- **Secrets:** `.env` (git-ignored) with `.env.example`. Stripe secret and Groq key are used only on the server.
- **Headers:** `helmet` on Express; Nginx sets basic security headers. Same-origin through Nginx, so no CORS setup is needed.
- **Test endpoints** (`/audit`) are behind a flag.
- **LLM output** is treated as untrusted text: validated (auctioneer) or schema-checked (listing), and rendered as plain text, never HTML.

---

## 11. Configuration (Key Environment Variables)

| Variable                                         | Purpose                                                      |
| ------------------------------------------------ | ------------------------------------------------------------ |
| `INSTANCE_ID`                                    | `api-1` / `api-2`; added to logs and acks                    |
| `DATABASE_URL`, `REDIS_URL`                      | Connections                                                  |
| `JWT_SECRET`                                     | Token signing                                                |
| `DEFAULT_AUCTION_DURATION_SEC`                   | Short auctions for testing (T-2)                             |
| `RECONCILE_INTERVAL_SEC`                         | How often the worker rebuilds close jobs for `LIVE` auctions |
| `SNIPE_WINDOW_SEC`, `SNIPE_MAX_EXTENSIONS`       | Anti-sniping (30, 10)                                        |
| `GROQ_API_KEY`, `GROQ_VISION_MODEL`, `GROQ_TEXT_MODEL`, `AI_TIMEOUT_MS` | AI (optional key)                     |
| `COMPARABLES_K`                                  | Price-suggestion neighbours                                  |
| `FRAUD_THRESHOLD`, `FRAUD_WEIGHTS_*`             | Fraud scoring                                                |
| `PAYMENTS_ENABLED`, `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `OFFER_TTL_SEC` | Phase 3                    |
| `SMTP_HOST`, `SMTP_PORT`                         | Mailpit                                                      |
| `ENABLE_TEST_ENDPOINTS`                          | Audit endpoint for the load test                             |

---

## 12. Key Design Decisions

These will also be recorded, with more detail, in `DECISIONS.md` (D3).

| #   | Decision                                                         | Alternatives considered                                       | Rationale / trade-off                                                                                                                                       |
| --- | ---------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | **Node.js + TypeScript + Express**                               | Fastify, NestJS, FastAPI, Go                                  | Familiar and minimal; one language for backend, bots and frontend; good Socket.IO support. Trade-off: less built-in structure than NestJS.                   |
| K2  | **PostgreSQL row lock (`FOR UPDATE`) serializes bids per auction** | Redis Lua bid engine; single-writer partitioned queue         | One source of truth, durable on commit, simplest to prove correct across 2 instances. Trade-off: throughput per auction is limited by lock hold time, which is far more than 200 bidders need. |
| K3  | **Socket.IO + Redis adapter**                                    | Raw `ws` + custom pub/sub; SSE + REST                          | Built-in rooms, acks and reconnection; cross-instance broadcast without custom code. Trade-off: protocol overhead vs. raw WS.                               |
| K4  | **Nginx `least_conn`, WebSocket-only clients**                   | Traefik, HAProxy; sticky sessions                              | `least_conn` suits long-lived connections; forcing the WebSocket transport removes the need for stickiness.                                                |
| K5  | **BullMQ delayed jobs + idempotent close under lock**            | Postgres polling worker with `SKIP LOCKED`                     | Precise close timing, reused for Phase 3 jobs; correctness relies on DB state, not on job delivery.                                                         |
| K6  | **Absolute `endsAt` + NTP-style offset on the client**           | Server broadcasts remaining seconds every tick                 | Independent of device clock and network latency; low bandwidth; makes the clock-skew demo straightforward.                                                  |
| K7  | **Groq free tier with template fallback**                        | Gemini free tier; local Ollama                                  | Fast inference, vision support, OpenAI-compatible API; fallback keeps one-command startup working without a key. Trade-off: external dependency and free-tier rate limits. |
| K8  | **Event-driven auctioneer, LLM rephrases only, numeric validator** | Template-only auctioneer                                       | Meets "never announce a wrong price" by design while still using AI.                                                                                        |
| K9  | **Price = median of trigram-similar comparables, never the LLM** | pgvector embeddings                                            | Deterministic, explainable, no embedding service. Trade-off: weaker semantic matching.                                                                     |
| K10 | **Rule-based fraud scoring**                                     | LLM classification; rules + statistical anomaly                 | Reproducible caught/false-alarm numbers and clear explanations for admins.                                                                                 |
| K11 | **React + Vite SPA, no UI library**                              | htmx/Alpine; Next.js                                            | Light, quick to build, good fit for real-time UI; no SSR needed.                                                                                            |
| K12 | **Prisma + JWT with seeded users**                               | Drizzle, plain SQL                                              | Quick schema and migrations; raw SQL escape hatch for locking and trigram queries. Trade-off: interactive transactions hold a pooled connection for the whole transaction. |
| K13 | **Phase 3 via Stripe test mode + BullMQ workers + Mailpit**      | n8n self-hosted; omit Phase 3                                   | No extra service to run; reuses the queue infrastructure. (No n8n export needed — D5 is conditional.)                                                       |
| K14 | **Pure domain module shared by engine and verifiers**            | Verifier with its own logic                                     | The engine and the replay verifier run the same rules. Trade-off: a bug in the shared rules would show up in both, so invariant checks (top-two ceilings, monotonic prices) are added as an independent check. |

---

## 13. Implementation Priority (6-Hour Budget)

1. **Foundation:** Compose (Nginx, 2× API, worker, Postgres, Redis, init), Prisma schema, seed, auth.
2. **Phase 1 core:** domain rules + bid engine + Socket.IO rooms + close jobs + clock sync + bidder room UI.
3. **Proof:** bots, self-verifying load test, clock-skew demo.
4. **Phase 2:** listing assistant + comparables, auctioneer with validator, fraud rules + fraud-test + admin UI.
5. **Phase 3 (bonus):** Stripe flow with fallback, automation emails.
6. **Docs:** README with measured results, DECISIONS.md, demo.
