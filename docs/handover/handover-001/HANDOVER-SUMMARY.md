# handover-001 — the baseline

> **Historical record.** Handover-002 (documentation v2.0, 2026-11-11) changed
> parts of this baseline after the decisions of 2026-11-11 — among them the
> architecture, sign-in and the build plan. See `../handover-002/HANDOVER-SUMMARY.md`
> and `../../decisions/DECISION-REGISTER.md` § 3.

The initial handover of Guestit Reservations to Claude Code. This record exists
so later handovers can point at it instead of repeating it. It deliberately
does **not** restate the specification: the package below is the specification.

- **Handover ID:** handover-001
- **Date:** `TO CONFIRM` — the Product Owner confirmed on 2026-11-05 that the
  handover took place; the date itself was not recorded and is not estimated here
- **Previous handover:** none — this is the baseline
- **Package:** `guestit-reservations-production-handover-v1.0-github-ai-native-ready.zip`
- **Title:** Guestit Reservations Production Handover v1.0 — GitHub Native,
  Claude Code Ready, Codex Review Ready
- **Repository / commit:** `TO CONFIRM`
- **Status:** Handed Over

## What it contained

Verified by inspecting the package, not from memory:

| | |
|---|---|
| Files | 146 |
| Build blocks | 26 (B01–B26) |
| Feature IDs | 113, across AIMIG · AUDIT · AUTH · CAP · GUEST · HQ · IMPORT · OPT · PRED · REP · RES · SET · SVC · SYS · TABLE |
| ADRs | 7 (0001–0007) |
| Integration gates | after B07, B13, B17, B22, B26 |
| Prototype | `prototype/` — single-file HTML prototype with its Python test suite |
| Validation | `scripts/validate_docs.py` |

Entry point for a developer: `START-HERE.md`. Binding working instructions:
`CLAUDE.md`. Build order and per-block Definition of Ready/Done:
`docs/implementation/BUILD-PLAN.md`.

## Everything here is EXISTING from now on

All 113 feature IDs and all 26 build blocks count as transferred. They are
referenced for context in later handovers and never re-specified. A change to
any of them is documented as a change *to* that feature, under its own FEAT ID,
stating exactly what differs.

This explicitly includes identity and access — **AUTH-001 … AUTH-008** — which
were handed over as `NEW IN PRODUCTION` with `docs/security/AUTHENTICATION.md`,
`docs/security/AUTHORIZATION-MATRIX.md`, ADR 0001 and build blocks B05 and B06.
Passwordless sign-in is therefore **not** new work. Anything proposed about
sign-in after this date is a change to that existing scope.

## State of the package at handover

`scripts/validate_docs.py` reports **133 PASS, 2 FAIL** on the package as
delivered. Both failures are one missing document, prototype/README-EN.md,
which four canonical documents link to. Recorded as **DEF-001** in
`../HANDOVER-REGISTER.md` § 3. It is a documentation defect in the baseline,
not an open feature, and it has not been repaired here because repairing
transferred material is the Product Owner's decision.

## What was not in it

- No self-service registration, prospect flow or trial period. Access is by
  invitation only (AUTH-004). See **FEAT-002**.
- No concrete implementation of the shared Guestit Identity layer. ADR 0001
  states that whether the layer already exists is established in B01. See
  **FEAT-001**.
- The prototype in this package is Dutch. A later English translation run was
  started and paused; it is not part of this baseline.
