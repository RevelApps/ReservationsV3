# FEAT-009 — Handover specification

**Feature ID:** FEAT-009 — Google Reservations (reservation link, Business Link, end-to-end)
**Version:** 1.0 (specified by the Product Owner on 2026-11-06)
**Module:** Integrations (Google adapter, new) · Booking widget · Reservations · Reporting · POS link (FEAT-008) · HQ and platform monitoring
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved (v2.0, 2026-11-11; decisions T1, B14, B17)** |
| Handover status | **Part of handover-002** (prepared, awaiting the product owner's confirmation) |
| Implementation status | **Not started** |
| Previous handover | handover-001 (the baseline) |
| Depends on | Phase 1: nothing. POS origin and revenue: FEAT-008 (approved, not handed over). Real-time updates: the location event feed proposed in FEAT-008 (ADR 0009) |
| Open points | O1–O12; **O1 (stack) and O2 (public domain and slug) are decisions required before Phase 1 starts**; O3–O8 concern Google onboarding and do not block Phase 1 |
| Required ADRs | ADR 0011 — Google adapter as an integration module; ADR 0012 — public widget domain and slug |
| Externally blocked | Phase 2 and 3 activation: Google Actions Center partner access and credentials (prompt § 12, § 13) |

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Specification status:** Approved (v2.0, 2026-11-11; decisions T1, B14, B17); handover: part of handover-002 (prepared); implementation: not started

The full update — answers to the open points and scope changes — is at the top of `FEATURE-PROMPT.md` in this directory.

---

## 1. Summary

Phase 1 makes Google a channel for every restaurant today: each location's
existing public widget address becomes its *reservation link*; the owner copies it
(with `?ref=google`) into the Google Business Profile following on-screen steps;
bookings that arrive through it go through the one public booking path and the one
engine and are marked `source = google`, `source_detail = link`; a derived status
says *Verbonden* only once such a booking exists; owners can pause or switch Google
off; reports show Google as a channel, with revenue only from real POS payments;
the POS shows the origin. Phases 2 and 3 add a Google adapter module — merchant
feed and action link (Business Link), `rwg_token` conversion tracking, services and
availability feeds, booking server v3 and real-time updates (end-to-end) — built and
tested against mocks, switched on only once Google grants partner access.

## 2. Exact differences against the previously transferred version

| # | Item | Kind | Difference |
|---|---|---|---|
| 1 | Public widget route `/book/:locationSlug`, public availability, `POST /reservations` (public), Smart Seating, lock domain, idempotency | EXISTING | Reused as they are: the reservation link *is* the widget route; every Google booking is an ordinary online booking. |
| 2 | `POST /…/:l/reservations` (public) body | MODIFIED | Optional `attribution {ref, rwgToken}`; the server derives `source`/`source_detail` and stores the token encrypted in `google_attribution`. |
| 3 | `Reservation` | MODIFIED | New nullable `source_detail` (`link\|business_link\|e2e`); reuse of EXISTING `source = google`, `request_id` (`google:<idempotency_token>`), `external_system`/`external_id` (Google booking id); sandbox flag per § 6.4. |
| 4 | `Location` slug | MODIFIED (O2) | Platform-unique public slug with alias history (the baseline slug is unique per organisation only). |
| 5 | `google_integration`, `google_feed_run`, `google_feed_run_location`, `google_attribution`, `google_rtu_outbox` | **NEW** | Per location settings and mapping; platform feed runs; attribution and conversions; real-time-update outbox. |
| 6 | Settings → Integrations → Google Reservations; integration API | **NEW** | Page and `GET/PATCH /…/:l/integrations/google`, reachability check; `settings.modify`. |
| 7 | Integrations overview (prototype `S.intg` `i1`, `SCR.intg`) | MODIFIED | Card shows the derived status and opens the page; the switch "Verbonden" and the fixed figures (142 bookings, € 852 saved) are removed. |
| 8 | Reservation editor | MODIFIED | Origin line "Arrived via Google · …" with the Google booking id for end-to-end. |
| 9 | Reports (B21) | MODIFIED | *Google as a channel* section and `GET /…/:l/reports/channels`. |
| 10 | FEAT-008 POS view | MODIFIED | `sourceDetail` in the POS reservation view; origin shown in detail and table. |
| 11 | FEAT-008 POS contract | MODIFIED (O12) | Settlement message: the paid total per order linked to a reservation, for revenue in reports. |
| 12 | HQ (B22) and platform console | **NEW** | Organisation view of its locations; Guestit console for `support`/`platform_admin`. |
| 13 | Google adapter module: mapping, merchant/services/availability feeds and validator, SFTP uploader, conversion sender, booking server v3, RTU sender, status | **NEW** | Phases 2–3, behind flags, mocks until access. |
| 14 | Audit | MODIFIED | New `google.*` actions (prompt § 6.7). |
| 15 | Availability, capacity, validation codes, `TableAssignment`, widget behaviour, Booking Experiences | UNCHANGED | Read and written only through the existing services. |
| 16 | Authorization matrix | UNCHANGED | Uses `settings.modify`, `report.read`, `location.manage`, and the platform roles. |
| 17 | Second widget, Google availability logic, Google-only table rules, automatic Google activation without official access, simulated "connected" states, payments via Google | **Explicitly excluded** | S1, S3, S5, S12; P7. |

## 3. Affected components

**Backend:** public booking path (attribution), reservation model
(`source_detail`), integration settings service and API, status derivation,
reachability checker, reports (channels), audit, platform console API, HQ API;
the new adapter module (mapping, feeds, validator, SFTP, conversions, booking
server v3 on its own host, RTU outbox fed by the location event feed, metrics,
flags, secrets). **Database:** five new tables, two modified (Reservation,
Location). **Frontend:** settings page, integrations card, editor origin line,
reports section, HQ view, platform console, widget capturing `ref` and
`rwg_token`. **POS (FEAT-008, POS team):** origin display, settlement message.

## 4. Technical dependencies

Blocks: B12 (lock domain), B14 (availability), B15 (reservation API), B17 (widget,
editor), B18 (TableAssignment), B21 (reporting), B22 (settings, HQ), B05/B06
(identity, permissions), B07 (audit). Features: FEAT-008 (POS view, settlement
message, ADR 0009 event feed for real-time updates), FEAT-007 (must keep working on
the Google route). External: Google Actions Center partner access, SFTP accounts,
booking-server credentials, Maps Booking service account, `conversion_partner_id`
(§ 13 of the prompt). Organisational: contract clause and consent (O9), privacy
notice (O11).

## 5. File locations

Verified in the baseline: `docs/architecture/ARCHITECTURE.md` (public widget
route `/book/:locationSlug`; principle "one domain layer, several clients"),
`docs/database/DATA-MODEL.md` (Location: `slug`, unique `(organisation_id, slug)`,
`timezone`, `address`, `phone`; Reservation: `source` incl. `google`, `channel`,
`request_id`, `external_system`, `external_id`), `docs/api/API-CONTRACT.md`
(public availability; public `POST /reservations`, authoritative),
`docs/architecture/CONCURRENCY-AND-TIME.md`, ADR 0002, 0003, 0004, 0007,
`docs/security/AUTHORIZATION-MATRIX.md` (no `settings.read`; `settings.modify`,
`report.read`, `location.manage`; roles `support`, `platform_admin`),
`docs/implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md` ("Google Reserve" not
built), `docs/implementation/EXISTING-BACKEND-COMPATIBILITY-REVIEW.md` (stack,
O1), `docs/implementation/BUILD-PLAN.md` (B14, B15, B17, B21, B22). Prototype
`prototype/guestit-reservations-round13.html`: `S.intg` `i1` line 1295,
`SCR.intg` 6664, side card with fixed figures 6677–6681, widget address and embed
6268–6271, `SRC` 997, `inSettings` 984, `guestSurface` 6101, `gTimes` 6070,
`gastBeheerOpen` 5991, `gBevestig` 7593 with `src:'widget'` at 7644 and the
action "Geboekt via de widget" at 7651, `render` 1723, `intgToggle` 7439. No
production file locations are named; the production codebase has not been
inspected.

Reference behaviour in the Netlify demo build (fourth edition, not a handover),
`src/google.js`: link and slug `gSlugVan`, `gLink`, `gProdLink`; status
`googleStatus`, `googleStatusUitleg`; reachability `gControleerBereik`; public page
`gPubliekeRoute`, `gBronVoor` (ref and `rwg_token`, 30 days), `gRenderPubliek`;
the demo server bridge `gBevestig` wrapper and `gServerVerwerk` (the workplace tab
runs the unchanged widget confirmation as the server); origin `gBronOpslag`,
`gKanaalVan`; conversions `gConversieVoor`, `gConversieVerzoek`; feeds
`gMerchantFeed`, `gServicesFeed`, `gAvailabilityFeed`, `gValideer`, `gTestUpload`;
booking server `gbsHealthCheck`, `gbsBatchAvailabilityLookup`,
`gbsCreateBooking`, `gbsUpdateBooking`, `gbsGetBookingStatus`, `gbsListBookings`;
RTU `gRtu` with wrappers around `changeBookingStatus` and `updateReservation`;
time `gNaarSec`, `gVanSec`; reports `gRapportCijfers`, `gRapport`; POS
`gPosHerkomst`; screens `SCR.google`, `gTestScherm`. Demo gate `src/poort.js`
(public route without login, slug per location); `build_netlify.py` (rewrite
`/boek/*` → `reserveringen.html`).

## 6. Open points

O1 stack · O2 public domain, route and platform-unique slug · O3 partner
acceptance · O4 `conversion_partner_id` · O5 feed delivery other than SFTP · O6
legacy-documented v3 read methods · O7 status for merchant-initiated cancellation ·
O8 Place Actions API versus the help page · O9 contracts and consent · O10 Google
Offers for Booking Experiences · O11 privacy · O12 POS settlement message. Details
in the prompt § 4.

## 7. Integration instructions

Phase 1 first and on its own: it needs no Google access. Keep the adapter a
translator: every availability answer comes from the availability service the
widget uses, every booking from the authoritative create in the lock domain, every
table from Smart Seating. Never decide capacity in the adapter. Origin and token
travel with the booking request; the token goes encrypted into
`google_attribution`, never onto the reservation or into logs. The status is
computed from facts on every read (P3); do not persist a "connected" flag.
Feeds are complete feeds: a location that is paused, switched off, opted out or
unable to take online bookings is left out, which removes it at Google. Run the
validator before every upload and never upload a failing feed. Google-facing
endpoints live on their own host with basic auth from the secret store; nothing of
it ships in a frontend bundle. Flags `google_business_link` and `google_e2e` stay
off until the Product Owner confirms Google's approval; until then the adapter talks
to mocks or Google's sandbox only, and every test artefact carries `test` and is
excluded from reports and status.

## 8. Acceptance criteria

`FEATURE-PROMPT.md` § 9: the Product Owner's fifteen scenarios (1–15) plus five
of ours (16–20).

## 9. Testing and regression

Prompt § 10, including a real parallel-transaction test (Google CreateBooking and
widget create for the last capacity) and replay of a CreateBooking token after 24
hours. Regression: widget booking unchanged for visitors without attribution; the
reservation DTO differs only by `sourceDetail`; availability results identical;
FEAT-007 offers unchanged on the Google route; FEAT-008 POS flows unchanged apart
from the origin line; existing reports unchanged apart from the new section.

## 10. Known limitations

- Phases 2 and 3 cannot go live without Google's partner access, credentials and
  reviews; whether and when Google accepts Guestit is unknown (O3).
- Level 1 needs one manual step by the owner in Google; Guestit cannot verify it
  directly — *Verbonden* rests on the first booking through the tagged link.
- End-to-end offers only directly confirmable bookings (no large-group requests,
  no deposits).
- Booking Experiences are not offered inside Google (O10).
- Revenue appears only with Guestit POS and its settlement message (O12).

## 11. Outstanding tasks

1. Product Owner decisions O1 and O2; handover instruction.
2. Inventory IDs (proposed INT-101 Google link and status, INT-102 Business Link,
   INT-103 end-to-end, REP-0xx channel report, HQ-0xx Google monitoring) and
   build-plan entries.
3. Guestit's Google onboarding (prompt § 13) in parallel with Phase 1.
4. ADRs 0011 and 0012 in the first implementing round.

## 12. Developer handover checklist

- [ ] O1 and O2 decided; ADRs 0011 and 0012 accepted
- [ ] Reservation link = existing widget route, platform-unique slug with aliases; copy and open work; reachability check
- [ ] `?ref=google` → `source = google`, `source_detail = link` through the one public booking path; retries idempotent
- [ ] Status derived per P3; *Verbonden* only with evidence; test and staff-marked bookings never count
- [ ] Pause / off: Google visitors see the phone number; server refuses Google-tagged bookings; plain link unaffected; location leaves the feeds
- [ ] Reports: Google channel by origin; revenue only from POS settlements; no estimates
- [ ] POS view carries `sourceDetail`; origin visible; no token
- [ ] `rwg_token` captured, stored encrypted 30 days, conversion with exactly three fields, no personal data, nothing sent without access
- [ ] Merchant feed per Google's schema; validator blocks bad feeds; complete-feed removal
- [ ] Services and availability feeds from the widget's availability function; only directly confirmable slots; 30 days
- [ ] Booking server v3 (REST, basic auth): HealthCheck, BatchAvailabilityLookup, CreateBooking (idempotency_token → request_id), UpdateBooking (cancel within term, party change), GetBookingStatus, ListBookings; failures as `booking_failure` with HTTP 200
- [ ] RTU outbox from the event feed; booking-status PATCH and availability replace; lag alert at 5 minutes
- [ ] Epoch ↔ local time with the location's IANA zone; DST tests
- [ ] Tenant scope on all new tables; merchant and booking ids scoped; credentials only server-side
- [ ] Platform console and HQ view; audit `google.*`; metrics and flags
- [ ] Desktop, tablet and 390 px; public page mobile-first

## 13. Prototype evidence (demonstration, not implementation)

Measured on the Netlify demo build, fourth edition, on 2026-11-06; figures in the
register entry for that build. `tests/e2e_google.py` (browser, interface only),
`tests/t_google.py` (engine) and the site check `tests-site/t_site.py` (public
route on the site build). The demo runs its server in the browser: on the site, the
public page opens in any browser, and bookings are processed by that restaurant's
workplace if it is open in the same browser. Nothing is sent to Google; uploads,
conversions and real-time updates are simulations and say so.
