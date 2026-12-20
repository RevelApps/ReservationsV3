# OS-002 — Book in de guestit. one-navigatie

Branch `feature/guestit-one-shell`, built on top of `feature/guestit-one-brand` (f8bba602). Nothing has been pushed or
merged. Merging happens only after the go-live of 22-12, through Slobodan.

## What changes

- The staff shell (`apps/web/src/app/StaffLayout.tsx`) now uses `GuestitShell` from guestit-one 1.3.0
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

## Deviations from Alex' design (20-12-2026), with reason

- **Colours.** The design's values (#2860DE, #121318, #ED7973) are not used. We use the approved tokens instead (action
  blue #295FE3, graphite #0E1118, coral #FF5B52) and the existing dark style `bediening`. No new colour was added.
- **Beheer › Algemeen** (an overview with a search across all settings) is not built yet. Help already searches every
  settings page. The overview page is a new screen and follows in its own step.
- **The day view and the guest list** (§ 8: one toolbar, arrival row, status colours, list status) are not part of this
  step. That is Book product work on the most important screen. BOOK-A does it after go-live, together with the
  day-button fix.
- **Clicking a group no longer opens its first page.** It opens the sub-menu (design: "zodat de gebruiker bewust
  kiest").
- **Phone.** The design falls apart at 390 px. On a phone, Teams' floating bottom bar is used, plus the menu over the
  whole screen.

## Rollback

`git revert` of the commits on this branch, or simply not merging the branch. There is no database or server change.
