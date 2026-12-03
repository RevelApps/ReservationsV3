# FEAT-018 — Handover specification

**Feature ID:** FEAT-018 — Tablet shows the desktop layout; supported screen sizes
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | **Implemented, pending review** on `feature/FEAT-018-screen-sizes` (2026-12-03). Details the handover leaves open follow the applied interpretation DR-149; AC-2 (a real iPad) is a manual check (DR-25) |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Desktop layout on tablets | MODIFIED | was the tablet layout of DR-122–127 (DR-143) |
| 2 | Adapted tablet view per device | NEW | layout mode in the user menu |
| 3 | Screen audit in CI | NEW | Playwright over the listed sizes × 4 languages |

## 2. Implementation (2026-12-03)

| # | Where |
|---|---|
| 1 | `apps/web/src/lib/layout/layout-mode.ts` (`data-layout`, `data-nav` on `<html>`); `StaffLayout.tsx`; `styles/responsive.css` § Staff shell; `styles/cms.css` (no wrapping from 761 px); lists follow their own width (`@container tablelist`) |
| 2 | user menu "Adapted tablet view" (`menuitemcheckbox`, browser memory `guestit.layoutMode`); `styles/responsive.css` § Adapted tablet view (controls ≥ 44 px, time-grid rows 48 px) |
| 3 | `apps/web/e2e/screen-audit.e2e.ts` (17 sizes × 31 staff screens + booking and sign-in pages × 4 languages, real api and demo data), part of `npm run test:e2e`; layout checks in `apps/web/browser-checks/` for both layouts |
| 6 | workspace capped at 1680 px (`styles/responsive.css` § Very wide screens) |

