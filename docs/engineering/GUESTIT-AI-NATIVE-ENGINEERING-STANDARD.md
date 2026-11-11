# Guestit AI-Native Engineering Standard v1.0

Canonical. It applies first to Reservations (the pilot) and then to every
Guestit system: CMS, POS, KDS, Kiosk, QR Ordering, eMenu, Payments, Reporting,
Forecasting, AI services, HQ and the mobile apps.

A project may **extend** this standard, never silently weaken it. Every
approved exception is documented, with reason, owner and end date.

## Why

Guestit uses AI to build more without losing control. The goal: higher speed,
fewer defects, independent verification, strong traceability,
reproducibility, less dependence on individuals, consistent architecture and
workable remote collaboration.

**Guestit does not optimise for the volume of AI-generated code, but for the
amount of correct, maintainable, independently verified production
functionality delivered per unit of engineering effort.**

## The lifecycle

```
SPECIFY → BUILD → TEST → PUSH → REVIEW → CORRECT → APPROVE → MERGE
→ OBSERVE → LEARN
```

## The three engines

| Engine | Role | Never |
|---|---|---|
| **Claude Code** | implementation: backend, frontend, database, tests, docs | merge its own work, start the next round, redefine requirements |
| **Codex** | independent quality control inside the round | rewrite the implementation |
| **GitHub** | system of record and evidence layer | be bypassed by chat, email or local files |

Humans decide on product and release.

## The 24 principles

1. **GitHub is the system of record.** If information is needed to
   understand, reproduce, review, continue or audit, it lives in GitHub — not
   in a chat, inbox, laptop or someone's memory.
2. **AI increases capacity, not accountability.** The submitting developer is
   responsible for AI-generated code as if they wrote it.
3. **The Product Owner owns product intent.** AI and engineers do not resolve
   product ambiguity by inventing behaviour.
4. **Independent review is mandatory**, in two layers. Inside the round an
   **automated** review runs in a different AI context than the builder (three
   iterations maximum). Afterwards a **human** validates the result and
   approves. The builder never merges their own work. See `REVIEW-LOOP.md`.
   (Guestit Reservations has an approved exception; see below.)
5. **Definition of Ready.** Critical implementation does not start while
   essential requirements are ambiguous.
6. **Definition of Done.** Code that compiles is not done; see below.
7. **Contract first.** Shared interfaces (API, events, domain boundaries,
   integrations) are defined before implementation.
8. **Small, coherent changes.** One reviewable block beats a mountain of code.
9. **Architecture is explicit** and lives in `ARCHITECTURE-CONSTITUTION.md`.
10. **ADRs preserve the reasoning** behind significant choices (`docs/adr/`).
11. **CI enforces the gates**; manual discipline is not a gate.
12. **Test by risk:** unit, domain, integration, database, concurrency,
    security, contract and E2E in the right mix.
13. **Regression protection:** a serious defect produces a test that prevents
    recurrence.
14. **Integration gates:** green blocks one by one do not prove a coherent
    system; a wider review follows at fixed points (for Reservations: the five
    human reviews, `HUMAN-REVIEWS.md`).
15. **Migrations are production code** and get the same scrutiny.
16. **Concurrency is designed**, not hoped for.
17. **Observability ships with the functionality**, not after it.
18. **Performance is measurable** or it is an opinion.
19. **Feature flags** have an owner, purpose, default state and removal
    condition.
20. **AI-generated code meets the same or higher standards** as hand-written
    code and must be readable without the original conversation.
21. **Security is continuous**, not a final phase. Cross-tenant leakage is
    always CRITICAL.
22. **No uncontrolled refactoring:** every changed file is explainable from
    the current work.
23. **Remote-first:** the system works without a shared location and without
    private conversations.
24. **Production feedback returns** as issues, tests, ADR changes or product
    improvements.

## Round and approval

A **round** is the unit finished autonomously: by default one build block.
Keeping blocks small is a quality measure, not administration: short sessions
and small diffs demonstrably produce fewer invented assumptions, less
duplication and fewer hollow tests. Bundling two or three low-risk blocks is a
Product Owner decision, never the builder's.

A round is only done after human approval. Green CI and a green automated
review mean **ready for validation**, not done.

## Definition of Ready (minimum)

Objective · scope · feature IDs · dependencies · architecture references ·
relevant business rules · database impact · API impact · security impact ·
multistore impact · acceptance criteria · required tests.

## Definition of Done (minimum)

Approved functionality implemented · acceptance criteria demonstrably met ·
required tests green · regression impact checked · documentation updated ·
migration safety checked · security checked · observability present where
required · CI green · review completed · blocking findings resolved ·
authorized approval · merged.

## Responsibilities

| Role | Decides on | Not on |
|---|---|---|
| Product Owner | product intent, business rules, priority, trade-offs, acceptance of major choices | technical execution |
| Developer | implementation, local validation, Git discipline, response to findings | product intent |
| Claude Code | implementation within scope, tests, documentation, accepted corrections | silently changing requirements or architecture, bypassing security, skipping tests or gates, starting the next round, unrequested refactoring |
| Codex | independent judgement of the real implementation | rewriting the implementation |
| Authorized human | product and release decisions | — |

## Engineering metrics

Measure: cycle time per build block and per PR, number and severity of review
findings, rework, escaped defects, regression rate, CI stability, deployment
success, production incidents and architecture compliance.

Do **not** measure productivity as lines of code, number of commits, number of
prompts or hours of AI usage. Speed without quality is not productivity.

## Production feedback

`BUILD → RELEASE → OBSERVE → LEARN → IMPROVE`. Signals from monitoring,
support, crashes, performance, user behaviour, reservation anomalies, failed
imports and security events become issues, regression tests, ADR changes or
product improvements.

## Approved project exceptions

| Project | Exception | Reason | Owner | Since · until |
|---|---|---|---|---|
| Guestit Reservations | Principle 4: the automated review per block is recommended but optional; a normal block is merged by the product owner or a named delegate once tests, lint and types are green; high-risk blocks need explicit approval; five human reviews close the phases | decision B21 of 2026-11-11 (`../../GUESTIT-IMPLEMENTATION-MASTER.md`); details applied as register DR-16 | product owner | 2026-11-11 · no end date set; confirm or change through DR-16 |
