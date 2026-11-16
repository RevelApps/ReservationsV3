# CLAUDE.md — working rules for Claude Code

Binding for every session in this repository. Version 2.0 (2026-11-11).

**Opted-in mutual review workflow (2026-11-16, DR-76):** read
`collaboration/START-HERE.md` and `collaboration/PROTOCOL.md` for the owner's
Codex/Claude exchange. Both agents may fix confirmed defects in the designated
already-merged block and publish its designated working branch for peer review.
This scoped transport exception overrides §4.9's owner-only push rule for that
exchange only. Ordinary block work, human merge/phase gates and all high-risk
approvals remain unchanged. New code never self-approves. MIGRATION_PENDING
alone does not authorize scheduled implementation; the owner's bounded trial
also requires all readiness, cycle, expiry and host checks in the protocol.

## 1. Start every session like this

1. Read `DEVELOPMENT-STATUS.md`: the current phase and block, the last result,
   open blockers and the next action.
2. If it is not already in your context, read
   `GUESTIT-IMPLEMENTATION-MASTER.md`. Its 39 decisions (B1–B22, T1–T17) are
   approved; it wins over every other document.
3. Read the current block in `docs/implementation/BUILD-PLAN.md` and the
   documents that block names.
4. Check the real state of the code: `git status`, `git log --oneline -15`,
   the open branch and pull request of the block, and the last CI run.
5. From block B01 onwards, run `npm run verify` before changing anything, so
   you know you start from green.
6. Continue from where the status file says. Never restart a block without
   first checking what already exists.

## 2. What you are building

Guestit Reservations: a standalone, multi-tenant reservation system for
restaurants — public booking pages for guests, a staff workspace, HQ
administration and a Guestit Admin console. You build all of it: database,
backend, worker, frontend and tests. Product overview:
`docs/product/PRODUCT-OVERVIEW.md`.

| Part | Technology (fixed, ADR 0014) |
|---|---|
| Backend | Node.js + TypeScript, NestJS modular monolith, REST |
| Background jobs | pg-boss in a separate NestJS worker |
| Database | PostgreSQL; Kysely for queries; **dbmate is the only migration tool** |
| Contracts | Zod schemas in `packages/contracts` → OpenAPI and a typed client |
| Frontend | React + Vite + TypeScript, TanStack Query; Dutch and English |
| Tests | Vitest, Supertest, Testcontainers (real PostgreSQL), Playwright |
| Delivery | Docker images, GitHub Actions, EU hosting |

Changing a technology needs an ADR and the product owner's approval.

**The third-party .NET system is not our backend.** It is an external source of
restaurant data, read through one isolated adapter (block B34). Never create
tasks to change it, and never assume its endpoints, authentication, formats or
sync abilities until they are documented (register DR-02).

## 3. Which document decides

1. `GUESTIT-IMPLEMENTATION-MASTER.md` — the decisions.
2. `docs/decisions/DECISION-REGISTER.md` — open items, applied
   interpretations, and every change against version 1.0.
3. The *v2.0 decision update* at the top of each `docs/features/FEAT-*` file —
   it overrides the rest of that file.
4. The canonical documents:

| Topic | Document |
|---|---|
| Build order and block definitions | `docs/implementation/BUILD-PLAN.md` |
| Features and acceptance | `docs/product/FEATURE-INVENTORY.md`, `docs/product/FEATURE-MATRIX.md` |
| Functional rules | `docs/product/PRODUCT-DECISIONS.md` |
| Architecture and its testable rules | `docs/architecture/ARCHITECTURE.md`, `docs/architecture/ARCHITECTURE-CONSTITUTION.md`, `docs/adr/` |
| Data model | `docs/database/DATA-MODEL.md` |
| API | `docs/api/API-CONTRACT.md` |
| Sign-in, roles, security | `docs/security/` |
| Tenancy and HQ | `docs/multistore/MULTI-TENANT-ARCHITECTURE.md` |
| Concurrency and time | `docs/architecture/CONCURRENCY-AND-TIME.md` |
| Integrations | `docs/integrations/EXTERNAL-RESTAURANT-DATA.md`, FEAT-008, FEAT-009 |
| AI import and optimizer | `docs/ai/` |
| Tests | `docs/testing/TEST-STRATEGY.md` |
| Deployment and configuration | `docs/operations/DEPLOYMENT-AND-OPERATIONS.md` |
| Review and approval | `docs/engineering/REVIEW-LOOP.md`, `docs/engineering/HUMAN-REVIEWS.md` |

5. `prototype/` shows proven behaviour only. It is Dutch, has no backend, and
   its sign-in is simulated. Never copy its code or its authentication.

If two documents contradict each other, **stop**: add the contradiction to the
register (or open a `documentation-defect` issue) and ask. Never pick a side
yourself.

## 4. How you build a block

1. **Check the Definition of Ready** in the build plan: prerequisites merged,
   the register items the block names resolved or explicitly deferred,
   nothing material unclear.
2. **Branch** `feature/BXX-<short-name>` from current `main`. One block per
   branch.
3. **Inspect before you change.** Search for an existing module, service,
   schema, component or test (`git grep`, the module list in
   `docs/architecture/ARCHITECTURE.md`). Extend what exists. Each of these
   exists exactly once: capacity rules, the time conversion, guest matching,
   the table-assignment write path, the onboarding service, notification
   sending, permission checks.
4. **Contract first**: Zod schemas in `packages/contracts`, then the generated
   OpenAPI document, then the code.
5. **Backend before the screens** that use it.
6. **Tests in the same block** — behaviour, including the negative cases. Never
   weaken, skip or delete a test to make it pass.
