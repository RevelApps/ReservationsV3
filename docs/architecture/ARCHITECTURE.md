# Architecture

Version 2.0 (2026-11-11). Guestit Reservations is a **standalone application**:
its own backend, database, frontend and sign-in. Decisions behind this page:
`../../GUESTIT-IMPLEMENTATION-MASTER.md` (T1–T17), ADRs 0013–0016.

## Principles

1. **The server decides.** Client-side availability is indicative; every
   capacity rule is re-checked server-side inside one transaction
   (PRODUCT-DECISIONS §8, `CONCURRENCY-AND-TIME.md`). A slot shown to two
   people is not a promise to either.
2. **One domain layer, several clients.** Reservation rules live in one place
   in the NestJS backend; the public booking pages, the staff workspace, the
   HQ screens and the Guestit Admin console all use the same REST API.
3. **Modular monolith plus workers.** One deployable API with strictly
   separated NestJS modules, so a reservation, its capacity claim and its audit
   event commit together. Background work runs in separate worker processes
   from the same codebase (T6).
4. **Tenant scoping is structural**, not improvised per query
   (`../multistore/MULTI-TENANT-ARCHITECTURE.md`, ADR 0002).
5. **External systems stay outside.** The third-party .NET restaurant system
   and POS systems are reached only through inbound adapters; nothing is
   written back to them (ADR 0015).
6. **Backend before screens that depend on it.** Claude Code builds both; an
   API must be correct before a screen relies on it. The frontend shell with
   sign-in and both languages is built in phase 1 (block B16).

## Overview

```mermaid
flowchart LR
  subgraph Clients["Web app (React + Vite, Dutch/English)"]
    W[Public booking pages<br/>reserve.guestit.com/book/slug]
    A[Staff workspace<br/>desktop, tablet, phone]
    H[HQ / group screens]
    G[Guestit Admin console]
  end
  subgraph API["NestJS API"]
    MW[Auth, CSRF, tenant context,<br/>validation, rate limits]
    MOD[Domain modules]
  end
  subgraph Worker["NestJS workers (pg-boss)"]
    J[Reminders, check-out,<br/>notifications, imports,<br/>sync, file scanning, clean-up]
  end
  DB[(Managed PostgreSQL, EU<br/>data, sessions, audit, jobs)]
  S3[(Private EU object storage<br/>quarantine + clean)]
  EXT[[Third-party .NET<br/>restaurant API]]
  POS[[POS systems]]
  MSG[[Email and SMS providers]]
  W --> MW
  A --> MW
  H --> MW
  G --> MW
  MW --> MOD --> DB
  J --> DB
  MOD --> S3
  J --> S3
  EXT -->|read only| J
  POS -->|walk-in events, read only| MW
  J --> MSG
  MSG -->|delivery webhooks| MW
```

## Backend modules (bounded contexts)

One NestJS module per bounded context; the last column names the code folders
the build plan uses. Background jobs live in `apps/worker/src/jobs/<job>/`.
Since block B07 the code api and worker both run — database types and tenant
context, the job catalogue with transactional enqueue and runtime, link
minting, email delivery, audit maintenance — lives in `packages/backend`
(`@guestit/backend`); the worker composes the handlers (register DR-49).
The time model (the one local↔UTC conversion, ADR 0016) is there too, in
`packages/backend/src/time/`, so the API and the worker share it (block B09;
register DR-55).

