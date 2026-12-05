# FEAT-017 — Handover specification

**Feature ID:** FEAT-017 — Phone version of the staff workspace
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | **Implemented, pending review** on `feature/FEAT-017-phone-version` (2026-12-05), together with FEAT-014 items 4–5 (Today) and behaviour 7 (Messages). Details the handover leaves open follow the applied interpretations DR-154 and DR-155; real-iPhone checks (AC-2, AC-3; DR-134) are manual and not done |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Phone scope: Today, Bookings, Messages, Reports | MODIFIED | was every module (DR-142) |
| 2 | Top navigation in a browser, bottom tab bar installed | MODIFIED | was the bottom bar (DR-129) |
| 3 | Bookings: day strip, Calendar/Tables | NEW |  |
| 4 | Landscape message | NEW | replaces DR-130 landscape list |
| 5 | Manifest and standalone detection | NEW |  |

## 2. Implementation (2026-12-05)

| # | Where |
|---|---|
| 1 | `StaffLayout.tsx`: at phone size (`usePhoneLayout`, `apps/web/src/lib/layout/layout-mode.ts`: ≤ 560 px, or a phone held sideways) four destinations — Today, Bookings, Messages (`guest.read`), Reports; another address opens Today; Today `GET …/today` (`today.service.ts`, `TodayPage.tsx`); Messages `GET/POST …/messages…` (`apps/api/src/modules/messages/`, `MessagesPage.tsx`; migration `db/migrations/20261231090000_guest_messages.sql`, reversible; inbound SMS stored by `messaging-webhook.service.ts`; replies sent by `NotificationSender` as `staff_reply`) |
| 2 | `.phone-nav` under the top bar in a browser; `:root[data-standalone]` (display-mode standalone or `navigator.standalone`) moves it to the bottom with the safe-area insets (`apps/web/src/styles/phone.css`) |
| 3 | `PhoneBookings.tsx` (via `BookingsRoute.tsx`): date row with +, day strip `GET …/day-strip` (`TodayService.strip`), Calendar / Tables; the header scrolls away inside `#main` under the navigation; the reservation opens in the full-screen panel over the list, so the scroll position stays |
| 4 | `.upright` message (touch screen held sideways); the screen underneath stays mounted |
| 5 | `apps/web/public/manifest.webmanifest`, placeholder icons (DR-154 i), `index.html` (`viewport-fit=cover`, apple meta tags) |

| AC | Test |
|---|---|
| AC-1 | `apps/web/e2e/phone.e2e.ts` (320, 360, 390, 430 px: four destinations, targets ≥ 44 px, no sideways scroll, Settings opens Today); `phone.test.tsx` |
| AC-2 | manual on real iPhones (Safari, Chrome) — **not done** (DR-134) |
| AC-3 | manual installed to the home screen — **not done**; `phone.test.tsx` checks the standalone mark |
| AC-4 | `phone.e2e.ts` (scrolled, the header is under the navigation and the last row fully in view) |
| AC-5 | `phone.test.tsx`, `phone.e2e.ts` (same reservations in Calendar and Tables) |
| AC-6 | `phone.e2e.ts` (sideways the upright message; upright again the same screen and view) |
| FEAT-014 AC-6 (reply) | `apps/api/test/messages/messages.integration.test.ts` (in the conversation and sent through the outbound queue), `messages.test.tsx`, `phone.e2e.ts` (through the signed provider webhook) |

