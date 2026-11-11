# Integration gates

Twenty-six green blocks do not prove a coherent system. At five points the
work pauses for a broader check, on top of the normal round review.

| Gate | After block | Why here |
|---|---|---|
| **G1 — Foundation** | B07 | tenancy, identity, authorization and audit are in place; if isolation is wrong here, everything after inherits the flaw |
| **G2 — Domain and capacity** | B13 | services, floor, constraints, capacity and the reservation domain together form the core of the product |
| **G3 — Product usable** | B17 | API, frontend and the daily workflow work end to end; this is the first point where the system is genuinely usable |
| **G4 — Planning and HQ** | B22 | assignment, optimizer, reporting, HQ and settings together; architecture drift is most likely here |
| **G5 — System validation** | B26 | full system validation before go-live |

## What every gate checks

1. **Cross-block consistency** — does each block still do what the previous
   one assumed?
2. **Architecture drift** — does the code deviate from
   `../architecture/ARCHITECTURE-CONSTITUTION.md`?
3. **Duplicated business logic** — does a rule now exist in two places?
4. **Database consistency** — invariants, indexes, constraints, migration
   path.
5. **API compatibility** — no silent break for existing clients.
6. **Security** — isolation tests across all modules, not just the new one.
7. **Multistore behaviour** — scope correct everywhere, including jobs and
   reporting.
8. **Concurrency** — the full concurrency suite, not only the last block's.
9. **Observability** — can you follow the critical flows?
10. **Performance** — budgets from `PERFORMANCE-BUDGETS.md` measured.
11. **Regression suite** — everything green, including the prototype
    scenarios.
12. **Technical debt** — what has accumulated, and what do we do about it?

## How it runs

A gate is its own issue (`G1 — Integration gate after B07`) and is **always
judged by a human**; the automated loop does not replace it. No next round
until the gate is cleared and approved. The outcome goes into
`reviews/GX-INTEGRATION-GATE.md` with findings and severities. A BLOCKER or
CRITICAL at a gate blocks all subsequent blocks, not just the last one.

G5 (B26) additionally covers: restore from backup, rollback of the last
release, browsers and devices, DST transitions and the full readiness
checklist.
