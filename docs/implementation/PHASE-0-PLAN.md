# Phase 0 plan — specification check

Version 1.1 · 2026-11-12 · **Status: approved by the product owner on 2026-11-12, with the decisions in § 9.**
Deliverable of [BUILD-PLAN.md § Phase 0](BUILD-PLAN.md). No production code is
written before this plan is approved.

This plan turns documentation package v2.0 (handover-002, repository commit
`14a7aad`) into a confirmed starting point for phase 1. It records what was
verified on 2026-11-12, what phase 1 builds, which open items block which
blocks, and what the product owner must answer before block B01 starts.

## 1. Package intake (verified 2026-11-12)

| Check | Result | Evidence |
|---|---|---|
| `guestit-reservations-v2.0-2026-11-11.zip` extracted to a scratch location first | 807 files, 20 MB; no absolute or `..` paths | `unzip -l` inspection |
| Package checksums | **308 / 308 OK** | `shasum -a 256 -c SHA256SUMS.txt` |
| Bundled `repository/` git history | 9 commits, `f0d30f7` → `14a7aad`, clean working tree, no remote | `git log`, `git status` |
| Target repository before intake | empty: no commits, no files, `origin` = `github.com/RevelApps/ReservationsV3` (also empty) | `git log`, `git ls-remote` |
| Import method | the bundled history was fetched into the local repository and `main` points at `14a7aad`; **no new commit was created and nothing was pushed** | `git log --oneline` |
| Working tree after import | byte-identical to the bundled `repository/` folder | `diff -rq` |
| Documentation validator | **71 PASS, 0 FAIL, 1 SKIP** (the SKIP is the pyflakes lint, not installed locally; the package reported 72 PASS with it) | `python3 scripts/validate_docs.py` |

### Where the supplied files now live

| Supplied | Repository path | Status in git |
|---|---|---|
| `repository/` (the normative package) | repository root, with history | committed history (`14a7aad`) |
| `reference-demo/` | `prototype/reference-demo/` (identical copy) | untracked — awaiting approval |
| `reserveringen.html` | `prototype/approved-ui/reserveringen.html` (unchanged, SHA-256 `2a660021…`) | untracked — awaiting approval |
| `Guestit Reserveringen — toegang.html` | `prototype/approved-ui/Guestit Reserveringen — toegang.html` (unchanged, SHA-256 `9e699372…`) | untracked — awaiting approval |
| the package's read-me, checksum list and `index.html` | `archive/package-v2.0-2026-11-11/` | untracked — awaiting approval |

**Why not `reference-demo/` at the root.** Tried first: the validator then
reports 4 FAIL, all caused by the demo's own unchanged documents (Dutch prose,
links written for the package layout `../repository/…`, pages missing from the
website). Under `prototype/` — which the validator already treats as
reference material — it passes with no file or script changed. The demo's
relative links to `../repository/…` (its `README.md`, `build.sh`) still assume
the package layout; they are left unchanged and logged (§ 6, DOC-3).

### Relationship of the two supplied HTML files to the package

| File | Identical to | Difference |
|---|---|---|
| `reserveringen.html` | `prototype/reference-demo/guestit-reserveringen-netlify-v4.zip` → `reserveringen.html` (byte-identical) | none; it is the customer demo build of 2026-11-06 (round-13 prototype plus FEAT-003 to FEAT-009) |
| `Guestit Reserveringen — toegang.html` | closest: the same ZIP → `index.html` | a browser-saved earlier variant: demo accounts of *Sojubar* (three locations) instead of *Tatsu Haarlem 1*, storage key `gr_demo_v2` instead of `gr_demo_v3`, no `.ob-rol` role badge rule, a wrapper `<head>` added by the browser on save, title `… — toegang`. The visual CSS is otherwise the same. |

Both are preserved unchanged. The handed-over prototype
`prototype/guestit-reservations-round13.html` (handover-001) differs from both
and remains the **behaviour** reference with its 1,230 checks.

### Loose copies delivered alongside the package (not imported)

