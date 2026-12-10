# Parity D — Settings: guest & reservation, communication

Prototype v48 (`docs/handover/handover-003/reference-demo/reserveringen.html`) compared with our app (`apps/web/src/features/settings`), English UI, 1440x900.
Screens: gtags, rtags, rtypes, phases, offers, bx, menus, widget, wed, emails.
Sources read: `SCR.gtags/rtags/phases` (l. 15402–15800), `SCR.rtypes` (11481), `SCR.bx` (12463), `SCR.offers` (15092), `SCR.menus` (15235), `SCR.widget` (9893), `SCR.wed` (9716), `SCR.emails` (9963); ours: `TagsPanel`, `PhasesPanel`, `ReservationTypesPanel`, `OffersPanel`, `BookingExperiencesPanel`, `WidgetPanel` (+ `WidgetEmbedTab`, `WidgetEmailTab`, `WidgetPreview`), `EmailsPanel`, `TemplatesCard`, contracts `settings/settings.ts`, `widget/widget-design.ts`, `experiences/experiences.ts`, `notifications/notifications.ts`.
Differences that come only from sample data (our location has 0 tags/types/offers/experiences) are ignored. For empty lists I compared against the code.

Gap types: **V** = visual only · **FE** = frontend behaviour · **BE** = needs backend + data (contract/API/DB) · **MS** = missing screen. Size: S/M/L.

---

## 0. Cross-cutting (applies to every screen in this group)

| Prototype | Our app | Gap | Size |
|---|---|---|---|
| **Two-pane layout** (`.modegrid`: list on the left, a fixed right panel `clamp(400px,38vw,600px)`). The panel shows an intro/explanation card or "No X opened" + an add button when nothing is selected, and the editor when a row is selected. It has a collapse button (`>`) and a footer hint ("Choose an item in the middle pane"). | Single column (`reservations.css` `.modegrid { grid-template-columns: minmax(0,1fr) }`, comment: "right-hand panel is a slide-over (DR-27)"). The intro card sits **below** the list at full width. The editor opens in a `SlideOver`. | V + FE (changes an approved UI decision, DR-27; needs product owner sign-off) | L (all list screens) |
| **Autosave**: edits apply right away, and the bar says "All changes saved" (or a red validation message). | Explicit **Save** button in every editor (draft, then save). The widget editor is the exception: it autosaves the draft. | FE (the API already does PUT with version; autosave needs debounce + conflict handling) | M |
| Whole row is clickable (`tr onclick`). | Only the name is a `btn-link` button. The rest of the row does nothing. | FE | S |
| Toggling a row switch shows a toast ("Lunch is on/off"). | No toast on toggle (generic mutation feedback only). | FE | S |
| `secguide` info banner under the header (gtags, offers, menus). | None. | V | S |
| Primary buttons are olive (`#7D7B57`), e.g. "Tag +", "Offer +". | Black primary buttons. | V (theme token; probably covered by the shell/theme group) | S |
| Terminology: **"Guest tags" / "Reservation tags" / "Tag"** (prototype `i18n/en.json`: Gastkenmerken→Guest tags). | "Guest attributes" / "Reservation attributes" / "Attribute". | V (locale strings) | S |
| Settings nav order: Guest tags, Reservation tags, **Reservation types, Reservation phases**, Offers, Booking Experiences, **Menus**. Communication: Booking widget, **Widget editor**, E-mails, Reviews. | Phases before Types. No Menus. No separate Widget editor entry (the widget entry *is* the editor). No Reviews. | V (+ MS for Menus/Reviews) | S |
| Intro cards are numbered sections (1., 2., 3., 4.) with `linkrow` rows and buttons that jump to related screens ("Guest tags", "Waiting list", "Rules", "Reports"…). Each has an action button in the bar ("View on a reservation", "To the booking widget"…) and a footer line. | Intro cards are shorter: one or three text paragraphs, mostly with no jump buttons and no footer. | FE (copy + links) | M |

