# The five human reviews

Decision B21: five major human reviews — foundation, reservation engine, guest
flow, integrations and prelaunch. Green blocks one by one do not prove a
coherent system; a review looks at a whole phase. (These replace the five
integration gates of version 1.0.)

| Review | After block | Phase checked | Why here |
|---|---|---|---|
| **#1 Foundation** | B16 | 1 | platform, tenancy, sign-in, roles, audit, jobs and both languages are in place; a flaw here is inherited by everything after |
| **#2 Reservation engine** | B15 | 2 | guests, services, floor, capacity, holds, lifecycle, availability and the API form the core of the product |
| **#3 Guest flow** | B28 | 3 | staff workspace, public booking, notifications, the Guestit Admin console and the trial work end to end |
| **#4 Integrations** | B25 | 4 and 5 | attachments, experiences, Google, the external data adapter, POS walk-ins, messaging and import touch the outside world |
| **#5 Prelaunch** | B26 | 6 | security, performance, recovery and the launch checklist |

## What every review checks

1. **Acceptance evidence** — every block of the phase has its criteria met,
   with test output, not claims.
2. **Cross-block consistency** — each block still does what later blocks
   assumed.
3. **Architecture drift** — the code follows
   `../architecture/ARCHITECTURE-CONSTITUTION.md`; deviations have an ADR.
4. **One implementation per rule** — no capacity, time, matching or assignment
   logic in two places.
5. **Database** — invariants, constraints, indexes, migrations up and down.
6. **API** — the contract matches the code; no silent breaking change.
7. **Security** — authentication, authorization and isolation tests across all
   modules, not only the newest.
8. **Tenant and HQ scope** — correct everywhere, including jobs, reports and
   integration events.
9. **Concurrency** — the whole concurrency suite.
10. **Observability** — the critical flows can be followed in logs, metrics and
    audit.
11. **Performance** — the budgets in `PERFORMANCE-BUDGETS.md` measured.
12. **Open items** — the register is current; nothing was assumed instead of
    asked; technical debt is listed.

Review-specific additions:

- **#1:** a clean checkout runs with the documented commands; sign-in, PIN
  switching and step-up pass their security tests; every screen exists in
  Dutch and English.
- **#2:** no double booking under parallel requests; holds expire and release;
  DST (Amsterdam spring and autumn) handled; Floor Staff limits enforced by the
  server.
- **#3:** the Playwright booking lifecycle in both languages; notification
  failure never touches a booking; trial transitions with a controlled clock.
- **#4:** idempotent replay of every inbound integration; no write to a POS or
  the .NET system; files never downloadable before a clean scan; every
  production switch for an unverified provider is off.
- **#5:** restore drill and rollback rehearsal done; external security test
  done; the readiness checklist signed (`../implementation/PRODUCTION-READINESS.md`).

## How a review runs

1. Claude Code prepares a review package in the last pull request of the phase
   (or a separate issue): the phase's blocks, their evidence, the open register
   items and known debt.
2. The reviewer named in `../review/OWNERSHIP.md` works through the checklist
   (`../review/ENGINEER-VALIDATION.md` explains how) and writes the outcome in
   `reviews/REVIEW-<n>.md`.
3. Outcome: `APPROVED`, `CHANGES REQUESTED` or `BLOCKED`, with reasons. A
   BLOCKER or CRITICAL finding stops every later block, not only the last one.
4. `DEVELOPMENT-STATUS.md` records the date, the reviewer and the outcome. No
   block of the next phase starts before `APPROVED`.
