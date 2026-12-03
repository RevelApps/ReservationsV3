# GUESTIT — Implementation Master Specification

**Status:** Planning decisions B1–B22 and T1–T17 confirmed (39/39). **Version 1.1** (2026-11-11): four product-owner clarifications applied; see §0.  
**Audience:** Product owner, engineering team, Claude Code.  
**Purpose:** Authoritative implementation brief for Guestit Reservations.  
**Important:** An approved planning decision does **not** mean every provider, endpoint, schema, workflow or UI detail has been verified. See the decision register. Do not invent missing requirements.

**Naming:** in this file B1–B22 are *business decisions* and T1–T17 *technical decisions*. Build blocks are written with two digits and the word "block" (block B01–B37, `docs/implementation/BUILD-PLAN.md`). The live register is `docs/decisions/DECISION-REGISTER.md`.

## 0. Change log

**2026-12-03 amendment — handover-003 (CHG-001 to CHG-006, register § 3):** the product name is Guestit Book (technical keys keep `reservations`); **four languages** — Dutch, English, German, French — and the guest chooses (B7, B18, T17 below; FEAT-019); the public booking domain is `book.guestit.nl` (B17; was `reserve.guestit.com`); Google starts with level 1, the reservation link, then the partner application (B17, FEAT-009); the phone version offers Today, Bookings, Messages and Reports (FEAT-017); tablets show the desktop layout (FEAT-018).

**2026-11-23 amendment — DR-119, FEAT-012:** the owner explicitly replaces B1's
password-only normal login/signup with email proof in Guestit Book. A remembered
email session lasts seven days absolute; without opt-in it uses session cookies
with a twelve-hour server maximum. Legacy password/PIN routes retain their
existing lifetimes. Sensitive actions retain fresh-proof and CSRF requirements.
This amendment takes precedence over conflicting B1/B2 text below; feature
implementation remains pending independent security review before merge.

**Version 1.1 — 2026-11-11.** The product owner answered four questions about places where version 1.0 contradicted the approved specifications. Applied:

| # | Topic | Version 1.0 said | Version 1.1 (product owner, 2026-11-11) |
|---|---|---|---|
| 1 | Documentation (T16) | this file is the single document for Claude Code | this file is the **authoritative decision record on top** of a full documentation package (docs, build plan, feature specifications, website, handover files), which is updated to match it |
| 2 | POS scope (B16) | POS → Guestit read-only | unchanged for V1 (walk-ins in, nothing written to the POS); in addition, the **POS-facing API of FEAT-008** (POS reads reservations and applies rewards through Guestit) is explicitly **post-launch**, until the POS supplier commits to building its side |
| 3 | Reservation email (B13) | "Staff can manually enter a guest name for reservation email" | the **reservation type's name** (no colour) appears in the confirmation email and on the guest's manage page; guest names work as before |
| 4 | Large groups (B14) | "no special large-group workflow in V1" | the approved large-party **booking request (RES-014) stays**; large-group requests only receive **no Booking Experience offers** |

Also corrected, as consequences of the four answers and of the source review: "loyalty" in version 1.0 means the **rewards of Booking Experiences (FEAT-007)** with their redemption history — FEAT-007 states explicitly that it is not a loyalty or points system, so there are no loyalty accounts in V1 (register DR-20); DR-10 and DR-15 were checked against the source documents (§12). Interpretations that still need confirmation are listed in the register as DR-16 to DR-21.

## 1. Product vision and system boundaries

Guestit is a multi-tenant restaurant reservation and guest-management platform with public booking experiences, restaurant staff interfaces, cross-location/group administration, reservations and capacity management, optional Booking Experience rewards, notification delivery, reporting, external restaurant-data imports and POS integrations.

### Ownership boundaries

- **Guestit is authoritative for:** restaurant-configured hours, services/experiences, tables, zones, capacity, guests, reservations, restaurant staff and staff permissions.
- **External .NET restaurant API → Guestit, one-way:** restaurant reference data, product catalog and revenue; an administrator verifies and links external restaurant records. Provider schema and operations remain unverified.
- **POS → Guestit, read-only:** import POS-originated walk-in events (polling or authenticated webhooks) and create local Guestit walk-in records, without writing to POS. Actual POS support for required event data is unverified. The POS-facing API of FEAT-008 (the POS reading reservations and applying rewards through Guestit) is **post-launch**, until the POS supplier commits; Guestit never builds POS-side functionality.
- **Rewards:** Booking Experience rewards (FEAT-007) are recorded by staff in Guestit, as redemption records. No loyalty accounts or points in V1.
- **Payments:** deposit-capable data architecture in V1; actual online deposit collection, refunds and reconciliation follow after initial launch.

