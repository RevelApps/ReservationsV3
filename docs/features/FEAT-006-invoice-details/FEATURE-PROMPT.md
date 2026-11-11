# FEAT-006 — Invoice details on a reservation

**Feature ID:** FEAT-006 · **Version:** 2.2 (requirements customer-confirmed 2026-11-05; proposals refined while building the demo — see § 13; build-block references corrected — see § 14; v1 "Structured allergies and invoice details" is superseded — the allergy part was withdrawn by the customer)
**Module:** Reservations (RES) · Guests (GUEST)
**Affects build blocks:** B13/B15 (reservation domain and API), B17 (back-office UI), B08 (guests)
**Specification status:** Approved (v2.0, 2026-11-11; decision B13); handover: part of handover-002 (prepared); implementation: not started
**Baseline:** handover-001 (`../../handover/handover-001/HANDOVER-SUMMARY.md`)
**Related:** FEAT-004 (filled invoice details are a proposed trigger for the paperclip), FEAT-005 (the screenshot of the e-mail that contained these details)

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Status: approved.** Built in **block B31**.

| Open point | Answer (2026-11-11) |
|---|---|
| O1 HQ access | HQ visibility **follows the reservation access** (decision B13) |
| O2 remembered company details | **Per organisation** (decision B13) |

Not in scope: invoice generation, tax rates, numbering or a billing provider (register DR-11).

---

## 1. Objective

A separate, optional *Invoice details* section on a reservation with seven
fields — including a free-text description to print above the invoice — that
can be filled at booking time or later, edited, found again, and prefilled from
what the system already knows about the guest. Recording only: no invoice is
generated or sent.

## 2. Business context and the problem being solved

A company books a Christmas drinks reception. The invoice has to go to
*Panningenevents*, to a named contact, with their VAT and Chamber of Commerce
(KvK) numbers, and it has to say *"Kerstborrel Haton"* above the lines. Today
that information lives in an e-mail and, at best, in the reservation's free
remark, where it is neither structured nor reliably found when the invoice is
prepared weeks later. The customer wants it stored on the right reservation, in
named fields, with the description as free text — explicitly **not** a fixed
pick-list.

## 3. Existing functionality — what the baseline already has

**EXISTING**:

| Item | Where | Relevance |
|---|---|---|
| `Reservation.note` (free text) | `docs/database/DATA-MODEL.md` | Where invoice arrangements end up today, unstructured. |
| `Guest`: `name`, `email`, `phone`, `language`, `tags`, `notes`; `GuestLocationData` | `docs/database/DATA-MODEL.md`, GUEST-001..004 | Name and e-mail exist and can prefill two of the seven fields. |
| Guest permissions | `docs/security/AUTHORIZATION-MATRIX.md` | `guest.read`, `guest.modify`, `guest.export`. |
| Reservation editor and details | RES-003, RES editor | The screen the new section joins. |
| Search (RES-010) | Inventory | Searches name, table, phone — not note content. |
| Retention and export (D5, SECURITY-PLAN) | Security plan | Reservation data anonymised after 24 months (D5 open); guest export exists. |

**Not in the baseline:** any company or billing entity, any address field on
the guest, any VAT or KvK number anywhere, any invoicing. "Reuse existing
guest or company data" (C9) can therefore reuse guest **name and e-mail** only;
there is no company record to reuse, and this feature does not introduce one
beyond what P4 proposes.

## 4. Requirements

### Confirmed — stated by the customer

- **C1.** A **separate, optional section "Invoice details"** in the reservation
  details.
- **C2.** Seven fields: **1** Name / company name · **2** Address · **3** E-mail
  address · **4** Attn. / contact person · **5** VAT number · **6** KvK number ·
  **7** Description above the invoice (**free text**).
- **C3.** Example: company name *Panningenevents*, description above the
  invoice *Kerstborrel Haton*.
- **C4.** All data can be entered **at booking time or afterwards**.
- **C5.** The fields are **optional**.
- **C6.** Entered data is stored **on the right reservation**.
- **C7.** Data can be **edited and found again** afterwards.
- **C8.** The description above the invoice **must not be a fixed pick-list**;
  it is a free text field.
- **C9.** **Reuse existing guest or company data where possible.**
- **C10.** **Generating or sending invoices is out of scope.**
- **C11.** (Acceptance) Invoice details, including the free description, can be
  saved and changed.
