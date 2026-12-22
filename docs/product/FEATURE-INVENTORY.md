# Feature inventory

Version 2.0 (2026-11-11). Changed by the decisions of 2026-11-11: sign-in
(AUTH-001, AUTH-007), new identity features (AUTH-009, AUTH-010), notification
policy (SYS-001), deposits (SET-007), and the features added in v2.0 at the end
of this file (FEAT-002 to FEAT-009, Guestit Admin, external data,
localization). Deferred items are listed in
`../implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md`. Nothing here is
implemented in production code yet.

All capabilities from the prototype, with stable IDs. The IDs never change;
they are the key in `FEATURE-MATRIX.md` and
`../implementation/TRACEABILITY-MATRIX.md`.

**Status values:** `PROTOTYPE VERIFIED` (working and tested in the prototype) ·
`CONTRACT ONLY` (specified, not yet working) · `NEW IN PRODUCTION` (does not
exist yet, must be built) · `NEW IN V2.0` (added by the decisions of
2026-11-11 or by an approved feature specification) · `DEFERRED` (not in V1) ·
`PENDING` (built only after an external dependency is verified). Every status
refers to the prototype or the specification; **no feature is implemented in
production code yet.**

Common rules that apply to **every** feature and are not repeated below:
- every call runs within an organisation and location scope
  (`../multistore/MULTI-TENANT-ARCHITECTURE.md`);
- the backend authorizes every action itself; hiding in the frontend is not
  security (`../security/AUTHORIZATION-MATRIX.md`);
- input validation happens server-side regardless of the client
  (`../api/API-CONTRACT.md`);
- mutations are idempotent on `requestId` and return stable error codes
  (`../architecture/CONCURRENCY-AND-TIME.md`);
- every mutation writes an audit event (`../database/DATA-MODEL.md`,
  AuditEvent).

---

## Domain: Reservations (RES)

### RES-001 — Create reservation (host stand)
- **Role:** host, reservation manager · **Permission:** `reservation.create`
- **Description:** a staff member records a reservation with date, time, party
  size and optionally a table or zone.
- **Business rules:** PRODUCT-DECISIONS §1–§5; capacity at three levels (§4);
  without a table a zone is mandatory; the server decides authoritatively.
- **Inputs:** date, time, pax, seatId or zoneId, guest (name, phone, email),
  note, tags, source, offerId.
- **Outputs:** reservation with id, businessDate, service, status
  `confirmed`/`request`.
- **Validations:** service open for the channel, lead time, horizon, table
  free including turn time, table size, zone capacity, service limit.
- **Dependencies:** SVC-001, CAP-001..003, TABLE-001, GUEST-001.
- **API:** `POST /reservations` · **Entities:** Reservation, Guest.
- **UI states:** empty draft, validating, error per field, override prompt,
  saved, undo.
- **Edge cases:** service past midnight; double click; the last seat taken
  concurrently by someone else (`CAPACITY_CHANGED`); party larger than the
  online maximum.
- **Errors:** `closed`, `outside-service`, `lead`, `horizon`, `arrival-cap`,
  `service-cap`, `zone-cap`, `too-small`, `overlap`, `no-table`, `no-zone`.
- **Audit:** `reservation.create` with before `null`.
- **Tests:** `acc`, `t_capaciteit`, `e2e_flows`, `t_ronde13` §8/§9.
- **Acceptance:** a booking exceeding the service limit is refused with
  `service-cap`; with a valid override it is accepted **and** audited; the same
  `requestId` returns the same reservation.
- **Status:** PROTOTYPE VERIFIED

### RES-002 — Create reservation (guest, online)
- **Role:** guest · **Permission:** none (public, per location)
- **Description:** booking through the widget: party, date, time, details.
- **Business rules:** online channel window (§2), lead and horizon, offer
  mandatory when configured, marketing consent optional.
- **API:** `GET /availability`, `POST /reservations` (channel `online`).
- **Edge cases:** double click on confirm; failed deposit; a party above the
  online maximum becomes a request (RES-014).
- **Audit:** `reservation.create` with actor type `guest`.
- **Tests:** `e2e_instellingen`, `e2e_kalender`, `t_widget8`.
- **Acceptance:** a double click produces exactly one reservation; a failed
  deposit produces none.
