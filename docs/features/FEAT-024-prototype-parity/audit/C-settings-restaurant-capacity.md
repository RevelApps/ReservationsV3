# Parity C: Settings, Restaurant and Tables & capacity

Target: reference demo v48 (`docs/handover/handover-003/reference-demo/reserveringen.html`).
Ours: `apps/web/src/features/settings/*` on `feature/FEAT-023-prototype-parity`.
Sources read: prototype `SETNAV` (l. 2769), `SCR.general`/`genEditor` (l. 10327–10600), `SCR.hours`/`svcEditor`/`closureEditor` (l. 8010–8180), `SCR.zones`/`seatIntro`/`zoneEditor`/`tableEditor`/`comboEditor` (l. 8229–8700), `SCR.rules`/`ruleEditor` (l. 8715–8840), `SCR.stay`/`stayInfo` (l. 16016–16180), `SCR.arrival`/`amIntro`/`amEditor` (l. 16188–16360), `SCR.avail`/`availInfo`/`excEditor` (l. 16400–16660), panel folding (l. 3490). Ours: `sections.ts`, `SettingsPage.tsx`, `GeneralPanel.tsx`, `HoursPanel.tsx`, `AvailabilityPanel.tsx`, `ZonesPanel.tsx`, `CapacityPanels.tsx`, contracts `settings/settings.ts`, `services/service.ts`, `floor/floor.ts`, `capacity/capacity.ts`, `apps/api/src/modules/floor/floor.controller.ts`.
Differences that only come from sample data (names, counts, times) are left out.

Gap types: **V** = visual only · **FE** = frontend behaviour (API/data already exist) · **BE** = needs backend + data (contract, migration, API, maybe engine) · **MS** = missing screen.
Size: S (hours) / M (1–3 days) / L (> 3 days).

> **Decision conflicts — read these first.** Several gaps are not oversights. The product owner decided them in the register, and copying the prototype exactly means reversing those decisions first:
> - **DR-116 (a)**: every settings editor opens as a **slide-over with a backdrop**, and there is no always-visible right pane. v48 has a **persistent right pane** (`modegrid` + `edwrap`) with an intro or explanation card when nothing is selected, and a **fold chevron** (`foldPanel`, "Paneel inklappen") that collapses the pane to a 40 px "Details" rail.
> - **DR-73 (a)**: these were deliberately **not built**: auto-confirm online, auto-assign table online, a separate counter interval, a default party size, the table-recommendations switch, an "automatic" max party derived from the floor, an extra note field, cuisine and price per person, opening or closing a whole weekday, zone width/length, the standing-table shape, the screensaver, recurring reservations.
> - **DR-73 (d1)**: the "Last seating / stop booking" control on Opening hours and the availability "cut-off" are not built. A service's end time is its last arrival. (In v48 all three controls write to `S.rules.leadMin`. That is the same value as "Minimum notice", shown under three labels. The `avail.cutoff` stepper is not used by the engine at all.)
> - **DR-73 (d2)**: services and exceptions are **archived, not deleted**. v48 has "Dienst verwijderen" / "Verwijderen" buttons.
> - **Save model**: v48 saves at once ("All changes saved" in each editor bar). Ours uses an explicit **Discard changes / Save** bar with version checks (CLAUDE.md § 7: every mutation idempotent and version-checked). Auto-save can be added on the frontend (debounced PUT with version), but it is a behaviour change on every screen.

---

