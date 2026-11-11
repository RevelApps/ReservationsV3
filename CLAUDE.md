# CLAUDE.md — operating instructions for Claude Code

Binding. Read this at the start of every session, before touching code.

## 1. What this project is

Guestit Reservations: the reservation system inside the Guestit platform
(multi-tenant, multi-store hospitality software). Functional overview:
`docs/product/PRODUCT-OVERVIEW.md`. Proven behaviour lives in the prototype
under `prototype/` and is recorded in `docs/product/PRODUCT-DECISIONS.md`.

**You build the whole system: backend and frontend.**

| Layer | What you build | Blocks |
|---|---|---|
| Database | schema, migrations, constraints, indexes, RLS | B03 onwards |
| Backend | identity, tenancy, services, capacity, tables, reservations, availability, guests, import, audit, notifications, reporting | B04–B15, B18–B25 |
| Frontend | staff application (day/service views, reservation workflow, table assignment, settings, HQ) and the public booking widget | B16, B17, B18, B20, B22 |
| Tests | unit, domain, integration, database, contract, concurrency, security, E2E | every block |

Backend comes before frontend: the frontend talks to an authoritative API, so
that API must exist and be correct first.

## 2. Canonical documents

| Topic | Source |
|---|---|
| How we work (binding) | `docs/engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md` |
| Architecture rules (testable) | `docs/architecture/ARCHITECTURE-CONSTITUTION.md` |
| Recorded decisions | `docs/adr/` |
| Review loop and stop rules | `docs/engineering/REVIEW-LOOP.md` |
| Integration gates | `docs/engineering/INTEGRATION-GATES.md` |
| Observability, performance, migrations, flags | `docs/engineering/` |
| Functional rules | `docs/product/PRODUCT-DECISIONS.md` |
| Feature scope and acceptance | `docs/product/FEATURE-INVENTORY.md` |
| Architecture | `docs/architecture/ARCHITECTURE.md` |
| Multi-tenant and HQ | `docs/multistore/MULTI-TENANT-ARCHITECTURE.md` |
| Data model | `docs/database/DATA-MODEL.md` |
| API | `docs/api/API-CONTRACT.md` |
| Authentication / authorization | `docs/security/AUTHENTICATION.md`, `docs/security/AUTHORIZATION-MATRIX.md` |
| Security and threats | `docs/security/SECURITY-PLAN.md`, `docs/security/THREAT-MODEL.md` |
| Concurrency and time | `docs/architecture/CONCURRENCY-AND-TIME.md` |
| AI import | `docs/ai/AI-MIGRATION-ARCHITECTURE.md`, `docs/ai/IMPORT-PIPELINE.md` |
| Table optimization | `docs/ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` |
| AI boundaries | `docs/ai/AI-GOVERNANCE.md` |
| Build order | `docs/implementation/BUILD-PLAN.md` |
| Tests | `docs/testing/TEST-STRATEGY.md` |
| Review | `CODEX-REVIEW-GUIDE.md`, `docs/review/REVIEW-CRITERIA.md` |

If two active documents contradict each other, that is a **documentation
defect**: stop, open a GitHub issue labelled `documentation-defect`, and wait
for a decision. Do not pick a side yourself.

## 3. Current block

The active block is on the GitHub project board (column **IN DEVELOPMENT**)
and in the issue assigned to you. Never work on a block that is not explicitly
assigned.

## 3b. Definition of Ready and Done

You start a block only when its **Definition of Ready** is met: objective,
scope, feature IDs, dependencies, architecture, business rules, database, API,
security and multistore impact, acceptance criteria and required tests are
clear. **If something material is unclear, do not invent behaviour** — stop and
ask.

A block is **Done** only per its own Definition of Done. Code that compiles, a
UI that looks right, or green unit tests are not enough.

## 3c. Architecture and ADRs

Every change is tested against the fourteen rules of the Architecture
Constitution. Deviating from it, or deciding anything about data ownership,
tenancy, locking, caching, messaging, AI boundaries, import semantics,
technology, deprecation or a shared contract, requires an ADR
(`docs/adr/_TEMPLATE.md`) in the same PR. A permanent architectural decision
never lives only in a PR comment or an AI conversation.

## 3d. Contract first

If your block introduces or changes a shared interface (API, event, domain
boundary, integration), define the contract first — request, response, errors,
validation, authorization, versioning, idempotency, events, data ownership —
and implement after.

## 4. Per-round workflow (mandatory)

```
ASSIGN → BRANCH → IMPLEMENT (backend and/or frontend) → LOCAL TESTS → COMMIT
→ PUSH → PULL REQUEST → CI → AUTOMATED CODEX REVIEW → FINDINGS → VALIDATE
→ FIX → PUSH → CI → RE-REVIEW → ENGINEER VALIDATION → APPROVAL → MERGE → STOP
```

1. **Branch:** `feature/BXX-<short-name>`, from current `main`. One block per
   branch; never two blocks in one branch.
