# FEAT-003 — Reservation types with colours, in the widget and the back office

**Feature ID:** FEAT-003 · **Version:** 2.2 (requirements customer-confirmed 2026-11-05; proposals refined while building the demo on 2026-11-05 — see § 13; build-block references corrected — see § 14)
**Module:** Reservations (RES) · Configuration (SET) · Booking widget
**Affects build blocks:** B13/B15 (reservation domain and API), B17 (back-office screens and the public widget), B22 (type settings), B21 (reporting)
**Specification status:** Approved (v2.0, 2026-11-11; decision B13); handover: part of handover-002 (prepared); implementation: not started
**Baseline:** handover-001 (`../../handover/handover-001/HANDOVER-SUMMARY.md`)

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Status: approved.** Built in **block B29**.

| Open point | Answer (2026-11-11) |
|---|---|
| O1 type in emails | **Yes:** the type's name (not its colour) appears in the confirmation email and on the guest's manage page (master v1.1) |
| O2 one list per location or from HQ | **Per location** |
| O3 retire the free-text *Occasion* field | **No — decided differently from the proposal:** the free-text *Occasion* field **stays** and is shown in the relevant reservation views, alongside the type (decision B13) |

The proposals P1–P9 apply as written, except where they would hide *Occasion*.

---

## 1. Objective

Let a guest say *what* they are booking for — lunch, drinks, shared dining,
high wine, a baby shower — from a list the restaurant manages, and let the team
see, count and filter reservations by that type, each with its own colour that
only the team sees.

## 2. Business context and the problem being solved

A reservation today tells the team *when* and *how many*, not *what for*. A
high wine for twelve and a birthday dinner for twelve are two different services
to prepare, and the difference reaches the team as free text, if at all. The
customer wants the purpose to be a first-class, countable, colour-coded
property that the guest selects at booking time.

## 3. Existing functionality — what the baseline already has

**EXISTING**, verified in the handed-over inventory, data model and prototype;
not to be rebuilt:

| Item | Where | What it already does |
|---|---|---|
| Reservation attributes with configurable colours | SET-006, prototype `rtags` | A restaurant-managed list (name, colour, on/off). Many per reservation; shown as up to two pills per list row. |
| Offers, selectable by the guest in the widget | SET-004, `Reservation.offer_id` | A commercial package with time window, party size and channel rules. |
| Widget field *Occasion (optional)* | SET-003, prototype `askOccasion` | Free text, concatenated into `Reservation.note` on save (prototype line 7641). |
| Search and filters on the reservation list | RES-010 | Status, visit status, zone, "no table yet" — not attributes, not offers. |
| `Reservation.note`, `tags`, `offer_id` | `docs/database/DATA-MODEL.md` | No typed "purpose" field. |

Three neighbouring concepts exist — offer, attribute, free-text occasion — and
none of them is "the one type of this reservation".

## 4. Requirements

### Confirmed — stated by the customer

**Widget**

- **C1.** A widget setting *"Select reservation type"*, optional, activatable
  per restaurant / location.
- **C2.** When active, the guest **must** state what they are coming for; the
  choice is **mandatory whenever the feature is active**. There is no separate
  "optional" mode.
- **C3.** Examples: Lunch, Drinks, Shared Dining, High Wine, Baby shower.
- **C4.** The restaurant manager can **add, edit, activate and deactivate**
  types.
- **C5.** The guest chooses **exactly one** type; it is stored on the
  reservation.
- **C6.** Guests see **only the options, never the colours**.
- **C7.** When the feature is off, the current widget is **unchanged**.

**Back office**

- **C8.** Every type has its own **configurable colour**.
- **C9.** The colour is shown **on the reservation**.
- **C10.** **Counts per type** for the selected day or period.
- **C11.** **Filter** by type.
- **C12.** Staff can **select or change** the type on manually created
  reservations.
- **C13.** Types and colours are managed **centrally per restaurant / location**.
- **C14.** (Technical instructions) Existing reservations **without a type keep
  working**; all current reservation functionality is preserved; tenant
  isolation respected.

