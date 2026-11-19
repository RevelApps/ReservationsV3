# Test strategy

Version 2.0 (2026-11-11). Decision T5: Vitest, Supertest, Testcontainers with
real PostgreSQL, Playwright — mandatory coverage of concurrent bookings,
authorization, tenant isolation, cancellations and rescheduling, time zones and
DST, enforced in CI and at the five human reviews.

## Starting point

The prototype is both the functional specification and the first test suite:
its 1,230 checks (`../../prototype/tests/`, in Dutch — see
`../../prototype/README-EN.md`) describe the desired behaviour. In production
they become **contract tests**: the same scenarios against the real stack.

## Tools and test types

| Type | Tool | Proves | From |
|---|---|---|---|
| Unit | Vitest | domain rules in isolation (capacity, time conversion, matching) | block B01 |
| Integration | Vitest + Testcontainers | module + real PostgreSQL: constraints, RLS, transactions, jobs | block B03 |
| API and contract | Supertest | each endpoint per `../api/API-CONTRACT.md`, including error and conflict codes | block B04 |
| Concurrency | Testcontainers, parallel connections | no double booking, holds, idempotency, version conflicts | block B12 |
| Security | Supertest + Vitest | sign-in, sessions, PIN, step-up, authorization, isolation, rate limits | block B05 |
| Component | Vitest + Testing Library | screens' states and validation display | block B16 |
| End to end | Playwright | user flows through UI and API, in Dutch and English | block B16 |
| Performance | Playwright and API timing | the budgets in `../engineering/PERFORMANCE-BUDGETS.md` | in each block with a budget; all in block B26 |
| Regression | CI | the full suite | every pull request (selected) and nightly (all) |

CI suites carry fixed names (`npm run test:<suite>`): `unit`, `integration`,
`contract`, `concurrency`, `security`, `tenant-isolation`, `migration`, `e2e`,
`performance` (block B01 defines them).

### Suite activation

A suite that runs zero checks never reports green, but suites whose
functionality belongs to a block not yet started cannot have tests yet. The
suite runner (`scripts/run-suite.mjs`) therefore classifies every suite as:

| Result | When |
|---|---|
| **passed** | the suite has test files and they all pass |
| **failed** | the suite has test files and one fails, **or** the suite is required and has no test files |
| **not applicable** | the suite has no test files **and** its activating block has not started |

Rules:

1. Each suite names one activating block in
   `scripts/test-suite-activation.json`. The suite is **required** as soon as
   that block's status in `../../DEVELOPMENT-STATUS.md` is `In progress`,
   `In review` or `Merged`, and stays required from then on.
2. A suite with test files always runs and must pass, whatever its activation.
   "Not applicable" never skips an existing test.
3. Anything unreadable or unknown — a missing status file, a missing activation
   entry, an unrecognised status — makes the suite required (fail closed).
4. No suite activates later than the first block whose CI run selects it
   (`scripts/select_suites.py`); `scripts/validate_docs.py` checks this.
5. There are no permanent exemptions: every "not applicable" ends when its
   block starts, at the latest block B26, which activates the last suite.

**Who maintains it.** The engineer building a block (Claude Code) sets the
block's status in `DEVELOPMENT-STATUS.md` when the block starts, which
activates its suites, and must deliver their tests in that block. Moving an
activating block to a later block needs the product owner's approval in the
pull request. Regression tests: `scripts/tests/suite-activation.test.mjs`
(`npm run test:scripts`, part of `npm run verify`).

## Test databases (block B03)

Integration and migration tests get **one fresh, migrated database per test
file** from `apps/api/test/support/test-database.ts`:

- by default a Testcontainers PostgreSQL 16 container of its own (CI);
- with `TEST_DATABASE_ADMIN_URL` set, a uniquely named database on that
  server — for machines without Docker; migrations and roll-backs are
  serialised with an advisory lock because roles are cluster-wide.

Migrations always run through dbmate. Each run also gets its own login role,
a member of `guestit_app`, so tests query exactly as the application does
(row-level security applies). Databases and logins are removed afterwards.
Two runs side by side never share data (`parallel-runs.integration.test.ts`).

## Tenancy tests (block B04)

HTTP tests start the application with `apps/api/test/support/test-app.ts`. It
binds test-only stand-ins into the identity and permission seams (a header for
the user, explicit memberships) and gives each app its own connection pool.
`memberships: false` keeps the production wiring, in which every protected
route answers 401 until blocks B05/B06. Suites: `*.tenant-isolation.test.ts`
(organisation A never sees or changes B; 404, not 403) and `*.security.test.ts`
(401/403/404, Idempotency-Key, mass assignment, conflicts, concurrent updates).

## Identity tests (block B05)