## 0. Settings navigation (second-level menu)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Groups and order: **Restaurant** (Restaurantgegevens, Openingstijden, Boekbaarheid) · **Tafels & capaciteit** (Tafels & zones, Verblijfsduur, Aankomstbeheer, Reserveringsregels) · **Gast & reservering** (Gastkenmerken, Reserveringskenmerken, **Reserveringstypes, Reserveringsfases**, Aanbiedingen, Booking Experiences, Menu's) · **Communicatie** (Boekingswidget, Widgeteditor, E-mails, Reviews) · **Organisatie** (Medewerkers) · **Verbindingen** (Integraties, Meer uit Guestit) · **Aan de slag** (Instapstappen) | First two groups match exactly, in items and order. Guest group: ours puts **Phases before Types** (prototype: Types then Phases). Communication: ours has a **Message log** that the prototype does not have; no Widget editor or Reviews entry. Ours has the groups "Integrations" (Google, POS), "Data" (Import), "Team" (Staff) and "Organisation" (Head office), where the prototype has "Organisatie" (Staff), "Verbindingen" (Integrations, More from Guestit) and "Aan de slag" (Setup) | V (order and group labels); the other groups belong to other parity reports | S |
| English labels: "Guest tags", "Reservation tags" | "Guest attributes", "Reservation attributes" | V (locale) | S |
| The menu starts straight with the group label "RESTAURANT". There is no menu header | Ours has a "SETTINGS" header with a close ✕ and a "Back to reservations" link above the groups | V | S |
| Thin divider line between groups | No dividers, only spacing | V | S |
| Active item: neutral grey fill (`--selected`) with a red left bar | Pink/rose fill with a red left bar | V | S |
| "Settings" in the main rail shows a badge with the number of open setup steps (5) | No badge | FE (needs onboarding step count; see the setup report) | S |

---

## 1. General / Restaurant details (`general`)

The structure is completely different. v48 menu label "Restaurantgegevens" opens a screen titled **"Algemeen / General"**: a list of 9 *parts* on the left (columns Part | Currently set, each with a live summary), and the editor of the chosen part on the right (`genSel`, default `venue`). Ours is one long page with two stacked cards ("Restaurant details", then a "Service" card for waitlist, walk-ins and money).

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Screen title "General", sub "All settings that are not tied to one service or table." | Title "Restaurant details", sub "Details, waitlist, walk-ins and money." | V | S |
| Master–detail: a table of 9 parts (Restaurant details, Waiting list, Messages to guests, Bookings, Floor & time grid, Staff, Subscription, Onboarding steps, Data and privacy), each with a one-line description and a live **"Currently set"** summary (`genSummary`, e.g. "on · response time 15 min · text", "slots of 15 min · max automatic"). Clicking a row opens its editor. Other screens deep-link to a part (`S.genSel='book';go('general')`) | No list and no summaries. Two fixed cards | FE (layout plus summary strings) | M |
| **Venue part**: 1. Name and address (Name*, Address, Town; pill "Required") · 2. Contact (Phone, Email) · 3. Profile (**Cuisine**, **Price per person**) | Name*, Phone (with country picker, DR-116 c), Email, Address, **Postcode**, Town*, plus booking-page slug, time zone, **default language**, VAT/CoC, and an "externally owned" notice (B34). There are no numbered section headings, and fields are in a 2-column grid in a different order | V (sections, order); **BE** for Cuisine and Price per person (DR-73 a: not built) | S (V) / M (BE) |
| **Waiting list part**: Waitlist on/off · Standard quoted wait as a **select** (Do not mention / 15 / 30 / 45 / 60 min) · 2. Offer and response time: Response time **select** (5/10/15/30) · "Text message when a table is free" switch (€0.10/SMS) | Waitlist on/off, quoted minutes and answer minutes as **free number inputs**, walk-ins switch (in v48 walk-ins is under Reservation rules → Online booking). No SMS-on-free-table switch | V (selects vs number inputs); FE (move walk-ins); BE for waitlist SMS (SMS is off by decision B18) | S / M |
| **Messages part**: SMS confirmation switch · Reminder "from how many days ahead" select (1/2/3/7) · SMS reminder switch · 3. **What this costs**: messages per month, rate, estimated €/month, link "Edit texts" → E-mails | `smsEnabled`, `reminderEnabled`, `reminderMinDays` exist in the contract, but are edited on the **E-mails** screen, not here. No cost estimate | FE (show or link here); BE for SMS volume/cost data | M |
| **Bookings part**: 1. Time slots: **online interval** (15/30/60) and **counter interval** (5/15/30) · 2. Party size: max reservation size **Automatic / Set yourself**, then a stepper, or the hint "calculated at N guests, your largest combination" with a link to combinations · **Default number of persons** (empty/2/4) · 3. Special bookings: **Booking requests** switch, Recurring reservations, **Offer required**, **Extra comments field** | Only arrival slot minutes (Arrival screen), online max party (Bookability), group requests (Bookability) and `widgetAskNote` (Widget) exist. Counter interval, automatic max party, default party, recurring, offer required: none | **BE** (DR-73 a lists counter interval, default party, auto max, extra note, recurring); FE to regroup what exists | L |
| **Floor & time grid part**: Table recommendations switch · **Auto checkout** select (Off/15/30/60) · 2. Overbooking: master switch, then **a % input per zone (0–30)** showing "N seats · without a table up to M guests" · 3. Service screen: screensaver select (marked not built in v48) | Auto checkout is on **Length of stay** (seg buttons Off/15/30/60). Overbooking master switch is on **Reservation rules**. **No per-zone % UI**, although `PUT /zones/:zoneId/overbooking` (`UpdateZoneOverbookingRequest`, 0–30) exists in the API. Table recommendations and screensaver are not built (DR-73 a) | FE (per-zone % list: API exists); BE for recommendations switch | M |
| **Staff part**: list of staff with role pill and an "Open" link → Staff; button "Go to staff" | Staff has its own screen; no summary here | FE | S |
| **Subscription part**: Free plan pill, reservations this month, subscription €0, SMS cost; link "More from Guestit" | Nothing | MS / BE (no billing data) | M |
| **Onboarding steps part**: progress bar "0 of 5 completed", each step with Set up / View → its screen; link to "Get started" | Nothing on this screen (see the setup report) | FE if onboarding data exists, otherwise BE | M |
| **Data and privacy part**: Export everything (CSV: guests, reservations, reviews) · Retention period pill (24 months) · **Close account** (danger) | Nothing here. Retention exists as a server job (decision B9) but is not shown | BE (export endpoint, retention as a setting) | M–L |
| Editor bar "All changes saved" (auto-save), footer with the restaurant name | Save bar with Discard/Save; footer "never charged" note | Behaviour (see the save model note above) | M (global) |
| **No-show fee / deposit** are under Reservation rules → No-shows (v48), not on General | Ours shows them on General ("Money" section) | FE (move) | S |

