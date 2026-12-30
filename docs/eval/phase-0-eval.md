# Phase 0 Evaluation — Foundation

> **References:** [implementationPlan.md § P0](../implementationPlan.md#p0--foundation), [systemArchitecture.md](../systemArchitecture.md) §3, §4, §10, §11, [edgeCase.md § P0](../edgeCase.md#1-p0--foundation).

## 1. Scope and References

| Item                  | Value                                                                  |
| --------------------- | ---------------------------------------------------------------------- |
| Plan tasks            | P0.1 – P0.8                                                            |
| Requirements          | T-1, P1-8, P2-2, D1                                                    |
| Edge cases            | EC-P0-01 – EC-P0-11                                                    |
| Milestone             | M0                                                                     |

## 2. Entry Criteria

- [ ] Docker and Docker Compose installed.
- [ ] `.env` created from `.env.example`.
- [ ] Ports for Nginx (`8080`) and Mailpit UI (`8025`) are free.

## 3. Evaluation Criteria

| Area          | Criterion                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------- |
| Startup       | One command starts every service; failures are visible and stop the services that depend on them. |
| Topology      | Two API instances behind Nginx (`least_conn`); both receive traffic.                               |
| Data          | Schema matches §4; `pg_trgm` and the trigram index exist; seed is repeatable and safe to re-run.  |
| Configuration | Missing required config stops startup; missing optional keys don't.                               |
| Security      | Login, JWT checks, role checks and the suspended-user check behave as in §10.                     |

## 4. Test Scenarios

| ID        | Severity | Scenario                                    | Steps / command                                                                                     | Expected result                                                                         | Type                       | Edge cases |
| --------- | -------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------- | ---------- |
| EV-P0-01  | Critical | Stack starts with one command               | `docker compose up -d`; `docker compose ps`                                                         | All services healthy; `init` exited 0. If `init` is made to fail, the API services don't start. | Manual                     | EC-P0-01   |
| EV-P0-02  | High     | Migrations and extension applied            | `docker compose exec postgres psql -U <user> -d <db> -c "\dx"` and `\d sold_items`                  | `pg_trgm` listed; GIN trigram index on `sold_items.title`; all §4 tables present.        | Manual                     | EC-P0-11   |
| EV-P0-03  | Critical | Traffic spread and failover                 | Call `GET /api/health` 20× → then `docker compose stop api-2` → call 20× again                     | First batch shows both `api-1` and `api-2`; second batch shows only `api-1`, with no errors after Nginx marks `api-2` down. | Manual                     | EC-P0-02   |
| EV-P0-04  | Medium   | Re-running the seed is safe                 | `docker compose restart init` (or run the seed script again); count rows                           | Row counts unchanged; no duplicates.                                                    | Manual                     | EC-P0-03   |
| EV-P0-05  | Medium   | Seed is repeatable                          | Seed two fresh databases; compare row counts and sample records                                    | Identical.                                                                              | Manual                     | EC-P0-04   |
| EV-P0-06  | High     | Missing required config                     | Start an API container with `JWT_SECRET` unset                                                     | Exits non-zero with a clear config error.                                               | Manual                     | EC-P0-05   |
| EV-P0-07  | Medium   | Optional keys missing                       | Start with no `GROQ_API_KEY` and no Stripe keys                                                    | All services healthy.                                                                   | Manual                     | EC-P0-06   |
| EV-P0-08  | High     | Invalid login                               | `POST /api/auth/login` with a wrong password; then with an unknown email                           | `401` with the same generic message both times.                                         | Manual + Integration (run in P7) | EC-P0-07   |
| EV-P0-09  | High     | Invalid JWT                                 | `GET /api/me` with no token, an expired token, and a tampered token                                | `401` in all three cases.                                                               | Integration (run in P7)    | EC-P0-08   |
| EV-P0-10  | High     | Role guard                                  | Bidder token on a seller-only or admin-only route                                                  | `403`.                                                                                  | Integration (run in P7)    | EC-P0-09   |
| EV-P0-11  | High     | Suspended user                              | Set a seeded user to `SUSPENDED`; call a protected route                                           | Rejected.                                                                               | Integration (run in P7)    | EC-P0-10   |
| EV-P0-12  | Low      | Mailpit reachable                           | Open `http://localhost:8025`                                                                       | Mailpit UI loads.                                                                       | Manual                     | —          |
| EV-P0-13  | Medium   | Seed contents                               | Count rows by role and category                                                                    | ~200 sold items across ~8 categories; demo seller, bidder(s) and admin; 200 bot users; 3 demo auctions. | Manual                     | —          |
| EV-P0-14  | High     | Valid login                                 | `POST /api/auth/login` with a seeded user; `GET /api/me` with the token                            | JWT returned; `/me` returns the user and role.                                          | Manual                     | —          |

## 5. Acceptance Conditions

- Every scenario of type **Manual** passes.
- Scenarios marked **Integration (run in P7)** are written down here and executed in P7.
- Milestone M0 from the implementation plan passes.

## 6. Completion Checklist

- [x] EV-P0-01 – EV-P0-07, EV-P0-12 – EV-P0-14 passed
- [x] EV-P0-08 manual part passed
- [x] Integration scenarios EV-P0-08 – EV-P0-11 recorded for P7 (EV-P0-09 – EV-P0-11 are also covered now by unit tests in `backend/src/auth/middleware.test.ts`; the HTTP-level role-guard check waits for role-protected routes in P2/P5)
- [x] M0 exit check passed
- [x] Git commit `phase(P0): …`

## 7. Results Log

| Date       | Run by | Scenario IDs                                  | Result (Pass/Fail) | Notes                                                                                                                                                                                              |
| ---------- | ------ | --------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-30 | Cline  | EV-P0-01 – EV-P0-07                           | Pass               | Stack healthy, `init` exit 0; `init` failure blocks dependents. `pg_trgm` + GIN index present. Failover 10/10 → 20/0 → 10/10. Seed re-run inserts 0 rows; sold-items checksum identical across fresh DBs. Missing `JWT_SECRET` exits 1. |
| 2026-12-30 | Cline  | EV-P0-08, EV-P0-09, EV-P0-11                  | Pass               | Same 401 body for wrong password / unknown email. Expired, tampered and wrong-secret tokens → 401. Suspended user: login 403; old token 403 on `/api/me`; reinstated user works again.               |
| 2026-12-30 | Cline  | EV-P0-12 – EV-P0-14                           | Pass               | Mailpit reachable on 8025. Seed: 2 sellers, 4 bidders, 1 admin, 200 bots, 200 sold items / 8 categories, 3 demo auctions. Login + `/api/me` return the user and role.                              |
| 2026-12-30 | Cline  | EV-P0-10 (unit level)                         | Pass (unit only)   | `requireRole` returns 403 for a bidder on seller/admin-only routes (Vitest). HTTP-level check is deferred to P7 because no role-protected routes exist yet.                                        |
| 2026-12-30 | Cline  | M0 exit check                                 | Pass               | `docker compose ps` healthy; both instances serve `/api/health`; seeded login returns a JWT; Mailpit reachable.                                                                                    |
