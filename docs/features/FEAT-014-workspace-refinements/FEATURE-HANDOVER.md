# FEAT-014 — Handover specification

**Feature ID:** FEAT-014 — Workspace refinements
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | **Implemented, pending review** (2026-12-05): Today and Messages with reply on `feature/FEAT-017-phone-version` (DR-154, DR-155; inbound e-mail open); one toolbar, Filters menu, panel tabs, Guests with New guest and the settings-list check on `feature/FEAT-014-workspace-refinements` (DR-156) |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | One toolbar on Bookings and Tables, counters out | MODIFIED | `ReservationsPage.tsx`, `FloorPage.tsx` (DR-142) |
| 2 | Filters menu | MODIFIED | `#res-filters` becomes a non-modal layer with zone and type; the type-chip row goes |
| 3 | Sticky panel tabs | EXISTING | tabs already stay above the scrolling body |
| 4 | Today screen | NEW | DR-144 |
| 5 | Guests screen with New guest | NEW | DR-145; API exists |
| 6 | Messages with reply | NEW | DR-145; inbound storage |
| 7 | Settings lists scroll | MODIFIED | verify `.card.flush` |

## 2. Implementation (2026-12-05)

| # | Item | Where | Status |
|---|---|---|---|
| 1 | One toolbar, counters out | `ReservationsPage.tsx`, `FloorPage.tsx`, `reservations.css` (FEAT-014 section) | implemented; DR-156 (a), (b) |
| 2 | Filters menu | `FiltersMenu.tsx`, `TypeBar.tsx` (now a menu row) | implemented; DR-156 (c) |
| 3 | Sticky panel tabs | `ReservationEditor.tsx` (unchanged) | EXISTING, now tested; no Guest tab (DR-156 d) |
| 4 | Today screen | FEAT-017 branch | implemented; DR-154 |
| 5 | Guests with New guest | `features/guests/GuestsPage.tsx`, `guests.css`, navigation | implemented; existing API; DR-156 (e) |
| 6 | Messages with reply | FEAT-017 branch | implemented; DR-155 |
| 7 | Settings lists scroll | verified, no change | DR-156 (f) |

| AC | Evidence |
|---|---|
| AC-1 | `e2e/workspace.e2e.ts`: same toolbar box, Walk-in and Reservation at the same place on Bookings and Tables at 1280 and 1920 px; 44 px controls; one row; no counters (screenshots with `E2E_SCREENSHOTS=1` in `test-results/feat-014/`) |
| AC-2 | `e2e/workspace.e2e.ts` and `reservations.test.tsx`: every filter in the menu, active count on the button, Escape returns focus, a click outside closes, no type-chip row |
| AC-3 | `e2e/workspace.e2e.ts`: the tabs stay in view after the panel body scrolled |
| AC-4, AC-5 | FEAT-017 (`today.e2e.ts`, `today.integration.test.ts`) |
| AC-6 | FEAT-017 (`phone.e2e.ts`, `messages.integration.test.ts`) |
