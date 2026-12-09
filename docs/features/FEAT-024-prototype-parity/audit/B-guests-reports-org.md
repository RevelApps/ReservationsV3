# Parity group B: guests, messages, reports, staff, setup, more, integrations, reviews

Prototype: `docs/handover/handover-003/reference-demo/reserveringen.html` (v48). Functions read: `SCR.guests` / `guestEditor` / `addGuest` / `dropGuest` / `gSet` / `guestTagToggle` / `gastFactuurSectie` / `gastBxSectie` (l. 7460–7560, 11028, 12159, 12446, 15498), `SCR.messages` / `msgEditor` / `sendMsg` / `msgFill` (7646–7705, 11038, 11202), `SCR.reports` / `kpis` / `logboekHTML` / `logCsv` / `bxRapport` / `typeRapport` / `gRapport` (7707–8007, 11685, 12798, 14510), `SCR.staff` / `staffEditor` / `staffToggle` / `permToggle` / `addStaff` / `dropStaff` (15834–15962), `SCR.setup` / `S.steps` / `markStep` (3730, 2807, 11207), `SCR.more` (15191), `SCR.intg` / `gIntgKaart` / `gIntgZij` / `intgToggle` / `SCR.google` (10302, 14453, 14570, 11096), `SCR.reviews` / `reviewEditor` / `sendReply` (7567–7640).
Our code read: `apps/web/src/features/guests/GuestsPage.tsx`, `features/messages/MessagesPage.tsx`, `features/reports/{ReportsPage,ActivityLog,FigureTiles}.tsx`, `features/settings/{StaffPanel,GooglePanel,PosPanel,sections}.ts(x)`, `features/signup/GettingStarted.tsx`, `lib/api/endpoints.ts`, contracts `guests/guest.ts`, `messages/*`, `reporting/reports.ts`, `audit/activity.ts`, API controllers `guests`, `messages`, `authorization/{staff,memberships}`, `integrations/*`.

Sample data was ignored (our messages, reports and POS screenshots are empty because the demo location has no data).

Gap types: **V** = visual-only · **FE** = frontend behaviour (API already there) · **BE** = needs backend + data · **MS** = missing screen. Size: S / M / L.

---

## 1. Guests (prototype `guests`, ours `/l/:id/guests`)

