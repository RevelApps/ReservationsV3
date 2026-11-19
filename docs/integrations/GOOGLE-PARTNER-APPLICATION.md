# Google partner application — investigation (block B33)

- **Status:** investigated and documented; **not applied for, not accepted.**
  Nothing in Guestit claims Google partner access.
- **Date:** 2026-11-19 · **Owner:** Product Owner (application), Guestit
  platform and operations (credentials, hosting)
- **Decisions and registers:** decision B14 (no booking inside Google in V1),
  decision B17 (investigate the partner application during development),
  register DR-05 (public domain and Google acceptance), DR-09 (legal and
  privacy), DR-97 (block B33 scope).
- **Sources:** FEAT-009 §§ 2, 12 and 13, which record Google's official
  documentation as checked on 2026-11-06 (FEAT-009 § 14). This document adds
  no new claim about Google; anything not in those sources is an open
  question below.

## 1. What works without Google (phase 1, built in block B33)

Each location has its own booking link with `?ref=google`. The owner pastes it
on the location's Google Business Profile by hand; bookings through it arrive
with origin *Google · reservation link* and run through the same availability,
Smart Seating and capacity rules as every other booking. The Google page shows
a status derived from facts, and *Verbonden* only after a real guest booked
through the link. Pausing or switching off refuses Google-tagged bookings on
the server. None of this needs Google's permission or any credential.

## 2. What needs Google's acceptance (phases 2 and 3)

| Capability | Phase | Needs from Google (FEAT-009 § 12) |
|---|---|---|
| Business Link feed: Guestit places the booking link for opted-in locations | 2 | partner access, SFTP accounts, Google's launch approval |
| Conversion tracking with `rwg_token` | 2 | partner access, a `conversion_partner_id` |
| Booking inside Google (booking server, availability feeds, real-time updates) | 3 — deferred (decision B14) | a public HTTPS booking server with agreed credentials, a Maps Booking service account, sandbox and production reviews |
| Link placed automatically through the Place Actions API | optional 1b | Business Profile API access approval, each owner's OAuth consent, sandbox verification |

## 3. The application route (FEAT-009 § 13)

1. Choose the path: Business Link first, end-to-end afterwards.
2. Apply through the Actions Center interest form for reservations, or a
   Google business-development contact.
3. Contracts: a direct contractual relationship with every restaurant in the
   feed — a clause in Guestit's terms, with an in-product consent
   (*Join when available*, left out of block B33 by DR-97 b).
4. Merchant data: correct names, addresses, phone numbers and Maps listings
   (Place IDs) per opted-in location. Block B33 lets the owner record these for
   their own check; nothing is sent.
5. Partner Portal and SFTP: request access, submit Guestit's SSH key, upload
   sample feeds, review merchant matches.
6. Conversion tracking: obtain the `conversion_partner_id`; mock, then debug
   endpoint, then production.
7. Opt-outs: an opt-out page linked from the Partner Portal; opt-outs and
   "Remove Provider" handled within Google's terms.
8. Pilot and launch: run the pilot and Google's launch readiness questionnaire.
9. End-to-end (later): the booking server, feeds, real-time updates, reviews.
10. Optional: Business Profile API access for the Place Actions API.
11. Legal and privacy: privacy notice for guest data received through Google;
    retention of attribution data.
12. Operations: monitoring and on-call for feeds, the booking server and
    real-time updates.

## 4. Open questions (not answered by any source in this repository)

- Whether and when Guestit applies, and through which contact (product owner).
- Control of `reserve.guestit.com` and its certificate (DR-05).
- The merchant contract clause, the consent text and the privacy notice
  (DR-09).
- Who holds and rotates partner credentials once they exist (platform and
  operations); they belong in the secret store, never in the repository
  (ADR 0011).

## 5. What the product shows until then

The Google page lists Business Link and end-to-end as *Nog niet beschikbaar*
and says partner functions come only when Google accepts Guestit as a partner
(FEAT-009 acceptance 13).
