# FEAT-013 — Handover specification

**Feature ID:** FEAT-013 — Zone management: reorder, rename, add, remove with relocation
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | not started |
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