| Element / behaviour in prototype | Our app | Gap | Size |
|---|---|---|---|
| Two-pane `modegrid` layout: list card on the left, detail pane (`edwrap`) on the right. With nothing open the pane shows "No guest opened — Choose someone from the list to see preferences, notes and visit history." | A single list column (max ~900 px), no right pane, no empty panel | V + FE | M |
| List is a **table** with columns Guest (name + phone underneath), Visits, Spent (€), Last (date), Tags (coloured pills: VIP = signal, no-show = negative, others neutral) | `<ul>` rows with an initial avatar, name, "phone · email", neutral tag pills plus a "blocked" pill. No visits, spend or last-visit columns | V + BE (`GuestSummary` has no visits / last-visit fields. `GuestLocationData.visits` only exists on the detail record. Spend needs POS data, and today's rule is "no revenue without POS", see the note below) | M |
| Subtitle "N guests · built from your own reservations" (shows the count) | Static sentence "Your organisation's guest profiles. Search by…" with no count | V + BE (no total count in `GuestPage`) | S |
| Header button **Export** (CSV of every guest, hidden on a phone). The prototype only shows a toast | None on this page. An organisation ZIP export exists under HQ (`DownloadData`, step-up), and `POST guests/:id/export` exists for one guest | FE (link to the existing org export) or BE (a guests-only CSV) | S–M |
| Primary button "Guest +" (olive primary style) | "New guest +" (dark button). Opens a SlideOver form | V | S |
| Search placeholder "Search by name or phone" (name/phone only) | Name, e-mail or phone, at least 2 characters (server) | V (text) | S |
| **Click a row → the guest editor opens on the right** | Rows can't be clicked. **No guest detail or edit screen at all** | FE (GET and PUT `guests/:guestId` exist, with a version check) | L |
| Editor top bar: "All changes saved" / red "Fill in a name", trash icon (delete guest, with undo), close X | — | FE + BE (no delete endpoint; archive/erase needs a decision because of GDPR and retention, DR-09) | M |
| Editor title: name, "N visits · last X · €Y spent", VIP pill or "N× no-show" pill | — | FE (visits/noShows are per location in `Guest.locations`) + BE (spend) | S |
| §1 Contact details (required pill): name*, phone, e-mail, **autosaving** inline | The create form only (name, phone, e-mail, language, notes, explicit Save). No editing | FE | M |
| §1 Guest tags as toggle pills in the tag colours (active tags from Guest tags, plus tags the guest already has) and a hint link to the Guest tags settings | Tags are shown read-only in the list. Can't toggle them | FE (if PUT accepts tags) / BE (per-location tags live in `GuestLocationData.tags`, and it isn't clear the update request writes them) | M |
| §2 "Note for the team" textarea (shown on every new reservation of this guest) | Notes only at creation | FE | S |
| §3 Visit history: reservations of this guest (time, pax, table, source, status pill, "Open") | — | BE (`ReservationQuery` has no `guestId` filter) + FE | M |
| Saved invoice details section with "Remove from profile" (`gastFactuurSectie`) | Endpoint `PUT guests/:id/invoice-details` exists. No profile screen to show it | FE | S |
| Booking Experiences used by this guest (last 5, given / not given) | — | BE + FE | S–M |
| Footer: "Send message" (→ Messages) and "Last changed — by X" | — | FE (+ BE for "changed by") | S |
| "Guest +" creates an empty draft row at the top of the list, opens it with the cursor in Name, and validates the name live | A SlideOver form with an explicit save, then a toast and a search for the new name | FE (pattern difference) | S |
| Deep links into the profile from the reservation panel ("Open guest profile"), Messages ("Guest profile → Open") and Reviews | No profile route to link to | FE | S (after the editor exists) |
| Permission gate: `guest.edit` for create/edit/delete, and `guest.view` for the screen | `guest.modify` for create. The server decides | — | — |

Note: prototype "Spent €" comes from sample data. Our rule (reports: "revenue figures are never shown without till data") means this column should show "—" until POS is connected. **This needs a product-owner decision.**

## 2. Messages (prototype `messages`, ours `/l/:id/messages`)

| Element / behaviour in prototype | Our app | Gap | Size |
|---|---|---|---|
| Two-pane layout. The left side is a **table** with columns Guest (initials avatar + name + signal-colour unread dot), Last message (one line, ellipsis), When. The right pane always shows the empty panel "No conversation opened…" | A list of buttons (name, time, last line with a "You:" prefix, unread count badge). The thread appears only after a choice; no empty panel | V | M |
| Subtitle "Guests reply to your confirmation — that arrives here." | "Text messages from guests. Your reply goes back by text." | V (copy) + BE (see channel) | S |
| Editor top bar: "All messages delivered", **Archive** icon, primary **Send** button in the bar, close X | A back arrow + name + "masked address · channel". Send sits under the textarea. No archive | V + BE (archive has no endpoint or state) | M |
| Title: guest name, "N visits · last X" or "No guest profile yet", VIP pill | Name + masked phone + channel | BE (the thread has no visits/tags) + FE | S–M |
| §1 Conversation card with the explanation "Everything you send here arrives as text message **or email**, depending on what the guest left" | Bubbles with time, sender and delivery status (more than the prototype). Replies go by SMS only (`replyBlocked: sms_off / opted_out`) | BE (e-mail replies) | M |
| §2 Answer card ("Goes to the guest" pill, hint "Short and concrete works best", textarea) + **3 quick-reply chips** that fill the textarea | Textarea + Send. No quick replies | FE (texts from locale files, or configurable later) | S |
| §3 Related reservation: "Open reservation" (→ the booking) and "Guest profile → Open" | — | BE (the conversation is not linked to a reservation id) + FE; the profile link depends on the guest editor | M |
| Footer "Last message HH:MM" | — | V | S |
| Selecting a row marks it read (`m_read`) | Marked read on open (server) | parity | — |
| Phone: two lines per conversation, full screen, breadcrumb "Today › Messages › Name" | Full screen on a phone with a back button. No breadcrumb | V | S |

