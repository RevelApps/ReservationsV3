# Test strategy

## Starting point

The prototype is both the functional specification and the first test suite.
The 1,230 checks in `../../prototype/tests/` describe the desired behaviour
executably (`../../prototype/docs/TEST-REPORT.md`). During migration they
become **contract tests**: the same scenarios, now against the real stack.

Tests cover **backend and frontend**: domain rules and database behaviour on
one side, user flows through the UI on the other.

## Test types and where they belong

| Type | Purpose | Where | When |
|---|---|---|---|
| Unit | domain rules in isolation (capacity, service classification, businessDate) | backend modules | every block |
| Integration | module + database, including constraints and RLS | backend with a real database | every block with a database |
| Contract | API behaviour per `../api/API-CONTRACT.md`, including error and conflict codes | API layer | from B15 |
| Component | frontend components in isolation (states, validation display) | frontend | from B16 |
| E2E | user flow through UI and API | Playwright | from B16 |
| Security | authentication, authorization, isolation, rate limiting | own suite | from B04, extended in B26 |
| Performance | render times and query times at realistic volumes | measurement suite | B26 |
| Regression | the full suite | CI | every PR |

## Mandatory per build block

- At least one negative test per protected route (401, 403, 404).
- For every new table: an isolation test (organisation A does not see B).
- For every capacity rule: a test that **violates** the rule and expects the
  right error code.
- For every mutation: an idempotency test.
- Test output belongs in `reviews/BXX-REVIEW.md` and
  `reviews/artifacts/BXX/`.

## What a test must never be

- Always passing (`or True`, a fixed `True`, an empty assert). The prototype
  has a static check for this; carry it over.
- A test using the production function both as the computation and as the
  expectation. Expected outcomes come from explicit test data.
- A suite that runs zero checks and still reports green.

## Reuse of prototype tests

| Prototype suite | Becomes in production |
|---|---|
| `t_capaciteit`, `t_dienstid`, `t_ronde13` | unit and integration tests of Capacity and Services |
| `t_middernacht`, `t_diensten` | tests of businessDate and channel policy |
| `acc`, `tregr`, `e2e_flows` | E2E of the reservation workflow |
| `e2e_kalender`, `t_widget8` | contract tests of availability |
| `e2e_annuleren` | contract tests of guest self-service |
| `klem`, `a11y`, `tfase3/5` | accessibility and responsiveness |
| `t_prestatie` | the basis for the performance suite (B26) |

## Definition of "done" for tests

A block is done only when its tests run in CI, are reproducible on a clean
machine, and the acceptance criteria are PASS with evidence.

## Testing non-deterministic components

AI and predictions are not reproducible bit for bit. Test the **boundary
conditions**, not the creativity:

| Component | What you test | How |
|---|---|---|
| AI mapping | that invalid output is rejected | a model answer from a fixture, including an invented field, an injection attempt and an empty answer |
| AI mapping | that the pipeline works without AI | AI layer disabled → manual mapping |
| Entity resolution | threshold behaviour | fixed fixtures: exact email match, name similarity only, conflicting signals |
| Migration Service | that AI does not write | a static check on dependency direction plus a test offering a "malicious" proposal |
| Constraint Engine | equality with reservation validation | accept every assignment from `FeasibleSet` with the validation, and the reverse |
| Optimizer | reproducibility and limits | fixed fixtures, fixed version, snapshot of score components; lock and cutoff behaviour |
| Prediction | fallback and influence | model off → baseline; a no-show score never touches a confirmed reservation |
| Decision log | completeness | every decision contains candidates, scores, versions and the eventual reality |

Use **golden datasets** (fixed input and output) for the optimizer and
calibration sets for predictions. When a model changes, compare against the
baseline measurement from B21, not against intuition.
