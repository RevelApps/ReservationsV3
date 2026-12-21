# AI data import — implementation (FEAT-027)

Status: **implemented on branch `feature/FEAT-027-ai-data-import`, not merged.**
Written 2026-12-11. Decisions: register DR-178 (a–h), ADR 0021, DR-23, DR-24,
DR-101, DR-103 (`../decisions/DECISION-REGISTER.md`). Feature handover:
`../features/FEAT-027-ai-data-import/FEATURE-HANDOVER.md`. Earlier design:
`AI-MIGRATION-ARCHITECTURE.md`, `IMPORT-PIPELINE.md`, `AI-GOVERNANCE.md`.

"Implemented" here means the code exists on the branch and its tests pass on
the development machine. It is not yet merged, it has not run against a real
Anthropic account (no key yet), and it has not been accepted against real
export files (DR-24).

## 1. Executive summary

FEAT-027 extends the existing import of blocks B23–B25. It does not add a
second pipeline. A restaurant user can now upload almost any export of an
earlier reservation system: CSV, TSV, text, Excel (old and new), OpenDocument,
JSON, XML, HTML, Word tables, SQL dumps, PDF, scans and photos, also several
files at once or in a ZIP. Guestit then:

- reads the file locally and turns every format into the same table;
- recognises the source where it can;
- proposes the column mapping with Anthropic Claude, from a masked structure only;
- remembers approved mappings as templates, so the next import of the same
  structure needs no AI call;
- shows a validated dry run with clashes and capacity overbooking;
- imports only after the person approves.

Documents without a table are read by Claude only after an explicit
confirmation for that import, and only when the provider is verified.

Claude stays **off in production** until DR-23 is verified (EU processing,
zero data retention, processor agreement). Development and tests use a
simulated or mocked provider and synthetic files only. A Guestit
administrator can turn the AI layer off for everyone at runtime.

## 2. Implemented functionality

| Part | Delivered | Commit |
|---|---|---|
| 1 | Decisions recorded: feature prompt and handover, ADR 0021, DR-178 | (docs) |
| 2 | Claude provider (official SDK), structured output, retries, refusal handling, source recognition, token and cost record per call, production gate | `94a396b` |
| 3 | Learning templates: structure fingerprint, versions, partial match, retire, rollback unlearns | `d1d01cd` |
| 4 | File formats, ZIP and multi-part batches, relations between files, document extraction with consent, cancel, 50 MB limit | `93827e1` |
| 5 | Capacity overbooking in the preview (informational), restaurant configuration reported but not imported | `4457046` |
| 6 | Import screens: multi-file drop zone, stages, batch parts, consent card, cancel, findings, overbooking, AI cost | `e2819bb` |
| 7 | Guestit Admin: AI usage and cost, failed imports, template structure, runtime AI kill switch | `13a0e26` |
| 8 | Prompt-injection hardening and tests, this document | (this commit) |

The ten final acceptance criteria of the feature prompt, and where each one is met:

1. **Read the file:** `formats.ts`, `extraction.ts`.
2. **Identify the source:** `source` on the job, an estimate below 0.6 is shown as "not recognised".
3. **Identify the information:** the schema, `categories`, `extraction.unsupported`.
4. **Map automatically:** the AI proposal or a template; HIGH/LOW confidence.
5. **Validate:** the dry run of block B24.
6. **Preview:** the dry run, the exceptions and the overbooking.
7. **Correct:** a manual mapping, value mappings and resolution choices.
8. **Import into the right restaurant:** the commit, scoped to the location (B25).
9. **Report:** `GET /imports/:id/report`.
10. **Remember:** templates.

Criterion 2 can only be fully accepted against real exports (DR-24).

## 3. System architecture