| Module | Responsible for | Must not | Code folders (`apps/api/src/modules/…`) |
|---|---|---|---|
| Identity | users, password credentials, sessions, personal PINs, trusted devices, step-up | know reservation business rules | `identity`, `authorization` |
| Tenancy | organisations (groups), locations, memberships, configuration inheritance | mutate reservations | `tenancy`, `hq` |
| Onboarding | Guestit Admin creation, self-registration, trial lifecycle, duplicate detection | bypass Tenancy services | `onboarding`, `admin` |
| Services | week services, channel policy, exceptions, business date, time model (ADR 0016) | count capacity | `services`, `time` |
| Capacity | service, zone and table limits, overbooking margins, holds, overrides | present availability | `capacity` |
| Availability | compute bookable offers and day status (read-only) | write | `availability` |
| Reservations | lifecycle, requests, waitlist, walk-ins, types, invoice details | invent its own capacity rules | `reservations`, `public-booking`, `waitlist`, `reservation-types`, `invoice-details` |
| Tables | zones, tables, combinations, assignment | create reservations | `floor`, `assignments` |
| Guests | profiles, attributes, consent, retention state | reservation rules | `guests` |
| Experiences | Booking Experiences, frozen agreements, caps, reward redemptions | change availability or capacity rules | `experiences` |
| Files | attachment metadata, quarantine and scan state, authorised access | serve a file that is not scanned clean | `files` |
| Notifications | email and SMS intents, templates (NL/EN), delivery events, SMS usage ledger | roll back a reservation on failure | `notifications` |
| Integrations | inbound adapters: external restaurant data, POS walk-ins, Google link status | write to external systems | `integrations/external-restaurant`, `integrations/pos`, `integrations/google` |
| Imports | upload, mapping, validation, import jobs | write into domain tables outside the domain services | `import` |
| Audit | immutable events | domain logic | `audit` |
| Reporting | read models and aggregates | write | `reporting` |
| Settings | configuration per location, with HQ inheritance | — | `settings` |
| Constraint Engine | valid table assignments (`FeasibleSet`) | decide preference or scores | `constraints` |
| Table Optimization Engine | best plan within the valid set, suggestions, decision log | violate hard rules or apply a plan without staff confirmation | `optimizer` |
| Prediction Service | duration, demand, no-show, cancellation — with uncertainty | assign tables, block bookings or add bookings | `predictions` |
| AI Interpretation Layer | propose meaning for unknown import data | write, validate or decide | inside `import` |

**Dependency direction:** Reservations → (Services, Capacity, Tables, Guests,
Audit). Availability reads from Services + Capacity + Tables. Nobody reads back
from Reporting. Optimizer → Constraint Engine → (Services, Capacity, Tables);
the optimizer optionally reads from Prediction. Imports → domain services; the
AI Interpretation Layer is a **leaf** (`../ai/AI-MIGRATION-ARCHITECTURE.md`).
Integrations → normalised internal models → domain services; provider fields
never reach domain modules (T8). *Since block B34 (register DR-98):* the external
restaurant adapter — provider port, simulated provider and sync — lives in
`packages/backend/src/integrations/external-restaurant/` so the worker can run
it; `apps/api/src/modules/integrations/external-restaurant/` serves the
console, and a static test keeps every other file away from the provider.
*Since block B35 (register DR-99):* the POS walk-in intake lives in
`apps/api/src/modules/integrations/pos/`; a signed event is mapped to the
normalised walk-in model and processed at once through the assignment
workflow's walk-in service (one reservation write path, one capacity check);
the POS code makes no outgoing call (static test).
*Since block B23 (register DR-101):* the import module lives in
`apps/api/src/modules/import/` (upload, list, analyze request, manual
mapping); the readers (CSV, XLSX, JSON, XML — strict, no DTD, zip-bomb caps),
schema discovery, masking, the AI interpretation port, the deterministic
validation and the worker job `import.analyze` are in
`packages/backend/src/imports/`, shared by the api and the worker. The AI layer
only proposes: its answer is parsed and checked against the allowlist before
anything is stored, and the modules that read files or AI answers cannot reach
the database (a static test guards this). The guest identity keys (one phone
rule) moved to `packages/backend/src/guests/identity-keys.ts`.

*Since block B25 (register DR-103 a; ADR 0019):* the commit and the rollback of an
import are pg-boss jobs processed by the **api** process, because they must
write through the guest and reservation domain services, which live there. The
job catalogue names each job's process (`process: 'api'`); the worker's runtime
skips those jobs and the api's `ImportJobsRunner` registers only them, with a
pg-boss instance in the producer role (no supervision, no schedules) on the
shared jobs connection (`JOBS_CONNECTION`). `API_JOBS=off` turns the consumer
off on an api instance. The import writes nothing itself into domain tables:
`ImportCommitService` calls `ReservationsService.importWithin` /
`voidImported`, the guest service's import methods and
`GuestMergeService.mergeWithin` / `undoWithin`, and keeps only its own
records, `provenance` and the job.

