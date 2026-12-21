# OS-002 — Book in the guestit. one navigation

Branch `feature/guestit-one-shell`, built on top of `feature/guestit-one-brand` (f8bba602). The day-view toolbar
(OS-002 § 8.2) follows on `feature/guestit-one-toolbar`, built on top of this branch. Merging into the main line is done
by the maintainer, after the go-live of 22-12.

## What changes

- The staff shell (`apps/web/src/app/StaffLayout.tsx`) now uses `GuestitShell` from the guestit-one package
  (`apps/web/vendor/guestit-one/react/GuestitShell.tsx`, `shell.css`).
- Book's menu is created in `apps/web/src/app/book-menu.ts`. It reads the existing `useWorkspaceNavigation` and makes no
  routing or permission decisions of its own: a page that is missing there (no right) is missing here too. The Help
  search (`NavigationSearch`) still uses the same groups.
- Book's own styling inside the shell lives in `apps/web/src/styles/g1-shell.css`. The old `cms-*` rules are no longer
  used by the staff shell; they are removed in a separate commit after the review.
- Panel choice and favourites are stored per user and organisation in `localStorage`
  (`guestit-one.shell.v1.book.<org>.<user>`). Only menu ids are stored, never guest data. This is temporary until a
  central preferences service exists.

## Route mapping (nothing disappears)

The menu names are the Dutch interface labels as staff see them.

| Old place in the rail | Route | New place | Right (unchanged) |
|---|---|---|---|
| Vandaag | `today` | **Vandaag** | — |
| Boekingen | `reservations` | **Planning** › Boekingen | — |
| Toewijzen (with count) | `assign` | **Planning** › Toewijzen (count) | — |
| Tafels | `floor` | **Planning** › Tafels | — |
| Wachtlijst (with count) | `waitlist` | **Planning** › Wachtlijst (count) | — |
| Gasten | `guests` | **Gasten** › Gastenbestand | `guest.read` |
| Berichten (unread) | `messages` | **Gasten** › Berichten (unread on the group and the bell) | `guest.read` |
| Cadeaubonnen | `gift-cards` | **Gasten** › Cadeaubonnen | `giftcard.read` |
| Marketing | `marketing` | **Gasten** › Marketing | `marketing.read` |
| Rapportage | `reports` or `reports/log` | **Inzichten** › Rapportage | `report.read` / `audit.activity_read` |
| Hoofdkantoor (user menu) | `hq`, `hq/locations`, `hq/reports`, `hq/siblings` | **Inzichten** › heading Hoofdkantoor, and still in the user menu | `hqCan(...)` |
| Beheer (all groups) | `settings/:section` | **Beheer** (at the bottom), with the existing group headings: Restaurant, Tafels & capaciteit, Gast & reservering, Communicatie, Organisatie, Verbindingen, Gegevens, Aan de slag | per section, as in `sections.ts` |
| Mijn account | `account` | User menu (unchanged) | — |
| Control, Teams (bottom of the rail) | external | **App chooser** in the top bar (only links that are configured) | — |
| Locatie (top bar) | `/l/:id/reservations` | **Location chooser** in the top bar | membership (server) |
| Help with page search | — | Help in the top bar (same search) | — |
| Bell | `messages` | Bell in the top bar | — |
| Phone: Vandaag, Boekingen, Berichten, Rapportage | as before | Bottom bar plus the menu over the screen, with the same four places | unchanged (FEAT-017) |

Deep links and back/forward keep working: the routes have not changed, and the shell derives the active group from the
path (the longest route wins).

## Deviations from the product owner's design (20-12-2026), with reason

- **Colours.** The design's values (#2860DE, #121318, #ED7973) are not used. We use the approved tokens instead (action
  blue #295FE3, graphite #0E1118, coral #FF5B52) and the existing dark style `bediening`. No new colour was added.
- **Beheer › Algemeen** (an overview with a search across all settings) is not built yet. Help already searches every
  settings page. The overview page is a new screen and follows in its own step.
- **The day view and the guest list** (§ 8) are not part of this branch. The day view's one compact toolbar (§ 8.2) is
  on `feature/guestit-one-toolbar`; the arrival row, status colours and list status follow after go-live.
- **Clicking a group no longer opens its first page.** It opens the sub-menu, so that the user chooses deliberately (as
  the design asks).
- **Phone.** The design falls apart at 390 px. On a phone, Teams' floating bottom bar is used, plus the menu over the
  whole screen.

## Nothing jumps (product owner, 20-12-2026)

A control never moves because a label next to it changes. Date labels reserve the width of their widest possible text in
the active language (`apps/web/src/ui/useStableWidth.ts`); `apps/web/e2e/no-jump.e2e.ts` steps through days, weeks and
months in four languages at 1440, 1133 and 390 px and fails on any shift of more than 1 px. (The hook and the test are on
`feature/guestit-one-toolbar`.)

## Merge notes

- `apps/web/vendor/guestit-one` is guestit-one **1.4.11** (commit `84d3c0d`, on the package's main and
  `feature/guestit-shell`, GitHub RevelApps/guestit-one), vendored with `scripts/vendor.mjs`;
  `node apps/web/vendor/guestit-one/check.mjs` must say "in orde (pakket 1.4.11)". The vendored copy is self-contained.
  Later package versions (1.4.12 phone chooser padding, 1.4.13 scroll-padding above the tab bar) follow after the
  go-live as their own change.
- Pushed 21-12-2026 after the Codex reviews: brand `d6010626`, shell `eca2cb85`, toolbar `842c0b61`.

### Known test debt (accepted 21-12-2026 by the guestit.book lead, for after the go-live)

Measured on the toolbar tip and on `740360c6` / `3ef4d461` (the branch before that night's fixes): each fails the same
way there, so none of it comes from these branches. Never switched off and no test removed; each needs its own fix.

1. `browser-checks/staff-theme.spec.ts` (not in CI): 38 of 47 fail on the tip, 47 of 47 on `3ef4d461`; all 38 also
   fail on the base. Cause: the spec still expects the old `.cms-topbar`/`.cms-shell` and the bookings table
   (`getByRole('table', { name: 'Reserveringen' })`) at 320/390, which the OS-002 shell and PhoneBookings replaced.
   Fix: rewrite the spec on the new shell, screen by screen.
2. `e2e/workspace.e2e.ts:97` (AC-1, one toolbar): at 1280 px the Reservation button on Tables is 138 px wide at x 1110,
   on Bookings 137 px at x 1111. Fix: find the 1 px difference (sub-pixel width of the label or the bar's padding).
3. `e2e/screen-audit.e2e.ts:229` (booking and sign-in pages, 4 languages): at 1920 and 2560 px `/book` and `/login`
   "stop short of the right edge" (main leaves 420-800 px). Fix: decide with the product owner whether these pages
   stay a centred column (then the audit gets that exception, written down) or fill the width.

## Rollback

`git revert` of the commits on this branch, or simply not merging the branch. There is no database or server change.
