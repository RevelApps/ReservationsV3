# FEAT-002 — Handover specification

**Feature ID:** FEAT-002 — Prospect self-service sign-up and trial
**Module:** Identity and access (AUTH) / Onboarding (proposed new domain ONB)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved (v2.0, 2026-11-11; decisions B1, B4, B5, B9)** |
| Handover status | **Part of handover-002** (prepared, awaiting the product owner's confirmation) |
| Implementation status | **Not started** |
| Previous handover | handover-001 (the baseline) |
| Blocked by | nothing since 2026-11-11: the five product decisions are answered and identity comes from block B05 (FEAT-001 is superseded) |

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Specification status:** Approved (v2.0, 2026-11-11; decisions B1, B4, B5, B9); handover: part of handover-002 (prepared); implementation: not started

The full update — answers to the open points and scope changes — is at the top of `FEATURE-PROMPT.md` in this directory.

---

## 1. Summary of what is being transferred

A genuinely new capability: a public front door. A restaurant registers itself,
confirms its e-mail, and starts a trial in its own tenant, with no manual
provisioning.

This is new ground, not a variation on something transferred. Verified by
searching every document in the baseline package: self-service registration, a
prospect flow, a trial, a subscription and billing do not appear anywhere.

## 2. Exact differences against the previously transferred version

| # | Item | Kind | Difference |
|---|---|---|---|
| 1 | Entry into the system | **NEW** | The baseline has one route in: an invitation from someone holding `user.manage` (AUTH-004). An organisation that does not exist yet has nobody who can issue one. Registration adds the missing first step. |
| 2 | Public write endpoints | **NEW** | The baseline has no unauthenticated write path. Registration introduces one, with its own trust boundary and abuse surface. |
| 3 | Tenant provisioning | **NEW** | HQ-001 and HQ-002 describe managing organisations and creating locations as an authenticated act. Self-service provisioning by an unauthenticated caller is new. |
| 4 | Trial period | **NEW** | No trial, subscription or billing concept exists. |
| 5 | Getting-started checklist | **NEW** | — |
| 6 | B16 entry screen | MODIFIED | Gains a second door next to sign-in. |
| 7 | AUTH-004 invitations | UNCHANGED | Still the route for colleagues of an existing customer. |
| 8 | Tenant isolation (ADR 0002) | UNCHANGED | A trial tenant is scoped like any other. |
| 9 | Sign-in itself | UNCHANGED | Registration ends in the ordinary session mechanism. |

## 3. Affected components, workflows and modules

- **Backend:** two public endpoints (request, confirm); transactional
  provisioning of organisation, location, user, membership and trial; expiry of
  unconfirmed registrations; rate limiting.
- **Frontend:** entry screen; four registration steps; the checklist.
- **Database:** a pending-registration record; a trial record on the
  organisation or location (shape depends on DP-1/DP-2).
- **Workflows:** register → confirm → provision → work; trial end per DP-2.

## 4. Technical dependencies

| Dependency | State |
|---|---|
| FEAT-001 (identity layer) | Draft — **this feature cannot ship first** |
| B05 merged | open |
| B16 (entry screen) | open |
| HQ-002 provisioning path | open — reuse it, do not write a second one |
| DP-1 … DP-5 answered | **open — blocks the round** |
| Transactional mailer | to be confirmed by the FEAT-001 inventory |

## 5. File locations

**Verified** — baseline documents this feature touches:

```
docs/product/FEATURE-INVENTORY.md                 AUTH-004 · HQ-001 · HQ-002 · HQ-004
docs/multistore/MULTI-TENANT-ARCHITECTURE.md
docs/security/AUTHENTICATION.md                   invitations, rate limits, enumeration
docs/adr/0002-tenant-isolation-three-locks.md
docs/implementation/BUILD-PLAN.md                 B16 · B22
```

**Not established:** no production file locations are named here, because none
exist. A build block for this feature has not been allocated; it must be added
to the build plan at handover, after FEAT-001.

## 6. Open decisions that block this feature

Five, all in `FEATURE-PROMPT.md` § 6: trial length (DP-1), what happens when
the trial ends (DP-2), conversion and whether a payment method is needed
(DP-3), the verification bar for provisioning a tenant (DP-4), and duplicate
restaurants (DP-5).

None can be derived from existing material. "Manual conversion for now" is a
perfectly good answer to DP-3 and keeps the scope small — but it has to be
said, not assumed.

## 7. Integration instructions

- Reuse the identity layer for the confirmation code and the session. No second
  code mechanism, no password.
- Provision through the same path as HQ-002, in one transaction.
- Build the screens on the existing sign-in styles; this is one visual system.
- Treat the public endpoints as a trust boundary and record an ADR for it.

## 8. Acceptance criteria

As `FEATURE-PROMPT.md` § 12. The two that are easiest to get wrong:

- **No enumeration.** An existing address and a fresh address must produce
  indistinguishable HTTP responses; the difference is delivered by e-mail.
- **Nothing before confirmation.** No organisation, location or membership may
  exist until the e-mail is confirmed, and confirming twice must provision once.

## 9. Testing and regression requirements

Unit tests for validation, expiry and idempotent confirmation. A security test
for enumeration. A transactional test proving a mid-failure leaves nothing
behind. Tenant isolation tests extended to a freshly provisioned tenant. A
clock test at the trial boundary. End-to-end at desktop and 390 px. Regression:
AUTH-004 invitations keep working unchanged.

## 10. Known limitations and open points

- The trial has no billing behind it. Until DP-3 is answered, the end of a
  trial is an operational event, not an automated one.
- DP-5 is unresolved: duplicate restaurants are currently possible by design
  gap, not by decision.
- The demonstration prototype shows "this address already has an account"
  inline. **Production must not do this** — see § 8. The prototype is a
  behaviour and wording reference, nothing more.
- Whether a trial tenant should be visible to Guestit support, and under which
  permission, is not specified anywhere and is not assumed here.

## 11. Outstanding development tasks

1. Answer DP-1 … DP-5 (Product Owner).
2. Allocate a build block after FEAT-001 and add it to the build plan.
3. Add ONB-001 … ONB-007 to `docs/product/FEATURE-INVENTORY.md` at handover.
4. Define the two public endpoints contract-first.
5. Implement transactional provisioning on the HQ-002 path.
6. Implement the four steps and the checklist.
7. Rate limits and the enumeration-safe response.
8. ADR for public tenant provisioning.
9. Funnel metrics per step.

## 12. Developer handover checklist

- [ ] DP-1 … DP-5 answered and recorded in `docs/product/PRODUCT-DECISIONS.md`
- [ ] FEAT-001 implemented and merged
- [ ] Build block allocated; ONB IDs added to the inventory
- [ ] Endpoint contracts written before implementation
- [ ] Provisioning reuses the HQ-002 path, in one transaction
- [ ] Nothing persisted before e-mail confirmation
- [ ] Confirming twice provisions once
- [ ] Responses indistinguishable for existing and fresh addresses
- [ ] Rate limits on both endpoints and on tenants per IP
- [ ] Tenant isolation proven for a freshly provisioned tenant (404 out of scope)
- [ ] Trial boundary behaviour matches DP-2, proven by a clock test
- [ ] Audit: started, confirmed, provisioned, trial started — no code or token
- [ ] Funnel metrics in place
- [ ] Works at desktop and 390 px
- [ ] ADR for public tenant provisioning in the same PR
