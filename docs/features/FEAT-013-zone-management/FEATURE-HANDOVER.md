# FEAT-013 — Handover specification

**Feature ID:** FEAT-013 — Zone management: reorder, rename, add, remove with relocation
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | **Implemented, pending review** on `feature/FEAT-013-zone-management` (2026-12-05). Details the handover leaves open follow the applied interpretation DR-153 |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Rename, add | EXISTING | `floor.controller.ts` |
| 2 | Reorder (drag and up/down) | NEW | `PUT zones/order` |
| 3 | Remove with inline impact count | NEW | preview endpoint |
| 4 | Automatic relocation | NEW | one transaction, one assignment write path (DR-137) |
| 5 | Undo | NEW | `zone_removal` snapshot; period open (DR-140) |
| 6 | Last zone cannot be removed | NEW |  |

## 2. Implementation (2026-12-05)

| # | Where |
|---|---|
| 1 | unchanged: `apps/api/src/modules/floor/floor.controller.ts` |
| 2 | `PUT zones/order` (`FloorRepository.reorderZones`); Settings → Tables and zones: arrows and drag on the zone rows (`apps/web/src/features/settings/ZonesPanel.tsx`); every screen already lists zones by `sort_order` |
| 3 | `GET zones/:zoneId/removal`; the inline check in the zone editor (`RemoveZone` in `ZonesPanel.tsx`) |
| 4 | `POST zones/:zoneId/removal`: `apps/api/src/modules/reservations/zone-removal.service.ts` and `ReservationsService.relocate` (engine `chooseSeat` under the capacity lock, `AssignmentService`), one transaction |
| 5 | migration `db/migrations/20261230090000_zone_removal.sql` (`zone_removal`, reversible); `POST zone-removals/:removalId/undo`; Undo in the result message |
| 6 | `409 LAST_ZONE`; the button is off with one zone |
| 7 | `reservation.relocated` per reservation with `basis` `zone_removed` / `zone_restored` |

| AC | Test |
|---|---|
| AC-1 | `apps/api/test/floor/zone-removal.integration.test.ts` (order saved, audited, complete list required); `settings.test.tsx` (arrows send the order) |
| AC-2 | integration test (nothing cancelled, time and party size kept); `apps/web/e2e/zone-removal.e2e.ts` |
| AC-3 | integration test (free table elsewhere, otherwise "To assign"; the type's zones respected; locked tables relocated) |
| AC-4 | integration test (exact table, zone and lock back; a reservation changed since stays and is counted; twice and after the period refused); e2e |
| AC-5 | integration test (a failure in the last write leaves zone and reservation untouched) |
| AC-6 | integration test (`409 LAST_ZONE`); `settings.test.tsx` (button off) |
