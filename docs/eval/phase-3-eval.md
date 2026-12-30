# Phase 3 Evaluation — Verification Tools

> **References:** [implementationPlan.md § P3](../implementationPlan.md#p3--verification-tools), [systemArchitecture.md](../systemArchitecture.md) §7.4, K14, [edgeCase.md § P3](../edgeCase.md#4-p3--verification-tools).

## 1. Scope and References

| Item         | Value                                               |
| ------------ | --------------------------------------------------- |
| Plan tasks   | P3.1 – P3.5                                         |
| Requirements | P1-9, T-3, T-4, O4                                  |
| Edge cases   | EC-P3-01 – EC-P3-08, EC-P2-21                       |
| Milestone    | M3                                                  |

## 2. Entry Criteria

- [ ] P2 completed.
- [ ] 200 bot users seeded.
- [ ] `ENABLE_TEST_ENDPOINTS=true`.

## 3. Evaluation Criteria

| Area            | Criterion                                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------------------- |
| Correctness     | Load test proves: no lost bids, exactly one winner (or a valid no-sale result), correct final price.              |
| Independence    | The verifier's independent checks catch errors even if `domain` has a bug.                                         |
| Distribution    | Traffic goes through Nginx and reaches both instances.                                                            |
| Self-verifying  | A non-zero exit code on any failure; a clear summary table.                                                        |
| Metrics         | Latency (p50/p95) and counts are **recorded as measured values**. No numeric targets are set.                    |

## 4. Test Scenarios

| ID        | Severity | Scenario                                   | Steps / command                                                                                     | Expected result                                                                                              | Type   | Edge cases           |
| --------- | -------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------ | -------------------- |
| EV-P3-01  | Critical | Full load test                             | `npm run load-test -- --bots 200`                                                                   | Exit 0; all checks `PASS` (sent = acked, accepted = recorded, `seq` with no gaps, prices never go down, one winner, replay match, top-two ceilings, extensions ≤ cap); `api-1` and `api-2` both in the per-instance split. | Script | EC-P3-03, EC-P3-08, EC-P2-21 |
| EV-P3-02  | Critical | Verifier detects missing bids              | Run the verifier on altered audit data (one accepted bid removed; a `seq` gap; a wrong final price) | Each alteration is detected; exit non-zero.                                                                  | Unit   | EC-P3-01             |
| EV-P3-03  | High     | No `auction:ended`                         | Stop the worker during a load test                                                                  | Times out; exit non-zero with a clear message.                                                               | Script | EC-P3-02             |
| EV-P3-04  | High     | Heavy last-second bidding                  | `npm run load-test -- --bots 200 --snipe-pct 50`                                                    | Late bids counted as rejected by reason, not as lost; extensions ≤ cap; exit 0.                              | Script | EC-P3-04             |
| EV-P3-05  | Medium   | Reserve not met is a valid outcome         | Run the verifier on audit data whose outcome is `RESERVE_NOT_MET`                                   | Verifier passes (no winner expected).                                                                        | Unit   | EC-P3-05             |
| EV-P3-06  | Medium   | Too many bots requested                    | `npm run load-test -- --bots 250`                                                                   | Clear error before bidding; exit non-zero.                                                                   | Script | EC-P3-06             |
| EV-P3-07  | Medium   | Repeated runs                              | Run the load test twice in a row                                                                    | Both pass; separate auctions.                                                                                | Script | EC-P3-07             |
| EV-P3-08  | Medium   | Bots for manual demos                      | `npm run bots -- --auction <id> --bots 20 --max <range> --timing <profile>`                         | Bots bid as configured, including last-second bids; updates visible to other clients.                        | Script | —                    |
| EV-P3-09  | Medium   | Summary output                             | Inspect the output of EV-P3-01                                                                      | Table shows sent / accepted / rejected by reason / per-instance split / extensions / winner / final price / p50 & p95 ack latency. | Manual | —                    |

## 5. Acceptance Conditions

- All scenarios pass.
- Measured results from EV-P3-01 are saved for the README.
- Milestone M3 passes.

## 6. Completion Checklist

- [ ] EV-P3-01 – EV-P3-09 passed
- [ ] Measured load-test results recorded (counts, per-instance split, p50/p95 latency)
- [ ] M3 exit check passed
- [ ] Git commit `phase(P3): …`

## 7. Results Log

| Date       | Run by | Scenario IDs                                 | Result (Pass/Fail) | Measured values                                                                                                                                                | Notes                                                                                  |
| ---------- | ------ | -------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 2026-12-30 | Cline  | EV-P3-02, EV-P3-05 (unit)                    | Pass               | 7/7 verifier unit tests pass                                                                                                                                   | Altered-audit detection + reserve-not-met accepted; `npm test -w backend -- bots`       |
| 2026-12-30 | Cline  | EV-P3-01, EV-P3-06, EV-P3-09 (script)        | Pass               | `--bots 200`: 239 acked / 0 lost; 109 accepted / 130 rejected (BELOW_MINIMUM); api-1: 112 / api-2: 127; 152 bid rows; extensions 10/10; outcome SOLD, winner #106 @ 197,100; ack latency p50 87 ms / p95 227 ms; exit 0, 13/13 checks | `npm run load-test -- --bots 200` (auction #107); `--bots 250` fails fast (EC-P3-06) |

