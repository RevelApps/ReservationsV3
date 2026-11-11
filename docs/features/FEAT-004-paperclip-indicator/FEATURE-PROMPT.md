# FEAT-004 — Paperclip indicator for additional information

**Feature ID:** FEAT-004 · **Version:** 2.2 (requirements customer-confirmed 2026-11-05; proposals refined while building the demo — see § 13; build-block references corrected — see § 14; v1 "Visual indicators for remarks and allergies" is superseded)
**Module:** Reservations (RES) · Back-office UI
**Affects build blocks:** B17 (back-office UI); B13/B15 read-only (list read model)
**Specification status:** Approved (v2.0, 2026-11-11); handover: part of handover-002 (prepared); implementation: not started
**Baseline:** handover-001 (`../../handover/handover-001/HANDOVER-SUMMARY.md`)
**Related:** FEAT-005 (attachments are one of the triggers), FEAT-006 (invoice details are shown behind the same indicator)

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Status: approved.** Built in **block B31**, after attachments (block B30), because the paperclip counts them.

- O1 (show the paperclip on kitchen and phase views) was not addressed by a decision; proposal P2 applies under decision B22: the paperclip appears **wherever the reservation row is rendered**.
- Triggers: a remark, an attachment (FEAT-005) and, as proposed, invoice details (FEAT-006).

---

## 1. Objective

One recognisable paperclip on every reservation that has something extra to
read — a remark or an attachment — with the information one tap away from the
overview, and without making the interface busier.

## 2. Business context and the problem being solved

The information exists; it is not visible at the moment it matters. A remark
sits in a text field read only once the reservation is open; from the widget,
the guest's occasion, allergy text and extra remark are concatenated into that
same `note` (prototype line 7641). A host scanning forty rows has no signal which
of them carry anything. The customer wants a single, quiet marker — and has
explicitly decided that allergens do **not** get a colour or icon of their own.

## 3. Existing functionality — what the baseline already has

**EXISTING**:

| Item | Where | What it does today |
|---|---|---|
| `Reservation.note` (free text) | `docs/database/DATA-MODEL.md` | Shown in the editor; no indicator in the list. |
| Reservation attributes shown as coloured pills | SET-006, prototype `rtags` | Up to two pills per list row. |
| Reservation details panel | RES editor | Shows note, attributes, guest. |

There is no "has additional information" marker anywhere in the baseline.

## 4. Requirements

### Confirmed — stated by the customer

- **C1.** Show a **paperclip icon** when a reservation has a **remark or an
  attachment**.
- **C2.** Opening the reservation or the icon shows the additional
  information.
- **C3.** That information may be allergies, special requests, invoice
  arrangements or other remarks.
- **C4.** Allergens need **no separate colour and no special icon**.
- **C5.** The indicator must be clearly visible **without making the interface
  busier**.
- **C6.** (Acceptance) A reservation with a remark or an attachment gets the
  paperclip **automatically**.

### Proposed — implementation and UX choices

- **P1. Triggers.** The paperclip shows when any of these is true:
  `note` is non-empty (whitespace is not a remark); the reservation has at
  least one attachment (FEAT-005); the invoice-details section (FEAT-006) is
  filled. The third is proposed because the customer lists "invoice
  arrangements" among the information the icon stands for.
- **P2. One predicate, `hasAdditionalInfo`, in the domain layer**, used by the
  list, the time matrix, the editor header and the details panel — so the
  surfaces cannot disagree.
- **P3. Where it sits.** In the list row, a single small paperclip after the
  guest name, with a count only when there are attachments (e.g. ⟨paperclip⟩ 2).
  In the matrix, the same glyph in the block's corner. Nothing else is added to
  the row; no badge, no second icon (C4, C5).
- **P4. Tapping the icon** opens the reservation in its side panel, scrolled
  to the additional-information sections (remark, attachments, invoice
  details), with focus on that section's heading. No popover: the product's
  rule is that nothing opens as a popup — reading and editing happen in the
  panel on the right. Tapping the row itself opens the reservation as today
  (C2 either way). In the matrix and the phone list the glyph is a marker only;
  the block or row opens the reservation.
