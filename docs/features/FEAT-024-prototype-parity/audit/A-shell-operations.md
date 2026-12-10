# Parity audit A: app shell and operations screens

Prototype v48 (`docs/handover/handover-003/reference-demo/reserveringen.html`) compared with our app (`apps/web/src`, branch `feature/FEAT-023-prototype-parity`, 2026-12-09). Read only. I left out differences that come only from sample data (names, counts, empty or full grids, a 10:00 service compared with a 17:00 one).

Gap types: **V** = visual only · **FE** = frontend behaviour · **BE** = needs backend and data · **MS** = missing screen. Sizes: S < ½ day, M = 1–3 days, L = more than 3 days.

Prototype functions I read: `topHTML`, `navHTML`, `subnavHTML`, `go`, `canNav`/`NAVPERM`, `accountMenu`, `SCR.dash`, `dashBezetting`, `dashGrafieken`, `dashVgl`, `SCR.res`, `resFilterPop`, `filterExtra`, `periodeNav`, `weekOverzicht`, `maandOverzicht`, `matrix`, `blokKlasse`/`typeFel`, `wisselBalk`/`verplaatsRes`, `mxLaneClick`, `resEditor`, `voordelenSectie`, `qpHTML`, `walkinHTML`, `SCR.floor`, `SCR.assign`/`twPaneel`, `SCR.wait`/`waitEditor`, `SCR.pos`.

Our files I read: `app/StaffLayout.tsx`, `app/workspace-navigation.ts`, `app/NavigationSearch.tsx`, `features/today/TodayPage.tsx`, `features/reservations/{ReservationsPage,TimeMatrix,ReservationEditor,ReservationList}.tsx`, `features/assignments/{AssignPage,FloorPage,WalkInPanel}.tsx`, `features/waitlist/WaitlistPage.tsx`, `styles/theme-tokens.css`, `styles/reservations.css`, and the contracts `reporting/reports.ts` (TodayOverview) and `reservations/reservation.ts`.

> Context: FEAT-023 (the quick New reservation panel) is already specified and approved. Its backend part is in progress in the working tree, uncommitted: the contract fields `salutation`, `firstName` and `companyName`, plus the migration `db/migrations/20261231120000_guest_name_parts.sql`. The web part of FEAT-023 does not exist yet.

---

## 0. Cross-cutting (affects every screen in this group)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| **Accent colour is olive** `--signal:#7D7B57`: primary buttons ("Reservation +", "Add guest", "Save"), the active segment in segmented controls (Day/Week/Month, zone tabs), the active filter chips and the avatar circle are all olive. | The accent is near-black `--action-bg:#242222` (`styles/theme-tokens.css`, Staff palette, owner decision **DR-121**). | V, **owner decision needed** (contradicts DR-121) | S (token) |
| **Docked right detail pane** (`modegrid` + `edwrap`) on Assign, Tables, Waiting list (and Guests, Messages and other screens). It is always visible, and with nothing chosen it shows an empty state ("No reservation selected" / "No table opened" / "No guest opened", plus an action button). Its header says "Nothing selected" with a **fold chevron** that collapses it into a narrow "Details" rail with a dot when something is selected (`applyFold`, `foldPanel`). The footer says "Choose an item in the middle pane". | Details open as an overlay `SlideOver`, or the user is sent to Bookings (Floor). No empty pane and no fold rail. | FE | M (shared component, then 3 screens) |
| Opening a reservation from Bookings opens a slide-over with a light scrim (91). | Same (a `SlideOver light`). | — | — |
| The screen's header is a large h1 with a grey subtitle on Assign, Tables and Waiting list. Bookings shows no h1. | Assign and Waitlist match. Floor hides its h1 (`sr-only`). | V | S |

## 1. App shell