| File | Finding |
|---|---|
| `GUESTIT-IMPLEMENTATION-MASTER.md` (loose copy) | identical to `archive/v1.0/GUESTIT-IMPLEMENTATION-MASTER-as-received-2026-11-11.md` (v1.0, superseded by master v1.1) |
| `dev-team-handover-2026-11-11.md` | the text of `FINAL-HANDOVER.md` with a delivery note on top |
| `Guestit Reservations — decisions for your approval.md` | no byte match in the package; by its title, the decision questionnaire answered on 2026-11-11 (superseded by the master) — not reviewed further |
| `guestit-reservations-dev-handover-2026-11-11.zip` | an earlier handover of the same day, superseded by v2.0 — not opened |

Nothing from these was copied. If any of them holds something the package
lacks, the product owner should say so.

## 2. Confirmed requirements for phase 1

Phase 1 = blocks **B01 → B02 → B03 → B04 → B05 → B06 → B07 → B16**, closed by
human review #1. The requirements below are the build plan's, checked against
the master, the register and the canonical documents; nothing is added.

| Block | Builds | Decisions | Risk |
|---|---|---|---|
| B01 | npm-workspaces monorepo: `apps/api`, `apps/worker`, `apps/web`, `packages/contracts`, `db/`; Docker Compose (PostgreSQL, mail catcher, S3 emulator, malware scanner); `/health`, `/health/ready`; one bilingual placeholder page; pinned versions | T1, T4, T14 | normal |
| B02 | GitHub Actions PR checks, image builds, staging deploy job (off until DR-07); JSON logs with correlation id and redaction; EU error monitoring client; committed OpenAPI with diff check | T3, T13, T14 | normal |
| B03 | dbmate conventions, `btree_gist`, `citext`, migration and application roles, RLS helpers, Kysely + generated types, Testcontainers per run | T2 | **high** |
| B04 | `organisation`, `location` (IANA zone, platform-unique `public_slug`), RLS, request context, scoped repositories, the single onboarding service with duplicate detection | B4, B8 | **high** |
| B05 | users, Argon2id passwords, server sessions (7 d idle / 30 d absolute), CSRF, rotation, revocation, lockout, password reset, PIN on trusted devices, step-up 10 min | B1, B2, T7 | **high** |
| B06 | roles, permissions, memberships, invitations, permission guard, route scan, Floor Staff `reservation.service`, HQ `reservation.group_manage` | B3, B8 | **high** |
| B07 | append-only partitioned `audit_event`, pg-boss schema through dbmate, transactional enqueue, retries, dead letter, retention framework | T6, B9 | normal |
| B16 | web shell: routing (`/l/:locationId/…`, `/org/…`, `/admin/…`, `/book/:slug` placeholder), generated API client, i18n (nl default, en), sign-in, forgot/reset, set PIN, PIN switch, inline step-up, location switcher, empty day view; visual parity with the approved UI | B1, B7, T17 | normal |

Acceptance criteria per block: the build plan's lists, unchanged. Common
Definition of Done: [BUILD-PLAN.md § Rules for every block](BUILD-PLAN.md).

## 3. Repository structure (proposed for B01)

Follows T4 and ADR 0014; module folders follow
[ARCHITECTURE.md § Backend modules](../architecture/ARCHITECTURE.md).

```text
.
├── apps/
│   ├── api/                 NestJS HTTP API
│   │   ├── src/modules/<module>/     health first; identity, authorization, tenancy, onboarding, audit in phase 1
│   │   ├── src/database/             Kysely instance, transaction helper (SET LOCAL app.*), generated types
│   │   └── test/                     Supertest + Testcontainers suites
│   ├── worker/              NestJS standalone app; src/jobs/<job>/ (pg-boss from B07)
│   └── web/                 React + Vite + TypeScript
│       ├── src/app/                  routing, guards, layouts
│       ├── src/features/<feature>/   auth first
│       ├── src/ui/                   components reproduced from the approved UI
│       ├── src/styles/tokens.css     design tokens extracted from the approved UI
│       └── src/lib/{api,i18n}/       generated client, CSRF + Idempotency-Key; nl/en locale files
├── packages/
│   ├── contracts/           Zod schemas → OpenAPI document → typed client
│   └── test-utils/          Testcontainers helper, clock control, fixtures
├── db/
│   ├── migrations/          dbmate SQL (<timestamp>_<name>.sql, up + down)
│   └── seeds/               development and test seeds (no personal data)
├── docs/ … prototype/ … archive/ … scripts/ … reviews/   (unchanged)
├── docker-compose.yml  .env.example  .nvmrc  package.json  package-lock.json
```

