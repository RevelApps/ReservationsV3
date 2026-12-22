# FEAT-038: soft online minimum

Asked by the product owner on 2026-12-21, after the table assignment test for the pilot customer:

> personally I would only do it when no tables for two are left (translated)

and, choosing between the follow-ups: "Toch alle vier".

Register entry: DR-198.

## v2.0 decision update (2026-12-22)

Specified after the v2.0 decision update; no v2.0 decision changes this feature. Its decisions are in the register under DR-198.

## Rule

There is a per-location setting, `softMinimumExtraSeats`: off, 1 or 2 empty seats.

- **Off (the default):** online, a table's minimum party stays hard (DR-58).
- **On:** online, a party may take a table or combination whose minimum it is below, but only when:
  1. no seat that takes the party by its own minimum passes every other rule for that stay (free, online, not blocked, zone and service rules, capacity), and
  2. the seat leaves at most the set number of seats empty.

The rule sits in the constraint engine's seat judge. So availability (the widget's times), holds and bookings all follow it in the same way.

A party that sits below the minimum carries the existing `below-minimum` warning, so staff see it.

Staff bookings are unchanged: below a minimum is a warning, as before.

## Setting

It lives in Settings → General → Booking, as "Zacht minimum online", and is stored in the new column `location_capacity_settings.soft_minimum_extra_seats`.

The update request may leave the field out, which keeps the stored value.

Migration: `20270110090000_soft_minimum.sql`. It adds one nullable column and needs no backfill.

## Verified

- Unit tests: `apps/api/src/modules/constraints/soft-minimum.test.ts`.
- End to end on a throwaway database. It held the pilot customer's settings profile (no guest data) plus 46 online bookings on one evening, about 70 % of the online seats.

| Measure | Off | On, 2 empty seats |
|---|---|---|
| Widget times for 2 guests, 17:00–21:00 | 0 | 17 |

With the setting on:
- the pairs got the four-tops 402, 404, 406, 408, 409 and 410 (minimum 3), and only after every fitting table was taken;
- the 12-seat table 205 (minimum 10) was never given to a pair;
- a party of 7 still got no time, because 205 would leave 5 seats empty.

## Not in this version

- A setting per table. The location-wide limit on empty seats keeps large tables out.
- A threshold in hours before arrival, such as "only on the day itself".
