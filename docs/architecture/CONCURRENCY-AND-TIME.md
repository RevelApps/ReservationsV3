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
| C10 | A guest holds a slot while filling in details, and the hold expires | server-controlled short-lived hold with an expiry; confirmation re-validates inside the transaction; an expired hold is released automatically (T11) | the guest is told the time is no longer held and gets fresh offers |
| C11 | A POS walk-in event or provider webhook is delivered twice | unique `(connection_id, external_event_id)`; replay returns the first result | one walk-in, one delivery update |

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
| Hold row with `expires_at`, claimed and released inside the capacity transaction | holds (T11); durations and release rules: register DR-04, resolved in DR-60 |

**As built in block B12** (`apps/api/src/modules/capacity/capacity.service.ts`;
register DR-61): the capacity row is `capacity_lock (location_id, service_day,
service_ref)`, inserted on first use and locked `FOR UPDATE` one key at a time
in the order (service day, service id). The lock domain is every service of
the days d−1, d and d+1 whose arrival interval touches [start, end + turn
time]; an override outside every service locks every service of those days
plus the nil key. The live bookings are read only after the lock is held, then
the one constraint engine decides; the occupancy rows (`table_occupancy`, one
per physical table) carry the exclusion constraint, and a `23P01` from it is
answered as `409 CAPACITY_CHANGED`. The concurrency suite
(`apps/api/test/capacity/capacity.concurrency.test.ts`) races 12–36 real
transactions per scenario.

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

See `../product/PRODUCT-DECISIONS.md` §5 for the rules, ADR 0007 for the
business date and ADR 0016 for storage and DST (decision T10):

- Storage: an unambiguous **UTC instant**, the location's **local business
  date** and its **IANA time zone**; the local wall-clock time is derived for
  display. Server-local time is never used for restaurant logic.
- `businessDate` is determined by the service, not by the calendar date.
- DST: the server computes service boundaries per day in the location time zone;
  a service crossing the change is an hour longer or shorter. A local time that
  **does not exist** is rejected; a local time that **occurs twice** needs an
  explicit choice of occurrence.
- Opening hours and booking windows are always local time.

## Availability is indicative (T11; block B14)

Availability reads the same world the capacity check reads and runs the same
constraint engine, but without the capacity lock, and may answer from an
in-process cache. A cached answer is used only while the location's
fingerprint is unchanged: row counts and the sum of the row versions of every
table that shapes capacity (a sum does not depend on the order transactions
commit in, unlike a timestamp), the live holds at that moment, and the minute
(the online lead time moves with the clock). Nothing is ever confirmed from
availability: holds and reservations re-check under the lock.

## Holds (T11)

The server is the only authority for bookable offers. When capacity must be
reserved while a guest or staff member completes a booking, the server creates a
**short-lived hold** with an expiry. Confirmation consumes the hold atomically
inside the capacity transaction and re-validates everything; expired holds are
released automatically by a job. Pending requests (status `request`) count toward
capacity and caps (decision B14).

Rules approved for block B12 (register DR-04, resolved in DR-60): a hold lasts
the location's `holdMinutes` (default 10, 1–60). It counts until it expires,
is released (`DELETE`) or is consumed. Consuming happens in the same
transaction as the new reservation, after the full re-validation; a consumed
hold answers `409 HOLD_CONSUMED`, an expired or released one `409
HOLD_EXPIRED`. An expired hold stops counting at `expires_at`; the job
`capacity.hold-expiry` (every minute) only records `released_at = expires_at`.
