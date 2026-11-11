<!-- Title: [BXX] <Block name> — for example [B12] Capacity engine and concurrency -->

## Build block
BXX — <name> · issue: #<nr> · depends on: B..

## Objective
<What does this round deliver, in two sentences?>

## Layer
<Backend / frontend / both — and which modules or screens.>

## Feature IDs
<e.g. CAP-001..008. Also name features only partly covered.>

## Requirement references
`docs/implementation/BUILD-PLAN.md` § BXX · <other requirements>

## Architecture references
<Documents this block follows, with section. Include any ADR.>

## Changed components
<Modules, folders, services, screens.>

## Database changes
- Migrations: <names>
- Reversible: yes / no (+ reason)
- New constraints/indexes: <…>

## API changes
<New or changed endpoints, with request/response and error codes. "None" is
fine.>

## Security impact
<Authentication, authorization, validation, rate limiting, secrets, PII. Which
threat from THREAT-MODEL.md does this touch?>

## Multistore / tenant impact
<Scope columns, RLS, isolation tests. Cross-tenant risk?>

## Concurrency impact
<Transactions, locks, idempotency, optimistic locking, race tests.>

## Observability impact
<Which logs, metrics, audit events or health indicators are added? See
`docs/engineering/OBSERVABILITY.md`. "None" is fine, with a reason.>

## Performance impact
<Which budgets does this touch, and what was measured? See
`docs/engineering/PERFORMANCE-BUDGETS.md`.>

## ADR
<New or changed ADRs in this PR, or "none">

## AI impact
<Does this touch the AI boundary? If so: where is model output validated?>

## Tests added
| Type | Count | What they prove |
|---|---|---|

## Existing regression tests executed
<Which suites, and why those.>

## Exact test commands
```bash
<commands a reviewer can copy verbatim>
```

## CI status
<Checks and their outcome; link to the run.>

## Screenshots
<For UI work: normal, empty and error states. Otherwise "n/a".>

## Migration information
<Order, duration, impact on existing data, downtime?>

## Rollback information
<How do you undo this? Data implications?>

## Known limitations
<What deliberately does not work yet.>

## Base commit SHA
`<sha>`

## Head commit SHA
`<sha>`

## Reviewer instructions
<Where should the reviewer be critical, and why? Reference
`reviews/BXX-CODEX-REVIEW.md`.>

## Acceptance criteria
| # | Criterion | PASS/FAIL | Evidence |
|---|---|---|---|

## Codex review loop (automated)
| Iteration | Result | Response | Open |
|---|---|---|---|
| 1 | `reviews/BXX-REVIEW-RESULT-1.md` | `reviews/BXX-RESPONSE-1.md` | |
| 2 | | | |
| 3 | | | |

- [ ] Last iteration: REVIEW STATUS: PASS
- [ ] No open BLOCKER, CRITICAL or MAJOR
- [ ] Every finding has a response (ACCEPTED / PARTIALLY / REJECTED)

## Definition of Ready
- [ ] Met before starting (see the block in `docs/implementation/BUILD-PLAN.md`)

## Definition of Done
- [ ] Met (see the block)

## Integration gate
<Does a gate follow this block (B07, B13, B17, B22, B26)? If so: which, and is
it scheduled?>

## Validation by the independent engineer
- [ ] Round internally complete and submitted for validation
- [ ] `docs/review/ENGINEER-VALIDATION.md` walked through
- [ ] Outcome: `APPROVED — MERGE AND RELEASE NEXT ROUND` /
      `CHANGES REQUESTED` / `BLOCKED`

## Approval state
- [ ] Every acceptance criterion PASS with evidence
- [ ] CI green
- [ ] Documentation and ADR updated
- [ ] Engineer approved — **only then merge**
