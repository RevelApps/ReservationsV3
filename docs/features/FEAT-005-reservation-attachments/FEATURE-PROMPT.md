# FEAT-005 — Screenshots and documents on reservations

**Feature ID:** FEAT-005 · **Version:** 2.2 (requirements customer-confirmed 2026-11-05; proposals refined while building the demo — see § 13; build-block references corrected — see § 14)
**Module:** Reservations (RES) · Security · Storage
**Affects build blocks:** B13/B15 (reservation domain and API), B17 (UI), B06 (permissions), B07 (audit events), plus a storage component the baseline does not have
**Specification status:** Approved (v2.0, 2026-11-11; decisions B13, T12); handover: part of handover-002 (prepared); implementation: not started
**Baseline:** handover-001 (`../../handover/handover-001/HANDOVER-SUMMARY.md`)
**Related:** FEAT-004 (the paperclip indicator), FEAT-006 (invoice details — the worked example below ends there)

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Status: approved.** Built in **block B30**.

| Open point | Answer (2026-11-11) |
|---|---|
| O1 guest uploads | **No:** only authorised staff upload (decision B13) |
| O2 limits | **10 MB per file, 10 files per reservation, 2 GB per location** (decision B13) |
| O3 storage | **Private EU S3-compatible object storage** with metadata in PostgreSQL; uploads go to **quarantine** and are released only after a clean malware scan; a scanner failure keeps them there (**fail closed**); short-lived authorised download links; tenant-scoped object keys (decision T12) |

File types: proposal P3 (JPEG, PNG, WebP, HEIC/HEIF, PDF) is the definition decision B13 asks for; confirm it at the start of block B30. Content is validated, never interpreted (P12).

---

## 1. Objective

Let staff attach an image, a screenshot or a document directly to a
reservation — ideally by pasting a screenshot from the clipboard — and view or
delete it from the reservation details, so that original information is kept
without retyping it.

## 2. Business context and the problem being solved

The customer's own example: a guest e-mails to book a table for Friday and
includes the invoice details of *Panningenevents* — Chamber of Commerce (KvK)
number, VAT number, address, e-mail address. The staff member wants to take a
screenshot of that e-mail and store it on the reservation, rather than type it
all over. Today the screenshot stays on the phone or in the mailbox of whoever
received it. The customer wants the original kept, simply; reading or
interpreting its content automatically is explicitly **not** required.

## 3. Existing functionality — what the baseline already has

**EXISTING**:

| Item | Where | Relevance |
|---|---|---|
| File upload for import (CSV, XLSX) | IMPORT-001, B23 | The only file ingestion in the system. Scoped to import jobs; a reference for type detection and size handling, not a reusable store. |
| Permission model | `docs/security/AUTHORIZATION-MATRIX.md` | `reservation.read`, `reservation.modify`, `reservation.cancel` exist. Nothing about files. |
| Privacy and retention | `docs/security/SECURITY-PLAN.md`, decision D5 | Reservations retained 24 months then anonymised (D5 open). Attachments need their own line. |
| Audit log | AUDIT domain | Every mutation is audited. |

**Not in the baseline:** any general file storage, attachment entity, object
store, virus scanning or signed-URL delivery. This feature introduces all of
that, which makes it larger than its request.

## 4. Requirements

### Confirmed — stated by the customer

- **C1.** Add an **image, screenshot or document** as an attachment to a
  reservation.
- **C2.** Support **common image formats and PDF**.
- **C3.** **Preferably** paste a screenshot **directly from the clipboard**.
- **C4.** **View and delete** attachments from the reservation details.
- **C5.** A **visible paperclip indicator** on reservations with attachments
  (delivered by FEAT-004).
- **C6.** **Secure storage; access only for authorised staff.**
- **C7.** Automatic OCR, reading screenshots or filling invoice fields from them
  is **not** a requirement. Keeping the original is the point.
- **C8.** (Acceptance) A screenshot can be attached, stored and viewed later
  without retyping.
- **C9.** (Technical instructions) Tenant isolation, security and file
  permissions respected; existing reservations unaffected.

### Proposed — implementation and UX choices

