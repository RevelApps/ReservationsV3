# 0011 — Google adapter as an integration module

- **Status:** Proposed (block B33; accepted with the merge of its pull request)
- **Date:** 2026-11-19
- **Owner:** Product Owner + Architecture
- **Affects:** block B33 (phase 1); FEAT-009 phases 2–3 later; modules `google`, `public-booking`, `reservations`

## Context
FEAT-009 lets restaurants take bookings from Google Search and Google Maps in
three levels: the restaurant's own booking link on its Google Business Profile
(phase 1), Guestit as a Google partner placing that link through the Business
Link feed with conversion tracking (phase 2), and booking inside Google through
a booking server (phase 3). Only phase 1 is in V1 (decision B14); phases 2–3
wait for Google's partner acceptance and are not verified (registers DR-05,
DR-09). Google must never become a second reservation engine: the same
availability, Smart Seating, capacity rules and reports must apply to every
Google booking (FEAT-009 P8). ADR 0015 already says integrations are inbound
only and isolated behind adapters.

## Decision
- **One integration module.** Everything Google lives in the NestJS module
  `apps/api/src/modules/google` (decision T1). It holds no reservation logic:
  a Google booking takes the one public booking path
  (`public-booking.service.ts` → `ReservationsService.create`) with the same
  availability check, lock domain and assignment as every widget booking.
  Later phases add their feed generator, conversion sender and booking server
  here, each calling the existing Reservations services, never the tables.
- **Data ownership.** The module owns `google_integration` (one row per
  location, created on the first save; tenant-scoped with row-level
  security). The reservation keeps owning its origin: `source = google` and
  `source_detail = link` for the Google-tagged link (DR-96); `business_link`
  and `e2e` are reserved for phases 2–3. Only the public booking path writes
  these details; staff writes refuse them, so a staff-marked booking never
  counts as evidence.
- **Status is derived, never stored.** The page's status is computed on each
  read from facts: the owner's choice (active, paused, off), the link check,
  real guest bookings through the link, and "I added the link" (P3). There is
  no switch that claims a connection.
- **The owner's choice is enforced by the server.** While Google is paused or
  off, the public booking path refuses a Google-tagged booking
  (409 `GOOGLE_PAUSED`) and the booking page shows the restaurant's phone
  number to visitors from Google; the plain link keeps working (P4).
- **No outgoing calls in phase 1.** The link check is internal — the slug,
  the booking page and online bookability (DR-97 a). Nothing is sent to
  Google; the listing data is for the owner's own check.
- **Secrets.** Phase 1 has none. Partner credentials of phases 2–3 (SFTP
  keys, booking-server basic auth, the Maps Booking service account) live in
  the secret store, never in the database or the frontend bundle.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| A separate Google service or worker with its own copy of availability | a second engine; FEAT-009 P8 and § 8 forbid it |
| Store the status in the table and let the owner switch it to "connected" | a status without evidence; FEAT-009 P3 and acceptance 13, 16 forbid it |
| Check the link with an HTTP request to the public domain | control of `reserve.guestit.com` is not verified (DR-05); it fails on staging and locally (DR-97 a) |
| `source_detail = google` for the link (the B37 spelling) | the detail would not say which Google route was used; phases 2–3 need `business_link` and `e2e` (DR-96) |

## Consequences
**Positive:** one booking path for every channel; Google bookings appear in
the list, the editor, the reports and (later) the POS without special cases;
phases 2–3 extend the module and the origin values without a migration of the
reservation.
**Negative or cost:** the link check cannot see a broken DNS or certificate on
the public domain; that needs monitoring when DR-05 is verified. The B37
spelling `source_detail = google` is read as `link` in two queries (evidence
and the channel report) until old rows age out.
**What this blocks or enforces:** no Google code may write reservations or
compute availability itself; no status may appear as connected without a real
guest booking through the link (or, in phases 2–3, Google's production
acceptance); no Google partner function is shown as available before Google
accepts Guestit.
