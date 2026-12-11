# FEAT-025 — Handover specification

**Feature ID:** FEAT-025 — Universal AI-powered data import
**Version:** 1.0 (2026-12-10)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-10 |
| Handover status | Handed over 2026-12-10 (product owner in chat: "proceed with the complete implementation") |
| Implementation status | built on `feature/FEAT-025-ai-data-import`, parts 1–8, 2026-12-11; not merged — see `../../ai/AI-DATA-IMPORT-IMPLEMENTATION.md` |
| Builds on | blocks B23, B24, B25 (`../../ai/AI-MIGRATION-ARCHITECTURE.md`, `../../ai/IMPORT-PIPELINE.md`) |
| Register | DR-164 (with DR-23, DR-24, DR-101, DR-102, DR-103) |
| ADR | 0020 — Anthropic Claude as the import AI provider |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Import job, source, mapping versions, dry run, commit, rollback, report | EXISTING | B23–B25; reused for every new format |
| 2 | Masking of personal identifiers before an AI call (B12) | EXISTING | structured files; unchanged |
| 3 | AI provider port with strict validation of the answer | EXISTING | `imports/ai.ts`, `mapping.ts` |
| 4 | Anthropic Claude provider (official SDK), model and token limits by configuration, retries with backoff, refusal handling | NEW | ADR 0020; DR-164 a |
| 5 | Token and estimated-cost record per AI call | NEW | migration `import_ai_call` |
| 6 | Production gate: Claude stays off in production until DR-23 is verified | NEW | `AI_PROVIDER_VERIFIED` |
| 7 | Source recognition (platform, confidence, evidence, ambiguities, categories) | NEW | part of the mapping answer |
| 8 | Import batch: several files, sheets, tables or ZIP entries in one upload | NEW | migration `import_batch`; built in part 4 (`group`, `batchId`; ZIP entries filtered: folders, hidden files, resource forks, climbing paths; nested archives reported, never opened) |
| 9 | Relations between files of one batch (guest reference) | NEW | built in part 4: the dry run adds the guest's details from another file of the batch by guest number (`batch-link.ts`); nothing is overwritten |
| 10 | Readers: TSV, TXT, XLS, ODS (SheetJS), all XLSX sheets, HTML and DOCX tables, SQL `INSERT` data | NEW | DR-164 c, e; built in part 4 (`formats.ts`), also PostgreSQL `COPY` data and PDF text tables read locally; synthetic fixtures only |
| 11 | Document extraction by Claude: PDF, scans, images, unstructured text, with page references | NEW | per-import confirmation; DR-164 b; built in part 4 (`awaiting_consent`, `POST /extract`, `extraction.ts`; the answer is checked against the allowlist; tokens recorded) |
| 12 | Learning templates by structure fingerprint, versioned, drift detection | NEW | migration `import_template`; built in part 3 (learned on commit, unlearned on rollback, partial match for a changed structure, list and retire) |
| 13 | Template sharing with other restaurants only with the organisation's permission, structure only | NEW | organisation setting; part 3 shares within the organisation only — sharing beyond it waits for the confirmation of DR-164 h |
| 14 | Cancel an analysis or a dry run | NEW | status `cancelled`; built in part 4 (`POST /cancel`) |
| 15 | Capacity overbooking shown in the preview | MODIFIED | DR-164 d; DR-103 c unchanged; built in part 5 (`GET /imports/:id/overbooking`, service limits with the capacity module's own rule) |
| 16 | Import screens: multi-file upload, stages, source card, results, consent, history with tokens and cost | MODIFIED | `ImportPanel.tsx` and `features/import/`; built in part 6 (`Wizard.tsx`: drop zone for several files, stages, batch parts, consent card, cancel, findings, overbooking, AI cost; texts in all four languages) |
| 17 | Guestit Admin: templates, AI usage and cost, failed imports, AI import switch | NEW | admin console; built in part 7 (`/admin/imports`: migration `platform_setting` and three SECURITY DEFINER reads; `import.execute` on a Guestit role; the switch needs step-up, is version-checked and audited, and the worker reads it before every analysis) |
| 18 | Duplicate handling, identity resolution, table-clash choice | EXISTING | B24 |
| 19 | No guest messages, reminders, payments or rewards on import | UNCHANGED | DR-103 b |
| 20 | Allergy and dietary data permission | UNCHANGED | DR-102 |
| 21 | Old binary Word `.doc` | REFUSED | advice to save as `.docx`; DR-164 c |
| 22 | Importing restaurant configuration (tables, zones, hours, types) | DEFERRED | reported as found but not imported; DR-164 g; built in part 5 (`categories.found` / `notImported` from the columns, the part name and the AI recognition) |

## 2. External dependencies

- DR-23: Anthropic's EU processing, zero data retention and processor
  agreement must be verified before `AI_PROVIDER_VERIFIED=true` in production.
- DR-24: real export files from at least two platforms, to accept the feature
  against real data and to seed verified templates.
- An Anthropic API key for staging.
