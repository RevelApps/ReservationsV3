# Decision register — Guestit Reservations (live)

The working list of what is decided, what is still open, and what changed
against the approved v1.0 documents. `GUESTIT-IMPLEMENTATION-MASTER.md` holds
the decisions themselves; this file tracks their application and every open
item. Claude Code updates it with evidence; only the product owner closes an
`UNRESOLVED` item, and only evidence closes a `PENDING VERIFICATION` item.

**Statuses:** `UNRESOLVED` (product-owner decision needed) · `PENDING
VERIFICATION` (evidence from a provider, legal or operations needed) ·
`PENDING INPUT` (information from the product owner needed) · `PENDING
CONFIRMATION` (an interpretation is applied and must be confirmed) ·
`DEFERRED` (not in V1) · `SOURCE-REVIEWED` (checked against the source
documents) · `RESOLVED` (closed, with evidence).

**Naming:** decisions B1–B22 and T1–T17; build blocks always two digits with
the word "block" (block B01–B37).

---

## 1. Approved decisions and where they are applied

All 39 decisions were confirmed by the product owner on 2026-11-11; version
1.1 of the master adds four clarifications (master § 0).

| Decision | In short | Applied in |
|---|---|---|
| B1 | Email and password; personal PIN quick switch on shared devices | `docs/security/AUTHENTICATION.md`, ADR 0013, block B05, block B16 |
| B2 | 7 days idle, 30 days absolute; step-up for sensitive actions | `docs/security/AUTHENTICATION.md`, block B05 |
| B3 | Floor Staff: check in, seat, record rewards; no change or cancel | `docs/security/AUTHORIZATION-MATRIX.md`, blocks B06, B13, B17 |
| B4 | Onboarding: Guestit Admin, then self-registration, then external import | `docs/multistore/MULTI-TENANT-ARCHITECTURE.md`, blocks B04, B27, B28, B34 |
| B5 | 30-day trial, 7-day grace, read-only, manual conversion, duplicate detection | FEAT-002 (v2.0 update), block B28 |
| B6 | One-way import of restaurant data, products and revenue; admin-verified links | `docs/integrations/EXTERNAL-RESTAURANT-DATA.md`, block B34 |
| B7 | Dutch and English everywhere; guest's language for messages | `docs/architecture/ARCHITECTURE.md` § Localization, blocks B16, B22, B37 |
| B8 | Sibling-location links; HQ may create, edit and cancel across locations | `docs/multistore/MULTI-TENANT-ARCHITECTURE.md`, blocks B06, B22, B37 |
| B9 | Guest data 60 months, then anonymised; expired trials deleted 90 days after grace | `docs/database/DATA-MODEL.md` § Retention, blocks B07, B08, B28 |
| B10 | Adaptive captcha, rate limits, duplicate protection | `docs/security/SECURITY-PLAN.md`, blocks B15, B37, B26 |
| B11 | Configurable overbooking margins; suggested tables need staff confirmation | `docs/product/PRODUCT-DECISIONS.md` § 11, blocks B12, B18, B20 |
| B12 | Allergy import only with authorisation; opt-in anonymised learning; masked AI calls | `docs/ai/AI-GOVERNANCE.md`, blocks B21, B23, B24 |
| B13 | Types per location; Occasion field stays; type name in emails; attachment limits; invoice access | FEAT-003, FEAT-005, FEAT-006 (v2.0 updates), blocks B29–B31 |
| B14 | Daily and campaign caps; widget only; requests count toward caps | FEAT-007 (v2.0 update), block B32 |
| B15 | V1 includes PIN switching and cross-location bookings; four items deferred | `docs/implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md` |
| B16 | POS read-only: walk-ins in; POS-facing API post-launch; reward floor | FEAT-008 (v2.0 update), block B35 |
| B17 | `reserve.guestit.com/book/<slug>`; investigate Google partnership | FEAT-009 (v2.0 update), blocks B37, B33 |
| B18 | Email on; SMS per restaurant, off by default; usage billed manually | `docs/product/FEATURE-INVENTORY.md` SYS-001, blocks B22, B36 |
| B19 | Deposit-ready data model; payments post-launch | `docs/database/DATA-MODEL.md`, blocks B13, B22 |
| B20 | Self-managed VPS plus managed PostgreSQL in the EU | `docs/operations/DEPLOYMENT-AND-OPERATIONS.md` |
| B21 | Tests, lint and types per block; five human reviews | `CLAUDE.md`, `docs/engineering/REVIEW-LOOP.md`, build plan § Phases |
| B22 | Feature proposals approved only where they do not contradict B1–B21 | every FEAT document (v2.0 update), this register |
| T1 | NestJS, modular, REST | ADR 0014, `docs/architecture/ARCHITECTURE.md` |
| T2 | Kysely; dbmate is the only migration tool | ADR 0014, `docs/engineering/MIGRATION-STANDARD.md`, block B03 |
| T3 | Schema-first Zod contracts and OpenAPI | `docs/api/API-CONTRACT.md`, block B02 |
| T4 | npm workspaces monorepo with web, api, worker, contracts, db | ADR 0014, block B01 |
| T5 | Vitest, Supertest, Testcontainers, Playwright | `docs/testing/TEST-STRATEGY.md` |
| T6 | pg-boss in separate worker processes; transactional enqueue | ADR 0014, block B07 |
| T7 | Server-side sessions, CSRF, hashed PINs, rate limits | `docs/security/AUTHENTICATION.md`, block B05 |
| T8 | Isolated .NET adapter with normalised models | `docs/integrations/EXTERNAL-RESTAURANT-DATA.md`, ADR 0015, block B34 |
| T9 | Hybrid POS connection; walk-ins only; no POS writes | FEAT-008 (v2.0 update), ADR 0015, block B35 |
| T10 | IANA zone, local business date, UTC instants; reject non-existent times; explicit choice for ambiguous times | ADR 0016, blocks B09, B13, B17 |
| T11 | Server-only availability; short-lived holds; revalidation | `docs/architecture/CONCURRENCY-AND-TIME.md`, blocks B12–B14 |
| T12 | Private EU object storage, quarantine, fail-closed scanning | FEAT-005 (v2.0 update), block B30 |
| T13 | Structured logs, EU error monitoring, alerts, audit trails | `docs/engineering/OBSERVABILITY.md`, block B02 |
| T14 | Docker, GitHub Actions, staging, PITR where supported, restore drills | `docs/operations/DEPLOYMENT-AND-OPERATIONS.md`, blocks B02, B26 |
| T15 | Separate email and SMS adapters; delivery webhooks; SMS usage ledger | blocks B22, B36 |
| T16 | Master on top of a full documentation package | this package |
| T17 | Stop the prototype translation; production Dutch/English from the first frontend block | `prototype/README-EN.md`, block B16 |