7. **Run locally**: `npm run verify`, plus the integration and E2E suites the
   block touches.
8. **Update in the same pull request**: contracts, affected documents,
   `DEVELOPMENT-STATUS.md`, the register for any new gap, and the
   documentation website (`python3 scripts/build_docs_site.py`; CI checks that
   it matches the documents).
9. **Commit locally** as `BXX: <what changes>`. Claude Code never pushes,
   never opens or merges a pull request and never changes GitHub settings
   (register DR-33): the product owner pushes the branch and opens the pull
   request `[BXX] <Block name>`.
10. **Report**: what changed, migrations, test results, remaining risks, the
    branch, the commit, and the exact push command for the product owner. Then
    wait for approval before starting the next block.

## 5. Approval and reviews (decision B21; register DR-16)

- **Normal block**: CI green → the product owner or a named delegate merges.
  While GitHub Actions is paused (register DR-38), the `npm run ci:local`
  summary in the pull request takes the place of CI; `NOT RUN` jobs are named.
- **High-risk block** (blocks B03, B04, B05, B06, B12, B13, B25, B26, B28, B30,
  and any destructive migration or data-deleting job): explicit written approval
  before merge.
- **Five human reviews** close the phases: #1 after block B16, #2 after block
  B15, #3 after block B28, #4 after block B25, #5 in block B26
  (`docs/engineering/HUMAN-REVIEWS.md`). No block
  of the next phase starts before the review is approved.
- An automated code review (`CODEX-REVIEW-GUIDE.md`) is recommended, not
  mandatory.
- **You never merge your own pull request**, and you never start the next
  phase on your own.

## 6. Stop and ask when

- a requirement is missing, unclear or contradicted;
- a block's Definition of Ready depends on an open register item;
- a migration is destructive or a job deletes data;
- an acceptance criterion turns out to be unachievable;
- you find a problem outside the block's scope (log it; do not widen scope);
- you disagree with a review on security, tenant isolation, capacity, data or
  money.

Record the question in `DEVELOPMENT-STATUS.md` and the register; do not fill
the gap with an assumption.

## 7. Rules you never break

- **The server decides.** Availability, capacity, permissions, status changes,
  idempotency and tenant isolation are enforced in the API and the database,
  never only in the browser.
- **Tenant isolation, three locks**: scope from the request context,
  repository filters, row-level security. Out of scope returns 404.
- **Every mutation** is authorized, idempotent (`Idempotency-Key`), audited and
  version-checked where it updates.
- **Time**: UTC instants plus the location's IANA zone and the stored local
  business date; reject non-existent times; ask for the occurrence of an
  ambiguous time (ADR 0016). Never use server time for restaurant logic.
- **No silent changes to bookings**: a confirmed table assignment is moved only
  by a staff action; configuration changes never move or cancel reservations.
- **Notifications never undo a reservation.** Jobs are enqueued in the same
  transaction as the change.
- **AI interprets, code writes.** Mask personal identifiers before any external
  AI call; model output is untrusted input.
- **Integrations are inbound only.** No writes to the .NET system or a POS;
  production switches stay off until the provider is verified.
- **Secrets and personal data** never appear in the repository, logs or error
  responses. Passwords use Argon2id; PINs and tokens are stored hashed.
- **Migrations** only through dbmate, reversible or marked with a reason,
  expand → migrate → contract (`docs/engineering/MIGRATION-STANDARD.md`).
- **Every visible text** comes from the locale files, in Dutch and English.
- **No unrequested refactoring**: every changed file is explained by the block.

## 8. Commands

Block B01 creates these; before B01 only the last two exist.

| Command | What it does |
|---|---|
| `npm ci` | install all workspaces |
| `docker compose up -d` | PostgreSQL, mail catcher, storage emulator, malware scanner |
| `npm run db:up` · `npm run db:types` | apply migrations · regenerate Kysely types |
| `npm run db:new <name>` · `npm run db:status` · `npm run db:down` | new migration · status · one step back |
| `npm run contracts:build` | generate OpenAPI and the typed client from Zod |
| `npm run dev` | api, worker and web in development mode |
| `npm run verify` | lint, typecheck and unit tests for every workspace |
| `npm run ci:local` | the CI jobs on this machine while GitHub Actions is paused (DR-38) |
| `npm run test:<suite>` · `npm run test:all` | one CI suite (`integration`, `contract`, `concurrency`, `security`, `tenant-isolation`, `migration`, `e2e`, `performance`) · everything |
| `python3 scripts/validate_docs.py` | documentation checks (links, build plan, register) |
| `python3 scripts/build_docs_site.py` | rebuild the documentation website `index.html` |

## 9. Status and honesty

- Specification status, handover status and implementation status are three
  different things. Nothing is "implemented" until code is merged, and nothing
  is "tested" until the test output exists.
- Never invent file paths, results, decisions or provider capabilities. Write an
  open question instead.
- Keep `DEVELOPMENT-STATUS.md` current at the end of every block and every
  session: block status, test results, blockers, next action.

## 10. Language

Code, comments, commits and documentation in English. The product UI is Dutch
by default with English selectable (locale files). The prototype stays Dutch as
reference material (`prototype/README-EN.md`).

## 11. New features after this handover

Version 2.0 is handover-002 (`docs/handover/HANDOVER-REGISTER.md`). A change
approved after it gets its own `docs/features/FEAT-<nnn>-<name>/` with a
`FEATURE-PROMPT.md` and a `FEATURE-HANDOVER.md`, marking every item EXISTING,
NEW, MODIFIED or UNCHANGED, and is handed over only when the product owner says
so. Implement only the change; never rebuild working functionality.