- **v2.0:** no deposit is collected online in V1 (decision B19), so the
  failed-deposit criterion applies after launch. Built in blocks B15 (API) and
  B37 (public booking pages).
- **Status:** PROTOTYPE VERIFIED

### RES-003 — Change reservation (date, time, party)
- **Permission:** `reservation.modify` · **API:** `PATCH /reservations/:id`
- **Business rules:** any change touching capacity re-runs the full check; a
  refused change leaves the reservation entirely intact (§4, §6).
- **Edge cases:** moving between services and to another businessDate;
  simultaneous change by a second staff member (`STALE_VERSION`).
- **Tests:** `t_capaciteit`, `acc`, `e2e_flows`. **Status:** PROTOTYPE VERIFIED

### RES-004 — Cancel reservation
- **Permission:** `reservation.cancel` · **API:** `POST /reservations/:id/cancel`
- **Business rules:** frees service, zone and table capacity immediately;
  cancelled never counts; cancelling again is idempotent.
- **Tests:** `t_dienstid` §I, `e2e_toewijzen`. **Status:** PROTOTYPE VERIFIED

### RES-005 — Record a no-show
- **Permission:** `reservation.cancel`
- **Business rules:** amount = `noShowFee × pax`, basis recorded in the audit.
- **Tests:** `e2e_flows` §9. **Status:** PROTOTYPE VERIFIED

### RES-006 — Track visit status (expected → arrived → seated → finished)
- **Permission:** `reservation.service` (modified in v2.0, decision B3: Floor
  Staff may check guests in and seat them; was `reservation.modify`)
- **Business rules:** booking status and visit status are two axes; reverting
  is refused when the table is meanwhile occupied.
- **Tests:** `acc`, `tregr`. **Status:** PROTOTYPE VERIFIED

### RES-007 — Automatic checkout
- **Business rules:** exactly the configured interval after the planned end
  time; idempotent; works across the day boundary.
- **Production:** server-side job in the location timezone (`CONTRACT ONLY`
  for the job, behaviour PROTOTYPE VERIFIED). **Tests:** `t_middernacht`.

### RES-008 — Register a walk-in
- **Permission:** `reservation.create` + `table.assign`
- **Tests:** `e2e_instellingen` §4. **Status:** PROTOTYPE VERIFIED

### RES-009 — Manage the waitlist
- **Description:** put a guest on the list, offer a table, process the answer,
  convert to a reservation. **Tests:** `acc` §20/21.
- **Status:** PROTOTYPE VERIFIED

### RES-010 — Search and filter reservations
- **Description:** search by name, table or phone; filters on status, visit
  status, zone and "no table yet". **Status:** PROTOTYPE VERIFIED

### RES-011 — Day view (list and time matrix)
- **Description:** one calendar day; dragging and resizing in the matrix.
- **Tests:** `tfase7`, `e2e_apparaten`. **Status:** PROTOTYPE VERIFIED

### RES-012 — Service view
- **Description:** one service, including arrivals after midnight marked "+1"
  and planned departure; totals and filters follow the service.
- **Tests:** `e2e_dienst`, `e2e_dienstid`. **Status:** PROTOTYPE VERIFIED

### RES-013 — Guest manages their own reservation (self-service)
- **Business rules:** 128-bit token; free cancellation up to and including
  exactly `cancelHrs` hours before arrival; after that, referral to the
  restaurant.
- **API:** `GET /manage/:token`, `POST /manage/:token/cancel`.
- **Security:** store the token hashed, expiry, rate limiting.
- **v2.0:** the manage page shows the reservation type's name (decision B13)
  and uses the guest's language. Built in blocks B15 (API) and B37 (page).
- **Tests:** `e2e_annuleren`. **Status:** PROTOTYPE VERIFIED

### RES-014 — Booking request for large parties
- **Business rules:** larger than the online maximum arrives as `request`,
  without a table but with a zone; the team judges service and arrival limits.
- **Tests:** `e2e_instellingen` §1. **Status:** PROTOTYPE VERIFIED

---

