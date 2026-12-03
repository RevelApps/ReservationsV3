# Handover-003 — Guestit Book update of 3 December 2026

For the development team and Claude Code. **This is an update on top of the existing, fully developed application** (documentation package v2.0 / handover-002, FEAT-001 to FEAT-009). It adds ten feature specifications and six changed decisions. Nothing in the earlier specification is withdrawn unless a row below says so.

## 1. What is in this folder

| Path | What |
|---|---|
| `index.html` | This overview as a web page |
| `CLAUDE-CODE-PROMPT.md` | The prompt to start Claude Code with |
| `HANDOVER-003.md` | This document |
| `docs/features/FEAT-010` … `FEAT-019` | The specifications: behaviour, data, acceptance criteria |
| `docs/decisions/DECISION-REGISTER-additions.md` | Changed decisions (CHG-001 … 006) and new open items (DR-NEW-1 … 6) |
| `docs/handover/HANDOVER-REGISTER-additions.md` | Rows for the handover register; next free ID FEAT-020 |
| `reference-demo/` | Prototype v48, screenshots, glossary, screen audit — reference for behaviour only |

## 2. The update in one table

| ID | Title | Kind | Size |
|---|---|---|---|
| FEAT-010 | Reservation type availability: zones, weekdays, arrival times per weekday | engine + settings | M |
| FEAT-011 | Booking widget editor with draft and publish | settings + public widget | L |
| FEAT-012 | Confirmation e-mail designed independently of the widget | messaging | M |
| FEAT-013 | Zone management: reorder, rename, add, remove with automatic relocation | engine + settings | M |
| FEAT-014 | Workspace refinements (toolbar, filters menu, sticky panel tabs, Today) | UI | S |
| FEAT-015 | Permissions per staff member (overrides on the role) | access control | M |
| FEAT-016 | Activity log in Reports | reporting on audit data | M |
| FEAT-017 | Phone version: Today, Bookings, Messages, Reports | app shell + UI | L |
| FEAT-018 | Tablet shows the desktop layout; supported screen sizes | app shell + CI | M |
| FEAT-019 | Four languages (NL, EN, DE, FR); the guest chooses | cross-cutting | L |

Sizes are a rough indication for planning, not an estimate.

## 3. Changed decisions

| ID | Change |
|---|---|
| CHG-001 | Product name **Guestit Book**; technical keys keep `reservations` |
| CHG-002 | **Four languages**, guest chooses (was Dutch and English) |
| CHG-003 | Public domain **`book.guestit.nl`** (was `reserve.guestit.com`) |
| CHG-004 | Google: **level 1 (reservation link) first**, then the application to Google |
| CHG-005 | Phone scope: Today, Bookings, **Messages**, Reports |
| CHG-006 | Tablets show the **desktop layout** by default |

## 4. Suggested order

1. **FEAT-019 languages** — cross-cutting; do it first so every later screen is built with four catalogues. Includes CHG-002.
2. **FEAT-018 screen sizes and tablet layout**, with the screen audit in CI — the safety net for everything after it.
3. **FEAT-017 phone version.**
4. **FEAT-010 type availability** (engine).
5. **FEAT-013 zone management** (engine) together with **FEAT-016 activity log** (relocations are logged).
6. **FEAT-015 permissions per staff member.**
7. **FEAT-014 workspace refinements.**
8. **FEAT-011 widget editor**, then **FEAT-012 confirmation e-mail.**
9. CHG-003 domain and CHG-004 Google level 1 as configuration and documentation changes alongside FEAT-011.

The gap analysis (see the prompt) may change this order; some items may already exist in the application.

## 5. Rules that apply to the whole update

- Specification = the FEAT files. The prototype shows behaviour; its code is never copied.
- Existing data and behaviour keep working; migrations are forward-only; new restrictions default to "none".
- One reservation engine for all channels.
- Permission checks and tenant isolation in the API for everything new; audit entries where the FEAT files name them.
- No pop-ups; touch targets ≥ 44 px; four languages for every new string.
- Evidence for every claim; headless tests are not device tests.

## 6. What was and was not verified in the prototype

Verified in headless Chromium (Playwright): every prototype screen on 25 device contexts in four languages without findings (`reference-demo/tests/RESULTS.md`); the navigation test; the Today button rule at six widths; the phone scroll behaviour.

Verified on a real device: only what the product owner saw on one iPhone on 3 December (Safari, Chrome, and installed to the home screen). That led to the navigation-at-the-top rule in FEAT-017.

**Not verified:** real iPads and Android devices, screen readers, slow hardware, e-mail clients, the German and French texts by a native speaker, and anything in the real application — this handover contains no production code.

## 7. Open items for the product owner

DR-NEW-1 native-speaker review DE/FR · DR-NEW-2 override for Floor Staff · DR-NEW-3 iPhone bottom reserve · DR-NEW-4 image library · DR-NEW-5 extra widget steps · DR-NEW-6 undo period for zone removal. Details: `docs/decisions/DECISION-REGISTER-additions.md`.
