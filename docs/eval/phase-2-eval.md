# Phase 2 Evaluation — Real-time Engine

> **References:** [implementationPlan.md § P2](../implementationPlan.md#p2--real-time-engine), [systemArchitecture.md](../systemArchitecture.md) §6, §7.1 – §7.3, §9, [edgeCase.md § P2](../edgeCase.md#3-p2--real-time-engine).

## 1. Scope and References

| Item         | Value                                         |
| ------------ | --------------------------------------------- |
| Plan tasks   | P2.1 – P2.9                                   |
| Requirements | P1-1, P1-6 (server side), P1-7, P1-8, T-2    |
| Edge cases   | EC-P2-01 – EC-P2-20, EC-P2-22 – EC-P2-23 (EC-P2-21 is checked in P3) |
| Milestone    | M2                                            |

## 2. Entry Criteria

- [x] P0 and P1 completed.
- [x] A small test script (two or more `socket.io-client` connections through Nginx) is available for manual checks.
- [x] OP-2, OP-3, OP-4 and OP-8 approved (see edgeCase.md §9).

## 3. Evaluation Criteria

| Area          | Criterion                                                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------------------------- |
| Ordering      | All bids on one auction are handled one at a time across both instances; `seq` has no gaps.                       |
| Exactly-once  | Each bid gets exactly one ack; retries don't create duplicates; each auction closes exactly once.                 |
| Time          | All deadline decisions use the database clock; extensions and closes follow §5 and §7.2.                         |
| Fan-out       | Updates reach clients on both instances; clients recover from missed events via a snapshot.                       |
| Recovery      | Instance or Redis failures cause no loss of committed state; close jobs are rebuilt.                              |
| Security      | Socket JWT checks, rate limiting, validation; reserve amount never sent to bidders; audit endpoint behind a flag. |

## 4. Test Scenarios

| ID        | Severity | Scenario                                     | Steps / command                                                                                                     | Expected result                                                                                                 | Type                    | Edge cases |
| --------- | -------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------- |
| EV-P2-01  | Critical | Same-amount bids on different instances      | Two clients (connected to `api-1` and `api-2`) send the same amount at the same moment                             | One `ACCEPTED`, one `REJECTED` (below minimum); one bid row; both clients get the same update.                  | Script                  | EC-P2-01   |
| EV-P2-02  | Critical | Retry with the same `clientBidId`            | Send a bid; reconnect (possibly to the other instance); resend the same `clientBidId`                               | Same ack (same `seq`); one bid row.                                                                             | Script                  | EC-P2-02   |
| EV-P2-03  | Critical | Bid after the deadline, before close         | Pause the worker; bid after `ends_at`                                                                               | Rejected (ended).                                                                                               | Script                  | EC-P2-03   |
| EV-P2-04  | Critical | Bid racing the close                         | Send bids in the last few hundred ms, repeated several times                                                        | Every run ends either (a) bid accepted + extended + closed later, or (b) closed + bid rejected. Never accepted after the close. | Script                  | EC-P2-04   |
| EV-P2-05  | Critical | Close job runs twice                         | Re-run the close job for an ended auction                                                                           | No state change; no second `auction:ended`.                                                                     | Script                  | EC-P2-05   |
| EV-P2-06  | High     | Old close job after an extension             | Bid in the snipe window; let the original close job fire                                                            | Does not close the auction; a close job for the new `ends_at` exists (enqueued or already present); the auction closes at the new `ends_at`. | Script                  | EC-P2-06   |
| EV-P2-07  | High     | Bid on a non-live auction                    | Bid on `SCHEDULED`, `ENDED`, `CANCELLED` auctions                                                                   | Rejected as not live.                                                                                           | Script                  | EC-P2-07   |
| EV-P2-08  | High     | Suspended bidder                             | Suspend a user; send a bid and a max bid                                                                            | Both rejected.                                                                                                  | Script                  | EC-P2-08   |
| EV-P2-09  | High     | Socket auth                                  | Connect with no token / an invalid token                                                                            | Connection refused.                                                                                             | Script                  | EC-P2-09   |
| EV-P2-10  | Medium   | Unknown room                                 | `room:join` with a random ID                                                                                        | Error ack.                                                                                                      | Script                  | EC-P2-10   |
| EV-P2-11  | High     | Version gap → snapshot                       | Drop one update on the client side (test hook); next update arrives                                                 | Client asks for and gets `auction:snapshot`; state matches the database.                                         | Script                  | EC-P2-11   |
| EV-P2-12  | High     | Instance failover during an auction          | Clients connected to both instances; `docker compose stop api-1` during bidding                                     | Clients reconnect to `api-2`, rejoin and get a snapshot; no committed bid lost; the auction closes normally.     | Manual + script         | EC-P2-12   |
| EV-P2-13  | Medium   | Rate limit                                   | Send bids faster than the per-user limit                                                                            | Extra bids rejected with a rate-limit reason; every bid gets one ack.                                           | Script                  | EC-P2-13   |
| EV-P2-14  | High     | Redis restart                                | Live auctions running; restart **only** Redis (worker keeps running)                                                | Close jobs re-created by periodic reconciliation within `RECONCILE_INTERVAL_SEC`; auctions close.               | Manual                  | EC-P2-14   |
| EV-P2-15  | Critical | Crash after commit                           | `docker kill api-1` while it handles a snipe-window bid; check the auction                                           | Bid kept; clients recover via snapshot; the auction closes at the extended `ends_at` without a worker restart (self-rescheduling close job). | Manual                  | EC-P2-15   |
| EV-P2-16  | Medium   | Invalid schedule                             | Schedule with a duration ≤ 0; missing fields                                                                        | `400` validation error.                                                                                         | Script                  | EC-P2-16   |
| EV-P2-17  | High     | Several auctions live at once                | 3 live auctions, bids on all of them at once                                                                        | Each auction progresses and closes independently with the correct result.                                       | Script                  | EC-P2-17   |
| EV-P2-18  | High     | Audit endpoint flag                          | `ENABLE_TEST_ENDPOINTS=false`; call `/api/auctions/:id/audit`                                                       | Not available.                                                                                                  | Script                  | EC-P2-18   |
| EV-P2-19  | High     | Reserve not exposed                          | Inspect snapshot and update data as a bidder                                                                        | No `reserve_price`; only `reserveMet`.                                                                          | Script                  | EC-P2-19   |
| EV-P2-20  | High     | WebSocket through Nginx                      | Connect 10 clients through Nginx; read `instanceId` from acks                                                       | All connect over WebSocket; connections on both instances.                                                      | Script                  | EC-P2-20   |
| EV-P2-21  | High     | Bid acceptance and rejection reasons         | REST/Socket: valid bid, below minimum, not live, suspended                                                          | Correct status and reason for each.                                                                             | Integration (run in P7) | EC-P2-07, EC-P2-08 |
| EV-P2-22  | Critical | Idempotency                                  | Same `clientBidId` twice                                                                                            | One row; identical ack.                                                                                         | Integration (run in P7) | EC-P2-02   |
| EV-P2-23  | Critical | Concurrent bids on one auction               | N parallel bids                                                                                                     | `seq` 1..k with no gaps; prices never go down.                                                                  | Integration (run in P7) | EC-P2-01   |
| EV-P2-24  | Critical | Close outcomes                               | Auctions ending as sold / reserve not met / no bids                                                                 | `SOLD`, `RESERVE_NOT_MET`, `NO_BIDS` with the correct winner and price.                                         | Integration (run in P7) | EC-P1-11 – EC-P1-13 |
| EV-P2-25  | High     | Auction CRUD and scheduling                  | Create, update, schedule, list live/upcoming, seller listings                                                       | Correct responses and access control.                                                                           | Integration (run in P7) | EC-P2-16   |
| EV-P2-26  | High     | Configurable duration                        | Schedule with a short duration (e.g. 120 s)                                                                         | Goes live at `starts_at`; ends at `starts_at + duration` unless extended.                                        | Script                  | —          |
| EV-P2-27  | High     | Seller bids on own auction                   | Seller sends `bid:place` and `maxbid:set` on their own auction                                                     | Both rejected (`OWN_AUCTION`).                                                                                  | Script                  | EC-P2-22   |
| EV-P2-28  | High     | Edit after going live                        | `PATCH /api/auctions/:id` (price, reserve, timing) on `LIVE` and `ENDED` auctions; also schedule with a past `starts_at` | Rejected in every case; the same edits succeed while `DRAFT` / `SCHEDULED`.                                     | Script                  | EC-P2-23, EC-P2-16 |

## 5. Acceptance Conditions

- Every scenario of type **Script** or **Manual** passes.
- Scenarios marked **Integration (run in P7)** are written down here and executed in P7.
- Milestone M2 passes.

## 6. Completion Checklist

- [x] EV-P2-01 – EV-P2-20 and EV-P2-26 – EV-P2-28 passed
- [x] Integration scenarios EV-P2-21 – EV-P2-25 recorded for P7
- [x] OP-2, OP-3, OP-4 and OP-8 implemented as approved
- [x] M2 exit check passed
- [x] Git commit `phase(P2): …`

## 7. Results Log

| Date       | Run by | Scenario IDs                                                              | Result (Pass/Fail) | Notes                                                                                                                       |
| ---------- | ------ | ------------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-30 | Cline  | EV-P2-01, 02, 07–11, 13, 16, 17, 19, 20, 23–28, M2 snipe (`npm run p2check -w backend`) | Pass (19/19)       | Two clients on `api-1` / `api-2` through Nginx. Includes the extension cap (10), exactly one `auction:ended`, 3 live auctions. |
| 2026-12-30 | Cline  | EV-P2-03, 04, 05, 06, 12, 14, 15, 18 (`npm run p2check:failover -w backend`) | Pass (7/7)         | Worker stopped, `api-1` killed / stopped, Redis restarted, flag-off instance. Redis restart: closed 50–77 ms after `ends_at`. |
| 2026-12-30 | Cline  | Unit tests (`npm test -w backend`)                                        | Pass (116/116)     | Includes new `decision`, rate limiter, job IDs, schemas and reserve-hiding view tests.                                      |
| 2026-12-30 | Cline  | P0 / P1 regression                                                        | Pass               | Health spread 10/10 over both instances, login works, Mailpit reachable, domain tests unchanged.                            |

Notes for P7: EV-P2-21 – EV-P2-25 are covered by the scripts above (`ordering`, `rules`, `rest`, `lifecycle`) and are to be re-written as Supertest integration tests in P7.