- **C12.** (Technical instructions) Existing reservations without invoice
  details keep working; tenant isolation respected.

### Proposed — implementation and UX choices

- **P1. Storage.** One optional child record, `ReservationInvoiceDetails`,
  1:0..1 with the reservation: `reservation_id` (PK/FK), `location_id`,
  `name`, `address` (multi-line text), `email`, `attn`, `vat_number`,
  `kvk_number`, `description` (free text), `updated_by_user_id`,
  `updated_at`. A child record rather than seven nullable columns, so an
  unfilled section is simply absent (C5, C12) and "present" is one predicate
  (used by FEAT-004).
- **P2. No invoice-field validation that blocks saving.** VAT and KvK numbers
  are stored as entered, trimmed; a soft format hint (NL VAT `NL…B..`, KvK 8
  digits) is shown but never enforced — the customer's guests are not all
  Dutch and the customer asked for recording, not validation. E-mail gets the
  same syntactic check as the guest e-mail field.
- **P3. Where it sits.** A collapsed *Invoice details* section at the bottom
  of the reservation editor and details panel, below *Remarks* and
  *Attachments*, expanding on tap; it shows a one-line summary when filled
  (`Panningenevents · Kerstborrel Haton`). Available on create (C4) and on edit.
- **P4. Reuse (C9) — explicit, never automatic.** Three actions in the
  section: *Take over name and e-mail from the guest* (fills only empty
  fields), *Use saved details of <guest>* (shown when the guest profile holds
  saved invoice details) and *Save to guest profile* (copies the seven fields
  to `Guest.invoice_details` — JSON, organisation-scoped, under
  `guest.modify`). The guest is the reservation's linked profile, found by
  guest id, e-mail or phone — never by name alone (GUEST-001). Nothing is
  prefilled silently: a person's name in a company field, or another
  same-named guest's data, is exactly the mistake to avoid. The guest profile
  shows saved invoice details with a *Remove* action. This is the lightest
  reading of "company data" the baseline supports; no company entity is
  proposed.
- **P5. Findable (C7).** The RES-010 search also matches the invoice name and
  description, so *Haton* finds the reservation; a *Has invoice details*
  filter is added beside the existing filters.
- **P6. Permissions.** Read with `reservation.read`; write with
  `reservation.modify`; the guest copy with `guest.modify`. Every change is
  audited as `reservation.invoice_details_changed` (field names, not values,
  in the log — business contact data is PII).
- **P7. Privacy.** Invoice details are PII. They follow the reservation's
  retention (D5) and are deleted when the reservation is anonymised; the guest
  copy is removed with the guest export/deletion flow. They are never sent to
  the guest-facing widget or manage page and never appear in e-mails.
- **P8. Description is free text (C8).** A plain multi-line field, no
  suggestions list, no history dropdown. (A "recently used" helper would be a
  pick-list in disguise and is deliberately not proposed.)

### Open — small, not blocking

- **O1.** Should HQ users (HQ-001/002) see and edit invoice details across
  locations, or is this per location like the reservation? Proposed: same
  scope as the reservation itself.
- **O2.** Should the guest copy (P4) be per organisation or per location
  (`GuestLocationData`)? Proposed: per organisation, as a company's invoice
  address does not change per restaurant.

## 5. Functional specification

1. Reservation editor (create and edit) and details panel → collapsed
   *Invoice details*; tap to expand; seven fields in the customer's order;
   one-line summary when collapsed and filled.
2. Actions: *Take over name and e-mail from the guest*; *Use saved details
   of <guest>* when the profile holds them; *Save to guest profile*; *Clear*.
3. Save: with the reservation (immediately in the editor; on *Save as
   reservation* for a new one).
4. Search: name and description; filter *Has invoice details*.
5. Nothing of this reaches the widget, the manage page or e-mails.

## 6. Technical requirements and integration

- Contract first: an `invoice_details` object (all keys optional) on
  reservation create/update payloads and in the reservation read model; a
  `has_invoice_details` boolean in the list DTO (consumed by FEAT-004); a
  search extension and a filter parameter; `invoice_details` on the guest
  read/update model.
- Migration: additive — one table (`reservation_invoice_details`, PK
  `reservation_id`, `location_id NOT NULL`, RLS) and one nullable JSON column on
  `guest`; reversible; no backfill.
