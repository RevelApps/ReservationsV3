# FEAT-009 — Google Reservations: reservation link, Business Link and end-to-end

**Feature ID:** FEAT-009 · **Version:** 1.0 (specified by the Product Owner on 2026-11-06; proposals worked out while building the prototype the same day)
**Module:** Integrations (Google adapter, new) · Booking widget · Reservations · Reporting · POS link (FEAT-008) · HQ and platform monitoring
**Affects build blocks (Reservations):** B14 (availability, read only), B15 (reservation API: Google origin, attribution), B12 (concurrency: Google bookings in the same lock domain), B17 (widget route, editor origin line), B21 (reporting: Google as a channel), B22 (settings → integrations, HQ), B05/B06 (permissions, platform roles), B07 (audit). A new integration module (the Google adapter) with its own ADRs (§ 6.9).
**Specification status:** Approved (v2.0, 2026-11-11; decisions T1, B14, B17); handover: part of handover-002 (prepared); implementation: not started
**Baseline:** handover-001 (`../../handover/handover-001/HANDOVER-SUMMARY.md`)
**Depends on:** nothing for Phase 1. FEAT-008 (POS integration, approved, not handed over) for the POS view and the revenue figure; FEAT-007 (Booking Experiences) is untouched but must keep working on the Google route.

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Status: approved; V1 = phase 1.** Public booking pages in **block B37**, the Google page and reporting in **block B33** (feature GGL-001). ADR 0011 is written in block B33, ADR 0012 in block B37.

| Open point | Answer (2026-11-11) |
|---|---|
| O1 stack | **Closed:** the Google adapter is a module of the NestJS backend (decision T1) |
| O2 domain and route | **`https://reserve.guestit.com/book/<slug>`** with readable slugs unique across the platform (decision B17); domain control still to be verified (register DR-05) |
| O3–O9, O11 | Pending Google and legal (register DR-05, DR-09); investigate the partner application during development (decision B17) |
| O10 Google Offers | Later |
| O12 POS revenue | Revenue now comes from the third-party import (EXT-003), not from a POS settlement message |

- **V1:** phase 1 — the reservation link per location with `?ref=google`, derived status, pause and switch-off, Google as a reporting channel.
- **Pending** Google's acceptance: phase 2 (Business Link feed, conversion tracking).
- **Deferred:** phase 3 (booking inside Google) — no native Google booking in V1 (decision B14).
- P10 (origin shown in the POS) moves with the POS-facing API to post-launch. Do not claim domain ownership, partner acceptance or a working Google integration without verification.

---

## 1. Objective

Every Guestit restaurant can receive reservations from Google Search and Google
Maps, landing in the same Guestit reservation engine — same availability, same
Smart Seating, same capacity, same reports, and (with Guestit POS) the same POS
view — without a second widget, a second availability engine or double
administration. Google is a distribution channel; Guestit stays the system of
record.

Three levels, built in phases:

| Level | What the guest sees | What it needs | This feature |
|---|---|---|---|
| 1 · Reservation link | A booking button on the restaurant's Google Business Profile that opens the restaurant's own Guestit booking page | Nothing from Google beyond the owner adding the link | **Phase 1 — build and switch on for everyone** |
| 2 · Business Link | The button placed by Guestit as an official Google partner, with conversion measurement | Google Actions Center partner access, a contract with each restaurant | **Phase 2 — build and test against mocks; switch on only with access** |
| 3 · End-to-end | Booking completed inside Google; Google asks Guestit for availability and creates the booking | Partner access, a public booking server, Google's reviews | **Phase 3 — architecture and adapter; switch on only after Google's approval** |

## 2. Business context

Google is where guests look first. Today a restaurant can only point Google at
Guestit by pasting a link it does not have, and nothing tells it whether Google
bookings arrive or how many. The Product Owner's rule: *Guestit Reservations stays
the central reservation system; Google is an extra channel.* The Product Owner's
honesty rules are part of the requirement: no simulated Google activation, a
status says "Connected" only when the connection demonstrably works, no
estimated conversions shown as facts, and no mock presented as a live production
integration.

## 3. Existing functionality — what the baseline already has

**EXISTING**, referenced and reused, not rebuilt:

| Item | Where | Relevance |
|---|---|---|
| Public booking widget at `/book/:locationSlug` | `../../architecture/ARCHITECTURE.md` (Frontend, routing) | **This is the reservation link.** No second widget. |
| `Location.slug`, unique per organisation; `Location.timezone` (IANA), `address`, `phone` | `../../database/DATA-MODEL.md` (Location) | Slug for the link; data for Google matching; timezone for Google's epoch times. |
| Public availability `GET /…/:l/availability` and `POST /…/:l/reservations` (public widget, authoritative capacity check) | `../../api/API-CONTRACT.md` | The only booking path, for the widget, the link and Google end-to-end. |
| `Reservation.source` already has the value `google`; `channel` `online\|counter`; `request_id` unique per location; `external_system`, `external_id` | DATA-MODEL (Reservation) | Origin, idempotency and the Google booking id without new reservation columns beyond one detail field. |
| Idempotency, optimistic locking, lock per (location, businessDate, service), `CAPACITY_CHANGED` | `../../architecture/CONCURRENCY-AND-TIME.md`, ADR 0003 | Concurrent Google and widget bookings cannot claim the same capacity. |
| Local time plus timezone, `businessDate` | ADR 0007 | Converting Google's epoch seconds correctly, including daylight saving. |
| Smart Seating: constraint engine, `FeasibleSet`, `TableAssignment` | B11, B18, ADR 0004 | Tables for Google bookings come from here, exactly as for the widget. |
| Tenancy: scope, RLS, out of scope = 404 | ADR 0002 | Every Google mapping and request is scoped to one location. |
| Roles incl. `support` and `platform_admin` (Guestit internal) | `../../security/AUTHORIZATION-MATRIX.md` | Platform-wide monitoring of Google integrations. |
| HQ, multi-location, settings | B22 | Organisation view of its locations' Google status. |
| Reporting | B21 | Google as a channel. |
| "Google Reserve" listed as deliberately not built | `../../implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md` | This feature is the decision to build it (**NEW**). |
| Prototype: integration card "Google Reserveren" set to connected (`on:true`), with fixed figures "142 bookings this month" and "€ 852 saved commission" | `prototype/guestit-reservations-round13.html` line 1295 (`S.intg` `i1`), `SCR.intg` line 6664, side card lines 6677–6681 | **MODIFIED**: replaced by the derived status and real counts; the fixed figures are removed. |
| Prototype: widget settings show `boek.guestit.nl/tatsu-haarlem-1` and an embed snippet; its copy buttons only show a toast | same file, lines 6268–6271 | The prototype's domain shape; FEAT-009's copy buttons really copy. |
| Prototype: widget confirmation `gBevestig` (line 7593) books with `src:'widget'` (line 7644); `guestSurface` (6101); guest manage-booking page `gastBeheerOpen` (5991) | same file | FEAT-009 passes the origin through this one path. |
| Booking Experiences on the widget | FEAT-007 v1.1 | Must keep working for guests arriving from Google. |
| POS reservation view, event feed | FEAT-008 v1.0 (ADR 0009 proposed) | Google bookings appear in the POS through it; the adapter reuses the event feed for real-time updates to Google. |