## Domain: Capacity (CAP)

### CAP-001 — Enforce the service limit
- **Business rules:** §4; counts all guests of the operational service
  regardless of channel; overridable with `reservation.overbook` and an audit
  record.
- **Tests:** `t_dienstid`, `t_ronde13` §4. **Status:** PROTOTYPE VERIFIED

### CAP-002 — Enforce zone capacity
- **Business rules:** highest simultaneous load, with and without a table,
  including turn time; the margin applies only without a table.
- **Tests:** `t_capaciteit`, `e2e_capaciteit`. **Status:** PROTOTYPE VERIFIED

### CAP-003 — Enforce table occupancy
- **Business rules:** hard, never overridable; a combination blocks its
  underlying tables. **Tests:** `t_capaciteit`, `tregr`.
- **Status:** PROTOTYPE VERIFIED

### CAP-004 — Overbooking margin per zone
- **Business rules:** 0–30%, only for bookings without a table, with a global
  master switch. **Permission:** `capacity.modify`.
- **Tests:** `e2e_overboeken`. **Status:** PROTOTYPE VERIFIED

### CAP-005 — Arrival pacing per time window
- **Description:** maximum guests per quarter hour or per window.
- **Tests:** `t_inst`. **Status:** PROTOTYPE VERIFIED

### CAP-006 — Compute availability
- **Description:** per day and per time, per channel and party size;
  indicative in the client.
- **API:** `GET /availability`, `GET /availability/month`.
- **Tests:** `e2e_kalender`, `t_widget8`. **Status:** PROTOTYPE VERIFIED

### CAP-007 — Capacity override with a reason
- **Business rules:** overridable codes are `outside-service`, `arrival-cap`,
  `service-cap`; table and zone limits never.
- **Audit:** `capacity.override` with a mandatory reason.
- **Status:** PROTOTYPE VERIFIED (mandatory reason: `NEW IN PRODUCTION`)

### CAP-008 — Capacity claim separate from table assignment
A reservation claims service and zone capacity even without a (final) table.
**Acceptance:** capacity is correct even when no reservation has a final
table. **Status:** `NEW IN PRODUCTION`

---

## Domain: Services and time (SVC)

### SVC-001 — Manage week services (name, times, active)
- **Permission:** `settings.modify` · **Business rules:** §1.
- **Status:** PROTOTYPE VERIFIED

### SVC-002 — Channel policy per service
- **Business rules:** §2 and §3 (inherit / own / closed, clamped to the
  service). **Tests:** `t_ronde13` §1, `e2e_ronde13`.
- **Status:** PROTOTYPE VERIFIED

### SVC-003 — Capacity limit per service
- **Business rules:** inherit / own / unlimited. **Status:** PROTOTYPE VERIFIED

### SVC-004 — Date exception (close or amend times, per channel)
- **Business rules:** takes precedence over the week policy (§2).
- **Tests:** `t_ronde13` §2. **Status:** PROTOTYPE VERIFIED

### SVC-005 — Services past midnight and businessDate
- **Business rules:** §5; absolute minutes; priority on overlap.
- **Tests:** `t_middernacht`, `t_ronde13` §3. **Status:** PROTOTYPE VERIFIED

### SVC-006 — Archive a service
- **Business rules:** §7; not bookable, still classifying and counting.
- **Tests:** `t_ronde13` §7. **Status:** PROTOTYPE VERIFIED

### SVC-007 — Stay duration per party size and turn time
- **Status:** PROTOTYPE VERIFIED

---

## Domain: Floor (TABLE)

### TABLE-001 — Manage zones (including archiving)
### TABLE-002 — Manage tables (name, seats, bookable online, archiving)
### TABLE-003 — Manage table combinations (through `tableIds` only)
### TABLE-004 — Assign a table to a reservation
- **Business rules:** assigning consumes no extra guest capacity; proposals
  show only what the engine accepts.
### TABLE-005 — "To be assigned" work list with a "this service" filter
### TABLE-006 — Floor overview (map with status)
- **Permission:** `table.assign` (004/005), `settings.modify` (001–003).
- **Tests:** `e2e_combinaties`, `e2e_toewijzen`, `t_ids`.
- **Status:** all PROTOTYPE VERIFIED