- Audit, idempotency and optimistic locking as for every reservation
  mutation; the child record is saved in the same transaction and shares the
  reservation's `version`.
- Export: included in the guest export (`guest.export`) where linked to the
  guest; included in reservation exports under `report.read`.

## 7. Business rules and edge cases

- Saving a reservation with an empty section creates no child record; clearing
  all seven fields deletes it.
- The section never blocks saving the reservation; no field is required (C5).
- Changing the linked guest does not overwrite filled invoice fields.
- Cancelling or no-showing a reservation keeps its invoice details (the
  invoice may still be due).
- Imported reservations (IMPORT/AIMIG) get no invoice details unless a mapping
  explicitly provides them — out of scope here.

## 8. Implementation instructions

1. O1–O2 do not block the start; the proposals apply unless overruled.
2. Contract for reservation, list, search and guest endpoints.
3. Migration: child table and guest column.
4. Editor/details section → take-over / saved / save-to-profile → search and filter →
   list flag for FEAT-004.
5. Do **not** add invoice generation, PDF output, numbering, e-mail sending,
   or a pick-list for the description (C8, C10).

## 9. Acceptance criteria

1. **(customer)** Invoice details, including a free-text description above the
   invoice, can be saved and changed.
2. **(customer)** Existing reservations keep working correctly.
3. All seven fields are optional; a reservation saves with none, some or all of
   them.
4. The section can be filled when creating a reservation and later when
   editing it (C4).
5. *Take over name and e-mail* fills them from the guest; *Save to guest
   profile* makes all seven a one-tap fill on that guest's next reservation,
   matched by e-mail or phone, never by name alone (C9).
6. Searching *Haton* finds the reservation whose description is
   *Kerstborrel Haton*; the *Has invoice details* filter works (C7).
7. The description accepts arbitrary text; no list, no suggestions (C8).
8. Invoice details never appear in the widget, the manage page or any e-mail.
9. A user from another location gets 404 for the same reservation's invoice
   details.
10. Changes are audited; the audit log holds field names, not values.
11. Works at desktop width and at 390 px.

## 10. Testing requirements

Unit: optional-field handling, create/clear semantics, soft format hints.
Contract: payload shapes, list flag, guest copy. Integration: create → edit →
search → filter; save to profile → use on the next reservation; anonymisation removes
the record. Security: cross-tenant 404, permission split, no leakage to public
endpoints or e-mail templates. E2E at both widths.

## 11. Expected final behaviour

While taking the booking for the Christmas drinks, the staff member expands
*Invoice details*, sees the guest's name and e-mail already there, adds
*Panningenevents*, the address, the VAT and KvK numbers and types *Kerstborrel
Haton*. Three weeks later a colleague searches *Haton*, opens the reservation
and has everything the invoice needs — from the reservation, not from a
screenshot.

## 12. Changes since version 1

- **Structured allergy fields withdrawn** by the customer: allergies remain
  free text in the remark and are covered by FEAT-004's paperclip, with no
  dedicated field, colour or icon. The special-category considerations of v1
  therefore no longer apply to this feature.
- The seven invoice fields and their order confirmed, including *Attn. /
  contact person* and the free-text description (not a pick-list).
- Fill at booking or later, optional, editable, findable, reuse of guest data
  confirmed; invoice generation out of scope confirmed.
- Title and folder renamed from `FEAT-006-allergy-and-invoice-details`; the
  feature ID is unchanged. Status Draft → Approved.

## 13. Changes since version 2

- P4: reuse is explicit (take over / use saved / save to profile) instead of an
  automatic prefill on opening; guest matching by id, e-mail or phone only.
  Reason: an automatic prefill puts a person's name in a company field and can
  carry another same-named guest's data across.
- The guest profile shows saved invoice details and can remove them.
- Search: the prototype's reservation search covers the open day, as RES-010
  does today; a search across dates is not part of this feature. While
  building the demo the prototype's search field turned out not to refresh the
  list while typing (DEF-002 in the register).
- Demonstrated in the Netlify demo build of 2026-11-05 (prototype only); the
  production implementation status is unchanged.

## 14. Changes since version 2.1 (editorial)

- Build-block references corrected against `docs/implementation/BUILD-PLAN.md`:
  the reservation model is B13/B15 (B07 is the audit foundation); the guest
  domain is B08 (B14 is the availability service); the screens are B17.
- No requirement, proposal, open point or acceptance criterion changed.
