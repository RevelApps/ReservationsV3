# Guestit Staff palette in Reservations — 21 November 2026

> **Update 2026-11-24 (register DR-121):** the public booking pages now share this palette through `theme-tokens.css`, and the widget's default accent is `#242222`. Statements below that the public entry does not use this theme are superseded.

**State: IMPLEMENTED_PENDING_REVIEW.** Owner-requested visual follow-up on
`feature/B16-cms-navigation`, based on `153e76f0e969103847847cf94c39df7aa2c2e1c4`.
DR-115 replaces only the internal workspace palette of DR-113/114. Independent
review and visual acceptance remain pending. This is not a live deployment.

## Scope and provenance

Reference: the owner-supplied **preview (1).webp** showing Guestit Staff.
No Staff source stylesheet was supplied. These are verified raster samples,
not a claim about Staff's original CSS declarations:

| Surface | Sample rectangle x/y/width/height | Dominant RGB | Pixel count |
|---|---|---|---|
| Top navigation | 220/10/700/30 | `#1A1A1A` | 21,000 / 21,000 |
| Workspace | 420/60/410/60 | `#F8F6F5` | 23,576 / 24,600 |
| Active module | 17/124/60/6 | `#2A2A2A` | 338 / 360 |
| White panel | 800/390/60/20 | `#FFFFFF` | 1,200 / 1,200 |

WebP edge/compression variation accounts for nearby shades. The existing
wordmark and original coral dot **`#F0726A`** are reused from the previously
supplied CMS source (`apps/web/src/assets/cms/README.md`). Other values below
are explicit choices for legibility and distinct states, not asserted to be
official Staff tokens.

Only the authenticated location workspace receives `staff-theme.css`, imported
by the staff entry and scoped to `.cms-shell`. Existing shared variables are
bridged to semantic tokens. The public booking entry does not import this
stylesheet. Root tokens, public widget styles, login palette, routes,
authentication, API contracts, permissions and status transitions are retained.
Control/CMS, guestit.nl and the frozen B02 trial are outside this change.

## Delivered presentation

- Anthracite topbar/rail, light text and `guestit. reservations` on one baseline,
  including 320px. The existing wordmark exposes `Guestit Reservations` once.
- Warm workspace and white list/form/editor panels. Existing navigation,
  density, horizontal list/matrix scrolling and mobile panels are preserved.
- Coral active navigation/tabs; soft selected-row fill and darker coral edge.
  Reservation-type bands remain visible alongside selection. Hover is neutral;
  focus is blue, lighter on dark navigation and inset where controls clip.
- Anthracite primary actions, neutral disabled controls, blue-grey saving state
  with `aria-busy` and a spinner. Existing disabled/idempotency behavior remains.
  Reduced-motion removes the new spinner rotation. Errors retain actual API
  messages and use deep red. Account/settings/report components inherit the palette.

| Existing status | Presentation |
|---|---|
| Booking `confirmed` | Green on soft green |
| Booking `request` | Amber on soft amber |
| Booking `no_show` | Deep red on soft red |
| Booking `cancelled` | Neutral; matrix strike-through retained |
| Visit `arrived` / `seated` | Blue on soft blue in list/editor/matrix |
| Visit `done` | Neutral label and matrix block/legend |
| Waitlist `waiting` | Amber **Wachtend / Waiting** label |
| Waitlist `offered` | Blue **Aangeboden / Offered**; expired offer remains red |
| Waitlist priority `high` | Existing amber priority label |

No statuses or transitions were added. `blockClass` changes only the visual
class of completed visits. Matrix tooltips and accessible descriptions state
the actual booking/visit status. The source category `walkin` uses positive
colors until the visit has another status. Location-specific type/tag colors
are retained.

## Semantic tokens for Control

Canonical file: `apps/web/src/styles/staff-theme.css`. Hex sRGB values; reuse
semantic roles rather than Reservations-specific selector overrides.

| Token | Value |
|---|---|
| `--navigation-bg` | `#1A1A1A` |
| `--navigation-selected` | `#2A2A2A` |
| `--navigation-hover` | `#333333` |
| `--navigation-text` | `#F5F5F5` |
| `--navigation-muted` | `#C4C4C4` |
| `--navigation-border` | `#444444` |
| `--brand-coral` | `#F0726A` |
| `--workspace-bg` | `#F8F6F5` |
| `--panel-bg` | `#FFFFFF` |
| `--text-primary` | `#242222` |
| `--text-secondary` | `#625D59` |
| `--border-subtle` | `#DEDAD7` |
| `--border-control` | `#898581` |
| `--hover-bg` | `#F0EDEB` |
| `--selection-bg` | `#FFF0ED` |
| `--selection-marker` | `#B5453E` |
| `--focus-ring` | `#2563EB` |
| `--focus-on-dark` | `#93C5FD` |
| `--action-bg` | `#242222` |
| `--action-hover` | `#3B3836` |
| `--action-text` | `#FFFFFF` |
| `--disabled-bg` / `--disabled-text` | `#E8E4E1` / `#655F5B` |
| `--loading-bg` / `--loading-text` | `#E7EDF6` / `#245A85` |
| `--status-positive-bg` / `--status-positive-text` | `#EDF7F0` / `#256747` |
| `--status-info-bg` / `--status-info-text` | `#EDF4FB` / `#245A85` |
| `--status-warning-bg` / `--status-warning-text` | `#FFF4DB` / `#795215` |
| `--status-danger-bg` / `--status-danger-text` | `#FCECEB` / `#9C2F2F` |
| `--status-neutral-bg` / `--status-neutral-text` | `#F0EEEC` / `#625D59` |

