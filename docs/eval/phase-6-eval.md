# Phase 6 Evaluation — Payments + Automation (Bonus)

> **References:** [implementationPlan.md § P6](../implementationPlan.md#p6--payments--automation-bonus), [systemArchitecture.md](../systemArchitecture.md) §7.8, K13, [edgeCase.md § P6](../edgeCase.md#7-p6--payments--automation-bonus).

## 1. Scope and References

| Item         | Value                                 |
| ------------ | ------------------------------------- |
| Plan tasks   | P6.1 – P6.6                           |
| Requirements | P3-1 – P3-7                           |
| Edge cases   | EC-P6-01 – EC-P6-15                   |
| Milestone    | M6                                    |

## 2. Entry Criteria

- [ ] P2, P4 and P5 completed.
- [ ] Stripe test-mode keys in `.env` (for the "with keys" scenarios).
- [ ] Seeded bidders with test cards, including one bidder whose card always declines.
- [ ] OP-6 and OP-11 approved (see edgeCase.md §9).

## 3. Evaluation Criteria

| Area          | Criterion                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| Card first    | With payments enabled, bidding requires a saved card.                                                        |
| Charging      | The winner is charged once, off-session, in test mode.                                                       |
| Fallback      | A failed payment moves the offer to the next distinct eligible bidder who meets the reserve, until a sale or no candidates are left. |
| Automation    | Winner, invoice, payout and relisting emails are sent once per event and appear in Mailpit.                  |
| Degradation   | Missing keys or unavailable services never break Phase 1–2 features.                                         |

## 4. Test Scenarios

| ID        | Severity | Scenario                               | Steps / command                                                                                        | Expected result                                                                                       | Type                    | Edge cases           |
| --------- | -------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ----------------------- | -------------------- |
| EV-P6-01  | High     | Card required                          | `PAYMENTS_ENABLED=true`; a bidder with no card bids                                                    | Rejected.                                                                                             | Script                  | EC-P6-01             |
| EV-P6-02  | Critical | Declined winner → next bidder          | The bidder with the declining card wins; the runner-up also has lower bids and one cancelled bid       | Rank 1 `FAILED`; rank 2 = next distinct bidder by highest **valid** bid, `OFFERED` at that amount.    | Manual                  | EC-P6-02, EC-P6-10   |
| EV-P6-03  | Critical | Runner-up below reserve                | Rank 1 fails; runner-up's highest bid < reserve                                                        | No offer; unsold; relisting email.                                                                    | Manual                  | EC-P6-03             |
| EV-P6-04  | High     | Decline / expiry                       | Rank 2 declines; separately, let an offer expire (`OFFER_TTL_SEC` short)                               | `DECLINED` / `EXPIRED`; offer moves to the next rank.                                                 | Manual                  | EC-P6-04             |
| EV-P6-05  | High     | No candidates left                     | All ranks fail or decline                                                                               | Unsold; relisting suggestion email.                                                                   | Manual                  | EC-P6-05             |
| EV-P6-06  | Critical | No double charge on retry              | Simulate a failure after Stripe succeeds but before the database update; let the job retry             | One charge in the Stripe test dashboard; attempt `SUCCEEDED`; the retry reuses the idempotency key `payment_attempt:{id}`. | Manual                  | EC-P6-06             |
| EV-P6-07  | High     | Suspended candidate skipped            | Suspend the runner-up before rank 1 fails                                                              | Runner-up skipped; next eligible bidder offered.                                                      | Manual                  | EC-P6-07             |
| EV-P6-08  | High     | Accept after expiry                    | Accept an `EXPIRED` offer                                                                              | Rejected.                                                                                             | Script                  | EC-P6-08             |
| EV-P6-09  | High     | Offer belongs to someone else          | Another user accepts or declines the offer                                                             | `403`.                                                                                                | Script                  | EC-P6-09             |
| EV-P6-10  | Medium   | No Stripe keys                         | Remove the keys; run an auction to the end                                                             | Payment skipped and logged; Phase 1–2 behavior unchanged.                                             | Manual                  | EC-P6-11             |
| EV-P6-11  | Medium   | Stripe unreachable                     | Block outgoing access to Stripe from the worker                                                        | Treated as a failure → fallback flow.                                                                 | Manual                  | EC-P6-12             |
| EV-P6-12  | Medium   | Mailpit down                           | `docker compose stop mailpit`; end an auction; start Mailpit again                                    | Email jobs retry and the emails arrive.                                                               | Manual                  | EC-P6-13             |
| EV-P6-13  | Medium   | No duplicate emails                    | Force a close-job retry after the follow-up jobs were enqueued                                         | One email per event in Mailpit.                                                                       | Manual                  | EC-P6-14             |
| EV-P6-14  | High     | Card setup not finished                | Start the SetupIntent in `/wallet` and abandon it                                                      | No payment method saved; bidding still blocked.                                                       | Manual                  | EC-P6-15             |
| EV-P6-15  | Critical | Successful payment                     | A bidder with a working test card wins                                                                 | Rank 1 `SUCCEEDED`; winner, invoice and payout-summary emails in Mailpit.                             | Manual                  | —                    |
| EV-P6-16  | Critical | Payment fallback (Stripe mocked)       | API flow: rank 1 fails → offer → accept → success                                                      | Statuses change as described in §7.8.                                                                 | Integration (run in P7) | EC-P6-02 – EC-P6-05  |
| EV-P6-17  | Medium   | Relisting content                      | Unsold auction                                                                                         | Email includes a new suggested start price (from the highest bid and the comparables median) and a reserve hint. | Manual                  | —                    |

## 5. Acceptance Conditions

- Every scenario of type **Script** or **Manual** passes.
- Scenarios marked **Integration (run in P7)** are written down here and executed in P7.
- Milestone M6 passes.

## 6. Completion Checklist

- [ ] EV-P6-01 – EV-P6-15 and EV-P6-17 passed
- [ ] Integration scenario EV-P6-16 recorded for P7
- [ ] OP-6 and OP-11 implemented as approved
- [ ] M6 exit check passed
- [ ] Git commit `phase(P6): …`

## 7. Results Log

| Date       | Run by | Scenario IDs                                   | Result (Pass/Fail) | Notes                                                                                                                                                                                                                 |
| ---------- | ------ | ---------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-30 | Cline  | EV-P6-01 – EV-P6-15, EV-P6-17 (pure logic)     | Pass               | 15/15 P6 unit tests (`npm test -w backend -- src/payments`): next-highest-bidder ranking (distinct bidders, valid bids, reserve filter, seller/winner/suspended skipped), offer expiry/state, relisting suggestion, and the card-required bid rule. |
| 2026-12-30 | Cline  | Build / typecheck                              | Pass               | `npm run typecheck -w backend`, `-w automation`, `-w app`; `npm run build -w backend`, `-w automation`, `-w app` (vite) all succeed.                                                                                   |
|            |        |                                                |                    | End-to-end Script/Manual scenarios (Stripe charging, Mailpit emails, degradation without keys) require the running Compose stack and Stripe test keys, and were not run here.                                           |
|            |        |                                                |                    |                                                                                                                                                                                                                       |