**Not in this repository:** the Guestit POS codebase (see FEAT-008), Guestit's
Google accounts, Partner Portal, SFTP credentials, booking-server credentials and
service accounts. None of these exists yet; they are listed as actions (§ 13).

**Stack note.** The Product Owner's specification says to use the existing
.NET/C# backend and SQL data structure. The baseline's target architecture names
PostgreSQL (ADR 0002) and a React/TypeScript frontend, and leaves the existing
backend to the compatibility review that gates B03
(`../../../archive/v1.0/EXISTING-BACKEND-COMPATIBILITY-REVIEW.md`). This document is
written language-neutral — contracts, data, behaviour — and the adapter is a module
of whichever reservations backend that review confirms (O1).

## 4. Requirements

### Specified — stated in the Product Owner's specification of 2026-11-06

- **S1. Level 1 — Google reservation link, for every customer now.** A unique
  public booking URL per location (for example
  `https://reserve.guestit.com/restaurant/restaurant-id`), using the existing public
  widget, routing and domain structure — no second widget. Generated automatically,
  shown in the dashboard with *copy* and *open* buttons and clear instructions for
  adding it to the Google Business Profile; works well on mobile; bookings from
  Google are tracked; existing availability and booking logic is used. Google
  Business Profile allows adding reservation links by hand, but not through the
  regular Business Profile API, so automatic Google activation must not be
  simulated where no official API access exists.
- **S2. Level 2 — Reservations Business Link.** Infrastructure for Guestit, as an
  official Google Actions Center partner, to publish and manage reservation links
  for connected restaurants: register the locations to publish; link each Guestit
  location to its Google Maps listing; manage the Place ID or other official
  merchant identification; generate merchant feeds to Google's current
  specification; generate the correct `action_link` per location with the action-link
  type for restaurant reservations; build export and upload to Google's partner
  environment; scheduled feed updates; monitoring of successful and failed
  synchronisations; Google's official `rwg_token` conversion tracking when active;
  deactivating locations and handling opt-outs. Managed centrally for many
  restaurants without per-location custom work. External activation only once
  Guestit has the required partner access.
- **S3. Level 3 — Reservations end-to-end.** Architecture for the full Reserve with
  Google integration, in which the guest picks restaurant, date, party size and time
  inside Google and Google talks to Guestit to check availability and create the
  booking: merchant, services and availability feeds; Booking Server API; real-time
  updates; creating, checking availability, modifying where supported, cancelling,
  synchronising status; mapping Google booking ids to Guestit reservations. Use
  Google's current supported REST API version, no legacy integration. All bookings
  through the existing engine; no parallel reservation system for Google.
- **S4. Settings → Integrations → Google Reservations.** In the existing design
  system, understandable without technical knowledge. Overview "Google Reservations
  — Ontvang rechtstreeks reserveringen via Google Search en Google Maps." and which
  connection form is available and active. Statuses: *Niet ingesteld*,
  *Reserveringslink beschikbaar*, *Wacht op handmatige instelling bij Google*,
  *Aangemeld voor partnerkoppeling*, *Verificatie vereist*, *Verbonden*,
  *Synchronisatieprobleem*, *Gedeactiveerd*; *Verbonden* only when the connection is
  demonstrably active. The link with copy, open, Business Profile instructions and an
  indication whether the URL is technically reachable. Google location data
  (restaurant name, address, Maps listing / Place ID, Guestit location id,
  integration status), ready for future automated merchant matching. Management:
  enable when available, pause or deactivate, last synchronisation, errors, support
  information. Partner functions that are not yet available are hidden or disabled
  with a correct explanation.
- **S5. One central reservation engine** for the widget, the POS, phone bookings
  entered by staff, the Google link, Google end-to-end and future channels:
  central availability check, transaction safety for concurrent bookings,
  idempotent processing, correct conflict handling, cancellation processing,
  timezone-correct times, real-time synchronisation where technically possible;
  existing Smart Seating; no Google-specific table logic. Capacity booked via Google
  is processed immediately; nobody can book the same capacity at the same time via
  Guestit or Google.
- **S6. Smart Seating for Google.** Availability offered to Google respects table
  capacity, existing reservations, combinations, expected duration, turnover time,
  opening hours, bookable slots and the restaurant's capacity limits; Google only
  receives times that can really be booked; enough future availability is published
  for end-to-end per Google's current requirements; the final booking is always
  re-checked.
- **S7. Booking Experiences.** The Guestit widget keeps them fully for visitors
  coming from Google. In end-to-end only benefits or options explicitly supported by
  the current Google integration are shown; no unconfirmed Google API functionality;
  experiences stay in the existing Guestit data so the POS has them.
- **S8. POS.** With Guestit POS, Google bookings appear automatically: in
  Reservations, in the POS reservation overview and in the table information once
  linked to a table, with guest name, time, party size, remarks, particulars,
  assigned table and origin Google — through the existing Reservations ↔ POS
  integration, without duplicate records or duplicate sync logic; the origin is kept
  for reporting.
