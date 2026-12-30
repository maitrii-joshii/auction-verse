# Demo Script (≤ 5 minutes) — P7.8, D6

Prepare: `docker compose up -d --build`, three browser windows (bidder1, bidder2, seller1), Mailpit
(http://localhost:8025) and a terminal. Set `PAYMENTS_ENABLED=true` and Stripe test keys in `.env`
beforehand for the last step.

| Time        | Show                              | Do                                                                                                                              |
| ----------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 0:00 – 0:30 | Stack and two instances           | `docker compose ps`; `curl http://localhost:8080/api/health` a few times → `api-1` / `api-2`.                                    |
| 0:30 – 1:15 | Concurrent auctions               | As `seller1`, schedule two demo auctions (short duration). Open both as bidders; bids and max bids appear live in every window.   |
| 1:15 – 1:45 | Clock skew                        | Open one window with `?clockSkewMs=120000`; countdowns still match. Bid in the last 30 s → `endsAt` extends.                      |
| 1:45 – 2:30 | Load test                         | `npm run load-test -- --bots 200`; point at the PASS table, per-instance split, p50 / p95 latency, exit code 0.                    |
| 2:30 – 3:15 | AI listing + auctioneer           | `/seller/new`: upload a photo → draft, comparables, median price. In a live room run `npm run bots -- --auction <id> --bots 20`; show the auctioneer feed. |
| 3:15 – 4:00 | Fraud test + admin                | `npm run fraud-test -- --seed 42`; open `/admin/fraud`, read an explanation, cancel the leading bid, suspend the user.             |
| 4:00 – 5:00 | Payment fallback + Mailpit        | Let `bidder4` (declining card) win → rank 1 `FAILED`, rank 2 `OFFERED`; accept in `/wallet` as the runner-up; show winner, invoice and payout emails in Mailpit; mention the relisting email for unsold items. |

The integration tests are not part of the recording: `npm run test:integration:up`, then
`npm run test:integration`.