**Web boundary (needs confirmation, DR-30).** T4 leaves "public booking and
staff UI boundaries to define". Proposal: one `apps/web` with **two Vite entry
points** — `staff` (workspace, HQ, Guestit Admin) and `public` (served at
`reserve.guestit.com/book/<slug>`) — sharing `ui/`, tokens and i18n, so the
public bundle never contains staff code. Both deploy from the one web image.

### Library choices B01 pins (within ADR 0014, proposed)

ADR 0014 fixes the stack but not these libraries. Proposed defaults, recorded
with exact versions in B01; approving this plan approves them, or name an
alternative:

| Need | Proposal | Reason |
|---|---|---|
| Node.js | current Active LTS, pinned in `.nvmrc` and `engines` | ADR 0014 |
| Web routing | React Router (data router) | mature, simple nested layouts for `/l/:locationId/…` |
| i18n | i18next + react-i18next with ICU plurals; `Intl` for dates and money | key-based, plurals, lazy locales; CI key-parity check |
| Zod → OpenAPI | `@asteasolutions/zod-to-openapi` | schema-first, no decorators in contracts |
| Typed client | generated from the OpenAPI document (`openapi-typescript` + a thin fetch wrapper adding CSRF and `Idempotency-Key`) | one source of truth (T3) |
| Kysely types | `kysely-codegen` against the migrated test database | CI stale-type check (B03) |
| Password and PIN hashing | `argon2` (Argon2id) | AUTHENTICATION.md: no home-grown crypto |
| Lint and format | ESLint (typescript-eslint) + Prettier | `npm run verify` |

## 4. First migrations and contracts

Plain SQL through dbmate; each migration states the nine points of
[MIGRATION-STANDARD.md](../engineering/MIGRATION-STANDARD.md). Names are
indicative; timestamps are set when written.

| Block | Migration | Content |
|---|---|---|
| B01 | — | dbmate bootstrap (its `schema_migrations` table) only |
| B03 | `extensions_and_conventions` | `btree_gist`, `citext`, UUID v7 helper, `updated_at` trigger helper |
| B03 | `roles_and_rls_helpers` | migration role (DDL) and application role (no DDL); `app.organisation_id` / `app.location_id` helper functions |
| B04 | `tenancy` | `organisation`, `location`; RLS policies; indexes `(organisation_id, slug)`, unique `public_slug` |
| B05 | `identity` | `app_user`, `password_credential`, `staff_pin`, `trusted_device`, `pin_failure`, `session`, `one_time_token` |
| B06 | `authorization` | `role`, `permission`, `role_permission`, `membership`; seed of the standard roles and the matrix |
| B07 | `audit` | `audit_event`, partitioned per month, no UPDATE/DELETE grant for the application role |
| B07 | `pgboss_schema` | the pg-boss schema, created by dbmate (pg-boss migrations off) |

