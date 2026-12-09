# FEAT-024 — Handover specification

**Feature ID:** FEAT-024 — The whole staff app as in the prototype v48
**Version:** 1.0 (2026-12-09)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-09 ("everything has to be as on the Netlify Prototype - all has to be working") |
| Handover status | Handed over 2026-12-09 (product owner in chat) |
| Implementation status | in progress (`feature/FEAT-024-prototype-parity`), package by package |
| Reference | prototype v48 `../../handover/handover-003/reference-demo/reserveringen.html`; gap audit in `audit/` |
| Register | DR-161 |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| P1 | App shell: accent, top bar, rail, badges | MODIFIED | `StaffLayout`, `workspace-navigation`, theme tokens; reverses DR-121 |
| P2 | Bookings toolbar and time matrix | MODIFIED | `ReservationsPage`, `TimeMatrix`; table swap is NEW (server) |
| P3 | Week and Month views | NEW | per-day summary endpoint |
| P4 | Docked right pane and autosave | MODIFIED | replaces `SlideOver` editors; reverses DR-27, DR-116 (a) |
| P5 | Reservation editor | MODIFIED | `ReservationEditor`; agreements and benefits are NEW |
| P6 | Guest profile | NEW (screen) | existing guest API, plus filters |
| P7 | Today | MODIFIED | `TodayPage` |
| P8 | Restaurant and capacity settings | MODIFIED | combinations screen NEW; closing-day fields NEW; reverses parts of DR-73 |
| P9 | Guest and communication settings | MODIFIED | Menus NEW; own e-mail templates NEW; reverses DR-74, DR-111 (b, c) |
| P10 | Setup, Integrations, More from Guestit, Reviews, POS | NEW (screens) | outbound parts switched off (CLAUDE.md § 7) |
| P11 | Staff management | MODIFIED | invite, active, delete, new PIN shown once |
| P12 | Reports and Messages | MODIFIED | |
| — | Server checks, tenant isolation, idempotency, audit, time rules | UNCHANGED | CLAUDE.md § 7 |
