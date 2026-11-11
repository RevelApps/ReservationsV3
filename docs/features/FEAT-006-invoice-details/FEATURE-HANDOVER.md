# FEAT-006 — Handover specification

**Feature ID:** FEAT-006 — Invoice details on a reservation
**Version:** 2.2 (customer-confirmed 2026-11-05; proposals refined 2026-11-05; build-block references corrected 2026-11-05)
**Module:** Reservations (RES) · Guests (GUEST)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved (v2.0, 2026-11-11; decision B13)** |
| Handover status | **Part of handover-002** (prepared, awaiting the product owner's confirmation) |
| Implementation status | **Not started** |
| Previous handover | handover-001 (the baseline) |
| Open points | O1–O2, none blocking |

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Specification status:** Approved (v2.0, 2026-11-11; decision B13); handover: part of handover-002 (prepared); implementation: not started

The full update — answers to the open points and scope changes — is at the top of `FEATURE-PROMPT.md` in this directory.

---

## 1. Summary

An optional *Invoice details* section on the reservation with seven fields
(name/company, address, e-mail, attn., VAT number, KvK number, free-text
description above the invoice), fillable at booking or later, editable,
searchable, reusable from the guest profile by explicit action (take over / use saved / save to profile).
Recording only — no invoice is produced or sent.

## 2. Exact differences against the previously transferred version

| # | Item | Kind | Difference |
|---|---|---|---|
| 1 | `ReservationInvoiceDetails` (1:0..1 child of Reservation) | **NEW** | Seven fields, `location_id`, updated-by/at. Absent when unfilled. |
| 2 | `Guest.invoice_details` (JSON, nullable) | **NEW** | The optional "remember for this guest" copy; organisation-scoped (O2). |
| 3 | Reservation create/update/read contract | MODIFIED | Optional `invoice_details` object. |
| 4 | List DTO | MODIFIED | `has_invoice_details` flag (consumed by FEAT-004). |
| 5 | Reservation editor and details panel | MODIFIED | Collapsed *Invoice details* section below *Remarks* and *Attachments*. |
| 6 | Search and filters (RES-010) | MODIFIED | Search matches invoice name and description; filter *Has invoice details*. |
| 7 | Guest read/update contract | MODIFIED | `invoice_details` under `guest.modify`; included in guest export. |
| 8 | Audit | MODIFIED | `reservation.invoice_details_changed`, field names only. |
| 9 | Retention (D5), anonymisation | MODIFIED | Child record deleted with the reservation's anonymisation. |
| 10 | `Reservation.note` | UNCHANGED | Remains for remarks; not parsed. |
| 11 | Widget, manage page, e-mail templates | UNCHANGED | Invoice details never reach them. |
| 12 | Invoice generation, numbering, sending | **Explicitly excluded** | Per the customer (C10). |
| 13 | Structured allergy fields (v1) | **Withdrawn** | Customer decision; allergies stay in the remark. |

## 3. Affected components

Backend: reservation service and repository (child record in the same
transaction), list query, search, guest service, audit, export, retention job.
Database: one table, one column. Frontend: one collapsible section with seven
fields, *Take over name and e-mail*, *Use saved details*, *Save to guest profile*; one
filter; search results.

## 4. Technical dependencies

B13/B15 (reservation), B08 (guests), B17 (UI). FEAT-004 consumes the list
flag. No dependency on FEAT-005.

## 5. File locations

Verified in the baseline: `docs/database/DATA-MODEL.md` (Reservation fields;
Guest `name`, `email`, `phone`, `tags`, `notes`; `GuestLocationData`),
`docs/product/FEATURE-INVENTORY.md` (RES-003, RES-010, GUEST-001..004),
`docs/security/AUTHORIZATION-MATRIX.md` (`reservation.*`, `guest.*`),
`docs/security/SECURITY-PLAN.md` (retention D5, export). No company or billing
entity exists in the baseline. No production file locations are named; the
codebase has not been inspected.

## 6. Open points

O1 HQ visibility across locations (proposed: same scope as the reservation) ·
O2 guest copy per organisation or per location (proposed: per organisation).
None blocks the start.

## 7. Integration instructions

Contract first. Child record saved in the reservation's transaction, sharing
its `version`. No silent prefill: reuse happens only by explicit action, and the guest is matched by id, e-mail or phone, never by name alone.
Search extension indexed (name, description). No validation that blocks saving;
soft hints only. Nothing exported to public endpoints or templates — verify by
test, not by review.

## 8. Acceptance criteria

`FEATURE-PROMPT.md` § 9: the customer's two scenarios plus nine of ours.

## 9. Testing and regression

Prompt § 10. Regression: reservation create/edit/cancel/no-show without the
section behave exactly as before; existing search results unchanged for
existing queries; the list budget holds with the extra flag.

## 10. Known limitations

- No company entity: reuse is limited to the guest's name and e-mail plus the
  per-guest remembered copy.
- No format validation of VAT/KvK numbers beyond a hint; wrong numbers are
  stored as typed.
- Not reachable from the guest side; a guest cannot enter invoice details in
  the widget (not requested).

## 11. Outstanding tasks

1. Product Owner's handover instruction; then an inventory ID (proposed
   RES-0xx) and a build-plan entry.
2. Contract, migration, section, take-over / saved / save-to-profile, search and filter, list
   flag, audit, export, retention, tests.

## 12. Developer handover checklist

- [ ] Child record, absent when unfilled; cleared when all seven fields are emptied
- [ ] All fields optional; never blocks saving the reservation
- [ ] Free-text description; no list, no suggestions, no history dropdown
- [ ] Explicit reuse actions; *Save to guest profile* / *Use saved* under `guest.modify`; match by id, e-mail or phone only
- [ ] Search on invoice name and description; *Has invoice details* filter
- [ ] `has_invoice_details` in the list DTO
- [ ] Audit with field names only; no values in logs
- [ ] Not in widget, manage page or e-mails — tested
- [ ] Tenant scope and RLS; 404 out of scope
- [ ] Anonymisation deletes the record; guest export includes the guest copy
- [ ] Desktop and 390 px

## 13. Changes since version 1

Structured allergy fields withdrawn by the customer (allergies remain in the
remark, surfaced by FEAT-004). Seven invoice fields confirmed in order, free-text
description confirmed as not a pick-list, fill-at-booking-or-later, optional,
editable, findable, reuse of guest data, and no invoice generation. Folder
renamed from `FEAT-006-allergy-and-invoice-details`. Status Draft → Approved.

## 14. Changes since version 2

Explicit reuse actions replace the automatic prefill; guest matching never by
name alone; saved details visible and removable in the guest profile.
Demonstrated in the Netlify demo build (prototype); production implementation
not started.

## 15. Changes since version 2.1 (editorial)

Build-block references corrected against `docs/implementation/BUILD-PLAN.md`
(reservation B13/B15 instead of B07; guests B08 instead of B14; UI B17). No requirement, proposal or acceptance criterion changed.