`user` is a reserved word in PostgreSQL; the table is proposed as `app_user`
(the data model's entity name stays *User*).

**Contracts (`packages/contracts/src/…`)**, written before each block's code:

| Area | Phase-1 schemas |
|---|---|
| `common/` | error envelope (`type`, `code`, `message`, `details`, `correlationId`), conflict and validation codes from [API-CONTRACT.md](../api/API-CONTRACT.md), `Idempotency-Key` and `version` conventions, UUID v7, locale `nl|en`, pagination |
| `health/` | `GET /health`, `GET /health/ready` |
| `tenancy/` | location read and write (`GET/POST/PUT /orgs/:o/locations`) |
| `auth/` | the endpoints in [AUTHENTICATION.md § Endpoints](../security/AUTHENTICATION.md) and `GET /me` |
| `authorization/` | invitation, membership revoke, permissions in `GET /me` |
| `audit/` | `GET /orgs/:o/audit` query and result |

## 5. Tests and acceptance for phase 1

Per [TEST-STRATEGY.md](../testing/TEST-STRATEGY.md). Suites are named in B01
and active from the block shown.

| Suite | From | Phase-1 content |
|---|---|---|
| `unit` | B01 | per-workspace smoke; hashing, expiry, duplicate detection, permission evaluation |
| `integration` | B03 | migrations, roles, RLS, transactions, jobs against real PostgreSQL (Testcontainers) |
| `migration` | B03 | every migration up, then all the way down to empty |
| `contract` | B04 | Supertest per endpoint including error codes; OpenAPI diff |
| `tenant-isolation` | B04 | organisation A never reads or writes B; 404 out of scope; job without scope refused |
| `security` | B05 | enumeration, brute force, lockout, PIN lockout, CSRF, reset-token race, session expiry with a controlled clock, step-up, route scan, mass assignment, log scan |
| `e2e` | B01 (smoke), B16 | sign-in → empty day view; PIN switch; language switch with unsaved input; both languages |
| visual parity (part of `e2e`) | B16 | Playwright screenshots of production screens against the approved UI at fixed viewports, deterministic data and clock, animations off — method in [DESIGN-SYSTEM-AND-VISUAL-PARITY.md](DESIGN-SYSTEM-AND-VISUAL-PARITY.md) |

**Phase 1 is accepted** when every block's criteria pass with evidence and
human review #1 is `APPROVED`: a clean checkout runs with the documented
commands; migrations reproduce up and down; isolation, sign-in, PIN and
step-up security tests pass; every screen exists in Dutch and English; CI is
green and required on `main`.

## 6. Plan check against the specifications and the prototypes

Contradictions and gaps found while writing this plan. Each is logged in
[DECISION-REGISTER.md](../decisions/DECISION-REGISTER.md) or listed here as a
documentation defect; none was resolved silently.

| Id | Finding | Logged as | Needed before |
|---|---|---|---|
| F-1 | The supplied approved UI files are the customer demo build, which the package labels *reference only, non-normative*; the handed-over round-13 prototype is the documented UI reference. The product owner's brief of 2026-11-12 makes the two supplied files the **visual** authority. | DR-27 | B16 |
| F-2 | The approved access page shows a passwordless sign-in code flow; production needs email + password, forgot/reset, set PIN, PIN switch, step-up and lockout states (B1, ADR 0013). These screens do not exist in the approved design and must be added in its visual language. | DR-28 | B16 |
| F-3 | CI `pr-hygiene` accepts only `[BXX]` pull requests, so the baseline and the Phase 0 documents have no pull-request route into `main`. | DR-29 | B01 |
| F-4 | Web app boundary between the staff app and the public pages is undefined (T4). | DR-30 | B01 |
| F-5 | B05 must write `auth.*` audit events ([AUTHENTICATION.md § Audit](../security/AUTHENTICATION.md), common DoD 4), but the audit foundation is block B07. | DR-31 | B05 |
| F-6 | `audit_event.organisation_id` is a tenant scope, but some events have no organisation: failed sign-in for an unknown address, platform-admin actions, sign-in before an organisation is selected. | DR-32 | B05, B07 |
| F-7 | Blocks B16 and B17 require step-up and similar prompts as an inline panel, never a pop-up; the approved UI uses modal sheets, an alert dialog and slide-overs with a backdrop. Behaviour rule versus visual authority. | DR-27 (sub-question) | B16 |
| F-8 | Only the sign-in layer of the approved UI defines a dark theme, and the two token layers disagree on several values (`--caution`, `--signal-soft`, `--divider`, font stack). | DR-27 (sub-question) | B16 |
| DOC-1 | [DATA-MODEL.md § Location](../database/DATA-MODEL.md) lists `slug` in the fields but describes and indexes `public_slug`, which is not in the field list. | documentation defect | B04 |
| DOC-2 | [FINAL-HANDOVER.md](../../FINAL-HANDOVER.md) § 2 says `reference-demo/` is "in the delivery package"; it now lives at `prototype/reference-demo/`. | documentation defect | — |
| DOC-3 | `prototype/reference-demo/README.md` and `build.sh` refer to `../repository/…` (the package layout). Left unchanged as reference material. | documentation defect | — |
| DOC-4 | `.github/CODEOWNERS` uses placeholder teams (`guestit/reservations-maintainers`, `guestit/security`, …). | part of DR-22 | B01 |

The prototype-to-component mapping, the extracted design tokens and the
visual-parity method are in
[DESIGN-SYSTEM-AND-VISUAL-PARITY.md](DESIGN-SYSTEM-AND-VISUAL-PARITY.md).

## 7. Open items by block (phases 1 and 2)

| Block | Needs | Item | Status |
|---|---|---|---|
| Phase 0 approval | review and merge process | DR-16 | PENDING CONFIRMATION |
| B01 | GitHub organisation, branch protection, merge delegate, reviewers | DR-22 | PENDING INPUT |
| B01 | how the baseline and Phase 0 docs reach `main` | DR-29 | PENDING INPUT |
| B01 | web boundary | DR-30 | PENDING CONFIRMATION |
| B02 | staging host, error-monitoring vendor (job built, switched off until chosen) | DR-07, DR-08 | PENDING VERIFICATION (does not block B02's merge) |
| B05 | PIN defaults | DR-18 | PENDING CONFIRMATION |
| B05 | audit before B07; organisation-less audit events | DR-31, DR-32 | PENDING CONFIRMATION |
| B05, B27 | second factor for platform accounts | DR-17 | UNRESOLVED (B05 can close without it) |
| B16 | visual authority; sign-in screens in the approved visual language | DR-27, DR-28 | PENDING CONFIRMATION |
| B08 | guest uniqueness | DR-26 | UNRESOLVED DETAIL |
| B12 | hold durations and release | DR-04 | UNRESOLVED DETAIL |
| B07, B08 | retention legal review (framework is configurable meanwhile) | DR-09 | PENDING LEGAL REVIEW |

## 8. Approval requested (answered — see § 9)

Approving this plan confirms §§ 2–5 and the proposals in § 3. Before block
B01 starts, the product owner is asked to answer: **DR-16, DR-22, DR-27,
DR-28, DR-29, DR-30**; and before B05 closes: **DR-18, DR-31, DR-32**.

## 9. Product-owner decisions of 2026-11-12

Phase 0 approved. Recorded in
[DECISION-REGISTER.md](../decisions/DECISION-REGISTER.md):

| Item | Decision |
|---|---|
| DR-16 | green CI and product-owner approval for every pull request; explicit written approval for high-risk blocks; automated review optional; Claude Code never merges its own pull request — RESOLVED |
| DR-18 | six-digit PIN; five failed attempts disable PIN sign-in on that device — RESOLVED |
| DR-22 | `main` protected; one feature branch per block; product owner is reviewer and merge approver — **still open:** repository ownership and GitHub username for CODEOWNERS |
| DR-27 | approved-ui files decide appearance, specifications decide behaviour; step-up as an inline panel in the established styling; staff tokens and authentication tokens kept as two sets; no dark mode in V1 — RESOLVED |
| DR-28 | missing authentication screens built in the existing visual language; screenshots for product-owner review before completion — RESOLVED |
| DR-29 | one-time initial push approved in principle, after an empty-remote check, change inspection and secret scan, and a final confirmation; no force push — PENDING CONFIRMATION |
| DR-30 | one React application with staff and public entry points — RESOLVED |
| DR-31 | block B05 introduces the minimum audit infrastructure; block B07 extends it — RESOLVED |
| DR-32 | separate platform audit table for organisation-less events — RESOLVED in principle |

**Conditions carried forward.** Before block B16,
[DESIGN-SYSTEM-AND-VISUAL-PARITY.md](DESIGN-SYSTEM-AND-VISUAL-PARITY.md) is
fully validated against the two HTML files and corrected, then updated for
DR-27 (two token sets, no dark mode, inline step-up). Block B01 starts after
the initial push is confirmed and DR-22 is answered.