`identity: 'session'` keeps the real cookie-session identity and binds only
permissions, location memberships (`locationMembers`) and a `FakeClock`, so
expiry, locks, step-up and link lifetimes are tested by moving time, never by
waiting. `test/support/auth-client.ts` is a browser stand-in: it keeps the
`__Host-` cookies (Supertest's own jar drops Secure cookies over HTTP) and
sends the CSRF header. `logs` collects the application's log lines. Suites:
`test/identity/*.integration.test.ts` (sessions, lifetime, rotation,
revocation, reset, password change, email verification, privileges and
row-level security of the identity tables) and `auth.security.test.ts`
(enumeration, brute force and lock email, IP limit, CSRF, PIN rules and
lockout, step-up, the race on reset-token use, the production wiring until
block B06, and a scan of every response, log line, stdout/stderr write and
identity table for passwords, PINs and tokens).

## Authorization tests (block B06)

`memberships: false` runs the production wiring: memberships and roles in
the database decide. `test/support/authz.ts` grants memberships (`grant`,
`grantPlatform`), signs in and parses the matrix of
`docs/security/AUTHORIZATION-MATRIX.md`; `probeController()` adds test-only
routes, one per permission, behind the real guard. Suites:
`test/authorization/authorization-schema.integration.test.ts` (the stored
matrix equals the document, the catalogue is read-only, membership row-level
security and triggers, `app_user_grants`), `authorization.security.test.ts`
(401/403/404, every role against every permission, Floor Staff, organisation
administrators across locations, invitations, the role ceiling, mass
assignment, revocation on live sessions, the last administrator under
concurrency, PIN switching with real memberships, no token in clear) and
`memberships.tenant-isolation.test.ts`. A mutation check (14 deliberate
defects, each caught) was run before review.

## Audit and job tests (block B07)

`test/support/test-worker.ts` runs the worker's job runtime in-process: the
same catalogue, handlers and pg-boss settings, a fake mail transport, a
captured log and a spy error reporter; `test/support/test-jobs.ts` gives the
api-side enqueue. Suites: `test/audit/audit.integration.test.ts` (no
`UPDATE`/`DELETE`/`TRUNCATE`, no access to a partition, a refused audit write
rolls back a location change and onboarding, the audited events, partition
bounds, the retention report deletes nothing),
`audit.tenant-isolation.test.ts` (search scope over HTTP with real sessions:
organisation administrator, location manager, a role without `audit.read`,
another organisation; filters, cursor, window), `test/jobs/jobs.integration.test.ts`
(a job enqueued in a rolled-back transaction never exists or runs; a committed
one runs once and a second run has no effect; reset, lock and invitation
emails end to end with working links; discards; retry → dead letter → alert;
no address, name or token in the worker log) and
`test/database/pgboss.migration.test.ts` (the migration equals the pg-boss
construction SQL; no runtime DDL rights). `packages/backend` has unit tests
for the catalogue, the runtime wrapper, both locale files and a real SMTP
exchange. A mutation check (the audit reach filter removed) was caught.

## Frontend tests (block B16)

Component tests run the real routes with a fake API behind `fetch`
(`apps/web/src/test/harness.tsx`): the auth guard on every route, the way
back after sign-in and no open redirect, a session ended elsewhere, the
location picker and the "not found" answer for a location outside the user's
memberships, the day view in the location's time zone, language switching
that keeps unsaved input and saves the choice, the stored language after
sign-in, a `409` that shows a message and refetches, keyboard operation and
focus restoration of the menus, the inline step-up panel (focus in, Escape,
focus back to the action, the action repeated after confirming), PIN
switching and email links with the token in the URL fragment. Unit tests
cover the API client (CSRF header, `Idempotency-Key` outside `/auth`, which
`401` ends a session, `409` only on changes), error messages, formatting and
browser memory. `src/lib/i18n/used-keys.test.ts` fails when a key the code
uses is missing in either language or a screen holds a hard-coded sentence.

End-to-end tests (`apps/web/e2e/`, Playwright) run the built web app against
the built api on a throwaway database — `TEST_DATABASE_ADMIN_URL` or
Testcontainers, as the integration tests — with the demo seed and fixture
staff (`e2e/support/environment.ts`): sign-in to the empty day view, the
organisation administrator's location picker, keyboard-only sign-in, the
generic wrong-password message, language switching with unsaved input and
the stored language in a fresh browser, a `409`, a session ended from another
browser, and trusting a device with inline step-up followed by a PIN switch.
`E2E_SCREENSHOTS=1` also writes the Dutch and English screenshots of every block
B16 screen for the product owner's review (DR-28).

### Reservation workflow screens (block B17)

Unit tests cover the pure part of the screens
(`apps/web/src/features/reservations/model.test.ts`): which service an
arrival belongs to and the "+1" after midnight, the time list, search and
filters, seat choices, visit steps, the time-matrix window, the wall clock of
an instant on the autumn night, and permissions per location. Component tests
(`reservations.test.tsx`, `waitlist.test.tsx`, fixtures in
`src/test/reservation-fixtures.ts`) cover a double click on save (one request,
one `Idempotency-Key`, also the `requestId`), a refused change, a stale
version, the inline choice of the autumn occurrence, overriding a soft limit
with a reason, Floor Staff's read-only view, status actions, history, the time
matrix and English.

End-to-end (`apps/web/e2e/reservations.e2e.ts`): the environment adds a Floor
Staff person, a floor and services for both demo locations (Utrecht with a
late service past midnight, Amersfoort with an all-day service because the
waitlist offers and seats "now") and 1,000 reservations on one Utrecht day.
The flows: create with a double click, change and history; a refused change;
cancel, restore, no-show, visit and confirming a request; the service view
with an arrival after midnight; the time matrix; the autumn time stored with
the chosen occurrence; Floor Staff, including the API refusing create, change
and cancel; the waitlist; English; the editor at 390, 1024 and 1180 px. The
day-view performance check measures in the browser (frame by frame, so the
test's own polling does not count) from the arrival of the day's data to all
1,000 rows on screen, and from a click to the open editor; each must stay
under 1 s. `E2E_SCREENSHOTS=1` writes the screenshots of block B17
(`e2e/screens-b17.e2e.ts`) to `docs/implementation/screenshots/b17/`.

### Table assignment workflow (block B18)

API (`apps/api/test/assignments/`): integration tests for the provisional and
final state, lock and unlock with their audit, `409 ASSIGNMENT_LOCKED` on a
change that would re-seat a locked reservation, arrival making a table final,
the valid seats of one reservation, the work list over a range or one service,
and walk-ins (best seat, a named seat, nothing free, setting off, outside a
service). Concurrency: two staff members assigning the same table, ten rounds
of it, six walk-ins racing for four tables and a lock racing a move — never a
double occupancy, never a partial write. Security: Floor Staff and read-only
users get `403`, a host may assign, and a missing `Idempotency-Key`, CSRF token
or session is refused. Tenant isolation: another location's assignment or
reservation answers `404`. Performance: the work list (p95 under 800 ms) and
one assignment (p95 under 300 ms). A unit test keeps lock, unlock and
finalising inside the one assignment write path.

Web: unit tests for the work-list periods and sorting, the one-click
suggestion and the floor status per table (`features/assignments/model.test.ts`);
component tests for the work list (sorting, zones, the 100-row cap, one click
with undo, the seat panel, permissions, English), the floor overview, the
walk-in panel (one request with one `Idempotency-Key` on a double click,
nothing free, setting off, Escape) and the provisional and locked marks and
lock in the editor (`assignments.test.tsx`). End-to-end
(`e2e/assignments.e2e.ts`, translated from the prototype's `e2e_toewijzen`):
from the service view to the work list, sorting and filters, one click with
undo, choosing a seat, lock with the API refusing a move and the history,
Floor Staff, a walk-in seated on the floor overview at Amersfoort (open all
day), a free table starting a reservation, and English at 390 and 1024 px.
`E2E_SCREENSHOTS=1` writes the screenshots of block B18
(`e2e/screens-b18.e2e.ts`) to `docs/implementation/screenshots/b18/`.

**Block B20 — optimizer suggestions, locks and decision log (register
DR-86).** API (`apps/api/test/optimizer/decisions.*`): integration — a
decision for every table write (staff booking with the discarded seats and
their reasons, a staff override, an online auto-seat by the guest, a walk-in,
a staff move), "why this table" recorded and computed now, the real outcome
(seated and done, no-show and restore, cancellation), suggestions from the
plan with reason, gain and trigger and nothing changed, ignore hiding until a
new booking changes the plan, apply through the plan application with the
trigger, a closed day, the decision log paged and without personal data, the
optimizer out of time, a late guest as the trigger; security — Floor Staff
and Read Only refused, a Host may ignore but not read the log, Idempotency-Key
and CSRF, the append-only grants; tenant isolation — another tenant's
assignment, reservation and location `404`, row-level security; contract,
migration (up, down, up and the column grants) and performance (a busy day:
p95 under 500 ms; the 150-reservation service measured for information).
Web: `recommendations.test.tsx` (apply, ignore, a stale suggestion, out of
time in English, Floor Staff, "why this table"); end to end
`e2e/recommendations.e2e.ts`; `E2E_SCREENSHOTS=1` writes
`e2e/screens-b20.e2e.ts` to `docs/implementation/screenshots/b20/`.

**Block B21a — reports (register DR-88).** Unit
(`apps/api/src/modules/reporting/report-rules.test.ts`): every definition on a
fixed dataset — settled no-shows, cancellations over all bookings, measured
against planned stay, planned occupancy without cancelled and no-show
bookings, turns per service, repeat visits, weekdays, arrival slots, sources,
empty periods without rates, locations added before rates. API
(`apps/api/test/reporting/`): integration — a cancellation leaves occupancy
(acceptance 1), the day and its service, arrivals, a no-show and a measured
stay today, a repeat guest, no revenue figure (acceptance 2), the period
limits, the cross-location report with a guest counted across locations;
security — Floor Staff refused, a location membership refused the
organisation report (acceptance 5), an organisation-wide grant allowed, no
session; tenant isolation; contract; performance — 54,750 reservations over
365 days within 1 s p95 for the location and the organisation (acceptance 6).
Web: `features/reports/reports.test.tsx`; end to end `e2e/reports.e2e.ts`;
`E2E_SCREENSHOTS=1` writes `e2e/screens-b21a.e2e.ts` to
`docs/implementation/screenshots/b21a/`.

**Block B21b — optimizer KPIs and predictions (register DR-88 c, DR-89).**
Unit (`apps/api/src/modules/predictions/prediction-rules.test.ts`,
`apps/api/src/modules/reporting/optimizer-kpi-rules.test.ts`): party bands,
the median with at least 20 stays, the default source, rates and demand
slots; seat utilization, turn efficiency, fragmentation inside the service
window, the acceptance and override rates, calibration buckets, null instead
of 0 % without data. API (`apps/api/test/predictions/`): integration —
recording in the booking (default only without history, the ids in the
decision log), a change of party size records again, the baseline median of
24 stays, the rates, availability and bookings unchanged by predictions
(acceptance 4), demand slots, the cache refresh, the KPIs (rejected demand,
turn efficiency, calibration, the decision-log counts, no revenue), `422`;
security and tenant isolation (permissions, another organisation `404`);
contract; performance (acceptance 6, in
`test/reporting/reporting.performance.test.ts` on the same seeded year as the
B21a report, `test/reporting/year-of-data.ts`, so the suite seeds one year). The performance suite runs its files one at a time (register DR-90:
`suiteFileParallelism()` in `scripts/vitest-suites.mjs`); its timings are
meaningless under the load of other files. The block B20 decision test now expects
the recorded stay prediction. Web: `apps/web/src/features/predictions/predictions.test.tsx`;
E2E `apps/web/e2e/predictions.e2e.ts`; screenshots
`docs/implementation/screenshots/b21b/`.

**Block B22a — settings and configuration inheritance (register DR-72,
DR-73).** API (`apps/api/test/settings/`): integration — an inherited value
answers its source and HQ's value, a location override wins, reverting
returns to HQ, a changed HQ default reaches every location without an
override (acceptance 1), a location manager cannot change another location
(acceptance 2), a stale version is refused and every change is audited
with before and after. Behaviour (acceptance 3): the inherited lead time
decides online bookings while staff bookings ignore it; the public page shows
the inherited values, the widget, the deposit and the online offers; the
widget's required phone; a settings change never moves an existing
reservation; offers checked on staff and online bookings (days, window,
party sizes, online only, moving a booking out of its window), an HQ offer
switched off for one location only, a booked offer archived rather than
deleted; phases set on a reservation without touching the visit status,
table or capacity; reservation-attribute renames rewriting the stored names
and in-use deletes refused. Security: the permission matrix per route (Floor
Staff and Read Only read phases, attributes and offers; Floor Staff set a
phase, Read Only cannot; a location manager cannot change HQ's defaults), Idempotency-Key and
CSRF on every change, and no personal data in the audit. Tenant isolation:
another organisation's settings, offers, phases and attributes answer `404`,
cannot be booked or set, and row-level security hides their rows. Migration: settings is the latest migration and
up turns values equal to the former defaults into "from HQ" and gives every
location the default phases; down gives a location that follows HQ HQ's
current value as its own and keeps overrides. Contract: the OpenAPI document lists
the new routes and schemas. Performance: six settings reads, p95 under
300 ms. Unit: the offer rules (`offer-rules.test.ts`). The block B15 public
tests send a phone (the widget asks for one by default; their assertions are
unchanged).

Web: component tests (`features/settings/settings.test.tsx`) — the gear
opens the grouped settings menu and leads back; Floor Staff see only what
they may read, read only; a screen the user may not open answers not found;
bookability shows HQ's value, an own value is saved as the full set with the
version and one `Idempotency-Key`, and a stale version reloads with a
message; a phase in use is not deleted; an HQ offer is switched off for the
location only; an offer is created as the form says; HQ's defaults are saved
for the organisation; the reservation editor sets a phase with the version it
shows. The locale test also checks the runtime keys of the settings screens
and skips permission names. End-to-end (`e2e/settings.e2e.ts`): HQ changes a
default, the Utrecht manager sees it from HQ, takes an own value and goes
back; a manager creates a phase and switches it off; Floor Staff read the
phases only and do not open the manager's screens. `E2E_SCREENSHOTS=1`
writes the screenshots of block B22a (`e2e/screens-b22a.e2e.ts`) — every
settings screen in Dutch and English and the top bar at 390 px with the
short language codes (register DR-70) — to
`docs/implementation/screenshots/b22a/`.

**Block B22b — notifications (register DR-74).** API
(`apps/api/test/notifications/`): integration against the real worker
runtime and the mail catcher's capture — the confirmation is queued in the
booking's transaction and sent in the guest's language with its own working
manage link, a rolled-back change leaves no message and no job, a guest
without an address is logged as skipped (acceptance 5); a failing provider
leaves the reservation confirmed, records each attempt and fails after the
last retry, visible in the log (acceptance 5); SMS is off for every new
location and nothing is queued for it, switched on it is logged as
unavailable and never sent (acceptance 6); the reminder waits as a row and
the dispatch sweep sends it 24 hours before, the threshold and the switch
change what is planned, a move replaces it and a cancellation drops it and
sends the cancellation (acceptance 3); a request is acknowledged and its
confirmation plans the reminder; the guest cancels through the e-mail's
link; a waitlist guest with an address is told a table is free with the
answer time; texts follow built-in → HQ → location with revert, refuse a
placeholder the message does not offer, and are audited without the text;
the log is readable with `reservation.read`. Security: Floor Staff and Read
Only read the log but not the texts, a Location Manager changes the
location's texts but not HQ's, Idempotency-Key and CSRF on every text
change, and the log never shows an address or a phone number. Tenant
isolation: another organisation's texts and log answer `404`, this tenant's
log and texts show nothing of another, and row-level security hides
notifications, texts and manage tokens. Migration: up gives existing
locations SMS off and the default message settings and existing waitlist
entries Dutch; down removes the new tables and columns and keeps the rows
(the block B22a settings migration test now steps back past the later
migrations first; its assertions are unchanged). Contract: every
notification endpoint answers its schema and a declared status. Unit
(`packages/backend/src/notifications/notifications.test.ts`): every built-in
text in both languages with the same placeholders (acceptance 7), escaping
in the HTML part and only an http(s) manage link as an anchor, no line break
in a subject, masking, the reminder rule and the short error classes.

Web: component tests (`features/settings/emails.test.tsx`) — the message
switches and the reminder threshold are saved with the full settings and the
version, SMS shows off and says nothing is sent yet; a text is edited with a
field, previewed and saved with its version, an unknown field is refused
before anything is sent, the source is shown and an own text is removed; HQ
edits the organisation's texts; the log shows status, masked recipient and
why a message failed or was not sent, and loads older pages with the
server's cursor; the reservation's Messages tab; automatic checkout on the
stay screen. End-to-end (`e2e/notifications.e2e.ts`): a manager sets the
reminder threshold and an own text and removes it again; a booking with an
address shows its queued confirmation and planned reminder, masked, and
Floor Staff read the log but do not open the e-mail settings. The e2e
environment runs no worker, so sending is covered by the API tests.
`E2E_SCREENSHOTS=1` writes the screenshots of block B22b
(`e2e/screens-b22b.e2e.ts`) to `docs/implementation/screenshots/b22b/`.

**Block B22c — HQ (register DR-75).** API (`apps/api/test/hq/`):
integration with two locations of one organisation — the organisation
administrator books at the second location and the audit row carries that
location and `actor_scope = organisation`, a location manager's action
`location`, system rows none; a custom HQ role with the reservation
permissions but without `reservation.group_manage` reads every location but
gets `403` on create, change and cancel; the day list groups both locations
by name, shows a cancelled booking without counting it, and its totals add
up; the week strip counts covers per date; the sibling settings are on by
default, a hidden location disappears from the other page's suggestions,
switched off none is shown, a stale version is `409`, an id outside the
organisation `422`, both changes are audited and the B22a HQ defaults PUT
keeps the switch. Security: every location role gets `403` on the HQ
routes; Idempotency-Key and CSRF on the PUT; `401` signed out; strict body
and the 500-id limit; the list shows a name but never an address or phone
number. Tenant isolation: another organisation's routes are `404`, its
locations never appear in the list, settings or public suggestions, and it
cannot be hidden. Contract: every answer parses and is declared. Migration:
expand only; existing organisations and locations are switched on, earlier
audit rows have no scope; down removes the columns and functions and keeps
the rows. Unit: `decideFrom` (five cases, including the matrix's
organisation administrator). Web (Vitest): the HQ menu and overview, no
menu for a location membership, one submit creates a location, the
sibling PUT body, the permission mirror and "via het hoofdkantoor" in the
history. E2E (`e2e/hq.e2e.ts`): HQ sees both locations, books at Amersfoort
from the overview and finds the HQ marker in the history; the new-location
form gets the real server's `PUBLIC_SLUG_TAKEN` (a successful create would
change the shared e2e data, and is covered above); sibling links saved and
restored; a location manager has no HQ menu. `E2E_SCREENSHOTS=1` writes the
screenshots of block B22c (`e2e/screens-b22c.e2e.ts`) to
`docs/implementation/screenshots/b22c/`.

## Required in every block

- A negative test per protected route: 401, 403 and 404 (out of scope).
- An isolation test for every new table (organisation A never sees B).
- For every capacity rule, a test that **breaks** the rule and expects the
  right error code.
- An idempotency test for every mutation.
- Every new visible text present in Dutch and English (a CI check).
- Evidence in the pull request: the commands, the counts, a link to the run.

## Required coverage across the product (master § 11)

| Area | Minimum checks | Blocks |
|---|---|---|
| Authentication | password sign-in, PIN switching, idle and absolute expiry, CSRF, step-up, revocation, brute-force limits | B05, B16 |
| Authorization | Floor Staff cannot change or cancel; HQ limited to its group; no cross-tenant read or write | B06, B13, B17, B22 |
| Availability | concurrent last-table booking, hold expiry, requests counting, overbooking margin, no silent reassignment | B12–B15, B18 |
| Time | Amsterdam spring and autumn changes, non-existent and ambiguous times, UTC conversion, cross-location calendar | B09, B13, B17 |
| Booking lifecycle | create, check-in, seat, change and cancel as authorized, audit, notification failure isolated | B13, B15, B17, B22, B37 |
| Campaigns and rewards | daily and campaign caps with real parallel connections (the campaign cap across dates, serialised only by the experience row lock; ADR 0008), pending requests counting, publication and the master switch, large-party requests without offers, the offer rule repeated at booking (`409 EXPERIENCE_UNAVAILABLE`, the guest back at their own time with the details kept), reward warning and keep/drop on a move (audited), party-size floor, redemptions (Floor Staff record, Read only cannot, a correction needs `reservation.modify` and a reason), shown/selected once per session, the confirmation line, tenant isolation and row-level security. `packages/contracts/src/experiences/experiences.test.ts`, `apps/api/src/modules/experiences/experience-rules.test.ts`, `apps/api/test/experiences/` (integration, concurrency, security, tenant isolation, contract), web `public-booking/experiences.test.tsx`, `experiences/experiences.test.tsx`, `settings.test.tsx`, `reports.test.tsx`, `e2e/booking-experiences.e2e.ts` (desktop and 390 px, the switch off) | B32 |
| Files | 10 MB, 10 files, 2 GB, quarantine, fail-closed scan, download permissions; type by content, metadata removed, link expiry and binding. The real storage emulator and ClamAV run in `attachments.storage.integration.test.ts` (Testcontainers, needs Docker; fails without it, never skipped); the e2e suite uses the in-memory doubles in `apps/web/e2e/support/file-doubles.mjs` | B30 |
| Invoice details and paperclip | every field optional, whole-set replace and clear, version and audit without values, search and filter, the guest copy (save, offer, merge, undo, anonymisation), roles (Floor Staff and Read only read only), HQ visibility follows reservation access, nothing reaches the guest (booking page, manage page, e-mails), tenant isolation and row-level security; the paperclip predicate, count and label; the details at 390 px (DR-92). `apps/api/test/invoice-details/` (integration, security, tenant isolation, contract), `invoice.test.tsx`, `e2e/invoice-details.e2e.ts` | B31 |
| Google link (phase 1) | the derived status in every phase-1 state, *Verbonden* only with a real guest booking through the link (never staff-marked: staff writes refuse the Google details), origin `link` and the block-B37 spelling, "I added the link" and its undo, listing-data formats, version checks and audit, pause and switch-off refusing Google-tagged bookings server-side (`409 GOOGLE_PAUSED`) while the plain link books and other restaurants are unaffected, the internal link check and *Niet ingesteld*, the channel report (origins, weekdays, hours, cancellations apart, no revenue), permissions, tenant isolation and row-level security, the OpenAPI contract. `packages/contracts/src/integrations/google.test.ts`, `apps/api/test/google/` (integration, security, tenant isolation, contract), web `settings/google.test.tsx`, `public-booking.test.tsx`, `reservations.test.tsx`, `reports.test.tsx`, `e2e/google.e2e.ts` (desktop and 390 px, the guest on a phone, paused). Concurrency is the one public booking path's (B37 suites); the report card has no browser test because the reports page shows past periods only | B33 |
| External restaurant data | mapping and validation of the normalised models (rejected records name the field and code, never values), the derived sync state, the simulated provider; sync of reference, products and revenue for verified links only, a second run changing nothing, resume from the checkpoint after an outage, rejected records not stopping a run, `record_not_found`, owned location fields overwritten and audited and refused to staff (`409 EXTERNALLY_OWNED`), VAT and KvK read-only; onboarding from a record through the one onboarding service with the external record duplicate signal, the link verified in the same transaction; search and status in the console; the switch off (`503`, nothing enqueued); step-up, permissions, strict bodies and no secrets in responses; tenant isolation and row-level security of the new tables; the OpenAPI contract; a static check that only the adapter, its api module and the worker reference the provider. `packages/contracts/src/integrations/external-restaurant.test.ts`, `packages/backend/src/integrations/external-restaurant/simulated-provider.test.ts`, `apps/api/src/modules/integrations/external-restaurant/boundary.test.ts`, `apps/api/test/external/` (integration, security, tenant isolation, contract), web `admin/admin-links-pos.test.tsx`, `settings/settings.test.tsx`, `e2e/external-data.e2e.ts` (the real worker against the simulated provider; desktop and 390 px). Contract tests against the real sandbox wait for DR-02 | B34 |
| POS walk-in import | the event model and timing window; the secret box (another key, connection or tampered value cannot open it) and the signature; seated on a free named table, unassigned in a zone when taken, unknown or not named, refused when capacity refuses (nothing created), rejected when too old, in the future, invalid or walk-ins are off; a replay returns the first result; no guest data; the event log; rotation and removal; bad, missing, expired or foreign signatures `401` and audited; inactive or unknown connections `404`; step-up and permissions; no secret in answers, audit or logs; the switch off (`503`); tenant isolation and row-level security; parallel deliveries create one walk-in and never share a table; the OpenAPI contract; a static check that the POS code makes no outgoing call. `packages/contracts/src/integrations/pos.test.ts`, `apps/api/src/modules/integrations/pos/pos-walkins.config.test.ts`, `apps/api/test/pos/` (integration, security, tenant isolation, concurrency, contract), web `settings/pos.test.tsx`, `admin/admin-links-pos.test.tsx`, `reservations/reservations.test.tsx`, `e2e/pos-walkins.e2e.ts` (desktop and 390 px). Contract tests against a real POS sandbox wait for DR-03 | B35 |
| Import analysis and mapping | the readers per format against synthetic fixtures (semicolon CSV with BOM, Windows-1252 CSV, XLSX with shared and inline strings, dates, times, formulas and booleans, nested JSON, XML records); refusals: old `.xls`, unknown content, empty, over 10 MB, too many rows or columns, XML with a DOCTYPE or entity, too deep, malformed, zip bombs (declared and lying sizes); schema discovery; normalisation (phone numbers in three notations give one E.164, day-first dates, an unknown status is unmapped, never guessed); masking of every outgoing AI request for every fixture (no name, email, phone or free text; a last check refuses one that slipped through) and nothing of it in the worker's log; AI answers from fixtures — unknown field, SQL and instructions as fields, invented columns, extra keys, duplicate targets, empty and nonsense — rejected whole and nothing stored; phone numbers as party size drop to LOW; with the AI off the manual mapping works; mapping versions append-only (also for the application role); a static check that the modules reading files and AI answers reach no database and the import code builds no SQL from text; `import.execute` only (Host, Floor Staff and Read Only `403`), no session `401`, idempotency and CSRF, no storage `503`; tenant isolation and row-level security; races on analyze and map; the OpenAPI contract; 10,000 rows uploaded, analysed and mapped within 60 s. `packages/backend/src/imports/imports.test.ts`, `apps/api/src/modules/import/import-static.test.ts`, `apps/api/test/imports/` (integration, security, tenant isolation, concurrency, contract, performance), web `settings/import.test.tsx`, `e2e/imports.e2e.ts` (desktop and 390 px, Dutch and English). Acceptance against real export files waits for DR-24; a real AI provider for DR-23 | B23 |
| Import dry run and identity resolution | the synthetic fixture `resolution.csv` against six existing profiles: an exact email and phone link automatically (HIGH, recorded with its signals); email and phone of two profiles, and a phone of a profile with another email, are conflicts and a phone of two profiles is ambiguous — never chosen; rows of one guest grouped in the file (never on the name); a time on the night the clocks go back has two readings and waits, one that does not exist is invalid; history; table taken, blocked or not found; a zone name; duplicates in the file; an unknown status; a row without contact. A before/after comparison of every domain table for the dry run and for decisions (acceptance 3); the preview equals the count of the stored plans, also after decisions (acceptance 4); dietary values only with `import.dietary` and recorded on the job (acceptance 5; a Location Manager `403`, nothing recorded); a merge only with `guest.merge`; decisions that do not fit the row refused and nothing stored; a new dry run gets the next number and earlier rows stay; occupancy choice skip; a missing file fails once; no value from the file in the log or error answers; tenant isolation (another organisation's profiles are never candidates), row-level security and no DELETE; races on the request, the worker and the decisions; the OpenAPI contract; 10,000 rows against 2,000 profiles within 120 s (acceptance 6). `packages/backend/src/imports/resolution.test.ts`, `apps/api/test/imports/resolution.*.test.ts`, web `features/import/dry-run.test.tsx`, `e2e/import-dry-run.e2e.ts` (desktop and 390 px, Dutch and English) | B24 |
| Import commit, rollback and reconciliation | the fixture `resolution.csv` committed after its dry run: guests created, linked, filled and merged, reservations with tables, without a table and as history, skipped and failed rows with codes, the dietary line only with the permission, nothing sent or predicted (no notification, e-mail or prediction rows), provenance per object, audit; reconciliation without and with a difference; a commit stopped after one batch resumes without duplicates (acceptance 1); a table taken since the dry run follows the choice; the rollback reverts only its own changes and skips what a person changed or booked since, reported (acceptance 2), archives guests (hidden from search, readable with status archived) and undoes merges; rolled-back reservations count in no report or prediction while imported history does; the same file `409 DUPLICATE_IMPORT` unless confirmed, a rolled-back one does not count (acceptance 3); report JSON and CSV without personal data; the api job path end to end; permissions (`import.execute`, `guest.merge` for a planned merge), session, idempotency, CSRF and a required reason; tenant isolation through both URLs, a job with another tenant's scope writes nothing, provenance under row-level security without DELETE (acceptance 5); races of commit and rollback requests, two runners on one job, a staff booking racing the import for one table; the OpenAPI contract; the migration's checks and its down step; 1,000 rows committed and rolled back within 30 s each (acceptance 6). `packages/backend/src/jobs/jobs.test.ts` (the api runs only the import jobs), `apps/api/src/modules/import/import-static.test.ts`, `apps/api/test/imports/commit.*.test.ts`, web `features/import/commit.test.tsx`, `e2e/import-commit.e2e.ts` (desktop and 390 px, Dutch and English) | B25 |
| Messaging providers | the webhook model, opt-out words, SMS segments (GSM-7 and UCS-2) and the usage months; the provider switch (refused in production); the built-in SMS texts (opt-out line, at most two segments); an SMS sent only while the switch is on and the guest has not opted out; a delivery report sets delivered or undelivered once, a repeated or older report changes nothing, an unknown message is ignored; segments counted once per message; the ledger equals a fixture provider report; the month closes on the 5th, a closed month cannot change (also for the database owner) and a late report counts in the current month; a STOP reply stores a withdrawn consent event and the next booking gets e-mail but no SMS, staff consent lets SMS through again; a provider outage retries, ends failed and leaves the reservation confirmed; missing, expired, wrong or tampered signatures `401` and audited, another provider `404`, without a provider `503`; no phone number, reply text or secret in answers, audit or logs; the report for `platform_admin` only; tenant isolation, row-level security and append-only events; parallel deliveries of one report apply it once; the OpenAPI contract; the daily close job is scheduled. `packages/contracts/src/integrations/messaging.test.ts`, `packages/backend/src/notifications/messaging.test.ts`, `packages/backend/src/jobs/jobs.test.ts`, `apps/api/test/messaging/` (integration, security, tenant isolation, concurrency, contract), web `admin/sms-usage.test.tsx`, `settings/emails.test.tsx`, `e2e/messaging.e2e.ts` (desktop and 390 px, Dutch and English). Contract tests against real provider sandboxes wait for DR-06; the staging evidence of SPF, DKIM and DMARC waits for DR-07 | B36 |
| Integrations | credentials, tenant linking, mapping, replay, retries, malformed events | B34, B35, B36 |
| Notifications | language, retries, webhook authenticity, SMS segments, booking survives send failure | B22, B36 |
| Trials and privacy | 30-day trial, 7-day grace, read-only, notice and export, deletion, anonymisation | B08, B28 |
| Delivery | CI checks, staging isolation, safe migrations, rollback, restore drills | B02, B26 |

## What a test must never be

- Always passing (`or true`, an empty assertion). Carry over the prototype's
  static check for this.
- A test that uses the production function both to compute and to expect.
  Expected outcomes come from explicit test data.
- A suite that runs zero checks and reports green.
- Weakened, skipped or deleted to make a change pass.

## Reusing the prototype tests

| Prototype suite | Becomes in production |
|---|---|
| `t_capaciteit`, `t_dienstid`, `t_ronde13` | unit and integration tests of capacity and services (blocks B09, B12) |
| `t_middernacht`, `t_diensten` | business date and channel policy (block B09) |
| `acc`, `tregr`, `e2e_flows` | the reservation workflow (blocks B13, B17) |
| `e2e_kalender`, `t_widget8` | availability contract tests (blocks B14, B37) |
| `e2e_annuleren` | guest self-service (blocks B15, B37) |
| `e2e_toewijzen`, `e2e_combinaties` | assignment and combinations (blocks B10, B18) |
| `klem`, `a11y`, `tfase3`, `tfase5` | accessibility and responsiveness (blocks B16, B17, B37) |
| `t_prestatie` | the performance suite (block B26) |

## Browsers and devices

Playwright on Chromium in every pull request; Chrome, Edge, Firefox and Safari
(macOS and iPadOS) plus physical iPads and phones before launch (block B26,
register DR-25). The prototype was tested in Chromium only.

**Release run (block B26).** `npm run test:e2e:browsers` runs the whole
end-to-end suite once per browser — Chromium, Firefox, WebKit (Safari's
engine), and the installed Chrome and Edge — and prints PASS, FAIL or
NOT RUN per browser. `E2E_BROWSERS=<name>` picks one browser for a single
run; the configuration refuses two at once, because the specs share one
throwaway database per run. WebKit runs the preview over HTTPS with a
throwaway self-signed certificate (`playwright.config.ts`): the session
cookies are `__Host-` and `Secure`, and WebKit, like Safari, refuses a Secure
cookie on plain HTTP — the cookies stay as in production rather than being
weakened for the test. `E2E_HTTPS=1` does the same for any browser.

What a desktop engine cannot show is checked by hand on devices
(`../implementation/DEVICE-CHECKLIST.md`): iPadOS Safari and phones, touch
and the on-screen keyboard, a real clipboard paste (the Firefox test pins
the data of a synthetic paste event, which Firefox would otherwise replace),
and Edge where it is not installed on the build machine.

## Non-deterministic components

AI mapping and predictions are not reproducible bit for bit. Test the
boundaries, not the creativity:

| Component | What to test | How |
|---|---|---|
| AI mapping | invalid output is rejected; masking happens | fixture answers with an invented field, an injection and an empty answer; inspect outgoing payloads |
| AI mapping | the pipeline works without AI | AI layer off → manual mapping |
| Entity resolution | threshold behaviour | fixed fixtures: exact email, name only, conflicting signals |
| Migration service | AI never writes | static dependency check plus a malicious proposal |
| Constraint engine | equals reservation validation | property-based test both ways |
| Optimizer | reproducibility, limits, advice only | golden datasets, fixed version, locks and cutoff |
| Predictions | fallback and no influence on bookings | model off → baseline; a no-show score never touches a booking |
| Decision log | completeness | every decision has candidates, scores, versions and the outcome |