## 3. Reports (prototype `reports`, ours `/l/:id/reports`)

| Element / behaviour in prototype | Our app | Gap | Size |
|---|---|---|---|
| Header right: segmented control **Overview / Log**, segmented control **7 / 30 / 90 days**, and an **Export** button (proto: simulated PDF toast) | Tabs + separate chip buttons 7 / 30 / 90 / **365** days, placed under the subtitle. **No Export** | V (segmented style, placement) + FE/BE (export: PDF or CSV not built) | S (V) / M (export) |
| Subtitle "Last 7 days up to and including 9 December · calculated from your own reservations" | "Last 7 days, Thursday 3 Dec 2026 to Wednesday 9 Dec 2026 · computed…" | V (copy) | S |
| Layout: left column with tiles in a **3-column** grid, plus a **right pane "What this gives you"** | Full-width stack, tiles in a 5-column grid, no right pane | V + FE | M |
| 8 tiles: guests who came, planned occupancy, no-show rate (caution colour when >5%), cancelled (caution when >8%), average party size, average seating time (measured or estimate), table turns, repeat visit | The same 8 tiles (`FigureTiles`). The tone rules need checking (ours shows green "0 of 0" for no-shows) | parity / V | S |
| Right pane §1 **Yield**: guests via own channels, guests via portals, no-show *guests*, no table assigned yet, plus the "Draft: revenue per guest, RevPASH… once Guestit POS is connected" note | Only the revenue note, as a `secguide` at the bottom of the stack | FE + BE (`sources` counts reservations, not guests; no-shows are counted as reservations, not pax; "no table yet" is not in the report) | M |
| Right pane §2 "What you can do about this": "Deposit for groups from 8" (shows the current no-show %) → Reservation rules; "Google Reservations" (shows the Google share) → Google | — | FE | S |
| Right pane §3 Period chips (a second period switch), "Export" in the pane bar, footer "Compared with April 2025" (static in the prototype) | — | FE (the comparison period needs BE and is static in the prototype; propose to skip it) | S |
| "Guests per day of the week" bar card with "X is your busiest day: N%" | Present | parity | — |
| "**Spread over the evening**" (per half hour, "The peak is around 18:00: N%") | Present as "Arrivals through the day" | V (title copy) | S |
| Empty state: one line | **Bug:** an empty weekday/arrivals card shows the empty sentence twice (the subtitle and `Bars` both print it) | V (bug) | S |
| Card order: weekday + spread → Booking Experiences → Reservations per type → Google as a channel → Where your bookings come from (full width) | weekday + arrivals → sources + types (pair) → **Per day and service table** → **Optimizer card** → **Demand card** → BX → Google | V (order). The three extra cards are not in the prototype (keep them, or ask the product owner) | S |
| Reservations per type: bars in the **type colour** with a colour dot, "(off)" suffix for inactive types, value "n · %", bar width relative to the largest | A neutral bar, count only, width relative to the total, no colour dot or "(off)" | V + small BE (type colour/on in `ReservationTypeCounts`?) | S |
| Sources: label width 170, bar, % (sorted descending) | Present (order follows the server) | V | S |
| Phone: export buttons hidden, everything stacked | n/a | V | S |

### 3b. Reports → Log (`logboekHTML`; ours `/reports/log`, `ActivityLog`)

| Element / behaviour in prototype | Our app | Gap | Size |
|---|---|---|---|
| Intro text, period segment Today / Yesterday / 7 / 30 days, search "name, table or staff member", "By whom" select (Everyone / Guests online / System / each staff member), kind chips (All / New / Tables / Time and guests / Status and cancellations / Other), count + "Export (csv)", day headers, row = time · action (old → new) · reservation · who, row click opens the reservation, "Show more (N left)" | All present (server-side filters, CSV via `activityCsv`, people list from `activity/people`, cursor "more") | parity | — |
| Includes **waitlist** entries (rows "Name · waiting list", not clickable) | Reservations only (`ActivityQuery` covers reservations) | BE | M |
| "Show more (N left)" shows the remaining count | "More" with no remaining count (cursor paging) | V | S |
| Export icon `upload` | Icon `file` | V | S |

