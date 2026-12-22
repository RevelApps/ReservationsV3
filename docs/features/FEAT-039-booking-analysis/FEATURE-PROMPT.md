# FEAT-039 — Booking analysis (revenue manager, phase 1)

**Register:** DR-199 · **Branch:** `feature/B21-reserveringsanalyse` · **Measurement plan:** `RM1-2026-12-21`

Phase 1 of the product owner's revenue manager brief (`Guestit-Book-AI-Revenue-Manager-Claude-Code.md`, 2026-12-21):
**measure** how guests move through the booking widget, and show it read-only under Reports → Booking analysis.
Phases 2–4 (advice, experiments, automatic steering) are **not** part of this feature: no code, screens or menu items.

## v2.0 decision update (2026-12-22)

Specified after the v2.0 decision update; no v2.0 decision changes this feature. Its decisions are in the register under DR-199.

## What it does

- The widget reports its own steps; the server records what it answers. One **attempt** is one guest's visit:
  a random id the page makes, kept in the tab's session storage, renewed after 30 minutes without a step or after
  a booking.
- Steps: `widget_opened`, `preference_selected`, `availability_requested`*, `availability_returned`*,
  `offer_viewed`, `slot_selected`, `form_started`, `booking_submitted`, `booking_confirmed`*, `booking_failed`,
  `technical_error` (* recorded by the server, not the page).
- Reports → Booking analysis (`/l/:locationId/reports/analysis`, `report.read`): a headline sentence with real
  counts, the booking journey, availability (outcomes, what was booked, refused vs offered, weekday × half-hour
  pattern) and measurement quality, filtered by period, party size, weekday, time slot and device. Every share shows
  its numerator and denominator. No data: "Klaar voor nulmeting"; measuring off: "Meting staat uit". Never a
  made-up figure.

## Rules (measurement plan RM1-2026-12-21)

- **No personal data:** no names, contact details, free text, payment data, IP addresses or fingerprints. The device
  is a category from the screen width (< 768 phone, < 1080 tablet, else computer).
- **No double counting:** every event has its own id (a repeat changes nothing); a reservation is linked to one
  attempt at most (unique index); a step counts once per attempt.
- **Measuring never stops a guest:** the page sends fire-and-forget; the server swallows and logs every failure.
  Tested in the browser with the page's measurement route down (the booking still goes through, and the server
  still records the search and the booking), and in a unit test with the measurement store failing on the server.
- **Untouched:** table logic, minimums, prices, confirmations, screen order and fields. No external AI.
- **Opened:** an attempt with any step. A search or a booking means the widget was open, also when the page's own
  "opened" step never arrived. Without a date in the link the guest picks a date first, so "searched" is lower
  than "opened"; with a date in the link the page searches on opening and both are equal.
- **Technical failure:** the page or the server could not answer: a failed search, a booking that failed on the
  server (`server`) or never reached it (`network`). A booking the server refused for a reason the guest can act
  on (time taken, captcha, expired hold, a missing field) is `booking_failed` with that code and is **not**
  technical.
- **An attempt starts with the guest's first action** (Alex, 22 Dec 2026): a click, tap, activating key or typing
  in the widget. Showing the widget, or opening it from the restaurant's floating button, is not an attempt, and
  nothing is sent before that action. A date given by the link or the button is searched by the page itself; at
  the first action that search is sent again with the attempt (the B21b demand counter then counts it twice).
- **What we leave on the table** (Alex, 22 Dec 2026): with every recorded search the server stores, per reason, how
  many times the online channel left out (`withheld`, from the engine's own checks; never in the answer to the
  guest). Own settings: online maximum, booking window, online closed times, limit per arrival or service, the
  reservation type's rules, table or zone settings (not online, zone limit, minimum, blocked, excluded, request
  zone); otherwise "full". An online setting (closed online, online maximum, booking window) only counts for a
  time that would have had a free table without it; a time with no free table anyway is "full". A closed attempt without a booking that never got a time is put under the setting that
  hid the most times, else "full", else "no times left". Above the online maximum with requests off the widget
  reports `party_too_large`. The withheld times are an upper bound of what other settings could show, not
  refused bookings: without a wish step we do not know which time the guest wanted. Closed days and days past the
  horizon cannot be chosen in the widget, so demand for them is not seen.
- **Looking further (no wish asked):** opening the month calendar, browsing to another week and opening all times
  are counted per attempt. They say the days or times shown first did not fit; they are a hint, not the main
  question. A tap on a time is "time chosen"; the hold follows with the fixed "Verder" button.
- **The main question** (guests of two who did not get their preferred time and did not book) needs an explicit
  preferred time. The widget asks for none today, so the analysis says so and leaves that figure out
  (`preferenceMeasurable: false`). Adding a preferred-time question is a separate decision (see DR-199).
- **Review thresholds** before judging: 14 days, 4 weekend days, 200 attempts that searched, 98 % of widget
  bookings linked, 30 refused wishes for two.

## Switching on and off

- Server env `BOOKING_ANALYSIS_LOCATIONS`: empty or absent = off (default); `*` = every location; or a comma list of
  location ids. Read on every request: no restart of the measuring code needed, only of the process env.
- Off: the page sends nothing (`PublicLocation.measureAttempts` is false) and the server drops what arrives.
- Roll back: unset the env var. The table can stay; to remove it, `dbmate down` the migration
  `20270111090000_booking_attempt_event.sql` (drops the table, its policy and the `attempt_event` rate-limit kind).

## Repeating the analysis

`GET /orgs/{orgId}/locations/{locationId}/reports/booking-analysis?from=YYYY-MM-DD&to=YYYY-MM-DD` with optional
`partySize`, `weekday` (1 = Monday), `period` (`lunch|afternoon|dinner|late`), `device` (`mobile|tablet|desktop`).
The answer names its `measureVersion`; a new plan gets a new version.

## Tests

- `apps/api/src/modules/reporting/booking-analysis-rules.test.ts`: the brief's attempts A–H and the edge cases:
  missing wish, going back to change the date, a wish that comes free later, every event twice and out of order,
  a request the restaurant accepts later (the nearest to a late payment confirmation: payments, FEAT-036, are not
  built), cancellation, a still-open attempt, refusals vs technical failures, the inferred opening, DST.
- `apps/api/src/modules/public-booking/booking-attempts.test.ts`: switch, headers, safe error codes, outage.
- `apps/api/test/reporting/booking-analysis.integration.test.ts`: A–H through the real routes and a real database,
  location separation, measuring off, filters.
- `apps/web/e2e/booking-analysis.e2e.ts`: three guests in the browser (computer, phone, measurement route down),
  the manager's page, the device filter, the "off" state.

## Looking back on a minimum (product owner, 22 Dec 2026)

Refusing a party only counts as missed when the tables that refused it by their minimum then stayed empty. If
larger parties filled them, the minimum was a sound, deliberate choice and there is nothing to advise.

- The watcher gets a `minimum-hindsight` item per party size: past dates (the 28 days before today) on which
  widget attempts of that size got no time because of a table rule (`withheld.table_rule` in the last answer)
  and booked nothing.
- Each such date is computed again with the bookings as they ended up, as if the guest asked at noon the day
  before. A minimum that still keeps times from the party = `missed` (those tables stood empty; guests lost,
  one-click change offered). No such minimum any more = `deliberate` (the tables filled; advice: leave it).
- `minimum-blocks` (dates still to come) says it is still open: the tables may still fill.
- A no-show does not occupy a table here, as in the engine.
