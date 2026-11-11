# FEAT-008 — Native Guestit POS integration: reservations in the POS, benefits at the table

**Feature ID:** FEAT-008 · **Version:** 1.0 (specified by the Product Owner on 2026-11-05; proposals worked out while building the prototype the same day)
**Module:** Integrations (new) · Reservations (RES) · Booking Experiences (FEAT-007) · Guests (GUEST, read only) · Tables (TABLE, read only) · Audit (AUDIT)
**Affects build blocks (Reservations):** B13/B15 (reservation domain and API: benefits, redemptions, POS links, source `pos`), B12 (concurrency: one redemption at a time), B11/B18 (feasible table assignments offered to the POS client, read only), B05/B06 (machine clients, acting user, permissions), B07 (audit), B17 (back office: agreed benefits), B22 (integration settings), plus a new integration surface (event feed). Two ADRs are required (§ 6.3, § 6.6). **The POS application itself is not in this repository**: its part is specified here as requirements and a contract for the POS team.
**Specification status:** Approved with a reduced V1 scope (v2.0, 2026-11-11; decisions B16, T9; master v1.1); handover: part of handover-002 (prepared); implementation: not started
**Baseline:** handover-001 (`../../handover/handover-001/HANDOVER-SUMMARY.md`)
**Depends on:** FEAT-007 Booking Experiences (approved, not handed over) for experience rewards. Agreed discounts and free products entered by staff (§ 4, P3) work without FEAT-007.

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Status: approved; V1 = inbound walk-ins only.** Built in **block B35** (feature POS-001).

**In V1:**

- POS connections in a **hybrid** model: the restaurant connects its POS itself where the provider supports it, otherwise a Guestit Admin does (decision T9).
- **Inbound walk-in events** (polling or authenticated webhooks) create **local Guestit walk-in reservations** (O6: yes). Encrypted credentials, provider-specific adapters, tenant mapping, event authentication, idempotency, retries, audit and monitoring.
- **No writes to the POS**, ever (ADR 0015).
- Provider capability is unverified (register DR-03): if the POS cannot deliver the walk-in data, automatic import stays **blocked** — it is never simulated in production.
- Rewards are recorded by staff in Guestit (FEAT-007); per-person quantities follow the current party size and never fall below what was already redeemed (O8: yes).

**Deferred to post-launch**, until the POS supplier commits to building its side (master v1.1, register DR-14): the POS-facing API — reservations shown in the POS, benefits applied in the POS, the offline-first POS cache and outbox, the event feed, installation credentials for module clients (proposals P1, P4–P12; ADR 0009 and 0010) — and the supplier questions O1–O5 that go with it. **O9:** other POS brands later.

Nothing in this document creates a task for the POS supplier or for the third-party .NET system.

---

## 1. Objective

When a restaurant runs both Guestit Reservations and Guestit POS, the two behave
as one hospitality operating system: staff see and manage reservations from the
POS with the same rules as the reservation app, a guest who is checked in and
seated arrives at the POS table together with everything that was agreed — a
Booking Experience, a discount, a free product, another arrangement — and that
benefit is applied on the bill once, correctly, and recorded. Reservations keeps
working on its own when there is no POS.

The design rule from the Product Owner: **a guest never has to explain an
agreement, and staff never have to retype, remember or look it up elsewhere.**

## 2. Business context and the problem being solved

Today an agreement made at booking time — "free welcome drink if you come at
17:00", "10% off, agreed by phone" — lives in the reservation system, while the
bill lives in the POS. Staff forget it, guests have to bring it up, the drink is
given twice or not at all, and the discount disappears when the party moves
tables or splits the bill. The fix is not a second reservation list inside the
POS, but one source of truth per concept with an API between them:

| Concept | Source of truth |
|---|---|
| Reservations, their status, table assignment and agreed benefits | **Guestit Reservations** |
| Orders, bills, payments, actual application of discounts and free products, VAT | **Guestit POS** |
| Whether and how much of a benefit has been used | Reservations stores the redemption; the POS creates it |

## 3. Existing functionality — what the baseline already has

**EXISTING** in the handed-over baseline (and in FEAT-007, approved, not handed
over); referenced, not rebuilt:

