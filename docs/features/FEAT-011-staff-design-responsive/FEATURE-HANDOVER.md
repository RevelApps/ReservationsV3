# FEAT-011 — Handover specification

**Feature ID:** FEAT-011 — Staff design finished, and the whole app responsive
**Version:** 1.0 (2026-11-23)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Requested** by the product owner, 2026-11-23 |
| Handover status | **Not handed over** — only when the product owner says so |
| Implementation status | **Implemented on a local branch, pending review** (`feature/FEAT-011-staff-design-responsive`) |
| Previous handover | handover-002 |
| Open points | none |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | CMS navigation, branding, Staff palette (DR-113 to DR-115) | EXISTING | From `feature/B16-cms-navigation`; finished here. |
| 2 | Slide-overs, matrix default, phone field (DR-116) | EXISTING | Unchanged. |
| 3 | NL section name "Instellingen" | MODIFIED | Was "Beheer" on the Codex branch. |
| 4 | One-page section opens from the rail | MODIFIED | `apps/web/src/app/StaffLayout.tsx`. |
| 5 | Staff colours on avatar and account page | MODIFIED | `cms.css`, `account.css`. |
| 6 | Presentation checks in the e2e suite | MODIFIED | `scripts/run-suite.mjs`. |
| 7 | Responsive layer | NEW | `apps/web/src/styles/responsive.css`, loaded last by the staff and public entries. |
| 8 | Tables as labelled cards | NEW | `apps/web/src/ui/stackTable.ts` (ref helper: `data-label` from the header, explicit table roles); `className="tbl rowcards"` on nine working-list tables (named `stack` until DR-122). |
| 9 | Page menu as an overlay below 1280 px | MODIFIED | `compactNavigation` in `StaffLayout.tsx` (was 820 px). |
| 10 | iPad corrections (DR-122) | MODIFIED | `rowcards` class, list/matrix switch at every width, one stylesheet per entry (`entry-staff.css`, `entry-public.css`), date box, source column hidden from 821 to 900 px. |
| 11 | NL / EN in the top bar below 1280 px (DR-123) | MODIFIED | `responsive.css`, `staff-theme.css`. |
| 12 | Module rail 104 px on tablets (DR-124) | MODIFIED | `responsive.css`. |
| 13 | Touch scrolling on cards; day and to-be-assigned lists scroll (DR-125) | MODIFIED | `responsive.css`. |
| 14 | Group headings that fold on Tables & zones and Reservation phases; pencil for the zone editor (DR-126) | MODIFIED | `GroupHeading.tsx` (new), `ZonesPanel.tsx`, `PhasesPanel.tsx`, `settings.css`, `Icon.tsx`, locale files. |
| 15 | Zone bars of the time matrix fold (DR-127) | MODIFIED | `TimeMatrix.tsx`, `ReservationsPage.tsx`, `GroupHeading.tsx` (now in `src/ui`), `reservations.css`. |
| 16 | Phone: compact reservation cards, day header in four lines, red line under the chosen module (DR-129) | MODIFIED | `ReservationList.tsx`, `ReservationsPage.tsx`, `PredictionHints.tsx`, `format.ts`, `reservations.css`, `responsive.css`. |
| 17 | The day opens as the list on a phone (DR-130) | MODIFIED | `ReservationsPage.tsx`, `useMedia.ts` (new in `src/ui`), `Paperclip.tsx`. |
| 18 | The registration form fits the height of a desktop or tablet screen (DR-131) | MODIFIED | `SignUpPage.tsx`, `AuthLayout.tsx`, `login.css`. |
| 19 | Backend, contracts, database, jobs | UNCHANGED | — |

## 2. Tests

- `apps/web/src/ui/stackTable.test.ts` — labels, column spans, new rows, a
  header language change, roles.
- `apps/web/browser-checks/staff-theme.spec.ts` — at 320 and 390 px: list rows
  are labelled cards, the labels are not read twice, quick actions reachable,
  the menu bar fits, nothing sticks out, waitlist fits; at 768 and 1024 px: the
  page menu starts closed and opens over the screen without narrowing it.
- The same file, at six iPad sizes (744, 810, 834, 1032, 1133 and 1180 px wide):
  column headers above their columns, the list fills its card, the whole date,
  the shell at screen height, the Staff text colour, the view switch and an
  uncut reservation panel; at 320 and 390 px the view switch. They run on the
  built app; `UI_CHECK_SERVER=dev` runs them on the dev server (DR-122).
- Existing checks updated for the review fixes ("Instellingen", Reports as a link).
- A local audit of about 48 screens at seven widths with the demo data found
  no sideways page scroll and no clipped content (the tool and its demo
  credentials stay outside the repository).