## 2. Non-negotiable implementation principles

1. Preserve tenant and location isolation on every API, query, file, event and background job.
2. The NestJS backend is authoritative for permissions, reservation availability, capacity, bookings and business rules. UI data is advisory, not authorization.
3. Explicit PostgreSQL transactions and concurrency-safe revalidation prevent double bookings. A slot displayed to two users is not a guarantee of booking.
4. Prefer versioned contracts, migrations, reproducible deployment, automated tests and auditability.
5. Use Dutch and English from the first production frontend block; do not perform a separate translation pass on the disposable prototype.
6. External providers are replaceable behind adapters; do not hardcode unverified endpoints, capabilities, costs or policies.
7. Log and monitor failures without leaking secrets or unnecessary personal data.
8. Flag contradictions and external blockers for product-owner approval; do not silently reinterpret approved scope.

## 3. Approved business decisions (B1–B22)

### B1 — Staff authentication
Staff sign in with email/password. Shared restaurant devices support personal PIN-based quick switching between authorized staff accounts.

### B2 — Trusted session duration
Trusted staff sessions expire after **7 days of inactivity**, with an **absolute 30-day maximum**. PIN switching is for routine use; sensitive actions require password or additional step-up verification.

### B3 — Floor Staff permissions
Floor Staff may check in/seat guests and record rewards. They **may not modify or cancel reservations**. Enforce server-side authorization, not only UI hiding.

### B4 — Restaurant onboarding channels
Support a staged hybrid model using shared onboarding logic: (1) Guestit Admin manual creation, (2) restaurant self-registration, (3) import/linking from the external API.

### B5 — Trial and registration lifecycle
Self-registration follows the core system and precedes public marketing. Verified email activates a **30-day trial** automatically. After trial, provide a **7-day grace period**, then read-only access and close public booking until manual paid conversion by Guestit Admin. Detect possible duplicate restaurants and offer appropriate invitation/linking suggestions. See B9 for expired-trial deletion.

### B6 — External restaurant API ownership
One-way imports from the external .NET API for restaurant reference data, product catalog and revenue. Guestit owns operating hours, services, tables, zones, capacity, guests, reservations and staff. Guestit Admin must verify/link external restaurant records. Field mapping, endpoints, authentication and synchronization schedule are **pending provider verification**.

### B7 — Languages
Dutch, English, German and French across Guestit (handover-003, CHG-002), using localization files from the first frontend development block; **the guest chooses** the language. Respect guests' preferred language for emails and reminders. See T17 for defaults and prototype policy.

### B8 — Cross-location guest and HQ experience
Suggest links to other locations in the same restaurant group. Authorized HQ users may create, edit and cancel reservations across group locations with audit logs. **Unresolved:** whether V1 additionally includes unified multi-location availability/search or only location-specific booking reached via group links; see B15 and decision register.

### B9 — Retention and deletion
Retain personal guest data for **60 months**, then anonymize identifying details while preserving non-identifying statistics, subject to lawful exceptions. For expired trials, delete data **90 days after the 7-day grace period**, with advance notice and export opportunity. GDPR/legal review and mandatory tax/invoice retention exceptions remain required.

### B10 — Booking abuse defenses
Adaptive CAPTCHA for suspicious bookings, backend rate limits, duplicate protections and transactional availability. Avoid imposing CAPTCHA on all ordinary bookings by default.

### B11 — Overbooking and table assignment
Restaurant-configurable controlled overbooking margins. Suggested table assignments require staff confirmation; never silently rearrange confirmed table assignments. Ordinary public booking availability and confirmations remain automated.

### B12 — Sensitive data and AI learning
Import allergy/dietary data only with explicit authorization and a lawful basis. Cross-restaurant AI learning from appropriately anonymized data is **opt-in, off by default**. Mask personal identifiers before external AI calls; apply GDPR safeguards.

### B13 — Reservation information, attachments and invoices
The reservation type's name (not its colour) appears in the confirmation email and on the guest's manage page. Reservation types are configured per location. Include a free-text **Occasion** field and display it in relevant reservation views. Authorized staff may upload reservation attachments, subject to **10 MB/file, 10 files/reservation and 2 GB/location**; ensure validation, malware scanning and tenant isolation. HQ invoice visibility follows its reservation access. Remember company invoice details per organization. Exact file types and invoice-specific UI details need implementation definition.

### B14 — Booking Experiences and promotional rules
Experience/campaign limits include **daily caps and campaign-wide caps**. Staff decide whether promotional rewards survive reservation changes, with a warning. **Guestit widget only** for V1; no native Google/TheFork booking flows in V1. Large-group requests receive no Booking Experience offers, and there are no HQ experience templates in V1; the approved large-party booking request (RES-014) remains in V1. Campaigns remain inactive until configured and published. Pending requests count toward capacity; precise hold expiry/release rules need formalization consistent with T11.

