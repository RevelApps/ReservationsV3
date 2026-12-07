# FEAT-022 — Handover specification

**Feature ID:** FEAT-022 — Confirmation e-mail designed independently of the widget
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | implemented, pending review (`feature/FEAT-022-confirmation-email`, 2026-12-05); AC-5 manual check open |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Confirmation e-mail layout | MODIFIED | `notifications/render.ts`: logo, colours, buttons, promotion card |
| 2 | Own e-mail logo settings | NEW | part of the widget design, target "e-mail" |
| 3 | Change and Cancel buttons always present | NEW | rendered by the layout, outside editable text |
| 4 | Guest change flow | NEW | manage page change section through the one engine (DR-147) |
| 5 | One manage token per message | UNCHANGED | DR-74 (b) |

## 2. Implementation (2026-12-05)

| # | Item | Where | Status |
|---|---|---|---|
| 1 | Confirmation e-mail layout | `packages/backend/src/notifications/render.ts` (`EmailLayout`), `email-design.ts` (`emailLayout`, `publishedEmailDesign`), `sender.ts` | implemented; DR-159 (a), (b) |
| 2 | Own e-mail logo settings | `design.email` in `widget-design.ts`; `WidgetEmailTab.tsx`; target switch in `WidgetPanel.tsx`; preview `WidgetEmailPreview.tsx` (server-rendered page) | implemented |
| 3 | Change and Cancel always present | rendered by the layout for confirmation, request confirmed, change and reminder (`MESSAGES_WITH_ACTIONS`) | implemented; DR-159 (c) |
| 4 | Guest change flow | `ReservationsService.guestChange` (the staff change path, online rules, engine-chosen table), `PublicBookingService.manageChange/manageDay/manageMonth`, `ManageChange.tsx` | implemented; DR-159 (e)–(g) |
| 5 | One manage token per message | both buttons use the message's link with `#change` / `#cancel` | unchanged (DR-74 b) |

| AC | Evidence |
|---|---|
| AC-1 | `widget-editor.test.tsx` (the e-mail logo height is saved apart from the widget's); `e2e/confirmation-email.e2e.ts` (both heights after a reload) |
| AC-2 | `notifications.integration.test.ts` (buttons before any design and after Publish, links of this message, Cancel red); `e2e/confirmation-email.e2e.ts` (mail catcher: both links, the Change link opens the change section and the change works; the Cancel link reaches the cancel button) |
| AC-3 | `email-design.test.ts`, `notifications.integration.test.ts` (an English guest without an English heading gets the standard English heading) |
| AC-4 | `email-design.test.ts`, `notifications.integration.test.ts` (no card without an address; card with a complete one) |
| AC-5 | **open**: the manual check in Gmail web, Apple Mail and Outlook web is recorded in the pull request by the product owner |
| Item 4 | `manage-change.integration.test.ts` (engine check, new table, audit, change e-mail, idempotency, online rules, refusals, window, token expiry); `manage-change.test.tsx`; `e2e/confirmation-email.e2e.ts` |
