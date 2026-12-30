# Prompts Used — AuctionVerse: AI-Powered Live Auction House

> **Purpose:** The prompts used to drive the project, in the order they were given (deliverable **D4**, task P7.7).
> Each prompt is listed as a bullet; prompts that carry sub-requirements keep them as nested bullets.
>
> **References:** [implementationPlan.md](implementationPlan.md) (P7.7, D4) · [problemStatement.md](problemStatement.md) (§7, D4)

---

## 1. Documentation Prompts

### 1.1 Problem Statement — `docs/problemStatement.md`

- Create a `problemStatement.md` file in the `@docs` folder using File 1 and File 2 as references. Clearly outline the project's background, problem statement, objectives, scope, and key requirements, providing enough context for developers and AI agents to understand the project's purpose and intended outcomes.
- Ensure accuracy, consistency, and avoid unsupported assumptions.

### 1.2 System Architecture — `docs/systemArchitecture.md`

- Create a comprehensive `systemArchitecture.md` in `@docs/`, using `@docs/problemStatement.md` as the reference. Cover system components, interactions, data flow, technology stack, and key design decisions, prioritizing a robust backend with a simple, lightweight frontend.
- Before documenting, discuss proposed technologies and architectural decisions with me and obtain my explicit approval. Avoid unsupported assumptions.

### 1.3 Implementation Plan — `docs/implementationPlan.md`

- Create a comprehensive, phase-wise `implementationPlan.md` in `@docs/`, referencing `@docs/problemStatement.md` and `@docs/systemArchitecture.md`. Break the implementation into logical phases with clear objectives, tasks, dependencies, deliverables, and milestones. Prioritize backend development while keeping frontend implementation lightweight.
- Discuss and confirm the proposed phases, priorities, and major implementation decisions with me before finalizing the document. Avoid unsupported assumptions.

### 1.4 Edge Cases and Phase Evaluations — `docs/edgeCase.md`, `docs/eval/*`

- Create the following documentation using `systemArchitecture.md` and `implementationPlan.md` as primary references:
  - `@docs/edgeCase.md` – Document potential edge cases, failure scenarios, boundary conditions, and recovery strategies across the system.
  - `@docs/eval/phase-1-eval.md`, `phase-2-eval.md`, etc. – Create a separate evaluation document for each implementation phase, defining evaluation criteria, acceptance conditions, test scenarios, and completion requirements.
- Ensure edge cases and evaluation criteria align with the architecture and implementation plan.
- Discuss the proposed structure and evaluation approach with me and obtain my approval before generating the files. Avoid unsupported assumptions.

---

## 2. Implementation Prompts

### 2.1 Phase P0 — Foundation

- Implement Phase P0 according to the requirements and specifications outlined in `@docs/implementationPlan.md`.

### 2.2 Phase P1 — Bidding Domain

- Implement Phase P1 by following the requirements, technical specifications, and acceptance criteria defined in:
  - `@docs/implementationPlan.md`
  - `@docs/eval/phase-1-eval.md`
- Ensure the implementation is consistent with the existing P0 architecture, satisfies all Phase P1 evaluation criteria, and does not introduce regressions in previously implemented functionality.

### 2.3 Phase P2 — Real-time Engine

- Implement Phase P2 according to the requirements, technical specifications, and acceptance criteria outlined in:
  - `@docs/implementationPlan.md`
  - `@docs/eval/phase-2-eval.md`
- Ensure that:
  - The implementation aligns with the existing P0 and P1 architecture.
  - All Phase P2 requirements and evaluation criteria are fully satisfied.
  - Existing P0 and P1 functionality remains intact.
  - No regressions are introduced.
  - Relevant tests are implemented and executed to validate the changes.

### 2.4 Phase P3 — Verification Tools

- Implement Phase P3 per `@docs/implementationPlan.md` and `@docs/eval/phase-3-eval.md`. Preserve P0–P2 without modifying other phases. Avoid unnecessary Docker setup. Run only essential P3 unit tests; do not run integration or other-phase regression tests. Report changes and test results.

### 2.5 Phase P4 — Lightweight Frontend

- Implement Phase P4 per `@docs/implementationPlan.md` and `@docs/eval/phase-4-eval.md`. Avoid unnecessary Docker setup. Run only essential P4 unit tests; do not run integration or other-phase regression tests.

### 2.6 Phase P5 — AI

- Implement Phase P5 per `@docs/implementationPlan.md` and `@docs/eval/phase-5-eval.md`. Preserve existing functionality, avoid unnecessary Docker setup, run only essential P5 unit tests, and do not run integration or other-phase regression tests.

### 2.7 Phase P6 — Payments + Automation (Bonus)

- Implement Phase P6 per `@docs/implementationPlan.md` and `@docs/eval/phase-6-eval.md`. Preserve existing functionality, avoid unnecessary Docker setup, run only essential P6 unit tests, and do not run integration or other-phase regression tests. Report changes and test results.

### 2.8 Phase P7 — Integration Tests + Submission

- Implement Phase P7 according to the requirements, technical specifications, and acceptance criteria outlined in:
  - `@docs/implementationPlan.md`
  - `@docs/eval/phase-7-eval.md`
- Ensure the implementation is consistent with the existing architecture, all P7 acceptance criteria are satisfied, existing P0–P6 functionality is preserved, and no regressions are introduced. Run only relevant P7 unit tests; do not run integration tests or regression tests for other phases.