### B15 — V1 scope boundaries
V1 includes staff PIN switching and cross-location bookings. Defer recurring reservations, the two-calendar-day overnight grid, automatic replanning following settings changes and named import adapters. Preserve B6/B8 commitments. **Clarify** B8/B15 definition of cross-location booking before building a unified search experience.

### B16 — POS and loyalty
POS integration reads provider data but **does not write to POS**. Import POS-originated walk-ins into Guestit where provider capabilities allow. The POS-facing API of FEAT-008 (reservations and rewards offered to the POS) is post-launch, until the POS supplier commits. Per-person reward quantities follow the current party size and must never fall below the count of already redeemed rewards. Additional POS brands follow later. Require authentication, idempotency and offline/retry handling. T9 resolves the read-only versus walk-in distinction by creating Guestit-local records from incoming POS data, not pushing records to POS.

### B17 — Public URL and Google partner exploration
Public URL: `https://book.guestit.nl/book/restaurant-name` (handover-003, CHG-003; was `reserve.guestit.com`). Google: start with level 1, the reservation link; after it is live, apply to Google for the integration (CHG-004). Proposed public URL slugs, using internationally readable slugs. Start investigating Google booking partner application and requirements during development. **Do not claim** domain ownership, partner acceptance or a working Google integration without verification.

### B18 — Email/SMS policy
Email notifications on by default; optional SMS is controlled per restaurant and **off by default**. Usage-based SMS charges billed manually initially. Templates in Dutch, English, German and French (CHG-002), delivery logs/status and retries. Email/SMS failure never invalidates a committed reservation.

### B19 — Deposit payments
V1 must be deposit-ready in its architecture and data model. Real online deposit collection, refunds and reconciliation are **post-launch**, not initial V1 functionality.

### B20 — Hosting
Self-managed VPS/dedicated application servers plus **managed PostgreSQL**, with EU data residency, staging/production separation, backups, monitoring, documented recovery and secure connectivity.

### B21 — Development quality gates
Run tests, lint and type checks after each development block. Five major human reviews: foundation, reservation engine, guest flow, integrations and prelaunch. Require explicit approval for high-risk/destructive changes. Keep progress, test results and unresolved-issue logs.

### B22 — Precedence and conflicts
Detailed feature proposals are conditionally approved as a package **only insofar as they do not contradict B1–B21**. Approved decisions take precedence over inconsistent proposals. Document unresolved conflicts, assumptions and external dependencies; do not quietly resolve them.

## 4. Approved technical decisions (T1–T17)

### T1 — Backend
NestJS, modular controllers/services and dependency injection, standalone Node.js/TypeScript backend, REST endpoints, PostgreSQL and an isolated external .NET API adapter.

### T2 — Database access and migrations
Kysely type-safe SQL query builder; **dbmate is the sole migration authority**, using versioned SQL. Explicit transactions and concurrency protections for bookings; integration tests for simultaneous bookings.

### T3 — Contracts
Schema-first shared Zod contracts and OpenAPI, typed frontend/backend interfaces, runtime backend validation, documented errors and contract tests. Validation never replaces authorization or business-rule enforcement.

### T4 — Repository structure
npm workspaces monorepo:

```text
apps/
  web/          # React + Vite; public booking and staff UI boundaries to define
  api/          # NestJS HTTP API
packages/
  contracts/    # Shared Zod schemas and OpenAPI definitions
db/             # dbmate SQL migrations and seeds
docs/           # Supporting documentation
```

Separate deployment artifacts for frontend, API and worker; add worker package/application location during repository setup without violating monorepo boundaries.

### T5 — Testing
Vitest unit tests, Supertest API tests, Testcontainers with real PostgreSQL, Playwright end-to-end tests. Mandatory coverage: concurrent/double bookings, authorization, tenant isolation, cancellations/rescheduling, time zones and DST. Enforce via CI and B21 checkpoints.

### T6 — Background jobs
pg-boss backed by PostgreSQL, run in separate NestJS worker processes. Durable scheduled jobs, retries/backoff, idempotency, failed/dead-letter handling and monitoring. Ensure reliable handoff between reservation commits and notification jobs (transactional enqueue/outbox pattern as appropriate).

### T7 — Staff sessions
PostgreSQL-backed server-side sessions, opaque secure cookies, HttpOnly/SameSite, CSRF protection, session rotation, central revocation, hashed PINs, login/PIN rate limiting and audit logs. Seven-day idle and 30-day absolute expiry, with step-up for sensitive operations.