### Proposed — implementation and UX choices

- **P1. A dedicated `ReservationType` entity** per location: `id`,
  `location_id`, `name`, `colour`, `sort_order`, `active`, `archived_at`. One
  nullable `Reservation.reservation_type_id`. Not an attribute (many per
  reservation, operational) and not an offer (commercial rules). The guest's
  choice of exactly one (C5) is what makes it a distinct concept.
- **P2. One setting**, `widget.reservation_type_enabled`, per location. No
  "required" switch: C2 makes the choice mandatory whenever the setting is on.
  Enabling it is refused while there are no active types, with the reason shown.
- **P3. Placement in the widget:** after party size and date, before the time
  choice, as a chip group — the control the widget already uses for party
  size. Chips show the name only (C6). The continue button stays disabled until
  one is chosen, with an inline reason.
- **P4. Deactivating** hides a type from the widget and from new reservations
  but keeps it on existing ones. A type that has never been used may be
  deleted; once it is on any reservation it can only be deactivated, never
  deleted — the baseline's archive-not-delete rule for anything referenced.
- **P5. Colour in the back office:** a 4 px left border on the list row and
  the type name in the row's secondary line; a thin top band on the block in
  the time matrix. Attribute pills stay as they are, so the two systems do not
  compete for the same space.
- **P6. Counts per type:** for the selected day (or service), a row of chips
  above the reservation list and the time matrix — each chip shows its count
  and filters the list when tapped — and a *Type* section in the existing
  filter panel; for a period, a card in Reporting over 7, 30 or 90 days,
  cancelled bookings excluded. No new screen. (Version 2 proposed a card in
  the daily report REP-001 and a period variant on REP-002.)
- **P7. Back-office editor:** a *Type* choice (chips with the colour dot, plus *No type*) next to the offer field, under
  `reservation.modify`. Empty is allowed in the back office even when the
  widget requires it, so a phone booking can be taken without interrogating the
  caller; the row then shows "no type" and the filter can find it. A change
  writes an audit entry `reservation.type_changed` with old and new value.
- **P8. No migration of historic free-text occasions.** The field starts
  empty on existing reservations; mapping text to types would be guessing.
- **P9. A type has no effect on availability, duration or table assignment.** *(Replaced for days, arrival times and zones by FEAT-020; register DR-139. Duration is still unaffected.)*
  The customer did not ask for one, and adding it would make this a capacity
  feature in B11/B12/B14.

### Open — small, not blocking

- **O1.** Should the type appear in the confirmation e-mail and on the guest's
  manage page? Not mentioned; proposed **yes, name only** (no colour), because
  the guest chose it.
- **O2.** For a multi-location organisation: does HQ maintain one list with
  local overrides (HQ-003), or does each location maintain its own? Proposed:
  each location its own, which is what "per restaurant / location" (C13) says
  literally.
- **O3.** Is the free-text *Occasion* field retired once types exist? Proposed:
  hidden automatically while the type setting is on; otherwise unchanged.

## 5. Functional specification

1. Settings → Booking widget: *Select reservation type* (off by default).
2. Settings → Reservation types: name, colour, active, order; add, rename,
   recolour, deactivate (archive). Deactivated types listed collapsed.
3. Widget, when on: chip group *What are you booking for?* with the active
   types, names only; mandatory.
4. Reservation list: colour on the row; a *Type* filter beside the status
   filter, including "no type".
5. Reservation editor: *Type* select; audited change.
6. Counts: per type for the selected day above the list and matrix (also a quick filter); per period in Reporting.

## 6. Technical requirements and integration

- Contract first (`CLAUDE.md` § 3d): `ReservationType` CRUD under
  `settings.modify`; `reservation_type_id` on the reservation create/update
  payloads and on the public widget configuration and booking payloads; a
  filter parameter on the list; a report endpoint.
- The widget reads the type list through the same public configuration
  endpoint that serves offers, so C13 holds by construction. The payload for
  guests carries `id`, `name`, `sort_order` — **not** `colour` (C6).
