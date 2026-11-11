# Final handover report — Guestit Reservations v1.0

**GitHub native · AI-Native Engineering Standard v1.0 · Claude Code builds
backend and frontend · Codex is quality control**

This is the last documentation package before implementation. After
independent approval the next action is: set up or update the GitHub
repository and run **B01 — Backend Discovery**. No production code was written
in this round and B01 was not started.

## 1. What Claude Code builds

The complete system, in this repository, block by block:

| Layer | Content | Blocks |
|---|---|---|
| Database | schema, migrations, constraints, indexes, RLS | B03 onwards |
| Backend | identity, tenancy, services, capacity, tables, constraint engine, reservations, availability, API, guests, import, optimizer, audit, notifications, reporting | B04–B15, B18–B25 |
| Frontend | staff application (day and service views, reservation workflow, table assignment, recommendations, settings, HQ) and the public booking widget | B16, B17, B18, B20, B22 |
| Tests | unit, domain, integration, database, contract, concurrency, security, component, E2E | every block |

Backend comes before frontend: the frontend consumes an API that must be
authoritative first. Every block in `docs/implementation/BUILD-PLAN.md` names
its layer, and the validator enforces that.

## 2. The three engines

| Engine | Role | Boundary |
|---|---|---|
| **Claude Code** | implementation: backend, frontend, database, tests, documentation | never merges its own PR, never starts the next round, never redefines requirements |
| **Codex** | independent quality control: automated review of the real diff inside the round | never rewrites the implementation |
| **GitHub** | system of record: code, specification, issues, branches, commits, PRs, CI, reviews, decisions, releases | if it is not here, it is not part of the controlled state |

Humans decide on product and release. The independent engineer validates a
finished round and gives `APPROVED — MERGE AND RELEASE NEXT ROUND`.

## 3. The operating model per round

```
Round assigned → Claude Code implements + tests → push → PR → CI
→ automated Codex review (max 3 iterations) → Claude Code resolves findings
→ round internally complete → engineer validates → APPROVED → merge + tag
→ next round released
```

A round is by default one build block. Blocks are deliberately small: short
sessions and small diffs demonstrably produce fewer invented assumptions, less
duplication and fewer hollow tests. The Product Owner may bundle two or three
adjacent low-risk blocks — never around capacity, authorization, isolation,
identity, import or migrations, and never across an integration gate.

The loop stops for a human when: there is disagreement about architecture,
security, tenant isolation, data integrity, financial integrity or capacity ·
a product decision is missing · documentation contradicts itself · three
iterations produce no PASS (`ESCALATED`) · an acceptance criterion proves
unachievable · a finding falls outside the round's scope. Integration gates
G1–G5 are always judged by a human.

## 4. Consolidation and language

| What | Result |
|---|---|
| Language | the whole handover is in English; the prototype and its 1,230 checks stay Dutch as evidence, with a reading guide in `prototype/README-EN.md` |
| Structure | documentation per topic under `docs/`, root files for the three roles, `archive/` for non-normative history |
| Canonical hierarchy | `CLAUDE.md` §2 names one source per topic; a conflict is a documentation defect and implementation stops |
| Validation | `scripts/validate_docs.py` checks structure, blocks, dependencies, features, links, anchors — and that the documentation is in English |

## 5. RC2 findings resolved

| # | Original problem | Resolution | Canonical source |
|---|---|---|---|
| 1 | Build order with invalid or outdated block references | exactly B01–B26, dependencies backwards and acyclic | `BUILD-PLAN.md` |
| 2 | Import rollback could overwrite human changes | version-safe contract; skipped rows are reported | ADR 0006, B25 |
| 3 | Guest identity: email **or** phone = merge | linking ≠ merging; one signal is never enough; conflicting evidence is a conflict | B08, `AI-MIGRATION-ARCHITECTURE.md` §6 |
| 4 | Capacity unprotected across overlapping services | shared lock domain with fixed ordering plus exclusion constraint | ADR 0003, B12 |
| 5 | Two sources for table assignment | `TableAssignment` canonical, the reservation column derived | ADR 0004, B18 |
| 6 | Optimizer plan could apply partially | atomic application with revalidation; `STALE_PLAN` on deviation | B19 |
| 7 | "Schema-valid" confused with "semantically valid" | semantic sample validation; nonsense drops to LOW and goes to review | ADR 0005, B23 |
| 8 | Review template without evidence obligations | repository, PR, base/head SHA, tests, CI output and machine-readable artifacts required | PR template, `reviews/`, `scripts/check_pr.py` |
| 9 | A 34-block structure | exactly 26, logically consolidated, nothing functional dropped | `BUILD-PLAN.md` |