| Item | Where | Relevance |
|---|---|---|
| "One domain layer, several clients … future Guestit modules all speak to the same API" | `../../architecture/ARCHITECTURE.md` principle 2 | The POS is such a client. No second reservation engine. |
| Reservation API: list, create, change, cancel, visit status; availability | `../../api/API-CONTRACT.md`; RES-001..014, CAP-006 | The POS uses exactly these for viewing and managing reservations. |
| Machine-to-machine `Authorization: Bearer` | `../../api/API-CONTRACT.md` | Basis for POS credentials. |
| One identity layer for all Guestit modules (Reservations, CMS, POS, …) | ADR 0001, `../../security/AUTHENTICATION.md` | A POS operator is a Guestit user; permissions apply as in the reservation app. |
| Tenancy: location scope, RLS, out of scope = 404 | ADR 0002, `../../multistore/MULTI-TENANT-ARCHITECTURE.md` | Every POS call is scoped to one location. |
| Idempotency key, optimistic locking, lock per (location, businessDate, service), conflict codes | `../../architecture/CONCURRENCY-AND-TIME.md`, ADR 0003 | Offline replays and simultaneous devices reuse these. |
| Audit events (immutable) | B07, `../../architecture/ARCHITECTURE.md` | Every POS action that changes a reservation or a benefit is audited. |
| Tables and combinations with stable ids (the label is only a label); visit status (expected, arrived, seated, done) | DATA-MODEL `Table`, `TableCombination`, `Reservation.visit_status`; PRODUCT-DECISIONS §10 | Shared identifiers between POS tables and reservations. |
| `TableAssignment` is the only source for "which table belongs to which reservation" | ADR 0004, DATA-MODEL `TableAssignment`, B18 | Seating and moving from the POS write through it; the POS keeps no table assignment of its own. |
| Constraint engine `FeasibleSet`; `POST /…/assignments/feasible` (read only) | B11, `../../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §1, `../../api/API-CONTRACT.md` | The tables the POS may offer for check-in or a move come from here. |
| Availability (slots, indicative) | `GET /…/availability?date&pax&channel`, CAP-006, B14 | The times the POS offers for a new or changed reservation. |
| `Reservation.source` (`widget\|google\|thefork\|phone\|walkin\|manual`), `channel` (`online\|counter`), `request_id` unique per location | DATA-MODEL `Reservation` | A POS booking is a counter booking; its client-generated id is the `request_id`. |
| "Guestit Kassa" listed as an integration (switch only, no behaviour) | prototype `S.intg` entry `i5` (line 1299), `SCR.intg` (line 6664) | The switch that turns this feature on. |
| RevPASH only with POS revenue data | OPT-010, `../../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §9 | Out of scope here; this feature does not exchange revenue for reporting. |
| Booking Experiences: frozen agreement, reward issued once, gift icon | FEAT-007 v1.1 | The main source of benefits; its redemption record (FEAT-007 P7) is what the POS writes. |

**Guestit platform principles** (the Product Owner's *Guestit UIX Bible*,
chapter 7, in the project knowledge): execute locally, learn centrally; the
local restaurant server is authoritative for the floor; event driven, no
polling; offline-first (POS critical, cloud sync deferred); conflict rules per
data type (payments: local operational truth; operational events: timestamp +
sequence); permissions = role + location + context; every important action
answers who, when, where and why. This feature follows them.

**Not available in this repository:** the Guestit POS codebase — its product and
product-group model, discount engine, VAT handling, order and split model, local
server and its sync mechanism, device registry. Everything this document says
about the POS side is a **requirement and a contract**, not a description of
existing POS code. Where the POS design is unknown it is listed as an open point
or a team dependency (§ 8, O-items), never assumed.

## 4. Requirements

### Specified — stated in the Product Owner's specification of 2026-11-05

- **S1. One ecosystem, API first.** A standardised, documented, secured,
  versioned API between Reservations and POS, exchanging: reservations and
  changes; date and time; guest name and party size; reservation type; assigned
  table; reservation status; arrival and check-in; remarks and special notes;
  selected Booking Experiences; agreed discounts; free products and other
  benefits; status of granted and used benefits. Reservations is the source for
  reservations; the POS is the source for orders, transactions and the actual
  processing of discounts and free products. No double administration, no
  contradicting data.
- **S2. "Reserveringen" in the POS.** A clearly recognisable button on the POS
  main screen opening an integrated reservations interface: view today's
  reservations, look up other dates, search by guest name, time or table, see
  party size, type, remarks, Booking Experiences, discounts and free products and
  status; create, change, cancel (per permissions), check in, link to an
  available table, move to another table, update status — using the same API,
  validation and availability logic as the reservation system. The POS gets no
  separate or deviating reservation store.
- **S3. Automatic recognition of benefits.** A booking with a Booking
  Experience, discount or free product is automatically available in the POS.
  Workflow: (1) the guest arrives — staff select *Gast gearriveerd*; (2) the
  guest is linked to a table (e.g. table 12); (3) the POS table receives the
  reservation information and the experience; (4) opening table 12 shows a
  recognisable but subtle note such as "Booking Experience: 2 gratis
  welkomstdrankjes"; (5) when the drinks are ordered the POS can apply the
  agreed reward per its conditions; (6) Guestit records the reward as used, and
  it is not applied again when the table is reopened.
- **S4. No awkward situations** (the most important UX requirement). Benefits
  show immediately when a reserved table is opened; recognisable icons and short
  texts; a visible difference between a discount, a free product and another
  arrangement; whether a benefit was already used is visible at once; important
  information never disappears into general remarks; also on Guestit Handheld;
  stays visible during ordering without cluttering the interface.
- **S5. Free products and discounts.** At least two kinds: (A) free product —
  the manager chooses which POS product or product group, how many, per person
  or per reservation, and the conditions; staff can apply it easily when a
  matching product is ordered; (B) discount — 10% on the bill, €10 off the total,
  a discount on a product category; configured by the manager; the POS recognises
  and processes it on the order or bill. Rules: only benefits that belong to the
  reservation; check validity and conditions; no double application; handle
  split bills; keep benefits when the party moves table; record who applied a
  benefit and when; connect to existing POS logic for discounts, VAT, prices and
  reports; no manual workaround needed, but a clear check and correction option.
