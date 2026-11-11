# FEAT-007 — Handover specification

**Feature ID:** FEAT-007 — Booking Experiences
**Version:** 1.1 (specified by the Product Owner on 2026-11-05; 1.1 of the same day stores the reward's use as redemptions — § 13)
**Module:** Booking widget · Reservations · Configuration · Reporting (Capacity consumed, not changed)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved (v2.0, 2026-11-11; decision B14)** |
| Handover status | **Part of handover-002** (prepared, awaiting the product owner's confirmation) |
| Implementation status | **Not started** |
| Previous handover | handover-001 (the baseline) |
| Open points | O1–O10, none blocking |
| Required ADR | ADR 0008 — cap enforcement under the experience row lock (prompt § 6.5) |

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Specification status:** Approved (v2.0, 2026-11-11; decision B14); handover: part of handover-002 (prepared); implementation: not started

The full update — answers to the open points and scope changes — is at the top of `FEATURE-PROMPT.md` in this directory.

---

## 1. Summary

Restaurants define *Booking Experiences*: a reward (welcome drink, dessert, …)
for a guest who books at a time that uses capacity better — typically 17:00
instead of 18:00. The widget offers at most two such alternatives, only for
times the existing availability check can honour, within daily and optional
total caps; the server re-checks at confirmation. The agreed reward is frozen
on the reservation, shown to staff with a gift icon, issued as recorded
redemptions (never beyond the agreed quantity) and reported on, without
revenue claims. Smart Optimization is a deterministic rule that
only offers an alternative when it creates an extra table round or spreads
arrivals.

## 2. Exact differences against the previously transferred version

| # | Item | Kind | Difference |
|---|---|---|---|
| 1 | `BookingExperience` (location-scoped) | **NEW** | Configuration entity; prompt § 6.2. |
| 2 | `ReservationExperience` (1:0..1 child of Reservation) | **NEW** | The frozen agreement. |
| 2b | `BenefitRedemption` | **NEW** | The issue record: one row per use, reversed by status, never deleted; FEAT-008 extends it for the POS. |
| 3 | `BookingExperienceDailyStat` | **NEW** | Shown/selected counts per experience per day. |
| 4 | Settings → Booking Experiences (list, editor, master switch) | **NEW** | B22; `settings.modify`. |
| 5 | Offer function in the availability service + `GET /availability/experiences` | **NEW** | Uses the existing engine; no second capacity calculation. |
| 6 | `POST /booking-experiences/events` | **NEW** | Public, rate limited, no personal data. |
| 7 | `POST /reservations` | MODIFIED | Optional `experience {id, originalTime}`; authoritative re-check; `409 EXPERIENCE_UNAVAILABLE`. |
| 8 | Reservation read model and list DTO | MODIFIED | `experience` (agreement with `total`, `used`, redemptions); `hasExperience`, `experienceIssued` (derived). |
| 9 | `POST /reservations/:id/experience/issue` · `/correct` | **NEW** | `reservation.modify`; issue records one redemption for the open quantity, idempotent; correct reverses back-office redemptions (`409 REDEMPTION_IN_POS` otherwise); audited. |
| 10 | Widget step *time* (RES-002) | MODIFIED | Experience card below the times; summary, confirmation and manage page show the reward. |
| 11 | Widget nudge *name fuller times honestly* (prototype setting `nudge`) | MODIFIED | Suppressed while an experience card is shown. |
| 12 | Back office: list, mobile list, time matrix, dashboard, reservation editor, guest profile | MODIFIED | Gift icon; editor block with issue/correct; guest-profile section. |
| 13 | Confirmation template fields (SET-005) | MODIFIED | New field `{experience}`. |
| 14 | Reporting (REP) | MODIFIED | One card: per-experience KPIs and per-evening first round and table rounds. |
| 15 | Audit (B07) | MODIFIED | `reservation.experience_attached`, `…_reward_issued`, `…_reward_corrected`; settings changes as `settings.update`. |
| 16 | Concurrency (ADR 0003 lock domain) | MODIFIED | One extra lock (experience row) after the service locks; ADR 0008. |
| 17 | Availability results, capacity rules, validation codes, table assignment | UNCHANGED | Read only. With the feature off, results are identical. |
| 18 | Offers / arrangements (SET-004), reservation types (FEAT-003) | UNCHANGED | Independent; may coexist on one reservation. |
| 19 | `Reservation` table | UNCHANGED | The agreement is a child record. |
| 20 | Revenue estimates, demand prediction (PRED-002), POS settlement | **Explicitly excluded** | S12; OPT-010 precedent; POS is FEAT-008. |

## 3. Affected components

Backend: availability service (offer function), reservation service and
repository (agreement in the same transaction, re-check, conflict codes),
settings service, reporting, template rendering, audit, metrics, rate limiter.
Database: four tables. Frontend: settings screen; widget card and fallback;
back-office icons, editor block, guest-profile section; reporting card.

## 4. Technical dependencies

B11/B12 (constraint and capacity engine, lock domain), B13/B15 (reservation
domain and API), B14 (availability), B17 (widget and back-office UI), B18
(assignment proposal, read only, Smart Optimization), B21 (reporting), B22
(settings, templates), B06 (permissions), B07 (audit). FEAT-003 is not a
dependency: when present, the widget asks the type before the experience
check. FEAT-008 (POS) consumes this feature's agreement and issue record;
FEAT-007 does not depend on it.

## 5. File locations

Verified in the baseline: `docs/product/FEATURE-INVENTORY.md` (RES-002,
RES-013, RES-014, CAP-005, CAP-006, SET-003, SET-004, SET-005, REP-001,
REP-002, OPT-010, PRED-002), `docs/api/API-CONTRACT.md` (error envelope,
`POST /reservations`, `GET /availability`),
`docs/database/DATA-MODEL.md` (Reservation with `offer_id`),
`docs/security/AUTHORIZATION-MATRIX.md` (`settings.modify`,
`reservation.modify`, `report.read`),
`docs/architecture/CONCURRENCY-AND-TIME.md` and ADR 0003 (lock domain),
`docs/ai/AI-GOVERNANCE.md` (no "AI" label for deterministic rules),
`docs/ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §9 (no revenue KPI without POS
data). Prototype `prototype/guestit-reservations-round13.html`:
`validateReservation` line 2255, `suggestSeats` 2416, `gTimes` 6070,
`gBevestig` 7593, `capBucket` 2189, `arrivalsAt` 2196, `stayFit` 8626,
`kpis` 4954, `SCR.reports` 5035, widget seed with `nudge` 1247, nudge
rendering 6201, offers in the widget 6215, template `t1` 1276, template
field tokens 6409. No production file locations are named; the production
codebase has not been inspected.

The reference behaviour lives in the Netlify demo build (not part of any
handover): functions `bxAanbod` (offer), `bxKandidaten`, `bxGeldtOp`,
`bxBoekbaar`, `bxExtraRonde`, `bxControle` (confirmation re-check),
`bxSnapshot` (agreement), `bxVerstrekt` / `bxVerstrektTerug` (issue,
correct; since the third edition through the shared redemption functions
`voordeelGebruik` / `voordeelTerug`), `bxRapport` / `bxAvonden` (report),
`SCR.bx` / `bxEditor` (management), `widgetBx` (card).

## 6. Open points

O1 cap semantics · O2 reward after a move or party change · O3 host-stand
bookings · O4 channel partners · O5 requests excluded · O6 HQ templates ·
O7 floor-staff permission (FEAT-008) · O8 default of the master switch ·
O9 how "shown" is counted · O10 request reservations hold a cap place.
Details and proposals in the prompt § 4. None blocks the start.

## 7. Integration instructions

Contract first, ADR 0008 first. One offer function, owned by the
availability service and re-run by the write path; it calls the existing
engine and never duplicates capacity rules. The agreement is written in the
reservation's transaction and shares its `version`; it is never rewritten by
an experience change. A refused confirmation creates nothing. Master switch
off ⇒ offer endpoint returns no offers and the booking flow is byte-for-byte
the existing one — verify by regression test, not by review. Smart
Optimization reads only current reservations, tables, stay rules, turn time
and service hours; no predictions, no revenue. Tenant scope on every table
and endpoint; an id from another location is `404`.

## 8. Acceptance criteria

`FEATURE-PROMPT.md` § 9: the Product Owner's ten scenarios (1–10) plus nine
of ours (11–19).

## 9. Testing and regression

Prompt § 10, including a real parallel-transaction test for the last cap
place. Regression: availability (CAP-006) and booking (RES-002) results
unchanged with the feature off and with no active experience; offers
(SET-004), reservation types (FEAT-003) and the nudge behave as before when
no card is shown; report figures for existing KPIs unchanged.

## 10. Known limitations

- Smart Optimization needs automatic table assignment and configured tables;
  without them it falls back to manual, visibly.
- The extra-round test looks at the table the engine would assign *now*; a
  later reassignment can change the outcome. It is a deterministic estimate
  of room, not a guarantee that the room will be sold.
- "Shown" and "selected" are indicative counts (tabs, bots).
- No revenue figure: without POS data a time shift proves nothing about
  revenue (S12, OPT-010).
- Widget only (O3, O4); not for large-group requests (O5).
- The reward is registered manually until FEAT-008 lets the POS apply it.

## 11. Outstanding tasks

1. Product Owner's handover instruction; then inventory IDs (proposed
   SET-008 configuration, RES-0xx agreement, REP-005 report) and build-plan
   entries.
2. ADR 0008; contract; migration; settings; offer function and endpoint;
   widget; write path; back office; reporting; template field; Smart
   Optimization; tests.

## 12. Developer handover checklist

- [ ] ADR 0008 accepted; lock order service → experience
- [ ] Offer uses the existing availability check with the experience's duration; no second capacity calculation
- [ ] At most two alternatives; the regular option always present and pre-selected
- [ ] Validity: weekday, dates, excluded dates, window, service, party, not for requests
- [ ] Lead time measured in absolute time across midnight
- [ ] Daily cap and optional total cap enforced under lock; cancel/no-show free the place
- [ ] Authoritative re-check at confirmation; `409 EXPERIENCE_UNAVAILABLE` creates nothing; widget returns to the guest's own time with details kept
- [ ] Agreement frozen in `reservation_experience`; experience edits never change it
- [ ] Issue as `benefit_redemption` rows, never beyond the quantity; correct = status `reversed` (never delete) with `reservation.modify`; audited; not on cancelled/no-show
- [ ] Gift icon in list, mobile list, time matrix, dashboard; editor block; guest profile
- [ ] `{experience}` template field; internal name never sent to guests
- [ ] Report: shown, selected, booked, other time, issued, estimated cost; per evening first round and table rounds; no revenue
- [ ] Smart Optimization deterministic; visible fallback; never labelled AI
- [ ] Master switch off ⇒ identical booking flow
- [ ] Tenant scope and RLS on four tables; `404` out of scope; rate limits on public endpoints
- [ ] Desktop and 390 px; ≥ 44 px targets; group label and pressed states

## 13. Changes since version 1.0

The use of the reward is stored as `benefit_redemption` rows instead of three
`issued_*` columns on `reservation_experience`: partial use, the device and
order line (FEAT-008) and a reversal history then fit without migrating the
issue columns later. Rows 2, 2b, 8 and 9, § 3, § 5 and the checklist are
updated; the prompt's § 13 lists every change. No specified requirement
changed, and FEAT-007 remains implementable on its own.
