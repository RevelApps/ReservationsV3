# FEAT-021 — Handover specification

**Feature ID:** FEAT-021 — Booking widget editor with draft and publish
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | **Part (a) implemented, pending review** (2026-12-05) on `feature/FEAT-021-widget-editor` (DR-157): editor, draft, Publish, Restore, real preview, design fields without images, package description and price, required-field marking. Part (b) — images and embed code with allowed domains — not started |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Widget look settings (style, accent, headings, corners) | MODIFIED | become part of the design; `WidgetPanel.tsx` becomes the editor |
| 2 | Draft, publish, restore | NEW | `widget_design` |
| 3 | Real preview of the booking component | MODIFIED | preview mode of `PublicShell`/`BookingFlow`, never holds or books |
| 4 | Images (logo, banner, package photos) | NEW | `widget_asset`, public delivery of published scanned images (DR-146) |
| 5 | Package description, photo, price | NEW | columns on `reservation_type` |
| 6 | Embed code and allowed domains | NEW | per-location allowed-domain list replaces DR-108 (a) for listed domains |
| 7 | Required-field marking | MODIFIED | live revalidation in `DetailsForm.tsx` |

## 2. Implementation, part (a) (2026-12-05)

| # | Item | Where | Status |
|---|---|---|---|
| 1 | Look settings become part of the design | `WidgetPanel.tsx` (now the editor), `defaultWidgetDesign` | implemented; DR-157 (c), (d) |
| 2 | Draft, publish, restore | migration `20261231100000_widget_design.sql`, `modules/widget-design/`, `useWidgetDesign.ts` | implemented; DR-157 (h) |
| 3 | Real preview | `WidgetPreview.tsx`, `BookingFlow` `preview`, `PublicShell` `preview`; public styles answer their own width (container queries) | implemented; DR-157 (i) |
| 4 | Images | — | part (b) |
| 5 | Package description, price (photo in part (b)) | `design.packages.items` | implemented in the design, not as type columns; DR-157 (b) |
| 6 | Embed code and allowed domains | — | part (b) |
| 7 | Required-field marking | `DetailsForm.tsx` (live revalidation); editor colour and price fields | implemented; DR-157 (k) |

| AC | Evidence |
|---|---|
| AC-1 | `widget-editor.test.tsx` and `e2e/widget-editor.e2e.ts`: the preview changes on the click itself; the draft is saved a moment later and is still there after a reload |
| AC-2 | `widget-design.integration.test.ts` and `e2e/widget-editor.e2e.ts`: the booking page keeps its design until Publish and shows the new one after it |
| AC-3 | same files: Restore returns the draft to the published design |
| AC-4 | part (b) |
| AC-5 | `buttonTextColour` (white or black, whichever contrasts more: at least 4.58:1 for any colour); `public-booking.test.tsx`, `widget-editor.test.tsx` |
| AC-6 | `e2e/widget-editor.e2e.ts` at 1280 and 800 px: the editor body scrolls, the page and the preview do not move; no editor on a phone (screenshots with `E2E_SCREENSHOTS=1` in `test-results/feat-021/`) |
| AC-7 | part (b) |
| AC-8 | `widget-design.integration.test.ts` and `e2e/widget-editor.e2e.ts`: `widget.published` and `widget.restored` with the design before and after |

## 3. Implementation, part (b) (2026-12-05)

| # | Item | Where | Status |
|---|---|---|---|
| 4 | Images: logo, top photo (five variants, height, zoom, focus point), package photos | migration `20261231110000_widget_assets_embed.sql`, `widget-assets.service.ts`, `widget-asset-jobs.ts` (scan), `WidgetImageField.tsx`, `PublicShell.tsx`, `BookingFlow.tsx` | implemented; DR-158 (a)–(c) |
| 5 | Package photo and its position | `design.packages.items[].photo`, `packages.photo` | implemented |
| 6 | Embed code per placement, allowed domains | `WidgetEmbedTab.tsx`, `public/embed.js`, `widget-embed.service.ts`, `nginx.conf` + `embed-headers.conf`, `vite.config.ts` (preview) | implemented; DR-158 (e)–(g); nginx fallback fixed in DR-172 |
| — | Direct editing in the preview | `widget-images.tsx` (`edit`), `WidgetPanel.tsx` | implemented; DR-158 (d) |
| — | Floating-button label | `texts.floatingButton` | implemented |

| AC | Evidence |
|---|---|
| AC-4 | `widget-assets.integration.test.ts` (type, size, empty, damaged, limit, duplicate, scan, isolation); `widget-editor.test.tsx` (the message for a wrong type and a large file); `e2e/widget-embed.e2e.ts` (a fake PNG refused with a message; a real one scanned by the worker and shown in the preview; published images from the public route) |
| AC-7 | `e2e/widget-embed.e2e.ts`: the code of each placement, pasted into a page served under `restaurant.test`, loads the published widget (floating button with the published label, own button, inline with its height); a host not on the list cannot frame it; `/embed/<slug>` carries the list as `frame-ancestors`, `/book/<slug>` keeps `'none'` and `DENY` |