*Since block B24 (register DR-102):* the dry run runs in the worker job
`import.dry-run` (`packages/backend/src/imports/`: `rows.ts` reads every row
with the mapping, `plan.ts` plans a row from its facts and a person's
decisions, `dry-run.ts` gathers the facts and stores the plans). So that the
api and the worker use one implementation, the guest matching rules moved to
`packages/backend/src/guests/matching.ts` (the api's `guest-matcher.ts`
delegates to it) and the service rules and records to
`packages/backend/src/services/` (the api keeps named re-exports). The import
API's decisions re-plan rows with the same `planRow`, so the preview is always
the count of the stored plans.

*Since block B36 (register DR-100):* the messaging providers' webhook lives in
`apps/api/src/modules/notifications/messaging/` (signature, webhook service,
SMS usage report); it updates only a message's delivery status, the SMS usage
ledger and, for a STOP reply, the guest's SMS consent — never a reservation.
The SMS transport, the built-in SMS texts and the ledger rules are in
`packages/backend/src/notifications/`, shared by the api and the worker.

## The write path (critical)

```mermaid
sequenceDiagram
  participant C as Client
  participant API
  participant R as Reservations
  participant S as Services
  participant K as Capacity
  participant DB
  C->>API: POST /reservations (requestId, Idempotency-Key)
  API->>API: session, CSRF, permission, tenant scope, Zod validation
  API->>R: create(command)
  R->>DB: BEGIN
  R->>S: determine operational service (UTC instant → business date + service)
  R->>K: check hold or capacity: table, zone, service limit, margin
  K->>DB: SELECT ... FOR UPDATE (location + business date + service)
  R->>DB: INSERT reservation + claim + audit event + notification job
  R->>DB: COMMIT
  R-->>API: reservation
  API-->>C: 201 (or 409 CAPACITY_CHANGED)
```

The notification job is enqueued in the same transaction (pg-boss), so a
committed reservation always gets its confirmation attempt, and a failed send
never undoes the reservation (decision B18).

## Frontend

- **Stack:** React + TypeScript, Vite; server state through **TanStack Query**;
  UI state local; no global store for server data (decided, T1–T4).
- **Structure:** folders per domain (`features/reservations`,
  `features/tables`, …), shared `ui/` and `lib/`, all visible text in locale
  files.
- **Routing:** location-scoped routes (`/l/:locationId/...`), HQ routes
  (`/org/...`), Guestit Admin (`/admin/...`) and the public booking pages
  (`/book/:slug`, served at `reserve.guestit.com`, decision B17; block B37).
- **API client:** generated from the shared Zod contracts
  (`packages/contracts`), automatic `Idempotency-Key` on mutations, CSRF token
  on every state-changing request, uniform error handling. Since block B16:
  `apps/web/src/lib/api/` calls the API under `/api` on the web app's own
  origin (dev and preview proxy, production reverse proxy; register DR-51);
  answers are parsed with the contract's Zod schemas; `401 UNAUTHENTICATED`
  ends the session in the browser and `409` on a change shows a message and
  refetches.
- **Auth state:** opaque session cookie (HttpOnly); the client knows only
  "signed in or not" plus profile, permissions and active location from
  `GET /me`.
- **Caching:** availability cached for seconds and always invalidated after a
  mutation; configuration longer.
- **Validation:** the same Zod schemas as the server, as help for the user —
  never as security.
- **Errors:** `422` shows field errors; `409` shows a clear message, refetches
  availability and offers alternatives.
- **Optimistic updates:** only for harmless, non-capacity actions (note,
  attribute, visit status). **Never** for create, move, assign table or cancel.
