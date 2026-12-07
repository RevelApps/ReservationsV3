# FEAT-013 — Zone management: reorder, rename, add, remove with relocation

> Handover-003 `FEAT-013`. Copied from `../../handover/handover-003/docs/features/FEAT-013-zone-management.md`; decisions on 2026-12-03 in the register (DR-132 to DR-147) override this text where they differ. The handover IDs FEAT-010, FEAT-011 and FEAT-012 inside the text mean FEAT-020, FEAT-021 and FEAT-022.


Status: specified 2026-12-03 · handover-003
Reference: Settings → Tables & zones (Beheer → Tafels & zones).

## v2.0 decision update (2026-12-03)

Handed over in handover-003 and approved by the product owner on 2026-12-03 ("do everything as on this new handover"). These register decisions apply and override the text below where they differ: DR-137 (relocation is a staff action; exception in PRODUCT-DECISIONS § 6), DR-140 (undo period open; 15 minutes as a setting meanwhile).

## Behaviour
1. Zones of a location can be **reordered** (drag, plus up/down buttons as the non-drag alternative), **renamed** inline, **added** ("+ zone") and **removed**.
2. The order is used everywhere zones are listed (planning filter, tables view, widget zone choice).
3. **Removing a zone** shows an inline confirmation (no pop-up) stating how many tables, combinations and upcoming reservations are affected.
4. On confirm, every upcoming reservation seated in that zone is **relocated automatically** by the existing table-suggestion logic to a suitable table in another zone, respecting capacity, type–zone rules (FEAT-010) and overlaps. A reservation that fits nowhere keeps its time and party size and moves to **"To assign" without a table**.
5. The result is reported ("12 moved, 2 to assign") and can be **undone** for a short period (the prototype offers Undo in the toast); undo restores the zone, its tables, combinations and the original seating.
6. Past reservations keep a readable zone name in history and reports.
7. Each relocation is an audit entry on the reservation (FEAT-016) with reason "zone removed".

## Acceptance criteria
- AC-1 Reordering persists and is reflected in the planning filter and tables view.
- AC-2 Removing a zone with reservations never deletes or cancels a reservation.
- AC-3 Relocated reservations satisfy all engine rules; the others appear under "To assign".
- AC-4 Undo restores the exact previous state.
- AC-5 The operation is transactional: a failure half-way leaves nothing changed.
- AC-6 The last remaining zone of a location cannot be removed.
