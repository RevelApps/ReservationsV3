# FEAT-021 — Booking widget editor with draft and publish

> **Repository ID FEAT-021** — handover-003 `FEAT-011`. Copied from `../../handover/handover-003/docs/features/FEAT-011-widget-editor.md`; decisions on 2026-12-03 in the register (DR-132 to DR-147) override this text where they differ. The handover IDs FEAT-010, FEAT-011 and FEAT-012 inside the text mean FEAT-020, FEAT-021 and FEAT-022.


Status: specified 2026-12-03 · handover-003 · the product owner calls this "possibly the most important part of settings"
Reference: Settings → Widget editor (Beheer → Widgeteditor); screenshots `10-widgeteditor-1440.png`, `23-widget-francais.png`.

## v2.0 decision update (2026-12-03)

Handed over in handover-003 and approved by the product owner on 2026-12-03 ("do everything as on this new handover"). These register decisions apply and override the text below where they differ: DR-146 (allowed-domain list per location; public delivery of published, scanned images), CHG-003 (`book.guestit.nl`).

## Behaviour
1. **Layout**: editor on the left, a large live preview on the right. From tablet width up they scroll independently; the preview is always visible.
2. **Tabs** in the editor: Layout, Branding, Texts. Layout choices are visual thumbnails, not drop-downs.
3. **Preview device switch**: mobile, tablet, desktop. The preview is the real widget component rendered with the draft design, fully clickable; nothing is booked or sent from it.
4. **Design fields** (per location):
   - layout: compact / photo cards / atmosphere banner;
   - top: logo, logo above photo, photo only, photo above logo, logo on the photo edge; banner height, zoom and position (x, y);
   - packages (reservation types shown to the guest): 1 or 2 columns; photo left / top / none; per package a photo, short description and optional price;
   - logo: height, background colour, header bar on/off, centred on/off;
   - colours: button, accent, page background, card, text, heading; button text white / black / automatic (by contrast);
   - corner radius, font family (sans, classic serif, modern serif, geometric);
   - texts: title, package question, times heading, button label, floating-button label;
   - placement: floating button, behind the site's own button, embedded in the page.
5. **Direct editing**: clicking a photo slot or the logo in the preview opens upload / replace / remove for that element; the logo also offers its background colour.
6. **Draft and publish**: every change is saved automatically as a draft ("Draft saved · not published yet"). Guests see the design only after **Publish**. "Restore" discards the draft and returns to the published version. The widget settings page shows the published version.
7. **Embed code** per placement, using the public domain `book.guestit.nl` (see CHG-003).
8. The guest form marks required fields with a red border until they are valid, plus a text message (colour is not the only signal).
9. No invented content: packages come from the location's active reservation types; photos are uploaded by the restaurant.

## Data
`widget_design(location_id, status draft|published, json design, updated_at, updated_by, published_at, published_by)` — one draft and one published row per location; images in the existing private file storage with public delivery for published assets only.

## Acceptance criteria
- AC-1 A change in the editor is visible in the preview within one frame and survives a reload as draft.
- AC-2 The public widget does not change until Publish; after Publish it shows the new design.
- AC-3 Restore returns the draft to the published design.
- AC-4 Clicking the top photo or logo in the preview lets the user upload a file; type and size limits follow the attachment rules of the existing spec; a rejected file gives a clear message.
- AC-5 Button text "automatic" picks white or black with a contrast ratio of at least 4.5:1.
- AC-6 Editor and preview scroll independently at ≥ 761 px; on a phone the editor is not offered (FEAT-017).
- AC-7 The embed snippet for each placement loads the published widget on a test page.
- AC-8 Publishing and restoring are written to the audit log.
