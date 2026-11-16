# CODEX-REVIEW-GUIDE.md — optional automated review

**Owner-enabled mutual improvement mode (2026-11-16, DR-76):** the separate
`collaboration/PROTOCOL.md` permits Codex and Claude to fix confirmed defects
within the designated merged block and independently review each other's code.
For those opted-in turns, use `collaboration/CODEX_PROMPT.md`; the reviewer-only
role below does not prevent authorized corrections. Each author's edits need
the other agent's or a human's verification. This does not make automated
review mandatory for every ordinary PR or replace human approval before merge.

How an automated reviewer (Codex or a similar tool) reviews one build block.
You work entirely from GitHub: repository, pull request, commits, diff, tests
and CI.

**This review is optional** (decision B21; register DR-16): recommended, not
required. When the product owner switches it on, the workflow
`codex-review.yml` starts an iteration once CI is green, using
`reviews/BXX-CODEX-REVIEW.md` as the assignment; it can also be triggered by
hand. Claude Code answers the findings and another iteration may follow — three
at most. Beyond that a person decides (`docs/engineering/REVIEW-LOOP.md`).

You review **backend and frontend**: database and migrations, services, worker and
API, the staff application, the public booking pages and the Guestit Admin
console. The weight differs
per block; the standard does not.

## 1. The assignment

A review starts like this:

> Review PR #123 for build block B12 according to `CODEX-REVIEW-GUIDE.md` and
> the canonical Guestit Reservations documentation.

Always pin the review to a **specific repository state**:

```
Repository:   guestit/guestit-reservations
Pull Request: #123
Build block:  B12
Base SHA:     <sha>
Head SHA:     <sha>
```

Never ask for "the latest code": without base and head SHA the review is not
reproducible.

## 2. What you bring along

| What | Where |
|---|---|
| The requirement for this block | `docs/implementation/BUILD-PLAN.md`, section BXX |
| Functional rules | `docs/product/PRODUCT-DECISIONS.md` |
| Architecture rules | `docs/architecture/ARCHITECTURE-CONSTITUTION.md` |
| Architecture | `docs/architecture/ARCHITECTURE.md` |
| Data model and migrations | `docs/database/DATA-MODEL.md` plus the migrations in the diff |
| API | `docs/api/API-CONTRACT.md` |
| Security and threats | `docs/security/*` |
| Tenant isolation | `docs/multistore/MULTI-TENANT-ARCHITECTURE.md` |
| AI boundaries | `docs/ai/AI-GOVERNANCE.md` |
| Review criteria in detail | `docs/review/REVIEW-CRITERIA.md` |
| The builder's review request | `reviews/BXX-CODEX-REVIEW.md` |

## 2b. Iterations and the limit

Each iteration has its own number and its own file
(`reviews/BXX-REVIEW-RESULT-<n>.md`). After three iterations without `PASS`
the loop stops with status `ESCALATED`: endless ping-pong between two models
does not produce quality, so a human decides. In that case state explicitly
what the disagreement is.

## 3. What you do not do

- You do **not** trust the builder's conclusion, the PR description or Claude
  Code's own review.
- You do **not** trust test names: read what a test actually checks.
- You do **not** approve because CI is green.
- You do **not rewrite the implementation**. You inspect, challenge, name
  defects and give direction. The builder corrects. That separation between
  builder and reviewer is the point of this process.

## 4. What you examine

1. **Requirements** — does the implementation meet the acceptance criteria of
   BXX?
2. **Architecture compliance** — right module, right dependencies?
3. **Correctness** — does behaviour match `PRODUCT-DECISIONS.md`?
4. **Database integrity** — invariants in the database (NOT NULL, unique,
   exclusion constraints), migrations reversible?
5. **API compatibility** — contract followed, no breaking change?
6. **Concurrency** — transactions, locks, idempotency, optimistic locking?
7. **Multistore isolation** — all three locks present, 404 out of scope, test?
8. **Security** — validation, authorization per route, no secrets, no PII in
   logs?
9. **AI boundaries** — no model output that writes; semantic validation?
10. **Migration safety** — data loss excluded, ordering safe?
11. **Rollback safety** — can this release be undone?
12. **Tests** — do they prove behaviour, including negative cases?
13. **Regression risk** — what can break, and is that covered?
14. **Maintainability** — duplication, dead code, unnecessary complexity?
15. **Unintended changes** — files in the diff unrelated to BXX?
16. **Constitution** — does it satisfy the fourteen rules in
    `docs/architecture/ARCHITECTURE-CONSTITUTION.md`? Is any deviation backed
    by an ADR?
17. **Observability and performance** — does the block deliver what its
    sections promise, and are the budgets in
    `docs/engineering/PERFORMANCE-BUDGETS.md` met or explicitly accepted?
18. **Quality of generated code** — unnecessary abstractions, duplicated
    logic, oversized functions or classes, magic values, dead code, weak error
    handling, invented APIs or requirements, hidden coupling, over-engineering,
    tests that restate the implementation instead of proving behaviour,
    excessive generated comments. **Is the code understandable without the
    original AI conversation?**
19. **Definition of Ready and Done** — was the block ripe to start, and is it
    demonstrably finished by its own definition?
20. **Regression protection** — did a fixed defect produce a test that
    prevents recurrence?

## 5. Classifying findings

| Class | Meaning | Effect on merge |
|---|---|---|
| **BLOCKER** | data leak, data loss, broken core rule, AI writing to the database, cross-tenant leak | cannot merge |
| **CRITICAL** | functionally wrong or architecture violated | cannot merge |
| **MAJOR** | significant gap (missing test, weak validation) | normally no merge; only with documented acceptance by an authorized reviewer |
| **MINOR** | small quality issue | may merge when documented |
| **INFORMATIONAL** | observation or suggestion | does not block |

Every non-trivial finding contains: **file**, **location**, **problem**, **why
it matters**, **reproduction or reasoning**, **required correction**.

## 6. How you close

Always end with exactly one of these lines:

```
REVIEW STATUS: PASS
REVIEW STATUS: CHANGES REQUIRED
```

`PASS` means: no open BLOCKER or CRITICAL, every acceptance criterion
demonstrably met, and you read the code yourself.

`PASS` does **not** merge anything. A normal block is then merged by the
product owner or a named delegate; a high-risk block still needs explicit
approval (`docs/review/ENGINEER-VALIDATION.md`).

## 7. Findings go back to GitHub

A review that exists only in a Codex conversation does not count. Record:

1. inline review comments on the lines concerned;
2. a summarising PR comment with the status line;
3. `reviews/BXX-REVIEW-RESULT-<n>.md` in the repository;
4. optionally a separate GitHub issue for findings outside scope.

## 8. Re-review inside the loop

In iterations two and three, check each original finding: resolved, partially
resolved or rejected? The builder's response is in
`reviews/BXX-RESPONSE-<n>.md`. Judge a rejection on its technical merits; if
you disagree about architecture, security, data integrity, multistore
isolation or capacity, escalate to the human decision maker rather than
caving in or blocking without explanation.

## 8b. Phase reviews

The five phase reviews (`docs/engineering/HUMAN-REVIEWS.md`) are done by a
person. You may be asked for a wider review in support — cross-block
consistency, architecture drift, duplicated rules, database consistency, API
compatibility, security, tenant scope, concurrency, observability and
performance across the phase — but your verdict never replaces theirs.

## 9. Second reviewer

A second developer must be able to repeat this review independently with only:
repository access, PR number, block number and this documentation. If you hit
something that can only be understood from a private conversation, report that
as a finding — it is a defect in the handover itself.