```
browser (Settings → Data → Import; Guestit Admin → AI import)
   │  REST, Zod contracts (packages/contracts)
api (NestJS, apps/api/src/modules/import, …/admin)
   │  upload → object storage (private), import_job rows, pg-boss job in the same transaction
worker (apps/worker, job import.analyze)
   │  packages/backend/src/imports:
   │    formats.ts ─ local readers → one table per part
   │    masking.ts ─ structure + masked samples
   │    templates.ts / template-store.ts ─ fingerprint match
   │    ai.ts (port) → anthropic.ts (Claude) | simulated | off
   │    mapping.ts ─ strict validation of the answer (allowlist)
   │    extraction.ts ─ documents → table (after consent)
   │    ai-switch.ts ─ the platform kill switch
PostgreSQL (RLS per organisation/location; dbmate migrations)
```

Principles kept from the earlier blocks:

- **AI interprets, code writes.** The model's answer is untrusted input. It is parsed strictly, every field is checked against the allowlist, and nothing is written before the person's dry run and commit.
- **Three locks for tenant isolation:** the scope comes from the request, the repositories filter by it, and row-level security enforces it. Templates are scoped to the organisation and every other import table to the location.
- **One path each:** the existing capacity rules, guest matching, table-assignment write path and audit writer are reused.

## 4. Complete import workflow

1. **Upload.** `POST /imports` takes one or more files. The bytes decide the
   format (the declared type is only a label). A ZIP or a multi-sheet workbook
   becomes one job per part inside an `import_batch`. Old `.doc` files are
   refused (`IMPORT_DOC`).
2. **Analyse (worker).** The worker first checks the kill switch, then reads
   the file locally.
   - A table goes through schema discovery and masking, then the mapping: a
     template match (no AI call), a partial template match plus AI for the new
     columns, a full AI proposal, or manual mapping.
   - A document without a table stops at `awaiting_consent`.
3. **Consent (documents).** The user confirms with `POST /imports/:id/extract`.
   This is recorded and audited. The worker then sends the document to Claude
   (only when `AI_IMPORT_DOCUMENTS=true` and, in production, the provider is
   verified). The answer becomes a reviewable table with a `Page` column.
4. **Map.** The person reviews and changes the mapping (`POST /map`). Every
   save is a new mapping version.
5. **Dry run.** `POST /dry-run` validates every row and links the files of a
   batch (guest number). It shows table clashes and guest matches. Capacity
   overbooking is shown too (`GET /overbooking`, informational; DR-103 stays).
6. **Resolve.** The person chooses how to handle duplicates and clashes
   (`POST /resolve`).
7. **Commit.** `POST /commit` imports into the location: no notifications, no
   payments, capacity and pacing bypassed (DR-103). A template is learned on
   commit.
8. **Report and rollback.** `GET /report` gives the report. `POST /rollback`
   undoes the import and retires the template it taught.
9. **Cancel.** `POST /cancel` is possible at any point before the commit.

## 5. Claude API integration

- **Library and model.** `packages/backend/src/imports/anthropic.ts` uses the
  official `@anthropic-ai/sdk`. The default model is `claude-opus-5-5`, with
  adaptive effort `medium`. Both are configurable.
- **Mapping call.** The system prompt marks the content as untrusted data. The
  masked structure is sent as JSON inside `<import_structure>`, with every `<`
  escaped as `<` so the file cannot close the tag. Structured output
  (`json_schema` from the Zod contract) shapes the answer, and the answer is
  still validated by `validateProposal`.
- **Extraction call.** Streaming, larger token limit. PDFs go as document
  blocks, images as image blocks, text inside `<document_part page="n">` with
  the tag name neutralised in the text. The answer holds records with field
  and value pairs and the page they come from. Fields outside the allowlist are
  counted and dropped.
- **Failure handling.**
  - The SDK retries with backoff (`ANTHROPIC_MAX_RETRIES`, default 4) and stops
    at a timeout.
  - A refusal leaves the mapping manual.
  - An answer cut at the token limit, or one that is not valid JSON, is
    rejected.
  - Every call is metered, failed calls included.
- **Prompt caching.** The system prompts carry `cache_control: ephemeral`.
- **Gate.** `AI_PROVIDER=anthropic` refuses to start in production without
  `AI_PROVIDER_VERIFIED=true`. Either `AI_IMPORT_ENABLED=false` or the console
  switch turns the AI layer off.