### TABLE-007 — Provisional table plan visible to the team
### TABLE-008 — Manage table blocks (maintenance, private hire)
### TABLE-009 — Table attributes (window, wheelchair accessible, quiet)
- **Permission:** `table.assign` (007), `settings.modify` (008, 009).
- **Acceptance:** attributes act as a hard requirement when the reservation
  requires them (accessibility) and otherwise as a preference in the score.
- **Status:** `NEW IN PRODUCTION`

---

## Domain: Guests (GUEST)

### GUEST-001 — Create and link a guest profile
- **Business rules:** match on email or phone, never on name alone.
### GUEST-002 — Guest attributes and preferences
### GUEST-003 — Guest history and repeat visits
### GUEST-004 — Record marketing consent
- **Permission:** `guest.read`, `guest.modify`, `guest.export`.
- **Privacy:** see `../security/SECURITY-PLAN.md` (retention, export,
  deletion). **Status:** PROTOTYPE VERIFIED

---

## Domain: Configuration (SET)

### SET-001 — Reservation rules (lead, horizon, maximum party, slot length)
### SET-002 — Opening hours and closing days
### SET-003 — Booking widget (style, requested fields, show offers)
### SET-004 — Offers (time window, party size, channel, usage)
### SET-005 — Email and SMS templates
### SET-006 — Reservation attributes and phases
### SET-007 — No-show and deposit settings
- **Permission:** `settings.modify` · **Audit:** `settings.update`
- **V2.0 (decision B19):** the data model is deposit-ready (deposit required,
  amount, status `none|required|waived`); **no online payment in V1**. The
  RES-002 criterion "a failed deposit produces none" applies once online
  payments go live after launch (register DR-12).
- **Status:** PROTOTYPE VERIFIED (actual sending: CONTRACT ONLY)

---

## Domain: Reporting (REP)

### REP-001 — Daily report (guests, no-shows, cancellations, occupancy)
### REP-002 — Occupancy and table turn per service
### REP-003 — Repeat visits
### REP-004 — Cross-location reporting
- **Permission:** `report.read` (organisation scope for REP-004)
- **Status:** REP-001..003 PROTOTYPE VERIFIED; REP-004 `NEW IN PRODUCTION`
- **Gift cards (FEAT-025 handover item 12, register DR-171 g):** a gift card section in Reports and in the HQ report — sold (gift cards and packages apart), redeemed, reversed, expired, cancelled, the outstanding liability reconciled as issued − redeemed + reversed − expired − cancelled, per product, twelve months, packages booked with a code; `report.read` plus `giftcard.read`; no VAT computed. `NEW`

---

## Domain: Identity and access (AUTH)

### AUTH-001 — Sign-in with email and password (modified in v2.0, decision B1; was passwordless)
### AUTH-002 — Session management, rotation and sign-out
### AUTH-003 — Revoke sessions and devices
### AUTH-004 — Invite a user to an organisation or location
### AUTH-005 — Remove or deactivate a staff member
### AUTH-006 — Assign roles and permissions (capability-based)
### AUTH-007 — Password reset and email change (modified in v2.0; recovery is a password reset)
### AUTH-008 — Detect and throttle suspicious sign-ins
### AUTH-009 — Step-up re-confirmation for sensitive actions (new in v2.0, decision B2)
### AUTH-010 — Personal PIN quick switch on trusted shared devices (new in v2.0, decisions B1, B15)
- **Status:** all `NEW IN PRODUCTION` — rules, defaults and audit events in
  `../security/AUTHENTICATION.md`; roles in
  `../security/AUTHORIZATION-MATRIX.md` (including Floor Staff, B3). Block B05.
- **Acceptance (summary):** a wrong password and an unknown address give the
  same answer; 5 failures lock the account temporarily; sessions end after 7
  idle days and at 30 days; a PIN works only on a trusted device of the user's
  location and never for a sensitive action; 5 wrong PINs disable PIN on that
  device until a password sign-in; step-up is asked for every sensitive action
  and holds for 10 minutes; password reset revokes all sessions.
