# FEAT-027 — Universal AI-powered data import

Status: specified 2026-12-10 · approved by the product owner on 2026-12-10
(request "Guestit – Universal AI-Powered Data Import Engine" and the six
decisions given in chat the same day). Register DR-178.

## v2.0 decision update (2026-12-10)

Approved by the product owner on 2026-12-10. Register DR-178 applies and
overrides the text below where they differ. In short: Anthropic Claude is the
intended AI provider, built completely but off in production until DR-23 is
verified (a); masking stays for structured files, original content of
unstructured documents only after an explicit per-import confirmation and the
provider's verification (b); new libraries are allowed (c); imported
reservations keep DR-103 — they bypass capacity and pacing, while clashes and
overbooking are shown before the commit (d); SQL dumps are read as data only
(e); no platform compatibility is claimed until real exports pass, DR-24 (f).

## Goal

A restaurant moves its data from any other reservation system, spreadsheet or
document into Guestit without technical knowledge. The system reads the files,
recognises the source when the evidence allows it, finds what the data
contains, maps it onto Guestit's own structure, validates it, shows a complete
preview, lets the user correct it, imports the approved records into the right
location, reports the result and remembers approved structures for the next
import.

This is an **extension of the import built in blocks B23–B25**
(`../../ai/AI-MIGRATION-ARCHITECTURE.md`, `../../ai/IMPORT-PIPELINE.md`), not a
second import: every new format becomes the same intermediate document (a
header and rows) and goes through the same mapping, dry run, commit, rollback
and report. Claude interprets; the backend validates and writes (decision B12,
"AI interprets, code writes").

## Behaviour

1. **Upload.** One or more files at once (drag and drop or a file picker), with
   size and type shown before upload and the location chosen where the user
   may act for several. Supported: CSV, TSV, TXT, XLSX, XLS, ODS, JSON, XML,
   HTML, DOCX, PDF (text and scanned), PNG, JPEG, WebP and SQL dumps, and ZIP
   archives of these. Old binary Word (`.doc`) is refused with the advice to
   save as `.docx` (DR-178 c). Every file is checked for type, size and
   malware; a damaged, encrypted or unreadable file gets a clear message.
2. **One upload is one batch.** Every file, every worksheet, every table in an
   HTML or Word file, every SQL table and every file in a ZIP becomes its own
   import job inside the batch, with its own mapping. A reservations job can
   take its guests' details from a guests job of the same batch through the
   guest reference (relations between files).
3. **Analysis, in the background.** Visible stages: reading, extracting,
   analysing the structure, recognising the source, mapping, validating,
   preparing the preview. The user may leave and come back; a job can be
   cancelled.
4. **Source recognition.** The likely platform (for example Zenchef or
   Guestplan), a confidence, the evidence and the ambiguities — or "unknown".
   Recognition is never required for importing.
5. **Mapping.** For structured files Claude sees only column names, types and
   masked samples (B12), and proposes a mapping with a confidence per column
   and value mappings for statuses and languages; the existing deterministic
   checks validate it. A known structure reuses its approved template without
   calling Claude.
6. **Documents.** PDF text, Word, HTML and plain text are first read locally:
   a table with a header is treated as a structured file (masked). Only
   unstructured content, scans and images are sent to Claude as they are, and
   only after the user confirms it for this import and when the provider is
   verified (DR-178 b). Claude returns records in Guestit's fields with the
   page they came from; the backend validates them like any other row.
7. **Results and review.** Detected source, number of files, guests and
   reservations, other data found, missing information, information that
   cannot be imported and why, possible duplicates and warnings. The user can
   change a mapping, ignore a column, map values, and see example rows as they
   will be imported.
8. **Preview before writing.** Created, updated, skipped, duplicate and
   invalid records, clashes and capacity overbooking (DR-178 d), unmapped
   information, and the totals; the duplicate handling and the table-clash
   choice are chosen here. Nothing is written before the explicit commit.
9. **Import and report.** Live progress; the result with created, updated,
   skipped and failed records, warnings and duration; a downloadable report;
   resume of an interrupted commit; rollback as in block B25.
10. **Learning.** A committed import saves its structure (column names and
    types, never values) with the approved mapping as a template version. A
    later file with the same structure reuses it; a changed structure gets a
    new version and the old one stays. Templates are private to the
    organisation; sharing them with other restaurants needs the organisation's
    permission, and only structure is ever shared.
11. **History.** Per import: who, when, files, detected source, template
    version, status, counts, warnings, model, tokens and estimated cost.
12. **Guestit Admin.** Templates (review, retire), AI usage and estimated cost,
    failed imports, and the switch that turns AI import off for everyone.

## Rules that do not change

- No step before the commit changes guests or reservations (IMPORT-PIPELINE).
- The commit writes only through the guest and reservation services, as a job
  in the api (ADR 0019), idempotent, audited, in batches that resume.
- An import sends no guest messages, plans no reminders, no payments, no
  rewards (DR-103 b).
- Imported reservations follow DR-103 (c): capacity and pacing are not applied
  because they already exist; table clashes follow the per-job choice.
- Allergy and dietary data only with the explicit permission of B24 (DR-102).
- Model output is untrusted input: strict schema, allowlist, domain checks.
- Uploaded content is data, never an instruction; SQL is never executed.
- Tenant isolation: scope from the request, repository filters, RLS.

## Acceptance

The ten final acceptance criteria of the request, verified with synthetic
fixtures and a mocked Claude in the automated tests. Acceptance against real
exports of other platforms stays open under DR-24.