### T8 — External .NET API adapter
Isolated NestJS integration module and normalized internal models; external provider fields must not leak into reservation business modules. One-way import of restaurant references, products and revenue, admin-verified restaurant linking, secure credentials, validation, sync logs, retries and monitoring. Provider endpoints/auth/fields/rate limits/sync cadence **unverified**.

### T9 — POS connection and walk-ins
Hybrid connection model: restaurant owner self-service where provider supports it, Guestit Admin-managed otherwise. Read POS walk-in events or authenticated webhooks, then create local Guestit walk-in records; no POS writes. Require encrypted credentials, provider-specific adapters, tenant mapping, event authentication, idempotency, retry handling, audit logs and monitoring. Provider event/API capability **unverified**.

### T10 — Time model
Store location IANA time zone, restaurant-local business dates and unambiguous UTC reservation instants. Reject nonexistent local DST times; if ambiguous repeated times are offered, require explicit offset/occurrence selection. Test cross-location calendars and DST. Design for future overnight scheduling but do not implement the postponed two-day V1 grid.

### T11 — Availability engine
NestJS is the only authority for bookable offers and capacity rules. Apply consistent availability, table/capacity, holds and controlled overbooking logic across public widget, staff and group workflows. Revalidate in transaction on confirmation, with concurrency protection. Use server-controlled short-lived holds when capacity must be reserved; define expiration, atomic confirmation and automatic release. Never trust client-side slot confirmation.

### T12 — File storage
Private EU S3-compatible object storage, PostgreSQL file metadata, short-lived authorized access. Quarantine uploads and release only after successful malware scanning; fail closed on scan failures. Enforce B13 limits, content validation, tenant isolation, audit logs, retention and recoverability.

### T13 — Observability
Structured JSON logs with correlation IDs; dedicated EU-resident/GDPR-reviewed error monitoring, health checks and alerts. Redact sensitive data. Separate access-controlled audit trails. Monitor reservations, database, pg-boss jobs, notifications and external integrations. Document alert thresholds, incidents, retention limits and periodic monitoring checks.

### T14 — CI/CD and recovery
Docker images and GitHub Actions CI/CD, isolated staging, approved production promotion, independently deployable web/API/worker. Managed PostgreSQL point-in-time recovery **where supported**, daily backups, separate object-storage backup/versioning, regular restore drills and documented recovery targets. Secure secrets, dbmate migrations, automated checks, health checks and rollback plans.

### T15 — Messaging providers
Separate transactional email and SMS providers behind NestJS adapters, selected only after EU/GDPR, pricing and capability review. pg-boss scheduling/retries, authenticated provider delivery webhooks, verified sending domain, consent/opt-out compliance and secure credentials. Email default on; SMS per-restaurant default off. Record provider message IDs, segments and actual billable usage for monthly manual-invoice reports. Notification failure never rolls back reservations.

### T16 — Final documentation
**This file** is the authoritative master document for Claude Code: approved business/technical decisions, architecture, implementation phases, acceptance criteria, tests and the unresolved decision/dependency register. The full v2.0 documentation package (docs, build plan, feature specifications, website, handover files) is updated to match it; where a document conflicts with this file, this file wins and the conflict is logged in the register. Clearly label approved, deferred, pending verification and unresolved requirements. Do not fabricate details.

### T17 — Production localization
Stop standalone English-to-Dutch translation of the existing prototype. Implement production i18n in Dutch, English, German and French (CHG-002) from the first frontend block with translation keys, ICU plurals (DR-138), locale-aware date/time/currency formatting, translated validation, language switching and localized server notifications. **The location's default language** (Dutch unless set) for restaurant-facing UI, the other three selectable (DR-138); public booking respects guest preference/browser language. Do not lose unsaved form state when switching languages.

## 5. Suggested logical architecture

```text
React + Vite web app (Dutch/English)
  ├── Public booking widget/pages
  ├── Restaurant staff workspace
  ├── Group/HQ administration
  └── Guestit Admin administration
          │ REST / shared Zod contracts
          ▼
NestJS API (authentication, authorization, tenant context)
  ├── Restaurants, locations, groups and onboarding
  ├── Staff, roles, PIN sessions and audit
  ├── Guests and consent/privacy
  ├── Reservation lifecycle and availability engine
  ├── Tables, zones, hours, services and experiences
  ├── Booking Experiences and rewards
  ├── Notifications, invoices and reporting
  ├── File metadata and authorized access
  ├── External .NET API adapter (inbound only)
  └── POS adapters (inbound only)
          │ Kysely / dbmate migrations
          ▼
Managed PostgreSQL (EU)
  ├── Core tenant and reservation data
  ├── Server-side sessions
  ├── Audit records
  └── pg-boss jobs

Separate worker containers: scheduled reminders, import/sync,
file scanning orchestration, notifications and cleanup
Private EU S3-compatible storage: quarantine + clean files
EU/GDPR-reviewed messaging and error-monitoring providers
```