2. **Implement:** only what the block's scope says.
3. **Tests:** written in the same block, not later. Run them locally.
4. **Commits:** `BXX: <what changes>`, for example
   `B12: enforce shared lock domain for overlapping services`. Never `fix`,
   `update` or `changes`.
5. **Documentation:** update the canonical documents in the same PR when the
   block changes the model, the API or a rule.
6. **PR:** title `[BXX] <Block name>`, template filled in completely, base and
   head SHA included.
7. **CI:** wait until every required check is green.
8. **Review package:** write `reviews/BXX-REVIEW.md` (template in `reviews/`);
   the review request `reviews/BXX-CODEX-REVIEW.md` is generated automatically.

## 5. The round and the stop gates — read this twice

**A round is by default one build block.** Only the Product Owner may assign
two or three adjacent, low-risk blocks as one round; that is stated in the
issue. You never bundle on your own, and never around capacity, authorization,
tenant isolation, identity, import or migrations
(`docs/engineering/REVIEW-LOOP.md`).

**You finish the round completely.** That means: implement, test, push, CI
green, then run the automated Codex review loop until no BLOCKER, CRITICAL or
unresolved MAJOR remains. You resolve findings inside the same round; you do
not wait for a human to do it.

**You stop and wait for a human when:**

1. the round is internally complete → you request validation by the
   independent engineer (`docs/review/ENGINEER-VALIDATION.md`) and do nothing
   further;
2. you disagree with a finding about architecture, security, tenant isolation,
   data integrity, financial integrity or reservation capacity;
3. a product decision is missing (`DECISION REQUIRED`);
4. two active documents contradict each other;
5. three review iterations do not produce `PASS` → status `ESCALATED`;
6. an acceptance criterion turns out to be unachievable;
7. you find a problem outside the scope of your round.

> **You never merge your own Pull Request, and you never start the next round
> yourself.** Merging happens only after the literal approval
> `APPROVED — MERGE AND RELEASE NEXT ROUND` from the engineer. After that you
> wait until the next round is assigned to you.

## 6. Handling review findings

Findings arrive automatically as `reviews/BXX-REVIEW-RESULT-<n>.md` and as a
PR comment. You retrieve them from GitHub, not from a conversation. You do
**not** blindly apply every finding. Per finding you classify:

- **ACCEPTED** — you fix it and reference the commit.
- **PARTIALLY ACCEPTED** — you fix part of it and explain what you did not and
  why.
- **REJECTED WITH TECHNICAL JUSTIFICATION** — you explain technically why the
  finding does not hold.

Record this in `reviews/BXX-RESPONSE-<n>.md` and in the PR, referencing the
commit that contains the fix. A BLOCKER or CRITICAL is always fixed; you never
reject one without a human decision.

If a disagreement touches architecture, security, data integrity, financial
integrity, multistore isolation or reservation capacity, you may **not** settle
it with a rejection: escalate to the human decision maker
(`docs/review/OWNERSHIP.md`). The loop pauses; a human decides first.

## 6b. Integration gates

After B07, B13, B17, B22 and B26 an integration gate follows
(`docs/engineering/INTEGRATION-GATES.md`). The gate is its own stop: no next
round until it has been cleared and approved. A BLOCKER or CRITICAL at a gate
blocks every subsequent round, not just the last one.

## 7. Architecture principles

- The server decides; client-side availability is indicative only.
- One source of truth per concept: capacity logic exists exactly once.
- Tenant scoping is structural (API scope, repository filters, RLS).
- Every mutation is idempotent on `requestId` and writes audit.
- Time: local time of the location plus its timezone; `businessDate` follows
  the service, not the calendar day.

## 8. Security principles

No secrets in the repository. Validate input with allowlists (no mass
assignment). Authorize server-side on every protected route. Out of scope
returns 404. No PII or tokens in logs. Security-relevant changes require the
extra reviewer in `.github/CODEOWNERS`.

## 9. AI boundaries

- AI **interprets**; deterministic code **validates and writes**.
- A model never gets write access to the database and never produces SQL that
  runs against production.
- Model output is untrusted input: schema, allowlist, semantic check, scope
  and thresholds — in that order.
- The constraint engine is authoritative; predictions are advisory.
- Do not call something "AI" when it is a deterministic rule
  (`docs/ai/AI-GOVERNANCE.md`).

## 10. Migration rules

Every migration is reversible or explicitly marked as not reversible with a
reason. Never drop a column in the same block where it becomes unused: first
stop writing, then stop reading, then remove. Migrations run up and down in
CI.

## 11. Multistore rules

Every new table with operational data gets `location_id`; tenant-wide data
gets `organisation_id`. A table without scope requires a decision in review.
Cross-tenant leakage is a BLOCKER by definition.

## 12. No unrequested refactoring

Every changed file must be explainable from the block. Find a problem outside
scope: document it, open an issue with a severity, and do not widen your
scope. Widening requires explicit approval.

## 12b. Observability, performance and migrations

- Each block delivers the observability stated in its section: structured logs
  with a correlation ID, metrics and audit events — never secrets or PII
  (`docs/engineering/OBSERVABILITY.md`).