---

## 2. Opening hours (`hours`)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Sub "When you are open determines what guests can choose online." plus a guide strip "A **service** is a block in which guests may arrive…" | Sub "7 services a week" (a count); no guide strip | V | S |
| Layout: left column of 3 cards (Services per day · Last seating · Closing days), right **persistent editor pane**, with the empty state "No service opened" and a "Closing day +" button | One table (weekdays + an "EXCEPTIONS" group row), an intro card *under* the table, the editor in a **slide-over** | V / decision DR-116 | M |
| "Services per day" card: day name, then service chips "Dinner · 17:30–22:00", with **"(+1)" when the service passes midnight**; a "+" chip; and a **"Close"/"Open" text button per day** that switches the whole day off while keeping its services. A closed day shows a "Closed" chip | Chips "**Dinner** 10:00–22:00" and a "+" button. No (+1) marker. A day without services shows "Closed". **No per-day Close/Open** (DR-73 a: not built; it could be faked by setting all services of the day `active:false`) | V (chip text, +1); FE or BE for the day toggle | S / M |
| "Last seating" card: stepper "Stop booking 60 min" (writes `leadMin`) | Not built (DR-73 d1) | decision | — |
| **"Closing days" card** (separate from exceptions): list of named closures with a date label; "+ Closing day" | Closures are exceptions of kind `close` in the same table (date + "Closed" + reason) | V / FE (separate card) | S |
| **Service editor**: title "Dinner · Tuesday", meta "Arrival between 17:30 and 22:00 (next day — passes midnight)". 1. The service (Name*, First arrival*, Last arrival*), with a link to reservation rules | Name, **weekday select** (v48 cannot move a service to another day), start/end `type=time`, Active switch, Archive switch, Save | V (sections, meta text) | S |
| Service editor **2. Who may book when**: per channel (Online; Counter & walk-in) a select **Follows service times / Own window within the service / Closed for this channel**, with from/to for "own" | **Missing in the UI.** The contract has `channels.online/counter` = `inherit / closed / own{from,to}`, and the save passes `current.channels` through unchanged | FE (API exists) | M |
| Service editor **3. Upper limit of this service**: select **Follows the general limit (N guests / now off) / Own number / Unlimited**, with a number for "own" | **Missing in the UI.** The contract has `capacity` = `inherit / unlimited / own{value}`, passed through unchanged | FE (API exists) | S |
| Service editor **4. Copy this service**: day chips → copies to another weekday | Missing | FE (`createService` per day) | S |
| Footer: Archive / Restore service, **Delete service**, status text | Archive switch; no delete (DR-73 d2) | decision | — |
| **Closing-day editor**: 1. When: **Description*** (name), From*, Until (empty = one day), **"Whole day closed" switch, otherwise "Closed from–to" (15-min selects)**, with live validation text (date missing, until before from, end before start) · 2. **Notice for guests**: "Show on booking widget" switch, **own text**, live preview "This is how the guest sees it" · 3. **Note** (team only) · Delete | Exception editor: kind seg (Close/Amend), date from/to, Online and Counter switches, reason, shifts for amend, archive switch, Save. **No name, no partial-day time slot, no widget notice or guest text, no team note** | **BE** (exception fields: name, time-of-day window, widget flag, guest text, note; the public widget must show the notice; the engine must treat a partial closure) | L |
| Prototype closures always block **both** channels | Ours lets you pick channels for a closure | (ours is richer; keep) | — |