- **P1. Entity.** `ReservationAttachment`: `id`, `location_id`,
  `reservation_id`, `uploaded_by_user_id`, `original_filename` (for a pasted
  screenshot: generated, e.g. `screenshot-2026-11-05-1412.png`), `mime_type`,
  `size_bytes`, `storage_key`, `sha256`, `created_at`, `deleted_at`. Soft
  delete; the object is purged by a job after the retention window.
- **P2. Storage.** An object store (S3-compatible) outside the database, keyed
  `organisation/location/reservation/attachment-id`; the database holds
  metadata only. Delivery through short-lived signed URLs; never a public path,
  never inlined in HTML.
- **P3. Formats (C2).** Images: JPEG, PNG, WebP, HEIC/HEIF; documents: PDF.
  Nothing executable, no Office formats in this version. Format decided by
  content sniffing, not by extension; a clipboard paste arrives as PNG.
- **P4. Clipboard paste (C3).** With the reservation details open, Ctrl/Cmd+V
  with an image on the clipboard attaches it (text pastes are left alone); the
  *Attachments* section also has a *Paste from clipboard* button (browser
  clipboard permission; falls back to a hint about Ctrl/Cmd+V), a drop zone
  that is also the file picker, and on phones the picker offers the camera.
  A pasted screenshot is named `schermafbeelding-<date>-<time>.png`. Paste is
  first because it is the customer's stated preference.
- **P5. Limits.** 10 MB per file, 10 files per reservation, 2 GB per location —
  configurable per organisation, with these defaults.
- **P6. Scanning.** Every upload is scanned (ClamAV or the platform's
  equivalent) before it becomes downloadable; until then it is shown as
  *pending*. A rejected file is deleted and audited.
- **P7. Images** get a server-generated thumbnail with EXIF stripped; the
  original keeps EXIF only if the customer asks (location data in photos is a
  privacy leak by default).
- **P8. Permissions (C6).** View: `reservation.read`. Upload and delete:
  `reservation.modify`. Deleting another user's upload: `reservation.modify`
  plus a confirmation step; no separate permission in this version.