---

## 1. Guest tags (`gtags`) — ours: `TagsPanel kind="guest"`

| Element / behaviour in prototype | Our app | Gap | Size |
|---|---|---|---|
| Header "Guest tags", sub "11 tags · 8 in use" (count of active ones). | "Guest attributes", sub "N attributes" (no "in use" count). | V | S |
| Banner: "A tag belongs to the guest, not to one reservation…". | Missing. | V | S |
| Table columns: **Tag** (coloured pill with dot), **Guests** (count), **Description** (ellipsis), **Active** (switch per row). | Columns: Name (plain text), Used. No colour, description or active switch. Product owner decision DR-111 (c): name only until the editors offer catalogue tags. | FE, blocked by DR-111 c (the API already stores colour, description, active) | M (L if guest/reservation editors must start using the catalogue) |
| Right pane with nothing selected: "No tag opened — Choose a tag to change the name, the colour and the explanation for your team" + "Tag +" button. | Intro card stacked under the list ("Guest attributes" twice: h1 and card h2), plus a rename note. | V | S |
| Editor §1 "Name and colour" (Required): name + 10 colour swatches + live preview "This is how it looks: [pill]". | Name only. | FE (DR-111 c) | S |
| Editor §2 "What your team must know": description textarea (shown as hover text on the tag). | Missing (hidden). | FE (DR-111 c) + hover text in guest views | M |
| Editor §3 "Usage": active switch ("Off: existing guests keep it, you can no longer assign it") + **list of guests with this tag** (name, visits, last visit, "Open" → guest). | Usage count only. No guest list. | BE (needs a "guests with tag X" query) + FE | M |
| Footer: "To guests" button, "Delete", "N× in use". Delete is refused when the tag is in use ("switch it off instead"). | Delete is refused when in use (our message says "rename"). No "To guests" button. | FE | S |
| Editor title meta "N guests with this tag" and an Active/Off pill. | "Used N times". No pill. | V | S |

## 2. Reservation tags (`rtags`) — ours: `TagsPanel kind="reservation"`

| Prototype | Our app | Gap | Size |
|---|---|---|---|
| Sub "12 tags · 11 in use". Columns: Tag pill, **Bookings (today)**, "What it points your team to", On switch. | Name + Used (all-time total). No colour, description or switch. | FE (DR-111 c) + BE for the "today" count | M |
| Intro pane "How tags work" (4 sections): 1 what they are for + "Belongs to the person?" → **Guest tags** button. 2 "How to set them up" (4 numbered steps). 3 "Where you see them" (reservation / time grid / reports, each with a View button). 4 Getting started. Bar button "View on a reservation". Footer "Tags apply per booking, not per guest". | One paragraph + rename note. | FE (copy + links) | S |
| Editor: §1 "What this tag says" (description + note "applies only to this booking"). §2 name + colour + description. §3 Usage: on switch + **today's bookings with this tag** (time, name, party, table, Open). | Name only. | FE (DR-111 c) + BE (list of today's reservations by tag; could reuse the reservation list filter) | M |

## 3. Reservation types (`rtypes`) — ours: `ReservationTypesPanel`

