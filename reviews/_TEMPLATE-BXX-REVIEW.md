<!-- Copy to reviews/BXX-REVIEW.md. Fill everything in; "n/a" is allowed, empty is not. -->

# BXX — <name> · builder's self-review

## Build block
BXX · issue #… · PR #… · prerequisites: blocks …

## Layer
<Backend / frontend / both.>

## Feature IDs
<Fully covered: … · Partly: … (with explanation)>

## Implemented
<In plain language: what was built?>

## Changed files
| Path | Why |
|---|---|

## Database changes
<Migrations, reversibility, constraints, indexes.>

## API changes
<Endpoints, request/response, error codes.>

## Security changes
<Authentication, authorization, validation, scope, rate limiting.>

## Tenant / multistore impact
<Scope columns, RLS, isolation tests.>

## Concurrency impact
<Transactions, locks, idempotency, race tests.>

## Observability and performance
<What was added; which budgets were measured.>

## AI impact
<Does this touch the AI boundary? Where is model output validated?>

## Tests executed
| Type | Command | Count | Result |
|---|---|---|---|

Machine-readable output: `reviews/artifacts/BXX/` (JUnit XML or JSON).

## Coverage
<Line and branch coverage of the changed modules, where relevant.>

## Screenshots
<For UI: normal, empty and error states.>

## Acceptance criteria
| # | Criterion | PASS/FAIL | Evidence (test, log, screenshot) |
|---|---|---|---|

## Known limitations
## Technical debt introduced
## Deviations from specification
<Every deviation with its reason. A silent deviation is a BLOCKER in review.>

## Risks
## Regression risk
<What can break, and what was run to check it?>

## Manual checks required
## Recommended review focus
<Where should the reviewer be critical, and why?>

## Git reference
Branch · base SHA · head SHA · commits
