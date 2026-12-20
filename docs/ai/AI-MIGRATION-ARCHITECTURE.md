# AI Migration Engine

An extension of the import described in `IMPORT-PIPELINE.md`. That document
describes the deterministic import pipeline; this one describes the **AI
interpretation layer** in front of it and the rules it obeys.

**Goal:** a restaurant exports data from almost any other reservation system,
uploads it, and Guestit works out by itself where that data belongs in the
domain model. The user does not map columns by hand; they only judge what is
unclear.

## 1. The hard rule

> **An AI model never gets write access to the database.** No AI-generated SQL
> against production, not directly and not through a layer that executes the
> query unseen.

| AI may | AI may not |
|---|---|
| read source files and infer schemas | write, change or delete tables or rows |
| **propose** field mappings | apply mappings |
| **propose** entity classifications, relations and duplicates | merge records |
| **propose** normalisations (phone, date, status) | replace validation or business rules |
| give confidence scores | decide what is "good enough"; those are thresholds in configuration |

Everything the AI returns is **untrusted input**: it is validated against a
schema, against the domain model and against the tenant scope before it lands
anywhere (`../security/SECURITY-PLAN.md`, `../security/THREAT-MODEL.md`
T17–T20).

The deterministic **Migration Service** then: validates the mapping, checks
tenant and location scope, applies business rules, guards referential
integrity, processes duplicates, writes inside transactions, enforces
idempotency and audits.

## 2. Pipeline

```mermaid
flowchart TD
  U[Upload file] --> SA[Source analysis<br/>format, encoding, size]
  SA --> SD[Schema discovery<br/>columns, types, sample values]
  SD --> AI[AI semantic mapping<br/>proposal + confidence]
  AI --> VM[Mapping validation<br/>deterministic]
  VM --> N[Normalisation<br/>phone, date, status, timezone]
  N --> ER[Entity resolution<br/>candidates + score]
  ER --> DD[Duplicate detection]
  DD --> RR[Relation reconstruction]
  RR --> DV[Deterministic validation<br/>domain rules]
  DV --> CS[Confidence scoring per record]
  CS --> EX[Exception review<br/>only what needs attention]
  EX --> DR[Dry run]
  DR --> W[Controlled write<br/>Migration Service]
  W --> PV[Post-import verification]
  PV --> AU[Audit and provenance]
```

Steps up to and including **dry run** touch no production data. The AI appears
only in "AI semantic mapping" and, optionally, as an extra signal in entity
resolution; every step after that is deterministic.

## 3. Sources

The core is **system-agnostic**: CSV, XLS/XLSX, JSON, XML, and later API
imports. A source always produces the same intermediate format:

```
SourceDocument { sourceType, encoding, sheets[], recordCount }
SourceSchema   { columns[{ name, inferredType, samples[], nullRatio, uniqueRatio }],
                 relationsHint[] }
```

Adapters for known platforms (IMPORT-010, AIMIG-014) are a thin layer mapping
a known export straight onto the canonical schema, skipping the AI step. They
are optional and change nothing about the core.

## 4. AI semantic mapping

**Input to the model:** column names, inferred types, anonymised sample values
(at most N per column, PII masked), plus the canonical target schema from
`IMPORT-PIPELINE.md` §Canonical import schema.

**Output (strict schema, otherwise rejected):**

```json
{ "mappings": [
    { "sourceColumn": "Guest", "targetField": "guest.name",
      "confidence": 0.97, "rationale": "column name + values are person names" },
    { "sourceColumn": "Count", "targetField": "reservation.partySize",
      "confidence": 0.91, "rationale": "integers 1–12" } ],
  "unmapped": ["Internal code"],
  "valueMappings": [
    { "sourceColumn": "Status", "sourceValue": "CANCELLED",
      "targetValue": "cancelled", "confidence": 0.99 } ] }
```

**Validation of that output (deterministic, always):**
1. JSON schema and allowed `targetField` values from a fixed allowlist.
2. No duplicate target fields; mandatory fields present or explicitly missing.
3. Type check: a proposed target field must fit the inferred type.
4. Sampling: the mapping is applied to N rows and must validate there; if it
   does not, confidence drops to LOW.
5. Unknown or invented fields → reject, do not apply "best effort".
6. An invalid value mapping (a value outside the allowed values) → drop only
   that value mapping; the value stays unmapped for the person and the rest of
   the proposal stays (register DR-178 i).

## 5. Confidence model

