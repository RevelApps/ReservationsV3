# Guestit Book — prototype handover addendum

Version **v48 · 3 December 2026**. Addendum to the documentation package v2.0 of
11 November 2026 (`FINAL-HANDOVER.md`, handover-002). For the product owner and the
development team.

## 1. Read this first

| Question | Answer |
|---|---|
| What is this? | The clickable prototype of the staff app and the guest widget, as it stands today. One HTML file per page, no backend. |
| Which version counts? | **v48 only.** Every earlier zip (`guestit-book-netlify-v5` … `v42`, and `guestit-book-v43` … `v47` of this morning) is superseded. The version is visible in the app: user menu (top right) → "Guestit Book v48 · 3 december 2026". |
| Is it a specification? | **No.** The binding specification is still the v2.0 package (master, `docs/`, FEAT-001–009). This prototype is *reference behaviour*. Everything in section 3 was added after the 11 November handover and has **not** been written up as FEAT specifications yet. Each item needs a FEAT spec and an approval before it is built. |
| May its code be copied? | No — same rule as before. It is vanilla JavaScript with simulated data, sign-in, e-mail, text messages, payments and Google. |
| Where is the documentation repository? | Not in this package. It was not available in the environment where the prototype was made, so nothing was changed in it. Section 6 lists what has to be updated there. |

Names used: the product is **Guestit Book** (formerly "Guestit Reservations" in the
v2.0 package; internal keys and routes keep `reservations`). The demo venue is
**De Koncurrent, Panningen** (formerly Tatsu Haarlem; internal ids
`tatsu-haarlem-1` / `loc_tatsu_haarlem_1` are unchanged). Address, phone and e-mail
of the demo venue were taken from a public listing and are **not verified**.

## 2. Package contents

| Path | What |
|---|---|
| `index.html` | Sign-up / sign-in page (Dutch and English), simulated server and mailbox |
| `reserveringen.html` | The app: staff workspace, settings, widget editor, guest widget preview |
| `netlify.toml`, `robots.txt` | Static hosting; `noindex`; `/boek/<slug>` rewrites to the app |
| `docs/PROTOTYPE-HANDOVER-2026-12-03.md` | This document |
| `docs/CHANGELOG-NL.md` | Full change log v5–v48 (Dutch, as written during the work) |
| `i18n/en.json`, `i18n/de.json`, `i18n/fr.json` | The translation tables used by the prototype (Dutch source text → translation) |
| `tests/` | Screen audit over 25 device contexts, navigation test; see `tests/README.md` |
| `screenshots/` | Screenshots of v48 only |

Deploy: upload the folder to Netlify (no build step). Sign in through `index.html`.

## 3. What changed since the 11 November handover

Grouped by area. "Rule" = behaviour the prototype demonstrates and the product owner asked for.

### 3.1 Reservation types ("diensten / arrangementen")
- A type can be limited to **zones** (`type.zones`), to **weekdays** (`type.dagen`,
  0 = Sunday; empty = every day) and to **arrival times per weekday**
  (`type.tijden = {weekday: {van, tot}}`; empty follows the opening hours).
  Example in the demo: Shared Dining bookable until 19:30 on weekdays and until 20:00 in the weekend.
- Rule: the restriction applies **online and at the desk**. The engine returns
  `type-dag` / `type-tijd`; the widget does not offer the type outside its days and times.
- Relation to the spec: extends FEAT reservation types (decision B13). New.

### 3.2 Widget editor and guest widget (the most important settings screen)
- Editor left, large live preview right; they scroll independently. Tabs Layout /
  Branding / Texts; visual layout thumbnails; device preview (mobile, tablet, desktop).
- Design fields: layout, top (logo, logo + photo, photo, photo + logo, edge), banner
  height / zoom / position, packages in 1 or 2 columns, photo left / top / none, logo
  height and background, header bar, centred, colours (button, accent, background,
  card, text, heading), button text white / black / automatic, corner radius, font,
  texts, placement (floating button, behind own button, embedded).
