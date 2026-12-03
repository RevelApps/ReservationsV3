# FEAT-022 — Handover specification

**Feature ID:** FEAT-022 — Confirmation e-mail designed independently of the widget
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
| 1 | Confirmation e-mail layout | MODIFIED | `notifications/render.ts`: logo, colours, buttons, promotion card |
| 2 | Own e-mail logo settings | NEW | part of the widget design, target "e-mail" |
| 3 | Change and Cancel buttons always present | NEW | rendered by the layout, outside editable text |
| 4 | Guest change flow | NEW | manage page change section through the one engine (DR-147) |
| 5 | One manage token per message | UNCHANGED | DR-74 (b) |
