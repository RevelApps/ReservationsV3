# Guestit Reservations

Reservation system for the Guestit platform: online booking for guests, daily
floor operations for the restaurant team, multi-tenant and multi-store.

**Status:** specification complete and approved; production implementation
starts at build block B01. The working prototype lives in `prototype/` and is
the functional specification.

## Scope of the implementation

Claude Code builds **the complete system: backend and frontend**.

- **Backend** — modular API: identity, tenancy, services, capacity, tables,
  reservations, availability, guests, import, audit, notifications, reporting,
  plus the database and its migrations.
- **Frontend** — the staff application (day and service views, reservation
  workflow, table assignment, settings, HQ) and the public booking widget for
  guests.

Both live in this repository and are built block by block in a fixed order
(`docs/implementation/BUILD-PLAN.md`). Backend-only blocks come first because
the frontend depends on a working, authoritative API.

## Start here

| You are… | Read |
|---|---|
| new to the project | `START-HERE.md` |
| implementing (Claude Code) | `CLAUDE.md` |
| reviewing (Codex) | `CODEX-REVIEW-GUIDE.md` |
| validating a finished round (engineer) | `docs/review/ENGINEER-VALIDATION.md` |
| looking for the rules | `docs/product/PRODUCT-DECISIONS.md` |
| looking for how we work | `docs/engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md` |
| looking for architecture rules | `docs/architecture/ARCHITECTURE-CONSTITUTION.md` |
| looking for the plan | `docs/implementation/BUILD-PLAN.md` |

## The three roles

| Role | Who | What it does |
|---|---|---|
| **Implementation engine** | Claude Code | builds backend and frontend, writes tests, updates docs, opens the PR |
| **Quality control** | Codex | independent automated review of the real diff, inside the round |
| **System of record** | GitHub | code, specs, issues, branches, commits, PRs, CI, reviews, decisions, releases |

Humans remain responsible for product decisions and for the approval that
releases a round.

## How a round runs

One round at a time (by default one build block). Claude Code finishes the
round **completely**: branch → implementation with tests → push → PR → CI →
automated Codex review loop → fixes → until nothing blocking remains.
**Then** an independent engineer validates and approves; only after
`APPROVED — MERGE AND RELEASE NEXT ROUND` is the PR merged and the next round
released.

## Layout

```
docs/       canonical documentation (engineering, product, architecture, adr,
            api, database, security, ai, multistore, testing, implementation,
            review)
reviews/    review packages and results per build block
scripts/    validation and review-loop tooling
prototype/  the approved prototype with 1,230 automated checks
archive/    historical, non-normative material
.github/    workflows, PR and issue templates, CODEOWNERS
src/        production code (backend + frontend, created from B02 onwards)
tests/      production tests (created from B02 onwards)
```

## Run the checks locally

```bash
python3 scripts/validate_docs.py --junit     # 114 checks + machine-readable report
cd prototype/tests && python3 alles.py       # prototype suite (Playwright + Chromium)
```

## House rules

- If it is not in GitHub, it is not part of the controlled implementation state.
- No round continues to the next one on its own.
- Builder and reviewer are never the same AI context; a human validates when
  the round is internally finished.
- AI interprets; deterministic code validates and writes.
- Integration gates follow B07, B13, B17, B22 and B26 and block every
  subsequent round until cleared.

**Language:** the handover is entirely in English — documentation, workflows,
scripts, templates. The prototype in `prototype/` stays in Dutch on purpose:
it is frozen reference material whose 1,230 checks assert on its exact Dutch
strings, and the production system is written in English from scratch from B01
onwards. `prototype/README-EN.md` explains how to read it, lists the recurring
Dutch terms, and records why a mechanical translation was attempted and
rejected.
