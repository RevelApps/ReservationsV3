# FEAT-018 — Tablet shows the desktop layout; supported screen sizes

> Handover-003 `FEAT-018`. Copied from `../../handover/handover-003/docs/features/FEAT-018-tablet-and-screen-sizes.md`; decisions on 2026-12-03 in the register (DR-132 to DR-147) override this text where they differ. The handover IDs FEAT-010, FEAT-011 and FEAT-012 inside the text mean FEAT-020, FEAT-021 and FEAT-022.


Status: specified 2026-12-03 · handover-003
Reference: screenshots `01`–`06`, `18`; `reference-demo/tests/RESULTS.md`.

## v2.0 decision update (2026-12-03)

Handed over in handover-003 and approved by the product owner on 2026-12-03 ("do everything as on this new handover"). These register decisions apply and override the text below where they differ: DR-143 (desktop layout from 761 px; the DR-122–127 tablet layout becomes the opt-in adapted view).

## Behaviour
1. **"On my iPad I want the same view as on a laptop."** On tablets (iPad mini, iPad, iPad Air, Android tablets), in landscape and portrait, the workspace shows the **same layout as on a laptop**: full navigation rail, time grid, side panel.
2. A user setting **"Adapted tablet view"** (user menu) switches that device to a touch-optimised variant: larger controls (all ≥ 44 px, time-grid rows ≥ 48 px), same functions. The choice is stored per device.
3. Implement this as a layout decision in the app (breakpoints / a layout mode), **not** by forcing a wide viewport meta tag as the prototype does.
4. Supported and to be tested:
   - phones 320–430 px (FEAT-017);
   - iPad mini 1133×744, iPad 1080×810, iPad Air 1180×820, each landscape and portrait;
   - 4:3 1024×768; laptops 1280×720, 1366×768; 15" 1440×900 and 1512×982;
   - 21" Full HD 1920×1080; 24" 1920×1200 and 2560×1440.
5. On every size: no script errors, no horizontal page scroll, no content that cannot be reached, no table wider than its container without its own scroll, no clipped button labels — in all four languages (German and French labels are longer).
6. On very wide screens content does not stretch without limit; the time grid may end before the right edge.

## Acceptance criteria
- AC-1 An automated screen audit (Playwright) over the sizes in point 4 × all screens × 4 languages runs in CI and reports zero findings. The prototype's `tests/audit.js` shows the checks; write the product's own version.
- AC-2 On a real iPad the layout matches the laptop layout in both orientations (manual check, DR-25).
- AC-3 Switching to the adapted tablet view and back keeps the current screen and its state.