- **S9. Reports.** Google as a channel: reservations, guests, distribution per day
  and time, cancellations, no-shows, per location, revenue of Google bookings when
  linked to Guestit POS; distinguish manual Google link, official Business Link and
  end-to-end; the prescribed `rwg_token` conversion tracking for Business Link with
  secure storage, correct attribution and sending per the official documentation; no
  estimated or invented conversions as facts; privacy-friendly and GDPR-compliant.
- **S10. Multi-tenant.** Per-location configuration, link and Google mapping;
  settings separated per tenant; only authorised users manage integrations;
  multi-location management where the organisation structure supports it; no data
  leaks between restaurants. Central monitoring in the Guestit HQ environment: which
  restaurants are active, which connections have problems, which feeds or API calls
  fail.
- **S11. Architecture.** A separate, reusable integration module in the existing
  backend — the *Guestit Google Reservations Adapter* — responsible for merchant
  mapping, action links, feed generation, booking API communication, availability
  sync, conversion tracking, error handling, logging, integration status and
  Google API handling, with clear internal interfaces to the Reservations services.
  Secure API authentication, versioning, rate limiting, repeatable and idempotent
  processing, retries with backoff, monitoring and error registration, timezone and
  date consistency, secure secret storage, tests for concurrent booking requests,
  correct handling of duplicate notifications. Partner credentials never reach the
  public frontend. Standalone Guestit Reservations keeps working.
- **S12. Phases.** Phase 1 built and working without a Google partner account:
  public links, the integration page, copying, manual Business Profile
  instructions, origin registration, basic reporting, integration status and error
  handling. Phase 2 developed and tested with sandbox and mock services: merchant
  mapping, merchant feed, action links, feed validation, uploads and sync,
  conversion tracking, central management; production only after approval and
  credentials. Phase 3 developed: booking server, availability and services feeds,
  real-time updates, create and cancel, status sync, monitoring, automated acceptance
  and integration tests; Google's official sandbox and production validations once
  access exists. No mock integration is presented in the interface as an active
  production integration.
- **S13. Acceptance.** Fifteen scenarios, reproduced in § 9 as criteria 1–15.
- **S14. Deliverables.** The integration page; working public links; backend
  services and APIs; the Google merchant-mapping data model; database changes; the
  Business Link and end-to-end architecture; tests and validation results; an
  overview of what is built versus blocked by Google (§ 12); technical documentation
  for the handover; the list of actions Guestit must take for partner access (§ 13).

### What Google's documentation says (checked on 2026-11-06; sources in § 14)

- **Dining integrations today:** *Business Link* (formerly the redirect type) and
  *End-to-End*, plus *Waitlists* and *Offers*. Business Link "displays a deep link to
  the restaurant's availability directly from the merchant's Business Profile";
  typically 4–8 weeks of integration work. Both require "a direct contractual
  relationship with all merchants included in [the] integration feed" and merchants
  matchable to Google Maps.
- **Business Link feeds:** only a **merchant feed** is required (services feeds not
  recommended for new integrations); JSON; `FeedMetadata` with
  `processing_instruction: PROCESS_AS_COMPLETE`; required `merchant_id`, `name`,
  `geo` (address and/or coordinates), `category`; `telephone` and `url` "highly
  recommended"; `matching_hints.place_id` as a matching hint; `action_link` with
  `action_link_type: ACTION_LINK_TYPE_MAKE_DINING_RESERVATION`. Delivered by SFTP to
  `partnerupload.google.com:19321` (separate sandbox and production users), unique
  timestamped file names, under 200 MB compressed, a complete merchant feed once a
  day. Removing a merchant from a complete feed removes it at Google.
- **Conversion tracking (required for Business Link):** Google appends `rwg_token`
  to the action-link URL; the partner stores it for 30 days after the referral and,
  when a reservation that began from the action link completes, POSTs
  `{"conversion_partner_id", "rwg_token", "merchant_changed"}` as JSON with content
  type `text/plain` to `https://www.google.com/maps/conversion/collect`
  (sandbox: `…/maps/conversion/debug/collect`); `merchant_changed` is `"2"` for the
  original merchant, `"1"` otherwise; no unattributed events in production; no
  personal data.
- **Opt-outs and removal:** partners process opt-out requests within 5 business
  days via an opt-out page linked from the Partner Portal; a merchant can use
  "Remove Provider" on its profile, after which the provider removes its links
  within 5 days.
- **End-to-end:** merchant, services and availability feeds, each at least every
  24 hours (`{feed}_{epoch}_{shard}_{total}.json`); availability for at least 30
  days (60–90 where available), slots per party size; **Booking Server API v3 over
  REST/HTTPS** with HTTPS basic authentication, credentials changed every six months
  (gRPC v0/v2 are legacy); methods HealthCheck, BatchAvailabilityLookup,
  CheckAvailability, CreateBooking, UpdateBooking, GetBookingStatus, ListBookings,
  SetMarketingPreference — the onboarding milestones require HealthCheck,
  BatchAvailabilityLookup, CreateBooking and UpdateBooking; `idempotency_token`
  required on CreateBooking; failures as `booking_failure` with HTTP 200 (causes such
  as `SLOT_UNAVAILABLE`, `OUTSIDE_CANCELLATION_WINDOW`,
  `BOOKING_ALREADY_CANCELLED`); guest name (≤ 40 characters each), phone and email
  are sent. **Real-time updates** through the Maps Booking API `v1alpha`
  (`mapsbooking.googleapis.com`, sandbox `partnerdev-mapsbooking.googleapis.com`,
  service account): booking-status PATCH when bookings change on the partner side,
  availability replace "within 5 minutes" of a change. Onboarding: setup, feeds,
  booking server and real-time updates in the sandbox, sandbox review, production,
  production review, launch; missed health thresholds lead to take-down.
