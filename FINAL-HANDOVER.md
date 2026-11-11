# Final handover — Guestit Reservations

Documentation package v2.0 · 2026-11-11 · handover-002. For the product owner
and the development team. Each section is short and points to the document
with the details.

## 1. What Guestit Reservations is

A reservation system for restaurants. Guests book online on a public page;
the restaurant team runs the day from a staff workspace — arrivals, tables,
waitlist, walk-ins and capacity per service; restaurant groups manage several
locations from HQ; Guestit runs its own admin console for onboarding and
support. It is multi-tenant: many organisations, each with one or many
locations, fully separated.

It is a **standalone application** with its own backend, database, frontend
and staff sign-in. Product overview: `docs/product/PRODUCT-OVERVIEW.md`.

## 2. What has already been completed

| Done | Where |
|---|---|
| 39 product and technical decisions, approved | `GUESTIT-IMPLEMENTATION-MASTER.md` |
| A live register of open items, interpretations and changes | `docs/decisions/DECISION-REGISTER.md` |
| The full specification: 145 feature IDs with rules and acceptance criteria, architecture, data model, API, security, integrations, operations | `docs/` |
| Nine feature specifications (FEAT-001 superseded; FEAT-002 to FEAT-009 approved) | `docs/features/` |
| A build plan of 37 blocks in six phases | `docs/implementation/BUILD-PLAN.md` |
| An approved, tested prototype (Dutch; 1,230 checks passed in its last run) | `prototype/` |
| A clickable demo of the newer features | `reference-demo/` in the delivery package |
| This documentation as a website | `index.html` |

**Not done: any production code.** Nothing in the product is implemented or
tested in production yet.

## 3. Documentation and prototype versus production code

| Kind | What | Rule |
|---|---|---|
| Specification | `GUESTIT-IMPLEMENTATION-MASTER.md`, `docs/`, the FEAT files | what to build; binding |
| Reference | `prototype/`, `reference-demo/` | shows proven behaviour; Dutch; no backend; simulated sign-in, email, SMS and payments — **never copy its code** |
| Production code | `apps/`, `packages/`, `db/` | does not exist yet; created from block B01 onwards |
| Working files | `CLAUDE.md`, `DEVELOPMENT-STATUS.md`, `START-HERE.md` | how to work and where things stand |

## 4. Approved decisions

The decisions in short (the master has the exact text; the register shows
where each is applied):

- **Sign-in and sessions:** email and password; a personal PIN to switch users
  on trusted shared devices; sessions end after 7 idle days or 30 days at most;
  sensitive actions need a password re-check (decisions B1, B2, T7).
- **Roles:** Floor Staff check guests in, seat them and record rewards, but
  never change or cancel bookings; HQ users act across their group's locations
  (decisions B3, B8).
- **Onboarding:** first by Guestit Admin, then self-registration with a 30-day
  trial, 7 days of grace, then read-only until Guestit converts it; later from
  the external restaurant data (decisions B4, B5).
- **Data:** guest data kept 60 months, then anonymised; expired trials deleted
  90 days after grace; allergy data imported only with authorisation; no
  sharing between restaurants unless opted in (decisions B9, B12).
- **Booking:** adaptive captcha only for suspicious bookings; overbooking only
  within margins the restaurant sets; table suggestions always confirmed by
  staff; short holds while a guest books (decisions B10, B11, T11).
- **Features:** reservation types per location with the Occasion field kept;
  attachments (10 MB, 10 files, 2 GB per location); invoice details; Booking
  Experiences with daily and campaign caps; large-party requests stay (decisions B13,
  B14).
- **Integrations:** POS walk-ins come in, nothing goes to the POS; restaurant
  data, products and revenue come in from the third-party .NET system; Google
  phase 1 (a reservation link) (decisions B6, B16, B17, T8, T9).
- **Messages and languages:** email on, SMS off by default per restaurant; Dutch
  and English everywhere, messages in the guest's language (decisions B7, B18, T15, T17).
- **Scope:** PIN switching and cross-location HQ bookings are in; recurring
  bookings, the two-day grid, automatic replanning, named import adapters and
  online deposits are later (decisions B15, B19).
- **Hosting and quality:** EU, self-managed servers with managed PostgreSQL;
  tests, lint and types every block; five human reviews (decisions B20, B21, T14).

Still open: the items in the register, most importantly unified search across
locations (DR-01) and the hold durations (DR-04).

## 5. Final architecture and technologies

```mermaid
flowchart LR
  G[Guest browser] --> W
  S[Staff, HQ, Guestit Admin] --> W
  W[React web app<br/>public pages, workspace,<br/>HQ, admin console] -->|REST, Zod contracts| A[NestJS API]
  A --> DB[(PostgreSQL, EU)]
  K[NestJS worker<br/>pg-boss jobs] --> DB
  A --> FS[(Private EU file storage)]
  K --> SC[Malware scanner]
  K --> M[Email / SMS providers]
  X[Third-party .NET system] -.->|read only, adapter| K
  P[POS] -.->|walk-in events in| A
```