| Level | Threshold (configurable) | Behaviour |
|---|---|---|
| HIGH | ≥ 0.90 and sample validation 100% | automatically prepared for import |
| MEDIUM | 0.60–0.90, or sample with small deviations | proposal, grouped in the review list |
| LOW / CONFLICT | < 0.60, conflicting signals, or a rule violation | human decision required |

The UX is **exception-based**: the user does not see thousands of correct
mappings, but the exceptions — grouped by cause, with an example and one
choice that applies to the whole group. Thresholds live in configuration per
organisation, not in the prompt.

## 6. Entity resolution

Several rows may be the same guest ("John Smith", "J. Smith",
`john@gmail.com`, `+316…`, `00316…`). Approach: **deterministic signals
first, AI only as an extra signal.**

| Signal | Weight | Note |
|---|---|---|
| email (normalised, lowercase) | very high | exact match = HIGH |
| phone normalised to E.164 | very high | `00316…`/`06…` → `+316…` |
| external customer id from the source system | very high | within the same source |
| name (normalised, initials, diacritics) | low alone | never sufficient by itself |
| address | medium | often incomplete |
| reservation pattern (time, table, frequency) | low | supporting |

Rules:
- **Never merge automatically without sufficient confidence.** Only an exact
  match on email or normalised phone gives HIGH.
- Name similarity alone never produces an automatic merge; it becomes MEDIUM
  and goes to review.
- Merges are reversible within the import job (rollback) and recorded per
  merge with signals and score in `provenance`.
- A merge between two existing Guestit guests is a separate, explicit action
  requiring the `guest.merge` permission — an import only proposes it.

## 7. Relation reconstruction

Where possible the importer rebuilds the relations from
`../database/DATA-MODEL.md`: organisation → location → guest → reservation →
visit history, plus table/area, notes, tags, preferences, dietary/allergy
(only with explicit authorisation and a lawful basis, decision B12), source/channel, status, cancellations and no-shows.

- Table or area names are matched against existing zones and tables of the
  **target location**; no match → import the reservation **without** a table,
  with a notice. Never create a table from import data without confirmation.
- Date and time are read in the target location's timezone; the businessDate
  follows the service (`../product/PRODUCT-DECISIONS.md` §5).
- A reservation falling outside the current services is imported and flagged
  with `SERVICE_TIME_CONFLICT` — never silently moved.

## 8. Preview before commit

```
18,432 records read
 6,214 unique guests identified
17,981 reservations importable
   382 possible duplicates handled
    41 conflicts need review
    10 records invalid
 97.8% mapped automatically
```

Plus warnings and consequences: which reservations will land without a table,
which statuses were converted, which guests will be merged, and what happens
on confirm. The same figures appear in the import report.

## 9. Import safety

On top of `IMPORT-PIPELINE.md` §Security:

- **Prompt injection:** file content is data, never instructions. Content goes
  to the model as delimited, quoted values, with a system instruction stating
  explicitly that instructions inside the data are ignored. The output is
  validated afterwards anyway, so a successful injection yields at most a
  rejected mapping.
- **Data minimisation:** the model receives column names, types and **masked**
  sample values (email → `j***@g***.com`, phone → last two digits). Personal identifiers are
  **masked before every external AI call** (decision B12), without exception:
  no setting sends names, email addresses or phone numbers to a provider
  unmasked.
- **Provider retention:** use only providers with zero retention or a
  processor agreement; record which model, which version and which region.
- **File safety:** allowed formats only, size and content checks, formula
  escaping (CSV injection), storage outside the web root, limited lifetime.
- **Authorization:** `import.execute` (location_manager or higher) and always
  within one organisation and location; an import job can never write to
  another tenant.
- **Dietary and allergy data** are special category personal data: import only
  with explicit authorisation per job and a lawful basis (decision B12).

## 10. Safety net for the job

Dry run, import job id, idempotency, duplicate protection, transaction
boundaries, resumability, retry, rollback, provenance, audit trail, validation
report and post-import reconciliation — as in `IMPORT-PIPELINE.md` §Job,
extended with:

- **Resumable:** a job processes in batches; each batch commits separately with
  its processed row numbers, so an aborted job continues where it stopped.
- **Reconciliation:** afterwards the service counts source totals against
  imported records and reports differences.
- **Same file again:** a hash of the source file is kept; offering it again
  produces a warning referencing the previous job, and does not import without
  explicit confirmation.

## 11. Fallback

If the AI layer is unavailable, the import falls back to **manual mapping**
(the flow in `IMPORT-PIPELINE.md`). Migration remains possible; it just takes
more work. AI is never a single point of failure.
