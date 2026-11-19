# Performance budgets

"Fast" is not a requirement. Below are measurable budgets with their
measurement method. The numbers come from the prototype measurements
(`../../prototype/docs/`) plus headroom for network and database; they are
realistic, not aspirational.

| Operation | Budget (p95) | Measurement | Where the number comes from |
|---|---|---|---|
| `GET /availability` (one day) | 200 ms | API latency in the CI performance test, 1,000 reservations that day | prototype computed this locally in < 60 ms |
| `GET /availability/month` | 300 ms | same, month with 1,000 reservations | prototype: 54 ms cold, plus server and network overhead |
| `POST /reservations` | 400 ms | including transaction, locks and audit | write path with lock and constraint |
| Guest search | 300 ms | 50,000 guests in the organisation | index on email and phone |
| Capacity computation (internal) | 50 ms | unit benchmark | prototype: a few ms |
| Table optimization (whole service) | 2 s soft, 5 s hard abort | benchmark on 150 reservations | the optimizer must never block the booking path |
| Import processing | 1,000 rows per 30 s | job duration divided by rows | dry run and commit counted separately |
| Day view (UI, 1,000 reservations) | 1 s to interactive | Playwright measurement | prototype: 1.09 s without virtualisation |
| "To be assigned" list | 800 ms | same | prototype: 783 ms with 100 visible rows |

## Rules

- Budgets are measured on a fixed dataset, not by feel: in the block that
  delivers the operation, and all together in block B26.
- Exceeding a budget is a MAJOR finding: fix it or have it explicitly accepted
  with reason and date.
- The optimizer has a **hard** time limit; after that it falls back to simple
  assignment (`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §11).
- Budgets may be changed through an ADR, not quietly.

## Measured together in block B26

All budgets ran together on 2026-11-19 on the development machine (local
PostgreSQL, built packages; not staging — staging is a launch step,
`../operations/GO-NO-GO.md` A8). Every row is a passing test that asserts
the budget; the performance suite runs its files one at a time (DR-90).

| Operation | Budget | Test | Result |
|---|---|---|---|
| `GET /availability` (one day) | 200 ms p95 | `availability.performance` › a day query under 200 ms (p95), without the cache | PASS |
| `GET /availability/month` | 300 ms p95 | `availability.performance` › a month query with 1,000 reservations under 300 ms (p95), without the cache | PASS |
| `POST /reservations` | 400 ms p95 | `reservation-api.performance` › staff and public bookings under 400 ms (p95), including the capacity check | PASS |
| Guest search, 50,000 guests | 300 ms p95 | `guests.performance` › answers within 300 ms at the 95th percentile | PASS |
| Capacity check | 50 ms p95 | `capacity.performance` › the full check under 50 ms (p95, lock and database reads included) | PASS |
| Table optimization, 150 reservations | 2 s soft | `optimizer.performance` › a plan for a whole service of 150 reservations is ready within 2000 ms | PASS |
| Suggestions for one service of 150 (review #4 finding 2) | 500 ms | `planner.test` / `optimizer.performance` (worst of three) | PASS, about 325 ms (was 770 ms) |
| Suggestions for a busy day | 500 ms p95 | `decisions.performance` › suggestions for a busy day load within 500 ms (p95) | PASS |
| Import processing | 1,000 rows per 30 s | `commit.performance` › 1,000 rows commit within 30 seconds and roll back within 30 seconds; `imports.performance`, `resolution.performance` (10,000 rows) | PASS |
| Day view, 1,000 reservations | 1 s to interactive | `e2e/reservations.e2e.ts` › the day view with 1,000 reservations is interactive within 1 s (acceptance 8) | PASS in Chromium, Chrome, Firefox and WebKit |
| "To be assigned" list | 800 ms | `assignments.performance` › the work list of 1,000 reservations loads in under 800 ms | PASS |
| Also asserted | — | floor 100 ms, operational day 200 ms, status change 200 ms, assignment 300 ms, settings 300 ms, reports 1 s, feasible set 50 ms / 500 ms | PASS |
| Predictions for a day / KPIs for a year | 200 ms / 1000 ms p95 | `reporting.performance` › a day's predictions within 200 ms and a year of KPIs within 1000 ms (p95) | **Not reliable**: failed in 2 of 4 runs (217 ms; 1149 ms under the full `ci:local` load). DR-111 (j) |

