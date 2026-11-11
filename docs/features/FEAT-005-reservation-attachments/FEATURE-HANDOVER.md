# FEAT-005 — Handover specification

**Feature ID:** FEAT-005 — Screenshots and documents on reservations
**Version:** 2.2 (customer-confirmed 2026-11-05; proposals refined 2026-11-05; build-block references corrected 2026-11-05)
**Module:** Reservations (RES) · Security · Storage
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved (v2.0, 2026-11-11; decisions B13, T12)** |
| Handover status | **Part of handover-002** (prepared, awaiting the product owner's confirmation) |
| Implementation status | **Not started** |
| Previous handover | handover-001 (the baseline) |
| Open points | O1–O3, none blocking; a storage/scanning platform decision (ADR) is part of the work |

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Specification status:** Approved (v2.0, 2026-11-11; decisions B13, T12); handover: part of handover-002 (prepared); implementation: not started

The full update — answers to the open points and scope changes — is at the top of `FEATURE-PROMPT.md` in this directory.

---

## 1. Summary

Images, screenshots and PDFs attached to a reservation — pasted from the
clipboard, picked, dropped or photographed — viewable and deletable from the
reservation details by permission, scanned before use, delivered by expiring
signed URLs, tenant-scoped from the storage key up. No OCR or automatic
reading. The request is one paragraph; the feature introduces the system's
first general file storage, which is why the specification is longer.

## 2. Exact differences against the previously transferred version

| # | Item | Kind | Difference |
|---|---|---|---|
| 1 | `ReservationAttachment` entity | **NEW** | Metadata in the database, object in a store; soft delete. |
| 2 | Object-store adapter and signed-URL delivery | **NEW** | Platform component; needs an ADR. |
| 3 | Upload scanning | **NEW** | Platform component; needs an ADR. |
| 4 | Clipboard paste handler | **NEW** | Ctrl/Cmd+V on the open reservation and a *Paste from clipboard* button; PNG by content; text pastes untouched. |
| 5 | Reservation details panel | MODIFIED | *Attachments* section: paste, picker, drop, camera; view; delete. |
| 6 | Reservation list row | MODIFIED | Attachment count feeds FEAT-004's paperclip. |
| 7 | Threat model | MODIFIED | New row for user-supplied files and clipboard content. |
| 8 | Retention rules (D5) | MODIFIED | Attachments added, delete-not-anonymise. |
| 9 | Permission model | UNCHANGED | Reuses `reservation.read` / `reservation.modify`. |
| 10 | Import upload (IMPORT-001) | UNCHANGED | Not reused as a general store. |
| 11 | OCR / text extraction / field suggestion | **Explicitly excluded** | Per the customer (C7). |
| 12 | Table-level attachments | **Not requested** | Dropped from the open points in version 2. |

## 3. Affected components

Backend: attachment module, storage adapter, scanner hook, signed-URL issuer,
retention job extension, audit events. Database: one table. Frontend: details
section with paste/upload/preview/delete; list-row count (consumed by
FEAT-004). Operations: bucket layout, scanner deployment, storage metric and
alert.

## 4. Technical dependencies

B13/B15 for the reservation; B06 for permissions; B07 for the audit events; B17 for the UI; a platform
decision on object storage and scanning (ADR, inside this feature's round).
FEAT-004 consumes the attachment count; FEAT-006 is independent but is the
natural destination of the information in the customer's example.

## 5. File locations

Verified in the baseline: `docs/security/AUTHORIZATION-MATRIX.md` (permission
names), `docs/security/SECURITY-PLAN.md` (retention, D5),
`docs/security/THREAT-MODEL.md`, `docs/product/FEATURE-INVENTORY.md`
(IMPORT-001). No production file locations are named; the codebase has not
been inspected.

## 6. Open points

O1 guest-side uploads (proposed no) · O2 limits and who may raise them
(proposed 10 MB / 10 files / 2 GB, organisation setting) · O3 storage per
organisation or per location. None blocks the start; proposals apply unless
overruled.

## 7. Integration instructions

Contract first. Storage adapter and scanner as platform components with an
ADR, because other Guestit modules will want the same thing. Tenant path in the
storage key; scope check before minting a URL; nothing downloadable before the
scan passes. Paste handler scoped to the open reservation only — never a
global listener that could attach to the wrong reservation.

## 8. Acceptance criteria

`FEATURE-PROMPT.md` § 9: the customer's two scenarios plus eight of ours —
including paste, refusal by content type, all limits, cross-tenant 404 on the
same id, EXIF stripping and purge after soft delete.

## 9. Testing and regression

Security tests are the centre: content-type confusion, oversized files, scanner
test signature, signed-URL expiry, cross-tenant access, non-image clipboard
content. Regression: reservation create/edit/cancel unchanged; list budget
unchanged with the count column.

## 10. Known limitations

- Office formats excluded by design in this version.
- No guest-side uploads (O1).
- Storage cost per organisation is bounded only by the configurable limits.
- Nothing is read from the image; the staff member still types invoice details
  into FEAT-006 by hand if they want them structured (customer's choice, C7).

## 11. Outstanding tasks

1. Product Owner's handover instruction; then an inventory ID (proposed
   RES-0xx) and a build-plan entry.
2. ADR for object storage and scanning as platform components.
3. Contract, migration, adapter, scanner, endpoints, UI (paste first),
   threat-model row, security tests.

## 12. Developer handover checklist

- [ ] ADR for storage and scanning in the same PR
- [ ] Paste from clipboard works on desktop; *Paste from clipboard* button; view inside the panel, no overlay
- [ ] Content sniffing, not extension; allowlist: JPEG, PNG, WebP, HEIC/HEIF, PDF
- [ ] Limits enforced, configurable, stated on refusal
- [ ] Scan before availability; rejected files deleted and audited
- [ ] Signed URLs, short-lived, issued only after the scope check
- [ ] Tenant path in the storage key; RLS on the table; 404 out of scope
- [ ] EXIF stripped by default
- [ ] Soft delete + purge job; retention per D5
- [ ] Audit: uploaded, viewed, deleted, rejected
- [ ] No OCR, extraction or field suggestion anywhere
- [ ] Threat-model row added
- [ ] Desktop, 390 px, camera path

## 13. Changes since version 1

Clipboard paste confirmed as the preferred entry point; formats, view/delete,
indicator and authorised-only access confirmed; OCR explicitly excluded;
table-level attachments no longer requested and removed; deletion-permission
and kitchen-view questions folded into P8 and FEAT-004 O1. Status
Draft → Approved.

## 14. Changes since version 2

Paste button, drop zone / picker and pasted-file naming specified; viewing inside
the panel. Demonstrated in the Netlify demo build (prototype, no storage, no
scanning); production implementation not started.

## 15. Changes since version 2.1 (editorial)

Build-block references corrected against `docs/implementation/BUILD-PLAN.md`
(reservation B13/B15 instead of B07; B07 for audit only; UI B17). No requirement, proposal or acceptance criterion changed.