## 6. Supported file formats and limitations

| Format | How it is read | Notes |
|---|---|---|
| CSV, TSV, delimited text | own reader, delimiter and encoding detection | BOM handled; formulas stay text |
| XLSX | own ZIP + XML reader, every sheet a part | cached value, never the formula; zip-bomb limits |
| XLS, ODS | SheetJS 0.20.3 (official CDN tarball, integrity-checked) | |
| JSON, XML | own readers | XML with DTD/entities refused (`xml_unsafe`) |
| HTML, DOCX | tables only (parse5; DOCX via own ZIP reader) | script content never read |
| SQL dump | own parser: `INSERT … VALUES`, PostgreSQL `COPY` | **never executed**; other statements counted as skipped; expressions reported |
| PDF with a text table | local text positions (unpdf) | |
| PDF without a table, scans, images, free text | Claude, after consent | `AI_IMPORT_DOCUMENTS`; 32 MB PDF limit per request |
| ZIP | entries expanded into a batch | folders, hidden files, resource forks, climbing paths skipped; nested archives reported, never opened |
| `.doc` (old Word) | refused | advice: save as `.docx` or PDF |

Limits:

- 50 MB per file by default (`AI_IMPORT_MAX_FILE_SIZE_MB`, 1–200);
- up to 25 parts per upload;
- 100,000 rows, 200 columns and 10,000 characters per cell.

## 7. Source recognition mechanism

The mapping answer (and the extraction answer) carry `source`: the platform,
a confidence between 0 and 1, the evidence (for example column naming), any
ambiguities and the kinds of data found. Recognition is optional. Below 0.6
the screen says "not recognised", and it always calls the result an estimate.
No compatibility with a named platform is claimed until real exports pass
(DR-24). A template can store the platform once approved.

## 8. Field mapping mechanism

1. Schema discovery infers the type of each column.
2. Masking sends only column names, types and at most five masked samples
   per column.
3. Claude proposes `{sourceColumn, targetField, confidence, rationale}` and
   value mappings for status and language.
4. `validateProposal` rejects the whole answer when any of these holds: an
   answer outside the schema, a field outside the allowlist, an unknown
   column, or the same target twice. An invalid value mapping (a value
   outside the allowed values, or a column that is not mapped to status or
   language) is dropped on its own and counted; that value stays unmapped
   for the person, and only the count is logged (register DR-178 i). On a
   status or language column the source value is held with the mapping
   (`HELD_VALUE`), so the normaliser does not read it as a canonical value;
   the hold survives a save that keeps the column's field, until the person
   maps that value, and is never returned by the API or learned by a
   template (Codex review of `47f3fb14`). The
   rejection `invalid_value_mapping` is no longer produced but stays in the
   contract for older jobs.
   An AI mapping that would flip a canonical value (`Cancelled` → `confirmed`),
   and AI mappings of one source value that disagree (in any order), hold that
   value too; only a person's own mapping is read before the canonical value
   (Codex review of `609fae2b`). Proposals that agree stand when one of them
   is sure enough (Codex review of `8fe13c48`).
5. Each accepted entry is checked on the first 200 rows. HIGH needs a
   confidence of at least 0.90 and a fully valid sample; otherwise it is LOW.
6. The person confirms or changes the mapping. Every save is a mapping version.

Manual mapping always works, also with the AI layer off.

## 9. Self-learning architecture

- **What is learned.** On commit, the approved mapping becomes an
  `import_template` of the organisation. It is keyed by a SHA-256 of the
  sorted, normalised column names and holds column names, target fields and
  the status and language value mappings. It never holds guest data.
- **The next import.** The same structure means no AI call (`ai.outcome:
  template`). A changed structure with at least 60 % overlap reuses the known
  columns and asks only about the new ones.
- **Versions.** A different mapping for the same structure becomes the next
  version and retires the old one. A rollback retires the template its import
  taught, and a person can retire one too.
- **Sharing.** Templates are shared by the organisation's locations and never
  across organisations; sharing beyond the organisation waits for DR-178 h.
  Personal data is never used for learning across restaurants.