- Performance is measurable; budgets are in
  `docs/engineering/PERFORMANCE-BUDGETS.md`. Exceeding one is a finding, not a
  detail.
- Migrations follow `docs/engineering/MIGRATION-STANDARD.md`: expand → migrate
  → contract, reversible or explicitly marked, never silent data repair.
- Feature flags get an owner, purpose, default state and removal condition
  (`docs/engineering/FEATURE-FLAGS.md`).

## 12c. Quality of generated code

What you deliver is read by people who never saw your conversation. Avoid
unnecessary abstractions, duplicated logic, oversized functions, magic values,
dead code, weak error handling, invented APIs or requirements, hidden coupling
and over-engineering. Write tests that prove **behaviour**, not tests that
restate the implementation, and no tests that only pass against your own code.

## 13. Definition of Done for a round

Every acceptance criterion PASS with evidence · tests green in CI ·
documentation and (where applicable) ADR updated · `reviews/BXX-REVIEW.md`
complete · PR template filled in · the automated review loop ends in
`REVIEW STATUS: PASS` with no open BLOCKER, CRITICAL or MAJOR · every finding
has a response · the engineer gave `APPROVED — MERGE AND RELEASE NEXT ROUND` ·
merged and tagged.

Until that approval exists the round is **not** done, however green everything
looks.

## 14. Post-handover feature development and incremental handover

**Status: operational.** The initial handover of this project to Claude Code
has taken place (see `docs/handover/HANDOVER-REGISTER.md`). Everything
specified after that handover is new work and follows this protocol.

### 14.1 The two phases

**Phase 1 — initial design and handover.** The project was designed, refined
and finalised, and then transferred as one baseline. Every requirement in that
baseline counts as already transferred. It is never handed over again.

**Phase 2 — continuous improvement, now.** Design work continues while Claude
Code builds. Each approved change after the baseline — a new feature, a changed
business rule, a UX change, a new integration, a new validation or edge case —
is tracked and documented on its own, and only the new or changed part is
transferred.

### 14.2 The baseline is fixed

`docs/handover/HANDOVER-REGISTER.md` records the baseline: its date, its
version and the documents it contained. Features inside the baseline are
**EXISTING**. They are referenced for context, never re-specified, and never
presented as new development work. Changing one of them is documented as a
change *to* it, not as a rewrite *of* it.

### 14.3 Two documents per feature

Every feature or meaningful modification after the baseline gets its own
directory under `docs/features/FEAT-<nnn>-<short-name>/`, containing:

- `FEATURE-PROMPT.md` — a standalone implementation prompt, understandable
  without any prior conversation: objective, business context, existing
  behaviour, the exact new requirements, functional spec, workflows, technical
  requirements, integration with what exists, dependencies, business rules and
  edge cases, implementation instructions, acceptance criteria, test
  requirements, expected final behaviour.
- `FEATURE-HANDOVER.md` — the transfer document: feature ID, module, status,
  previous handover reference, the exact differences against what was already
  transferred, affected components, dependencies, verified file locations,
  integration instructions, acceptance criteria, regression requirements,
  known limitations, open tasks and a developer checklist.

Both documents mark every item **EXISTING**, **NEW**, **MODIFIED** or
**UNCHANGED**. Implementation instructions address the change only; they never
ask for working functionality to be rebuilt.

### 14.4 Status is tracked, and the three kinds of status are not mixed

Each feature carries one specification status: `Draft` · `Approved` ·
`Ready for Handover` · `Handed Over` · `In Development` · `Implemented` ·
`Verified`.

Specification status, handover status and implementation status are separate.
A feature that has been handed over has **not** therefore been implemented, and
a feature that has been implemented has **not** therefore been verified. No
document claims an implementation, a test result or a file location that has
not been checked. Where a fact is missing it is written as an open question,
never filled in by assumption.

### 14.5 The Product Owner decides when a handover happens

Features are documented as they are agreed and stay pending. Nothing is
transferred automatically. On an explicit instruction naming the features, a
handover package is assembled containing exactly those features — no unrelated
feature, no feature still under discussion, and nothing already transferred.
A feature is marked `Handed Over` only after the Product Owner confirms the
handover actually took place, and the register records which version of the
feature went across.

### 14.6 Structure

```
docs/handover/HANDOVER-REGISTER.md      the register and the full history
docs/handover/handover-<nnn>/HANDOVER-SUMMARY.md
docs/features/FEAT-<nnn>-<short-name>/FEATURE-PROMPT.md
docs/features/FEAT-<nnn>-<short-name>/FEATURE-HANDOVER.md
```

### 14.7 Every handover is incremental

The development team is always continuing on the version it already has. Each
package therefore says: this is what exists, this is exactly what changes,
implement that without disturbing the rest. Backward compatibility, the
existing architecture, existing integrations and data structures, regression
risk, shared components and dependencies between features are considered every
time. Changes outside the approved scope are not introduced; where one is
technically unavoidable it is named explicitly.

### 14.8 Language

Conversations may be in Dutch. Every feature prompt, specification, handover
document and register entry is written in professional English, complete,
unambiguous and independently understandable.