## 6. The 26 blocks

| Block | Purpose | Layer | Depends on | CI | Gate |
|---|---|---|---|---|---|
| B01 | Backend discovery and gap analysis | analysis | — | docs-validate | — |
| B02 | Repository, CI, documentation validation | tooling | B01 | build, lint, unit | — |
| B03 | Database foundation and migrations | database | B02 | unit, migration | — |
| B04 | Tenancy and isolation | backend | B03 | integration, tenant-isolation | — |
| B05 | Identity and passwordless auth | backend | B04 | integration, security | — |
| B06 | Authorization | backend | B05 | integration, security | — |
| B07 | Audit foundation | backend | B06 | integration, security | **G1** |
| B08 | Guest domain and identity rules | backend | B07 | integration, tenant-isolation | — |
| B09 | Services, channel policy, businessDate | backend | B04 | unit, integration | — |
| B10 | Floor model | backend | B09 | unit, integration | — |
| B11 | Constraint engine | backend | B10 | unit, integration | — |
| B12 | Capacity and concurrency | backend | B11, B08 | integration, concurrency | — |
| B13 | Reservation domain | backend | B12 | integration, concurrency | **G2** |
| B14 | Availability service | backend | B13, B11 | integration, contract | — |
| B15 | Reservation API | backend | B14 | contract, concurrency, security | — |
| B16 | Frontend shell | frontend | B15 | build, unit, e2e-smoke | — |
| B17 | Reservation workflow (UI) | frontend | B16 | unit, e2e | **G3** |
| B18 | Table assignment (source of truth) | backend + frontend | B17 | integration, concurrency, e2e | — |
| B19 | Optimizer: scoring and atomic plan | backend | B18 | integration, concurrency | — |
| B20 | Optimizer: advice, locks, decision log | backend + frontend | B19 | integration, e2e | — |
| B21 | Reporting, KPIs, predictions | backend | B20 | integration, contract | — |
| B22 | HQ, settings, notifications | backend + frontend | B06, B17 | integration, tenant-isolation, e2e | **G4** |
| B23 | Import: source, parsing, AI mapping | backend | B17 | integration, security | — |
| B24 | Import: resolution, validation, preview | backend + frontend | B23 | integration, security | — |
| B25 | Import: write, rollback, reconciliation | backend | B24 | integration, concurrency, security | — |
| B26 | Hardening, performance, regression, readiness | full stack | B21, B22, B25 | full-regression, security, performance, e2e-all | **G5** |

## 7. Security, observability and performance

Security: three locks for tenant isolation, 404 out of scope, server-side
authorization, passwordless identity with hashed single-use tokens,
append-only audit, no secrets in the repository, and the hard AI boundary.
Cross-tenant leakage is always CRITICAL.

Observability: per critical flow structured logs with a correlation ID,
metrics, audit events and domain events; never tokens or PII.

Performance: nine measurable budgets with their measurement method; the
optimizer has a hard time limit with fallback.

## 8. Machine validation

`python3 scripts/validate_docs.py --junit` → **135 PASS, 0 FAIL**.
Machine-readable: `build/validation-report.json` and
`validation-report.xml`.

Checked: required files · exactly 26 blocks B01–B26 without gaps · no legacy
block ids · all 26 mandatory sections per block · Definition of Ready,
Definition of Done and a STOP gate with the prescribed wording · every block
names its layer · dependencies exist, point backwards and are acyclic ·
integration gates defined and referenced · all feature ids defined, mapped to
a block and a test · internal links · no stray work markers · the Engineering
Standard, the constitution (14 rules) and the ADRs complete and indexed ·
CLAUDE.md, the Codex guide and the PR template contain the required elements ·
the review loop with its iteration limit and escalation · engineer validation
with its three outcomes · **and that the documentation, the workflows and the
scripts are in English**.