- **P9. UI (C4).** An *Attachments* section in the reservation details:
  a row per file with a thumbnail (images) or a file badge (PDF), name, size,
  uploader and time; *View* expands the file inside the panel (image, or the
  PDF in the browser's viewer) with *Open in a new tab* — no full-screen
  overlay, no popup; delete asks for confirmation inline. The list-row
  indicator is FEAT-004's paperclip with a count.
- **P10. Retention.** Attachments follow the reservation's retention (D5) and
  are deleted — not anonymised — when the reservation is anonymised; cancelled
  reservations keep attachments until the same horizon.
- **P11. Cross-location.** An attachment belongs to one location; HQ users see
  it through the normal HQ scope rules (D8 governs whether they may delete).
- **P12. No interpretation (C7).** No OCR, no text extraction, no suggestion of
  invoice fields from an image. If the customer later wants that, it is a
  separate feature with its own AI-governance review.

### Open — small, not blocking

- **O1.** Should guests be able to add attachments through the widget or the
  manage link? Not requested; out of scope unless explicitly wanted (it opens
  an unauthenticated upload surface).
- **O2.** Are the P5 limits acceptable, and who may raise them?
- **O3.** Object store per organisation or per location? Affects cost and
  data-residency statements.

## 5. Functional specification

1. Details panel → *Attachments*: paste (keyboard or button), picker,
   drag-and-drop, camera; progress; *pending scan* state; thumbnail or document
   row.
2. Tap to view; signed URL expiring in minutes.
3. Delete: confirmation, soft delete, audit; row disappears, object purged
   later.
4. List row: FEAT-004's paperclip with the attachment count.

## 6. Technical requirements and integration

- Contract first: upload (multipart or pre-signed PUT), list, signed-download,
  delete. Idempotent upload on `request_id` + `sha256`.
- Tenant scope: `location_id NOT NULL`, RLS; storage key embeds the tenant
  path; the signed URL is minted only after the scope check. Out of scope
  returns 404.
- Content sniffing and scanning before availability; size enforced before the
  body is read where the transport allows.
- Audit: `attachment.uploaded`, `attachment.viewed` (URL issued),
  `attachment.deleted`, `attachment.rejected`.
- Observability: storage used per location as a metric; scan failures as an
  alert.
- Threat model (`docs/security/THREAT-MODEL.md`) gains a row for user-supplied
  files: malware, decompression bombs, SVG/HTML content-type confusion,
  signed-URL leakage, clipboard content that is not an image.

## 7. Business rules and edge cases

- Duplicate upload of an identical file to the same reservation is accepted
  once (sha256).
- A file over the limit is refused before upload, with the limit stated.
- A paste with no image on the clipboard does nothing and says so briefly.
- Deleting an attachment never deletes the reservation; cancelling a
  reservation never deletes its attachments.
- A pending-scan file cannot be downloaded by anyone.
- If a reservation is moved to another location (HQ flow, if it exists),
  attachments move with it, atomically.

## 8. Implementation instructions

1. O1–O3 do not block the start; the proposals apply unless overruled.
2. Add the object-store adapter and the scanning hook as platform components
   with their own ADR — they will be reused.
3. Contract, migration, storage adapter, scanning, endpoints, UI (paste
   first), in that order.
4. Threat-model row and security tests in the same PR.
5. Do not add OCR, text extraction or field suggestions (C7, P12).

## 9. Acceptance criteria

1. **(customer)** A screenshot can be attached to a reservation, stored, and
   viewed later without retyping anything.
2. **(customer)** Existing reservations keep working correctly.
3. A pasted screenshot, a picked image and a PDF each upload, scan and become
   viewable; a disallowed type is refused by content, not by name.
4. A file over any limit is refused with the limit stated.
5. `reservation.read` can view but not delete; `reservation.modify` can delete
   after confirmation; every action is audited.
6. A signed URL expires; a user from another location gets 404 for the same
   attachment id.
7. Images are delivered with EXIF stripped unless configured otherwise.
8. Soft-deleted attachments vanish from the UI immediately and are purged by
   the retention job.
9. The reservation shows FEAT-004's paperclip with the correct count.
10. Works at desktop width and at 390 px, including paste on desktop and the
    camera path on a phone.

## 10. Testing requirements

Unit: validation, limits, permission checks, filename generation for pastes.
Security: content-type confusion, oversized and malformed files, a known test
signature for the scanner, signed-URL expiry, cross-tenant access. Integration:
paste → scan → view → delete with audit. E2E at both widths.

## 11. Expected final behaviour

The staff member reads the e-mail from Panningenevents, takes a screenshot,
opens Friday's reservation, presses Ctrl+V, and the screenshot is there — for
the colleague who closes the evening, for whoever prepares the invoice later,
and for nobody outside that restaurant.

## 12. Changes since version 1

- Clipboard paste is a confirmed preference (C3), and is the first-class
  entry point.
- Formats confirmed: common image formats and PDF (C2).
- View and delete from the details, paperclip indicator, and
  "authorised staff only" confirmed (C4–C6).
- OCR / automatic reading explicitly not required (C7, P12).
- **Table-level attachments are no longer requested** and are removed from the
  open points.
- The former open points on deletion permission and kitchen views are
  folded into P8 and FEAT-004 O1. Status Draft → Approved.

## 13. Changes since version 2

- P4: the paste button, the combined drop zone / picker and the generated file
  name for pasted screenshots are specified; text pastes are explicitly left
  alone.
- P9: viewing happens inside the panel (no full-screen overlay), in line with
  the product's no-popup rule; deletion confirms inline.
- Demonstrated in the Netlify demo build of 2026-11-05 (prototype only): files
  stay in the browser session there, and scanning (P6) and signed URLs (P2) are
  not simulated. The production implementation status is unchanged.

## 14. Changes since version 2.1 (editorial)

- Build-block references corrected against `docs/implementation/BUILD-PLAN.md`:
  the reservation model is B13/B15; B07 is the audit foundation and is kept
  only for the attachment audit events; the screens are B17.
- No requirement, proposal, open point or acceptance criterion changed.
