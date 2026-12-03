# FEAT-020 — Reservation type availability: zones, weekdays and arrival times

> **Repository ID FEAT-020** — handover-003 `FEAT-010`. Copied from `../../handover/handover-003/docs/features/FEAT-010-reservation-type-availability.md`; decisions on 2026-12-03 in the register (DR-132 to DR-147) override this text where they differ. The handover IDs FEAT-010, FEAT-011 and FEAT-012 inside the text mean FEAT-020, FEAT-021 and FEAT-022.


Status: specified 2026-12-03 · handover-003 · extends reservation types (decision B13)
Reference: `reference-demo/reserveringen.html` → Settings → Reservation types (Beheer → Reserveringstypes); screenshot `13-reserveringstype-dagen-tijden.png`.

## v2.0 decision update (2026-12-03)

Handed over in handover-003 and approved by the product owner on 2026-12-03 ("do everything as on this new handover"). These register decisions apply and override the text below where they differ: DR-139 (replaces FEAT-003 P9 for days, times and zones; override with `reservation.overbook`, zone rule included). Weekdays 1–7, Monday = 1, the repository convention.

## Why
Restaurants offer a type (for example Shared Dining) only on some days, only in some rooms, and with a different last arrival time on weekdays than in the weekend ("kitchen open longer in the weekend: bookable until 20:00, on weekdays until 19:30").

## Behaviour
1. Per reservation type, per location, three optional restrictions:
   - **Zones**: a set of zones. Empty = bookable in all zones.
   - **Weekdays**: a set of weekdays. Empty = every day.
   - **Arrival window per weekday**: for each weekday an optional `from`–`until` arrival time. Empty = that day's opening hours.
2. The restrictions apply to **every channel**: guest widget, staff desk, Google link, API.
3. The availability engine treats them as hard rules:
   - a type is not offered on a date whose weekday is not allowed;
   - a time outside the weekday's arrival window is not offered for that type;
   - a table outside the allowed zones is not suggested or accepted for that type.
4. Staff creating or changing a reservation that breaks a rule get a blocking validation message that names the rule (day / time / zone) and, where possible, the nearest valid alternative. Staff with the existing "override rules" permission may override; the override is written to the audit log.
5. Existing reservations are never changed when a restriction is edited; the settings screen says so.
6. Editor conveniences shown in the prototype: quick picks (weekdays, weekend, all days), "copy Monday's times to Tue–Fri", "copy Saturday's times to Sunday", and a one-line summary ("Mon to Fri until 19:30 · Sat and Sun until 20:00").

## Data
`reservation_type_zone(reservation_type_id, zone_id)`; `reservation_type_day(reservation_type_id, weekday 0–6, arrival_from time null, arrival_until time null)` — or the equivalent in the existing schema. Absence of rows = no restriction. Weekday numbering must follow the convention already used for opening hours.

## Acceptance criteria
- AC-1 A type limited to Sat/Sun is absent from the widget and from the staff type picker on a Wednesday; present on Saturday.
- AC-2 With weekday until 19:30 and weekend until 20:00, 19:45 is offered for that type on Saturday and not on Tuesday.
- AC-3 A type limited to zone A never receives a table suggestion in zone B; choosing one manually is blocked with a message naming the zone rule.
- AC-4 Override by a permitted user succeeds and creates an audit entry with the rule that was overridden.
- AC-5 Editing a restriction leaves existing reservations untouched.
- AC-6 The public availability API returns the same result as the staff validation for the same input (one engine, no duplicate logic).
- AC-7 Unit tests for the engine rules, integration tests for the API, one E2E test through the widget.