- The prototype only has a simulated role switch with permission keys; that is
  not security.

---

## Domain: Multi-store and HQ (HQ)

### HQ-001 — Manage an organisation with several locations
### HQ-002 — Create and configure a location
### HQ-003 — Inherit configuration from HQ with a local override
### HQ-004 — Location switcher for users with access to several locations
### HQ-005 — Shared guest data within an organisation
- **Status:** `NEW IN PRODUCTION`; model and rules in
  `../multistore/MULTI-TENANT-ARCHITECTURE.md`. The prototype carries
  `locationId` everywhere but has no management screens.

---

## Domain: Import (IMPORT)

### IMPORT-001 — Upload a file (CSV, XLSX) and detect the format
### IMPORT-002 — Map columns to the canonical schema
### IMPORT-003 — Row validation and error report
### IMPORT-004 — Duplicate detection (guests and reservations)
### IMPORT-005 — Dry run with preview and conflicts
### IMPORT-006 — Run the import as a job with progress
### IMPORT-007 — Preserve provenance (`externalSystem`, `externalId`, `importJobId`)
### IMPORT-008 — Rollback or compensation of an import job
### IMPORT-009 — Download the import report
### IMPORT-010 — Adapters for specific external platforms
- **Permission:** `import.execute` · **Status:** `NEW IN PRODUCTION`, except
  IMPORT-010, which is **DEFERRED** in V1 (decision B15; register DR-13).
- Full design: `../ai/IMPORT-PIPELINE.md`. Built in blocks B23–B25.

---

## Domain: AI migration (AIMIG)

Architecture: `../ai/AI-MIGRATION-ARCHITECTURE.md`. Rules for technique
selection and the AI boundary: `../ai/AI-GOVERNANCE.md`. Every feature below
is `NEW IN PRODUCTION`, permission `import.execute`, scope organisation +
location.

### AIMIG-001 — Source analysis and schema discovery
Format, encoding, sheets, columns, inferred types and sample values from CSV,
XLS/XLSX, JSON and XML. **Acceptance:** an unknown file yields a
`SourceSchema` with type, fill rate and uniqueness per column; unsupported
formats are refused with an explanation. **Tests:** unit per format +
fixtures.

### AIMIG-002 — AI semantic mapping with confidence
A proposal for field and value mapping, with a score and rationale.
**Business rules:** output is untrusted; strict schema; allowlist of target
fields. **Acceptance:** a model answer with an unknown target field is
rejected and produces no mapping; if the AI layer is unavailable, manual
mapping is possible.

### AIMIG-003 — Deterministic mapping validation
Schema, types, mandatory fields, sample over N rows. **Acceptance:** a mapping
that fails on the sample drops to LOW and goes to review.