### 1a. Top bar

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Left: the "guestit. book" wordmark links to **Today** (`go('dash')`). | The wordmark links to `/reservations`. | FE | S |
| The **location name appears as plain text right after the wordmark** ("De Koncurrent Panningen ⌄"), with no pill or dot. When the restaurant is in its trial, a **trial badge pill** ("Trial · N days left", `accountBadge`) sits next to it. | The location switcher is a dark **pill with a dot on the right**, next to the avatar. The trial is shown as a `TrialBanner` inside the page, not in the top bar. | V (+ FE to move the trial badge) | S |
| The location switcher only toasts "One location active" when there is one location. | A real menu of locations (`menuitemradio`). Better than the prototype; keep it. | — (ours goes further) | — |
| No menu search in the top bar. | A **"Search the menu…" field** (`NavigationSearch`) in the middle of the top bar. | V/FE, **decision needed**: remove it or keep it as an extra | S |
| Right: a **Help** button with an icon and the label "Help" (in the prototype it only toasts). | None. | FE (needs a help target or URL) | S |
| A **notifications bell** with a red badge (count). Clicking it goes to Messages. | None. | FE (+ BE if the count must be more than the unread messages) | S–M |
| **User button**: avatar with olive initials, **name plus role** ("Marco de Vries / Owner") and a chevron. | An avatar circle with initials only. No name, no role. | V | S |
| User menu: "Manage staff" (→ Settings › Staff); the language choice NL/EN/DE/FR; the version line "Guestit Book v48 · 3 December 2026"; "Account · email"; **Active sessions**; Sign out. Also "Adapted tablet view" on tablets. | User menu: name plus email, My account, **Switch user (PIN)**, Touch layout, Language, Sign out. No "Manage staff", no "Active sessions", no version line. | FE (Active sessions may need an endpoint: check auth/sessions) | S–M |

### 1b. Side menu (rail)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| **Top-level items, in order:** Today · Bookings · **Assign** · **Tables** · **POS** (only when the Guestit POS integration is on) · **Waiting list** · Guests · Messages · Reports · **Settings**. | Today · Bookings (a group) · Guests · Messages · Reports · **Head office** · Settings · **My account**. Assign, Tables and Waiting list are pages inside the Bookings group. "Head office" and "My account" are not in the prototype. | FE (`workspace-navigation.ts`) and a decision on where HQ and My account go | M |
| **Badges** on the rail: Waiting list count, unread Messages, the number still to assign on Assign (`cnt.assign`), and the **Settings badge = open onboarding steps**. | Only Messages has a badge on the rail. The to-assign count shows only in the Bookings page menu. No badges for the waitlist or Settings. | FE (+ BE for onboarding steps if those are not exposed) | S–M |
| A **"GO TO" block at the bottom of the rail** with **Control** and **Teams** product links (icon plus label; the own product is left out). | None. | FE (needs production URLs and a decision) | S |
| The rail is about 96 px wide. The active item has a lighter tile and a coral left marker. | The rail is about 120 px wide. The active tile and marker are similar. | V | S |
| Every screen is permission-gated (`NAVPERM`). A blocked screen toasts "Your role has no access to this part". | Items are hidden by permission (`useCan`). Matches in effect. | — | — |

### 1c. Second-level menu

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| The second-level column (`subnav`) exists **only for Settings**, with its groups (Restaurant, Tables & capacity, …). The operations screens have none, so the content starts right after the rail. | **Bookings opens a second-level panel** ("BOOKINGS": Day planner / To be assigned / Floor overview / Waitlist) that takes about 230 px from every operations screen. Today, Guests, Messages and Reports have none. | FE (follows from 1b) | S once 1b is done |
| No breadcrumb or "page context" bar on desktop. A breadcrumb appears only on a phone. | A **`cms-page-context` bar** above the content, with a "Pages" toggle and the breadcrumb "Today" or "Bookings / Day planner" (visible on Today). | V/FE | S |
| Labels: "Still to assign", "Tables", "Waiting list". | "To be assigned", "Floor overview", "Waitlist", "Day planner". | V (locale strings) | S |

