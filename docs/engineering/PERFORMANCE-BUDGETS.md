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