## 4. Staff / Medewerkers (prototype `staff`, ours `settings/staff`)

| Element / behaviour in prototype | Our app | Gap | Size |
|---|---|---|---|
| Subtitle "N active · M in total" | "7 people" | V + BE (no active state) | S |
| Primary button "**Staff member +**" (add) and the same button in the empty panel | **No add.** Backend `POST orgs/:orgId/users/invite` exists but isn't wired in the web app | FE (+ the invite form) | M |
| `secguide` banner: "Everyone logs in with their own PIN…" | No banner. Instead there is an extra "How it works / Roles and permissions" card under the table | V | S |
| Table columns Name · Role (neutral **pill**) · Email · Permissions "n/20" + "different" pill · **Active switch** | Staff member (name + e-mail underneath) · Role (plain text + Head office / Invited pills) · "n of 23 permissions" + "different" pill. No Active column | V + BE (active/suspend state is missing; only `DELETE memberships/:id` exists) | M |
| "no PIN" negative pill next to the name when the PIN is missing | — | BE (expose "has PIN" on `StaffMember`) | S |
| Row click → right-hand editor pane (`modegrid`), with "No staff member opened" as the empty panel | Name is a link → **SlideOver** editor; no permanent pane | V | M |
| Editor bar: "All changes saved" / error "Fill in first and last name" / "PIN is not correct yet". **Autosave** | Explicit **Save** button, version check, "stale" toast | V/FE (pattern; our explicit save is safer, so confirm with the product owner) | S |
| Title: avatar initials, name, "Role · n of 20 permissions", Active/Off pill | Title + role/permissions | V | S |
| §1 Person: **first name*, last name*, e-mail*** editable (hint: invite and new PIN go here) | Not editable (identity is the user's own) | BE + decision (staff-managed identity data) | M |
| §2 Login: role select with a role description hint, **PIN field with show/hide (admin sets the PIN)**, "Access active" switch ("PIN stops working, history stays") | Role select + hint. No PIN (users set their own PIN via `PUT /auth/pin`). No active switch | BE + **decision**: the prototype shows the PIN in clear text, which conflicts with "PINs are stored hashed / never shown". Propose "Send new PIN / reset" instead | M |
| §3 Permissions: grouped toggles with "different" pills, "follows the role" / "N different from role" pill, "Back to the default of <role>" | Present (groups, differs pills, reset to role, floor-staff "never" rules) | parity | — |
| Owner: "An owner keeps all rights" (toggles refused) | Server decides; check the UI hint | V | S |
| Footer: "**Resend PIN**", "**Delete**" (danger, not for the owner, with undo), "PIN set / missing" | — | FE (delete via `DELETE memberships/:id`) + BE (resend PIN / invite) | M |

## 5. Setup / Instapstappen (prototype `setup`; ours: no screen)

| Element / behaviour in prototype | Our app | Gap | Size |
|---|---|---|---|
| A full settings screen "Reservations — In five steps you take online reservations" with the "View reservations" button | **No screen.** Only the `GettingStarted` checklist card on the location home, for trial organisations, 3 steps (tables, hours, widget), and the widget step is stored in localStorage | **MS** | L |
| Hero card: next step number, title, "Recommended first step / Next step" pill, description, primary button to the step | — | MS | (incl.) |
| "Recommended order" list: steps 2–5 with a number, a coloured icon tile, title + description, "To …" button, status "Done" / "Not done yet" / "**Mark as done**" (manual steps: widget, e-mails) | 3 steps: tables, opening hours, widget (manual "mark done") | MS + BE (5 steps: zones, bookability, widget, e-mails, staff; "done" state should live on the server, not in localStorage) | M |
| "After that it runs by itself 🚀" card with "Have a look around first" | — | MS | S |
| Side: **Progress** card (% + bar + "n of 5 steps completed"), **Quick actions** (add reservation, add zone, bookability, view widget), "Why this order" card, "Help & inspiration" button | Progress text only ("n of 3") | MS | M |
| A step is marked done automatically when that settings screen is first saved (`markStep` in zones/rules/…), with the toast "Saved. N steps to go" / "Everything is set up" | Tables/hours are derived from data (count > 0) | BE/FE | M |
| Settings nav badge (red "5" on Settings = open steps) and a "Setup" group in the settings nav, also summarised in General ("n of 5 completed") | None | FE | S |

## 6. More from Guestit / upsell (prototype `more`; ours: none)

| Element / behaviour in prototype | Our app | Gap | Size |
|---|---|---|---|
| Screen "More from Guestit — Reservations is and stays free…" with the "I want advice" primary button (toast) | **No screen**, no nav entry | **MS** | M |
| Hero "One guest, one file" with two paragraphs + "To integrations →" | — | MS | (incl.) |
| 6 product rows (POS, Tablet Menu, QR Ordering, Kitchen screen, Handheld, AI Insights), each with a coloured icon tile, description, "Learn more" (simulated) and a "New" pill | — | MS (static content; the "Learn more" / "advice" request needs a target: mail or lead endpoint, so a decision) | M |
| Side: "What you pay now" (reservations this month, **€ 0,00**), "Why free?" | — | MS + BE (monthly reservation count) | S |
| Entry points: "More information" in the dark POS card on Integrations (`upsell()`), and the "Connections" group in the settings nav | — | FE | S |

## 7. Integrations (prototype `intg` + `google` sub-screen; ours `settings/google`, `settings/pos`)

| Element / behaviour in prototype | Our app | Gap | Size |
|---|---|---|---|
| **Integrations overview screen**: "Be found outside your own site…", a secguide about commission, and a card list: Google Reservations (status pill + "Set up"/"Manage"), Website widget, Instagram & Facebook, TheFork, Guestit POS, Mollie·Pay.nl·Adyen, each with a logo tile, description, tag pill (Free / Commission / Guestit / Own provider) and a Connect/Connected toggle | **No overview.** The settings nav goes straight to "Google Reservations" and "POS walk-ins" | **MS** (the overview card list is frontend. Instagram/TheFork/payment connectors are not built and stay off: inbound only, DR-02, B34) | M |
| Side cards: Google Reservations summary (bookings via Google this month, of which via your link, a button) + a dark "Connect your POS" card → More | — | MS + FE (counts exist via `reports/channels`) | S |
| Toggling "Guestit POS" switches on the **Kassa (POS) screen** in the main nav (`posAan`) | Our "POS walk-ins" (B35) is a different concept: inbound POS events → walk-ins. Connections with a secret + event log | different scope; flag to the product owner | — |
| Google sub-screen breadcrumb "Integrations › Google Reservations" + tabs **Overview / Test environment** | No breadcrumb (no overview), no test tab | FE (test environment is a Guestit-internal simulation; propose to skip) | S / M |
| Google layout: main stack + right side column (`gZijKaart` "Bookings via Google" past 30 / next 30 days per channel + total; "Test environment" card) | Single column, max ~880 px, no side column | V + FE | M |
| Status card with the action buttons inside it ("Copy link for Google", "I added the link on Google"; "View as guest via Google" while waiting; "To Tables & zones" when not bookable) | Status card shows text + "this month N". Copy/added buttons live in the Reservation link card | V | S |
| Connection types card (link / Business Link / end-to-end with pills) | Present (`LevelsCard`) | parity | — |
| Google location card (name, address, city, phone, Place ID with check chips) | Present (`LocationCard`) | parity (check the chips) | S |
| **Partner connection card** ("Join as soon as possible" switch) | — | FE + BE (an opt-in flag) | S–M |
| Manage card (pause / resume, errors, runs) | Present (`ManageCard`) | parity (runs/errors only if the backend has them) | — |
| — | **Visual bug on `settings/pos`:** the "Add a connection" card is clipped (the provider select is cut off at ~590 px, the card overflows its container) | V (bug) | S |

## 8. Reviews (prototype `reviews`; ours: none)

| Element / behaviour in prototype | Our app | Gap | Size |
|---|---|---|---|
| Screen "Reviews — requested automatically three hours after the visit", with the "Adjust review request" button → E-mails | **No screen.** Only the review-request settings inside E-mails (`reviewRequestEnabled`, review link) | **MS** — `sections.ts` says reviews arrive in a later block (B27/B34) | L |
| Summary card: average score, stars, count, 5→1 distribution bars, topic counts (Service, Food, Waiting time, Atmosphere) | — | MS + BE (review ingestion / source) | (incl.) |
| Review list (avatar, name, stars, age, "Replied" / "No reply yet", text, your reply) | — | MS + BE | (incl.) |
| Editor: what the guest wrote, a public reply (pre-filled draft depending on the score), "Post / Update reply", follow-up links "Open guest profile" and "Report to Google" | — | MS + BE (posting replies to a portal is a write to an external system: conflicts with "integrations are inbound only", so needs a decision) | L |
| Also on Today (old versions had a reviews list there; v48 moved it) | — | — | — |

## 9. Screens we have that the prototype lacks (note only)

- **Settings → Import** (`settings/import`, block B23, AI data import with dry-run/commit).
- **Settings → Message log** (`settings/messages`), **HQ defaults** (`settings/hq`).
- **Head office area**: `/hq` overview, `/hq/locations`, `/hq/siblings`, `/hq/reports` (`HqReportsPage`), with the "Head office" nav item.
- **My account** (`/account`), **Guestit Admin console** (`/admin`: organisations, links, POS, SMS usage, support access), sign-up/verify, the PIN switch, location select.
- Reports extras: 365-day period, "Per day and service" table, Optimizer KPIs card, Demand (predictions) card.
- The prototype instead has the nav items "Go to → Control / Teams" (other Guestit products), and settings entries "Menus", "Widget editor" (other groups).

## Cross-cutting notes for these screens

- Every prototype list screen here (guests, messages, staff, reviews, reports) uses the same **`modegrid` list + right `edwrap` pane with an empty panel and a fold arrow**. Ours uses full-width lists + a SlideOver (or nothing). One shared layout component would close most of the visual gaps at once (M).
- Shell differences seen on every screenshot (topbar with the location name left, Help, notification bell, user name + role; nav count badges on Waiting list / Settings; our breadcrumb row; our "Head office" / "My account" nav items) belong to the shell group, but the Settings badge depends on Setup (§5).

## Summary: biggest gaps

1. **Guest profile/editor is missing entirely (L).** The API (GET/PUT guest) exists. Needed: a two-pane table with visits/last/tags, an editable profile with contact, tag toggles, team note and visit history (backend: `guestId` filter on reservations, visits/last on the list), delete (needs a GDPR decision), deep links from reservations and messages. Spend € needs a decision (no POS → no revenue).
2. **Setup (Instapstappen) screen missing (L).** We only have a 3-step trial checklist card with localStorage state. The prototype has a 5-step page with hero, progress, quick actions, auto-marking on save, and a nav badge.
3. **Integrations overview + More from Guestit + Reviews screens missing (M/M/L).** Reviews needs ingestion and a decision on replying (an outbound write); the other connectors stay "off" by the inbound-only rule.
4. **Staff management is only half there (M).** No add/invite (the backend endpoint exists, not wired), no active switch, no delete (endpoint exists), no name/e-mail edit, no PIN handling. The prototype's clear-text admin-set PIN conflicts with our security rules, so it needs a product-owner decision.
5. **Messages detail (M).** Missing: archive, quick replies, linked reservation and guest-profile links, visits/VIP meta, e-mail replies. The layout should become table + permanent pane.
6. **Reports (M).** Missing: the right "What this gives you" pane (yield by own vs portal guests, no-show guests, no-table count, action links), Export, the segmented header, 3-column tiles, type colours. Bug: empty-state text printed twice. The Log tab is at parity except waitlist entries.
7. **Small visual bugs:** the POS "Add a connection" card is clipped. The reports empty cards show their text twice.
