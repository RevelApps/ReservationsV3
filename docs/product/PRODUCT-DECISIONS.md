# Product decisions (authoritative)

**This is the single source of truth for functional rules.** Other documents
reference it and do not repeat the rules. Every rule is proven in the
prototype (round 13); the link to feature ID, API, build block and test is in
`../implementation/TRACEABILITY-MATRIX.md`.

History: `../../archive/PROTOTYPE-ROUNDS-CHANGELOG.md` · Evidence:
`../../prototype/docs/TEST-REPORT.md` · Status per item:
`../../prototype/docs/FINAL-STATUS.md`.

## 1. Service identity

- A **week service** is `{id, name, f, t, active, channels, cap}`. The `id` is
  stable: renaming, changing times or reordering leaves it untouched.
- The **operational service** is a week service on one service day. Identity:
  `serviceKey = serviceDay|serviceId`.
- Name and times are **properties, never identity**. Two services with the
  same name are different services. Copying a service to another day produces
  a new id and therefore its own capacity pool.
- Reservations do **not** reference a service; they are classified by date and
  time (`serviceAt`). That keeps the classification traceable when
  configuration changes.
- **Priority on overlap:** 1) earliest start, 2) shortest service, 3) stable
  id. Never input order or name.

## 2. Channel policy and precedence

Online and counter/walk-in are **channels within the same operational
service**. A channel window limits when that channel may book; it never
creates a second service and cannot extend the service (it is clamped to the
service times).

Precedence, high to low:

1. **Date exception** (per channel through `online`/`counter`)
2. **Default channel policy of the week service**
3. **The service times themselves**

Example: service 17:00–00:00, online 17:00–21:30, counter 17:00–23:30. One
service, one shared capacity; at 22:00 only the counter may book; at 23:45
nobody may book, but the service continues (existing guests are still seated).

## 3. Override semantics (no ambiguous null)

| Field | Type | Default | Inheritance | Override | Disable | Validation |
|---|---|---|---|---|---|---|
| `service.channels[k].mode` | `inherit\|own\|closed` | `inherit` | `inherit` = service times | `own` + `from`/`to` | `closed` | mode from the list; times `hh:mm`; clamped to the service |
| `service.channels[k].from/to` | `HH:MM` | `''` (unused on `inherit`) | — | only with `own` | — | `hh:mm`, otherwise refused with a message |
| `service.cap.mode` | `inherit\|own\|unlimited` | `inherit` | `inherit` = `arrival.cap` | `own` + `value` | `unlimited` = no limit | mode from the list |
| `service.cap.value` | int ≥ 1 | `0` (unused on `inherit`) | — | only with `own` | — | whole number ≥ 1, otherwise refused |
| `service.active` | bool | `true` | — | — | `false` = archived | not bookable, still classifying |
| `exception.kind` | `close\|amend` | — | — | — | `close` closes the channel | — |
| `exception.shifts[serviceId].mode` | `inherit\|override\|closed` | `closed` if the service is not listed | `inherit` = fall back to layer 2 | `override` + `from`/`to` | `closed` | times `hh:mm` |
| `zone.overbookPct` | int 0–30 | `0` | — | own value | `0` | whole 0–30, otherwise refused |
| `zone.archived`, `table.archived` | bool | `false` | — | — | `true` | not bookable, existing reservations stay |

`null`, `''` and `0` never mean "off" or "unlimited": there is an explicit
mode for that.

## 4. Three separate capacity concepts

1. **Service limit** — all guests of the operational service, regardless of
   channel (`serviceCap`). Overridable by the team, recorded in the audit.
2. **Zone capacity** — the highest simultaneous load in the zone, with and
   without a table, including turn time (`zoneRoom`). The overbooking margin
   applies only to bookings without a table.
3. **Table availability** — physical occupancy, hard, never overridable
   (`seatFree`, `overlaps`).

**A party larger than the table (DR-207, DR-210).** Staff with `table.assign`
may choose a free table that is too small, or put several free tables together.
Tables that were put together stay a combination of their zone, not bookable
online. The zone's seat limit does not stop that choice; the party counts with
all its guests afterwards. A party no table is large enough for may also be
saved without a table, to be placed later, as long as its zone has seats for
it. A table another booking holds stays refused, and guests online never get a
table that is too small. Moving a saved booking to another table does not check
the limits of its time again.