The diagram is a **logical design**, not an assertion that every frontend role belongs in one route tree or that every worker needs its own deployment. Confirm detailed boundaries in implementation planning.

## 6. Core domain and database modeling guidance

Design relational entities and migrations incrementally; these are **candidate conceptual domains**, not an approved complete schema:

- Tenants/restaurant groups, restaurants, locations, group membership, location settings and IANA time zones.
- Users, memberships, roles, permissions, staff PIN credentials, trusted devices and sessions.
- Guests, guest identifiers/contact preferences, consent events, privacy retention and anonymization state.
- Tables, zones, table capacity, opening hours, exceptions, services and experience campaigns.
- Reservations, status history, parties, occasions, reservation types, table assignments, pending requests and capacity holds.
- Booking Experience rewards and redemption history (FEAT-007); enforce the B16 redeemed-count floor. No loyalty accounts or points in V1.
- Reservation attachments, scan state, object keys, quotas and access/audit records.
- Notification templates, notification intents/jobs, provider message IDs, delivery events and SMS usage ledger.
- External restaurant links, source snapshots, catalog/revenue imports, sync checkpoints, errors and idempotency keys.
- POS connections, incoming events, provider IDs, walk-in import status and event deduplication.
- Trial state, subscription/manual conversion, billing profiles and company invoice details.
- Operational/audit events and integration health.

**Required modeling rules:**

1. Define foreign keys and tenant/location scoping consistently; avoid cross-tenant joins that bypass authorization.
2. Reservation status transitions, availability holds and capacity consumption must be transactional and testable.
3. Persist UTC instants and location-local business dates with time-zone context; do not use server-local time for restaurant business logic.
4. Preserve external provider IDs and normalized internal identifiers separately.
5. Use idempotency keys and unique constraints for webhook and import replay protection.
6. Avoid storing raw secrets in business tables or logs; use encrypted secret management.
7. Distinguish immutable issued invoices, if applicable, from mutable drafts; invoice-specific schema is not fully specified here.
8. Do not finalize tables, indexes, status enums, retention jobs or migrations without checking the underlying feature requirements and unresolved decisions.

## 7. Required user journeys and business behavior

### 7.1 Restaurant creation and activation
Guestit Admin creates restaurants first. Later enable email-verified self-registration and eventually external API-assisted import/linking through the same core service. Detect duplicates. Trial activation starts on verified email; enforce 30-day trial, seven-day grace, read-only expiration and manual paid conversion. Warn/export before deletion at the approved interval, subject to legal exceptions.

### 7.2 Public booking
Guest selects restaurant, date, party size and an available server-generated offer. Enforce rate limiting, adaptive abuse controls and transactional availability. Create booking atomically, then enqueue localized confirmation/reminder jobs. Public widget is the V1 booking channel; do not assume native Google/TheFork booking integration.

### 7.3 Staff operations
Email/password authentication with PIN switching on trusted shared devices. Staff role permissions are checked on every action. Floor Staff can check in/seat and record rewards, not edit/cancel. Authorized higher roles handle modifications and cancellations according to role policy. Keep audit records for sensitive operations.

### 7.4 Tables and capacity
Restaurant configures zones, tables, hours, exceptions and controlled overbooking margins. Server computes bookable offers; staff confirm suggested table assignments. Never silently reassign confirmed tables. Define pending-request holds and expiration before implementing.

### 7.5 Group/HQ workflows
Authorized HQ users can act across the group's locations with audit logs. Public pages can link guests to sibling locations. **Do not implement unified cross-location availability/search until the B8/B15 scope conflict is explicitly resolved.**

### 7.6 Experiences and rewards
Experience campaigns require explicit configuration/publication and enforce both daily and campaign caps. Staff control reward preservation after booking changes with warnings. Per-person reward quantities cannot fall below the count of already redeemed rewards. Large-party booking requests (RES-014) remain; they receive no experience offers.

### 7.7 Files and invoice context
Authorized staff attach reservation files; quarantine, scan and authorize downloads. HQ invoice access follows reservation access. Store reusable company invoice details per organization. Avoid assuming tax rates, invoice provider, statutory format or payment implementation not confirmed by requirements.

### 7.8 Integrations
External .NET API and POS integrations are isolated adapters with explicit mapping, credentials, tenant linking, sync/event logs, retries and idempotency. Guestit does not push reservations/walk-ins to POS or write reservation data back to the external restaurant API. Provider capabilities must be validated in a sandbox/contract test before enabling production features.