---

## 3. Bookability (`avail`)

Completely different screen. v48: **exceptions list + availability calendar** on the left, **default settings / exception editor** in a persistent pane on the right. Ours: one card with 4 HQ-inheritable values and the group-requests switch. Our exceptions live on Opening hours.

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Header sub "2 exceptions · default cut-off 60 min"; primary button **"Exception +"** | Sub "When guests can book and cancel online."; no button | V / FE | S |
| **Exceptions card**: table Date (with "until …") · Kind pill (**Closed** caution / **Other times** signal) · Reason · **Applies to** (online + counter); "+ New"; empty state "No exceptions planned" | Exceptions are listed on Opening hours as date + kind + reason, without a "applies to" column or pills | FE (move/duplicate the list here) | M |
| **Availability calendar**: week view (Mon first) or 2 days; prev / **Today** / next; date range label; per day a column of the 10:00–23:30 axis with **green bookable blocks** per service, **grey closed gaps**, and exceptions overlaid as **yellow "Custom"** or **orange "Closed"** blocks (click opens the exception); today's column highlighted; legend | **Missing** | FE (services + exceptions are already loaded; `GET operational-day?businessDate=` returns per-day channel windows, which can feed it per date) | L |
| Default pane "Availability": 1. Fixed times: links "Reservation times — Adjust" and "Closing days — Adjust" → Hours; **Cut-off stepper** · 2. What you see in the calendar (+ link to Tables) · 3. Exceptions: "Close — Make", "Change times — Make" · footer "Applies to all zones" | Ours shows Minimum notice, Booking horizon, Largest party online (each with a "From head office" badge and "Choose own value"), Group requests, Cancel until. Cut-off is not built (DR-73 d1). In v48, minimum notice, horizon and cancellation are under **Reservation rules**, and max party is under General → Bookings | FE (regroup); our HQ-inheritance badges must stay (DR-72) | M |
| **Exception editor** (pane): title = date(s), meta = reason, pill Closed/Custom; **tabs "Close" / "Change times"**; 1. Channels* as **checkboxes** (Online, At the desk) with the error "Choose at least one channel" · 2. Period* (close: from and until) or **Date*** (amend: a **single day**) · 3. Services and times: **only the services that fall on the chosen date(s)** (`excDiensten`), shown as cards with the select *Take times from service / Different times on this day / Closed on this day* + from/to; error "At least one service must stay open" · 4. Reason (placeholder "e.g. staff outing") · footer **Delete**, "Existing reservations stay" | Our editor (slide-over on Hours): seg instead of tabs; channels as switches; date range for both kinds; the shifts list shows **every service of every weekday** ("Tue · Dinner"), not filtered by date; **no "at least one channel" or "at least one service open" checks on the client**; archive instead of delete | FE (filter by date, validation, layout); decision for delete | M |