- Tenant scope on `ReservationType` (`location_id NOT NULL`, RLS) per ADR 0002.
- Migration: additive — one table, one nullable foreign key; reversible; no
  backfill.
- Audit on create, change and archive of a type, and on type change of a
  reservation. Idempotency and optimistic locking as for every reservation
  mutation.

## 7. Business rules and edge cases

- A type archived while selected in an open widget session is still accepted
  for that booking and shown as archived afterwards.
- Enabling the setting with zero active types is refused.
- Never delete a type that is in use; deactivate it.
- An imported reservation (IMPORT/AIMIG) without a mappable type gets none.
- Changing a type never changes capacity, duration or table (P9).

## 8. Implementation instructions

1. Confirm O1–O3 (they do not block the start).
2. Contract first for settings, reservation and widget endpoints.
3. Migration: `reservation_type` table, `reservation.reservation_type_id`.
4. Settings screen → widget chip group → list colour and filter → editor
   select → day chips and filter → Reporting card.
5. Tests per § 10. Do not change the attribute (SET-006) or offer (SET-004)
   code paths beyond placing the new control beside them.

## 9. Acceptance criteria

The customer's own scenarios first, then ours:

1. **(customer)** With the widget setting on, a guest can choose a reservation
   type.
2. **(customer)** The guest sees no colour coding; staff see the reservation in
   the type's colour.
3. **(customer)** A staff member can manage reservation types and their colours.
4. **(customer)** Existing reservations keep working correctly.
5. With the setting off, the widget renders exactly the same steps as before;
   no new field, no new payload key.
6. With it on, the booking cannot complete without a type.
7. The type chosen in the widget is on the stored reservation; staff can change
   it; the change is audited with old and new value.
8. A reservation without a type lists, filters ("no type"), edits and cancels
   normally.
9. The list filter and the per-type counts agree with stored data for the same
   day and period.
10. Renaming, recolouring or deactivating a type is reflected in the widget on
    its next load, without a deploy.
11. The widget passes at desktop width and at 390 px.

## 10. Testing requirements

Unit: settings validation (refuse enabling with no active types), archive
semantics. Contract: payload changes on create/update/booking; the guest
payload contains no colour. Integration: widget on/off, archive while selected.
Regression: the full existing widget suite with the setting off, unchanged;
reservations without a type through every existing flow. E2E: both widths.

## 11. Expected final behaviour

A guest booking a high wine says so in one tap and sees nothing else change; the
row turns the colour the restaurant chose; the team filters the evening down to
the high wines; the month's report shows how many there were. A restaurant that
never switches the setting on never sees any of it.

## 12. Changes since version 1

- Mandatory whenever active (C2); the separate "required" setting is gone.
- Exactly one type per reservation (C5) — the former open question is closed.
- Guests never see colours (C6) — new requirement, with a payload consequence.
- Add / edit / activate / deactivate spelled out (C4).
- Availability or duration effects: not requested; recorded as out of scope
  (P9) instead of an open question.

## 13. Changes since version 2

Refinements of proposed choices made while building the demo; no customer
requirement changed.

- P4: a type that has never been used may be deleted; a used type can only be
  deactivated.
- P6: day counts sit on the reservation screen (chip row that doubles as a
  filter, plus a *Type* section in the filter panel) instead of a card in the
  daily report; period counts are a card in Reporting.
- Demonstrated in the Netlify demo build of 2026-11-05 (prototype only). This is
  not an implementation: the production implementation status is unchanged.

## 14. Changes since version 2.1 (editorial)

- Build-block references corrected against `docs/implementation/BUILD-PLAN.md`:
  the reservation model is B13/B15 (B07 is the audit foundation); the widget
  and back-office screens are B17 (B18 is table assignment); type settings sit
  with the other settings in B22; a capacity effect would belong to B11/B12/B14
  (not B09/B13).
- No requirement, proposal, open point or acceptance criterion changed.