## 8. Security, privacy and operational controls

- **Identity:** password security, hashed PINs, opaque server sessions, CSRF protections, secure cookies, step-up verification and centralized revocation.
- **Authorization:** deny by default, role checks plus tenant/location/group scope on all routes, jobs, downloads and integration events.
- **Personal data:** collect only necessary guest data; preserve preferences and consent, anonymize per B9; special-category dietary/allergy imports need lawful basis and explicit authorization.
- **AI:** anonymized cross-restaurant learning is opt-in off by default; mask personal identifiers before external AI.
- **Files:** private EU storage, quarantine, malware scan, authorized short-lived access, quotas and retention.
- **Secrets:** environment/secret manager, encryption where appropriate, rotation and no secret logging.
- **Observability:** request IDs, structured logs, monitoring/alerts and separate audit trails.
- **Operations:** isolated environments, controlled migrations, approved production releases, tested backups and recovery drills.
- **Legal verification:** GDPR processing agreements, residency, retention exceptions, SMS consent/opt-out, invoicing/tax and third-party provider terms require review.

## 9. API and contract requirements

Use Zod schemas as the source of truth for request/response validation and OpenAPI generation. Define typed contracts for restaurant/location configuration, staff sessions, guest records, reservation availability offers, holds, confirmation, check-in, modification/cancellation, experiences, attachments, notification preferences, external-link verification and POS event ingestion.

Every mutation must define authentication, tenant/location scope, role permission, idempotency behavior, expected error responses, transaction boundaries and audit requirements. Document concurrency conflicts distinctly from validation failures. Do not invent final endpoint paths or request payloads before schema design and review.

## 10. Proposed implementation phases and checkpoints

These phases are an **implementation recommendation**, not additional product decisions. At the end of each phase run lint, types, tests and update the decision/dependency register.

### Phase 0 — Specification validation and dependency triage
- Import this document into the repository and compare it against available original feature proposals and prototype assets.
- Confirm B8/B15 cross-location scope and B14 hold semantics; collect external .NET API and POS provider specifications.
- Create an issue register with owner, priority, status, acceptance criteria and required approvals.
- **Gate:** no unapproved assumptions about blocked features.

### Phase 1 — Foundation (human review #1)
*Build plan v2.0: blocks B01–B07 and B16.*
- npm workspaces; React/Vite web, NestJS API, shared Zod/OpenAPI, dbmate/Kysely, PostgreSQL and CI.
- Tenant/location/group foundations, role model, server sessions and secure staff authentication.
- Dutch/English i18n infrastructure, Docker staging baseline, structured logging and health checks.
- **Acceptance:** clean setup, migration reproducibility, tenant-isolation tests, auth/PIN tests, language switching, CI passing.

### Phase 2 — Reservation engine (human review #2)
*Build plan v2.0: blocks B08–B15.*
- Hours/exceptions, tables/zones/capacity, reservation statuses, UTC/local-time model, offers and transaction-safe booking.
- Holds/expiry, controlled overbooking, staff table assignment confirmation, pending requests and lifecycle audit.
- **Acceptance:** no double booking under simultaneous requests, valid DST behavior, correct capacity across channels, holds expire/release safely, role checks enforced.

### Phase 3 — Guest booking and restaurant workspace (human review #3)
*Build plan v2.0: blocks B17, B18, B22, B37, B29, B27, B28.*
- Public widget and restaurant booking page; staff reservation grid/workflows; guest details and occasions.
- Reservation types, check-in/seating, cancellation/rescheduling policy implementation from confirmed product rules, multilingual notifications.
- Group/HQ authorized actions within approved cross-location scope; trial and self-registration when core is stable.
- **Acceptance:** Playwright booking lifecycle, role/tenant isolation, Dutch/English flows, trial transitions and notification non-blocking behavior.

### Phase 4 — Experiences, rewards, attachments, optimization and reporting
*Build plan v2.0: blocks B19–B21, B30–B33.*
- Campaign publication, daily/campaign caps, reward-change decisions, the redeemed-count floor for rewards.
- Secure file uploads/quarantine/scanning, organization invoice details and authorized HQ visibility.
- Reporting foundation and deposit-ready schema without live deposit processing.
- **Acceptance:** campaign caps enforce correctly, loyalty redemption floor holds, infected/unscanned files never downloadable, file quotas and retention tested.

