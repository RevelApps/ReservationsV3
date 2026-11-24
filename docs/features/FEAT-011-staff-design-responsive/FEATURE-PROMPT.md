# FEAT-011 — Staff design finished, and the whole app responsive

**Feature ID:** FEAT-011 · **Version:** 1.0 (product owner request, 2026-11-23)
**Module:** Web front end (staff workspace, Guestit Admin console, sign-in, public booking)
**Affects build blocks:** B16 (front-end shell), B17 (back-office screens), B22a (settings), B37 (public booking); no backend, contract or database change
**Specification status:** Requested by the product owner 2026-11-23; handover: not handed over; implementation: on local branch `feature/FEAT-011-staff-design-responsive`, pending review
**Baseline:** handover-002, plus the Codex CMS design (register DR-113 to DR-115) and the screen corrections (DR-116)
**Related:** register DR-117. FEAT-010 is allocated to the parked draft on `docs/feat-010-external-floor`.

---

## v2.0 decision update (2026-11-23)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`.

**Status: requested by the product owner, register DR-117.** Written after handover-002 under the v2.0 decisions; no decision of the master is changed. Layout only: no API, contract, database or job change.

---

## 1. Request

> "create another branch and implement this design — once finished continue and
> do the responsive design — the full app needs to be responsive"

## 2. Part 1 — the Staff design, with the review fixes

The Codex branch `feature/B16-cms-navigation` (DR-113 to DR-115), combined with
DR-116, is finished on this branch with the fixes from the review of 2026-11-23:

- the Dutch section name is **Instellingen** (not "Beheer", which is the Admin
  console's name, "Guestit Beheer");
- a section with one page (Reports) opens straight from the rail, without an
  empty page menu;
- the avatar and the account page use the Staff action colours instead of the
  old olive; the sign-in keeps its own palette;
- the wordmark's accessible name comes from the locale files;
- review artefacts no longer carry an expired tunnel link or a duplicate patch;
- the presentation checks (`playwright.ui.config.ts`) run inside `npm run test:e2e`.

## 3. Part 2 — responsive

**Goal:** every screen works at 320, 360 and 390 px (phones), 768 px (tablet
portrait), 1024 px (tablet landscape), 1280 and 1440 px (desktop). Nothing makes
the page scroll sideways.

| Area | Behaviour |
|---|---|
| Phone menu bar (≤ 560 px) | The five modules share the width; a long label wraps. |
| Page menu (561–1279 px) | Starts closed; opens **over** the screen next to the rail instead of narrowing it; the page-menu button is always shown. |
| Working lists (≤ 640 px) | Reservations, waitlist, to be assigned, phases, message log, head-office locations and day list, Admin organisations and trials: each row is a card, every value labelled with its column name. Labels come from the visible column header, so they follow the language. Screen readers still hear a table. |
| Timelines and figure tables | The time matrix, the head-office week, report tables, chart bars and the zone filter keep scrolling sideways **inside their own box**; the first column of a report table stays in view. |
| Day list on a phone | The list grows with the page instead of scrolling in a short box under the header. |
| Slide-over panels | Roomier on a tablet (560 px); the form grids follow the panel's width (container queries). |
| Small phones (≤ 420 px) | Panels and cards use less padding; the Admin console's icon rail is narrower. |
| Headers | The date bar wraps; long titles, pills and segment controls wrap; the language switch never shrinks. |

## 4. Rules kept

- No visible text without NL and EN locale keys (no new keys were needed).
- No behaviour, contract, API or database change: layout only, plus the page
  menu's starting state below 1280 px.
- The approved UI stays authoritative for content (DR-27); this adds layout for
  widths the approved UI does not show.