- **S6. Technical.** A robust, versioned API supporting: fetch, create, change,
  cancel reservations; update status; check in; assign and change tables; fetch
  Booking Experiences; fetch valid benefits of a reservation; record benefits as
  used; synchronise status changes. Shared, stable identifiers for
  reservations, locations and tables, clearly linked to POS orders.
- **S7. Realtime and offline-first.** Respect the POS's offline-first
  architecture: synchronise as soon as a connection exists; a local cache of
  relevant reservations; show when reservation information is not current;
  synchronise offline actions when the connection returns; idempotent
  processing; no double reservations or double reward issues on sync conflicts;
  define how conflicts are resolved when several devices change the same
  reservation. An offline device must never pretend, without warning, that
  availability or a benefit's status is guaranteed.
- **S8. Security.** Secure authentication and authorisation between the
  systems; respect user rights; limit data per restaurant and location; record
  important changes; share only the data the POS function needs.
- **S9. Standalone and integrated.** Reservations remains usable without the POS
  (widget, dashboard, tables and capacity, Booking Experiences with manual issue
  registration, management, reports). With both modules: reservations visible and
  manageable in the POS, direct link between guest, reservation and table,
  experiences automatically at the table, discounts and free products processed
  in the POS, use recorded, all relevant changes synchronised. The architecture
  must allow external POS systems later through the same documented API; the
  Guestit POS integration is the most complete one.
- **S10. Acceptance.** Twelve scenarios, reproduced in § 9 as criteria 1–12.
- **S11. Delivery.** Analyse both architectures first; work out the full user
  flow in the prototype, including recognisable experience indicators and
  benefit visibility on the POS table screen; priorities 1 reservations module in
  the POS, 2 link between reservation, guest, table and order, 3 experiences,
  discounts and free products, 4 realtime sync, offline handling and reliable
  status registration, 5 consistent, very usable UX on POS and handheld; reuse
  existing components and APIs; **no second reservation engine in the POS**; a
  technical specification for the handover covering API contracts, data models,
  new and changed components, workflows, synchronisation and error handling,
  acceptance tests and dependencies between the two teams.

### Proposed — design choices (ours, demonstrated in the prototype)

- **P1. The POS is a client of the reservation API, not a copy of it.** Viewing,
  creating, changing, cancelling, checking in, seating and moving go through the
  existing reservation endpoints with the POS's credentials and the operator's
  identity; every rule is the reservation engine's. Table choices offered in the
  POS come from the constraint engine (`POST …/assignments/feasible`, EXISTING,
  read only) and times from availability (EXISTING), never from a POS-side
  calculation; the final check stays in the write transaction (B12).
- **P2. Benefits are a Reservations concept.** A reservation carries zero or more
  benefits from two sources: the frozen Booking Experience agreement (FEAT-007)
  and **agreed benefits entered by staff** (*Afspraken en voordelen* in the
  reservation editor: free product, discount, or another arrangement such as
  "own birthday cake"). Kinds: `free_product` (POS product or product group,
  quantity, per person / per reservation), `discount` (`percent_bill`,
  `amount_bill`, `percent_group`), `arrangement` (text only, nothing to apply).
  The manager configures the same kinds as a Booking Experience reward (S5):
  a free POS product group or product, or a discount; the agreement freezes
  it. They work standalone too: without a POS, staff register use in the
  reservation app.
- **P3. Use is a list of redemptions, never a flag.** Each application —
  "2 of 6 welcome drinks", "10% discount: €4.85" — is one immutable
  `BenefitRedemption` with who, when, where (device), quantity, the POS order and
  line it belongs to and, for discounts, the final amount. Partial use is
  possible; a reversal is a status change with reason and actor, never a
  delete. FEAT-007's "reward issued" is a redemption with source `back_office`;
  FEAT-007 v1.1 already uses this record, so the two features share it.
- **P4. Exactly once.** A redemption carries a client-generated id (the
  idempotency key). The server accepts it once; a repeat returns the stored
  result. The quantity check (`used + new ≤ total`) runs under a lock on the
  benefit (§ 6.5). Offline, the **local server** applies the same check for all
  devices on the floor, so two devices cannot use the same benefit twice while
  disconnected.
- **P5. Applying is one tap, never automatic.** When a matching product is on
  the bill the POS suggests "Gratis via Booking Experience" on that line; the
  waiter taps it (zero taps to ignore). A discount has one *Apply* action on the
  bill. Nothing is applied silently to the wrong guest's line.
- **P6. Discounts and VAT.** Free products are booked on their own line (price
  shown struck through, amount zero). Bill discounts are allocated pro rata over
  the lines they cover, the last line taking the rounding, so VAT per rate stays
  correct and a split bill carries the discount exactly once (percentages per
  part, amounts pro rata). The final discount amount is written to the
  redemption at payment. All amounts in cents, VAT-inclusive prices as in the
  POS. The POS's own discount and VAT engine remains authoritative (O2).
- **P7. Moving and splitting keep benefits.** Benefits belong to the
  reservation and the POS order, not to the table: a table move updates the
  reservation's table through the engine and moves the order; a split moves lines
  (with their free-product redemption) between parts and allocates bill
  discounts, never duplicating them.
- **P8. Local cache and staleness.** The POS (local server) keeps today and the
  next 7 days of the location's reservations with their benefits, fed by an
  ordered event feed (§ 6.3). The header always shows the connection state and
  the time of the last update; without a connection a persistent banner states
  what is not guaranteed (new online bookings, availability, unused benefits).
  Other dates are fetched on demand when online.
