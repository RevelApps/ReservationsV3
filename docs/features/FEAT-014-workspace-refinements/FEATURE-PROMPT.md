# FEAT-014 — Workspace refinements (planning toolbar, filters, panel, Today)

> Handover-003 `FEAT-014`. Copied from `../../handover/handover-003/docs/features/FEAT-014-workspace-refinements.md`; decisions on 2026-12-03 in the register (DR-132 to DR-147) override this text where they differ. The handover IDs FEAT-010, FEAT-011 and FEAT-012 inside the text mean FEAT-020, FEAT-021 and FEAT-022.


Status: specified 2026-12-03 · handover-003 · small changes to existing screens
Reference: Today, Bookings, Tables, reservation panel; screenshots `01`–`06`.

## v2.0 decision update (2026-12-03)

Handed over in handover-003 and approved by the product owner on 2026-12-03 ("do everything as on this new handover"). These register decisions apply and override the text below where they differ: DR-142 (counters leave the toolbar), DR-144 (Today screen built after the prototype), DR-145 (Guests and Messages screens in scope).

## Behaviour
For each item: first check whether the application already behaves this way; change it only where it differs.

1. **One toolbar** on Bookings and Tables: same buttons, same order, 44 px high, same place. The counters ("53 res · 211 guests") are removed from the toolbar.
2. **All filters in one Filters menu** under the filter button (status, zone, type, "no table yet", with invoice details, …). The separate row of reservation-type chips is removed so the grid moves up one row. The menu is a non-modal layer that closes on Escape and returns focus.
3. **Reservation panel**: the tabs General / Guest / History stay sticky at the top while the panel content scrolls underneath.
4. **Today**: the comparison under each figure is with **the same weekday last week** ("vs. last Thursday"), not with yesterday.
5. **Today**: the **Reservation** button is always to the **right of the date picker, never below it**, at every width and in every language. On a phone it shows only the plus icon (with an accessible name); the date label may truncate.
6. **Guests**: "New guest" creates a guest profile without a reservation.
7. **Messages**: staff can **reply** to a guest message from the conversation; the reply goes out over the channel the guest used (e-mail or text) according to the existing messaging rules.
8. **Lists in settings** scroll on every screen size (several settings lists could not be scrolled on screens wider than 1240 px in the prototype; verify the same class of bug does not exist).

## Acceptance criteria
- AC-1 Visual regression screenshots of Bookings and Tables show an identical toolbar position and size.
- AC-2 Every filter that existed before is reachable in the Filters menu; active filters are indicated on the button.
- AC-3 Panel tabs remain visible at any scroll position.
- AC-4 The comparison uses date − 7 days; with no data for that day the comparison line is hidden.
- AC-5 E2E check at 320, 393, 744, 1024, 1280 and 1920 px in all four languages: the Reservation button is on the same row as the date picker and inside the viewport.
- AC-6 A reply sent from Messages appears in the conversation and in the outbound queue.
