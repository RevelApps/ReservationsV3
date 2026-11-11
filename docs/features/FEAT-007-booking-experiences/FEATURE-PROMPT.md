# FEAT-007 — Booking Experiences

**Feature ID:** FEAT-007 · **Version:** 1.1 (specified by the Product Owner on 2026-11-05; proposals worked out while building the prototype the same day; 1.1 of the same day records the reward's use as redemptions shared with FEAT-008 — see § 13)
**Module:** Booking widget (RES-002, SET-003) · Reservations (RES) · Configuration (SET) · Capacity (CAP, consumed, never changed) · Reporting (REP)
**Affects build blocks:** B13 (reservation domain: the experience snapshot), B12 (capacity engine and concurrency: cap enforcement under lock), B14 (availability service: computing offers), B15 (reservation API), B17 (reservation workflow UI, including the public widget), B18 (table assignment, read only, Smart Optimization), B21 (reporting), B22 (settings and confirmation templates), B07 (audit events)
**Specification status:** Approved (v2.0, 2026-11-11; decision B14); handover: part of handover-002 (prepared); implementation: not started
**Baseline:** handover-001 (`../../handover/handover-001/HANDOVER-SUMMARY.md`)
**Related:** FEAT-003 (reservation types — a reservation can carry a type and an experience), FEAT-008 (POS integration — applying the reward at the table and at checkout)

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Status: approved.** Built in **block B32**; ADR 0008 is written in that block.

| Open point | Answer (2026-11-11) |
|---|---|
| O1 caps | **Daily caps and campaign-wide caps** |
| O2 reward after a change | **Staff decide**, with a warning |
| O3 phone and host-stand bookings | **No** — Guestit widget only in V1 |
| O4 partner flows (Google, TheFork) | **No** native partner flows in V1; guests who reach our own widget from Google do see offers |
| O5 large groups | Large-group requests receive **no offers**; the large-party request itself (RES-014) stays |
| O6 HQ templates | **Not in V1** |
| O7 floor-staff permission | Floor Staff record rewards with `reservation.service` (decision B3) |
| O8 default | Campaigns stay **inactive until configured and published** (new experiences start paused, P15) |
| O9 counting "shown" | **Open** (register DR-19); proposal P13 applies until decided |
| O10 requests and caps | Pending requests **count** toward caps; hold expiry rules per T11 (register DR-04) |

Rewards are recorded as redemption records (version 1.1). Per-person quantities follow the current party size and never fall below what was already redeemed (decision B16). This is **not a loyalty system**: no accounts or points (register DR-20). Other FEAT-008 benefit types applied through the POS move to post-launch.

---

## 1. Objective

While booking online, invite a guest to come at a time that suits the
restaurant better — "come at 17:00 instead of 18:00 and get a free welcome
drink" — but only when that alternative time is demonstrably available, and,
in Smart Optimization, only when it demonstrably improves how the evening's
capacity is used. The restaurant manages these *Booking Experiences* itself;
the agreed reward is frozen on the reservation, visible to the team, issued
exactly once and reported on.

## 2. Business context and the problem being solved

Many restaurants open at 17:00 while most guests want 18:00 or later. With a
90-minute table duration and 15 minutes of turn time, a table can be sold
three times (17:00–18:30, 18:45–20:15, 20:30–22:00) only if the first round
actually starts at 17:00. Today nothing in the booking flow moves a guest
from the busy hour to the early one. A small, honest incentive in the widget
can — provided it never promises a table that is not there, never gives away
rewards without a capacity reason, and never claims revenue it cannot prove.

The Product Owner's central design rule: **a Booking Experience is only
commercially meaningful when the guest's benefit contributes to better use of
the restaurant's capacity.** This is not a discount or loyalty system.

## 3. Existing functionality — what the baseline already has

**EXISTING**, verified in the handed-over inventory, data model, API contract
and prototype (`prototype/guestit-reservations-round13.html`, line numbers
from that file); not to be rebuilt:

| Item | Where | Relevance |
|---|---|---|
| Online booking through the widget | RES-002; prototype `gBevestig` (7593) | The flow the experience is added to. Re-validates at confirmation. |
| Availability per time, channel and party | CAP-006, B14; prototype `gTimes` (6070) | The only source for "is this time bookable". Offers must use exactly this check. |
| Central validation | prototype `validateReservation` (2255); API error codes | Service windows, lead time, horizon, maximum party, arrival pacing, zone and table capacity. |
| Seat suggestion / assignment | B18; prototype `suggestSeats` (2416) | Which table the engine would give; Smart Optimization reads it. |
| Arrival pacing per quarter or window | CAP-005; prototype `capBucket` (2189), `arrivalsAt` (2196), rules seed (1244), windows (1224) | "How busy is this arrival moment" — used to spread arrivals. |
| Stay rules and turn time | prototype `stay` seed (1135), `stayFit` (8626) | Duration of a reservation and the buffer between guests. |
| Offers (arrangements) | SET-004; `Reservation.offer_id`; prototype `geldigeAanbiedingen` (5938), widget switch *Show offers* (6215, 6299) | A commercial package (e.g. a set menu) with a time window. **Different from an experience**: an offer sells a product; an experience rewards a time shift. Both can be on one reservation. |
| "Name fuller times honestly" nudge | prototype widget setting `nudge` (1247, 6201) | Suggests a quieter time without any reward. Shown only when no experience card is shown, so the guest never sees two competing suggestions. |
| Reservation types | FEAT-003 (approved, not handed over) | What the guest comes for. An experience is why they come earlier. Independent; a reservation can have both. |
| Confirmation template with fields | SET-005; prototype template `t1` (1276), field tokens (6409) | Gains one field, `{experience}`. Sending itself is CONTRACT ONLY in the baseline. |
| Reporting: arrival spread over the evening, table turns | REP-001/002; prototype `kpis` (4954), `SCR.reports` (5035) | Two of the requested KPIs already exist; the experience report refers to them instead of duplicating them. |
| RevPASH only with POS data | OPT-010, `../../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §9 | Precedent: without revenue data no revenue figure is shown. Applied here. |
| Lock per (location, businessDate, service); idempotency; optimistic locking | `../../architecture/CONCURRENCY-AND-TIME.md`, ADR 0003 | The concurrency model the cap check joins. |
| Permissions `settings.modify`, `reservation.modify`, `report.read` | `../../security/AUTHORIZATION-MATRIX.md` | Reused; no new permission is required for v1 (see O7). |

**Not in the baseline:** any time-shift incentive, any reward agreement on a
reservation, any record of a reward being issued, any campaign cap. No POS
integration exists in the baseline either (the only mention is POS revenue
data for RevPASH).

## 4. Requirements

### Specified — stated in the Product Owner's specification of 2026-11-05

- **S1. Widget.** An optional Booking Experiences function inside the existing
  widget. After the guest has chosen date, party size, time — and the
  reservation type, when that question is on (FEAT-003) — Guestit checks
  whether a fitting experience exists.
- **S2. Presentation.** Example (the widget itself is in Dutch): the title
  *Maak je avond extra bijzonder!* ("make your evening extra special"), the
  text "come at 17:00 instead of 18:00 and receive a free welcome drink", and
  two clear buttons, "17:00 – including a free welcome drink" and "18:00 –
  regular reservation". The guest keeps full freedom of choice.
- **S3.** The reservation is stored with the chosen time and, if chosen, the
  experience.
- **S4. Widget UX.** Fully integrated; inviting, professional, mobile-friendly;
  subtle accents; the benefit is immediately clear; a limited number of
  relevant alternatives; only experiences for which capacity is actually
  available; the original time stays available while it has capacity and has
  not passed; the existing flow is not disturbed.
- **S5. Management.** *Settings → Booking Experiences*: create, edit,
  activate, pause and delete.
- **S6. General settings.** Name, internal description, guest-facing title
  and description, active/inactive, restaurant or location.
- **S7. Validity.** Weekdays; start and end date; a time window in which the
  experience applies; excluded dates; an optional lunch/dinner distinction.
- **S8. Conditions.** Minimum and maximum party size; the desired alternative
  times; offer only when the guest can come 30 minutes earlier; offer only
  when the guest can come 60 minutes earlier; optionally later times; a
  maximum number of reservations per experience; a configurable expected
  table duration; a configurable latest booking moment or minimum booking
  lead time.
- **S9. Reward.** Chosen from presets (free first soft drink, welcome drink,
  dessert, coffee, aperitif, side dish) or described freely; per reservation
  or per person; the conditions are shown clearly to the guest.
- **S10. Optimisation inputs.** Current occupancy, expected duration,
  available tables or capacity, opening hours, minimum turn time, party size,
  chosen date and time, the experiences available for that day and time.
  Prefer offering when the alternative spreads occupancy better or creates
  room for an extra table round (example: many reservations around 18:30 on
  Saturday → invite 17:00 or 17:30).
- **S11. Two modes.** *Manual*: the restaurant decides when experiences are
  active, for which alternative times, which reward and how many
  reservations. *Smart Optimization*: Guestit identifies favourable
  alternative times within the restaurant's conditions, offers only
  demonstrably available slots, and uses the existing capacity and
  table-assignment logic. If that logic lacks the information to compute
  extra rounds reliably, the limitation is shown and manual mode is the safe
  fallback.
- **S12.** No fictitious availability and no unfounded revenue predictions.
- **S13. Processing.** The experience is linked to the reservation; the chosen
  time and the reward are stored; the dashboard shows which experience was
  booked; staff can view its conditions; the confirmation shows it; staff can
  register that the reward was given; a clear indicator (for example a gift
  icon) in the dashboard and in the reservation details; the original
  conditions are preserved so later campaign changes do not alter existing
  agreements; the reward cannot be issued twice.
- **S14. POS.** Investigate whether existing Guestit POS integrations can
  process the reward at checkout; automatic POS settlement is not a hard
  requirement for the first implementation. *(Outcome: no POS integration
  exists in the baseline; the integration is specified separately as
  FEAT-008. FEAT-007 does not depend on it.)*
- **S15. Capacity and security.** Never cause overbooking. Respect existing
  reservations, table capacity, available times, minimum table duration, turn
  time, configurable closing times and simultaneous bookings. Re-check
  availability at final confirmation; never promise a slot that is no longer
  available. Experiences and their data are separated per restaurant/tenant.
- **S16. Reporting.** How often experiences were shown; how often selected;
  bookings with an experience; guests who chose another time because of it;
  the distribution of reservations over the evening; the average number of
  table rounds per table; the estimated cost of issued rewards. Show how
  occupancy develops where possible. Any extra-revenue figure must be shown
  as an estimate and never presented as proven growth caused by the
  experience.
- **S17. Integration.** Widget, reservation dashboard, reservation calendar,
  reservation types, availability and capacity management, confirmations,
  guest profile. Experiences are **not** reservation types; a reservation
  can carry both.
- **S18. Design.** Guestit UX/UI standards. Guest: very simple, mobile-first,
  no extra forms, benefit directly visible, clear choice between the original
  time and the alternative. Manager: create in a few steps, easy weekday and
  window selection, a clear overview of active experiences, easy to change or
  switch off temporarily, no technical configuration.
- **S19. Acceptance.** Ten scenarios, reproduced in § 9 as criteria 1–10.
- **S20. Delivery.** Full manual configuration first, with an architecture
  ready for Smart Optimization; management screens and widget presented in
  the prototype; every interaction working, no visual-only buttons or
  settings; functionality, database changes, API changes and acceptance
  tests documented for the handover to Claude Code.

### Proposed — implementation and UX choices (ours, demonstrated in the prototype)

- **P1. Entity `BookingExperience`, per location.** Fields in § 6.2.
  Location-scoped like the reservation (S6 "restaurant or location"); an HQ
  template across locations is not proposed for v1 (O6).
- **P2. Frozen agreement on the reservation.** A child record
  `ReservationExperience` (1:0..1) copies, at booking time, everything the
  guest was promised: experience id and name, guest title, booked date, the
  alternative time booked, the guest's own original time, reward kind,
  label, basis (per person / per reservation), quantity, estimated unit cost,
  the guest-facing conditions and the moment of commitment. Later edits to
  the experience never touch it (S13). Issuing is recorded as redemptions
  that reference this record (P7).
- **P3. How an offer is computed** (one function, used by the widget and
  re-run at confirmation):
  1. Only experiences that are *active*; valid on the weekday, between the
     start and end date, not on an excluded date; party size within
     min–max; and not a large-group *request* (RES-014 — a request is not a
     booking, so it gets no time-shift reward; O5).
  2. Daily cap and optional total cap not reached (P6).
  3. Candidate times: the fixed alternative times, plus the chosen time
     minus 30/60 minutes and plus 30/60 minutes where those shifts are
     switched on — within the experience's time window, on the online slot
     grid, never equal to the chosen time.
  4. Each candidate must be at least the minimum booking lead time ahead of
     *now*, measured in absolute time across day boundaries, and inside the
     chosen service when the experience is restricted to lunch or dinner.
  5. Each candidate must pass **exactly the availability check of a normal
     widget booking** (seat suggestion plus central validation, channel
     online) with the experience's duration (P8). Nothing else can make a
     time bookable.
  6. Ranking — *manual*: fixed times before shifts, then closest to the
     chosen time. *Smart*: P9.
  7. One experience per alternative time (the best-ranked); **at most two
     alternatives** are shown, always followed by the guest's own time as
     *regular reservation* (S4 "limited number").
- **P4. Widget presentation.** The card appears below the time list once a
  time is chosen, labelled *Booking Experience* with a gift icon, the guest
  title, the guest text with its placeholders (alternative time, chosen time,
  reward) filled in, one button per alternative ("17:00 – including a free
  welcome drink per person") and the regular option ("18:00 – regular
  reservation"), which is pre-selected: no default pushes the guest. The
  conditions are printed under the buttons. Choosing an alternative moves the
  selected time to it and remembers the guest's own time; changing date,
  party size or time starts over. Step 3 summarises the time and "including a
  free welcome drink per person"; the confirmation and the guest's manage page
  show "Booking Experience — 2× free welcome drink" plus the conditions. (All
  quoted texts are Dutch in the UI.) Buttons are at least 44 px high; the card is a labelled group;
  options expose `aria-pressed`.
- **P5. Authoritative confirmation.** `POST /reservations` carries the
  chosen experience; the server repeats P3 for that one experience and time
  inside the booking transaction. If it no longer holds — paused, cap
  reached, slot taken, lead time passed — the **whole booking is refused**
  with `409 EXPERIENCE_UNAVAILABLE` (a reason code in `details`); nothing is
  created. The widget then returns the guest to their own original time
  (when still bookable), keeps the entered details, and says so ("the offer
  at 17:00 has just become unavailable; your own time 18:00 is selected
  again"). Booking the alternative time silently *without* the reward would
  break the agreement the guest made, so it is not done.
- **P6. Caps.** "Maximum number of reservations per experience" (S8) is
  implemented as a **daily cap** (default) plus an **optional total cap over
  the whole campaign** (0 = none), because the specification can be read
  either way (O1). Both count *live* reservations (confirmed or request)
  carrying the experience; a cancellation or no-show frees the place. Both
  are enforced at confirmation under a lock (§ 6.5), so two simultaneous
  bookings can never exceed them (acceptance 7).
- **P7. Issuing the reward.** Every use of the reward is one immutable
  **redemption** (`benefit_redemption`, § 6.2): quantity, who, when and where.
  *Beloning verstrekt* in the back office records one redemption for
  everything still open — the reward quantity (basis × party size at that
  moment) minus what was already used. When nothing is open, a second attempt
  changes nothing (`409 EXPERIENCE_ALREADY_ISSUED`). With FEAT-008 the POS can
  record partial use (2 of 6); the block then reads *2 van 6 verstrekt*.
  *Corrigeren* reverses the back-office redemptions with
  `reservation.modify`: a redemption is never deleted, it gets status
  `reversed` with who and when, and the audit keeps the previous value. A use
  recorded in the POS is corrected in the POS (`409 REDEMPTION_IN_POS` here).
  Nothing can be issued on a cancelled or no-show reservation. If staff move the reservation to another date or time after
  booking, the experience block warns that the agreement was for the original
  moment and leaves the decision to the team (no rule is invented; O2).
- **P8. Duration.** An experience may set the expected table duration (S8);
  the reservation then uses it, otherwise the stay rules apply. It is still
  validated like any duration (service end, table, turn time).
- **P9. Smart Optimization is a deterministic rule, not a prediction.** A
  candidate is offered only if it scores above zero:
  - **+2 — extra round:** after the guest leaves the table the engine would
    assign at the alternative (end + turn time), the free time until that
    table's next reservation or the end of the service is at least the
    standard stay for that party — and the same is *not* true at the chosen
    time;
  - **+(a<sub>chosen</sub> − a<sub>alt</sub>) / a<sub>chosen</sub> — spreading:**
    when fewer guests arrive in the alternative's pacing bucket (CAP-005) than
    in the chosen time's bucket.

  Ranked by score, ties by distance to the chosen time. It reads only
  current reservations, tables, stay rules, turn time and service hours;
  it does **not** use demand prediction (PRED-002) or any revenue figure.
  Prerequisites: automatic table assignment is on and tables are
  configured; otherwise the editor states that automatic table assignment is
  off and that the manual mode applies, and the experience behaves as manual
  (S11). The UI calls it *Smart Optimization*, never "AI"
  (`../../ai/AI-GOVERNANCE.md`).
- **P10. Permissions.** Manage experiences and the widget master switch:
  `settings.modify`. Register and correct an issued reward:
  `reservation.modify`. Read the agreement: `reservation.read`. Report:
  `report.read`. Offer and booking endpoints: public, per location, rate
  limited, no guest data in offer responses.
- **P11. Audit.** `settings.update` for experience changes (create, edit,
  activate, pause, delete); `reservation.experience_attached` on booking
  (old value: the guest's own time, new value: the booked time and the
  experience name); `reservation.experience_reward_issued`;
  `reservation.experience_reward_corrected`. Widget view counts are metrics,
  not audit.
- **P12. Reporting.** Per experience: shown, selected, booked (live), booked
  at another time than first chosen, rewards issued (pieces) and estimated
  cost (issued pieces × the unit cost frozen in each agreement). Per
  evening on which an experience applied: the first round (arrivals inside
  the experience window), how many of those carried an experience, and the
  table rounds of that service (the same rule as the existing *Table turns*
  KPI). The existing *arrival spread over the evening* and *Table turns* cards answer
  the distribution and turn KPIs. The card states in words that it shows a
  correlation, not proof, and that extra revenue is not calculated because
  POS data is needed (OPT-010 precedent; S12, S16).
- **P13. Counting "shown" and "selected".** Counted once per widget session
  for each (date, chosen time, party size, experience, alternative), via a
  public, rate-limited event endpoint carrying a random session id and no
  personal data. "Booked" is derived from reservations. These counts are
  indicative (multiple tabs, bots) and labelled as such.
- **P14. Confirmation template field.** SET-005 gains the field
  `{experience}`, filled from the frozen agreement ("Booking Experience: 2×
  free welcome drink — one welcome drink per person on arrival") and empty
  when there is none. The internal name and description never
  reach guests.
- **P15. Lifecycle.** A new experience starts *paused*. Activation requires
  a name and at least one alternative time. An experience can be deleted only
  if no reservation ever carried it; otherwise it is paused (history and
  reports keep working).
- **P16. Input is validated, never silently corrected.** Allowlists for
  mode, duration, lead time, service and dates; ranges for party size
  (1–30), daily cap (1–200), quantity (1–10), cost (≥ 0); text lengths
  capped (name and title 60, text 400, conditions 300).
- **P17. Guest profile.** Shows the experiences a guest booked (latest five)
  and whether the reward was issued.
- **P18. Master switch.** *Booking Experiences* on/off in the widget
  settings and on the management screen. Off: no card, no offer endpoint
  results, an unchanged booking flow; existing agreements stay on their
  reservations.

### Open — to confirm; none blocks the start

- **O1.** Cap semantics: daily cap, total campaign cap, or both (both are
  built; either can be hidden).
- **O2.** Reward after a staff move or party change: keep, void, or team
  decides (built: the team decides, with a warning).
- **O3.** Attaching an experience to a phone or host-stand booking. Not
  specified; v1 is widget only.
- **O4.** Channel partners (Google, TheFork): proposed widget only.
- **O5.** Large-group requests excluded from offers (built) — confirm.
- **O6.** HQ templates across locations (HQ-003 inheritance): not in v1.
- **O7.** A narrower permission for floor staff to register an issued
  reward without full `reservation.modify`. The prototype's *bediening*
  role may register but not correct. Relevant for FEAT-008 (POS).
- **O8.** Production default of the master switch for existing locations
  (proposed: on — nothing shows until an experience is active).
- **O9.** "Shown" counted from client events (built) or derived server-side
  from offer responses.
- **O10.** A reservation that comes in as *request* because automatic
  confirmation is off still holds a cap place (built) — confirm.

## 5. Functional specification

1. **Settings → Booking Experiences.** List (name, reward, when, used today /
   daily cap, active switch) and an editor in seven sections: 1 General
   (name, internal description, guest title, guest text with placeholders,
   location shown); 2 Validity (weekday chips, from/to date, window from/to,
   service chips *All / Lunch / Diner …*, excluded dates); 3 Conditions
   (min/max party, fixed alternative times inside the window, shift chips
   30/60 earlier and 30/60 later, daily cap, total cap, expected table
   duration, minimum booking lead time); 4 Reward (preset chips plus *custom*,
   label, per person / per reservation, quantity, estimated cost per piece,
   conditions for the guest); 5 Mode (manual / Smart Optimization, with the
   explanation and, if applicable, the visible limitation); 6 a live preview of
   the guest card; 7 results (shown, selected, booked, issued). Header: the
   master switch and *Experience +*. Delete in the footer, refused with
   advice to pause when the experience was ever booked.
2. **Widget** per P4; the regular booking flow is otherwise unchanged.
3. **Confirmation** (widget done screen, manage page, confirmation template
   field) per P4 and P14.
4. **Back office.** A gift icon on the reservation in the list, the mobile
   list, the time matrix and the dashboard; muted once issued. In the
   reservation editor: a pill with the experience name and, at the top of the
   *General* tab, a block with the reward for this party, the conditions, when
   it was agreed, the status (*Nog te verstrekken / x van N verstrekt /
   Verstrekt / Geannuleerd / No-show*), the *Beloning verstrekt* action and,
   once issued, who, when and where, plus *Corrigeren* for permitted roles
   (back-office redemptions only).
5. **Guest profile** per P17. **Reporting** per P12.

## 6. Technical requirements and integration

### 6.1 Contract first

All endpoints follow `../../api/API-CONTRACT.md` (error envelope, stable
English codes, correlation id, idempotency, optimistic locking).

| Method | Route | Auth / permission | Purpose |
|---|---|---|---|
| GET | `/…/:l/booking-experiences` | session, `settings.modify` | list with usage today and in total |
| POST | `/…/:l/booking-experiences` | session, `settings.modify` | create (starts `paused`) |
| GET / PATCH / DELETE | `/…/:l/booking-experiences/:id` | session, `settings.modify` | read, change (with `version`), delete only when never used (`409 EXPERIENCE_IN_USE`) |
| POST | `/…/:l/booking-experiences/:id/activate` · `/pause` | session, `settings.modify` | status; activation validates P15 (`422 EXPERIENCE_INCOMPLETE`) |
| GET | `/…/:l/availability/experiences?date&time&partySize&type` | public / session | up to two offers for the chosen time; indicative |
| POST | `/…/:l/booking-experiences/events` | public, rate limited | `{sessionId, experienceId, date, chosenTime, alternativeTime, partySize, kind: shown\|selected}` → `202`; no personal data |
| POST | `/…/:l/reservations` | as today | body gains `experience: {id, originalTime}`; `time` is the alternative; authoritative re-check (P5) |
| GET | `/…/:l/reservations[/:id]` | as today | read model gains `experience` (the frozen agreement with `total`, `used` and its redemptions) and the list DTO `hasExperience`, `experienceIssued` (derived: nothing left to issue) |
| POST | `/…/:l/reservations/:id/experience/issue` | session, `reservation.modify`, Idempotency-Key | records one redemption for the open quantity; `409 EXPERIENCE_ALREADY_ISSUED`, `409 RESERVATION_NOT_LIVE` |
| POST | `/…/:l/reservations/:id/experience/correct` | session, `reservation.modify` | reverses the back-office redemptions (status `reversed`); `409 REDEMPTION_IN_POS` when the use was recorded in the POS; audited with the previous value |
| GET | `/…/:l/reports/booking-experiences?from&to` | session, `report.read` | per-experience KPIs and per-evening rows (P12) |

Offer response (example):

```json
{ "chosenTime": "18:00",
  "offers": [ { "experienceId": "bx_…", "alternativeTime": "17:00", "durationMin": 90,
                "title": "Make your evening extra special!",
                "text": "Come at 17:00 instead of 18:00 and receive a free welcome drink per person.",
                "reward": { "label": "a free welcome drink", "basis": "per_person", "quantity": 1 },
                "conditions": "One welcome drink per person on arrival. Not exchangeable for cash." } ] }
```

Titles, texts, labels and conditions are the restaurant's own, in the
widget's language (Dutch in the prototype).

New conflict codes: `EXPERIENCE_UNAVAILABLE` (details.reason:
`inactive | not_valid | cap_reached | capacity | lead_time | time_mismatch`),
`EXPERIENCE_ALREADY_ISSUED`, `EXPERIENCE_IN_USE`, `RESERVATION_NOT_LIVE`,
`REDEMPTION_IN_POS`; validation code `EXPERIENCE_INCOMPLETE`.

### 6.2 Data model (additive migration, reversible, no backfill)

**`booking_experience`** — `id`, `location_id NOT NULL`, `organisation_id`,
`name`, `internal_description`, `guest_title`, `guest_text`, `status`
(`active|paused`), `mode` (`manual|smart`), `weekdays smallint[]` (1 = Monday
… 7 = Sunday; empty = every day), `valid_from date NULL`, `valid_until date
NULL`, `window_start time`, `window_end time`, `excluded_dates date[]`,
`service_id NULL` (lunch/dinner restriction; the prototype matches on the
service name), `min_party`, `max_party`, `fixed_times time[]`,
`shift_earlier_min smallint[]` and `shift_later_min smallint[]` (subsets of
{30, 60}), `daily_cap int NOT NULL`, `total_cap int NULL`, `duration_min int
NULL` (NULL = stay rules), `min_lead_min int NOT NULL`, `reward_kind`
(`first_soft_drink|welcome_drink|dessert|coffee|aperitif|side_dish|custom`),
`reward_label`, `reward_basis` (`per_person|per_reservation`),
`reward_quantity smallint` (1–10), `reward_unit_cost numeric(8,2)` (estimate
for reporting only), `guest_conditions`, `version`, `created_at/by`,
`updated_at/by`. Checks: `min_party <= max_party`, `window_start <=
window_end`, caps ≥ 1 or NULL, shifts ⊆ {30, 60}. RLS on `location_id`.
Index `(location_id, status)`.

**`reservation_experience`** — `reservation_id` PK/FK, `location_id NOT
NULL`, `experience_id` FK `ON DELETE RESTRICT`, `experience_name`,
`guest_title`, `booked_date`, `booked_time`, `original_time`, `reward_kind`,
`reward_label`, `reward_basis`, `reward_quantity`, `reward_unit_cost`,
`guest_conditions`, `committed_at`. Written in the reservation's
transaction and sharing its `version`. RLS. Indexes `(experience_id)`,
`(location_id, booked_date)`.

**`benefit_redemption`** — one row per use of a reward: `id` (client- or
server-generated, unique per location), `location_id NOT NULL`,
`reservation_id` FK, `benefit_ref` (`experience` in this feature),
`quantity smallint` (≥ 1), `source` (`back_office`), `applied_by_user_id`,
`applied_at`, `status` (`applied|reversed`), `reversed_by_user_id NULL`,
`reversed_at NULL`, `reversal_reason NULL`. Never deleted; a correction sets
`reversed`. Used = the sum of `applied` quantities. RLS. Indexes
`(reservation_id)`, unique `(location_id, id)`. FEAT-008 extends this table
with POS references (device, order, line, amount) and the status `conflict`;
designing it as rows now means that extension is additive.

**`booking_experience_daily_stat`** — `(experience_id, stat_date)` PK,
`location_id`, `shown int`, `selected int`. Aggregated from P13 events.

`Reservation` itself is **UNCHANGED** (the agreement is a child record).
The confirmation template body is text; the new field needs no schema
change.

### 6.3 Where the logic lives

The offer function (P3/P9) belongs to the availability service (B14) and
calls the same capacity engine (B11/B12) and assignment proposal (B18) as a
normal booking. The write path (B15) re-runs it for the one requested
experience. There is exactly one implementation of "is this time bookable";
the experience code never re-implements capacity.

### 6.4 Tenant isolation

Every table carries `location_id` with RLS; offer, event and booking
endpoints resolve the location from the route; an experience id from
another location is `404`. Cross-tenant access is a BLOCKER by definition
(CLAUDE.md § 11).

### 6.5 Concurrency — requires an ADR

Proposed: inside the booking transaction, after taking the service lock
domain of ADR 0003 (fixed order), lock the `booking_experience` row
`FOR UPDATE`, count live `reservation_experience` rows for the date (daily
cap) and overall (total cap), then insert. Lock order service → experience
avoids deadlocks; volume per experience is low. Cancelling or no-showing
needs no counter maintenance because usage is counted, not stored. Deciding
a lock is an ADR topic (CLAUDE.md § 3c): add `ADR 0008 — Booking Experience
caps under the experience row lock` in the round that implements it.

### 6.6 Observability and flags

Metrics: offers computed, shown, selected, experience bookings,
`EXPERIENCE_UNAVAILABLE` by reason, rewards issued (from redemptions). Logs without personal
data. Feature flag `booking_experiences` per location
(`../../engineering/FEATURE-FLAGS.md`): owner Product Owner, default off
until verified, removed after rollout.

## 7. Business rules and edge cases

- An offer is never shown for a time the normal widget would not offer.
- The guest's own time is never removed or hidden because an experience
  exists.
- Changing date, party size or time withdraws the chosen offer.
- Two experiences proposing the same time: the better-ranked one is shown.
- A cap place is held by confirmed and request reservations; cancellation
  and no-show free it.
- Editing or pausing an experience never changes an existing agreement;
  a paused experience stops being offered, including to a guest who is still
  filling in their details (refused at confirmation, P5).
- Switching the feature off leaves availability and the booking flow
  exactly as without the feature.
- Moving a reservation keeps the agreement and shows a warning (O2).
- Party size changes after booking: the issued quantity is computed when
  issuing, from the party size at that moment.
- Reservations imported or created at the host stand carry no experience
  (O3).
- A reservation can carry a reservation type, an offer and an experience at
  the same time; none affects the others.
- Past-midnight services: times and lead time are compared in absolute time.

## 8. Implementation instructions

1. O1–O10 do not block the start; the proposals apply unless overruled.
2. ADR 0008 (§ 6.5) and the contract (§ 6.1) first.
3. Migration (§ 6.2); repository with RLS; settings API and screen (B22).
4. Offer function in the availability service, reusing B11/B12/B14/B18;
   offer endpoint; widget card (B17); events endpoint.
5. Write path: `experience` on create, authoritative re-check, snapshot in
   the same transaction, conflict codes, widget fallback (P5).
6. Back-office indicators, editor block, issue/correct as redemptions,
   guest profile.
7. Reporting card (B21) and the template field (B22).
8. Smart Optimization last, behind its own setting, with the manual
   fallback and the visible limitation.
9. Do **not** add revenue estimates, demand prediction, POS settlement,
   loyalty points, discounts on the bill, or any second availability
   calculation. (Applying rewards in the POS and a discount as a reward are
   FEAT-008, specified separately.)

## 9. Acceptance criteria

1. **(PO)** A restaurant activates a free welcome drink for reservations at
   17:00 on Friday and Saturday.
2. **(PO)** A guest choosing 18:00 is offered 17:00 if it is available.
3. **(PO)** The guest chooses the experience and sees it in the confirmation.
4. **(PO)** Staff see the experience including the reward in the dashboard.
5. **(PO)** The experience is not shown on days on which it is not valid.
6. **(PO)** The experience is not shown when the alternative slot is full.
7. **(PO)** The campaign cap is respected, including with simultaneous
   bookings.
8. **(PO)** Existing reservations keep their original conditions when the
   experience is changed.
9. **(PO)** With Booking Experiences switched off, the existing booking flow
   works completely.
10. **(PO)** A reservation can carry a reservation type and a Booking
    Experience at the same time.
11. Never more than two alternatives; the regular option is always present
    and pre-selected.
12. Every offered time passes the normal availability check with the
    experience's duration; an excluded date, an out-of-range party, a
    request-sized group or a passed lead time gives no offer.
13. A refused confirmation (paused, cap reached, slot taken) creates nothing
    and returns the guest to their own time with their details kept.
14. The reward is never issued beyond its quantity: a second *Beloning
    verstrekt* changes nothing; a correction reverses the redemption (never
    deletes it) and is audited; nothing is issued on a cancelled or no-show
    reservation.
15. Smart Optimization offers only alternatives that create an extra round
    or spread arrivals, and falls back visibly to manual when automatic
    table assignment is off or no tables exist.
16. Report figures equal the stored data; no revenue figure is shown.
17. Permissions per P10; another location's experience or agreement is
    `404`.
18. The confirmation field `{experience}` is filled from the agreement and
    empty without one.
19. Desktop and 390 px; touch targets ≥ 44 px; the card is announced as a
    group with pressed states.

## 10. Testing requirements

Unit: candidate generation, validity, lead time across midnight, ranking,
caps, snapshot shape, redemption rules (open quantity, reversal, no
delete). Contract: every endpoint and error
code above. Integration: offer → create with experience → read → issue →
correct; edit and pause after booking; master switch. **Concurrency: two
real concurrent creates for the last cap place — exactly one `201`, one
`409 EXPERIENCE_UNAVAILABLE`, never both** (the prototype can only simulate
this in one browser; the production test must use parallel transactions).
Security: cross-tenant `404`; public endpoints leak no guest data; rate
limits. E2E at desktop and 390 px. Regression: availability results and the
booking flow are identical with the feature off.

## 11. Expected final behaviour

Friday afternoon a guest opens the widget, picks two people and 18:00. Below
the times a quiet card invites her to come at 17:00 instead and receive a
free welcome drink per person, with a button for 17:00 including the drink
and the pre-selected 18:00 as a regular reservation. She taps 17:00 and
confirms; the confirmation reads "Booking Experience: 2× free welcome drink"
with the conditions. That evening the host sees a gift icon next to her name, opens
the reservation, reads what was agreed, serves the drinks and taps *Beloning
verstrekt*; the icon turns grey and cannot be used twice. On Monday the
manager sees how often the offer was shown, chosen and booked, what the
drinks cost, and how the first round and table rounds developed — without a
revenue claim nobody can prove.

## 12. Demonstrated in the prototype

Built into the Netlify demo build of 2026-11-05 (second edition) on top of the
round-13 prototype; not part of any handover. Evidence for the prototype
only — it says nothing about the production codebase:

- `tests/e2e_experiences.py` (browser category: every action through the
  visible interface) — the ten scenarios plus rights, reporting, the total
  cap, the template field, an offer that lapses while the guest types, and
  390 px.
- `tests/t_experiences.py` (engine category) — offer and validity,
  engine-proven capacity only, the cap with two simultaneous widget sessions
  (simulated in one page), frozen terms, single issue, Smart Optimization,
  lead time across the date boundary, rights, the report rows recomputed
  independently.
- The full round-13 regression suite was re-run on the same build; the
  results and their known environmental failures are recorded in the
  handover register.
- Third edition (with FEAT-008): the issue is recorded as redemptions
  (`voordeelGebruik`), shown as *x van N verstrekt* when partly used, and
  *Corrigeren* refuses a use recorded in the POS; covered by
  `t_experiences` and `t_pos`.

Building it surfaced one defect in our own first draft, fixed before
delivery: the minimum booking lead time was only applied to same-day
offers. It is now measured in absolute time (P3.4); `t_experiences` § 11
covers it.

## 13. Changes since version 1.0

Version 1.1 (2026-11-05) changes how the use of a reward is stored, so that
FEAT-008 (POS integration) can build on it without a later migration. No
specified requirement (S-items) changed.

| Where | Version 1.0 | Version 1.1 |
|---|---|---|
| P2, P7 | Issue recorded once on the agreement (`issued_at`, `issued_by_user_id`, `issued_quantity`) | Each use is a `benefit_redemption` row; *Beloning verstrekt* records the open quantity; partial use possible through the POS |
| P7, § 6.1 | *Corrigeren* reverts the issue | *Corrigeren* reverses back-office redemptions (status `reversed`, never deleted); `409 REDEMPTION_IN_POS` for a use recorded in the POS |
| § 5.4 | Status *Nog te verstrekken / Verstrekt* | adds *x van N verstrekt* and where the use was recorded |
| § 6.1 | Read model `experience`, list `experienceIssued` | `experience` carries `total`, `used` and redemptions; `experienceIssued` is derived |
| § 6.2 | Three tables | Four: `benefit_redemption` added; the three `issued_*` columns removed from `reservation_experience` |
| § 8.9 | Discounts on the bill excluded | Still excluded here; pointer to FEAT-008 |
| § 9 (14), § 10 | Issue once | Never beyond the quantity; reversal instead of delete |
