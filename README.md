# Guestit Reservations

A standalone, multi-tenant reservation system for restaurants: public booking
pages for guests, a staff workspace, HQ administration and a Guestit Admin
console.

**Status:** Phase 0 approved; block B01 (platform setup) delivers the
monorepo, the local environment and the health endpoints. Progress:
`DEVELOPMENT-STATUS.md`.

| You want to… | Open |
|---|---|
| understand the project and what comes first | `FINAL-HANDOVER.md` |
| start development | `START-HERE.md` |
| work as Claude Code | `CLAUDE.md` |
| see where things stand | `DEVELOPMENT-STATUS.md` |
| read the approved decisions | `GUESTIT-IMPLEMENTATION-MASTER.md` |
| see open items and changes | `docs/decisions/DECISION-REGISTER.md` |
| browse everything with search | `index.html` (open in a browser) |

## Layout

```
GUESTIT-IMPLEMENTATION-MASTER.md   the approved decisions (wins over everything else)
docs/                              the specification, by topic
docs/features/                     FEAT-001 … FEAT-009
prototype/                         approved prototype — reference only, Dutch
reviews/                           review records, created during the build
scripts/                           documentation checks and CI helpers
archive/                           superseded material, not normative
.github/                           CI workflows, templates, CODEOWNERS
index.html                         the documentation website
apps/api/                          NestJS HTTP API
apps/worker/                       NestJS background worker (pg-boss from block B07)
apps/web/                          React + Vite app: staff entry (index.html) and public booking entry (book.html)
packages/contracts/                Zod contracts → openapi/openapi.json and openapi/schema.d.ts
packages/observability/            redaction list, correlation ids, JSON logger, error-reporting port (api, worker, web)
Dockerfile                         images: --target api | worker | web, tagged with the commit SHA
db/migrations/                     dbmate SQL migrations (the only migration tool)
```

## Technology

Node.js + TypeScript (NestJS), PostgreSQL (Kysely, dbmate), pg-boss, React +
Vite + TypeScript (TanStack Query), Zod contracts with OpenAPI; tests with
Vitest, Supertest, Testcontainers and Playwright; Docker and GitHub Actions;
hosted in the EU. The third-party .NET system is an external data source only.

## Development

Requirements: **Node.js 26.13.1** (`.nvmrc`; `engine-strict` refuses other
versions — use `nvm use` or `fnm use`), npm 11, **Docker** (local services and,
from block B03, Testcontainers), Git.

```bash
npm ci                      # install every workspace
cp .env.example .env        # local configuration (development defaults only)
docker compose up -d        # PostgreSQL 16, mail catcher (:8025), S3 emulator, ClamAV
npm run db:up               # apply migrations (dbmate)
npm run db:seed             # demo tenants (block B04) and a demo staff user, administrator of the first tenant (blocks B05, B06; its password is shown once)
npm run dev                 # api :3000, worker (jobs; emails to the mail catcher, block B07), web :5173 (staff /, public /book.html)
curl localhost:3000/health  # {"status":"ok","version":…,"commitSha":…}
npm run verify              # lint, typecheck, unit tests — run before every change
npm run test:contract       # Supertest against the API
npm run test:e2e            # Playwright (first time: npx playwright install chromium in apps/web)
```

Every command: `CLAUDE.md` § 8. Pinned versions and the suite naming rule:
`docs/engineering/TOOLCHAIN.md`. If port 5432 is already taken, set
`POSTGRES_PORT` in `.env` and adjust the two database URLs.

## Language

Code and documentation in English. The product is Dutch by default with
English selectable. The prototype stays Dutch (`prototype/README-EN.md`).