- **Direct editing:** click a photo or the logo in the preview to upload or change it.
- **Draft and publish:** every change is saved as a draft; guests only see it after Publish.
- **Confirmation e-mail is designed separately** from the widget (own logo size, logo
  background, header bar, texts, optional promotion card). Rule: the e-mail **always**
  contains "Change reservation" and "Cancel"; they cannot be switched off. Cancel is red with white text.
- Required fields in the guest form have a red border until filled in.
- Two example designs (De Koncurrent, NOMI) use the venues' own look and existing
  offering; **no invented packages or prices; their logos and photos are not included.**
- Embed code uses `https://book.guestit.nl/w.js` (see 3.9).

### 3.3 Tables and zones
- Zones can be reordered, renamed, added and removed. Rule: removing a zone
  **relocates its reservations automatically** to a suitable table in another zone;
  what does not fit goes to "Assign" without a table; the action can be undone.

### 3.4 Planning screen and reservation panel
- One consistent 44 px toolbar on Bookings and Tables; the counters ("53 res · 211 guests") were removed.
- All filters (including reservation types) are in one **Filters** menu; the separate type row is gone.
- Reservation panel: tabs General / Guest / History stay sticky while the content scrolls.
- Dashboard compares today with **the same weekday last week**.
- Rule (v47): on Today the Reservation button is always to the right of the date picker, never below it; on the phone it shows only the plus.
- New guest can be created from Guests; staff can **reply to guest messages**.

### 3.5 Staff permissions
- Permissions **per staff member**: the role sets the default, each permission can be
  overridden per person ("n different from the role", reset to role default).

### 3.6 Activity log (Reports → Log)
- Every change to a reservation is recorded: created, time / table / party size /
  status changed, cancelled, no-show, relocated; with who, when, old and new value.
  Entries cannot be edited. Filters: period, kind, staff member, search; CSV export.
- Purpose stated by the product owner: trace what happened after a misunderstanding.
- Relation to the spec: the audit log of block B07 already stores this; **new** is the
  user-facing screen in Reports. Data shape in the prototype:
  `{tm, datum, wieId, wie, actie, oud, nieuw, soort}` per reservation.

### 3.7 Phone version (width ≤ 560 px)
- Scope decided by the product owner: **Today, Bookings (light), Messages, Reports.**
  No settings, guests, POS, filters. Bookings: previous / next day, "+" to add a
  reservation, breadcrumb, and a switch **Calendar / Tables**.
- **Decided by the product owner on 3 December: Messages stays on the phone.**
- Found on a real iPhone on 3 December (Chrome and Safari): **a tab bar at the bottom of the screen is covered by the browser's own bottom toolbar**, which is drawn over the page. Sizing the app with `100dvh` / `visualViewport` (v45) did not solve it.
  v46 therefore puts the phone navigation **at the top, directly under the top bar, when the app runs in an iPhone browser**, and keeps 96 px free at the bottom there so the last list rows and the panel's action buttons stay above the browser toolbar. Added to the home screen (standalone, no browser toolbar) the bottom tab bar worked correctly on the product owner's iPhone, so there and on Android it stays at the bottom. The 96 px is derived from two screenshots, not measured on other devices.
  **Lesson for the real application: do not put primary navigation or actions at the bottom edge of a mobile web page without testing on real iPhones in Safari and Chrome; headless tests do not show browser toolbars.**
- Rule (v48): on the phone's Bookings screen everything above the list (breadcrumb, date, day chips, Calendar/Tables switch, totals) scrolls away with the content, up to the navigation buttons, so more of the calendar or tables is visible. In Chrome on iPhone the 96 px bottom reserve of v46 was removed again (a v47 screenshot showed an empty strip); in Safari it is kept until confirmed on the device.
- Landscape on a phone is not supported: the app asks to hold the phone upright.

### 3.8 iPad and screen sizes
- Rule: **an iPad shows the same layout as a laptop** ("computer view", the default).
  The prototype does this with a 1320 px layout viewport on tablets. A switch in the
  user menu gives the adapted tablet view (larger touch targets, 44 px minimum).
- In the real application implement this as a layout decision (do not rely on a viewport meta trick).
- Checked sizes: see section 5.

### 3.9 Domain and Google
- Public booking domain: **`book.guestit.nl`** (decided by the product owner on
  2 December). The v2.0 package still says `reserve.guestit.com` (DR-05, block B37). **To update.**