---

## 2. Open items

DR-01 to DR-15 come from the master; DR-16 onwards were added while applying
the decisions on 2026-11-11.

| ID | Status | Issue | Impact and required action | Owner | Blocks |
|---|---|---|---|---|---|
| DR-01 | UNRESOLVED | Cross-location booking (B8/B15): a unified multi-location availability and search flow, or separate location booking reached through group links? | Sibling links and HQ cross-location staff actions are approved and built. No unified search until this is decided. | product owner | B22, B37 |
| DR-02 | PENDING VERIFICATION | External .NET API: endpoints, authentication, schemas, rate limits, sync cadence, source ids. | Block B34 is built against a simulated API until documentation and sample payloads arrive; production import stays off. | product owner → provider | B34 |
| DR-03 | PENDING VERIFICATION | POS support for walk-in events: identifiers, timestamps, party, table. | If unsupported, automatic walk-in import stays blocked; it is never simulated in production. | product owner → POS supplier | B35 |
| DR-04 | UNRESOLVED DETAIL | Hold expiry, release rules and capacity accounting for pending requests and holds (B14/T11). | The engine supports holds; durations and release rules must be approved before block B12 closes. | product owner | B12, B13, B14 |
| DR-05 | PENDING VERIFICATION | Google partner eligibility and application; control of `reserve.guestit.com`. | Phase 1 of FEAT-009 needs only the domain; phases 2–3 need Google's acceptance. | product owner | B37, B33 |
| DR-06 | PENDING VERIFICATION | Email and SMS providers: EU processing, delivery in the Netherlands, sender rules, segment billing, prices. | Adapters are built provider-neutral; staging needs a chosen email provider. | product owner | B22, B36 |
| DR-07 | PENDING VERIFICATION | Managed PostgreSQL: point-in-time recovery, EU residency, recovery targets; object-storage versioning. **Applied in block B02 (2026-11-12):** the staging deploy job (`.github/workflows/deploy-staging.yml`) exists and is switched off until the staging environment, registry and secrets exist; the product owner switches it on with the repository variable `STAGING_DEPLOY_ENABLED=true` (acceptance B02-6). | Choose vendors, document targets, run a restore drill before launch. | product owner | B02, B26 |
| DR-08 | PENDING VERIFICATION | Object storage, malware scanner and error monitoring: residency, terms, subprocessors. **Applied in block B02 (2026-11-12, decision DR-34):** api, worker and web report errors through a vendor-neutral `ErrorReporter` port (`packages/observability`); until the vendor is chosen, reports are redacted log records, and a configured `ERROR_MONITORING_DSN` stops start-up because no adapter exists yet. | Vendor and security review before production data. | product owner | B02, B30 |
| DR-09 | PENDING LEGAL REVIEW | 60-month retention and anonymisation, expired-trial deletion, allergy data, statutory invoice retention. | Legal review, privacy notices, consent texts, deletion procedures. | product owner → legal | B07, B28, B26 |
| DR-10 | SOURCE-REVIEWED | Reservation statuses, durations, combinations, role matrix, cancellation rules, UI. | Specified in the v1.0 documents carried into v2.0 (master § 12). New gaps are logged here per block. | Claude Code | all |
| DR-11 | UNRESOLVED DETAIL | Operational process for trial conversion; invoice tax and numbering. | Manual conversion by Guestit Admin stands (B5); no billing features until specified. | product owner | B28 |
| DR-12 | DEFERRED | Deposit payments, refunds, reconciliation. | Deposit-ready model only in V1. | — | post-launch |
| DR-13 | DEFERRED | Recurring bookings, two-day overnight grid, automatic replanning after settings changes, named import adapters, more POS brands. | Not built in V1. | — | post-launch |
| DR-14 | DEFERRED | Native Google and TheFork booking flows; HQ experience templates; POS-facing API of FEAT-008. | Not built in V1. Large-party requests (RES-014) are **not** deferred (master v1.1). | — | post-launch |
| DR-15 | SOURCE-REVIEWED | Detailed feature proposals and prototype screens. | In the package, each with a v2.0 decision update (master § 12). | Claude Code | all |
| DR-16 | RESOLVED | **Resolved 2026-11-12, product owner (Phase 0 approval):** every pull request needs green CI and the product owner's approval before merge; high-risk blocks need explicit written approval; the automated review is optional; Claude Code never merges its own pull request. — Process details B21 does not settle. Applied: an automated code review per block is recommended but optional; Claude Code never merges its own pull request — the product owner or a named delegate merges a normal block once CI is green; high-risk blocks and the five reviews need explicit approval. | Confirm in Phase 0, or change. | product owner | all |
| DR-17 | UNRESOLVED | A second factor for Guestit Admin and support accounts (recommended for platform-wide access; not decided). | Without it, platform accounts rely on password, step-up and rate limits only. | product owner | B05, B27 |
| DR-18 | RESOLVED | **Resolved 2026-11-12, product owner (Phase 0 approval):** six-digit staff PIN; after five failed PIN attempts PIN sign-in is disabled on that device; recovery and full-password sign-in as specified in AUTHENTICATION.md. — PIN quick-switch defaults: 6-digit personal PIN; device trusted by a location manager and revocable; 5 wrong PINs disable PIN on that device until a password sign-in; a PIN never authorises a sensitive action. | Confirm before block B05 closes. | product owner | B05, B16 |
| DR-19 | UNRESOLVED DETAIL | FEAT-007 open point O9: how "shown" is counted. Until decided, proposal P13 applies as specified (once per widget session, as in the prototype). | Minor; affects Booking Experience reports only. | product owner | B32 |
| DR-20 | PENDING CONFIRMATION | Reward scope in V1. Applied: rewards are those of Booking Experiences (FEAT-007), recorded by staff as redemption records; other FEAT-008 benefit types applied through the POS move to post-launch with the POS-facing API; no loyalty accounts or points. | Confirm, or specify a loyalty feature separately. | product owner | B32, B35 |
| DR-21 | PENDING CONFIRMATION | Overbooking (B11). Applied: only the restaurant-configured margins (CAP-004); no-show predictions stay advisory and never add bookings by themselves (former D10, option a). | Confirm before block B21. | product owner | B12, B21 |
| DR-22 | PENDING INPUT | **Update 2026-11-12:** the product owner performs every GitHub operation (DR-33); branch protection is configured by the product owner; the CODEOWNERS username stays a documented follow-up and `.github/CODEOWNERS` keeps its placeholders until the verified username is supplied. — **Partly answered 2026-11-12, product owner (Phase 0 approval):** `main` is the protected branch; one feature branch per block; the product owner is the default human reviewer and merge approver. Still open: confirmed repository ownership and the product owner's GitHub username for CODEOWNERS (no invented organisation or team names); security reviewer. — People and GitHub: the engineer and security reviewer for the five reviews; GitHub organisation, repository, branch protection, merge delegate. | Needed before block B01. | product owner | B01, B02 |
| DR-23 | PENDING VERIFICATION | AI provider for import column matching: EU processing, no data retention, processor agreement. | Needed before block B23; personal identifiers are masked regardless (B12). | product owner | B23 |
| DR-24 | PENDING INPUT | Real export files from at least two other reservation systems. | Needed to accept blocks B23–B25. | product owner | B23–B25 |
| DR-25 | PENDING | External security test; testing on physical iPads and phones, including Safari. | Needed before launch. | product owner | B26 |
| DR-26 | UNRESOLVED DETAIL | Guest uniqueness. `docs/database/DATA-MODEL.md` makes email **and** phone unique per organisation, while the guest rules (block B08, from version 1.0) expect a phone number shared by several guests (family, company switchboard) to be flagged as shared. Both cannot hold. Recommended: unique per organisation for normalised email only; phone not unique, with the shared-number rule. | Decide before block B08; the data model follows the answer. Found while writing the v2.0 build plan. | product owner | B08, B24 |
| DR-27 | RESOLVED | **Resolved 2026-11-12, product owner (Phase 0 approval):** the two approved-ui HTML files are authoritative for appearance; the specifications are authoritative for functionality, authentication, security and business rules. (a) Step-up follows the specification — an inline panel — in the established visual styling. (b) Staff interfaces use the main application's tokens; authentication interfaces use the access page's tokens; the two sets are not merged. Dark mode is not in V1 scope. Before block B16 `docs/implementation/DESIGN-SYSTEM-AND-VISUAL-PARITY.md` is fully validated against the HTML files. — Visual authority. The product owner's brief of 2026-11-12 names `prototype/approved-ui/reserveringen.html` (byte-identical to the customer demo build in `prototype/reference-demo/`) and `prototype/approved-ui/Guestit Reserveringen — toegang.html` as the authoritative **visual** references, while the package labels the demo *reference only* and points UI work to the round-13 prototype. Proposed: the approved-ui files decide appearance (layout, colour, type, spacing, icons, motion, responsive behaviour); the specifications decide behaviour and security; the round-13 prototype stays the behaviour reference with its checks. Sub-questions: (a) the build plan requires inline panels, never pop-ups, for step-up (blocks B16, B17), while the approved UI uses modal sheets and slide-overs — which wins; (b) the two token layers in the approved files disagree on several values and only the sign-in layer has a dark theme — which layer is canonical, and is dark mode in V1. | Confirm before block B16; `docs/implementation/DESIGN-SYSTEM-AND-VISUAL-PARITY.md` follows the answer. Found in Phase 0. | product owner | B16, B17, B37 |
| DR-28 | RESOLVED | **Resolved 2026-11-12, product owner (Phase 0 approval):** approved; the missing authentication screens are created in the existing visual language, and screenshots are provided for product-owner review before they are declared complete. — Sign-in screens. The approved access page shows the passwordless code flow of the demo; production needs email + password, forgot and reset password, set PIN, PIN switch on a trusted device, step-up and lockout messages (B1, B2, ADR 0013), none of which exist in the approved design. Proposed: build them as extensions in the approved page's visual language (same tokens and components), with screenshots for product-owner sign-off in block B16. | Confirm before block B16. Found in Phase 0. | product owner | B16 |
| DR-29 | RESOLVED | **Done 2026-11-12:** remote verified private and empty; `git push -u origin main` (normal push) published the 11 commits `f0d30f7`…`776eca6`; remote `main` verified equal to local `main`. — **Approved in principle 2026-11-12, product owner (Phase 0 approval):** a one-time initial push of the imported history plus the Phase 0 documents to the existing GitHub repository, after verifying the remote is empty, inspecting the changes and scanning for secrets; target remote and commits shown for confirmation first; no force push. — Route of the baseline into GitHub. `scripts/check_pr.py` accepts only `[BXX]` pull requests, so the v2.0 baseline (`14a7aad`) and the Phase 0 documents cannot arrive through a pull request. Proposed: the product owner pushes the baseline plus one Phase 0 commit directly to `main` before branch protection is switched on (START-HERE § 3), after which every change goes through block pull requests. | Decide before block B01. Found in Phase 0. | product owner | B01 |
| DR-30 | RESOLVED | **Resolved 2026-11-12, product owner (Phase 0 approval):** approved — one React application with separate staff and public booking entry points, following the routing and authorization specifications. — Web boundary (T4 leaves it open). Proposed: one `apps/web` with two Vite entry points — staff (workspace, HQ, Guestit Admin) and public (`reserve.guestit.com/book/<slug>`) — sharing UI components, tokens and locale files; the public bundle contains no staff code; one web image. | Confirm before block B01 scaffolds `apps/web`. Found in Phase 0. | product owner | B01, B16, B37 |
| DR-31 | RESOLVED | **Resolved 2026-11-12, product owner (Phase 0 approval):** approved — block B05 may introduce the minimum audit infrastructure for authentication events; block B07 extends it without duplicating or breaking it. — Audit before block B07. Block B05 must record `auth.*` audit events (AUTHENTICATION.md § Audit; common Definition of Done 4), but `audit_event` and the audit module arrive in block B07. Proposed: block B05 creates the minimal `audit_event` table and write interface in its own migration; block B07 adds partitioning, search, immutability tests and retention without changing the interface. | Confirm before block B05. Found in Phase 0. | product owner, database owner | B05, B07 |
| DR-32 | RESOLVED | **Resolved in principle 2026-11-12, product owner (Phase 0 approval):** a separate platform audit table for events without a restaurant organisation, with access restrictions, retention and security designed in blocks B05/B07. — Audit events without an organisation: a failed sign-in for an unknown address, platform-admin actions, a sign-in before an organisation is chosen. `audit_event.organisation_id` is a tenant scope and tenant-wide tables need it NOT NULL. Proposed: a separate append-only `platform_audit_event` table for events without a tenant, readable only by `platform_admin` and `support`. | Decide before block B05 writes the first audit event. Found in Phase 0. | product owner, database owner | B05, B07 |
| DR-33 | RESOLVED | **Git workflow, product owner 2026-11-12.** Claude Code develops, tests and commits **locally only**: it creates local feature branches and commits, and never pushes (or force-pushes), opens or merges pull requests, merges into `main`, runs `gh auth login`, writes through the GitHub API, changes branch protection, repository settings, permissions or collaborators, or deletes remote branches. After each block it stops and reports, including the exact push command; the product owner pushes, opens the pull request, reviews and merges. Applies to every phase until the product owner changes it. | `CLAUDE.md` § 4 steps 9–10 updated; supersedes the pull-request steps in `docs/implementation/GITHUB-WORKFLOW.md` for Claude Code. | product owner | all |
| DR-34 | RESOLVED | **Block B02 delivery choices, product owner 2026-11-12.** (a) Error monitoring: a vendor-neutral `ErrorReporter` port in api, worker and web, no vendor SDK until DR-08 is decided; a configured `ERROR_MONITORING_DSN` without an adapter fails start-up. (b) Images: CI builds web, api and worker tagged with the commit SHA and smoke-tests them; nothing is pushed until a registry is chosen with the hosting (DR-07). (c) The new pull-request checks are separate jobs (`contract-diff`, `migrations`, `security-scan`, `images / build-and-smoke`); the product owner adds them to the required checks. | Applied in block B02. | product owner | B02 |
| DR-35 | RESOLVED | **Block B04 endpoints before sign-in, product owner 2026-11-13.** The location routes are built in block B04 behind a fail-closed seam: an `IdentityResolver` (production: nobody signed in → 401) and a `PermissionChecker` (production: nothing in scope → 404), bound in `apps/api/src/modules/tenancy/`; tests bind test-only implementations from `apps/api/test/support/`. Block B05 replaces the identity resolver (sessions), block B06 the permission checker (memberships and roles). Deferred with it: the audit event of every location change and of onboarding to block B07; storage and replay of `Idempotency-Key` to block B15 (block B04 already refuses a mutation without a valid key, 400 `IDEMPOTENCY_KEY_REQUIRED`); the owner membership created by onboarding to block B06. | `apps/api/src/modules/tenancy/access.ts`, `access.guard.ts`; `apps/api/test/tenancy/locations.security.test.ts` (production wiring answers 401) | B04, B05, B06, B07, B15 |
| DR-36 | PENDING CONFIRMATION | **`location.read` missing from the matrix, product owner 2026-11-13.** `../api/API-CONTRACT.md` requires `location.read` for `GET /orgs/:o/locations`; `../security/AUTHORIZATION-MATRIX.md` has no such row. Applied in block B04: the read routes declare `location.read`. Block B06 adds the matrix row — proposed: granted to every role, each user seeing only the locations in their scope — and the product owner confirms it then. | `apps/api/src/modules/tenancy/locations.controller.ts`; route scan `route-scan.test.ts` | B04, B06 |
| DR-37 | PENDING CONFIRMATION | **Onboarding duplicate detection, product owner 2026-11-13.** All three signals of decision B4 sit behind one port (`DuplicateSignalSource`). Block B04 checks name + town against the database (normalised: case, outer and repeated spaces) through the SECURITY DEFINER function `app_find_duplicate_organisations`, which returns organisation ids only; owner email (blocks B05/B06) and external record (block B34) report no match until their blocks plug in a lookup. Onboarding is serialised with a transaction-scoped advisory lock, so concurrent requests for the same restaurant cannot both pass. **Open for block B27:** a suspected duplicate is refused (`ORGANISATION_POSSIBLE_DUPLICATE`, with the matching ids); whether a Guestit Admin may knowingly create it anyway (two real restaurants with the same name in one town) is not specified — product-owner decision needed before block B27. | `apps/api/src/modules/onboarding/`; `db/migrations/20261113090200_organisation_duplicate_detection.sql`; `apps/api/test/onboarding/onboarding.integration.test.ts` | B04, B06, B27, B34 |
| DR-38 | RESOLVED | **GitHub Actions paused, product owner 2026-11-13.** The Actions billing limit was reached and every job was refused ("recent account payments have failed or your spending limit needs to be increased"). Every job of every workflow now runs only when the repository variable `CI_ENABLED` is `true`; while it is unset, all jobs are skipped and use no minutes. The merge gate meanwhile is `npm run ci:local` (`scripts/ci-local.mjs`): the CI jobs with the same commands on a clean, committed tree, its summary pasted into the pull request; jobs that cannot run locally (image build without Docker, gitleaks) are reported `NOT RUN`. Applies to decision B21's "CI green" until the product owner sets `CI_ENABLED` again; T13/T14 stay in force through the local run. | `.github/workflows/*.yml` (job conditions); `../implementation/GITHUB-WORKFLOW.md` § CI; `CLAUDE.md` § 5 | B02, B21 |