Coral is an accent, not small text on white. The darker selection marker works
on pale surfaces. Browser checks evaluate actual resolved text/status/action
pairs at **at least 4.5:1**, focus and selection indicators at **at least 3:1**.
This focused check is not a complete WCAG or manual screen-reader audit.

## Verification

Chromium presentation suite: **21 passed**, followed by **2 focused passes**
after correcting the matrix legend's CSS precedence. That final run rebuilt the
app, checked the unassigned view as well, and refreshed the affected screenshots;
the other unchanged presentation results are reused. Focused reservation,
waitlist, keyboard, model and locale tests: **68 passed**. Web TypeScript/Vite
build and lint/format passed. The pre-edit `npm run verify`
passed lint, typechecks, migration/tenancy guards, 42 Python and 12 Node script
tests and non-web unit suites (contracts 62, observability 25, backend 151,
API 334, worker 1). Its web phase had 26 timeouts/wait failures under default
parallel execution. Rerunning with two workers passed **364 web tests**.
Do not describe the original verify command as green.

Presentation checks use the built React app in Chromium with synthetic API
responses matching the existing contracts. They cover day/list, service,
matrix, floor, unassigned, waitlist, login/account navigation, selection, focus, enabled /
disabled / loading actions, create/edit, rejected-save input retention and
empty/loading/unavailable days. Widths across suites: 1600/1440/1024/768/390/320px.

Real API/PostgreSQL E2E, physical devices, screen-reader software and deployment
are **NOT RUN**. Docker is unavailable here. The existing Vite warning about a
shared chunk over 500kB remains. Unchanged backend baseline evidence is reused.

## Screenshots

Built app, with synthetic guest names, bookings and dates:

- [Day overview, desktop](../assets/screenshots/staff-theme-2026-11-21/day-1600.png)
- [Open reservation, desktop](../assets/screenshots/staff-theme-2026-11-21/detail-1600.png)
- [Day overview, 320px](../assets/screenshots/staff-theme-2026-11-21/day-320.png)
- [Open reservation, 390px](../assets/screenshots/staff-theme-2026-11-21/detail-390.png)
- [Time matrix](../assets/screenshots/staff-theme-2026-11-21/matrix.png)
- [Service view](../assets/screenshots/staff-theme-2026-11-21/service.png)
- [Floor overview](../assets/screenshots/staff-theme-2026-11-21/floor.png)
- [Unassigned reservations](../assets/screenshots/staff-theme-2026-11-21/unassigned.png)
- [Waitlist](../assets/screenshots/staff-theme-2026-11-21/waitlist.png)
- [Rejected save](../assets/screenshots/staff-theme-2026-11-21/save-error.png)
- [Empty day](../assets/screenshots/staff-theme-2026-11-21/empty.png)
- [Loading day](../assets/screenshots/staff-theme-2026-11-21/loading.png)
- [Unavailable day](../assets/screenshots/staff-theme-2026-11-21/error.png)

## Independent review

### Navigation spacing follow-up

The owner requested more room around the module labels and a clearer name for
the planning destination. The rail is now 120px wide on desktop/tablet. Tiles
have 12px horizontal padding, centered icons and labels with a 7px gap, and
single-line text at the existing shared font size. The coral indicator remains
absolutely positioned at the tile's left edge, outside the text layout. Mobile
retains the horizontally scrollable bottom rail; tiles keep their intrinsic
label width and padding instead of wrapping or shrinking the type.

The first submenu item is now **Dagplanner / Day planner**; the module remains
**Reserveringen / Reservations**. The same `/reservations` route opens the
existing day/service/list/matrix planner. No routes, permissions or actions
change. The screenshot fixture now includes `report.read`, making the existing
Reports module visible without changing any real user's permissions.

Fresh checks: 9 existing browser tests passed at 1600/1440/1024/768/390/320px,
including navigation/focus, day/detail and saves; the build passed. Navigation,
app and locale unit checks: 27 passed. Earlier unrelated results above are
reused, not claimed as rerun. Independent review remains pending.

- [Updated desktop day planner](../assets/screenshots/navigation-spacing-2026-11-21/day-1600.png)
- [Updated desktop reservation detail](../assets/screenshots/navigation-spacing-2026-11-21/detail-1600.png)
- [Updated 320px navigation](../assets/screenshots/navigation-spacing-2026-11-21/day-320.png)

### Review scope

Review the exact published revision and real API create/edit/status flows,
permissions and keyboard focus in retained layouts. Check that public booking
and authentication retain their palette. Keep this pending independent review;
a branch push does not automatically update Slobodan's serving checkout/tunnel.