---

## 4. Tables & zones (`zones`), with tabs and editors

v48 has **three tabs (Zones | Tables | Combinations)**, each a list on the left with its editor (or an intro) in the right pane. The primary button changes per tab ("Zone +", "Table +", "Combination +"). Ours has one table of zones as group headers with their tables folded under them, and the editors in slide-overs. **There is no combinations UI at all.**

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Title "Tables & Zones", sub "126 seats · 30 tables · **largest group 16 guests**" | Sub "4 zones · 18 tables · 72 seats" (no largest group) | V | S |
| Pivot tabs Zones / Tables / Combinations; the header button follows the tab | No tabs | FE | M |
| **Zones tab list**: columns (grip) · Zone · Tables "18 · 76 pl." · **Online switch inline** · Action (pencil = focus the name field, trash = remove). Grip: **pointer drag with drop indicator, plus arrow keys**, and a toast with Undo ("Restaurant is now at position 2 of 4") | Zone group-header rows with ▲▼ buttons and HTML5 drag, name with a fold chevron, pencil, "+ Table"; "Not online" pill instead of a switch; no seat total; no Undo toast on reorder | V / FE | M |
| **Zone editor**: pill "Bookable online / Internal only"; 1. The zone: Name*, **Width (cm), Length (cm)** (floor plan only) · 2. Availability: Online switch, **Booking priority select 10…1** · 3. Tables in this zone as **tiles** ("4 · 2–4") that open the table, button "To tables →" · inline remove confirmation (counts, relocation, Undo) · footer "Remove zone" | Name, Online switch, Remove zone with impact and Undo (FEAT-013, equivalent), Delete when empty, Save. **No priority select** (`priority` is in the contract, 0–1000, and passed through). No tiles. Width/length not built (DR-73 a) | FE (priority, tiles); BE width/length | S / M |
| **Tables tab list**: zone **filter chips** with counts; columns Name (+ "not recommended" pill) · **Type** · Min · Max · **Priority** · **Online switch inline** | Tables appear only folded under their zone: label, "min–max", attributes, "Not online" text. No type, no priority, no inline switch | FE | M |
| **Table editor**: title "Table 12", meta "Zone · Round table · 2–4 guests", pill Online/Internal · 1. Name*, **Type select** (Round / Rectangular / Square / **Standing**) · 2. Capacity: **min and max steppers**, error "Minimum is greater than maximum" · 3. Assignment: **Priority 10…1**, Online switch, "Do not recommend automatically" switch · 4. **In combinations**: list with Open, or the button "+ Combination with this table" · footer Delete table | Label, **zone select** (v48 cannot move a table between zones), min/max number inputs, Online, Excluded, **attributes chips** (window / wheelchair / quiet; not in v48), Archive, Delete, Save. **No shape select** (`shape` round/square/rectangle is in the contract), **no priority select** (in the contract), **no combinations section** | FE (shape, priority, steppers, combinations list); BE only for the "standing" shape (DR-73 a) | M |
| **Combinations tab list**: zone chips; columns Name · Tables (names) · Min · Max · Priority · Online switch; empty state "No combinations in X — without one, no group larger than N fits here" | **Missing** | FE (API exists: `GET/POST/PUT/DELETE /table-combinations`, `Combination` contract; not in `apps/web/src/lib/api/endpoints.ts`) | L |
| **Combination editor**: 1. Which tables*: Name*, **chosen table chips with ✕**, chips "+ T5 4" for the zone's other tables (not archived), hint "Together N seats" · 2. For how many guests: min/max steppers, warning "More than the N chairs" · 3. When it is used: Priority, Online, **Zone select** · validation "Choose at least two tables" · footer Delete (refused with a toast while reservations use it) | Missing | FE (API exists) | L (with the tab) |
| **Intro pane** (nothing selected): "How large groups can get a table", meta largest single table / with combinations · 1. The problem + "Now bookable up to N" · 2. Three layers, each with Open / "Now open" · 3. Booking priority explained · 4. What the guest sees (largest group online → General; requests pill) · button "View the time grid" | Intro card under the list: a short paragraph + an archive note | V / FE | S |

---