---

## 3. Changes to the approved v1.0 requirements

Every change below comes from a decision of 2026-11-11. The v1.0 text is kept
in git history and, for whole superseded documents, in `archive/v1.0/`.

| Area | v1.0 | v2.0 | Decision |
|---|---|---|---|
| Architecture | Reservations inside the Guestit platform; B01 inspects the existing backend; compatibility review gates the database | Standalone application with its own backend, database, frontend and sign-in; block B01 sets up the new platform; the gate is removed | architecture decision of 2026-11-11, T1 |
| Identity | Shared Guestit Identity layer, no identity silo (ADR 0001) | Own accounts and sessions (ADR 0013 supersedes 0001); FEAT-001 superseded | architecture decision, B1 |
| Sign-in | Passwordless: email code or link (AUTH-001); no passwords | Email and password; personal PIN quick switch on trusted shared devices | B1, B2, T7 |
| Account recovery | Recovery = access to the mailbox (AUTH-007) | Password reset by single-use email link | B1 |
| D1 | Magic link in another browser | Obsolete: there are no sign-in links | B1 |
| D2 | Session length on host-stand devices | 7 days idle, 30 days absolute; step-up for sensitive actions | B2 |
| D3, D4 | Store or derive businessDate; first occurrence at the autumn change | Store the local business date with UTC instants and the IANA zone; reject non-existent times; ambiguous times need an explicit choice (ADR 0016 amends ADR 0007) | T10 |
| D5 | Retention 12/24/36 months | Guest data 60 months, then anonymised; expired trials deleted 90 days after grace | B9 |
| D6 | Captcha | Adaptive captcha on suspicious bookings | B10 |
| D7, D8 | Cross-location booking; HQ changes | Sibling links; HQ may create, edit and cancel across locations with audit; unified search open (DR-01) | B8 |
| D9, D11, D12 | Allergy import; cross-organisation model; personal data to AI | Allergy import only with authorisation and lawful basis; anonymised learning opt-in, off by default; identifiers masked | B12 |
| D10, D13 | Overbooking on predictions; automatic replanning | Configurable margins (DR-21); suggested table assignments need staff confirmation | B11 |
| Roles | Seven roles, narrowest operating role `host` | Adds Floor Staff with permission `reservation.service`; HQ cross-location permission | B3, B8 |
| Scope | PIN lock and cross-location reservations deliberately not built | Both in V1; recurring bookings, two-day grid, replanning assistance, named import adapters deferred | B15 |
| Notifications | Email and SMS (SYS-001) | Email on by default; SMS per restaurant, off by default, usage billed manually | B18, T15 |
| Deposits | Deposit settings; "a failed deposit produces none" (RES-002) | Deposit-ready model; no online payment in V1, so that acceptance criterion applies post-launch | B19 |
| Languages | Dutch prototype; translatable messages | Dutch and English everywhere; Dutch default for restaurants; guest's language for messages | B7, T17 |
| Review process | Codex loop and an engineer's approval every round; integration gates after B07, B13, B17, B22, B26 | Tests, lint and types every block; five human reviews at the ends of phases 1, 2, 3, 5 and 6 (DR-16) | B21 |
| Hosting | Not specified | Self-managed VPS plus managed PostgreSQL, EU | B20 |
| FEAT-002 | Draft, five open product decisions | Approved: password accounts, 30-day trial, 7-day grace, read-only, manual conversion, duplicate warnings | B4, B5, B9 |
| FEAT-003 | Hide the Occasion field while types are on (proposal) | Occasion stays visible; the type name appears in emails | B13 |
| FEAT-005 | Limits and storage open | Limits approved; private EU storage, quarantine, fail-closed scanning; staff only | B13, T12 |
| FEAT-007 | Ten open points | Settled by B14 except O9 (DR-19) | B14 |
| FEAT-008 | POS as an API client: reservations and benefits in the POS, offline-first | V1: inbound walk-ins only; staff record rewards in Guestit; POS-facing API post-launch | B16, T9 |
| FEAT-009 | Stack and domain open | Google adapter is a module of the NestJS backend; `reserve.guestit.com/book/<slug>`; phases 2–3 after Google's acceptance | T1, B17 |
| Documentation | v1.0 baseline plus feature deltas | One v2.0 package with the master on top | T16 |
| Defects | DEF-001 missing reading guide; DEF-005 wrong check count; DEF-006 gate dated twice | DEF-001 fixed (`prototype/README-EN.md`); DEF-005 fixed; DEF-006 obsolete with the gate | — |