## 9. Consistency audit from a new developer's view

| Question | Answer | Source |
|---|---|---|
| Do I know what to build? | yes | `docs/product/`, the block in `BUILD-PLAN.md` |
| Do I know I build backend *and* frontend? | yes | README, START-HERE, CLAUDE.md, the Layer column per block |
| Do I know what **not** to build? | yes | scope and out-of-scope per block; no unrequested refactoring |
| Do I know the order? | yes | B01→B26 with dependencies and gates |
| Do I know the authoritative documents? | yes | `CLAUDE.md` §2 |
| Do I know the database and API contracts? | yes | `docs/database/`, `docs/api/` |
| Do I know the security and multistore boundaries? | yes | `docs/security/`, `docs/multistore/`, ADR 0002 |
| Do I know the AI boundaries? | yes | `docs/ai/AI-GOVERNANCE.md`, ADR 0005 |
| Do I know how to test? | yes | `docs/testing/TEST-STRATEGY.md` |
| Do I know when a block may start and when it is done? | yes | Definition of Ready / Done per block |
| Do I know what I handle myself and when to stop? | yes | `docs/engineering/REVIEW-LOOP.md` |
| Can Codex review independently, and can someone reproduce it? | yes | `CODEX-REVIEW-GUIDE.md`, repo + PR + base/head SHA |
| Can the project continue without this AI conversation? | yes | everything is in the repository |

## 10. Remaining risks

1. **Thirteen open product decisions** (D1–D13,
   `docs/implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md`), each tied to the
   block it blocks and repeated in that block's Definition of Ready.
2. **The existing backend has not been inspected.** Every reuse assumption
   (ADR 0001, the B01 classifications) must be tested in B01; the outcome may
   make blocks shrink or split. If that changes the 26, it is an explicit
   Product Owner decision, never a silent adjustment.
3. **CODEOWNERS and branch protection** contain placeholders that must be set
   in GitHub, including the required `codex-review` check and mandatory
   approval by an independent engineer.
4. **The automated review loop needs one connection:** the review provider.
   Two routes are prepared in `.github/workflows/codex-review.yml` — Codex code
   review in GitHub (install for the organisation or repository; no API key in
   CI, recommended) or `openai/codex-action` with an `OPENAI_API_KEY` secret
   when you want to steer the review with your own prompt. Pick one in B02 and
   record it in an ADR. Until one is connected the review step fails visibly,
   so a round cannot slip through unreviewed.
5. **CI workflows are designs**: they run for real from B02 onwards.
6. **Not proven in the prototype:** Safari, Firefox, physical devices, DST,
   real concurrency and scale beyond 1,000 reservations per day.

## 11. Readiness

| Aspect | Verdict | Basis |
|---|---|---|
| Documentation ready | **YES** | 135 checks PASS; one canonical source per topic; all in English |
| Engineering Standard ready | **YES** | standard + constitution + 7 ADRs, anchored in CLAUDE.md, the Codex guide and the PR template |
| GitHub ready | **YES** (bar two actions) | structure, templates, workflows, branch and board policy; teams and protection still to be set |
| Claude Code ready | **YES** | `CLAUDE.md` with full-stack scope, DoR/DoD, stop gates and the findings protocol |
| Codex review ready | **YES** (bar the provider connection) | guide, templates and the loop in CI |
| Engineer validation ready | **YES** | `docs/review/ENGINEER-VALIDATION.md` with ten questions and three outcomes |
| Remote development ready | **YES** | repository access plus this documentation is enough for both roles |
| B01 ready | **YES** | complete block definition; no code required |
| B02 ready | **NO** | only after independent approval of B01; the discovery determines its content |

**Conclusion:** this package can become the repository and B01 can be
assigned. After that, documentation design stops and controlled
implementation begins.
