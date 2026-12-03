# FEAT-021 — Handover specification

**Feature ID:** FEAT-021 — Booking widget editor with draft and publish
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
| 1 | Widget look settings (style, accent, headings, corners) | MODIFIED | become part of the design; `WidgetPanel.tsx` becomes the editor |
| 2 | Draft, publish, restore | NEW | `widget_design` |
| 3 | Real preview of the booking component | MODIFIED | preview mode of `PublicShell`/`BookingFlow`, never holds or books |
| 4 | Images (logo, banner, package photos) | NEW | `widget_asset`, public delivery of published scanned images (DR-146) |
| 5 | Package description, photo, price | NEW | columns on `reservation_type` |
| 6 | Embed code and allowed domains | NEW | per-location allowed-domain list replaces DR-108 (a) for listed domains |
| 7 | Required-field marking | MODIFIED | live revalidation in `DetailsForm.tsx` |