- **P5. Editor header.** When there is additional information, the header of
  the reservation panel shows it as one line (remark · *n* attachments ·
  invoice name) that jumps to the sections, so it is visible on opening.
- **P6. Accessibility.** The icon carries an `aria-label` naming what is
  present ("Remark and 2 attachments"); it is a real button in the list, so it
  is keyboard-operable.
- **P7. Printed or exported day lists** show the same marker as a text symbol.

### Open

- **O1.** Should the paperclip also appear on kitchen-facing or phase views?
  Proposed: wherever the reservation row is rendered, by virtue of P2.

## 5. Functional specification

1. List row: `Name ⟨paperclip⟩[count]` when `hasAdditionalInfo`; nothing
   otherwise.
2. Icon (list) → the reservation panel opens at the additional-information
   sections; the panel header shows a one-line summary.
3. Matrix block: the same glyph in the corner.
4. Details panel: as today.

## 6. Technical requirements and integration

- Read-only over existing fields and the fields FEAT-005 and FEAT-006 add; no
  persistence of its own.
- The list endpoint already returns `note`; it must also return attachment
  count and an "invoice details present" flag per row, so the list makes no
  per-row request.
- Performance: the list budget at 500 and 1,000 rows
  (`docs/engineering/PERFORMANCE-BUDGETS.md`) is unchanged.

## 7. Business rules and edge cases

- Whitespace-only notes are not remarks.
- Archived attributes alone do not trigger the paperclip (they are not
  "additional information" in the customer's sense); the note does.
- The paperclip is never hidden by a filter.
- Before FEAT-005 and FEAT-006 exist, the note is the only trigger; the
  predicate gains the other two when they land.

## 8. Implementation instructions

1. Add `hasAdditionalInfo` in the domain layer; extend the list payload with
   attachment count and invoice-present flag (the flag may be false until
   FEAT-006 ships).
2. List, matrix, editor header — shared component only.
3. Tests per § 10.

## 9. Acceptance criteria

1. **(customer)** A reservation with a remark or an attachment gets the
   paperclip automatically.
2. A reservation without any gets none.
3. Tapping the icon opens the reservation with the remark, attachment and
   invoice sections in view; the header summary matches the stored data.
4. No second icon, badge or colour is introduced by this feature (C4, C5).
5. The icon has an accessible label and is keyboard-operable.
6. List rendering at 1,000 rows stays within the existing budget; no per-row
   requests.
7. Works at desktop width and at 390 px.

## 10. Testing requirements

Unit tests for the predicate across note / attachment / invoice combinations.
Component tests for the icon, count, header summary and the jump to the sections. An accessibility check.
Performance check at 500 and 1,000 rows. E2E at both widths.

## 11. Expected final behaviour

The host sees eight small paperclips on tonight's list, taps one, reads the
remark and sees the screenshot, and opens the reservation if needed. Nothing
else on the row changed.

## 12. Changes since version 1

- The separate allergy badge, the allergy-driven predicate and the
  reordering of the details panel are **withdrawn** — the customer decided
  allergens get no colour or icon of their own (C4).
- The indicator is a paperclip, triggered by remark or attachment (C1), with
  invoice details as a proposed third trigger.
- Title and folder renamed accordingly; the feature ID is unchanged.

## 13. Changes since version 2

- P4: no popover. The icon opens the reservation panel at the additional-
  information sections, because the product does not use popups (the
  prototype's rule: everything that is read or edited opens in the panel on
  the right). Version 2 had proposed a popover / bottom sheet.
- P5: new — a one-line summary in the editor header.
- Demonstrated in the Netlify demo build of 2026-11-05 (prototype only); the
  production implementation status is unchanged.

## 14. Changes since version 2.1 (editorial)

- Build-block references corrected against `docs/implementation/BUILD-PLAN.md`:
  the reservation data the indicator reads comes from B13/B15 (B07 is the audit
  foundation); the screens are B17.
- No requirement, proposal, open point or acceptance criterion changed.