Node.js + TypeScript (NestJS), PostgreSQL with Kysely and dbmate, pg-boss,
React + Vite + TypeScript with TanStack Query, Vitest, Supertest,
Testcontainers, Playwright, Docker and GitHub Actions. Details:
`docs/architecture/ARCHITECTURE.md` and ADRs 0013–0016.

## 6. What Claude Code builds first

1. **Phase 0:** a short plan that confirms the requirements for phase 1, lists
   the blockers and proposes the first migrations and contracts — no code
   (`docs/implementation/BUILD-PLAN.md` § Phase 0).
2. **Block B01:** the platform — the monorepo, the three apps, the shared
   contracts, the local environment with Docker.
3. Then the rest of phase 1: CI, database foundation, tenancy, sign-in, roles,
   audit and jobs, and the app shell in Dutch and English.

## 7. The order of development

| Phase | Blocks, in order | Ends with |
|---|---|---|
| 0 Specification check | — | approved Phase 0 plan |
| 1 Foundation | B01, B02, B03, B04, B05, B06, B07, B16 | human review #1 |
| 2 Reservation engine | B08, B09, B10, B11, B12, B13, B14, B15 | human review #2 |
| 3 Guest booking and workspace | B17, B18, B22, B37, B29, B27, B28 | human review #3 |
| 4 Experiences, files, optimizer, reports | B19, B20, B21, B30, B31, B32, B33 | — |
| 5 Integrations and import | B34, B35, B36, B23, B24, B25 | human review #4 |
| 6 Hardening and launch | B26 | human review #5, then launch |

Block numbers are names, not the order: B01–B26 kept their version 1.0
numbers; B27–B37 are new.

## 8. How to run the project locally

**Today** (no production code yet):

```bash
# the documentation website
open index.html            # macOS; Windows: start index.html; or double-click
python3 scripts/validate_docs.py                   # documentation checks

# the prototype and its tests
open prototype/guestit-reservations-round13.html
pip install playwright && playwright install chromium
cd prototype/tests && python3 alles.py
```

**From block B01 on** (B01 creates these commands; needs Node.js LTS and
Docker):

```bash
npm ci
cp .env.example .env
docker compose up -d
npm run db:up
npm run dev
```

All commands: `CLAUDE.md` § 8.

## 9. How to test completed functionality

- **Per block:** `npm run verify` plus the block's suites
  (`npm run test:integration`, `test:e2e`, …). The pull request lists each
  acceptance criterion with the test that proves it; `DEVELOPMENT-STATUS.md`
  records the result.
- **On staging** (from block B02, once the environment exists): every merge is
  deployed and smoke-tested — health, sign-in, availability and a booking on a
  test location.
- **At each phase end:** a human review against the checklist in
  `docs/engineering/HUMAN-REVIEWS.md`.
- **As product owner:** use staging with the flows of the phase just reviewed —
  the review package names them.

## 10. Continuing in a new Claude Code session

Start the session with:

> Read `CLAUDE.md` and `DEVELOPMENT-STATUS.md`, check the repository state, and
> continue with the current block.

`CLAUDE.md` § 1 makes Claude Code read the status, the master, the current
block and the real git and CI state before touching anything, and § 9 makes it
update the status file at the end.

## 11. Known external dependencies

| Item | What is needed | From | Needed for |
|---|---|---|---|
| DR-22 | GitHub organisation, repository, reviewers, merge delegate | product owner | block B01 |
| DR-02 | API documentation and sample data of the third-party .NET system | the provider | turning on block B34 in production |
| DR-03 | Proof that the POS can deliver walk-in events | the POS supplier | turning on block B35 in production |
| DR-05 | Control of `reserve.guestit.com`; Google partner application | product owner, Google | block B37 domain; FEAT-009 phases 2–3 |
| DR-06 | Email and SMS providers (EU, prices, delivery) | product owner | staging (decision B22), block B36 |
| DR-07, DR-08 | Hosting, database, storage, scanner and monitoring vendors; recovery targets | product owner | staging (block B02), launch |
| DR-09 | Legal review of retention, deletion, allergy data, invoices | legal | blocks B08, B28, launch |
| DR-23, DR-24 | AI provider agreement; real export files from two other systems | product owner | blocks B23–B25 |
| DR-25 | External security test; tests on physical iPads and phones | product owner | launch |

Until a provider is verified, its block is built against a simulated
counterpart and its production switch stays **off**.

## 12. Before production launch

- Every block merged and all five human reviews approved.
- `docs/implementation/PRODUCTION-READINESS.md` complete: every item PASS or
  accepted as a risk by name and date.
- A database and file restore and a release rollback actually carried out on
  staging.
- The external items above closed — at least DR-05, DR-06, DR-07, DR-08, DR-09
  and DR-25 — and DR-17 (a second factor for Guestit Admin accounts) decided.
- Integrations whose provider is still unverified stay switched off.
- The go/no-go document signed by the product owner.
