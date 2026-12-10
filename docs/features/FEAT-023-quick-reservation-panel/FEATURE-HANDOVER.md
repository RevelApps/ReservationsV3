# FEAT-023 — Handover specification

**Feature ID:** FEAT-023 — Quick "New reservation" panel, as in the prototype
**Version:** 1.0 (2026-12-09)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-09 ("everything on our app has to match this netlify version") |
| Handover status | Handed over 2026-12-09 (product owner in chat) |
| Implementation status | in progress (`feature/FEAT-023-prototype-parity`) |
| Reference | prototype v48 `../../handover/handover-003/reference-demo/reserveringen.html` (`qpHTML`) |
| Register | DR-160 |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Floating quick panel for a new reservation | NEW | `QuickReservationPanel.tsx`; opened from the toolbar, an empty slot and the time header |
| 2 | Slot taps while the panel is open move only date/time/table | NEW | time matrix |
| 3 | Type picker in the type colour; date list of 28 days; service-only times | NEW (screen) | uses FEAT-003 / FEAT-020 data |
| 4 | Status line with the stay and the table | NEW | stay rules + table preview |
| 5 | Salutation, first name, last name, company name | NEW | guest and reservation fields (migration); DR-160 (b) |
| 6 | Guest suggestions while typing | NEW (screen) | existing `GET /orgs/{orgId}/guests?q=` |
| 7 | Phone required for staff bookings from the panel | MODIFIED | DR-160 (c) |
| 8 | Automatic table, table list, "No table" | NEW | table preview for a draft + `seat: {type:'auto'}` on create; DR-160 (d) |
| 9 | Note, attachment, business invoice under Advanced | EXISTING (moved) | FEAT-005, FEAT-006 |
| 10 | "Open all options" → full editor | EXISTING | `ReservationEditor.tsx` stays |
| 11 | Composed display name (Mrs Bakker, Aegon (Jan Jansen)) | NEW | shared label helper |
| 12 | Create endpoint, idempotency, audit, server checks | UNCHANGED | |
| 13 | Phone version full-screen editor | UNCHANGED | FEAT-017 |