- **P9. Offline actions.** Check-in, seating, table moves, benefit use and
  status changes are recorded locally with a stable id and queued; the UI marks
  them *wacht op synchronisatie*. New reservations made offline are stored as
  **not confirmed** with a warning and validated on reconnect. On reconnect the
  queue is replayed in order; each action is idempotent.
- **P10. Conflict rules, per data type** (following the platform doctrine):

  | Data | Rule on reconnect |
  |---|---|
  | Booking fields (date, time, party size, booking status) | **Reservations wins.** An offline POS change based on an older version is not applied; it is listed as a conflict for staff to redo (`STALE_VERSION`). |
  | Arrival, seating, table on the day | **The floor wins** when the engine accepts it (table free); visit status only moves forward, so a late "arrived" never un-seats a guest. Refused seat changes become conflicts. |
  | Cancelled or no-show in Reservations but checked in at the POS | Never silently restored: a conflict with *Restore reservation* (engine-validated) or *keep as walk-in*. |
  | Benefit redemptions | Additive and idempotent. A redemption that no longer fits (used meanwhile elsewhere) is **kept** with status `conflict` — the guest already received it — and reported for a manager decision; never dropped, never double counted silently. |
  | Offline-created reservations | Validated as new bookings; refused ones become conflicts (e.g. arrival capacity), nothing is created silently. |
  | Orders, payments, VAT | POS local truth; Reservations never changes them. |

- **P11. Identity, rights and data minimisation.** Each POS installation (local
  server) has its own client credentials scoped to one location; every call
  carries the operator (Guestit identity) on whose behalf it acts, and the
  baseline permissions apply unchanged: creating needs `reservation.create`;
  check-in, seating, changing and applying a benefit need `reservation.modify`
  (plus `table.assign` for a table); cancelling needs `reservation.cancel`;
  reversing a benefit is a correction and needs `reservation.modify`. A
  narrower right for floor staff is open (O7). The POS receives only
  what service needs: name, party size, time, table, type, remarks and
  attributes, benefits — no e-mail, phone, invoice details, attachments or guest
  history beyond that.
- **P12. Handheld = the table workspace.** On a narrow screen (Guestit Handheld)
  a tap on a table opens that table's workspace with the agreement at the top,
  a *Rekening / Bestellen* switch, and the agreement visible on both. Touch
  targets ≥ 44 px (≥ 48 px for frequent actions). Revenue and reports are not on
  the handheld.
- **P13. Standalone stays complete.** With the integration off nothing of the
  POS appears — no POS screen, no POS mapping in the experience editor, no
  `pos` source to choose — and availability, booking and the widget behave
  exactly as without this feature. Agreed benefits (P2) and experience rewards
  stay available; staff register their use in the reservation editor. When a
  reservation has no agreed benefits, the editor shows a single quiet line
  with *Afspraak toevoegen*, so the reservation details stay at the top.

### Open — to confirm with the Product Owner and the POS team; none blocks the Reservations part

- **O1.** POS product master: do benefits reference POS product ids and product
  group ids directly (proposed), and how are they exposed to Reservations for the
  experience editor (catalogue endpoint or sync)?
- **O2.** POS discount engine: can it apply a pre-defined "benefit discount"
  with a reference to the redemption id, and how does it report the final
  amount per bill and per split part?
- **O3.** Table identity: does the POS use the Reservations table ids, or does it
  have its own table master that needs a mapping (`pos_table_ref`)? Proposed:
  one table master in Reservations, ids shared.
- **O4.** Local server ↔ cloud: which transport carries the event feed (push
  over the existing POS sync channel, or a feed the local server pulls with a
  cursor)? Proposed contract in § 6.3 works for both.
- **O5.** Fiscal: how a 100% free product and a benefit discount appear on the
  receipt and in the fiscal export (the platform requires discounts/corrections
  with operator).
- **O6.** Walk-ins opened in the POS: always create a walk-in reservation (as
  proposed, so table occupancy is known to Reservations), or only on request?
- **O7.** A dedicated permission for floor staff — e.g. `reservation.service`
  for check-in, seating and applying agreed benefits — instead of
  `reservation.modify`. The baseline matrix has no phase-only permission and
  no waiter role (its narrowest operating role, `host`, holds
  `reservation.modify` and `reservation.cancel`); the prototype's *bediening*
  role may set visit phases and apply benefits but not correct, change or
  cancel. Same question as FEAT-007 O7. Until decided: `reservation.modify`.
- **O8.** Per-person quantities: follow the party size at the moment of use
  (proposed, never below what is already used) or freeze at check-in?
- **O9.** External POS systems later: same API with a partner scope and an
  installation flow; not built now.

## 5. Functional specification

**Reservations side (this repository)**

1. *Settings → Integrations → Guestit Kassa*: connect / disconnect per location
   (`settings.modify`); connecting issues installation credentials (§ 6.6).
2. Reservation editor: section *Afspraken en voordelen* — list with status
   (available, partly used, used, conflict), *Add* (free product: product group
   and optional product, quantity, per person / per reservation; discount: kind,
   value, product group for a group discount; arrangement: text), conditions,
   *Used* (manual registration — the only way without the POS; with the POS
   the use is normally recorded at the bill), *Delete* only while unused. With
   no agreed benefits the section is one quiet line with *Afspraak toevoegen*
   (P13); users who may not add agreements then see nothing.
