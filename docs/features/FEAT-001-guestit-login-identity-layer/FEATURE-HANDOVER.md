# FEAT-001 — Handover specification

**Feature ID:** FEAT-001 — Adopt the Guestit Login module as the identity layer for B05
**Module:** Identity and access (AUTH)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Superseded (2026-11-11, decision B1) — not to be built** |
| Handover status | **Part of handover-002** (prepared, awaiting the product owner's confirmation) |
| Implementation status | **Not started** in the production codebase |
| Previous handover | handover-001 (the baseline) |
| Target handover | not scheduled |

Nothing in this document claims production code exists. What has been verified
is stated with its evidence; everything else is marked open.

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Specification status:** Superseded (2026-11-11, decision B1) — not to be built; handover: part of handover-002 (prepared); implementation: not started

The full update — answers to the open points and scope changes — is at the top of `FEATURE-PROMPT.md` in this directory.

---

## 1. Summary of what is being transferred

Not a new capability — a **decision about how an existing one is built**.

Passwordless sign-in (AUTH-001, -002, -003, -007, -008) and block B05 were
transferred in handover-001 and are not transferred again. This feature changes
their implementation route: the shared Guestit Identity layer that ADR 0001
depends on exists, it is supplied as a module with a server contract and 20
passing behaviour tests, and B05 implements that contract rather than designing
one.

One genuinely new capability rides along: **step-up re-authentication**
(proposed AUTH-009), which the baseline does not specify anywhere.

## 2. Exact differences against the previously transferred version

| # | Item | Kind | Difference |
|---|---|---|---|
| 1 | B05 "Existing-system impact" | MODIFIED | "Builds on existing identity/SSO if present (B01); otherwise new" → implement the supplied `SERVER_CONTRACT.md`. B01 no longer gates the design. |
| 2 | B05 Definition of Ready | MODIFIED | Still blocked on D1 and D2; the module now supplies concrete defaults for both, two of which differ from the recorded recommendations (§ 6). |
| 3 | B16 sign-in screen | MODIFIED | Mount the module's gate instead of building a sign-in screen. |
| 4 | Step-up re-authentication | **NEW** | Absent from the baseline; propose AUTH-009. |
| 5 | Scope chooser at sign-in | **NEW** | The sign-in-time counterpart of HQ-004, reading the same memberships. |
| 6 | ADR | **NEW** | ADR 0008 in this repository records the adoption. |
| 7 | AUTH-001/002/003/007/008 | UNCHANGED | Acceptance criteria and security requirements stand. |
| 8 | B05 endpoints and tables | UNCHANGED | `/auth/request-link`, `/auth/verify`, `/auth/logout`, `/auth/sessions`, `/me`; `user`, `session`, `login_token`. |
| 9 | ADR 0001 | UNCHANGED | No identity silo; its open question is now answered. |
| 10 | B06 authorization | UNCHANGED | Roles and scopes from memberships. |

## 3. Affected components, workflows and modules

- **Backend:** new `auth` module behind the existing B05 endpoints; adapters on
  the existing user table, the existing mailer and the existing audit log.
- **Frontend:** the B16 shell mounts the gate; the account menu gains the
  sessions dialog and sign-out; sensitive actions are wrapped in step-up.
- **Database:** `LoginChallenge` and `Session` per the contract, forward and
  reverse migrations. Whether these replace or extend the planned `session` and
  `login_token` tables is settled by the step-1 inventory.
- **Workflows:** sign-in; sign-out and sign-out-everywhere; session revocation;
  step-up before a sensitive action.

## 4. Technical dependencies

| Dependency | State |
|---|---|
| B04 merged and approved | unchanged from the baseline |
| B01 discovery (hosting of the identity layer only) | open |
| D1 and D2 answered | **open — blocks B05** |
| Transactional mailer, or a mail catcher in development | to be confirmed by the inventory |
| The `guestit-login` module directory | supplied; not yet vendored into this repository |

## 5. File locations

**Verified** — the supplied module, delivered outside this repository:

```
guestit-login/README.md · SERVER_CONTRACT.md · ADR-07-passwordless-login.md
guestit-login/guestit-login.js · guestit-login.css · demo.html
guestit-login/test/login.test.js · test/harness.js · package.json
```

**Verified** — baseline documents this feature touches, all present in the
handed-over package:

```
docs/implementation/BUILD-PLAN.md                     B05 · B16
docs/security/AUTHENTICATION.md
docs/product/FEATURE-INVENTORY.md                     AUTH-001 … AUTH-008
docs/adr/0001-guestit-identity.md
docs/implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md  D1 · D2
```

**Not verified — to be established by the step-1 inventory:** where back-office
users live, the existing mailer, the existing audit log, the existing session
mechanism, and the current sign-in path. These are deliberately left open
rather than guessed.

## 6. Open decisions that block this feature

Both are Product Owner decisions and must not be settled in code.

**D1 — magic link in another browser.** Recorded recommendation: *require the
code on another device/IP subnet*. The module instead always shows a
confirmation page (a GET consumes nothing) and offers "this was not me", which
voids the challenge. Adopting it unchanged answers D1 differently from the
recommendation. Confirm, or specify the device/IP check.

**D2 — session duration on shared host-stand devices.** Recorded
recommendation: *7 days with device binding, with re-confirmation for sensitive
actions*. The module gives idle 7 days, absolute 30 days, a remember-me toggle,
refresh rotation with reuse detection, and step-up — but no device binding, and
a 30-day absolute lifetime that this project has not stated anywhere. Confirm
both, or specify device binding and a shorter absolute lifetime.

## 7. Integration instructions

Follow `FEATURE-PROMPT.md` § 12, in order, one commit per step, reporting after
each. The two rules that matter most:

- **Bind, do not duplicate.** Where this repository already has users, mail,
  sessions or audit, the module binds to them. Never a second user master, a
  second mailer or a second session store.
- **The simulation never ships.** The in-page server, mailbox and directory are
  a demonstration aid. `demo:true` is a development-only flag.

## 8. Acceptance criteria

As `FEATURE-PROMPT.md` § 13 — the four existing B05 criteria plus eight more,
including both call forms of the `UserDirectory` adapter and the 20 behaviours
proven against the real backend through a mail catcher.

## 9. Testing and regression requirements

- Unit tests for every rule in the contract's security table.
- Security tests already required by B05: token reuse, brute force, enumeration,
  race on token consumption.
- The module's 20 tests unchanged against the simulation.
- An integration suite proving the same 20 behaviours against the real backend.
- Regression: the tenant isolation suite stays green; B06 authorization is
  unaffected.
- Evidence is reported as command, result, environment and timestamp.

## 10. Known limitations and defects

Three findings from integrating the module on 2026-11-05. The first changes the
contract; the others are small and belong upstream.

| # | Severity | Finding |
|---|---|---|
| 1 | **Important** | A function-style `directory` is called **with no argument** to obtain the full list, and that call resolves the user after a correct code and after a confirmed link. An adapter that only answers `email => …` makes sign-in fail with `reason:'void'` after a *correct* code. Document it in `SERVER_CONTRACT.md` § UserDirectory before binding an HTTP API. |
| 2 | Minor | The dialogs close on the backdrop and on a close control, but not on `Escape`; a keyboard user cannot dismiss the sessions or step-up dialog. One key handler in the module fixes it everywhere. |
| 3 | Minor, demo only | With `demo:true` a step-up code is invisible once signed in, because the mailbox renders into the gate's slot and the gate is unmounted by then. Irrelevant in production, where the code arrives by e-mail. |

Also open: the module ships a non-cryptographic hash in its simulation. It is
not a fallback and must never reach production — production is HMAC-SHA-256 per
the contract.

## 11. Outstanding development tasks

1. Answer D1 and D2 (Product Owner).
2. Step-1 inventory → docs/auth/INVENTORY.md, then stop and report.
3. Vendor the module; mount the gate; verify at desktop and 390 px.
4. Implement `SERVER_CONTRACT.md` with migrations and unit tests.
5. Bind the front end; remove `demo:true`; handle the link route.
6. Integration suite with a mail catcher.
7. Step-up on the sensitive actions; sessions dialog; sign-out.
8. ADR 0008 in the same PR.
9. Remove the old sign-in path only after the inventory and an explicit
   confirmation.

## 12. Developer handover checklist

- [ ] D1 and D2 answered, or deferred with a reason in the PR
- [ ] docs/auth/INVENTORY.md written, reported and approved
- [ ] Module vendored unmodified; brand applied by overriding CSS tokens
- [ ] `SERVER_CONTRACT.md` implemented in full, including its security table
- [ ] `UserDirectory` adapter answers both call forms, proven by a test
- [ ] Codes and tokens stored only as HMAC-SHA-256 hashes; never logged
- [ ] Migrations run up and down in CI
- [ ] 20/20 against the simulation
- [ ] 20 behaviours proven against the real backend with a mail catcher
- [ ] Step-up wraps every sensitive action listed in the prompt
- [ ] Scope chooser reads the same memberships as HQ-004
- [ ] `demo:true` absent from production builds
- [ ] Tenant isolation regression green
- [ ] ADR 0008 in the same PR
- [ ] No password field, and no password hash column, anywhere