### Phase 5 — External integrations (human review #4)
*Build plan v2.0: blocks B34–B36, B23–B25.*
- External .NET API adapter and admin-verified restaurant links, normalized catalog/revenue imports.
- POS connection onboarding (hybrid), provider adapters and inbound walk-in creation only where event capabilities are confirmed.
- Provider delivery webhooks, SMS usage reconciliation, integration retries and dashboards.
- **Acceptance:** contract/sandbox tests against verified providers, idempotent replay, no cross-tenant import, no unauthorized POS writes, observable failures.

### Phase 6 — Hardening and launch (human review #5)
*Build plan v2.0: block B26.*
- Security review, GDPR/provider verification, monitoring alert tests, performance/load and concurrency tests.
- Staging-to-production promotion, rollback rehearsal, database/file restore drill, runbooks and incident process.
- **Acceptance:** all critical tests pass, open blockers explicitly approved or deferred, backup restoration demonstrated, launch checklist signed off.

### Post-launch
- Live deposit collection/refunds/reconciliation.
- POS-facing API of FEAT-008 (reservations and rewards offered to the POS), once the POS supplier commits.
- Deferred recurring bookings, overnight two-day grid, automatic replanning, additional named import adapters/POS brands and any separately approved Google/TheFork native integration (FEAT-009 phases 2–3 once Google accepts Guestit as a partner).

## 11. Testing and acceptance matrix

| Area | Minimum required checks |
|---|---|
| Authentication | Password login, PIN switching, idle/absolute expiry, CSRF, step-up, revocation, brute-force limits |
| Authorization | Floor Staff cannot edit/cancel; HQ group boundaries; no cross-tenant read/write |
| Availability | Concurrent last-table booking, hold expiry, pending-request capacity, overbooking margin, reassignment safety |
| Time | Amsterdam spring/fall DST, ambiguous/nonexistent local time, UTC conversion, cross-location calendar |
| Booking lifecycle | Create, check-in, seat, modify/cancel as authorized, audit records, notification failure isolation |
| Campaigns | Daily and overall caps, publication state, reward-retention warning |
| Rewards | Party-size floor relative to redeemed reward count |
| Files | 10 MB/file, 10 files/reservation, 2 GB/location, quarantine, scan fail-closed, download permissions |
| Integrations | Credential handling, tenant linking, mapping, replay/idempotency, retries, malformed event rejection |
| Notifications | Localized templates, retries, provider webhook authenticity, SMS segment usage, booking persists on send failure |
| Trials/privacy | 30-day trial, 7-day grace, read-only state, notice/export, deletion/anonymization/legal exceptions |
| Delivery | CI checks, staging isolation, safe migrations, rollback, PostgreSQL/object restore drills |

## 12. Explicit unresolved decisions and external dependency register

**Rule:** `UNRESOLVED` requires product-owner decision; `PENDING VERIFICATION` requires evidence from the provider/legal/operations; `DEFERRED` is not in initial V1. A suggested mitigation is not approval.