3. Booking Experience editor (FEAT-007), when the POS is connected: *In de kassa*
   — which product group or product is free; reward kind *Korting* with the
   three discount kinds. The agreement freezes this too.
4. List and editor show benefit indicators (gift for a free product, % for a
   discount, speech bubble for an arrangement), muted once used.

**POS side (requirements for the POS team; demonstrated in the prototype)**

5. Main screen: tables per zone; a table tile shows free / reserved (time, name,
   party) / occupied (name, open amount) and a gift icon while a benefit is
   unused. Header: *Tafels*, *Reserveringen* (badge: arrivals in the next hour),
   *Sync* (badge: queued actions + open conflicts), and the connection state with
   the last update time.
6. *Reserveringen*: date (today, tomorrow, any date), search (name, time, table),
   status filter (all, expected, in, done); a row shows time, type, name,
   benefit icons, remark indicator, party, table, status; the panel shows remarks
   and attributes prominently, the benefits with status, and the actions
   *Gast gearriveerd*, *Tafel X openen*, *Aan tafel koppelen / Andere tafel*
   (engine-valid tables only), *Wijzigen* (party, time from engine-valid times),
   *Annuleren* (permission; inline confirmation), *No-show*; *Nieuwe reservering*
   with name, party, date, engine-valid times (offline: free time with warning),
   phone, type, remark.
7. Table workspace: guest line (name, party, booked time, type), remark, the
   benefits block (always visible, sticky), product groups and products (a gift
   marks groups covered by an unused benefit), the bill with per-line suggestion
   *Gratis via Booking Experience*, discount lines, subtotal, free products,
   discount, total, VAT per rate; *Rekening splitsen*, *Tafel verplaatsen*,
   *Afrekenen*. Reversing an applied benefit: *Terugdraaien* on the line
   (correction right).
8. Split: two parts; tap a line to move it; per part total and discount; a check
   line confirming that the parts add up to the bill and that discount and free
   products count once; pay each part.
9. Sync: connection status, last synchronisation report (processed,
   conflicts, refused), the queue with *wacht* markers, incoming events, and the
   conflict list with *Restore reservation*, *View* and *Handled*.
10. Handheld: P12.

## 6. Technical requirements and integration

### 6.1 Architecture

```mermaid
flowchart LR
  subgraph Cloud[Guestit cloud]
    RES[Reservations API<br/>engine, benefits, redemptions]
    FEED[Event feed<br/>per location, ordered]
  end
  subgraph Restaurant
    LS[POS local server<br/>cache, outbox, redemption guard]
    POS[POS terminals]
    HH[Handheld]
  end
  RES -- events --> FEED
  FEED -- cursor --> LS
  LS -- REST + Idempotency-Key --> RES
  POS --- LS
  HH --- LS
```

The POS never talks to the reservation database; devices talk to the local
server, the local server talks to the API. When the cloud link is down, the
local server is the floor's authority for the cache and the redemption guard.

### 6.2 API contract (v1, contract first)

Base: the existing location-scoped reservation API,
`/orgs/:o/locations/:l/…` (written `/…/:l/…` below). POS calls authenticate as
the installation (`Authorization: Bearer`, the baseline's machine-to-machine
scheme) **and** identify the operator on whose behalf they act; the mechanism
— an on-behalf-of token from the identity layer (preferred) or a signed
acting-user claim — is decided in ADR 0010 (§ 6.6). All mutations take
`Idempotency-Key` (or `requestId`); all errors carry `correlationId`. Existing
routes keep their request and response shapes; the POS is one more client.

| Method | Route | Permission (operator) | Purpose | Status |
|---|---|---|---|---|
| GET | `/…/:l/reservations?businessDate&status&zone&q&unassigned` | `reservation.read` | a day's list; the POS filters it by time or table itself | EXISTING route and parameters; rows gain a `benefits` summary (id, kind, label, status) — MODIFIED |
| GET | `/…/:l/reservations/:id` | `reservation.read` | detail | EXISTING route; response gains `benefits` (below) — MODIFIED |
| GET | `/…/:l/availability?date&pax&channel=counter` | — | times for a new or changed reservation | EXISTING, unchanged |
| POST | `/…/:l/assignments/feasible` | `table.assign` | tables the engine accepts (read only) | EXISTING in the contract; exposed to the POS client (see FEATURE-HANDOVER) |
| POST | `/…/:l/reservations` | `reservation.create` | create from the POS: `channel: counter`, `source: pos`, `requestId` = the POS's id | EXISTING; `source` value `pos` MODIFIED |
| PATCH | `/…/:l/reservations/:id` | `reservation.modify` (+ `table.assign`) | change; assign or move a table (through `TableAssignment`, with `version`) | EXISTING, unchanged |
| POST | `/…/:l/reservations/:id/cancel` | `reservation.cancel` | cancel | EXISTING, unchanged |
| — | no-show (RES-005) | `reservation.modify` | record a no-show the way the reservation API does; API-CONTRACT.md names no separate route | EXISTING |
| POST | `/…/:l/reservations/:id/visit` | `reservation.modify` | arrived, seated, done | EXISTING; forward-only for POS clients MODIFIED (P10) |
| GET | `/…/:l/reservations/:id/benefits` | `reservation.read` | benefits with total, used, status and redemptions | **NEW** |
| POST | `/…/:l/reservations/:id/benefits` | `reservation.modify` | add an agreed benefit (back office) | **NEW** |
| DELETE | `/…/:l/reservations/:id/benefits/:benefitId` | `reservation.modify` | only while unused (`409 BENEFIT_IN_USE`) | **NEW** |
| POST | `/…/:l/reservations/:id/benefits/:benefitId/redemptions` | `reservation.modify` (O7) | record use; body `id` = client id | **NEW** |
| POST | `/…/:l/redemptions/:id/reverse` | `reservation.modify` | reverse, with a reason | **NEW** |
| PUT | `/…/:l/redemptions/:id/amount` | `reservation.modify` (O7) | final discount amount at payment | **NEW** |
| POST | `/…/:l/reservations/:id/pos-links` | `reservation.modify` (O7) | link a POS order to the reservation | **NEW** |
| GET | `/…/:l/pos/feed?cursor` | installation only | ordered events since the cursor (§ 6.3) | **NEW** |
| GET | `/…/:l/pos/snapshot?from&to` | installation only | rebuild the cache for a window (at most 8 days) | **NEW** |
| PUT | `/…/:l/pos/catalogue` | installation only | the POS publishes the product groups and products that may be used as benefits (id, name, group, active); Reservations keeps a read-only copy for its editors | **NEW** (depends on O1) |