A guest from an earlier service keeps their table occupied even if they do not
count towards the next service's limit. Cancelling frees service, zone and
table capacity immediately. Giving an existing reservation a table consumes no
extra guest capacity.

## 5. Calendar date, businessDate and timezone

- `reservation.date` is the **actual calendar date of arrival**.
- `businessDate(r)` is the **service day**: Saturday 23:30 and Sunday 00:30
  inside the service Sat 17:00–Sun 01:00 both have businessDate Saturday.
- The **location** determines the timezone (`location.tz`, IANA). The
  prototype runs on the browser clock; the timezone is a production contract,
  not a browser assumption. DST: see
  `../architecture/CONCURRENCY-AND-TIME.md` and ADR 0007.

## 6. Existing reservations on configuration changes

Changing times, names, channels, capacity, zones or tables **never moves,
cancels or detaches** an existing reservation. Conflicts are made visible with
stable codes:

`CAPACITY_CONFLICT`, `SERVICE_TIME_CONFLICT`, `TABLE_CONFLICT`,
`ZONE_CONFLICT`, `CONFIGURATION_CONFLICT`.

**Exception (handover-003, DR-137):** removing a zone is an explicit staff
action; its upcoming reservations are relocated to other zones through the one
table-assignment write path, or moved to "To assign" when nothing fits, and
every move is audited (FEAT-013).

The UI shows readable text plus the code; the team decides. There is **no
silent data repair**.

## 7. Archive instead of delete

Services, zones, tables and combinations referenced by operational data are
archived (`active:false` / `archived:true`), not hard-deleted. Hard deletion
is allowed only when no reference exists. Archived objects are not bookable
but keep their historical meaning: reservations stay classified and keep
counting.

## 8. Client versus server

Availability in the client is **indicative**. The authoritative check belongs
to `CreateReservation` on the server, in one transaction, returning
`CAPACITY_CHANGED` when it loses the race. `CreateReservation` is idempotent
on `requestId`. See `../architecture/CONCURRENCY-AND-TIME.md` and
`../api/API-CONTRACT.md`.

## 9. Multi-location

All operational configuration and all reservations exist within a
`locationId`. The prototype runs on one location, but the model never assumes
"there is only one restaurant".

## 10. Other fixed rules (unchanged from earlier rounds)

- `seatId` is the only truth for an assigned table; names are labels.
- Combinations link only through `zoneId` and `tableIds`.
- A reservation has either a valid `seatId` or a valid `zoneId`.
- One user action produces one primary audit record; undo runs through the
  engine again.
- Offers: usage is derived, not stored.
- A guest may cancel online free of charge up to and including exactly
  `cancelHrs` hours before arrival.

## 11. Rules added by the decisions of 2026-11-11

The decisions themselves are in `../../GUESTIT-IMPLEMENTATION-MASTER.md`; these
are the functional rules they add or change. Nothing above is weakened.

- **Floor Staff** check guests in, seat them and record rewards; they never
  change or cancel a reservation (decision B3).
- **Requests count:** a reservation with status `request` counts toward
  capacity and toward Booking Experience caps (decision B14). Large-party requests
  (RES-014) stay; they receive no experience offers (master v1.1).
- **Table suggestions** from the optimizer always need a staff confirmation; a
  confirmed table assignment is never moved silently. Overbooking happens only
  within the margins a restaurant configures (decision B11; register DR-21).
- **Holds:** while a booking is completed, capacity may be held briefly by the
  server; confirmation re-validates; expired holds are released (T11; durations
  open, DR-04).
- **Time:** a local time that does not exist is refused; an ambiguous local time
  needs an explicit choice (T10, ADR 0016).
- **HQ** users with the group permission create, edit and cancel reservations at
  every location of their organisation, audited (decision B8).
- **Reservation types** are configured per location; the free-text *Occasion*
  field stays; the type's name appears in the confirmation email and on the
  manage page (decision B13, master v1.1).
- **Notifications** never undo a reservation: email on by default; SMS per
  location, off by default; messages in the guest's language (decisions B7, B18).
- **Trial:** 30 days from email verification, then 7 days of grace, then
  read-only with public booking closed until Guestit converts it; data deleted
  90 days after the grace period, after notice and an export opportunity (decisions B5,
  B9).
- **Retention:** guest data 60 months, then anonymised (decision B9; legal review
  DR-09).
