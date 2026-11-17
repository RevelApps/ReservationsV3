# FEAT-003 — Handover specification

**Feature ID:** FEAT-003 — Reservation types with colours, in the widget and the back office
**Version:** 2.2 (customer-confirmed 2026-11-05; proposals refined 2026-11-05; build-block references corrected 2026-11-05)
**Module:** Reservations (RES) · Configuration (SET) · Booking widget
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved (v2.0, 2026-11-11; decision B13)** |
| Handover status | **Part of handover-002** (prepared, awaiting the product owner's confirmation) |
| Implementation status | **Built in block B29** on `feature/B29-reservation-types`, in review (not merged; the period card in Reporting follows in block B21, register DR-78 a) |
| Previous handover | handover-001 (the baseline) |
| Open points | O1–O3, none blocking |

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Block B29 builds this feature (register DR-78); it is implemented once the block B29 pull request is merged.

**Specification status:** Approved (v2.0, 2026-11-11; decision B13); handover: part of handover-002 (prepared); implementation: built in block B29, in review

The full update — answers to the open points and scope changes — is at the top of `FEATURE-PROMPT.md` in this directory.

---

## 1. Summary

A restaurant-managed list of *reservation types*, each with a colour the team
sees and the guest does not; a widget question *"What are you booking for?"*
that is mandatory whenever the feature is on and absent when it is off; the type
stored on the reservation, visible, filterable and countable per day or period.

## 2. Exact differences against the previously transferred version

| # | Item | Kind | Difference |
|---|---|---|---|
| 1 | `ReservationType` entity | **NEW** | Per location: name, colour, order, active. |
| 2 | `Reservation.reservation_type_id` | **NEW** | Nullable; no backfill. |
| 3 | Widget setting | MODIFIED | One switch beside the existing requested-field switches (SET-003). |
| 4 | Widget booking step | MODIFIED | One mandatory chip group when on; absent when off. Guest payload carries names, never colours. |
| 5 | Reservation list (RES-010) | MODIFIED | Colour per row; *Type* filter incl. "no type". |
| 6 | Reservation editor | MODIFIED | *Type* select, audited. |
| 7 | Reservation screen and Reporting | MODIFIED | Day counts as a chip row above list and matrix (also a filter) and in the filter panel; period counts as a card in Reporting. |
| 8 | Attributes (SET-006), offers (SET-004) | UNCHANGED | Not repurposed. |
| 9 | Free-text *Occasion* (SET-003) | UNCHANGED, pending O3 | Proposed: hidden while types are on. |
| 10 | Capacity, duration, assignment | UNCHANGED | A type has no effect on them. |

## 3. Affected components

Backend: settings (CRUD + audit), reservation (field, filter, audit), public
widget API (types in configuration without colour; type in booking), reporting
queries. Database: one table, one column, one setting. Frontend: settings
screen, widget step, list row, day chips and filter, editor select, one Reporting card.

## 4. Technical dependencies

B13/B15 merged; B17 for the screens (back office and widget); B22 for the type settings; B21 for the report cards.

## 5. File locations

Verified in the baseline: `docs/product/FEATURE-INVENTORY.md` (RES-010,
SET-003, SET-004, SET-006, REP-001, REP-002), `docs/database/DATA-MODEL.md`
(Reservation `note`, `tags`, `offer_id`), prototype `askOccasion`, `rtags`,
line 7641. No production file locations are named; the codebase has not been
inspected.

## 6. Open points

O1 type in e-mail and manage page (proposed yes, name only) · O2 HQ list or
per location (proposed per location) · O3 free-text occasion hidden while
types are on (proposed yes). None blocks the start; the proposals apply unless
overruled.

## 7. Integration instructions

Contract first; additive migration; widget types through the same
configuration endpoint as offers; colour excluded from the guest payload at the
contract level, not hidden in the UI.

## 8. Acceptance criteria

`FEATURE-PROMPT.md` § 9: the customer's four scenarios plus seven of ours.

## 9. Testing and regression

Prompt § 10. Regression gate: the existing widget suite, setting off, unchanged.

## 10. Known limitations

No historic mapping of free-text occasions. Per-type counts require reporting
(B21); until then the list filter is the only view.

## 11. Outstanding tasks

1. Product Owner's handover instruction; then allocate inventory IDs (proposed
   SET-008 reservation types; a RES-0xx for the type on the reservation) and a
   build-plan entry.
2. Contract, migration, screens, reports, tests — in that order.

## 12. Developer handover checklist

- [ ] Contracts written before code; guest payload has no colour
- [ ] Additive, reversible migration; no backfill
- [ ] Setting off by default; widget unchanged when off (proven by the existing suite)
- [ ] Mandatory in the widget when on; enabling refused with zero active types
- [ ] Back office may leave the type empty; "no type" filterable
- [ ] Type stored, changeable, audited with old and new value
- [ ] Delete only a type that was never used; otherwise deactivate; deactivated types stay on old reservations
- [ ] Per-type counts for day and period
- [ ] Tenant scope and RLS on the new table
- [ ] Desktop and 390 px

## 13. Changes since version 1

Mandatory when active; one type per reservation; guests never see colours;
availability/duration effect recorded as out of scope. Status Draft → Approved.

## 14. Changes since version 2

P4 delete-only-if-never-used; P6 day counts on the reservation screen. Demonstrated
in the Netlify demo build (prototype); production implementation not started.

## 15. Changes since version 2.1 (editorial)

Build-block references corrected against `docs/implementation/BUILD-PLAN.md`
(reservation B13/B15 instead of B07; screens and widget B17 instead of B16/B17 and B18; settings B22). No requirement, proposal or acceptance criterion changed.
