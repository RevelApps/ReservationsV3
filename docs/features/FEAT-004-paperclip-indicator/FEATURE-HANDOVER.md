# FEAT-004 — Handover specification

**Feature ID:** FEAT-004 — Paperclip indicator for additional information
**Version:** 2.2 (customer-confirmed 2026-11-05; proposals refined 2026-11-05; build-block references corrected 2026-11-05)
**Module:** Reservations (RES) · Back-office UI
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved (v2.0, 2026-11-11)** |
| Handover status | **Part of handover-002** (prepared, awaiting the product owner's confirmation) |
| Implementation status | **Not started** |
| Previous handover | handover-001 (the baseline) |
| Open points | O1, not blocking |

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Specification status:** Approved (v2.0, 2026-11-11); handover: part of handover-002 (prepared); implementation: not started

The full update — answers to the open points and scope changes — is at the top of `FEATURE-PROMPT.md` in this directory.

---

## 1. Summary

A single paperclip on every reservation that has a remark or an attachment
(and, proposed, filled invoice details), shown in the list and the time
matrix; the icon opens a read-only view of that information. No allergy badge,
no second icon, no extra colour.

## 2. Exact differences against the previously transferred version

| # | Item | Kind | Difference |
|---|---|---|---|
| 1 | `hasAdditionalInfo` predicate | **NEW** | Domain-level: note non-blank, or ≥ 1 attachment (FEAT-005), or invoice details present (FEAT-006, proposed). |
| 2 | List payload | MODIFIED | Adds attachment count and invoice-present flag per row; no per-row requests. |
| 3 | Reservation list row (RES-010) | MODIFIED | Paperclip after the guest name, count when attachments exist. Nothing else on the row changes. |
| 4 | Time matrix block | MODIFIED | Same glyph in the block's corner. |
| 5 | Jump to the information + header summary | **NEW** | The list icon opens the reservation panel at the remark / attachments / invoice sections; the panel header shows a one-line summary. No popover. |
| 6 | Reservation details panel | UNCHANGED | Same sections as today. |
| 7 | Attribute pills (SET-006) | UNCHANGED | Not repurposed; no allergy pill is added or promoted. |
| 8 | `Reservation.note` | UNCHANGED | Remains the single free-text field; no split. |
| 9 | Persistence | UNCHANGED | This feature stores nothing. |

## 3. Affected components

Backend: list query / list DTO (two extra fields). Frontend: list row, matrix
block, one shared indicator component, editor header summary.

## 4. Technical dependencies

B13/B15 and B17 for the note-only version. FEAT-005 adds the attachment
trigger and count; FEAT-006 adds the invoice trigger. The predicate is written
once and gains the other two inputs when those features land; this feature
does not wait for them.

## 5. File locations

Verified in the baseline: `docs/product/FEATURE-INVENTORY.md` (RES-010,
SET-006), `docs/database/DATA-MODEL.md` (Reservation `note`, `tags`),
`docs/engineering/PERFORMANCE-BUDGETS.md` (list budget), prototype line 7641
(occasion, allergy text and remark concatenated into `note`). No production
file locations are named; the codebase has not been inspected.

## 6. Open points

O1 — show the paperclip on kitchen-facing / phase views as well? Proposed yes,
wherever the row renders. Not blocking.

## 7. Integration instructions

Extend the list DTO first (contract first, `CLAUDE.md` § 3d); then the shared
component; then wire it into the list and the matrix. Do not compute the
predicate in the view layer.

## 8. Acceptance criteria

`FEATURE-PROMPT.md` § 9: the customer's scenario (automatic paperclip for a
remark or attachment) plus six of ours.

## 9. Testing and regression

Prompt § 10. Regression: the list and matrix render identically for
reservations without additional information; the list budget at 500 and 1,000
rows holds.

## 10. Known limitations

Until FEAT-005 and FEAT-006 ship, the note is the only trigger. Historic
reservations whose widget allergy text was concatenated into `note` show the
paperclip because the note is non-empty — which is the intended behaviour.

## 11. Outstanding tasks

1. Product Owner's handover instruction; then an inventory ID (proposed
   RES-0xx) and a build-plan entry.
2. List DTO, shared component, list, matrix, editor header, tests.

## 12. Developer handover checklist

- [ ] Predicate in the domain layer, used by every surface
- [ ] List DTO carries attachment count and invoice-present flag
- [ ] One glyph; no badge, no second icon, no new colour
- [ ] The icon opens the reservation at the additional-information sections; no popover
- [ ] `aria-label` and keyboard operation
- [ ] List budget at 500 / 1,000 rows unchanged; no per-row requests
- [ ] Desktop and 390 px

## 13. Changes since version 1

Allergy badge, allergy-driven predicate and details-panel reordering
withdrawn (customer: allergens get no colour or icon). Single paperclip,
triggered by remark or attachment; invoice details as a proposed third trigger.
Folder renamed from `FEAT-004-notes-and-allergy-indicators`. Status
Draft → Approved.

## 14. Changes since version 2

Popover replaced by opening the reservation panel at the information (no-popup
rule); header summary line added. Demonstrated in the Netlify demo build
(prototype); production implementation not started.

## 15. Changes since version 2.1 (editorial)

Build-block references corrected against `docs/implementation/BUILD-PLAN.md`
(reservation data B13/B15 instead of B07; screens B17). No requirement, proposal or acceptance criterion changed.