## 10. Database schema changes

All changes are dbmate migrations. Each is reversible, and each was applied
up, down and up again on the development database.

| Migration | Change |
|---|---|
| `20270101110000_import_ai_usage` | `import_ai_call` (append-only: purpose, provider, model, tokens, cache tokens, cost in micro-dollars, outcome, inference region); job gains `source_json`, usage |
| `20270101120000_import_templates` | `import_template` (RLS on organisation); mapping entries gain `origin: template` |
| `20270101130000_import_formats_batches` | `import_batch`; job gains batch fields, consent, extraction, cancel; source gains part, notes, extracted ref; new statuses, failures, source types |
| `20270101140000_import_admin` | `platform_setting` (`import.ai_enabled`, unscoped, no tenant data); SECURITY DEFINER reads `app_admin_import_usage`, `app_admin_failed_imports`, `app_admin_import_templates` |

Details: `../database/DATA-MODEL.md` (ImportJob / ImportRecord, ImportAiCall,
ImportTemplate, ImportBatch, PlatformSetting).

## 11. API endpoints

Location-scoped (`/orgs/:o/locations/:l/imports…`, `import.execute`; every
write needs an `Idempotency-Key` and CSRF token and is version-checked and
audited):

| Method and path | Purpose |
|---|---|
| `POST /imports` (`?filename`, `group`, `batchId`) | upload |
| `GET /imports` · `GET /imports/:id` | list, detail (batch, notes, extraction, source, AI usage, categories) |
| `POST /imports/:id/analyze` | queue the analysis |
| `POST /imports/:id/extract` `{version, consent: true}` | allow the AI layer to read a document |
| `POST /imports/:id/cancel` | cancel before commit |
| `POST /imports/:id/map` · `dry-run` · `resolve` · `commit` · `resume` · `rollback` | existing B23–B25 steps |
| `GET /imports/:id/exceptions` · `report` · `overbooking` | review |
| `GET /imports/templates` · `POST /imports/templates/:id/retire` | templates |

Guestit Admin (platform, `import.execute` on a Guestit role):

| Method and path | Purpose |
|---|---|
| `GET /admin/imports/usage?days` | usage and estimated cost per organisation |
| `GET /admin/imports/failed` | the latest 200 failed imports (codes only) |
| `GET /admin/imports/templates` | template structure |
| `GET` · `PUT /admin/imports/settings` | the AI kill switch (PUT: step-up, version, audit) |

Full contract: `../api/API-CONTRACT.md` and the generated
`packages/contracts/openapi/openapi.json`.

## 12. Frontend components

- `apps/web/src/features/settings/ImportPanel.tsx`: upload (several files,
  drag and drop), history with the AI column, and the detail view.
- `apps/web/src/features/import/Wizard.tsx`, with these components:
  - `Stages`
  - `BatchList`
  - `ConsentCard`
  - `CancelButton`
  - `Findings`
  - `Overbooking`
  - `aiCost`
- The existing mapping, dry-run, resolution and commit components of B23–B25.
- `apps/web/src/features/admin/ImportsPage.tsx`: the switch, usage, failed
  imports and templates.
- Texts in nl, en, de and fr (`apps/web/src/lib/i18n/locales/`).

## 13. Background job processing

The `import.analyze` job (pg-boss) is enqueued in the same transaction as the
request. The worker (`apps/worker/src/jobs/job-runner.ts`) calls
`analyzeImport` with the provider from the environment and the documents flag.
The analysis:

- reads the switch;
- reads the stored file;
- runs the readers, masking, template match and AI, or the extraction;
- stores the result in one transaction and records every AI call.

The dry run and commit of B24 and B25 are unchanged; the commit resumes after
a crash. Cancelling sets `cancelled`, and a running analysis does not
overwrite it.

## 14. Security and GDPR considerations

- **Masking (decision B12, unchanged).**
  - Structured files never send a row.
  - Emails, phone numbers and runs of seven or more digits are masked
    anywhere, headers included.
  - Free text becomes a shape token.
  - A final check refuses a request that still holds an email address or
    seven digits.
