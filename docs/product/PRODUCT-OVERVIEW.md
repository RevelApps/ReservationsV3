# Product overview

Version 2.0 (2026-11-11). Guestit Reservations is a **standalone
application** with its own backend, database, frontend and sign-in, in Dutch and
English. Decisions: `../../GUESTIT-IMPLEMENTATION-MASTER.md`.

## Why it exists

A restaurant sells time and seats. Reservations decide whether the room is
full without overflowing. Guestit Reservations does two things at once:

1. **Guest side** — a booking page where guests reserve a table, manage their
   reservation and cancel it.
2. **Operational side** — the team runs the day: arrivals, tables, waitlist,
   walk-ins, no-shows and the capacity of each service.

## Who uses it

| Role | Uses it for |
|---|---|
| Guest | booking, managing, cancelling |
| Host | running the day: arrival, tables, walk-ins, waitlist |
| Restaurant manager | services, capacity, zones and tables, reporting |
| HQ / organisation admin | several locations, shared configuration, overview, reservations across the group |
| Floor staff | checking guests in, seating them, recording rewards |
| Guestit Admin | creating restaurants, linking external records, converting trials, support |
| Support (Guestit) | assisting with limited rights |

## Core concepts (in plain words)

- **Service** — a block in which guests may arrive, for example "Dinner
  17:00–00:00". One service has one capacity.
- **Channel** — online or counter/walk-in. Within the same service online may
  have a shorter window than the counter. The channel decides **who may book
  when**, never who counts towards capacity.
- **businessDate** — the day a service operationally belongs to. A guest
  arriving Sunday 00:30 inside the Saturday service belongs to Saturday.
- **Zone and table** — the room is divided into zones with tables and
  combinations. Capacity exists at three levels: service, zone and table.
- **Reservation without a table** — booked and counted, but not yet seated;
  the team assigns a table later.
- **Overbooking** — deliberately booking beyond the seat count, only without a
  table and only with an explicit percentage per zone.

## What the system does

- Compute availability per date, party size and channel.
- Create, change, move, cancel and mark reservations as no-show, with full
  history.
- Guard capacity at three levels, with explicit, audited overrides.
- Assign tables, with proposals and a "to be assigned" work list.
- Waitlist, walk-ins, guest profiles, offers and messages.
- Day and service views, including services past midnight.
- Report on occupancy, no-shows, repeat visits and table turn.
- Configure opening hours, services, channel policy, zones, tables,
  reservation rules, emails and the booking widget.
- Import existing reservation data from another system.

## Two intelligent parts

- **Migrating without puzzling.** A restaurant exports its data from the old
  system and uploads it. Guestit infers what each column means, recognises the
  same guest behind "John Smith", "J. Smith" and `+316…`, and shows only the
  cases that need attention. Whatever the system is about to do is always
  visible in a preview first.
- **Smart table planning.** Instead of the first fitting table, Guestit picks
  the layout that suits the whole service: as few empty seats as possible,
  scarce tables kept free for large parties, and room left for walk-ins. The
  system explains why, and the host decides.

## What version 1 does not do

Recurring reservations, the two-day overnight grid, automatic replanning after a
settings change, import adapters for named systems, online deposit payments,
booking inside Google or TheFork, and the POS-facing API (the POS reading
reservations from Guestit). Undecided: a unified search across a group's
locations. See `../implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md`.

## From prototype to production

The prototype proves the behaviour in a single HTML file with no server.
Production adds: real storage, sign-in with password and PIN, authorization,
multi-tenancy, an authoritative server on write, import, notifications,
integrations and auditing — built by Claude Code as a NestJS backend with
PostgreSQL and a React frontend (ADR 0014). The
functional behaviour does not change; it is fixed in `PRODUCT-DECISIONS.md`
and guarded through `../implementation/TRACEABILITY-MATRIX.md`.