The benefit id `bx` denotes the reservation's Booking Experience agreement
(FEAT-007); other ids are `reservation_benefit` ids. A benefit in a response:

```json
{ "id": "bx", "source": "experience", "kind": "free_product",
  "label": "2x gratis welkomstdrankje", "posProductGroupId": "grp_welkom",
  "posProductId": null, "total": 2, "used": 0, "status": "available",
  "conditions": "bij aankomst tussen 17:00 en 17:30", "redemptions": [] }
```

Redemption request / response (example):

```json
POST /…/reservations/res_123/benefits/bx/redemptions
Idempotency-Key: 01JD…
{ "id": "rdm_01JD…", "quantity": 2, "posOrderId": "ord_77", "posLineId": "ln_3",
  "deviceId": "dev_kassa1", "appliedAt": "2026-11-07T17:21:04+01:00", "offline": false }

201 { "redemption": { "id": "rdm_01JD…", "status": "applied", "quantity": 2 },
      "benefit": { "id": "bx", "total": 6, "used": 2, "status": "partly_used" } }
200 (same body)                       — repeat with the same id
409 { "error": { "code": "BENEFIT_EXHAUSTED", "details": [{ "remaining": 0 }] } }
409 { "error": { "code": "RESERVATION_NOT_LIVE" } }
```

With `"offline": true` (replay after an outage) an over-use is **not** refused:
it is stored as `status: "conflict"` and returned as `201` with
`"conflict": "BENEFIT_ALREADY_USED"`, because the guest already received it.

