# Guestit Book — product name update

Owner request: 2026-11-23. Branch: `feature/B16-cms-navigation`.
Base revision: `29d3f26bcae17a85019831e1d9a507042e2dfb94`.
Decision: DR-118 (numbered DR-116 on `feature/B16-cms-navigation`). State: **IMPLEMENTED_PENDING_REVIEW**.

## Result and scope

- The existing login and internal workspace show **guestit. book** using the
  shared `Wordmark` component's existing optional product property. Its font,
  spacing, lowercase lighter suffix and original coral dot (`#F0726A`) remain.
- The accessible logo name is **Guestit Book**, exposed once by the component.
- Dutch and English browser titles, invitation/registration copy and
  account/trial email subjects and bodies now use **Guestit Book**.
- The Dutch navigation label remains **Reserveringen** and its submenu stays
  **Dagplanner**. Reservation routes, package/database identifiers, API contracts,
  authentication, permissions and existing actions remain unchanged.
- Public booking keeps its existing unsuffixed Guestit wordmark and restaurant
  branding. Guestit Admin also keeps its existing unsuffixed wordmark.
- Historical reports, patches and screenshots are preserved as evidence of
  their original revisions. The separate Staff-to-Teams rename is context,
  not an instruction to modify another repository or rename staff-role terms.

## Validation

- `npm run verify`: PASS (lint/format, migration and tenancy static checks,
  types, 42 Python and 12 Node script tests; 937 unit tests across all six
  workspaces, including 151 backend and 364 web tests).
- The initial pre-change sandbox run was blocked by `listen EPERM` in local
  SMTP/file-server tests. The final verification used standard escalation for
  local test ports and passed; no failing assertions were removed or skipped.
- Existing Playwright presentation checks filtered by
  `login |Staff theme |account `: **12 passed** in Chromium (37.1 seconds).
  Login widths: 1440, 390, 320; account: 1600, 768, 390, 320; workspace:
  1600, 1024, 768, 390, 320. These cover the accessible name, browser titles,
  lighter product typography, coral dot, single-line fit, language switching,
  account controls, reservation selection/detail and keyboard focus.
- Visually inspected both desktop/320px login and workspace screenshots.
- Search: no old product name or `product="reservations"` remains in the web
  source, static page title or account/trial email locale files.
- Browser checks use explicit synthetic HTTP fixtures. Real API/database E2E,
  the database-backed registration security suite, production email delivery,
  deployment and independent peer acceptance were **NOT RUN** in this rename.

| View | Desktop | Mobile (320px) |
|---|---|---|
| Login | [Screenshot](screenshots/book-brand/login-1440.png) | [Screenshot](screenshots/book-brand/login-320.png) |
| Workspace | [Screenshot](screenshots/book-brand/day-1600.png) | [Screenshot](screenshots/book-brand/day-320.png) |

## Independent review handoff for Claude

Fetch `feature/B16-cms-navigation` without discarding local work. Compare the
Guestit Book follow-up with the exact base revision above. The [exact code and
test patch](../../reviews/BOOK-BRAND-2026-11-23.patch) accompanies this change;
it excludes documentation and screenshots. Review the existing
`AuthLayout` and `StaffLayout` wordmark calls, both UI locale files, static page
title and both backend email locale files. The changes to browser assertions
and the registration security test only update their expected product name.

Check the desktop/mobile login and internal workspace, the accessible name,
the unchanged coral dot and single-line layout, and the unchanged navigation
labels and routes. Verify email template placeholders and Dutch/English key
parity. Record your verdict on the exact reviewed revision; do not treat the
author's test results as peer approval. There is no automatic deployment or
restart of the ended B02 collaboration trial.
