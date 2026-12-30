# Phase 7 Evaluation — Integration Tests + Submission

> **References:** [implementationPlan.md § P7](../implementationPlan.md#p7--integration-tests--submission), [problemStatement.md](../problemStatement.md) §6 – §8, [edgeCase.md § P7](../edgeCase.md#8-p7--integration-tests--submission).

## 1. Scope and References

| Item         | Value                                  |
| ------------ | -------------------------------------- |
| Plan tasks   | P7.1 – P7.8                            |
| Requirements | T-7, D2 – D6, O10                      |
| Edge cases   | EC-P7-01 – EC-P7-05                    |
| Milestone    | M7                                     |

## 2. Entry Criteria

- [ ] P0 – P6 completed with their phase evaluations passed.
- [ ] Compose `test` profile (separate test database and Redis) available.

## 3. Evaluation Criteria

| Area             | Criterion                                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| Integration      | Every integration scenario postponed from earlier phases passes against the finished system.                       |
| Regression       | Unit tests, the load test and the fraud test still pass after fixes.                                               |
| Reproducibility  | A clean clone plus the README reproduces every demoed feature; README numbers match fresh runs.                    |
| Documentation    | README, DECISIONS.md, prompts and the demo meet D2 – D6.                                                           |

## 4. Test Scenarios

### 4.1 Integration Scenarios Postponed From Earlier Phases

| Source phase | Scenario IDs           | Topic                                                          |
| ------------ | ---------------------- | -------------------------------------------------------------- |
| P0           | EV-P0-08 – EV-P0-11    | Login, JWT checks, role guards, suspended user                 |
| P2           | EV-P2-21 – EV-P2-25    | Bid accept/reject, idempotency, concurrent `seq`, close outcomes, CRUD and scheduling |
| P5           | EV-P5-22, EV-P5-23     | Listing draft fallback, admin cancel and suspend               |
| P6           | EV-P6-16               | Payment fallback (Stripe mocked)                               |

### 4.2 Phase 7 Scenarios

| ID        | Severity | Scenario                          | Steps / command                                                                    | Expected result                                                                     | Type        | Edge cases |
| --------- | -------- | --------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------- | ---------- |
| EV-P7-01  | Critical | Integration suite                 | `npm run test:integration` (test profile)                                          | All scenarios in §4.1 pass; dev database untouched.                                 | Integration | EC-P7-02   |
| EV-P7-02  | Medium   | Stripe mocked                     | Run EV-P7-01 with no network access to Stripe                                       | Passes.                                                                             | Integration | EC-P7-04   |
| EV-P7-03  | Critical | Clean start                       | `docker compose down -v`; `docker compose up`                                      | Stack healthy with seed data.                                                       | Manual      | EC-P7-01   |
| EV-P7-04  | Critical | Unit regression                   | `npm test -w backend`                                                              | All pass.                                                                           | Unit        | —          |
| EV-P7-05  | Critical | Load-test regression              | `npm run load-test -- --bots 200`                                                  | Exit 0; measured values written into the README.                                    | Script      | —          |
| EV-P7-06  | High     | Fraud-test numbers match README   | `npm run fraud-test -- --seed 42`                                                  | Output equals the README numbers.                                                   | Script      | EC-P7-03   |
| EV-P7-07  | High     | README walkthrough                | Fresh clone; follow every README step                                              | Every feature shown in the demo can be reproduced (T-7).                            | Manual      | —          |
| EV-P7-08  | High     | DECISIONS.md complete             | Review                                                                             | Covers K1–K14 with alternatives and trade-offs, and the approved OP-1 – OP-12 decisions. | Review      | EC-P7-05   |
| EV-P7-09  | Medium   | Prompts shared                    | Check `docs/prompts.md` or the chat link                                           | Present and linked from the README (D4).                                            | Review      | —          |
| EV-P7-10  | High     | Demo video                        | Watch the recording                                                                | ≤ 5 minutes; covers concurrent auctions, load test, clock skew, AI listing, auctioneer, fraud test + admin, payment fallback + Mailpit. | Review      | —          |
| EV-P7-11  | Medium   | Repository layout                 | Inspect the repository root                                                        | `/app`, `/backend`, `/automation` present (D1); n8n export not needed (K13).        | Review      | —          |

## 5. Acceptance Conditions

- All scenarios in §4.1 and §4.2 pass.
- Defects found are fixed and every affected earlier phase's scenarios are re-run.
- Milestone M7 passes.

## 6. Completion Checklist

- [ ] Integration scenarios from P0, P2, P5, P6 passed (EV-P7-01, EV-P7-02)
- [ ] EV-P7-03 – EV-P7-11 passed
- [ ] README contains the measured load-test and fraud-test results
- [ ] All OP-x decisions recorded in DECISIONS.md
- [ ] M7 exit check passed
- [ ] Git commit `phase(P7): …`

## 7. Results Log

| Date | Run by | Scenario IDs | Result (Pass/Fail) | Measured values | Notes |
| ---- | ------ | ------------ | ------------------ | --------------- | ----- |
| 2026-12-30 | Cline  | EV-P7-01 (guard only), EV-P7-04 (partial), EV-P7-08, EV-P7-09, EV-P7-11 | Pass (partial) | 5/5 unit tests for the test-target guard (`npm test -w backend -- tests/integration/support/env.unit`); `npm run typecheck -w backend` clean; ESLint clean on `backend/tests` | Integration suite written (13 files: auth, auctions, auctionViews, bidding, idempotency, concurrency, lifecycle, listings, admin, adminSuspend, payments, paymentsOffers, payments.cardRule). DECISIONS.md covers K1-K14 and OP-1 - OP-12; `docs/prompts.md` linked from README; `/app`, `/backend`, `/automation` present. |
| 2026-12-30 | Cline  | EV-P7-01, EV-P7-02, EV-P7-03, EV-P7-05, EV-P7-06, EV-P7-07, EV-P7-10 | Not run | - | Deliberately not executed in this session (instructed to run only P7 unit tests, no integration or regression runs). To run: `npm run test:integration:up` then `npm run test:integration`; `npm run load-test -- --bots 200`; `npm run fraud-test -- --seed 42`; clean start with `docker compose down -v` / `up`. Demo video still to be recorded (script in `docs/demoScript.md`). README numbers are copied from the P3 / P5 logs and must be compared with fresh runs. |