- **Unstructured documents (DR-178 b).** Original content goes out only after
  the user's per-import consent (who and when are recorded), only with
  `AI_IMPORT_DOCUMENTS=true` and only with a verified provider. Local
  extraction comes first.
- **Prompt injection.**
  - File content is data inside tags it cannot close.
  - The system prompts forbid following instructions.
  - The answer is strictly validated; an answer that obeys an injection is
    rejected as a whole. An injected value mapping is dropped on its own
    (register DR-178 i): nothing of it is used.
  - Invented fields are dropped and counted.
  - Values stay text: CSV output is formula-escaped.
  - SQL is parsed, never executed.
  - Tests: `anthropic.test.ts` (prompt injection), `injection.security.test.ts`
    and the B23 injection tests.
- **Untrusted files.**
  - XML DTDs are refused.
  - ZIP bombs and path climbing are refused.
  - Nested archives are not opened.
  - Script content in HTML is ignored.
  - Stored files are private and never served back.
- **Tenant isolation.** RLS on every import table; out of scope returns 404.
  The admin reads return counts, codes and structure only.
- **Data held.** Templates hold no personal data. `import_ai_call` holds no
  content. Error answers never echo a value from the file.
- **Dietary information.** The dietary permission of DR-102 is unchanged.
- **Provider (DR-23).** EU processing, zero data retention and the processor
  agreement must be verified before `AI_PROVIDER_VERIFIED=true`.

## 15. Environment variables

| Variable | Service | Meaning |
|---|---|---|
| `AI_PROVIDER` | worker | `off` (default) · `simulated` (not in production) · `anthropic` |
| `AI_PROVIDER_VERIFIED` | worker | `true` only after DR-23; required for `anthropic` in production |
| `AI_IMPORT_ENABLED` | worker | `false` turns the AI layer off |
| `AI_IMPORT_DOCUMENTS` | worker | `true` allows document extraction after consent |
| `AI_IMPORT_MAX_FILE_SIZE_MB` | api | 1–200, default 50 |
| `ANTHROPIC_API_KEY` | worker | required for `anthropic` (secret; never in the repository) |
| `ANTHROPIC_MODEL` | worker | default `claude-opus-5-5` |
| `ANTHROPIC_EFFORT` | worker | default `medium` |
| `ANTHROPIC_MAX_TOKENS` · `ANTHROPIC_EXTRACTION_MAX_TOKENS` | worker | output limits (16,000 · 64,000 by default) |
| `ANTHROPIC_MAX_RETRIES` · `ANTHROPIC_TIMEOUT_MS` | worker | 4 · 600,000 by default |
| `ANTHROPIC_INFERENCE_GEO` | worker | inference region, if the account offers one |
| `ANTHROPIC_PRICE_INPUT` · `ANTHROPIC_PRICE_OUTPUT` | worker | price override in US dollars per million tokens |
| `ANTHROPIC_BASE_URL` | worker | optional gateway |

The runtime switch is `platform_setting import.ai_enabled`, changed in the
console. Reference: `../operations/DEPLOYMENT-AND-OPERATIONS.md`.

## 16. Installation and configuration instructions

1. `npm ci`, `docker compose up -d`, `npm run db:up`, `npm run db:types`,
   `npm run contracts:build`.
2. Local development without AI: leave `AI_PROVIDER` unset. Mapping is
   manual and templates still learn.
3. Local development with the simulated provider: `AI_PROVIDER=simulated`.
4. Staging with Claude: `AI_PROVIDER=anthropic` with `ANTHROPIC_API_KEY` from
   the secret store. Add `AI_IMPORT_DOCUMENTS=true` to test document extraction.
5. Production: keep `AI_PROVIDER` off until DR-23 is verified, then set
   `AI_PROVIDER_VERIFIED=true`. Check the price table in `anthropic.ts`
   against Anthropic's current price list.
6. A Guestit platform_admin can turn the AI layer off at any time in Guestit
   Admin → AI import (step-up required).

**Verification procedure on staging** (once a key exists):