- **Google Business Profile, by hand:** in Maps *Edit profile → Booking → Add link →
  Save* (in Search *Booking → Add link → Save*); up to 10 links per category; *Set
  preferred link*. **Correction to S1:** Google's Business Profile help page says
  these links are "not available via the Business Profile API", but Google also
  publishes the **My Business Place Actions API** (`placeActionLinks`, type
  `DINING_RESERVATION`, provider type `MERCHANT` = "a merchant, or an agency on
  behalf of a merchant"), which needs approved Business Profile API access and the
  owner's OAuth consent. An official route therefore exists; it is not built and
  not simulated here (P15, O8).

### Proposed — design choices (ours, demonstrated in the prototype)

- **P1. The reservation link is the existing widget route.** `/book/:locationSlug`
  on one public widget domain (the prototype shows `boek.guestit.nl/<slug>`); no new
  page. The slug is generated from the location name when the location is created,
  stays stable, and an old slug keeps redirecting if it is ever changed (a link on
  Google must not break). Because `Location.slug` is unique only per organisation,
  the public route needs platform-wide uniqueness (O2).
- **P2. Origin.** The owner pastes the link **with `?ref=google`**; bookings arriving
  with it get `source = google`, `source_detail = link`. Business Link bookings are
  recognised by Google's `rwg_token` (`business_link`); end-to-end bookings come in
  through the booking server (`e2e`). Staff can still set "Google" by hand; without
  detail that reads "Google, channel unknown". The origin travels with the booking
  request through the one public booking path, idempotently (the request id of a
  retried submission is reused).
- **P3. Status is derived from facts, never switched on.**

  | Status | When |
  |---|---|
  | Gedeactiveerd | the owner paused or switched off Google |
  | Niet ingesteld | no online booking possible (no online zone or table) or no slug |
  | Synchronisatieprobleem | the link does not answer, or an open partner-sync error |
  | Verificatie vereist | opted in for the partner connection, but no Maps listing / Place ID |
  | Aangemeld voor partnerkoppeling | opted in and mapped, partner access not (yet) live, no proven link bookings |
  | **Verbonden** | **evidence**: at least one real booking arrived through the Google-tagged link (level 1); for levels 2–3, Google accepted the merchant in production and bookings or conversions flow (only possible after partner access) |
  | Wacht op handmatige instelling bij Google | the owner said "I added the link", no Google booking yet |
  | Reserveringslink beschikbaar | the starting state for every location that can take online bookings |

  Test bookings and staff-marked bookings never count as evidence.
- **P4. Pause and switch off** affect only Google: a visitor arriving via the
  Google link sees that online booking via Google is not possible right now, with
  the restaurant's phone number; the server refuses Google-tagged bookings; the
  location leaves the partner feeds (which removes it at Google) and end-to-end
  availability becomes empty. The plain widget link keeps working. Re-enable restores
  everything.
- **P5. Business Link feed** per the documentation above; `merchant_id` = the Guestit
  location id; telephone in E.164; address with postcode and locality; `category:
  restaurant`; `matching_hints.place_id` when known; one `action_link` to the
  location's public link (`ACTION_LINK_TYPE_MAKE_DINING_RESERVATION`,
  `ACTION_PLATFORM_WEB_APPLICATION`, language from the location). Only locations
  that opted in, are active and can take online bookings are included; everything
  else drops out of the complete feed. A validator runs the documented rules before
  every upload (blocking errors and warnings). Feeds are generated platform-wide in
  one run per day and on demand, sharded when needed.
- **P6. Conversion tracking.** On landing, the widget captures `rwg_token`
  (URL-decoded) and keeps it first-party for 30 days; the booking request carries it
  to the server, which stores it encrypted in an attribution record, never on the
  reservation, never in logs. After the booking is confirmed the adapter sends the
  conversion (production endpoint only with partner access; debug endpoint in the
  sandbox), with retries and backoff; delivered or expired tokens are deleted.
- **P7. End-to-end.** One service per location (*Reservering*) with the restaurant's
  online cancellation term as `min_advance_online_canceling`; availability for 30
  days (configurable up to 90) generated by **the same availability function as the
  widget**, per party size up to the online maximum, only for directly confirmable
  bookings — requests (large groups) and slots that need a deposit are not
  published, because payment through Google is out of scope. Booking server v3
  (REST, basic auth): CreateBooking runs the same steps as the widget (duration,
  Smart Seating, authoritative create in the write transaction), uses
  `request_id = "google:" + idempotency_token` for permanent idempotency and stores
  the Google booking id as `external_system = google`, `external_id`. UpdateBooking
  cancels within the restaurant's term (else `OUTSIDE_CANCELLATION_WINDOW`) or
  changes the party size through the same engine. Real-time updates go to Google
  when Guestit changes or cancels a Google booking, and availability updates when
  capacity changes, both through the location event feed proposed in FEAT-008
  (ADR 0009).
- **P8. One engine, no Google logic.** The adapter only calls Reservations services:
  availability (CAP-006), create, modify, cancel (RES), and the existing
  concurrency guarantees. A concurrent loss returns `SLOT_UNAVAILABLE` to Google and
  "that time was just taken" on the widget.
- **P9. Booking Experiences** stay on the widget for Google visitors, unchanged. In
  end-to-end they are not offered: Google's dining *Offers* add-on exists, but
  mapping experiences onto it is a separate, later feature (O10).
- **P10. POS.** The FEAT-008 POS view carries `source` and `sourceDetail`; the POS
  shows *Herkomst: Google · reserveringslink* in the reservation detail and *via
  Google* on the table; no token, no second record.
- **P11. Reporting.** A *Google as a channel* section: per origin (link, Business
  Link, end-to-end, unknown) reservations, guests, cancellations, no-shows,
  distribution per weekday and arrival hour, per location (HQ), and revenue **only**
  as the paid totals that Guestit POS reported for those reservations — otherwise
  "—". Test bookings excluded and counted separately. No estimated commission or
  conversion figures.
- **P12. The settings page** (prototype): status with the next step; the link with
  copy, open, a reachability check and the Business Profile steps; *I added the link
  to Google*; the three connection forms with honest availability; Google location
  (name, address, postcode and city, phone, Maps link or Place ID, Guestit location
  id, matching readiness); *Join when available* — the restaurant's consent to be
  included in Guestit's partner feeds; management (pause, switch off, re-enable, last
  synchronisation, errors, support information).
- **P13. Monitoring.** A platform console for Guestit (`support`, `platform_admin`):
  per location status, last feed run and its result, Google's match status,
  conversion delivery, booking-server errors by method, real-time-update backlog;
  alerts. The organisation HQ view (B22) shows the same per location for its own
  locations.
