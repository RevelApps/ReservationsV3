# 0014 — Technology stack

- **Status:** Accepted, amended by 0019 (jobs processed by the api process) · **Date:** 2026-11-11 · **Owner:** Product Owner + Architecture
- **Affects:** all blocks

## Context
Version 1.0 fixed PostgreSQL and a React + TypeScript + Vite frontend but left
the backend to a discovery of the existing Guestit backend. With a standalone
application (ADR 0013) the stack is decided directly (decisions T1–T6, T14).

## Decision
- **Backend:** Node.js + TypeScript with **NestJS** — modular controllers,
  services and dependency injection; REST endpoints (T1).
- **Database access:** **Kysely** (type-safe SQL); **dbmate** is the only
  migration authority, with versioned plain-SQL migrations (T2).
- **Contracts:** schema-first **Zod** schemas in a shared package; OpenAPI and the
  typed frontend client are generated from them; runtime validation in the
  backend; contract tests (T3).
- **Repository:** one **npm workspaces** monorepo — `apps/web` (React + Vite,
  TanStack Query), `apps/api` (NestJS HTTP), `apps/worker` (NestJS job
  consumers), `packages/contracts`, `db/` (dbmate migrations and seeds),
  `docs/` (T4).
- **Tests:** Vitest, Supertest, Testcontainers with real PostgreSQL, Playwright
  (T5).
- **Background jobs:** **pg-boss** on PostgreSQL in separate worker processes;
  retries with backoff, idempotency, dead-letter handling; jobs enqueued in the
  same transaction as the change that causes them (T6).
- **Delivery:** Docker images and GitHub Actions; web, api and worker deployable
  independently; isolated staging; approved promotion to production (T14).

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Fastify or Express without a framework | structure for modules, guards and validation would be hand-built and drift over 37 blocks |
| Prisma or TypeORM | own migration systems clash with dbmate; row-level security is awkward |
| BullMQ with Redis | an extra server to run, secure and back up |
| Contract generated after the code | the contract would follow mistakes instead of preventing them |
| Separate repositories | contracts drift between backend and frontend |

## Consequences
**Positive:** one language end to end; contracts shared by construction; one
database to operate.
**Negative or cost:** Docker is required for tests (Testcontainers) and local
development.
**What this blocks or enforces:** migrations only through dbmate; no ORM-managed
schema; no Redis; versions pinned in block B01 and recorded in the repository.