1. Upload the synthetic fixtures from
   `packages/backend/src/imports/fixtures/` and check the proposal, the HIGH
   and LOW confidences and the recorded tokens.
2. Upload a scanned PDF, give consent and check the extracted table and its
   page references.
3. Turn the switch off in the console and check that the next analysis makes
   no call.
4. Then repeat steps 1–2 with real exports from at least two platforms
   (DR-24).

## 17. Testing instructions and results

Commands:

- `npm run verify`
- `npm run test:integration`, `test:security`, `test:tenant-isolation`,
  `test:migration`, `test:contract`, `test:concurrency`
- the import e2e: `apps/web/e2e/imports.e2e.ts`

Results on 2026-12-11 (development machine):

| Suite | Result |
|---|---|
| `npm run verify` | green — backend 213, api unit 364, web 592, contracts 66 |
| api integration (whole suite) | 814 passed, 3 skipped; `attachments.storage` not run (needs Docker) |
| import integration | 73 + 3 admin |
| import security | 29 (incl. 4 prompt-injection) |
| import tenant-isolation | 17 |
| migration · contract · concurrency | 3 · 6 · 11 (import suites) |
| capacity integration | 19 |
| import e2e (built app) | 8/8 (part 6) |

All tests use synthetic fixtures and a mocked or simulated provider. No test
calls the real Anthropic API. Every test change is disclosed in
`../../DEVELOPMENT-STATUS.md`.

## 18. Estimated AI processing costs

The cost is recorded per call from the tokens the API reports
(`import_ai_call.cost_micros`), using the price table in `anthropic.ts` or the
`ANTHROPIC_PRICE_*` override. The table holds the prices assumed for each
model and must be checked against Anthropic's price list before production.
The invoice decides.

Rough estimates with the default model (assumed $4 per million input tokens
and $20 per million output tokens). These are **not measured**: no real call
has been made yet.

| Import | Typical tokens | Estimate |
|---|---|---|
| CSV/Excel mapping (masked structure, 20–40 columns) | 3–6k in, 1–3k out | about $0.03–0.08 |
| Same structure again (template) | 0 | $0 |
| Scanned or prose PDF, 10 pages | 20–40k in, 5–15k out | about $0.20–0.50 |

Prompt caching lowers the input cost of repeated calls. The console shows
real usage and cost per organisation once calls exist.

## 19. Known limitations

- Not run against a real Anthropic account. Not accepted against real exports
  (DR-24).
- Restaurant configuration (tables, zones, opening hours, types) is reported,
  not imported (DR-178 g).
- Templates are not shared beyond an organisation (DR-178 h).
- Old `.doc` is refused. Encrypted or password-protected files cannot be read.
- Thresholds (0.90, 60 %) are fixed constants.
- Cost figures are estimates from a price table.
- The import e2e covers the main flow, not every new format, which are covered
  by integration tests.

## 20. Features that could not be implemented and why

| Feature | Why |
|---|---|
| Real Claude calls in production | DR-23 verification and a processor agreement are outside the code; the gate keeps it off |
| Accepted compatibility with named platforms | no real export files yet (DR-24); no claim is made |
| Importing restaurant configuration | needs its own review screens and service paths; DR-178 g to confirm |
| Template sharing across organisations | DR-178 h to confirm |
| Local OCR | decided against (DR-178 c): the OCR text would still need structuring by the model |
| `.doc` reader | the only maintained reader is unmaintained since 2022 (DR-178 c) |

## 21. Future improvement recommendations

1. Run the staging verification procedure (§ 16) with a key, then with real
   exports, and seed verified templates.
2. After DR-178 g: a configuration import with its own review screens.
3. After DR-178 h: opt-in structure-only template sharing.
4. Per-organisation confidence thresholds, and a monthly AI budget with an
   alert in the console.
5. Use the measured token counts to choose a cheaper model for mapping (for
   example Sonnet) if quality holds on an evaluation set built from real
   exports.
6. An e2e test for the consent flow on the built app.

## 22. Complete list of created and modified files

Generated with `git diff --name-status main...HEAD` plus the part 8 commit.
A = added, M = modified.

