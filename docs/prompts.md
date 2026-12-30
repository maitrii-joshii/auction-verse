Create a problemStatement.md file in the @docs folder using File 1 and File 2 as references. Clearly outline the project's background, problem statement, objectives, scope, and key requirements, providing enough context for developers and AI agents to understand the project's purpose and intended outcomes.
Ensure accuracy, consistency, and avoid unsupported assumptions.

Create a comprehensive systemArchitecture.md in @docs/, using @docs/problemStatement.md as the reference. Cover system components, interactions, data flow, technology stack, and key design decisions, prioritizing a robust backend with a simple, lightweight frontend.
Before documenting, discuss proposed technologies and architectural decisions with me and obtain my explicit approval. Avoid unsupported assumptions.

Create a comprehensive, phase-wise implementationPlan.md in @docs/, referencing @docs/problemStatement.md and @docs/systemArchitecture.md. Break the implementation into logical phases with clear objectives, tasks, dependencies, deliverables, and milestones. Prioritize backend development while keeping frontend implementation lightweight.
Discuss and confirm the proposed phases, priorities, and major implementation decisions with me before finalizing the document. Avoid unsupported assumptions.

Create the following documentation using systemArchitecture.md and implementationPlan.md as primary references:
@docs/edgeCase.md – Document potential edge cases, failure scenarios, boundary conditions, and recovery strategies across the system.
@docs/eval/phase-1-eval.md, phase-2-eval.md, etc. – Create a separate evaluation document for each implementation phase, defining evaluation criteria, acceptance conditions, test scenarios, and completion requirements.
Ensure edge cases and evaluation criteria align with the architecture and implementation plan.
Discuss the proposed structure and evaluation approach with me and obtain my approval before generating the files. Avoid unsupported assumptions.

Implement Phase P0 according to the requirements and specifications outlined in @docs/implementationPlan.md

Implement Phase P1 by following the requirements, technical specifications, and acceptance criteria defined in:
@docs/implementationPlan.md
@docs/eval/phase-1-eval.md
Ensure the implementation is consistent with the existing P0 architecture, satisfies all Phase P1 evaluation criteria, and does not introduce regressions in previously implemented functionality

Implement Phase P2 according to the requirements, technical specifications, and acceptance criteria outlined in:
@docs/implementationPlan.md
@docs/eval/phase-2-eval.md
Ensure that:
The implementation aligns with the existing P0 and P1 architecture.
All Phase P2 requirements and evaluation criteria are fully satisfied.
Existing P0 and P1 functionality remains intact.
No regressions are introduced.
Relevant tests are implemented and executed to validate the changes.

Implement Phase P3 per @docs/implementationPlan.md and @docs/eval/phase-3-eval.md. Preserve P0–P2 without modifying other phases. Avoid unnecessary Docker setup. Run only essential P3 unit tests; do not run integration or other-phase regression tests. Report changes and test results.

Implement Phase P4 per @docs/implementationPlan.md and @docs/eval/phase-4-eval.md. Avoid unnecessary Docker setup. Run only essential P4 unit tests; do not run integration or other-phase regression tests.

Implement Phase P5 per @docs/implementationPlan.md and @docs/eval/phase-5-eval.md. Preserve existing functionality, avoid unnecessary Docker setup, run only essential P5 unit tests, and do not run integration or other-phase regression tests.

Implement Phase P6 per @docs/implementationPlan.md and @docs/eval/phase-6-eval.md. Preserve existing functionality, avoid unnecessary Docker setup, run only essential P6 unit tests, and do not run integration or other-phase regression tests. Report changes and test results.

Implement Phase P7 according to the requirements, technical specifications, and acceptance criteria outlined in:
@docs/implementationPlan.md
@docs/eval/phase-7-eval.md
Ensure the implementation is consistent with the existing architecture, all P7 acceptance criteria are satisfied, existing P0–P6 functionality is preserved, and no regressions are introduced. Run only relevant P7 unit tests; do not run integration tests or regression tests for other phases.