- **P14. Test environment.** Sandbox endpoints and mocks; every test booking,
  upload, conversion and update is flagged `test`, shown as *simulatie* and excluded
  from status evidence and reports.
- **P15. Optional Phase 1b — link placed through the Place Actions API.** With
  approved Business Profile API access and the owner's OAuth consent, Guestit could
  create the `DINING_RESERVATION` link itself (provider type `MERCHANT`). Removes
  the manual step for owners who connect their profile. Not built; to be verified in
  a Google sandbox first because of the contradiction noted above.

### Open — to confirm

- **O1. Stack (DECISION REQUIRED).** The specification names the existing .NET/C#
  backend and SQL; the baseline's target architecture names PostgreSQL and a
  React/TypeScript frontend and defers the backend to the compatibility review.
  Proposed: the adapter is a module of the reservations backend in the stack that
  review confirms.
- **O2. Public domain and route (DECISION REQUIRED).** `boek.guestit.nl` (prototype)
  or `reserve.guestit.com` (specification); `/book/:locationSlug` (baseline) or
  `/restaurant/:id` (specification); and platform-wide uniqueness, since
  `Location.slug` is unique per organisation only. Proposed: one domain, the
  baseline route, a platform-unique public slug (readable; ids are not exposed).
- **O3. Partner access** — Google publishes no acceptance criteria beyond contracts
  and matchable locations; whether and when Guestit is accepted is unknown.
- **O4. `conversion_partner_id`** — provisioning is not documented publicly;
  expected at onboarding.
- **O5. Feed delivery** — SFTP is documented; other channels are not.
- **O6. Dining end-to-end methods** — CheckAvailability, GetBookingStatus and
  ListBookings are in the v3 interface but documented under *Legacy*; implemented as
  cheap read paths, confirm during onboarding.
- **O7. Merchant-initiated cancellation** — which booking status to send
  (`CANCELED` reads "on behalf of the user"); confirm with Google.
- **O8. Place Actions API** versus the help page's statement; editability of
  aggregator links versus merchant links.
- **O9. Contracts and consent** — Google requires a direct contract with every
  merchant in the feed; Guestit's terms need a clause, and *Join when available* is
  the in-product consent. Legal text by Guestit.
- **O10. Google Offers** for Booking Experiences — later feature.
- **O11. Privacy** — guest data received from Google (name, phone, email) and the
  restaurant's privacy notice; retention of attribution data.
- **O12. POS revenue** — needs a settlement message from Guestit POS (FEAT-008
  contract addition, § 6.4); without it, revenue stays "—".

## 5. Functional specification

1. **Integrations overview:** the Google card shows *Google Reservations*, the
   derived status and *Set up* / *Manage*; the side card shows real counts (Google
   bookings this month, of which via the link). No switch claiming "connected", no
   invented figures.
2. **Settings → Integrations → Google Reservations** (`settings.modify`; the baseline has no separate read permission for settings): § 4 P12.
   The navigation keeps *Integrations* highlighted.
3. **Public booking page** `/book/:slug` (and `?ref=google`, `?rwg_token=…`): the
   existing widget for that one location, full screen and mobile-first; an unknown
   slug shows a neutral "this booking page does not exist" (never another
   restaurant); paused Google shows the phone number to Google visitors.
4. **Reservation editor and list:** the source chip *Google* plus "Arrived via
   Google · reservation link" (or Business Link / end-to-end, with the Google booking
   id).
5. **POS:** origin in the reservation detail and on the table (FEAT-008 view).
6. **Reports:** *Google as a channel* (§ 4 P11).
7. **Platform console and HQ:** § 4 P13 (specified; not in the prototype).
8. **Test environment** (Guestit staff): feed preview, validation, download, test
   upload (simulation), test visit with an `rwg_token`, conversion request preview
   and simulated delivery, booking-server console (HealthCheck,
   BatchAvailabilityLookup, CreateBooking, the same request again, GetBookingStatus,
   UpdateBooking cancel), mapping of Google booking ids to reservations,
   real-time-update queue. Every element is labelled *simulatie*.

## 6. Technical requirements and integration

### 6.1 Architecture

```mermaid
flowchart LR
  subgraph Google
    GBP[Business Profile / Maps / Search]
    AC[Actions Center:<br/>SFTP feeds · booking-server calls]
    MB[Maps Booking API<br/>real-time updates]
    CV[Conversion endpoint]
  end
  subgraph Guestit
    W[Public widget /book/:slug]
    AD[Google adapter module<br/>mapping · feeds · booking server v3 ·<br/>RTU · conversions · status]
    RS[Reservations services<br/>availability · create/modify/cancel ·<br/>Smart Seating · audit]
    EV[Location event feed<br/>ADR 0009]
    POS[Guestit POS via FEAT-008]
  end
  GBP -- link / action_link --> W
  W -- POST reservation + attribution --> RS
  AC -- BatchAvailabilityLookup / CreateBooking / UpdateBooking --> AD
  AD -- feeds via SFTP --> AC
  AD --> RS
  RS --> EV
  EV --> AD
  AD -- booking status / availability --> MB
  AD -- conversion --> CV
  EV --> POS
```

The adapter owns everything Google-specific and nothing reservation-specific: it
translates, it never decides availability or capacity.

### 6.2 Internal interfaces (adapter ↔ Reservations)

| Interface | Direction | Purpose |
|---|---|---|
| `Availability.slots(locationId, date, partySize, channel=online)` | adapter → Reservations | the same function the widget uses (CAP-006) |
| `Reservations.create(cmd{source:google, sourceDetail, requestId, guest, partySize, start})` | adapter/widget → Reservations | the one authoritative create (RES-001), lock domain B12 |
| `Reservations.modify / cancel(id, …, actor=google)` | adapter → Reservations | UpdateBooking |
| Location event feed (`reservation.*`, `availability.changed`) | Reservations → adapter | triggers real-time updates (ADR 0009, FEAT-008) |
| `GoogleIntegration.status(locationId)` | adapter → UI/API | derived status (P3) |

### 6.3 API contract (Guestit)