**Backend (`packages/backend`):**

- A `src/imports/ai-switch.ts`, `anthropic.ts`, `anthropic.test.ts`,
  `batch-link.ts`, `batch-link.test.ts`, `categories.ts`,
  `categories.test.ts`, `document-store.ts`, `extraction.ts`, `formats.ts`,
  `formats.test.ts`, `template-store.ts`, `templates.ts`, `templates.test.ts`
- A `src/imports/fixtures/` (13 synthetic fixtures and their generator `make-fixtures.mjs`)
- M `src/imports/ai.ts`, `analyze.ts`, `dry-run.ts`, `errors.ts`,
  `mapping.ts`, `source.ts`
- M `src/index.ts`, `src/database/db.generated.ts`, `package.json`

**Contracts (`packages/contracts`):**

- A `src/admin/imports.ts`
- M `src/imports/imports.ts`, `src/index.ts`, `src/openapi/registry.ts`,
  `src/contracts.test.ts`, `openapi/openapi.json`, `openapi/schema.d.ts`

**API (`apps/api`):**

- A `src/modules/admin/admin-imports.service.ts`,
  `src/modules/import/import-capacity.service.ts`,
  `src/modules/import/import-templates.service.ts`
- M `src/modules/admin/admin.controller.ts`, `admin.module.ts`,
  `src/modules/constraints/capacity-rules.ts`,
  `src/modules/import/import.controller.ts`, `import.module.ts`,
  `import.service.ts`, `import-commit.service.ts`, `import-upload.guard.ts`,
  `import-static.test.ts`, `src/modules/tenancy/route-scan.test.ts`
- A `test/admin/admin-imports.integration.test.ts`,
  `test/imports/formats.integration.test.ts`,
  `formats.tenant-isolation.test.ts`, `overbooking.integration.test.ts`,
  `templates.integration.test.ts`, `templates.tenant-isolation.test.ts`,
  `injection.security.test.ts`
- M `test/imports/imports-setup.ts`, `imports.integration.test.ts`,
  `test/tenancy/tenancy-schema.integration.test.ts`

**Worker:** M `apps/worker/src/jobs/job-runner.ts`.

**Web (`apps/web`):**

- A `src/features/import/Wizard.tsx`, `wizard.test.tsx`,
  `src/features/admin/ImportsPage.tsx`, `admin-imports.test.tsx`
- M `src/features/settings/ImportPanel.tsx`, `import.test.tsx`,
  `src/features/import/commit.test.tsx`, `dry-run.test.tsx`,
  `src/features/admin/AdminLayout.tsx`, `admin.test.tsx`, `model.ts`,
  `queries.ts`, `src/app/routes.tsx`, `src/lib/api/endpoints.ts`,
  `src/lib/i18n/locales/{nl,en,de,fr}.json`, `src/lib/i18n/used-keys.test.ts`,
  `src/styles/settings.css`, `admin.css`, `e2e/imports.e2e.ts`

**Database:** A `db/migrations/20270101110000_import_ai_usage.sql`,
`20270101120000_import_templates.sql`,
`20270101130000_import_formats_batches.sql`,
`20270101140000_import_admin.sql`.

**Documentation:**

- A `docs/adr/0021-anthropic-import-ai-provider.md`,
  `docs/features/FEAT-027-ai-data-import/FEATURE-PROMPT.md`,
  `FEATURE-HANDOVER.md`, `docs/ai/AI-DATA-IMPORT-IMPLEMENTATION.md`
- M `docs/adr/README.md`, `docs/api/API-CONTRACT.md`,
  `docs/database/DATA-MODEL.md`, `docs/decisions/DECISION-REGISTER.md`,
  `docs/handover/HANDOVER-REGISTER.md`,
  `docs/operations/DEPLOYMENT-AND-OPERATIONS.md`, `DEVELOPMENT-STATUS.md`,
  `index.html` (docs site)

**Other:** M `.env.example`, `package-lock.json`, `scripts/check_tenancy.py`,
`scripts/tests/dependencies.test.mjs`.
