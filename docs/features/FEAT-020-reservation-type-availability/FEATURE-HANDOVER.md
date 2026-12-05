# FEAT-020 — Handover specification

**Feature ID:** FEAT-020 — Reservation type availability: zones, weekdays and arrival times
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | **Implemented, pending review** on `feature/FEAT-020-reservation-type-availability` (2026-12-05). Details the handover leaves open follow the applied interpretation DR-151 |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Zones, weekdays, arrival window per weekday on a type | NEW | `reservation_type_zone`, `reservation_type_day` (weekday 1–7, Monday = 1) |
| 2 | One engine for every channel | MODIFIED | constraint engine `Candidate` and availability queries gain the reservation type |
| 3 | Blocking message and override | MODIFIED | new codes; overridable with `reservation.overbook` (DR-139), audit `capacity.override` |
| 4 | Existing reservations untouched | UNCHANGED | PRODUCT-DECISIONS § 6 |
| 5 | Editor conveniences | NEW | `ReservationTypesPanel.tsx` |

## 2. Implementation (2026-12-05)

| # | Where |
|---|---|
| 1 | migration `db/migrations/20261228090000_reservation_type_availability.sql` (`reservation_type_zone`, `reservation_type_day`, row-level security, reversible); contract `ReservationTypeAvailability` in `packages/contracts/src/reservations/reservation-types.ts`; saved by `reservation-types.service.ts` (`saveAvailability`, audited, raises the version) |
| 2 | `constraint-engine.ts`: `Candidate.typeRule`, `typeReasons`, `typeAllowsZone`; `capacity.service.ts` loads the rule (`typeRuleOf`) for staff and public writes; availability (`availability-rules.ts`, `availability-records.ts`) takes `type`; public month, day and hold pass it (`public-booking.service.ts`); optimizer applies the zone rule (`optimizer.service.ts`) |
| 3 | codes `type-day`, `type-time`, `type-zone` in `OVERRIDABLE` (`capacity-rules.ts`) and `OverridableCode` (contracts); the editor names the rule (`res.type.allowed`) and offers "Book anyway" with a reason |
| 4 | `reservations.service.ts`: the rules apply to a change only when it touches what they limit (DR-151 c); saving rules reads no reservation |
| 5 | `ReservationTypesPanel.tsx` with `type-availability.ts`: zone chips, quick picks (all days, weekdays, weekend), per-day switch with first and last arrival, copy Monday to Tue–Fri and Saturday to Sunday, the summary line in the editor and the list |

| AC | Test |
|---|---|
| AC-1 | `apps/api/test/reservation-types/type-availability.integration.test.ts` (public types and month); `apps/web/src/features/reservations/reservations.test.tsx` and `public-booking.test.tsx` "FEAT-020"; `apps/web/e2e/type-availability.e2e.ts` |
| AC-2 | `constraint-engine.test.ts` and `availability-rules.test.ts` "FEAT-020"; integration test; e2e (last arrival 20:00) |
| AC-3 | integration test (holds and the free table list only in the allowed zone; another zone refused `type-zone`); `reservations.test.tsx` (the message names the zone) |
| AC-4 | integration test (override audited as `capacity.override` with the codes; a host without `reservation.overbook` gets `403`) |
| AC-5 | integration test (a rule change leaves the reservation as it was; a party change is accepted; a move to a day outside the rule is refused) |
| AC-6 | integration test compares the public times with the staff `feasible` check for the same input |
| AC-7 | unit, integration and e2e tests above |

