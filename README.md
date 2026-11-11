# Guestit Reservations

A standalone, multi-tenant reservation system for restaurants: public booking
pages for guests, a staff workspace, HQ administration and a Guestit Admin
console.

**Status:** documentation v2.0 (2026-11-11), approved. No production code yet;
development starts with Phase 0 and block B01.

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
apps/ packages/ db/                production code — created from block B01
```

## Technology

Node.js + TypeScript (NestJS), PostgreSQL (Kysely, dbmate), pg-boss, React +
Vite + TypeScript (TanStack Query), Zod contracts with OpenAPI; tests with
Vitest, Supertest, Testcontainers and Playwright; Docker and GitHub Actions;
hosted in the EU. The third-party .NET system is an external data source only.

## Language

Code and documentation in English. The product is Dutch by default with
English selectable. The prototype stays Dutch (`prototype/README-EN.md`).