| Method | Route | Auth / permission | Purpose | Status |
|---|---|---|---|---|
| GET | `/…/:l/availability…` | public | slots | EXISTING, unchanged |
| POST | `/…/:l/reservations` | public (widget) | booking; body gains optional `attribution {ref, rwgToken}` | EXISTING route; body MODIFIED |
| GET | `/…/:l/integrations/google` | `settings.modify` | status, link, location data, consent, last run, errors | **NEW** |
| PATCH | `/…/:l/integrations/google` | `settings.modify` | location data, Place ID / Maps URL, link-added flag, consent, pause/off/on (with `version`) | **NEW** |
| POST | `/…/:l/integrations/google/reachability` | `settings.modify` | check the public link now | **NEW** |
| GET | `/…/:l/reports/channels?source=google&from&to` | `report.read` | channel report | **NEW** (B21) |
| GET | `/platform/integrations/google?status=&page=` | roles `support` (time-bound, audited), `platform_admin` | central monitoring across all organisations | **NEW** |
| GET | `/orgs/:o/integrations/google` | `location.manage` (organisation scope) | HQ view of its own locations | **NEW** |

Google-facing endpoints (separate host, HTTPS basic auth, credentials in the secret
store, rotated every six months, rate limited, request logs without personal data):
`GET /v3/HealthCheck`, `POST /v3/BatchAvailabilityLookup`, `/v3/CreateBooking`,
`/v3/UpdateBooking`, `/v3/GetBookingStatus`, `/v3/ListBookings`
(`/v3/CheckAvailability` and `/v3/SetMarketingPreference` per O6). Responses follow
Google's schema; booking failures are `200` with `booking_failure.cause`.

### 6.4 Data model (additive, reversible)

- **`google_integration`** (1 per location): `location_id` (unique), `state`
  (`active|paused|off`), `link_added_at`, `link_added_by`, `partner_opt_in_at`,
  `partner_opt_in_by`, `partner_opt_out_at`, `place_id`, `maps_url`, `match_name`,
  `match_street`, `match_postcode`, `match_locality`, `match_phone`,
  `match_status` (`unknown|matched|needs_review|deleted`, from Google),
  `last_reachability` (`ok`, `http_status`, `reason`, `checked_at`), `version`,
  timestamps. RLS. The status is computed, not stored.
- **`google_feed_run`** (platform): `id`, `environment` (`sandbox|production`),
  `feed_type` (`merchant|services|availability`), `level` (`business_link|e2e`),
  `file_name`, `shard`, `total_shards`, `item_count`, `status`
  (`validated|rejected_by_validator|uploaded|accepted|failed`), `errors` (json),
  `started_at`, `finished_at`; **`google_feed_run_location`** (`run_id`,
  `location_id`, `included`, `reason`).
- **`google_attribution`**: `id`, `location_id`, `reservation_id`, `channel`,
  `rwg_token_encrypted`, `received_at`, `expires_at` (+30 days), `merchant_changed`,
  `conversion_status` (`pending|sent|failed|not_applicable|expired`), `attempts`,
  `last_error`, `sent_at`, `environment`, `test`. RLS. Tokens deleted after delivery
  or expiry.
- **`google_rtu_outbox`**: `id`, `location_id`, `reservation_id` (nullable for
  availability), `kind` (`booking_status|availability`), `payload`, `status`,
  `attempts`, `next_attempt_at`, `last_error`, `created_at`. RLS.
- `Reservation` **MODIFIED**: new nullable `source_detail` (`link|business_link|e2e`);
  EXISTING `source = google`, `request_id` (`google:<idempotency_token>`),
  `external_system = 'google'` and `external_id` (Google booking id, unique per
  location and system); a `test` flag for sandbox bookings (or a separate sandbox
  location; the implementing round decides).
- `Location` **MODIFIED** per O2 (platform-unique public slug, alias history).
- FEAT-008 POS contract **MODIFIED** (O12): a settlement message — POS reports the
  paid total per order linked to a reservation; Reservations stores it on the POS
  link (`settled_total_cents`, `settled_at`).
- Platform secrets (not in the database in clear): SFTP keys, booking-server basic
  auth, Maps Booking service account, `conversion_partner_id`.

### 6.5 Concurrency, idempotency and duplicates

Google retries CreateBooking with the same `idempotency_token`: the permanent
unique `(location_id, request_id)` returns the stored booking (also after the
24-hour idempotency-key window). Widget resubmits reuse the request id. Duplicate
notifications from Google (repeated UpdateBooking) are no-ops on the same state.
All creates run in the B12 lock domain; the loser gets `SLOT_UNAVAILABLE` (Google)
or "just taken" (widget). Outbox deliveries (conversions, RTU) are at-least-once
with backoff; Google tolerates repeated status PATCHes with the same state.

### 6.6 Time

Google uses epoch seconds. Convert with the location's IANA timezone (ADR 0007),
never with the server's; tests across both daylight-saving changes. Availability
windows and cancellation terms are computed in local time.

### 6.7 Security and privacy

Tenant scope on every table; a Google request for merchant X can only read or touch
X's reservations; unknown merchant → `400`, unknown booking → `404`. Credentials
only server-side; the public widget receives no partner data. Rate limits on public
and Google endpoints. Audit: `google.link_added`, `google.opt_in|opt_out`,
`google.paused|off|on`, `google.feed_run`, `google.booking_created|modified|
cancelled` (actor Google), `google.conversion_sent|failed`, `google.rtu_sent|failed`.
No guest data in conversions or logs; the token is treated as confidential.
Threat model additions: forged booking-server calls (basic auth, TLS), feed
poisoning by wrong mapping (validator, Google match review), token leakage.

### 6.8 Observability and flags

