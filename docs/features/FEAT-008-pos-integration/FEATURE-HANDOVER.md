# FEAT-008 — Handover specification

**Feature ID:** FEAT-008 — Native Guestit POS integration
**Version:** 1.0 (specified by the Product Owner on 2026-11-05)
**Module:** Integrations (new) · Reservations · Booking Experiences (FEAT-007) · Audit — and the Guestit POS application (outside this repository)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved with a reduced V1 scope (v2.0, 2026-11-11; decisions B16, T9; master v1.1)** |
| Handover status | **Part of handover-002** (prepared, awaiting the product owner's confirmation) |
| Implementation status | **Not started** (Reservations side and POS side) |
| Previous handover | handover-001 (the baseline) |
| Depends on | FEAT-007 v1.1 Booking Experiences (approved, not handed over) for experience rewards; agreed benefits work without it |
| Open points | O1–O9; O1–O4 must be agreed with the POS team before the POS-facing endpoints are built; none blocks the start of the Reservations side |
| Required ADRs | ADR 0009 — location event feed (prompt § 6.3); ADR 0010 — Guestit module clients: installation credentials and acting user (§ 6.6) |

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Specification status:** Approved with a reduced V1 scope (v2.0, 2026-11-11; decisions B16, T9; master v1.1); handover: part of handover-002 (prepared); implementation: not started

The full update — answers to the open points and scope changes — is at the top of `FEATURE-PROMPT.md` in this directory.

---

## 1. Summary

Guestit POS becomes a client of the reservation API. Staff see, create,
change, cancel, check in, seat and move reservations from a *Reserveringen*
button in the POS, with the engine's rules and nothing else. A reservation
carries **benefits** — the Booking Experience agreement (FEAT-007) and
benefits agreed by staff (free product, discount, other arrangement). When the
party is seated, the POS table shows them at once; the waiter applies a free
product or a discount with one tap; the use is recorded in Reservations as an
immutable **redemption** (who, when, which device, which order line, amount),
exactly once, also across offline periods and several devices. Moving the
party or splitting the bill never duplicates or loses a benefit. Reservations
remains fully usable without the POS.

## 2. Exact differences against the previously transferred version

| # | Item | Kind | Difference |
|---|---|---|---|
| 1 | Reservation change (`PATCH` with `version`, tables through `TableAssignment`), cancel, availability | EXISTING | Consumed by the POS client as they are; no second engine, no POS-side validation. |
| 2 | `POST /reservations` | MODIFIED | `source` gains the value `pos`; the POS sends `channel: counter` and its client id as `requestId`. Nothing else changes. |
| 3 | `POST /reservations/:id/visit` | MODIFIED | For POS clients the visit status only moves forward (P10); the back office keeps its current behaviour. |
| 4 | `GET /reservations/:id` and the day list | MODIFIED | The reservation read model gains `benefits` (prompt § 6.2), without guest contact data for POS clients (P11). |
| 5 | `POST /assignments/feasible` | MODIFIED (exposure) | In the contract with session auth; FEAT-008 makes it callable by a POS installation on behalf of an operator. Read only, as specified. |
| 6 | `ReservationBenefit` (agreed benefits) | **NEW** | Free product, discount, arrangement; prompt § 6.4. |
| 7 | `BenefitRedemption` | **NEW** in FEAT-007 v1.1, **extended** here | POS fields: `device_id`, `pos_order_id`, `pos_line_id`, `amount_cents`, `offline`, `received_at`, status `conflict`. |
| 8 | Benefits and redemption endpoints | **NEW** | Read, add, delete (unused only), redeem (idempotent, locked), reverse (with reason), final amount. |
| 9 | `ReservationPosLink` and `POST /reservations/:id/pos-links` | **NEW** | Order ↔ reservation history; no table column (ADR 0004). |
| 10 | `PosInstallation`, credentials, acting user | **NEW** | One installation per location; ADR 0010. |
| 11 | `PosCatalogueItem` and `PUT /pos/catalogue` | **NEW** | Read-only copy of POS product groups and products for the editors (O1). |
| 12 | `LocationEvent`, `GET /pos/feed`, `GET /pos/snapshot` | **NEW** | Ordered per-location feed and cache rebuild; ADR 0009. |
| 13 | `BookingExperience` / `ReservationExperience` (FEAT-007) | MODIFIED | Reward kind `discount`; POS product group / product on product rewards; frozen in the agreement. FEAT-007 is not handed over, so this is a change to an approved specification, not to built code. |
| 14 | `AuditEvent` | MODIFIED | Nullable `client_id`, `device_id`; new actions in prompt § 6.6. |
| 15 | Settings → Integrations → *Guestit Kassa* | **NEW** | Connect / disconnect per location (`settings.modify`), issues and revokes credentials. The baseline inventory has no integration settings; the handed-over prototype shows the integration as a switch only. |
| 16 | Reservation editor: *Afspraken en voordelen* | **NEW** | List with status, add, delete while unused, register use (standalone); one quiet line when empty (P13). |
| 17 | Back-office indicators | MODIFIED | Gift (free product), percent (discount), speech bubble (arrangement), muted when used — next to FEAT-007's gift icon. |
| 18 | Booking Experience editor (FEAT-007) | MODIFIED | *In de kassa* (product group / product) and the discount reward, shown only while the POS is connected. |
| 19 | Capacity, availability results, validation codes, `TableAssignment` | UNCHANGED | Read and written only through the existing services. |
| 20 | Booking widget | UNCHANGED | Experience rewards are shown as FEAT-007 specifies. |
| 21 | Authorization matrix | UNCHANGED (pending O7) | POS calls are checked with the existing permissions. |
| 22 | Reporting | UNCHANGED | No revenue exchange; RevPASH stays OPT-010's concern. |
| 23 | Guestit POS: *Reserveringen*, table workspace, benefits block, apply / reverse, split and move, sync screen, handheld layout, local server (cache, outbox, redemption guard) | **NEW — POS team** | Outside this repository; specified as requirements and contract (prompt § 5, § 6). |
| 24 | Reservation store or availability logic in the POS; automatic application without a tap; revenue exchange; external POS partners | **Explicitly excluded** | S11 ("no second reservation engine"); P5; OPT-010; O9. |

## 3. Affected components

**Reservations backend:** reservation service and read model (benefits,
`source: pos`, forward-only visit for POS clients), new benefit and redemption
service (lock, idempotency, conflict status), POS link, installation and
credential service, acting-user resolution (identity layer), event feed and
snapshot, catalogue copy, audit, metrics, rate limiter, feature flag.
**Database:** five new tables (`reservation_benefit`, `reservation_pos_link`,
`pos_installation`, `pos_catalogue_item`, `location_event`), one extended
(`benefit_redemption`), columns on `booking_experience`,
`reservation_experience` and `audit_event`, one enum value on
`reservation.source`.
**Reservations frontend:** integration settings, reservation-editor section,
indicators, experience-editor POS mapping and discount reward.
**Guestit POS (POS team):** everything in row 23.

## 4. Technical dependencies

Reservations blocks: B05/B06 (identity, permissions — acting user), B07
(audit), B11/B18 (feasible assignments, `TableAssignment`), B12 (lock domain,
idempotency), B13/B15 (reservation domain and API), B14 (availability, read
only), B17 (back-office UI), B22 (settings). Features: FEAT-007 v1.1 (the
agreement and the redemption record). Teams: identity (on-behalf-of token,
ADR 0010), POS (O1–O5, the POS application), platform (transport of the feed,
O4). Integration gates: none is added; the Reservations side fits after G3
(B17) at the earliest, because it needs the reservation API and the back
office.

### 4.1 Dependencies between the two development teams

| Reservations team delivers | POS team delivers | Decided together, before building |
|---|---|---|
| Contract v1 (prompt § 6.2) with examples and error codes; a sandbox location with seeded reservations, experiences and agreed benefits | The *Reserveringen* module, the table workspace and the handheld layout, using only that contract | O1 product ids and catalogue publication |
| Installation credentials and acting-user verification (ADR 0010) | Secure storage of the installation credential on the local server; operator sign-in through the Guestit identity layer | O2 how the discount engine references a redemption and reports the final amount |
| Event feed, snapshot and their ordering guarantees (ADR 0009) | Local server: cache (today + 7 days), cursor, gap detection, outbox with stable ids, redemption guard, conflict list | O3 table ids (proposed: the Reservations table master) |
| Redemption endpoints with exactly-once semantics and conflict status | Applying free products and discounts on order lines, VAT and fiscal output (O5), split and move semantics (P6, P7) | O4 feed transport |
| Contract tests published for the POS pipeline | Contract tests run in the POS pipeline | O6 walk-ins, O8 per-person quantities |

Sequencing: (1) ADRs 0009/0010 and the contract; (2) Reservations endpoints
behind the flag `pos_integration` with contract tests; (3) POS module against
the sandbox; (4) joint acceptance run of prompt § 9; (5) pilot location.

## 5. File locations

Verified in the baseline: `docs/architecture/ARCHITECTURE.md` (principle 2,
"one domain layer, several clients"; audit as immutable events),
`docs/api/API-CONTRACT.md` (machine-to-machine `Authorization: Bearer`;
scope; idempotency; error envelope and conflict codes; reservation routes;
`POST /…/assignments/feasible`), `docs/architecture/CONCURRENCY-AND-TIME.md`
(idempotency contract, 24-hour key, `IDEMPOTENCY_MISMATCH`, unique
`(location_id, request_id)`), ADR 0001 and `docs/security/AUTHENTICATION.md`
(one identity layer naming the POS), ADR 0002, ADR 0003, ADR 0004,
`docs/database/DATA-MODEL.md` (`Table`, `TableCombination`, `Reservation`
with `source`, `channel`, `visit_status`, `request_id`; `TableAssignment`;
`AuditEvent`), `docs/security/AUTHORIZATION-MATRIX.md` (roles and
permissions; no waiter role), `docs/ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §1
(`FeasibleSet`) and §9 (RevPASH only with POS data),
`docs/product/FEATURE-INVENTORY.md` (RES-005, OPT-010, SET-001…SET-007 — no
integration settings), `docs/implementation/BUILD-PLAN.md` (B11 exposes
`feasible` "later"; no block names when). Prototype
`prototype/guestit-reservations-round13.html`: integration `i5` *Guestit
Kassa* line 1299, `SCR.intg` 6664, `ROLES` 1545 (the *bediening* role),
`changeVisitState` 7205, `markVisit` 7267, `validateReservation` 2255,
`suggestSeats` 2416, `seatFree` 2406, `logAudit` 2516, `LIVE_ST` 2096,
`DATA_ACTIES` 3483. No production file locations are named; the production
codebase and the Guestit POS codebase have not been inspected.

The reference behaviour lives in the Netlify demo build (third edition, not
part of any handover), `src/pos.js` and `src/experiences.js` of the demo
sources: benefits `voordelenVan`, `vdStatus`, `voordeelGebruik` (exactly-once
redemption), `voordeelTerug`, `voordeelBedrag`, `voordelenSectie` (editor);
cache and feed `posSnap`, `posVerversen`, `posStale`; actions and sync
`posActie`, `posLokaal` (local guard), `posVoerUit` / `posVoerUitEcht`
(idempotent processing), `posSynchroniseer` (conflict rules); bill
`posBereken` (free lines, pro-rata discount, VAT), `posToepassen`,
`posKorting`, `posTerug`, `posDelen`, `posBetaal`; tables `posTafelOpen`,
`posTafelKan` (engine-validated choice), `posVerplaatsNaar`, `posWalkin`;
screens `SCR.pos`, `posTafelsScherm`, `posResScherm`, `posTafelScherm`,
`posSyncScherm`; FEAT-007 bridge `bxVerstrekt` / `bxVerstrektTerug`.

## 6. Open points

O1 POS product ids and catalogue publication · O2 discount engine and the
redemption reference · O3 shared table ids · O4 feed transport · O5 fiscal
presentation of free products and benefit discounts · O6 walk-ins from the
POS · O7 floor-staff permission (also FEAT-007 O7) · O8 per-person quantities
after a party change · O9 external POS systems. Details and proposals in the
prompt § 4. O1–O4 gate the POS-facing endpoints, not the Reservations data
model.

## 7. Integration instructions

Contract first, ADRs first. The POS is a client: reuse the reservation routes,
availability and `feasible`; never add a parallel validation path, and never
let a POS call write a table except through `TableAssignment`. Benefits are
read from the agreement (FEAT-007) and from `reservation_benefit`; use is only
ever a `benefit_redemption` row — never a flag, never an update in place, never
a delete. Redemptions: lock the benefit row, re-count, insert; the unique
`(location_id, id)` makes every replay a no-op returning the stored result,
also after the 24-hour idempotency window. Offline replays never fail on
over-use: they are stored as `conflict` and reported. Visit status from a POS
client only moves forward. The POS view of a reservation omits e-mail, phone,
invoice details and attachments. Switching the integration off revokes the
credentials and leaves every reservation, benefit and redemption intact; the
back office and the widget must then behave exactly as without the feature —
verify by regression test, not by review. Tenant scope on every table and
endpoint; an id from another location is `404`.

## 8. Acceptance criteria

`FEATURE-PROMPT.md` § 9: the Product Owner's twelve scenarios (1–12) plus six
of ours (13–18).

## 9. Testing and regression

Prompt § 10, including a real parallel-transaction test for the last unit of a
benefit and a replay test after more than 24 hours. Regression: reservation
routes, availability and feasible results identical for the app; with the
integration off, the back office and the widget unchanged (the reservation
DTO for app clients differs only by the added `benefits` field; the booking
flow is unchanged); FEAT-007 issue and correct behave as specified in its
v1.1; audit for existing actions unchanged apart from the two nullable
columns.

## 10. Known limitations

- The POS side is specified as a contract and requirements; its internals
  (catalogue, discount and VAT engine, local server, device registry) are not
  known here (O1–O5).
- Offline, availability is not guaranteed: a reservation created offline is
  *not confirmed* until the server accepts it, and may be refused.
- Offline, the local server prevents double use across the devices connected
  to it. A device that is cut off from the local server as well cannot check;
  whatever slips through is stored as a conflict and reported, never hidden.
- Per-person quantities follow the party size (O8, proposed); a party that
  shrinks after use keeps what it already received.
- No revenue figures flow to Reservations reporting in this feature.

## 11. Outstanding tasks

1. Product Owner's handover instruction; then inventory IDs (proposed INT-001
   POS client, RES-0xx benefits and redemptions, SET-0xx integration
   settings) and build-plan entries.
2. Agree O1–O4 with the POS team; ADRs 0009 and 0010.
3. Reservations side: migration; benefits and redemptions; read-model
   changes; installation and acting user; feed and snapshot; catalogue copy;
   back office; tests. POS side: per § 4.1.

## 12. Developer handover checklist

- [ ] ADR 0009 (feed) and ADR 0010 (module clients) accepted; contract v1 published with examples
- [ ] POS uses only existing reservation routes, availability and `feasible`; no POS-side validation or table logic
- [ ] `source: pos`, `channel: counter`, `requestId` from the POS; replay creates no second reservation (also after 24 h)
- [ ] Visit status forward-only for POS clients
- [ ] Benefits in the read model; POS view without e-mail, phone, invoice details, attachments
- [ ] `reservation_benefit` with free product / discount / arrangement; delete only while unused
- [ ] Redemptions immutable; lock + re-count; unique `(location_id, id)`; `BENEFIT_EXHAUSTED`, `RESERVATION_NOT_LIVE`; offline over-use stored as `conflict`
- [ ] Reverse with reason and correction right; final discount amount at payment
- [ ] POS link history without a table column; table only via `TableAssignment`
- [ ] Installation credentials hashed, rotatable, revocable; scope one location; acting user on every mutating call; rate limits
- [ ] Feed ordered per location; gap → snapshot; events carry `version`
- [ ] Audit with operator, device, installation, reason; no personal data in events or logs
- [ ] Back office: *Afspraken en voordelen* (quiet line when empty), indicators; FEAT-007 editor mapping and discount reward only while connected
- [ ] Integration off ⇒ back office and widget identical to the build without the feature
- [ ] Tenant scope and RLS on every new table; `404` out of scope
- [ ] Desktop, tablet and 390 px; ≥ 44 px targets

## 13. Prototype evidence (demonstration, not implementation)

Measured on the Netlify demo build, third edition, on 2026-11-05; the figures
are in the register entry for that build. `tests/e2e_pos.py` (browser
category: the twelve scenarios, rights, standalone use, the experience
editor's POS mapping and discount reward, handheld at 390 px) and
`tests/t_pos.py` (engine category: benefit model, exactly-once redemptions,
the FEAT-007 bridge, bill and VAT arithmetic over 40 random splits, offline
queue and local guard, idempotent replays, conflict rules, rights). The
prototype simulates the network, the local server, devices and payment in one
page; its POS screens stand in for the Guestit POS user interface and are not
POS code. Building it found two problems that the specification now covers:
the agreed-benefits section first pushed the reservation details below the
fold on tablets (now a single quiet line when empty, P13), and it exposed a
baseline prototype defect, DEF-003 in the register.
