# FEAT-017 — Phone version of the staff workspace

> Handover-003 `FEAT-017`. Copied from `../../handover/handover-003/docs/features/FEAT-017-phone-version.md`; decisions on 2026-12-03 in the register (DR-132 to DR-147) override this text where they differ. The handover IDs FEAT-010, FEAT-011 and FEAT-012 inside the text mean FEAT-020, FEAT-021 and FEAT-022.


Status: specified 2026-12-03 · handover-003
Reference: open the demo at ≤ 560 px; screenshots `07`, `08`, `09`, `17`, `21`, `22`. Found and corrected on a real iPhone (Safari and Chrome) on 3 December.

## v2.0 decision update (2026-12-03)

Handed over in handover-003 and approved by the product owner on 2026-12-03 ("do everything as on this new handover"). These register decisions apply and override the text below where they differ: DR-142 (top navigation in a browser, landscape message), DR-134 (iPhone bottom reserve: measure on devices), DR-144, DR-145.

## Scope (decided by the product owner)
On a phone (viewport ≤ 560 px wide) the workspace offers only: **Today, Bookings (light), Messages, Reports**. Not offered: settings, guests, POS, waiting list management, filters, the time grid. Opening a deep link to a screen that is not offered leads to Today.

## Behaviour
1. **Navigation**: four destinations — Today, Bookings, Messages, Reports — plus a breadcrumb in the content.
   - In a **mobile browser** the navigation is **at the top, directly under the top bar**.
   - When the app runs **standalone** (added to the home screen / installed PWA) the navigation is a **tab bar at the bottom**.
   - Reason: Safari and Chrome on iPhone draw their own toolbar over the bottom of the page; a bottom tab bar was hidden there.
2. **Bookings**: previous day / date picker / next day, a **+** button to add a reservation, a horizontally scrolling strip with the next 14 days (day, date, number of reservations or "closed"), and a switch **Calendar / Tables**.
   - Calendar: the day's reservations grouped by time, with name, status, party size, table, attachment marker.
   - Tables: per zone each table with its reservations of that day and, for today, its current state.
3. **Scrolling on Bookings**: the whole page scrolls. When the user scrolls down, everything above the list (breadcrumb, date row, day strip, Calendar/Tables switch, totals) **scrolls out of view up to the navigation buttons**, so the list or the tables use the full screen. Scrolling up brings it back.
4. Tapping a reservation opens the reservation panel full-screen; saving and closing return to the same scroll position.
5. **Landscape on a phone is not supported**: a short message asks to hold the phone upright.
6. All touch targets ≥ 44 × 44 px; no horizontal page scroll; text ≥ 12 px.

## Rules for implementation (learned on the device)
- Never size the app shell with `100vh` on mobile. Use the dynamic viewport (`100dvh`) with a `visualViewport` fallback.
- Never place primary navigation or primary actions at the bottom edge of a mobile **browser** page without testing on real iPhones in Safari and Chrome. Headless tests have no browser toolbars and do not catch this.
- Respect `env(safe-area-inset-*)` in standalone mode.
- The prototype keeps 96 px free at the bottom in iPhone Safari (not in Chrome, not standalone). This value came from two screenshots; **measure on devices and decide** whether any reserve is needed (DR-25).

## Acceptance criteria
- AC-1 At 320, 360, 390 and 430 px: only the four destinations are reachable; no horizontal scroll; all targets ≥ 44 px.
- AC-2 In iPhone Safari and Chrome (real devices, current iOS) all four destinations are visible and tappable without scrolling; recorded with screenshots in the pull request.
- AC-3 Installed to the home screen, the tab bar is at the bottom and clear of the home indicator.
- AC-4 On Bookings, after scrolling down, the first visible content under the navigation is the list; the last row can be scrolled fully into view above any browser toolbar.
- AC-5 Calendar and Tables show the same reservations for the chosen day.
- AC-6 Rotating to landscape shows the upright message; rotating back restores the screen and state.