Metrics: feed runs by result, booking-server latency and error rate per method,
`SLOT_UNAVAILABLE` rate, conversion delivery success and age, RTU lag (alert above 5
minutes), reachability failures. Flags (owner Product Owner): `google_link`
(default on), `google_business_link` (off until access), `google_e2e` (off until
Google's approval), each removed after launch.

### 6.9 ADRs

ADR 0011 — *Google adapter as an integration module* (boundary, no reservation
logic, data ownership, secrets); ADR 0012 — *Public widget domain and slug* (O2).
It also builds on ADR 0009 (event feed, FEAT-008) for real-time updates.

## 7. Business rules and edge cases

- Online booking off (no online zone or table): status *Niet ingesteld*; the link
  shows the widget's own "nothing available" state.
- Slug changed: the old slug redirects; the feed carries the new link.
- Location archived or paused: removed from feeds; Google visitors see the phone
  number.
- Party above the online maximum: a request on the widget; not offered through
  end-to-end.
- Deposit required: not offered through end-to-end (no payment through Google).
- Guest cancels through Google inside the restaurant's term:
  `OUTSIDE_CANCELLATION_WINDOW`; outside it: cancelled through the engine, capacity
  freed, no real-time update back (Google initiated it).
- Restaurant cancels or changes a Google booking: real-time update to Google.
- "Remove Provider" or an opt-out: the location leaves the feeds within 5 days /
  5 business days; status follows.
- A booking via the Google link while the guest also has an `rwg_token` from
  within 30 days: counted as Business Link (Google's attribution rule).
- Staff marking a booking as Google: "channel unknown", never evidence for
  *Verbonden*.

## 8. Implementation instructions and team split

**Reservations team (Claude Code):** ADRs 0011, 0012; Phase 1 first — public slug
(O2), attribution on the public booking path, `source_detail`, the settings API
and page, derived status, reachability check, Google section in reports, POS view
field, audit, flags. Then the adapter skeleton: merchant mapping, feed generators
and validator, SFTP uploader behind an interface with a mock, conversion sender
with a mock, booking server v3 behind its own host with contract tests against
Google's published schema, RTU outbox driven by the event feed, platform console and
HQ view.
**Platform / operations (Guestit):** Google onboarding (§ 13), credentials and
secret store, the booking-server host and monitoring, on-call.
**POS team:** the settlement message (O12) for revenue.
**Legal (Guestit):** merchant contract clause, consent text, privacy notice (O9, O11).

Do **not** build: a second widget, a Google availability calculation, Google-only
table rules, automatic Google activation without official access, simulated
"connected" states, payments through Google.

## 9. Acceptance criteria

1. **(PO)** Every restaurant location gets a unique working reservation link.
2. **(PO)** The manager can copy and open this link easily.
3. **(PO)** The Google integration page gives clear instructions for adding it to
   the Google Business Profile.
4. **(PO)** A reservation via the Google link appears correctly in Guestit
   Reservations.
5. **(PO)** The reservation becomes visible in Guestit POS through the existing
   integration.
6. **(PO)** Reservations from Google are correctly marked as Google bookings.
7. **(PO)** Two simultaneous bookings cannot claim the same unavailable capacity.
8. **(PO)** A cancelled reservation releases capacity correctly.
9. **(PO)** Smart Seating keeps working correctly.
10. **(PO)** Booking Experiences remain available in Guestit's own widget.
11. **(PO)** Reports show the correct origin of reservations.
12. **(PO)** A location can be switched off without affecting other restaurants.
13. **(PO)** Partner functions are only shown as active when actually configured
    and connected.
14. **(PO)** The official Google adapter can be tested without real production
    credentials.
15. **(PO)** Existing Guestit reservations and POS workflows keep working unchanged.
16. *Verbonden* never appears without evidence (P3); test and staff-marked bookings
    never count.
17. Feeds pass the documented rules before any upload; a failing feed is never
    uploaded.
18. Conversion requests contain exactly the three documented fields and no personal
    data; nothing is sent without partner access.
19. Google epoch times convert correctly across both daylight-saving changes.
20. Pausing Google refuses Google-tagged bookings server-side and leaves the plain
    widget link working.

## 10. Testing requirements

Unit: slug generation and uniqueness, status derivation (every row of P3), origin
and token handling, E.164 and address mapping, feed generators and validator, epoch
conversion. Contract: Google's v3 request/response schema for each method and
failure cause; conversion payload; RTU payload; the Guestit API. Integration:
widget booking with attribution; CreateBooking through the real engine; UpdateBooking
cancel and party change; outbox delivery with retries. **Concurrency:** parallel
CreateBooking and widget create for the last capacity — exactly one wins.
Idempotency: repeated CreateBooking token, repeated widget submit, replay after
24 hours. Security: tenant isolation of merchant ids and booking ids, credentials
never in frontend bundles, rate limits. E2E: the settings page at desktop and 390 px,
the public page on a phone, the POS origin, reports. Google's own sandbox reviews
when access exists.

## 11. Expected final behaviour

Monday morning the owner of Tatsu opens *Google Reservations*, copies the link,
follows the four steps in Google Maps and ticks *I added the link*. The status
says *Wacht op handmatige instelling bij Google*. Wednesday evening a couple finds
Tatsu in Google Maps, taps *Reserve*, lands on Tatsu's own booking page, sees the
early-table Booking Experience, books 17:00 for two. The booking is in the
reservation list with origin Google, has a table from Smart Seating, appears in the
POS with *Herkomst: Google*, and the status now reads *Verbonden* — because a guest
really came through Google. At month end the report shows how many guests Google
brought and what they spent at the till. When Guestit becomes a Google partner, the
restaurant flips *Join when available* once and its button is managed by Guestit,
with measured conversions — no new setup, no second agenda.

## 12. Built versus blocked by Google (deliverable 8)

| Capability | Prototype (Netlify demo, fourth edition) | Production | Blocked by |
|---|---|---|---|
| Unique link per location on the widget route, copy, open, reachability | Built and working | Phase 1 | — (O2: domain and slug decision) |
| Business Profile instructions, "I added the link" | Built | Phase 1 | — |
| Origin Google (link) on every booking through that link | Built (booking through a second browser tab that the workplace serves) | Phase 1 | — |
| Derived status with evidence | Built | Phase 1 | — |
| Pause / switch off / re-enable | Built (server-side refusal) | Phase 1 | — |
| Reports: Google as a channel, revenue from POS | Built (revenue from simulated POS payments) | Phase 1 (+ O12) | — |
| POS origin | Built (FEAT-008 stand-in) | Phase 1 with FEAT-008 | — |
| Google location data, Place ID / Maps link recognition | Built (format only) | Phase 1 | matching confirmation needs the Partner Portal |
| Partner consent (*Join when available*) | Built | Phase 2 prerequisite | contract clause (O9) |
| Merchant feed (Business Link), validator, download | Built and testable | Phase 2 | — |
| Upload to Google (SFTP), match review, production activation | Simulated test upload only | Phase 2 | **partner access, SFTP credentials, Google's launch approval** |
| `rwg_token` capture and 30-day storage, conversion request | Built; delivery simulated | Phase 2 | **partner access, `conversion_partner_id`** |
| Services and availability feeds (30 days, per party size) | Built and testable | Phase 3 | — |
| Booking server v3 (HealthCheck, BatchAvailabilityLookup, CreateBooking, UpdateBooking, GetBookingStatus, ListBookings) through the engine | Built as a test console | Phase 3 | **public host and basic-auth credentials agreed with Google; sandbox and production reviews** |
| Real-time updates (booking status) | Queue built; delivery simulated | Phase 3 | **Maps Booking service account; partner id** |
| Availability real-time updates | Specified | Phase 3 | same |
| Platform console and HQ monitoring | Specified, not built | Phase 1–3 | — |
| Link placed automatically (Place Actions API) | Not built (P15) | Optional Phase 1b | **Business Profile API access approval, owner OAuth, sandbox verification** |

## 13. What Guestit must do for Google partner access (deliverable 10)

1. **Choose the path:** Business Link first (Google quotes 4–8 weeks of
   integration work), end-to-end afterwards.
2. **Apply:** the Actions Center "Reservations, appointments, online booking"
   interest form, or a Google business-development contact.
3. **Contracts:** a direct contractual relationship with every restaurant in the
   feed — add a clause to Guestit's terms; use *Join when available* as the
   in-product consent (O9).
4. **Merchant data:** correct names, addresses, phone numbers and Maps listings
   (Place IDs) for every opted-in location.
5. **Partner Portal and SFTP:** request access, submit Guestit's SSH key (Google
   then creates sandbox and production SFTP accounts), upload sample feeds, review
   merchant matches.
6. **Conversion tracking (required):** obtain the `conversion_partner_id`, switch the
   adapter from mock to the debug endpoint, then production.
7. **Opt-outs:** publish an opt-out page linked from the Partner Portal; handle
   opt-outs within 5 business days and "Remove Provider" within 5 days.
8. **Pilot and launch:** run the pilot, complete Google's launch readiness
   questionnaire; Google enables the merchants in production.
9. **End-to-end (later):** a public HTTPS booking server with basic authentication
   (credentials rotated every six months), feeds every 24 hours, a Maps Booking API
   service account for real-time updates, sandbox review, production review,
   launch, and meeting Google's health thresholds.
10. **Optional:** apply for Business Profile API access (the profile used must be
    verified and active for 60+ days, with a website) to place links through the
    Place Actions API with each owner's consent.
11. **Legal and privacy:** privacy notice for guest data received through Google,
    retention of attribution data (O11).
12. **Operations:** monitoring and on-call for feeds, booking server and real-time
    updates.

## 14. References (official Google documentation, checked 2026-11-06)

- Actions Center integrations index — https://developers.google.com/actions-center/verticals
- Reservations Business Link: overview, feeds, merchant feed reference, action links, setup, pilot and launch, compliance, merchant matching —
  https://developers.google.com/actions-center/verticals/reservations/bl/overview ·
  …/bl/integration-steps/feeds · …/bl/reference/feeds/merchants-feed ·
  …/bl/reference/tutorials/specifying-action-links · …/bl/integration-steps/setup ·
  …/bl/integration-steps/pilot-and-launch · …/bl/policies/compliance-requirements ·
  …/bl/partner-portal/inventory/merchant-matching
- Conversion tracking — https://developers.google.com/actions-center/verticals/reservations/bl/add-ons/direct-conversion-tracking
- Reservations End-to-End: overview, integration steps, feeds, availability feed, booking server, v3 interface, CreateBooking, UpdateBooking, BookingFailure, real-time updates —
  https://developers.google.com/actions-center/verticals/reservations/e2e/overview ·
  …/e2e/integration-steps/overview · …/e2e/integration-steps/feeds ·
  …/e2e/integration-steps/booking-server-ready ·
  …/e2e/reference/booking-server-api-rest/e2e-definitions/proto-interface ·
  …/e2e/integration-steps/real-time-updates-ready
- Maps Booking API (v1alpha) — https://developers.google.com/maps-booking/reference/maps-booking-api/rest
- Google Business Profile, local business links — https://support.google.com/business/answer/6218037
- My Business Place Actions API — https://developers.google.com/my-business/reference/placeactions/rest/v1/locations.placeActionLinks ;
  access prerequisites — https://developers.google.com/my-business/content/prereqs
- Legacy booking server (not to be used) — https://developers.google.com/actions-center/legacy/archived-guides/implement-booking-server-v2

## 15. Demonstrated in the prototype

Netlify demo build, fourth edition, on top of FEAT-003…008; not part of any
handover; evidence for the prototype only:

- `tests/e2e_google.py` (browser category, interface only) — the scenarios that
  can be shown in a browser, including a booking through the Google link in a second
  tab that appears in Reservations, the POS and the report, *Verbonden* only after
  that booking, cancelling, the Booking Experience on the Google route, pausing,
  an unknown address, 390 px, and the test environment.
- `tests/t_google.py` (engine category) — status rules, route and origin,
  `rwg_token` handling, booking through the same widget confirmation, idempotency,
  capacity exhaustion via Google and widget without a double table, pause, the
  Booking Experience, the conversion request, feeds and validator, booking server v3
  including failures and the cancellation term, real-time updates, timezone and
  daylight saving, reports with POS revenue, the POS view and rights.
- `tests-site/t_site.py` — the public route `/boek/<slug>` without login on the
  site build (with the same rewrite rule as `netlify.toml`), a booking through it
  arriving at the signed-in workplace, a new restaurant's own link, an unknown
  address.
- In the demo the "server" runs in the browser: the workplace tab of the same
  browser processes bookings from the public page. On Netlify the public page
  therefore works in any browser, but bookings arrive only where that restaurant's
  workplace is open. Nothing is sent to Google.