## 5. Length of stay (`stay`)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Sub "Default 1,5 h · 1 custom rule"; header button **"✓ Save"** | Sub "How long a table is taken."; Save bar inside the card | V | S |
| A **table of fixed rows for 1–14 guests**: Guests · Length of stay as a **min–max range** ("1:15 u – 1,5 u"; one value when equal) · Start–end · **Mon…Sun columns** (✓ for base rows) · Action (pencil = inline edit with two duration selects and ✕/✓; "+" = add a custom rule for that size). Note "Groups larger than 14 get the duration of row 14" | A "Per party" list that starts empty, "+ Add rule"; each rule = party-size number + **one minutes input** (max is silently set to ≥ min); trash. No range editing, no grid | FE (the contract has `partySizeRules[].minMinutes/maxMinutes`; prefilling 1–14 is a UI choice) | M |
| **Custom rules** as sub-rows "2 (custom)": min–max, **from–to time window**, **weekday toggles**, edit/save inline, delete with Undo; validation: no overlapping window for the same size, at least one day; only one custom rule per size | **Missing in the UI**, although the contract has `customRules[]` (partySize, weekdays, from, to, min, max) | FE (API exists) | M |
| **"▸ Change several party sizes at once"** bulk bar: from/to party size, duration from/to, "Update length of stay", with Undo and the note "existing reservations are not changed" | Missing | FE | S |
| Duration select options with labels "1:15 u", "1,5 u", "2 u" (`DUROPT`/`durLbl`) | Free minute number inputs | V | S |
| Explanation pane: How length of stay works (examples 2p→2 u…) · 1. What it is · 2. Min and max (max assigned, falls back to min) · 3. Custom times (4 steps + overlap warning) · 4. Related: **Turnover time stepper** (5-min steps) + link to "Spread per quarter" | Ours: Default stay, Turn time (number), **Auto checkout seg** (v48 has this under General → Floor). No explanation pane | V / FE | S |
| "Default 1,5 h" is only shown, not editable, in v48 | Ours lets you edit the default stay | (ours is richer; keep) | — |

---

## 6. Arrival management (`arrival`)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Sub "13 windows over 5 days" | Sub "How many guests may arrive at the same time." | V | S |
| Top card: **"Upper limit for the whole service"** switch + stepper (±10 guests) | Our equivalent `serviceCap` is on **Reservation rules** ("Maximum per service") | FE (move) | S |
| **Week grid**: 7 day columns; header "264 guests in 3 windows" / "no limit"; windows as cards "17:30 – 17:59 · 88 guests" (red "full" style when the day total is over the cap); "+ Window" per day (starts after the last window, 29 min long, same number of guests) | A flat list of rows (weekday select, from, to, max guests, trash) and "+ Add window" (always Friday 18:00–19:00, 20) | FE (same data: `arrivalWindows[]` weekday/from/to/maxGuests) | M |
| Warning strip "on Tuesday and Wednesday… your windows together exceed the upper limit of 260. The limit wins." | Missing | FE | S |
| **Window editor** (pane): title "17:30 – 17:59", meta "Tuesday · window 1 of 3", pill N guests · 1. What this window does (sentence) · 2. First/last arrival*, max guests stepper (±4); error "End time must be after start time" · 3. This day: the other windows with Open, plus the day total vs the cap · 4. **Copy** to other days (chips) · Delete window with Undo | Inline row editing only; no copy, no day total, no client time check | FE | M |
| Explanation pane: What it does · difference with the reservation rules (spread per quarter vs windows) · how to set it up (4 steps) · what the guest notices (+ link to widget) | Missing | V | S |
| v48 has no "slot" select or "max per slot" here (that is **Reservation rules → Spread: Arrivals per quarter**) | Ours has **Slot** (5/10/15/20/30/60) and **Maximum per slot** here | FE (move) | S |

---

## 7. Reservation rules (`rules`)

