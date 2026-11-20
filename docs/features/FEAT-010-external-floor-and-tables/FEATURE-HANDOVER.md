# FEAT-010 — Handover specification

**Feature ID:** FEAT-010 — Floors and tables from the external .NET restaurant system
**Version:** 0.1 (draft, 2026-11-20)
**Module:** Floor · External restaurant data (block B34)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Draft** — decisions D1–D5 taken; open points O1–O9 |
| Handover status | **Not handed over** |
| Implementation status | **Not started** |
| Previous handover | handover-002 |

---

## 1. Summary

For a location linked to the .NET restaurant system, the zones and tables are
read from that system's floor API: only `Shape = 2` objects become tables,
`Capacity` is their maximum guests, each keeps the .NET `Id`. The reservation
system's own table settings stay editable; removed tables are archived. Nothing
is written back; table statuses are not read yet.

## 2. Exact differences against handover-002

| # | Item | Kind | Difference |
|---|---|---|---|
| 1 | Ownership rule in `EXTERNAL-RESTAURANT-DATA.md` | **MODIFIED** | Zones and tables of a linked location come from the .NET system; unlinked locations unchanged |
| 2 | Adapter port (`provider.ts`) | **MODIFIED** | Fifth read method `floors(externalId)` |
| 3 | Simulated provider | **MODIFIED** | Serves the 2026-11-20 sample as the floors of one simulated restaurant |
| 4 | Normalised model `ExternalFloorModel` / `ExternalTableModel` | **NEW** | In `packages/contracts/src/integrations/external-restaurant.ts`, with validation and rejection codes |
| 5 | Sync job `external.sync-link` | **MODIFIED** | Fourth kind `floors`, own run and checkpoint |
| 6 | `zone`, `floor_table` | **MODIFIED** | Additive migration: `external_link_id`, `external_id` (unique per link), drawing fields `pos_x`, `pos_y`, `width`, `height` (nullable) |
| 7 | Floor settings API and screens | **MODIFIED** | Externally owned fields read-only while linked (`409 EXTERNALLY_OWNED`), with a note, like the location's reference fields |
| 8 | Floor overview (`FloorPage`, block B18) | **MODIFIED** | Draws a linked location's tables at their positions (O1); today it shows cards without positions |
| 9 | Warning on reservations whose table was archived or became too small | **NEW** | Shown to staff; never changes the booking |
| 10 | Table-assignment write path, capacity rules, availability | UNCHANGED | They read `floor_table` as today |
| 11 | Table combinations, minimum party, online booking, priority, attributes | UNCHANGED | Still set in the reservation system |
| 12 | Console sync status (B34) | MODIFIED | Shows the floors kind with its counts and rejections |

## 3. Affected components

`packages/contracts` (models), `packages/backend/src/integrations/external-restaurant/`
(port, simulated provider, sync), `db/migrations` (one additive migration),
`apps/api/src/modules/floor/` (read-only rule), `apps/web/src/features/settings/`
(read-only fields) and `apps/web/src/features/assignments/FloorPage.tsx`
(positions), locale files NL and EN.

## 4. Technical dependencies

Block B34 (merged). The real provider waits for DR-02 (endpoint, sign-in,
restaurant identifier); until then the simulated provider serves the sample
and the production switch `EXTERNAL_DATA` stays off.

## 5. Open points

| # | Question | Proposal |
|---|---|---|
| O1 | Draw linked tables at their API positions on the floor overview? | Yes: scaled to the screen, one floor at a time, tables only (no decoration or background) |
| O2 | Which shape does `Shape = 2` mean when drawing? | Rectangle, drawn with the API's width and height |
| O3 | How often to sync the floors? | With the existing hourly sweep, at once on verifying the link, and a *Sync now* action for the location's administrator |
| O4 | What does `IdOperationType` mean (always 0 in the sample)? | Ignore it; every response is treated as the complete floor list. Ask the provider |
| O5 | A `Shape = 2` object with `Capacity` 0 or over 100? | Rejected as a record (shown in the console), not imported |
| O6 | A location that already has hand-made tables when it is linked | Hand-made tables stay and are marked *not from the restaurant system*; the administrator archives them; reservations on them keep their table |
| O7 | 39 objects in the sample look like tables but have another shape (e.g. VIP tables 1, 9, 10, 15–17, 20, 41–45, 47, 48) and are ignored by D3 | Confirm D3, or name the other shape numbers that are tables |
| O8 | A future reservation whose table was archived | Shown in *Nog toe te wijzen* (to assign) with a warning; staff pick a new table |
| O9 | Endpoint, sign-in and restaurant identifier of the floor API | Part of DR-02; to receive from the provider |

## 6. Acceptance criteria

1. Syncing the sample creates 6 zones and exactly the 42 `Shape = 2` tables, with seats = `Capacity` and the .NET `Id` as external id; a second sync changes nothing.
2. A renamed table keeps its id and reservations; a table missing from the response is archived, never deleted, and its future reservations show a warning.
3. While linked, changing a table's name, seats or zone through the API answers `409 EXTERNALLY_OWNED`; minimum party, online booking, priority, attributes and combinations can still be changed.
4. No sync moves, cancels or resizes a reservation (test).
5. No request is ever sent to the .NET system other than reads (static test, as in B34).
6. Invalid records are rejected with their external id, field and code, and never stop the run.
7. Every visible text in NL and EN.