- **States:** every screen has loading, empty and error states.
- **Accessibility:** keyboard operation, focus restoration, `aria-*` on
  switches and day cells, as proven in the prototype.
- **Responsive:** desktop, tablet (landscape, touch) and phone; the host stand
  usually runs on an iPad.
- **Performance:** virtualise long lists, compute availability per month, avoid
  full re-renders.

## Localization

Dutch and English across the whole product from the first frontend block
(decisions B7, T17):

- translation keys only — no visible string in code; pluralisation;
  locale-aware date, time and currency formatting; translated validation
  messages;
- **Dutch is the default** for restaurant-facing screens, English selectable
  per user; switching language never loses unsaved form input; since block
  B16 the user's choice is stored (`PUT /auth/locale`) and applies after
  sign-in, and before sign-in the browser keeps the last choice (DR-51); a
  test fails when a key the code uses is missing in either language
  (`apps/web/src/lib/i18n/used-keys.test.ts`);
- public booking pages follow the guest's choice, then the browser language;
- emails and SMS go out in the guest's preferred language, stored on the guest
  and on the reservation; templates exist in both languages;
- API error **codes** stay stable English identifiers; messages are
  translated in the client.

## Deployment topology

Three independently deployable artefacts built as Docker images: **web**
(static files behind a web server), **api** (NestJS HTTP) and **worker**
(NestJS pg-boss consumers). They run on self-managed VPS or dedicated servers;
the database is managed PostgreSQL; files sit in private S3-compatible
storage; all in the EU, with staging separated from production (decisions B20, T14).
Details: `../operations/DEPLOYMENT-AND-OPERATIONS.md`.

## Key architecture decisions (short)

| Decision | Why | Record |
|---|---|---|
| Standalone application with its own identity | independent release cycle and data ownership; the .NET system is a third party | ADR 0013 |
| NestJS modular monolith plus pg-boss workers | transactions across modules; durable jobs without extra infrastructure | ADR 0014 |
| PostgreSQL with Kysely; dbmate the only migration tool | relational integrity, exclusion constraints, row-level security; plain SQL migrations | ADR 0014 |
| Schema-first Zod contracts with generated OpenAPI | one source for validation, documentation and the typed client | ADR 0014 |
| Inbound-only integration adapters | nothing in Guestit depends on writing to systems it does not control | ADR 0015 |
| UTC instants plus local business date and IANA zone | unambiguous storage; correct service days; explicit DST handling | ADR 0016 (amends 0007) |
| Capacity as its own module | three concepts that must stay separate (PRODUCT-DECISIONS §4) | — |
| Audit as its own module, append-only | changes must be provable | — |
| Import via jobs with dry run | an import never touches production data uncontrolled | ADR 0006 |
| Frontend in the same repository | one pull request carries API and UI together | ADR 0014 |

## Failure modes and fallback

The reservation system keeps working when any optional component is down.

| Component down | What stops | What keeps working | Fallback |
|---|---|---|---|
| AI Interpretation Layer | automatic import mapping | all reservation functions | manual mapping (IMPORT-002) |
| Prediction Service | predicted duration and demand | booking, planning, assigning | historical baselines, then default duration |
| Table Optimization Engine | suggestions | booking, manual assignment | first-fitting table |
| Constraint Engine | table assignment | reading, cancelling | **none**: refuse rather than assign an invalid table |
| Email or SMS provider | sending | reservations; messages queue and retry | retries with backoff; failures visible to staff |
| Malware scanner | releasing new attachments | everything else | **none**: files stay in quarantine (fail closed) |
| Third-party .NET API | refreshing restaurant data, products, revenue | everything; last imported copy used | retry; sync status shown to Guestit Admin |
| POS | importing walk-ins | everything; staff register walk-ins by hand | retry and replay by event id |
| Availability cache | speed | correctness (the server always computes) | direct computation |

Time limits: the optimizer runs synchronously with a hard deadline; exceeding it
triggers the fallback. AI calls sit outside the booking critical path
(`../ai/AI-GOVERNANCE.md`).
