<!-- Title: [BXX] <Block name> — for example [B12] Capacity engine, concurrency and holds -->

## Build block
BXX — <name> · issue #<nr> · phase <n> · risk: normal / **high** (explicit approval needed)

## What this delivers
<Two sentences, in plain language.>

## Features
<IDs from the block's "Features" field; name any only partly covered.>

## Prerequisites checked
- [ ] Prerequisite blocks merged; register items the block names resolved or explicitly deferred
- [ ] Existing code inspected before changing it; no second implementation of an existing rule

## Changes
| Area | What changed |
|---|---|
| Contracts (`packages/contracts`) | |
| Database (`db/migrations`) | migrations: … · reversible: yes / no (+ reason) |
| API (`apps/api`) | |
| Worker (`apps/worker`) | |
| Screens (`apps/web`) | |
| Documents | |

## Security, tenancy and concurrency
<Authorization, isolation, idempotency, locking, personal data. Which threat in
`docs/security/THREAT-MODEL.md` does this touch? "None" with a reason is fine.>

## Acceptance criteria
| # | Criterion (from the build plan) | PASS / FAIL | Evidence (test name, output, screenshot) |
|---|---|---|---|

## Tests run
```bash
<exact commands, copyable>
```
<Counts and a link to the CI run.>

## Screens
<Normal, empty and error states, in Dutch and English — or "n/a".>

## Migration and rollback
<Order, impact on data, how to undo.>

## Known limitations and new register items
<What deliberately does not work yet; gaps added to the decision register.>

## Base and head
Base `<sha>` · Head `<sha>`

## Status file
- [ ] `DEVELOPMENT-STATUS.md` updated (block status, test evidence, blockers)

## Approval
- [ ] CI green — or, while GitHub Actions is paused (DR-38), the `npm run ci:local` summary pasted below, `NOT RUN` jobs named
- [ ] Optional automated review: n/a / PASS (`reviews/BXX-REVIEW-RESULT-<n>.md`)
- [ ] High-risk block: explicit approval received (`APPROVED — merge BXX`)
- [ ] Merged by the product owner or the merge delegate — never by the author