v48: master–detail with 3 parts (**Spread**, **Online booking**, **No-shows and cancelling**), each with a live "Currently set" summary. Ours: one card with Maximum per service, Allow overbooking, Hold.

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Sub "What is allowed, how long a table is occupied and what you do against no-shows." + guide strip "These rules together determine what a guest sees…" | Sub "Limits per service, overbooking and holds." | V | S |
| Parts list with summaries ("14 guests per quarter", "confirm automatically · table directly · from 60 min ahead", "deposit at risk · free cancellation until 24 h") | Missing | FE | M |
| **Spread**: 1. Arrivals per quarter* stepper ("Maximum number of guests", ±2) · 2. Related: Time slots → General, Overbooking → General, Arrival windows → Arrival, Length of stay → Stay (each "Set up") | Our `arrivalMaxPerSlot` plus `arrivalSlotMinutes` live on Arrival; no related links | FE (move + links) | S |
| **Online booking**: Confirm automatically · **Assign a table automatically** · Walk-ins switch · 2. Minimum notice stepper (±30), How far ahead stepper (±30 days) · 3. Related: largest group → General, waitlist → General | Walk-ins on General; min notice and horizon on Bookability (with HQ inheritance). **Auto-confirm and auto-assign are not built** (DR-73 a; the engine always confirms and assigns) | FE (regroup); **BE** for auto-confirm and auto-assign (engine changes) | L |
| **No-shows and cancelling**: 1. Deposit: **"Only at increased risk" switch** (risk model), "Always deposit from N guests" stepper, amount per guest stepper · 2. Free cancellation until N h, no-show fee per guest with the worked example "4 guests × €20 = €80" · 3. Payment provider (Mollie / Pay.nl / Adyen, "not linked" → Integrations) | Deposit from N plus per guest, and no-show fee, on General; cancel hours on Bookability. **No risk-based deposit, no payment-provider link** (decision B19: never charged in V1) | FE (regroup); BE for risk deposit and provider (out of V1 scope) | M / L |
| Footer button "Effect on the booking page" → widget; "Applies to all zones" | Footer note only | V | S |
| v48 has no "Hold" setting | Ours has **Hold (min)** | (ours: keep, or place under Spread) | — |

---

## Summary: biggest gaps

1. **Layout model (all 7 screens).** v48 uses a persistent right pane with intro/explanation cards and a fold rail, master–detail part lists with live "Currently set" summaries (General, Rules), and auto-save. Ours uses single cards, slide-overs (DR-116 a) and Save/Discard. The product owner has to reverse DR-116 (a) and choose a save model before the screens can match. This is the largest cross-cutting item (L).
2. **Settings are grouped differently.** The same stored values live on different screens: walk-ins, deposit and no-show fee (ours: General → v48: Rules); minimum notice, horizon, cancellation (ours: Bookability → v48: Rules); service cap (ours: Rules → v48: Arrival); slot and max per slot (ours: Arrival → v48: Rules → Spread); auto checkout (ours: Stay → v48: General → Floor). Mostly frontend moves (M), but HQ inheritance badges must stay.
3. **Missing UI where the API already exists:** **table combinations** (whole tab + editor; API complete) (L), the **per-zone overbooking %** (M), **service channel windows and service capacity** (M), **custom stay rules and min–max ranges** (M), zone and table **priority** and table **shape** (S).
4. **Bookability is a different screen:** the availability calendar (week/2-day, services + exception overlay) and the exceptions list with the exception editor belong here; ours shows HQ-inherited values. The calendar is FE-only but large (L).
5. **Closing days need backend:** a name, a partial-day time window, a widget notice with guest text and preview, and a team note on closures. This touches the engine and the public widget (L).
6. **Features DR-73 (a) chose not to build** (need a new feature handover per CLAUDE.md § 11): auto-confirm, auto-assign online, counter interval, default party, automatic max party, recommendations switch, recurring, offer required, cuisine/price, whole-day open/close, zone size, standing table, screensaver; plus risk-based deposit, payment provider, subscription, privacy export, and the waitlist/SMS cost blocks on General.
7. **Smaller FE work:** arrival week grid with copy and the over-cap warning; stay 1–14 grid with bulk edit; zone tab with inline online switches and drag Undo; Tables tab with zone chips; service copy to days; (+1) midnight marker; exception editor filtered by date with channel and service validation; nav order (Types before Phases), "Guest/Reservation tags" labels, no menu header, dividers.