## 2. Today (prototype `dash` → our `today`)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Greeting "Good afternoon, Marco" plus "This is your overview for <date>". | Same. | — | — |
| Date control: ‹ · **[calendar icon] "Wednesday 9 December"** (no year), which is a **native date picker** (`<input type=date>` under the label) · ›. | ‹ · a static date box "Wednesday, 9 December 2026" (with the year, **no picker**) · ›. | FE | S |
| A **setup banner**: number circle "1", "You are almost there — N of the 5 steps open", "As long as the widget is not connected…", buttons **Get started** (→ Getting started screen) and **Later**. Shown while steps are open. | `GettingStarted`: a different design with 3 steps, shown only in the trial and only with `settings.modify`. | V + FE (+ BE for the 5-step model; the Getting started screen belongs to the Settings group) | M |
| **5 KPI tiles**: TODAY reservations · TODAY guests · OCCUPANCY · NO-SHOWS · **REVIEWS (4.3 average · 4 reviews)**. The label is an uppercase small label, the value large, the unit grey, and a coloured comparison line. | 4 tiles, without Reviews. The label "This day" is not uppercase. The comparison line exists (`compare`). | V + **BE** (reviews data) | S (V) + M (reviews) |
| The **Occupancy tile is a button**: "Tap for details" toggles a **details card** (`dashBezetting`) with: tables with a reservation N/M, tables occupied now, guests, reservations, without table; chips **Per type** and **Per service**; a grid **per table** with guests/seats and time·name per reservation (combination marked). | The tile is static (the first tile links to Bookings instead). No details card. | FE (the reservations and floor endpoints for the day exist) | M |
| The **"Occupancy through the day"** chart: a **dashed capacity line labelled "126 seats"**, **value labels above the bars**, the **peak bar highlighted in coral**, x-axis labels on the hour, a summary line "Peak at 19:30: 89 guests at the table, 71% of the 126 seats". | The chart exists (`OccupancyCard`, `todaybars`) with a peak sentence. I need to check visually that the dashed seats line, the value labels and the coral peak are there; our empty-day screenshot shows only "No reservations on this day yet". | V (verify) | S |
| **Six more chart cards** (`dashGrafieken`): Arrivals per hour (busiest hour), **Guests in the next 7 days** (busiest day), **Guests per type** (coloured bars with %), **Reservations per origin** (Website/Google/Phone/Walk-in), **Reservations per party size** (1–2/3–4/5–6/7+ with the average), **Reservations per status**. | None of these. | FE for 5 of them (derivable from the day's reservations list) + **BE or extra queries** for "next 7 days" (a range of days) | M–L |

## 3. Bookings (prototype `res` → our `reservations`)

### 3a. Toolbar

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| A period switch **Day · Week · Month** (olive active state). | **Day · Service**. There is no Week or Month. | FE + MS (see 3d) | — |
| "Whole day / Per service" is **inside the Filters popover** (section "View"), not in the toolbar. | The Day/Service switch is in the toolbar. | FE | S |
| Date navigation: ‹ · **[calendar icon] "today"** (a relative label: today/tomorrow/yesterday, otherwise a short date), which is a **native date picker** · ›. There is no separate Today button. | A separate **"Today" button** · ‹ · "Wed 9 Dec" (static, **no picker**) · ›. | FE | S |
| Zone tabs "All · Restaurant · Terrace · …", with an overflow fade when there are more than fit (`zonewrap.meer`). | The same zone tabs. They get clipped ("Re…") because the second-level panel eats the width. | V (solved by 1c) | S |
| Filter button (sliders icon) with a **dot** when a filter is active. Its popover has: View (Whole day/Per service), **Orientation (Horizontal/Vertical)**, Status chips **with counts** and "All", Visit chips, Zone chips, Assignment ("No table yet" with a count), Type chips (colour dots, counts), Invoice details ("With invoice details" with a count), and "Clear". | A Filters menu with zone, status, visit, type, unassigned and invoice. **No counts**, no "All" chips, no orientation choice, no view choice. | FE | S–M |
| Search is an **icon button that expands** into "Search guest or table" with a close ×. Escape closes it. | A **search field that is always visible** ("Search guest"). | V/FE | S |
| A Matrix/List toggle. | Same. | — | — |
| A **full-screen planning button** (expand/shrink icon, `zetPlanFocus`). It hides the rail and the top bar, Esc leaves it, and the choice is remembered. | None. | FE | S–M |
| A **"Walk-in" text button** (today only) and an olive **"Reservation +"**. | Walk-in shows as an icon-only button at this width, and "Reservation +" is black. | V | S |
| A **"N without table" pill** in the toolbar, left of the period switch. Clicking it switches to the list filtered on "no table". | The pill sits in a separate `dayinfo` row under the toolbar, together with `DayForecast`, which is not in the prototype. | V | S |
| Service view chips: "Dinner · 17:30–22:00", "Outside services · N", "Assign · N", "+1" for a service past midnight. | Same set (`dienstbar`). | — | — |

### 3b. Time matrix and block colours

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| **Blocks are filled in the reservation-type colour** (`typeFel`: saturated and dark, white or ink text by contrast). With no type the block is **slate `#4A5568`**, and a **walk-in is amber `#B7791F`**. A request is the type colour with **white diagonal stripes and a dashed border**. A no-show is pale red, cancelled is outline only. | Blocks use **pale status fills with borders** (`.mx-blk.bev #edede4`, `.arr` brand tint, `.aanv` amber 16%, `.walk`, `.no`, `.gean`). The type shows only as a thin band (`mx-type`). | V (CSS plus a colour helper) | M |
| On the block: pax, name (the salutation in the name, "Company (First Last)" for a company, via `mxNaam`), **the offer name in grey** after the name ("Three-course menu"), then a **note bubble icon** (`mx-opm`, from the reservation note or the guest note), the paperclip, a gift (BX), **one prominent tag icon** (⚠ allergy, 🎂 birthday, ♿, ★ VIP, € deposit, ▣ business), and **✓ when seated**. | Pax, name, paperclip, gift and lock only. No offer name, no note icon, no tag icon, no ✓. | V/FE (the data is in the reservation: offerId, note, tags) | S–M |
| A **turnaround (buffer) stripe** after each live block (`mx-buf`, hatched, title "Turnaround N min — table free at HH:MM"). | None. | FE (+ BE if the buffer is not exposed in the floor or day payload) | S–M |
| Zone header: "Restaurant **18 tables · 76 seats · 18 in use**" (the in-use count). | "Main ⌄ 2 tables · 10 seats". There is no "in use" count, and ours **adds fold chevrons** that the prototype does not have. | V | S |
| A service band row "Dinner · 17:30–22:00". Closed time is hatched. Past time is greyed. A now-line with the time. | Same (`mx-svc`, `mx-dicht`, `mx-weg`, `mx-now`). | — | — |
| **Clicking a time in the header** opens a new reservation at that time (`[data-tijd]`). | The header is not clickable. | FE (FEAT-023 item 1 covers it) | S |
| Clicking an empty lane opens a new reservation at that table and time. Clicking a closed slot does nothing. | Same (`actions.create`). | — | — |
| Drag a block to move it, drag its edge to resize. **The move toast has Undo**. Dropping onto an occupied table shows a **swap bar**: "T4 is occupied at 19:00 by X … Swapping puts A on T4 and B on T6" with [Swap tables] [Do not move] (`wisselBalk`/`wisselDoe`). | Move and resize exist. The toast says "Saved" **without Undo**. **No swap flow**: the server refuses the move. | FE (undo) + **BE** (an atomic swap of two assignments) | S + M |
| A **vertical matrix** (time downwards, tables as columns), automatic in portrait or chosen in the Filters popover (`matrixV`, `gb.mxrichting`). | Horizontal only. | FE | M–L |
| The **slot width follows the location's slot step** (`operatorSlotStep`). | Fixed 15 min (`SLOT_MINUTES = 15`). | FE (+ BE if the step is not exposed) | S |
| Our matrix shows **"Unassigned" lanes** for bookings without a table. | The prototype has no unassigned lanes; those bookings show in the list or via the "N without table" pill. | V/FE, decision (ours goes further) | S |
| **Legend:** ■ Colour = type · ✓ At the table · ▨ Request · ■ Walk-in (amber) · ▢ No-show · ▢ Cancelled · ▨ Turnaround · 💬 Note · "Drag a block to move it · drag the edge to change the duration." | **Legend:** Confirmed · Seated · Left · Requested · Walk-in · No-show · Cancelled (outline squares) plus the drag hint. | V | S |

### 3c. List view

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Columns: Time · Guest · Guests · Table · Source · Status · Quick. A row without a table shows "to place" plus the zone. Quick actions are ✓ Arrived / Seated / Free the table / No-show / Cancel. | The same columns and quick actions (`ReservationList`). | — | — |
| **Rows are tinted with the type colour** (`typeKlasse`/`typeStijl`). The guest cell shows the tag icon plus the type label and a note line underneath (`regelOnder`). | No type tint and no tag icon. The type and note line need checking. | V | S |
| Empty states: "Closed on <weekday>" / "No reservations found — Adjust your filter or search". | Similar (`res.empty.*`). | — | — |

### 3d. Week and Month (missing)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| **Week view** (`weekOverzicht`): 7 day cards Monday–Sunday. Each card has the weekday and date, a closure message, **guests (large)**, reservations, a **peak-occupancy bar** (red at 90% or more) and per-service lines "Dinner 12 · 40 g". Today is highlighted. Clicking a card opens that day. Navigation ‹ "7 Dec – 13 Dec" › with a date picker. | None. | **MS** + BE (a per-day summary over a range: count, guests, peak occupancy, per service, closures) | L |
| **Month view** (`maandOverzicht`): a Monday-first month grid with day number, guests, reservation count, occupancy bar, closed or exception text, and days outside the month muted. Navigation ‹ "December 2026" ›. | None. | **MS** + BE (same summary endpoint) | M (on top of the week view) |

### 3e. Open reservation (91) compared with our editor

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Top bar: "All changes saved", an **Archive icon**, Close. | "All changes saved / Not saved yet / Saving", Close. No Archive (in the prototype it only toasts). | V, decision | S |
| **Autosave**: every change saves immediately (`resSet`, text on blur). The footer is "**+ Add**" (a new reservation) plus "Last changed — <who>". | **Explicit Save / Discard** when there are changes. The footer shows "Updated at <time>". No "+ Add". | FE (PATCH with version per change, conflict handling) | M |
| Header chips: status, type, BX, visit (+ arrival time), phase, **up to 2 reservation tags as coloured tag pills**, phone. | Status, visit, lock/provisional, phase, offer, type, occasion, Google origin, phone, no-show fee. **No tag pills.** | V | S |
| Header actions: **Arrived / Seated / Table free / Put back**, a **"Message" button** (opens Messages), and a **More (…) menu**: **Resend confirmation**, **To waiting list**, No-show, Cancel, **Delete**. | The next visit step plus **Back**, a **phase select in the header**, and a More menu: Confirm, No-show, Cancel, Restore, Lock/Unlock. No Message button, no Resend confirmation, no To waiting list, no Delete. | FE (Message) + **BE** (resend, convert to waitlist, delete, which is destructive and needs a decision) | M |
| **Tabs: General · Guest · History.** | **Tabs: General · Messages · Why this table · History.** The guest fields are section 2 inside General. | FE | S–M |
| **Agreements and benefits** section (`voordelenSectie`): "No agreed discount, free product or other agreement" with [+ Add agreement]. The form has Free product / Discount / Other agreement, a product group, product, conditions, a **Used** registration and Delete. | Only the Booking Experience agreement (`RewardPanel`). **No manual agreements.** | **BE** + FE | L |
| 1. Reservation: Date · Time select **with − / + step buttons** · Persons stepper. | Date · Time select (no ±) · Party stepper. | FE | S |
| **Table as chips**: "Do not assign yet", then free tables or combinations with capacity and a **"Best match"** pill, a hint "**4 places free at 17:30**", a "Zone without table" select when no table is chosen, and a **"shorter stay fits" suggestion** with [Book shorter]. | **Table as a `<select>`** with optgroups (zone only / tables · seats · zone · best · excluded) and a hint. No free-count hint and no shorter-stay suggestion. | FE (+ BE for the shorter-stay suggestion if the availability API does not return it) | M |
| Length of stay select **with − / +** and the hint "Standard 2h for 4 guests". Package (arrangement) select with a validity hint ("not valid at this moment / archived / off"). | A duration select (minutes) and an offer select with a hint. No ±, no standard-duration hint, no validity hint. | FE | S |
| Booking status chips (Confirmed/Requested/Cancelled/No-show). **Visit chips** (Expected/Arrived/Seated/Done). **Phase chips** filtered to pre-arrival or seated, with a link to Reservation phases. | Status chips only when creating. Visit is changed through header buttons and phase through a header select. | FE | S |
| **Characteristics** as coloured tag pills from the configured reservation-tag list (toggle), with a link to Reservation characteristics. | **Tags as a free-text input** (comma separated). | FE (+ BE if the tags are not yet ids from the settings list) | M |
| Source chips: Website / Google / TheFork / Phone / Walk-in / Manual, plus the Google origin hint. | Source chips only when creating (Phone / Walk-in / Manual). | FE | S |
| 2. "Note for the team" textarea ("Shows on the table card and, with Guestit POS, on the kitchen screen"). Attachments. Invoice. | The note is in "Details". Attachments and invoice exist. | V | S |
| **Guest tab**: contact details (name, phone, e-mail), **guest characteristics** (coloured pills, read-only, link to the profile), **Guest history** (visits, spent €, no-shows ×, guest note, "Open guest profile"). | A Guest section with name, phone (country code), e-mail, language. **No guest characteristics, no history numbers, no profile link.** | FE (+ BE if the reservation read lacks the guest's visits, spend and no-shows) | M |
| History tab: a **reminder line** ("Reminder: 24 hours ahead by e-mail and SMS" or "No reminder: booked N days ahead, the threshold is M") plus the change log (time · action · old → new · who). | The audit history. **No reminder line.** | FE (+ BE for the reminder decision) | S–M |

### 3f. New reservation (90) compared with ours

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| A **floating, non-modal quick panel** at the top right (no scrim; the planner stays usable): × · [Walk-in | **Reservation**] · **Save**; a type picker coloured in the type colour ("No type"); date select ("Today · Thu 9 Dec", the next 28 days) and time select (service times only; times outside a type's window disabled); a Persons stepper; a live **status line** ("17:30–19:30 · table T4 (automatic)" / "no table free, assigning can be done later"); **Mr / Mrs / Fam. / Company** (Company adds a company name); **First name** and **Last name (required)** with an **existing-guest suggestion list** and a "Existing guest · N visits · tags · note" card; **Phone (required, at least 8 digits)**; E-mail; a collapsed **Advanced** section whose summary chip shows (table · automatic · note · 1 attachment · business invoice) and which holds a Table select (Automatic / tables / no table), Note, Add attachment, a **Business invoice** switch with fields, and "**Open all options**" to the full editor. Missing fields turn red and get the focus. | A **full-editor slide-over** ("New reservation", sections 1. Reservation with date input, time, guests, table select, length of stay, booking status, source; 2. Guest; 3. Details) with a footer Cancel / "Save as reservation". | FE + BE (name parts) — **all of this is FEAT-023**, approved and in progress (backend uncommitted, web not started) | L (FEAT-023) |

## 4. Assign (prototype `assign` → our `/assign`)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| Top-level rail item "Assign" with a count badge. Title "**Still to assign**"; the subtitle says "Reservations…". | A page in the Bookings group, "**To be assigned**"; the subtitle says "Bookings…". | V/FE (see 1b) | S |
| Chips: period (Today / Tomorrow / Next 7 days, plus "This service: <name> <date>" when coming from a service) · zone (All zones / …) · "Sort:" Arrival / Zone / Party size. | Same. | — | — |
| No suggestions card on this screen. | An extra **"Suggestions" card** (optimizer `RecommendationPanel`: "Better table choices… Dinner: No better table choice right now…") above the table. | V, decision (ours goes further; DR on the optimizer) | S |
| Table: ARRIVAL · GUEST (+ status under the name) · PERS. · ZONE · SUGGESTION. The **suggestion is a button labelled with the table name** ("T4") that assigns in one click with an undo toast; "nothing free" otherwise. | The same columns ("PARTY" instead of "PERS."). The quick button is labelled "**Best table**" with a seat icon instead of the table name. | V | S |
| A **docked right pane** (`twPaneel`) when a row is chosen: "Without table · <zone>" · name · meta; **1. Choose a table or combination** (chips across all zones with zone · capacity, combination); **2. Zone** select; footer [Open reservation] plus "Changes run through the same check as the time matrix". Empty state "No reservation selected — Choose a reservation to pick a table, combination or zone yourself, or put it on the suggestion with one click." | The same content (`AssignPanel`), but as an **overlay slide-over**, with no empty state. | FE (see section 0) | S once section 0 is done |
| A cap of 100 rows with a guide message. A "this service no longer exists" message. | `assign.capped` exists. I did not verify the vanished-service message. | — | — |

## 5. Tables / floor (prototype `floor` → our `/floor`)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| A visible h1 "**Tables**" and the subtitle "**Wednesday 9 December 2026 · Restaurant · 0 of 18 tables occupied**". | The h1 "Floor overview" is screen-reader only. **No subtitle with the occupied count.** | V | S |
| Toolbar: ‹ [📅 today ▾ picker] › · zone tabs (one zone at a time, no "All") · Walk-in (today) · olive "Reservation +". | A separate "Today" button, ‹ "Wed 9 Dec" › (no picker), zone tabs, a walk-in icon button, "Reservation +". | V/FE (the date picker, as in 3a) | S |
| Legend card: ● Free · ● Guests at the table · "Click an empty table for a walk-in or reservation." | Same ("Click a free table for a booking, an occupied one to open it."). | — | — |
| Tiles in a **3-column grid next to the docked right pane**. A tile has name, capacity, a dot; Free plus "Next 18:15" / "Rest of the day free"; occupied: "Name · 4p", "**Since 19:02 · 34 min**" (minutes seated), a **phase pill**, and "Next 21:00 · Name · 2p · **in 12 min**" (caution colour under 45 min). | A tile grid with the same content, but **no minutes seated and no phase pill** (ours shows a lock pill). The grid runs the full width with no pane. | V/FE | S |
| **Clicking an occupied tile opens the reservation editor in the right pane on the same screen**; clicking a free tile starts a new reservation for that table. The empty pane says "No table opened" with [Reservation +]. | Clicking **navigates away to Bookings** (`?r=<id>` / `?r=new&table=`). | FE (needs section 0) | M |

## 6. POS (prototype `pos`): missing screen

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| A rail item "**POS**", shown only when the Guestit POS integration (`intg i5`) is on. Without it: "Guestit POS is not linked" plus [To integrations]. With it: a **simulated POS** (a "Simulation" bar; device POS/Handheld; disconnect/reconnect network; resend): a table grid per zone (free / reserved HH:MM name / occupied with the bill total, a gift icon for an open benefit); a table panel (Guest arrived, Open the table for X, link a reservation, walk-in 1–6); bill screen; reservations screen; sync screen; applying discounts or free products from agreements; checkout. | **No POS screen** in the location workspace. Only Admin → POS (`features/admin/PosPage.tsx`) and Settings → POS integration exist. | **MS**, and **owner decision needed**: the prototype simulates a separate product (Guestit POS) and writes bills, while CLAUDE.md § 7 says "Integrations are inbound only. No writes to … a POS". Building it as specified would contradict that rule. | L (if approved) |

## 7. Waiting list (prototype `wait` → our `waitlist`)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| A rail item "**Waiting list**" with a **count badge**. Title "Waiting list", subtitle "Guests are notified as soon as a table becomes free." | A Bookings group page, "**Waitlist**", subtitle "Guests waiting for a table." | V/FE (1b + locale) | S |
| No date navigation (it is always now). | ‹ date › plus a "Today" button on the waitlist. | V, decision (ours goes further) | S |
| Guide: "At the next free table a **text** goes to the top guest that fits. If they do not respond within ten minutes, the offer moves on." | Guide: an **e-mail** offer with a reply time, otherwise call; the server chooses the table. | Product decision (SMS compared with e-mail is a backend and provider matter) | — |
| Table: # · GUEST (+ **Priority** pill) · GUESTS · PREFERRED TIME · WAITING SINCE · PHONE. | Same (plus waiting/offered status pills). | — | — |
| A **"What becomes free" card**: "Predicted from seating time and what has already been served", with pills "Table T1 · ~4 min" (green when soon). | None. | FE + BE (predicted end per seated table; duration predictions exist, so it may be derivable) | M |
| A docked right pane with the editor: 1. The guest (Name*, Phone*, Party, Preferred time) · 2. Priority (Normal / Priority) · 3. Offer a place (**Send SMS** / **Book directly**) · footer "Remove from list" + "Added at HH:MM". Empty state "No guest opened" with [Add guest +]. | The same sections in an **overlay slide-over**; the offer goes by e-mail or a call; Convert; Remove. | FE (section 0) | S once section 0 is done |

## 8. Walk-in panel (shared by Bookings and Tables)

| Element/behaviour in prototype | Our app | Gap type | Size |
|---|---|---|---|
| A slide-over "Walk-in · HH:MM": 1. How many guests (chips 1,2,3,4,5,6,8,10); 2. Free tables now (Best match first, zone · seats · combination · N spare, [Place]); otherwise "To waiting list". Footer: "Counts in the occupancy right away". Its toast has Undo. | `WalkInPanel` with the same structure (`walkin.*` strings: best, spare, toWaitlist…). | — (verify Undo and the chip set) | S |

---

## Summary: the biggest gaps

1. **Navigation model** (rail and second level): the prototype puts Today, Bookings, Assign, Tables, (POS), Waiting list, Guests, Messages, Reports and Settings as top-level items with badges, plus "Go to Control / Teams". It has a second level only in Settings, no menu search and no breadcrumb bar. Our Bookings group panel takes about 230 px from every operations screen and hides three screens one level down. (FE, M.)
2. **Top bar**: our app has no Help, no notifications bell, no name or role on the user button, and no trial badge. The location sits on the left as plain text in the prototype. The user menu lacks Manage staff and Active sessions. (FE, S–M.)
3. **Accent colour**: the prototype is olive (`#7D7B57`); ours is black under owner decision DR-121. **The owner must settle this conflict first**, because it changes every screen.
4. **Docked, foldable right detail pane** on Assign, Tables and Waiting list (we use overlay slide-overs; Tables even leaves the screen). (FE, M.)
5. **Bookings**: Week and Month views are missing entirely (MS plus a per-day summary endpoint, L). Also missing in the toolbar: the date picker, the expanding search, full screen, and the view and orientation choice in Filters with counts.
6. **Time matrix look**: the prototype fills blocks in the type colour (slate when there is no type, amber for walk-ins, striped for requests) and shows the offer name, note, tag and seated icons, turnaround stripes, and its own legend. Ours uses pale status colours. Also missing: a clickable time header, undo after a drag, the table-swap flow (needs an atomic swap on the backend) and the vertical orientation.
7. **Reservation editor**: our editor uses explicit Save where the prototype autosaves. Missing: the Guest tab with guest history and guest characteristics, table chips with "Best match" and the free count, ± steppers, visit and phase chips, tag pills from the configured list, the Message / Resend confirmation / To waiting list / Delete actions, the reminder line, and **manual "Agreements and benefits"** (BE plus FE, L).
8. **Today**: missing the Reviews KPI (BE), the occupancy details card, six more charts (mostly FE from existing data; "next 7 days" needs a range), the 5-step setup banner and the date picker.
9. **New reservation quick panel**: covered by FEAT-023, which is in progress (the backend name parts are uncommitted and the web part has not started).
10. **POS screen**: missing. It is a simulation of a separate product that writes bills, so it contradicts the inbound-only integration rule. It needs an owner decision before any work.
11. Smaller items: labels (Still to assign / Tables / Waiting list), the floor subtitle with the occupied count, minutes seated and the phase pill on floor tiles, the "What becomes free" card on the waiting list, and the extras we have that the prototype lacks (optimizer suggestions card, unassigned matrix lanes, zone folding, waitlist date navigation, DayForecast line). For each extra the owner should decide keep or remove.