- Reserve with Google — **decided by the product owner on 3 December: start with level 1 (the
  reservation link, as in FEAT-009 phase 1 / decision B17), then apply to Google for the integration**
  (FEAT-009 phases 2–3 follow after Google's approval; DR-05).

### 3.10 Languages (new in v43, extended in v44)
- **Decided by the product owner on 3 December: four languages — Dutch, English, German and French —
  and the guest chooses the language.**
- Staff app: Dutch, English, German, French; switch in the user menu (top right). The choice is stored
  under the key `gr_lang`, shared with the sign-in page.
- Guest widget and confirmation e-mail: the guest picks NL · EN · DE · FR at the bottom of the widget;
  the e-mail follows that choice.
- Relation to the spec: decision B18/T15 says Dutch and English everywhere and messages in the guest's
  language. **German and French are new; the decision register and block B16 must be updated.**
- How the prototype does it: a translation layer rewrites visible text after rendering
  (`i18n/*.json`, exact Dutch text → translation, with patterns for numbers and dates).
  **Do not copy this approach.** The product needs keyed message catalogues (block B16).
  The tables are a first glossary only; the German and French texts were machine-written in one pass
  and **have not been reviewed by a native speaker**.
- Known gaps: demo content (guest names, reviews, guest messages, menu names), texts typed by the
  restaurant, most toasts and validation messages that appear after an action, and CSV exports stay Dutch.
  The sign-in page (`index.html`) has Dutch and English only; with German or French selected it shows English.

## 4. Data-model additions shown by the prototype (not yet in the specification)

| Entity | Addition |
|---|---|
| Reservation type | `zones[]`, `dagen[]` (weekdays), `tijden{weekday:{van,tot}}` |
| Widget design (per location) | draft and published copy; fields listed in 3.2; separate `mail{…}` block |
| Zone | order; delete with relocation |
| Staff member | per-permission overrides on top of the role |
| Reservation | activity log entries (see 3.6) |
| Location / user | staff language; guest language on the reservation (for messages) |

## 5. What was checked, and how

All checks ran in **headless Chromium (Playwright) at CSS viewport sizes. No real iPad,
phone or monitor was used** (DR-25 still applies).

| Check | Result on v48 |
|---|---|
| Screen audit: every screen and state on 25 device contexts — phones 320, 360, 390, 430 px; iPad mini, iPad 8, iPad Air in landscape and portrait, in computer view and tablet view; 1024×768 (4:3), 1280×720, 1366×768, 1440×900, 1512×982 (15"), 1920×1080 (21" Full HD), 1920×1200 (24"), 2560×1440. Checks: script errors, horizontal page scroll, unreachable content, content outside the screen, tables wider than their container, clipped button labels, touch targets under 44 px on touch contexts | see `tests/RESULTS.md` |
| Same audit with the app in English, German and French | see `tests/RESULTS.md` |
| Navigation test (`tests/t_nav.py`) | passed |

Real-device screenshots (iPhone, Chrome and Safari) led to the v45 and v46 changes; the v46 change itself was verified in headless Chromium only and still needs confirmation on the phone. Not checked: real devices, Safari, screen readers, slow hardware, the sign-in page in
the audit, printing, and any production behaviour (there is none).

## 6. To do in the documentation repository (not done here)

1. FEAT specifications for 3.1, 3.2, 3.3, 3.5, 3.6, 3.7, 3.8 and 3.10, each approved by the product owner.
2. Replace `reserve.guestit.com` by `book.guestit.nl` (DR-05, block B37, FEAT-009).
3. Record the decisions of 3 December: four languages with the guest's own choice (3.10), Messages on the phone (3.7), Google level 1 first (3.9).
4. Product name Guestit Book in the product overview.

## 7. Open questions for the product owner

- Build the image library for the widget editor?
- Add occasion, reservation type, offers and Booking Experiences to the new widget?
- Reduce the demo types and offers of De Koncurrent to their real offering?
- Keep the tablet view as an option on iPad in portrait?
- Sign-in unification with the existing platform (blocked on repository access).
