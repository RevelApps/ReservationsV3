# START HERE — Guestit Reservations

For humans. Ten minutes of reading tells you what this project is and how we
work.

## 1. What we are building

A reservation system for restaurants, part of the Guestit platform. Guests
book online; the team runs the day at the host stand: arrivals, tables,
waitlist, walk-ins and capacity per service. The system is multi-tenant and
multi-store: one organisation (HQ) with one to hundreds of locations.

More detail: `docs/product/PRODUCT-OVERVIEW.md`.

## 2. What already exists

An **approved prototype** in `prototype/`: a single HTML file you open in a
browser, backed by 1,230 automated checks. That prototype is the functional
specification — not production code. The production system still has to be
built, and that is **both the backend and the frontend**.

## 3. Who does what

```mermaid
flowchart LR
  PO[Product Owner<br/>intent and decisions] --> GH[(GitHub<br/>system of record)]
  CC[Claude Code<br/>implementation engine<br/>backend + frontend] --> GH
  GH --> CX[Codex<br/>quality control<br/>automated review]
  CX --> GH
  GH --> EN[Independent engineer<br/>validates and approves]
  EN --> GH
```

- **Claude Code builds.** Backend services, database and migrations, API,
  staff frontend and the public booking widget — all of it.
- **Codex checks.** An independent automated review of the actual diff, inside
  the round, with findings recorded in GitHub.
- **GitHub holds the truth.** Code, specification, issues, branches, commits,
  PRs, CI results, review findings, decisions and releases.
- **A human approves.** Only after an engineer validates the finished round is
  anything merged.

## 4. Repository layout

```
CLAUDE.md                 instructions for Claude Code (the builder)
START-HERE.md             this file
CODEX-REVIEW-GUIDE.md     instructions for Codex (the reviewer)
README.md                 short introduction
SECURITY.md               security policy and reporting
CHANGELOG.md              releases and changes
docs/                     canonical documentation per topic
reviews/                  review packages and results per build block
scripts/                  validation and review-loop tooling
prototype/                the approved prototype and its tests
archive/                  historical, non-normative material
.github/                  workflows, PR and issue templates, CODEOWNERS
src/                      production code: backend and frontend
tests/                    production tests
```

## 5. How we work: the Engineering Standard

Guestit works AI-native: Claude Code implements, Codex reviews independently,
humans decide. The rules live in
`docs/engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md`, the architecture
rules in `docs/architecture/ARCHITECTURE-CONSTITUTION.md`, and recorded
decisions in `docs/adr/`. Reservations is the first pilot of this model.

The core idea: **we do not optimise for how much AI code is produced, but for
how much correct, maintainable, independently verified functionality is
delivered per unit of engineering effort.**

## 6. The 26-block model

Implementation is split into **26 build blocks**, B01 through B26
(`docs/implementation/BUILD-PLAN.md`). Each block is a milestone you can
build, test, review and merge. The order is dependency-safe: no block uses
something that is built later.

B01 is **backend discovery**: first find out what the existing Guestit backend
already has. B02 may not start until B01 is approved. Backend blocks come
before frontend blocks (B16 onwards) because the frontend needs an
authoritative API.

## 7. How a round runs

```mermaid
flowchart LR
  A[Issue: round assigned] --> B[Claude Code builds + tests]
  B --> C[push → PR → CI]
  C --> D[Automated Codex review]
  D -->|findings| E[Claude Code fixes]
  E --> C
  D -->|no blockers| F[Round internally complete]
  F --> G[Engineer validates]
  G -->|APPROVED| H[merge + tag + next round]
  G -->|CHANGES REQUESTED| B
```

Claude Code finishes the round **completely** — building, testing, CI and the
automated Codex loop — before a human is involved. A round is by default one
build block. Blocks are deliberately small because that protects the quality
of generated code; the Product Owner may bundle two or three low-risk blocks,
but never around capacity, authorization, isolation, identity, import or
migrations.

## 8. Integration gates

Twenty-six green blocks do not prove a coherent system. After B07, B13, B17,
B22 and B26 a broader check follows: cross-block consistency, architecture
drift, security, multistore, concurrency, observability, performance and the
full regression suite (`docs/engineering/INTEGRATION-GATES.md`). A human
always reviews a gate.

## 9. Approval

A round is done when: every acceptance criterion passes with evidence, CI is
green, the automated review loop ends in `REVIEW STATUS: PASS` with no open
BLOCKER, CRITICAL or MAJOR, and the engineer gives
`APPROVED — MERGE AND RELEASE NEXT ROUND`. Only then is it merged.

Claude Code never merges its own PR and never starts the next round by itself.
If the loop stalls — disagreement about architecture, security, isolation,
data integrity or capacity, a missing product decision, or three iterations
without PASS — it stops immediately and a human decides
(`docs/engineering/REVIEW-LOOP.md`).

## 10. Where to begin

1. This file.
2. `docs/product/PRODUCT-OVERVIEW.md` — what the product does.
3. `docs/implementation/BUILD-PLAN.md` — the block you are assigned.
4. `CLAUDE.md` if you build, `CODEX-REVIEW-GUIDE.md` if you review,
   `docs/review/ENGINEER-VALIDATION.md` if you approve.
5. `docs/implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md` — open decisions
   that block specific blocks.

**Language:** the handover is in English. The prototype and its test suite are
in Dutch (`prototype/README-EN.md` explains how to read them).