| ID | Status | Issue / dependency | Impact and required action |
|---|---|---|---|
| DR-01 | **UNRESOLVED** | B8/B15: Does cross-location booking mean a unified multi-location availability/search flow or separate location booking linked from a group? | Define exact V1 public UX and API before building unified search. HQ cross-location actions and sibling links remain approved. |
| DR-02 | **PENDING VERIFICATION** | External .NET API endpoints, authentication, schemas, rate limits, sync cadence and source IDs. | Obtain provider documentation/sample payloads and verify one-way import feasibility. |
| DR-03 | **PENDING VERIFICATION** | POS API/webhook support for walk-in events, event identifiers, timestamps and required guest/party/table data. | Validate sandbox integration; if unsupported, block automatic POS-originated walk-in import rather than simulate it. |
| DR-04 | **UNRESOLVED DETAIL** | B14/T11 pending-request hold expiry, release rules and capacity accounting specifics. | Approve hold duration and lifecycle before final engine implementation. |
| DR-05 | **PENDING VERIFICATION** | Google booking partner eligibility/application, domain control and public booking domain. | Confirm ownership, eligibility and approval; do not promise native booking in V1. |
| DR-06 | **PENDING VERIFICATION** | Email/SMS provider choice, EU processing, Dutch delivery, sender restrictions, message-segment billing and pricing. | Review contracts, DPA, test delivery and billing reconciliation. |
| DR-07 | **PENDING VERIFICATION** | Managed PostgreSQL provider PITR capability, EU residency, RPO/RTO, object storage versioning and backup recovery. | Select vendors, document targets and perform restore drill. |
| DR-08 | **PENDING VERIFICATION** | EU object storage, malware scanner and error-monitoring provider residency, terms and subprocessors. | Complete vendor/security review before production data. |
| DR-09 | **PENDING LEGAL REVIEW** | GDPR 60-month retention/anonymization, expired-trial deletion, special-category allergy data and statutory invoice retention exceptions. | Legal review, privacy notices, consent and deletion/anonymization procedures. |
| DR-10 | **SOURCE-REVIEWED** | Complete reservation statuses, service durations, table combinability, role matrix beyond Floor Staff, cancellation/rescheduling rules and exact public/staff UI. | Checked 2026-11-11: specified in the approved v1.0 documents carried into v2.0 — statuses in `docs/database/DATA-MODEL.md`, durations SVC-007, combinations TABLE-003, roles `docs/security/AUTHORIZATION-MATRIX.md`, cancellation RES-004/RES-013, UI in the reference prototype. Gaps found while building are logged per block. |
| DR-11 | **UNRESOLVED DETAIL** | Trial billing/conversion operational process and invoice-specific tax/numbering requirements. | Specify workflows before production billing features; B5 manual conversion remains authoritative. |
| DR-12 | **DEFERRED** | Actual deposit payments, refunds and reconciliation. | Build deposit-ready boundaries only in V1; implement payments after launch. |
| DR-13 | **DEFERRED** | Recurring bookings, overnight two-calendar-day grid, automatic replanning after settings changes, named import adapters, additional POS brands. | Keep future-ready data model where practical; do not implement as V1 deliverables. |
| DR-14 | **DEFERRED** | Native Google/TheFork booking flows, dedicated large-group workflow and HQ campaign templates. | No V1 implementation absent a new approval. |
| DR-15 | **SOURCE-REVIEWED** | Original detailed feature proposals and prototype screens are not reproduced in this decision record. | Checked 2026-11-11: the feature specifications FEAT-002…FEAT-009 and the reference prototype are part of the v2.0 package, each with a v2.0 decision update at the top. Field-by-field detail lives there, not here. |
| DR-16 … DR-21 | see register | Interpretations applied in v2.0 that need confirmation (process details of B21, second factor for Guestit Admin, PIN defaults, FEAT-007 "shown" counting, reward scope, prediction-driven overbooking). | `docs/decisions/DECISION-REGISTER.md`. |

## 13. Claude Code operating instructions

Use this section as the working directive when handing the file to Claude Code.

1. **Read this entire file first.** Treat B1–B22 and T1–T17 as approved. If other project documents conflict, apply B22 precedence and report the conflict. Then follow `CLAUDE.md` (working rules), `DEVELOPMENT-STATUS.md` (where work stands) and `docs/implementation/BUILD-PLAN.md` (blocks B01–B37).
2. **Do not begin with a giant one-shot build.** Start with repository audit, available source/prototype inventory, unresolved dependency triage and a phase-by-phase execution plan.
3. **Before implementing a phase**, identify required inputs, migrations, contracts, role checks, acceptance tests and unresolved blockers. Ask for approval if requirements are missing or high-risk/destructive operations are proposed.
4. **Use the agreed stack:** React/Vite, NestJS, npm workspaces, Zod/OpenAPI, Kysely, dbmate, PostgreSQL, pg-boss, Vitest, Supertest, Testcontainers, Playwright, Docker/GitHub Actions.
5. **Use server-authoritative logic:** availability, capacity, permissions, reservation transitions, idempotency and tenant isolation must be enforced in the API/database, never only the UI.
6. **Protect external boundaries:** normalized adapters, secure credentials, replay-safe imports/webhooks, provider capability checks and no POS write operations.
7. **Keep all visible strings localized** in Dutch and English from the start; Dutch is the restaurant-facing default.
8. **After each development block:** run lint, typechecks and relevant tests; report changes, migrations, test output, remaining risks and next checkpoint.
9. **Respect the five human review gates** and obtain approval before proceeding through critical transitions.
10. **Maintain a live decision register:** each issue must include ID, status, description, impact, owner/decision maker, dependency and resolution evidence. Do not mark an item resolved without approval or verification.
11. **Never claim success without evidence:** show test results, provider contract verification, migration output and staging smoke-test results.
12. **Do not silently expand V1:** deferred features are explicitly excluded until reapproved.

### Suggested first Claude Code prompt

> Read `GUESTIT-IMPLEMENTATION-MASTER.md` fully. Audit the existing repository and any available prototype/feature documents. Produce a concise Phase 0 implementation plan with (a) confirmed requirements, (b) unresolved decisions and external provider blockers, (c) proposed monorepo structure, (d) initial migration and shared-contract plan, (e) tests and acceptance criteria for Phase 1. Do not write production feature code or invent unverified provider endpoints until I approve the plan.

---

**End of master specification.** All 39 planning decisions are recorded; the unresolved register remains intentionally open until each item is approved or verified.
