# Concurrency, idempotency and time

Reserving is sensitive to concurrency: two people want the same last table.
The rule: **the client looks, the server decides** (PRODUCT-DECISIONS §8).

## Scenarios and solutions

| # | Scenario | Solution | Result for the user |
|---|---|---|---|
| C1 | Two guests book the last four seats | transaction with a lock on (location, businessDate, service) + exclusion constraint on table occupancy | one gets `201`, the other `409 CAPACITY_CHANGED` with alternative times |
| C2 | Two staff members edit the same reservation | optimistic locking on `version` | the second gets `409 STALE_VERSION` with the current state and can choose again |
| C3 | Double submit (double click) | Idempotency-Key; the second request returns the same answer | one reservation |
| C4 | Browser or network retry after timeout | same, key valid for 24 hours | one reservation |
| C5 | A provider webhook arrives twice | processed on `provider_ref` with a unique constraint | one processing |
| C6 | An import job is restarted | `importJobId` plus a deterministic key per row | no duplicate guests or reservations |
| C7 | Stale frontend data (table now taken) | the server re-checks; the UI refetches after `409` | clear message, no silent overwrite |
| C8 | Auto checkout runs twice | status check inside the job, idempotent | one status change, one audit record |
| C9 | Configuration changes mid-booking flow | the server computes with the current configuration | validation error with explanation, no silent adjustment |

## Which mechanism where

| Mechanism | Where |
|---|---|
| Transaction (serializable or explicit lock) | every write touching capacity: create, move, change party size, assign table, cancel |
| `SELECT … FOR UPDATE` on a capacity row per (location, businessDate, service) | serialises bookings within the same service without locking the whole table |
| **Shared lock domain for overlapping services** | a booking takes the lock on **every** operational service whose interval touches its time range, in a fixed order (service day, then service id) — see ADR 0003 |
| Exclusion constraint (`btree_gist`) on (table, time range incl. turn time) | makes double table occupancy physically impossible |
| Unique constraint on `(location_id, request_id)` | idempotency |
| Optimistic locking (`version`) | every `PATCH` |
| Unique constraint on `(provider, provider_ref)` | webhooks |

## Idempotency contract

```
POST /reservations  Idempotency-Key: 01J9…   → 201 {reservation}
   (client times out)
POST /reservations  Idempotency-Key: 01J9…   → 200 {reservation, idempotent:true}
```

- The key is unique per attempt and stable across retries; the client
  generates it.
- Retention 24 hours; after that the key may be reused.
- A different body with the same key returns `409 IDEMPOTENCY_MISMATCH`.
- Applies to create, update, cancel and starting an import job.

## What the UI must do on `409 CAPACITY_CHANGED`

1. Show **no** confirmation.
2. Refetch availability.
3. Explain what happened ("that time was just taken").
4. Offer alternatives: next time slot, another service, or the waitlist.

Prototype-level evidence: `t_ronde13` §9 (two clients both see availability,
the first writer wins, the second gets a conflict code) and §8 (idempotency).

## Time and businessDate

See `../product/PRODUCT-DECISIONS.md` §5 for the rules and ADR 0007 for the
decision. Additionally for production:

- Storage: the location's local date and time **plus** its timezone; the UTC
  time as a derived column for sorting and reporting.
- `businessDate` is determined by the service, not by the calendar date.
- DST: the server computes service boundaries per day in the location
  timezone; a service crossing the transition is an hour longer or shorter. A
  local time that occurs twice resolves to the **first** occurrence (decision
  D4 if the client wants otherwise).
- Opening hours and booking windows are always local time.