| Prototype | Our app | Gap | Size |
|---|---|---|---|
| Sub "5 types · 5 active · De Koncurrent" (location name). | "N types · N active" (no location name). | V | S |
| Columns: Type pill + **schedule summary under it** ("Mon to Fri until 19:30 · Sat and Sun until 20:00"), **Today** (count of live reservations on the open date; header follows the date: "Today"/"Tomorrow"/date), In the widget, Active. | Reorder arrows (extra, not in prototype), pill + summary (present), **Used = all-time usage** (not today's count), In the widget, On. | FE (drop the arrows or keep them as an extra) + BE (count per date) | S–M |
| Intro pane "How reservation types work" (meta "Managed centrally for <venue>"). 4 sections: what / in the widget (linkrow "Select reservation type" + **Set up** button) / not the same as tags or packages (**Tags**, **Offers** buttons) / **4. Where you see the counts** (per day → Reservations, per period → Reports). Footer hint. | 3 text-only sections, no buttons, no section 4. The "To the booking widget" button renders as an underlined link. | FE + V | S |
| Editor §1 Name + colour (Required), with a duplicate-name check as you type ("This name already exists"). | Present. Duplicate is checked by the server after Save (`nameTaken`). | FE (live check) | S |
| §2 Active (text changes with the widget question state). §3 Zones (chips with table counts). §4 Days and times (quick picks, per-day first/last, copy buttons, "N upcoming reservations fall outside; they stay"). | Present (FEAT-020). Check whether the "N upcoming outside" warning is shown: ours shows a generic "existing reservations stay" line, without a count. | BE (count of upcoming reservations outside the window) + FE | S |
| **§5 "On <date>"**: list of reservations with this type on the open day (time, name, party, table, status, Open; "and N more"). | Missing. | FE (reservation list filtered by type; check whether the filter exists) | M |
| Footer: Delete + "On N reservations — switch it off instead of deleting" / "Never used". | Delete + `usedNote`. | V | S |
| Toggling off the last active type while the widget asks for a type → toast "No type is on any more; the widget no longer asks the question." | Not seen. | FE | S |
| — | Extra in ours: per-language name translations (FEAT-019). Keep. | — | — |

## 4. Reservation phases (`phases`) — ours: `PhasesPanel`

| Prototype | Our app | Gap | Size |
|---|---|---|---|
| Sub "14 of the 14 phases in use". | "14 of 14 active". | V | S |
| Group rows "**Before seating**" / "At the table" (not foldable). | "Before arrival" / "At the table", **foldable** (extra). | V (label) | S |
| Phase tile shows **text labels** for some phases ("OK", "?", "VIP") instead of an icon (`txt`). | Icon only. The contract has no `txt` field. | BE (field) + FE | S |
| "**automatic**" pill next to phases Guestit sets itself (Confirmed, Not confirmed, Late). | No `auto` concept. Ours shows a "used N" pill instead. | BE (flag, and whether the system really sets them: Late = arrival margin, Confirmed) + FE | M |
| Seeded phase names in the UI language (Confirmed, No answer…). | Seeded names are Dutch even in English ("Bevestigd", "Geen gehoor"). The seed data is not localized. | BE (seed per locale or translations) | S |
| Meaning column: one line with ellipsis. | Meaning cells render narrow (~260px) with an underline/border, like inline inputs. Looks broken at 1440. | V (bug) | S |
| Intro pane "What phases do" (meta "14 phases active · visible on the time grid"). 4 sections: what for / **two moments with live counts per group** / what you gain (Waiting list, Kitchen screen, Rules buttons) / getting started. Bar button "View in the service". | 1 paragraph + guide note. | FE | S |
| Editor (`phaseInfo`): meta "Before seating · step 3 of 7". §1 meaning text (read-only) + "Guestit sets this phase itself" / "your team sets this with one tap". **§2 Where it appears** (Time grid / Reservation panel / Reports, each with a View button). §3 Adjust: name, 14-icon picker, In use switch, Moment select. Footer: automatic phases **cannot be deleted** ("Automatic phase" pill). | Name, **editable description** (extra; prototype has no description field), icon picker, stage, in use, Save/Delete. No "where it appears" section, no step position, no auto-protection. | FE (+BE for auto) | M |

## 5. Offers (`offers`) — ours: `OffersPanel`

| Prototype | Our app | Gap | Size |
|---|---|---|---|
| Sub is a tagline: "Fill your quiet hours without giving away your busy hours." Banner: "An offer appears on your booking page at the times it applies…". | Sub "N offers". No banner. | V | S |
| Columns: Offer (bold name + **description line**), When, **Month** (times chosen this month), **Active switch for every offer**. Archived offers are sorted to the bottom, greyed, with an "Archived" pill. | Name (+ HQ / Archived / Staff only pills), When, **Booked = upcoming/total**, and a switch only for HQ offers ("here"). Own offers show Yes/No text. No description line. No sorting. | FE (switch, description, sort) + BE (count per month) | M |
| Empty right pane "No offer opened" + button. | Intro card stacked under the list. | V | S |
| Editor bar: "All changes saved", archive icon button, close. Title meta = summary. Pill Active/Off/Archived. | Save button flow. Archive is a switch inside the form. | FE | S |
| "**Not yet in order.**" problems banner (`aanbodProblemen`) at the top of the editor. | Only field errors after Save. | FE | S |
| §2 When: day chips, arrival from/to, **min/max party steppers (−/+)**, run from/to dates, "Summary: …" hint. | Day chips, window switch + times, min/max inputs, period dates. No live summary line in the editor. | V/FE | S |
| §3 Channel: Active, Online bookable, **"Show in the widget" (global `showOffers` switch, here too)**. | Active, Online. `widgetShowOffers` only in the widget Questions tab. | FE | S |
| **§4 Usage**: booked this month / upcoming / total, each N×. | Only meta `usage` (upcoming/total). | FE + BE (month) | S |
| Footer: "View in the widget", then Archive (if used) or Delete (if never used), "N× linked". | Delete/Save + "booked offers are kept" note. No "View in the widget". | FE | S |
| — | Extra in ours: HQ offers (on/off per location, read-only note), translations. Keep. | — | — |

## 6. Booking Experiences (`bx`) — ours: `BookingExperiencesPanel`

| Prototype | Our app | Gap | Size |
|---|---|---|---|
| Header: sub "1 active · De Koncurrent". **"In the widget" switch in the header** next to "Experience +". When off: warning banner "Booking Experiences are off. The widget works as always; existing agreements stay." | Sub tagline. Master switch in its own card ("Booking Experiences on the booking page") under the header. No warning banner when off (the card text changes). Button reads "New experience". | V | S |
| Columns: Experience (name + **reward phrase**, e.g. "a free welcome drink per person"), When (days · window), Today "0 / 12" (∞ when no cap), Active switch. | Gift icon + name + status pill, When, Today used/cap, Published switch. No reward phrase. | V | S |
| Intro "How Booking Experiences work" (meta "A benefit for the guest, room for you"): 1 The idea, 2 Only what is really possible, 3 Manual or smart (+ warning when smart is not possible), **4 Not the same as a reservation type → Types button**. Bar "View in the widget". | 4 different sections (What the guest sees / Limits / Smart optimization / The agreement). No buttons, no smart-not-possible warning. | FE (copy) | S |
| Editor §1–§6 (general, validity incl. service chips + excluded dates, conditions, reward, mode, guest preview). | Present in substance (names, when, offered times, rules, reward, preview). | — | — |
| Reward kind **"Discount"** (FEAT-008: % on bill / € on bill / % on a product group) + with POS: "which products are free" (POS group/product). | `RewardKind` has no discount. No POS product mapping. | BE + FE | L |
| **§7 Results**: Shown / Chosen / Booked · given, + "To Reports". | Missing in the editor (the contract has shown/selected counts for reporting, `experiences.ts` ~l. 356). | FE | S–M |
| Footer: "On N reservations — pause instead of deleting" / "Never booked". | Pause/Publish buttons + usedNote. | V | S |

## 7. Menus (`menus`) — ours: **not present**

| Prototype | Our app | Gap | Size |
|---|---|---|---|
| Screen "Menus", sub "3 menus · 2 published", banner ("Guests who can read your menu beforehand book more often… booking page, Google and the confirmation email"). Table: reorder arrows, Name + description, File, Updated, Viewed, Status pill (Published/Hidden). | No screen, no route, no API. `sections.ts` says "Menus … arrive in later blocks (B27) and are not listed". | MS | L |
| Editor: §1 title + description (Required). §2 **PDF upload** (only .pdf, max 10 MB, drop zone, replace, view). §3 Publish switch (refused without a valid file and a name) + where it shows: booking page button, Google & portals, confirmation mail (→ E-mails), "viewed this month N×". Footer: view on booking page, delete. Archive icon. | — | BE (table, file storage + malware scan; the widget-asset pipeline could be reused, but it only accepts images today), booking-page button, e-mail link, view counter, Google feed + FE | L |

## 8. Booking widget (`widget`) — prototype overview screen; ours: `WidgetPanel` is the editor

The prototype has **two** screens: `widget` (overview) and `wed` (visual editor). Ours has one entry, "Booking widget", which opens the editor. The overview content is partly in our editor's Embed and Questions tabs.

| Prototype (overview) | Our app | Gap | Size |
|---|---|---|---|
| Header "Booking widget", sub "The only page of this system your guests get to see.", **Publish** button (check icon). | Sub "What guests see and fill in on the booking page". Publish sits in the editor bar. | V | S |
| Card "**Put the button on your site**": script snippet with Copy, slug pill `book.guestit.nl/<slug>`, "Copy link", "**Also put on Google →**" (to integrations). | Embed tab: placement, allowed domains (extra), code + Copy, link. No "Also put on Google" link. | FE (move or duplicate on an overview) | S |
| Card "**Design**": explanation + "**Change design**" button (→ editor), pills: Layout name, Logo placed / No logo yet, publish state (Published / Draft waiting / Not published yet), 4 colour swatches. | Missing (no overview). | MS (overview) | M |
| Card "**What you ask the guest**", with a **conversion cost per field** ("−2% rounding", "−1% rounding", "no effect", "−3% rounding"): Mobile, Occasion (hidden while a type is chosen), Select reservation type (lists active types), "Manage reservation types →", Allergy/preference, Newsletter consent. | Questions tab: phone, occasion, note, marketing, show offers, ask type. Has its own Save. No cost labels, no "manage types" link, no active type list. | FE | S |
| Card "**Steer without pushing**": "Name fuller times honestly" (nudge), "Show offers", "Booking Experiences" switch, buttons "Manage offers →", "Manage Booking Experiences →". | Nudge is hidden on purpose (DR-111 b). Show offers is in Questions. **No BX switch in the widget screen.** No manage buttons. | FE (BX switch + links); nudge blocked by DR-111 b | S |
| Right: "Live preview — click through it" with "**Again**" (resets the guest flow) and the URL under the device. | The preview is in the editor. Its banner reads "Preview — nothing is booked or sent." No reset, no URL. | FE | S |

## 9. Widget editor (`wed`) — ours: `WidgetPanel` (+ Embed/Email tabs)

| Prototype | Our app | Gap | Size |
|---|---|---|---|
| Page header: "**Widget editor**" + **restaurant selector** (own venue · city, plus "Example: <venue>" sample designs), sub "Adjust your design. See right away what your guest sees." Right: status text with check ("Draft saved · not published yet"), "**Open preview**" (full-width preview toggle), **Publish** (disabled when published = draft). | Header "Booking widget". Status, Restore and Publish are inside the left card bar. No sample selector. **No full preview mode.** | V + FE (full preview S; sample designs M and probably demo-only, so ask) | S/M |
| Left tabs: **3** segmented full-width buttons (Layout / Branding / Texts). | **5** underline tabs (Layout / Branding / Texts / Embed / Questions). At 1440, "Questions" is cut off at the card edge. | V (+ overflow bug) | S |
| Widget / Confirmation email switch sits in the **preview toolbar** (right), next to **labelled** device buttons (Mobile/Tablet/Desktop, pill style). Focusing an e-mail text field switches the preview to the mail automatically. The Logo card has its own "In the widget / In the confirmation mail" switch. | Target switch (Widget / Confirmation e-mail) on the left, above the tabs. Switching it replaces the whole left panel with the e-mail tab. Device buttons are icon-only. | V + FE | S |
| "Choose a layout": large SVG thumbnails with a check badge + a sentence describing the chosen layout. | Small grey rectangle thumbnails, no description. | V | S |
| **Top photo** card in the Layout tab: on/off switch ("Off: the widget starts with your logo or name"), upload/replace/remove, height **120–480 px**, crop preset (Top/Middle/Bottom/Own), collapsible "Zoom and move" (zoom 100–300, x, y) + "Reset crop", **logo position** seg (Above the photo / Below the photo / On the photo / On the edge). | In the Branding tab as "Top": variant select (5 variants, same idea), height **80–320**, zoom, x, y sliders. No crop presets, no reset, no collapse. | V + BE (height range in the contract) | S |
| "Photos with packages": thumbnails None/Left/Top + Placement "Stacked / 2 side by side". Per-package photo, description and price live in the **Texts** tab ("Packages" card). | "Packages" card in Layout: Columns 1/2, Photo Left/Top/None seg, per-package items in the same card. | V | S |
| "**More settings**" fold: Placement on website (3 option cards with icons), floating button text + **corner (bottom right / bottom left)**, code + copy; "**Start over**": "Back to published version" + "**Restore standard**". | Embed tab: placement (3), domains, code. **No floating-button corner.** "Restore" = back to published. **No "Restore standard".** | BE (corner field) + FE | S |
| Branding → Logo: upload, size **24–200 px** (also "name size" when there is no logo), "Standard size", logo background colour, bar behind logo, centred. | Logo: upload, height **24–96**, background, bar, centred. | BE (range) | S |
| Colours: Buttons, Accent, Background, Cards, Text, **Header bar** (`kop`). Contrast warnings for button text **and** for text on background (min 4.5:1). | Button, Accent, Page background, Card, Text, **Headings** (a different meaning from "header bar"). Contrast warning for button text only. | BE/FE (check intent of `heading` vs header bar) + FE (2nd contrast check) | S |
| Texts tab: **Name** + **line under it** (e.g. the city) are editable. Widget texts (title, above packages, above times, button, floating button). Packages card. **Confirmation mail: heading + intro text**. Action card (photo, title, text, button, URL). | Texts: title, package question, times heading, button, floating button (per language; extra). No venue name or sub-line override. E-mail tab: heading + promotion card. **No intro text** (it points to Settings → E-mails for the body). | BE (name/sub, mail intro fields) + FE | S–M |
| Preview note: "Live preview: tap a photo to upload one, or the logo for a logo and its background colour." | Clicking the logo or top photo focuses the field (FEAT-021). The note text differs. | V | S |
| Preview content is the prototype's own widget ("Reserveer je tafel", selects, package cards). | Our real booking page (stepper, calendar). | Out of scope here: belongs to the public booking page parity | — |
| — | Extra in ours: allowed-domains list, per-language texts, language buttons in the preview, virus scan states. Keep. | — | — |

## 10. E-mails (`emails`) — ours: `EmailsPanel` + `TemplatesCard`

| Prototype | Our app | Gap | Size |
|---|---|---|---|
| Header "Emails", sub "5 automatic messages · 2 own templates", button "**Template +**". | "E-mails", sub tagline. No add button. | V + FE | S |
| **List + editor layout.** Table columns: Message, When, Channel, On switch. Group "AUTOMATIC — GUESTIT SENDS THESE ITSELF": Confirmation, Reminder, Thanks & review, Waiting list — place free, **No-show** ("The morning after"). Group "OWN TEMPLATES — YOU SEND THEM YOURSELF": e.g. "Answer group request", "Pass on change". | A settings card with switches (reminder + min days ahead, cancellation, table-free e-mail, change e-mail, SMS, review link + review e-mail), then a separate "texts" card with a fixed message nav and NL/EN. No list, no channel column. | V + FE (restructure) | M |
| **Own (manual) templates**: create, name, archive, delete, on/off ("Off: can no longer be chosen at a reservation"), and staff pick one from a reservation or conversation. | Not present. Template keys are a fixed enum. | BE (template table, send-from-reservation/conversation endpoint) + FE (+ picker in reservation and messages) | L |
| **No-show e-mail** (automatic, "The morning after", default off). | Not present (no template key, no job). | BE (job + template) + FE | M |
| Editor §1 Subject (Required): template name + subject. | Subject (no editable name for system messages; fine for automatic ones). | — | — |
| Editor §2 Message: **rich-text editor** (B/I/U/S, lists, undo/redo, clear format, link, image, **</> HTML source view**), sanitized HTML. Token buttons {naam} {gasten} {datum} {tijd} {tafel} {experience} {annuleerlink} {reviewlink}. | **Plain-text** textarea with placeholder chips. The server renders the text into a fixed layout (DR-74 c, g, chosen on purpose). | BE + FE (would reverse DR-74 c/g; needs decision) | L |
| Editor §3 Sending: Moment + Channel (+ "SMS costs €0.10 per message"), each with "Adjust" (→ general messaging settings); Active switch. | Moment and channel are not shown per message. Switches are in the settings card. | FE | S |
| Footer: "**Test to myself**" (send a test to the venue's address), "Preview", "Last changed — by <name>". | Inline preview (words only). **No test send.** No "last changed by". | BE (test-send endpoint, audit name) + FE | M |
| Edit texts for every automatic message. | `TemplatesCard` `KEYS` lists only confirmation, request_received, request_confirmed, reminder, cancellation, waitlist_offer. **`change` and `review_request` exist in the contract (FEAT-019) but cannot be edited in the UI.** | FE (bug: add 2 keys) | S |
| — | Extra in ours: request received/confirmed texts, HQ-level texts with revert, SMS master switch, review link field. Keep. | — | — |

---

## Summary: biggest gaps

1. **Layout pattern (all list screens).** The prototype uses a list with a fixed right pane (intro or editor, autosave). Ours uses a full-width list, an intro stacked below it, and a SlideOver editor with a Save button. This is an approved choice (DR-27), so matching the prototype needs a product owner decision. It is the largest visual difference across the whole group (L).
2. **Menus screen is missing** (PDF menus: upload, publish to booking page, Google and confirmation mail, view counts). Needs backend, file storage and a screen (L).
3. **E-mails structure.** No own/manual templates, no rich-text/HTML editor (DR-74 chose plain text), no "Test to myself", no no-show e-mail, no per-message channel/moment list. Also a real bug: the `change` and `review_request` texts cannot be edited (S fix) (L overall).
4. **Widget overview vs editor.** The prototype's separate "Booking widget" overview is missing: design summary card, conversion-cost labels on questions, Booking Experiences switch and manage links, "Also on Google" link. In the editor, these are missing: full preview mode, Restore standard, floating-button corner, venue name/sub-line and mail intro texts, header-bar colour and second contrast check, wider logo/top-photo ranges. The tab bar also overflows (M).
5. **Tags catalogues** show the name only (DR-111 c). Colour, description, active switch, per-tag guest/booking lists and the 4-part intro are hidden or missing. Enabling them properly means the reservation and guest editors must use the catalogue (M–L).
6. **Phases**: no "automatic" concept, no text labels (OK/?/VIP), seeded names not translated (Dutch in the English UI), a broken-looking meaning column, and a much thinner intro and editor ("where it appears", step position, auto phases cannot be deleted) (M).
7. **Reservation types / Offers / BX** are functionally close. Missing: the per-day "Today" counts and the type's reservation list for the open day; own-offer row switches, month counts, the usage section and the problems banner; the BX results section and the **Discount reward + POS product mapping** (FEAT-008, needs backend, L).
8. **Terminology**: "attributes" vs the prototype's "tags", plus several header subtitles and button labels differ (S).