New error / conflict codes: `BENEFIT_EXHAUSTED`, `BENEFIT_NOT_APPLICABLE`
(product outside the benefit's group), `BENEFIT_IN_USE`, `RESERVATION_NOT_LIVE`,
`REDEMPTION_CONFLICT`; existing `STALE_VERSION`, `CAPACITY_CHANGED`,
`TABLE_CONFLICT`, `IDEMPOTENCY_MISMATCH` are reused.

### 6.3 Event feed — needs an ADR (messaging)

The baseline has no event stream. Proposed: an append-only, per-location feed
with a monotonically increasing `sequence`; the local server keeps a cursor and
applies events in order; a gap or an unknown cursor triggers
`GET /pos/snapshot`. Event types:
`reservation.created|updated|cancelled|no_show|visit_changed|table_changed`,
`benefit.added|removed|redeemed|redemption_reversed|redemption_conflict`,
`experience.updated`. Payload: the POS view of the reservation (P11 fields) plus
`version`. Delivery transport is O4. ADR: `ADR 0009 — Location event feed for
Guestit modules` (ordering, retention, replay, security).

### 6.4 Data model (additive, reversible)

- **`reservation_benefit`** — `id`, `location_id`, `reservation_id`, `source`
  (`manual`; experience benefits are derived from `reservation_experience`),
  `kind` (`free_product|discount|arrangement`), `label`, `pos_product_group_id`,
  `pos_product_id`, `quantity`, `basis` (`per_person|per_reservation`),
  `discount_kind` (`percent_bill|amount_bill|percent_group`), `discount_value`,
  `conditions`, `created_by`, `created_at`, `version`. RLS.
- **`benefit_redemption`** (introduced by FEAT-007 v1.1, extended here) —
  `id` (client-generated, unique per location), `location_id`, `reservation_id`,
  `benefit_ref` (`experience` or a `reservation_benefit.id`), `quantity`,
  `amount_cents` (discounts, set at payment), `source`
  (`back_office|pos|handheld`), `device_id`, `pos_order_id`, `pos_line_id`,
  `applied_by_user_id`, `applied_at`, `received_at`, `offline` (bool),
  `status` (`applied|reversed|conflict`), `reversed_by`, `reversed_at`,
  `reversal_reason`. Never deleted (financial record; platform retention for
  financial events). Index `(reservation_id)`, unique `(location_id, id)`.
- **`reservation_pos_link`** — `location_id`, `reservation_id`,
  `pos_order_id`, `linked_by_user_id`, `linked_at`, `unlinked_at`. History of
  which POS order served the reservation. It holds **no table**: the table of a
  reservation is always its `TableAssignment` (ADR 0004).
- **`pos_installation`** — `id`, `location_id`, `name`, credential hash
  reference, `created_at`, `created_by`, `revoked_at`, `last_seen_at`,
  `feed_cursor` (diagnostics).
- **`pos_catalogue_item`** — `location_id`, `pos_id`, `kind`
  (`group|product`), `name`, `group_pos_id`, `active`, `updated_at`. Read-only
  copy published by the POS (O1); never prices, never stock.
- **`location_event`** — the feed (§ 6.3): `location_id`, `sequence`, `type`,
  `entity_id`, `payload`, `created_at`. Unique `(location_id, sequence)`.
- `booking_experience` (FEAT-007) **MODIFIED**: reward kind `discount` with
  `discount_kind`, `discount_value`, `discount_group_pos_id`; product rewards
  gain `pos_product_group_id`, `pos_product_id`. The agreement
  (`reservation_experience`) freezes the same fields.
- `Reservation.source` **MODIFIED**: value `pos`. `request_id` (EXISTING)
  carries the POS's client id, so a replayed creation cannot make a second
  reservation.
- `AuditEvent` **MODIFIED**: two nullable columns, `client_id` (the POS
  installation) and `device_id`, so every POS action answers *where*;
  `actor_type` stays `staff` with the operator as actor.

### 6.5 Concurrency

Redemptions take a row lock on the benefit (or on the experience agreement)
inside the transaction, re-count `applied` + `conflict` quantities and insert;
the unique id makes retries safe. Reservation changes from the POS use the
existing `version` (optimistic locking) and the service lock domain. Replays
are processed strictly in queue order per installation. The baseline's
`Idempotency-Key` store lasts 24 hours (CONCURRENCY-AND-TIME.md); an outage can
last longer, so exactly-once rests on the permanent unique keys —
`(location_id, request_id)` for reservations (EXISTING) and
`(location_id, id)` for redemptions (NEW) — not on the key store alone.

### 6.6 Security

Module-to-module authentication is an ADR topic (CLAUDE.md § 3c): add
`ADR 0010 — Guestit module clients: installation credentials and acting user`
in the round that implements it, building on ADR 0001 (one Guestit identity
layer, which already names the POS as a module). Installation credentials are
created when the integration is connected, stored as a hash, rotatable and
revocable per location; scope = one location. Operator identity on every call;
permissions as in P11; a call without a valid operator may only read the feed,
the snapshot and publish the catalogue. Out of scope = 404. Rate limits
per installation. Audit: `pos.reservation_created|changed|cancelled|checked_in|
seated|table_moved`, `benefit.added|removed|redeemed|reversed|conflict`, each
with operator, device, location and reason where applicable. No personal data
beyond P11 in events or logs. Threat model gains: stolen installation
credential, replay of redemptions (idempotent ids), feed tampering (TLS +
signed cursor), over-sharing guest data.

### 6.7 Observability and flags

Metrics: feed lag per installation, queue length on reconnect, conflicts by
type, redemptions per source, `BENEFIT_EXHAUSTED` rate. Alert when a local
server's cursor lags more than N minutes while online. Feature flag
`pos_integration` per location (owner Product Owner, default off, removal after
rollout).

## 7. Business rules and edge cases

- A benefit can only be applied to the reservation it belongs to, while the
  reservation is live (confirmed or request) — except offline replays, which
  become conflicts instead of being lost.
- Free products only for lines matching the benefit's product or group;
  quantity never above what is left.
- A discount applies once per reservation; its amount is final at payment.
- Removing a free line or a discount from the bill reverses the redemption
  (correction right, with reason).
- Party size changes: per-person totals follow the party size, never below what
  is already used (O8).
- Moving a reservation to another table moves the open order; moving it to
  another day keeps the benefits but shows FEAT-007's "moved" warning for
  experience agreements.
- Two devices online at the same time: the server serialises redemptions; the
  second gets `BENEFIT_EXHAUSTED` and the POS refreshes the benefit.
- The integration switched off: the POS loses access immediately (credentials
  revoked); benefits and redemptions stay with their reservations.

## 8. Implementation instructions and team split

**Reservations team (this repository, Claude Code):**
1. ADR 0009 (event feed), ADR 0010 (module clients) and the contract (§ 6.2)
   first; agree O1–O4 with the POS team before building the POS-facing
   endpoints.
2. FEAT-007 v1.1 redemption record → extend to `benefit_redemption` (§ 6.4);
   `reservation_benefit`; benefits endpoints; redemption endpoints with lock and
   idempotency; reverse; amount.
3. Back office: *Afspraken en voordelen*; FEAT-007 editor POS mapping and
   discount reward; indicators.
4. Reuse, do not rebuild: availability, `POST /assignments/feasible` (expose it
   to the POS client if the implementing round has not exposed it yet; read
   only), the reservation routes; add `source: pos` and the forward-only visit
   rule for POS clients.
5. Installation credentials, operator identity, scopes, rate limits, audit
   (`client_id`, `device_id`).
6. Event feed + snapshot; tests for ordering, gaps and replays.

**POS team (Guestit POS codebase, outside this repository):**
1. *Reserveringen* module and table workspace per § 5, using only the API.
2. Local server: cache (today + 7 days), cursor, outbox with stable ids,
   redemption guard for offline use, conflict list.
3. Mapping benefits to POS products/groups and the discount engine (O1, O2),
   VAT and fiscal output (O5), split and move semantics (P6, P7).
4. Handheld layout (P12).

**Shared:** contract tests run in both pipelines; a sandbox location with
seeded reservations and benefits; joint acceptance run of § 9.

Do **not** build: a reservation store or availability calculation in the POS,
automatic application of benefits without a tap, revenue exchange for
reporting (OPT-010 is separate), or external POS partner onboarding (O9).

## 9. Acceptance criteria

1. **(PO)** A reservation made online appears automatically in Guestit POS.
2. **(PO)** Staff can create a new reservation directly from the POS.
3. **(PO)** Staff check a guest in and link them to table 12.
4. **(PO)** A booked Experience appears automatically when table 12 is opened.
5. **(PO)** A free drink can be issued through the POS and is recorded as used.
6. **(PO)** The same reward cannot unintentionally be applied a second time.
7. **(PO)** A discount stays correctly linked when the table is moved.
8. **(PO)** Splitting a bill does not cause a double discount.
9. **(PO)** A change to the reservation is synchronised to the linked POS
   devices.
10. **(PO)** During a network outage it is clear which reservation information
    is local and possibly outdated.
11. **(PO)** After the connection returns, changes are processed without
    duplicates.
12. **(PO)** Guestit Reservations keeps working fully on its own when no POS
    integration is active.
13. The POS offers only times and tables the reservation engine accepts.
14. Offline: a benefit cannot be used more often than agreed across the devices
    of one location; an over-use that happened elsewhere meanwhile is kept and
    reported as a conflict.
15. Conflict rules of P10 hold for each data type; nothing is overwritten
    silently.
16. Rights are enforced on every POS call exactly as in the reservation app:
    an operator without the permission of P11 is refused (`403`) and the POS
    says why; reversing needs a correction right and a reason; cancelling needs
    `reservation.cancel`. (Prototype role model: service staff may check in and
    apply, not reverse, change or cancel.)
17. The POS receives no e-mail, phone, invoice details or attachments.
18. Handheld at 390 px: table → workspace with the agreement on top; touch
    targets ≥ 44 px; no horizontal scroll.

## 10. Testing requirements

Reservations side: unit (benefit totals, redemption rules, discount allocation
reference), contract (every endpoint and error code), integration (redeem,
reverse, amount; feasible tables for a POS client; POS-created reservation
with `source: pos`; replay of a creation after more than 24 hours), **concurrency (two
parallel redemptions for the last unit: one `201`, one `409`)**, idempotency
(same id twice, different body → `IDEMPOTENCY_MISMATCH`), feed ordering and
snapshot recovery, security (installation scope, cross-tenant 404, operator
permissions, data minimisation). POS side: offline queue and replay, local
redemption guard, conflict handling, split/VAT, move, handheld E2E. Joint: the
acceptance run of § 9 on a sandbox location.

## 11. Expected final behaviour

Saturday, 17:12. A couple who booked 17:15 with the welcome-drink experience
walks in. The host taps *Reserveringen* on the POS, finds them, taps *Gast
gearriveerd* and *Tafel 12 openen*. The table opens with a quiet amber block:
"Booking Experience: 2× gratis welkomstdrankje · 2 beschikbaar". The waiter
says "welcome — your welcome drink is included", orders two cavas, taps
*Gratis via Booking Experience*, and the block turns grey: used, by whom, when.
At 19:30 the party moves to the bar; the discount agreed by phone moves with
them. They split the bill; the discount counts once. The Wi-Fi drops at 20:00;
the POS says so, keeps working and catches up at 20:06 without a single double
booking or double drink. A restaurant without Guestit POS sees none of this —
and loses nothing.

## 12. Demonstrated in the prototype

Built into the Netlify demo build (third edition) on top of FEAT-003…007; not
part of any handover; evidence for the prototype only:

- `tests/e2e_pos.py` (browser category) — the twelve scenarios plus rights,
  standalone use, the experience editor's POS mapping and discount reward, and
  the handheld at 390 px.
- `tests/t_pos.py` (engine category) — benefit model, exactly-once
  redemptions, the FEAT-007 bridge, bill and VAT arithmetic, 40 random splits,
  the offline queue and local guard, idempotent replays, the conflict rules,
  same engine and rights, a discount as experience reward.
- The prototype simulates the network, the local server, devices and payment
  in one page; the POS screens are a stand-in for the Guestit POS user
  interface, not POS code.
- The full prototype regression was re-run on the same build; results and
  the known environmental failures are in the handover register.

Building it changed two things in this specification. The agreed-benefits
section first sat as a full card above the reservation details and pushed
them below the fold on tablets; it is now a single quiet line when empty
(P13). That in turn exposed a defect in the handed-over prototype — the
reservation editor cannot scroll at widths up to 1240 px — recorded as
DEF-003 in the register and fixed in the demo build only.