**Rule (register DR-178 i; decision by Alex RS, 20 Dec 2026):** an invalid
value mapping in an AI answer (a column that is not in the file or not mapped
to status or language, or a value outside that field's allowed values) is
dropped on its own. That source value stays not yet mapped for the person to
decide; the column mappings and the other valid value mappings stay, and the
AI outcome stays `proposed`. Only the number of dropped value mappings is
logged. Every other violation (unknown field, unknown column, the same target
twice, an answer outside the schema) still rejects the whole answer.

### AIMIG-004 — Normalisation (phone, date/time, status, text)
E.164, timezone of the target location, status mapping through a table.
**Acceptance:** `00316…`, `06…` and `+316…` produce the same normalised value;
an unknown status yields `unmapped_value`, never a guess.

### AIMIG-005 — Entity resolution (guest recognition)
Several weighted signals; never merge automatically below the threshold.
**Acceptance:** an exact match on email or normalised phone gives HIGH and is
merged automatically; name similarity alone gives MEDIUM and goes to review;
every merge is recorded in provenance.

### AIMIG-006 — Duplicate detection for reservations
On `externalSystem`+`externalId` and on (guest, date, time, party size).
**Acceptance:** offering the same file twice warns and creates no second
reservation.

### AIMIG-007 — Relation reconstruction
Guest ↔ reservation ↔ visit history ↔ table/area ↔ tags, notes, preferences,
channel, status, cancellation, no-show. **Acceptance:** an unknown table name
produces a reservation without a table plus a notice; a table is never created
from import data.

### AIMIG-008 — Confidence model and exception-based review
HIGH automatic, MEDIUM as a proposal, LOW/CONFLICT requires a human.
**Acceptance:** at 97.8% automatic mapping the user sees only the remaining
cases, grouped by cause.

### AIMIG-009 — Import preview with figures and consequences
Records, unique guests, importable reservations, duplicates, conflicts,
invalid records, mapping percentage, warnings. **Acceptance:** the preview is
identical to what a commit would do (the same dry-run results).

### AIMIG-010 — Controlled write by the Migration Service
Deterministic, transactional, with tenant and location scope, business rules,
referential integrity and idempotency. **Acceptance:** no code path exists in
which model output executes a query (checked statically in review).

### AIMIG-011 — Resumable jobs, retry and rollback
Batches with their own commit, resume after an abort, rollback of exactly what
the job created. **Acceptance:** an aborted job resumes without duplicate
records; rollback cancels the created reservations and archives the created
guests.

### AIMIG-012 — Provenance and audit
`externalSystem`, `externalId`, `importJobId`, merge decisions with signals
and score, model version. **Acceptance:** for every imported record the origin
and the decision are retrievable.

### AIMIG-013 — Post-import reconciliation and report
Source totals against imported records; downloadable report with errors.
**Acceptance:** differences are reported, not omitted.

### AIMIG-014 — Adapters for known platforms
An optional layer mapping a known export directly onto the canonical schema
(replacing AIMIG-002 for that source). **Status:** DEFERRED in V1 (decision
B15; register DR-13); the core stays system-agnostic.

---

## Domain: Table optimization (OPT)

Architecture: `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md`. Apart from OPT-001,
every feature below is `NEW IN PRODUCTION`: the optimizer is not part of the
prototype.

### OPT-001 — Constraint engine (valid assignments)
Deterministic; the same rules as reservation validation. **Permission:**
internal. **Acceptance:** the engine never returns an assignment validation
would refuse; if it fails, nothing is assigned. **Tests:** reuse
`t_capaciteit`, `tregr`. **Status:** partly PROTOTYPE VERIFIED (the rules
exist), the engine itself `NEW IN PRODUCTION`.

### OPT-002 — Scoring model with visible weights
Components from `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §2, configurable
per location. **Acceptance:** the same input with the same `optimizerVersion`
gives the same outcome; every score breaks down into components.

### OPT-003 — Planning a whole service
Optimising across all reservations of a service, not per booking.
**Acceptance:** a plan respects every hard constraint and measurably improves
the score over first-fitting-table.

### OPT-004 — Provisional versus final assignment
Capacity claim, provisional assignment, cutoff, final assignment.
**Acceptance:** a booking far ahead claims capacity without a final table;
after the cutoff the optimizer changes nothing by itself.

### OPT-005 — Replanning on events
Triggers from `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §5, as suggestions
(decision B11). **Acceptance:** nothing changes without a staff confirmation; a
confirmed assignment is never moved silently, and nothing affecting the guest
changes. Automatic replanning after a settings change is deferred (decision B15).

### OPT-006 — Recommendations with explanation and one-click apply
**Acceptance:** every recommendation names the reservation, from-table,
to-table, reason and effect; ignoring one is recorded.

### OPT-007 — Manual assignment, lock and unlock
**Permission:** `table.assign`, `table.lock`. **Acceptance:** a locked
assignment is never moved by the optimizer; unlocking needs the same
permission and is audited.

### OPT-008 — Explainability (decision metadata)
Candidates, discard reasons, score components, predictions used, versions.
**Acceptance:** for every assignment you can retrieve why the alternatives
were discarded.

### OPT-009 — Decision log and learning loop
All fields from `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §8, including real
arrival, seating and departure. **Acceptance:** for every optimizer decision,
plan versus reality is comparable afterwards.

### OPT-010 — Optimizer KPIs
§9; RevPASH only with reliable revenue data. **Acceptance:** without POS data
the screen omits the RevPASH KPI rather than showing an estimate.

### OPT-011 — Configuration per location (weights, cutoff, mode)
**Permission:** `optimizer.configure`. The only mode in V1 is advice (decision
B11). **Acceptance:** a location may deviate
from the organisation default; the values used are recorded in the decision
log.

### OPT-012 — Temporarily take a table out of service (block)
**Acceptance:** a blocked table drops out of the valid solutions and existing
reservations on it are shown as a conflict, not moved.

### OPT-013 — The watcher: read-only advice on tables and their rules (FEAT-037)
**Permission:** `report.read`. Register DR-197. **Acceptance:** per period it shows
advice on tables, combinations and online rules with the figures behind it;
nothing changes without a confirmed action.

---

## Domain: Prediction (PRED)

Architecture: `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §3. All features
`NEW IN PRODUCTION`; until models exist they deliver historical baselines.

### PRED-001 — Stay-duration prediction
Influence: may adjust the planned duration within the min/max of the stay
rules; visible in the UI. **Acceptance:** without a model the service falls
back to the historical baseline and then to the configured default duration.

### PRED-002 — Demand prediction per date, time slot, party size and area
Influence: feeds `futureValue` in the score. **Acceptance:** a prediction
never blocks a booking.

### PRED-003 — No-show prediction (advisory)
**Acceptance:** a confirmed reservation is never automatically ignored, moved
or double-booked on the basis of this score.

### PRED-004 — Cancellation probability (advisory)
Same rule as PRED-003.

### PRED-005 — Calibration and model versioning
Measure predicted versus actual per location; every prediction carries
`modelVersion`. **Acceptance:** calibration figures are retrievable per
location.

---

## Domain: Audit and system (AUDIT / SYS)

### AUDIT-001 — Record every mutation with actor, time, before and after
### AUDIT-002 — Search and filter the audit log
### AUDIT-003 — Show history inside the reservation editor
- **Permission:** `audit.read` · **Status:** PROTOTYPE VERIFIED (append-only
  storage: `NEW IN PRODUCTION`)

### SYS-001 — Send email and SMS with delivery status
### SYS-002 — Scheduled jobs (auto checkout, day rollover, reminders)
### SYS-003 — Health, metrics and structured logging
- **Status:** `NEW IN PRODUCTION`; the prototype simulates sending.
- **V2.0 (decisions B18, T15, T6, T13):** email on by default; SMS per
  location, **off by default**; templates in Dutch and English, sent in the
  guest's language; delivery status from authenticated provider webhooks;
  retries with backoff through pg-boss; a failed message never changes or
  cancels a committed reservation. Providers are chosen after an EU/GDPR, price
  and capability review (register DR-06). Blocks B22 and B36.

---

## Features added in v2.0

Added by approved feature specifications (FEAT-002 to FEAT-009) or by the
decisions of 2026-11-11. Where a feature specification exists, its business
rules, edge cases and acceptance criteria live there — together with its v2.0
decision update at the top — and are not repeated here.

| ID | Feature | Source | Status | Block |
|---|---|---|---|---|
| ONB-001…ONB-007 | Self-registration: public sign-up, organisation and location created, email verified by link, password set, duplicate handling, getting-started checklist, abuse controls | FEAT-002, B4, B5 | NEW IN V2.0 | B04, B28 (built in B28a; DR-81) |
| ONB-008 | Trial lifecycle: 30 days from verification, 7-day grace, then read-only with public booking closed; manual conversion; deletion 90 days after grace with notice and export | FEAT-002, B5, B9 | NEW IN V2.0 | B28 (trial start and conversion in B28a; the lifecycle in B28b) |
| ADM-001 | Guestit Admin console: create organisations and locations, support access, trial conversion | B4, B5 | NEW IN V2.0 | B04, B27 |
| ADM-002 | Verify a link between a location and its third-party restaurant record | B6 | NEW IN V2.0 | B27, B34 |
| ADM-003 | Manage POS connections where the provider has no self-service | T9 | NEW IN V2.0 | B27, B35 |
| RES-015 | Reservation types with colours, chosen in the widget; type name in emails | FEAT-003, B13 | NEW IN V2.0 | B29 |
| RES-016 | Paperclip indicator for additional information | FEAT-004 | NEW IN V2.0 | B31 |
| RES-017 | Screenshots and documents on reservations, quarantined and scanned | FEAT-005, B13, T12 | NEW IN V2.0 | B30 |
| RES-018 | Invoice details on a reservation; company details remembered per organisation | FEAT-006, B13 | NEW IN V2.0 | B31 |
| CAP-009 | Server-controlled short-lived holds while a booking is completed | T11 | NEW IN V2.0 (durations: DR-04) | B12, B37 |
| HQ-006 | HQ users create, edit and cancel reservations across the group's locations, audited | B8 | NEW IN V2.0 | B22 |
| HQ-007 | Public booking page links to the group's other locations | B8 | NEW IN V2.0 | B22, B37 |
| HQ-008 | Unified availability search across a group's locations | B8, B15 | UNRESOLVED (DR-01) | — |
| EXP-001 | Booking Experiences: offers for quieter times, frozen agreements, daily and campaign caps, rewards recorded as redemptions, reporting | FEAT-007, B14 | NEW IN V2.0 | B32 |
| POS-001 | Import POS walk-in events as local walk-in reservations | FEAT-008, B16, T9 | PENDING (DR-03) | B35 |
| POS-002 | POS-facing API: reservations and rewards offered to the POS | FEAT-008 | DEFERRED (post-launch) | — |
| GGL-001 | Google reservation link per location, origin tracking (`?ref=google`), derived status, pause, Google as a reporting channel | FEAT-009 phase 1, B17 | NEW IN V2.0 | B33 |
| GGL-002 | Business Link feed and conversion tracking | FEAT-009 phase 2 | PENDING (Google acceptance, DR-05) | — |
| GGL-003 | Booking inside Google (end-to-end) | FEAT-009 phase 3 | DEFERRED (B14: no native Google booking in V1) | — |
| EXT-001 | Import restaurant reference data from the third-party system | B6, T8 | PENDING (DR-02) | B04, B34 |
| EXT-002 | Import the product catalogue (for rewards) | B6, T8 | PENDING (DR-02) | B34 |
| EXT-003 | Import revenue for reports | B6, T8 | PENDING (DR-02) | B34 |
| SYS-004 | Dutch and English throughout; Dutch default for restaurants; guest's language for messages | B7, T17 | NEW IN V2.0 | B01, B16 |
| SYS-005 | SMS usage ledger and monthly report for manual invoicing | B18, T15 | NEW IN V2.0 | B36 |

**Rules and acceptance for the features without a feature specification:**

- **ADM-001 to ADM-003** — every action needs step-up and is audited; organisation
  creation runs the same onboarding service and duplicate check as
  self-registration. Acceptance: a Guestit Admin creates an organisation with one
  location and an owner invitation; a duplicate name and town is warned about;
  only `platform_admin` can convert a trial; a support user cannot.
- **CAP-009** — a hold has an expiry; confirmation consumes it inside the capacity
  transaction and re-validates; an expired hold is released by a job; two holds
  never claim the same last capacity. Acceptance: concurrent holds on the last
  table → one succeeds; an expired hold returns `409 HOLD_EXPIRED` with fresh
  offers. Durations: register DR-04.
- **HQ-006, HQ-007** — HQ actions need `reservation.group_manage`, are audited
  with the HQ actor and the target location, and use the same engine as
  location staff. Acceptance: an HQ user of organisation A can act on every
  location of A and on none of B; a sibling link appears on the public page of
  a full date.
- **EXT-001 to EXT-003** — inbound only; a Guestit Admin verifies each link
  first; imported values are read-only in Guestit; sync runs are logged with
  retries; Reservations keeps working on the last copy. Details:
  `../integrations/EXTERNAL-RESTAURANT-DATA.md`.
- **SYS-004** — see `../architecture/ARCHITECTURE.md` § Localization.
  Acceptance: every screen in both languages with no untranslated key; switching
  language keeps unsaved input; a guest who booked in English gets English
  messages.
- **SYS-005** — one ledger row per location and month from provider segment
  counts; closed months are immutable. Acceptance: the monthly report equals the
  sum of billable segments from delivery events.
