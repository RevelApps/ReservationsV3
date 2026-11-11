# FEAT-001 — Adopt the Guestit Login module as the identity layer for B05

**Feature ID:** FEAT-001
**Module:** Identity and access (AUTH)
**Affects build blocks:** B05 (primary), B16 (sign-in UI), B06 and B22 (context only)
**Specification status:** Superseded (2026-11-11, decision B1) — not to be built; handover: part of handover-002 (prepared); implementation: not started
**Baseline:** handover-001 (`../../handover/handover-001/HANDOVER-SUMMARY.md`)

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Status: superseded — do not build.** Guestit Reservations became a standalone application with its own identity (ADR 0013, which supersedes ADR 0001), and decision B1 chose **email and password with personal PIN quick switching** instead of the passwordless Guestit Login module this feature adopts.

- What survives elsewhere: step-up re-confirmation for sensitive actions (now AUTH-009, decision B2) and the location chooser at sign-in, both in block B05 and `../../security/AUTHENTICATION.md`.
- Not used: the Guestit Login module, its server contract and its 20 behaviour tests. Decision D1 (sign-in link in another browser) is obsolete; D2 is answered by decision B2 (7 days idle, 30 days absolute).
- This document is kept for history only.

---

## 1. Objective

Replace the discovery work in B05 with adoption of an existing, specified and
tested component. The shared Guestit Identity layer that ADR 0001 depends on
now exists in concrete form: the passwordless sign-in of the Guestit CMS,
extracted as a standalone module with a server contract and 20 behaviour tests.
B05 implements that contract instead of designing one.

## 2. Business context and the problem being solved

ADR 0001 ("Reservations uses the Guestit Identity layer") decided that
Reservations builds no identity silo, and left one question open:

> *"Whether that layer already exists is established in B01; if it does not, it
> is built so other modules can adopt it."*

Until that question is answered, B05 cannot be finalised and the whole backend
chain behind it waits. The question is now answered. The CMS shipped
passwordless sign-in, it is in production use there, and on 2026-10-21 it was
extracted as a reusable module — screens, flow, security rules, server contract
and tests. Building a second passwordless flow in Reservations would produce
exactly the duplication ADR 0001 was written to prevent: two session models, two
places to disable a departing staff member, two security surfaces to maintain.

## 3. Existing functionality — what was already handed over

All of this is **EXISTING** and must not be rebuilt or re-specified.

| Item | Where |
|---|---|
| AUTH-001 Passwordless sign-in (magic link or OTP) | `docs/product/FEATURE-INVENTORY.md` |
| AUTH-002 Session management, rotation and sign-out | idem |
| AUTH-003 Revoke sessions and devices | idem |
| AUTH-007 Account recovery and e-mail change | idem |
| AUTH-008 Detect and throttle suspicious sign-ins | idem |
| Functional rules for all of the above | `docs/security/AUTHENTICATION.md` |
| The no-identity-silo decision | `docs/adr/0001-guestit-identity.md` |
| Block B05: objective, endpoints, tables, security, acceptance criteria | `docs/implementation/BUILD-PLAN.md` |
| Block B16: every route redirects to sign-in without a session | idem |
| Open decisions D1 and D2, which block B05 | `docs/implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md` |

B05 as handed over already requires: `/auth/request-link`, `/auth/verify`,
`/auth/logout`, `/auth/sessions`, `/me`; tables `user`, `session`,
`login_token` holding hashes only; tokens single-use with a 10-minute TTL;
rate limiting per e-mail, IP and global; no account enumeration; session
rotation; httpOnly/Secure/SameSite cookies; no home-grown cryptography.

**None of that changes.** The module satisfies those requirements; it does not
replace them.

## 4. What is supplied

A directory delivered outside this repository, to be vendored in as part of
this feature:

```
guestit-login/
  README.md                      integration and options
  SERVER_CONTRACT.md             operations, data and security rules the backend implements
  ADR-07-passwordless-login.md   the CMS decision record
  guestit-login.js               the gate, UI, step-up, sessions dialog, in-page server simulation
  guestit-login.css              tokens and screens
  demo.html                      a minimal back-office wired to the module
  test/login.test.js             20 behaviour tests (jsdom) + test/harness.js
```

Verified on 2026-11-05: `npm test` in that directory reports **20/20 passed**
against the in-page simulation.

The module ships an in-page **simulation** of the server, the mailbox and the
user directory, using `localStorage` and a non-cryptographic hash. That
simulation is a demonstration aid. It is never shipped. Production is
`SERVER_CONTRACT.md`.

## 5. Exact new requirements

### NEW

- **N1.** Vendor the module into the repository at `frontend/vendor/guestit-login/`
  (or the equivalent path for the chosen frontend stack, recorded in the PR).
  Its two runtime files are used unmodified; they are not forked, restyled or
  partially copied. Brand colours are applied by overriding the CSS custom
  properties *after* the stylesheet, as its README describes.
- **N2.** Implement `SERVER_CONTRACT.md` as the `auth` module behind the B05
  endpoints: every operation, every rule in its security table, every audit
  event. Codes and tokens stored only as HMAC-SHA-256 hashes; constant-time
  comparison; neither the code nor the token ever logged.
- **N3.** Bind the module's front end to that API (its README § "Async
  backends" describes the wiring points `submitEmail`, `submitCode`, `linkGo`).
  Remove `demo:true` outside development builds.
- **N4.** **Step-up re-authentication.** A sensitive action asks for a fresh
  code and does not ask again for ten minutes. Propose feature ID **AUTH-009**
  when this feature is handed over. The baseline contains no step-up
  specification; the term does not occur in any baseline document. It is,
  however, the recorded recommended answer to decision D2
  ("with re-confirmation for sensitive actions"), so this feature makes that
  answer concrete rather than introducing an unrelated idea.
  Minimum set of actions to wrap: deleting a guest, exporting guest data,
  changing a user's role, inviting a user.
- **N5.** The scope chooser at sign-in: a user with access to more than one
  location chooses where they are working; one location skips the chooser. This
  is the sign-in-time counterpart of the existing HQ-004 location switcher, and
  must use the same membership data — not a second source.

### MODIFIED

- **M1.** **B05 Definition of Ready.** "Builds on existing identity/SSO if
  present (B01); otherwise new" is resolved: the layer is supplied, and B05
  implements `SERVER_CONTRACT.md`. B01 discovery no longer gates the design of
  B05 — it only confirms where the layer is hosted and whether Reservations
  consumes it remotely or embeds it.
- **M2.** **B16.** The sign-in screen is no longer built from scratch; B16
  mounts the module's gate exactly as `demo.html` does — the gate container
  plus an app container that stays hidden until a session exists.
- **M3.** **ADR.** Record the adoption as a new ADR in this repository,
  numbered **0008** in this repository's sequence. The supplied
  `ADR-07-passwordless-login.md` belongs to the CMS numbering and is referenced,
  not renumbered or copied.

### UNCHANGED

- The five AUTH feature IDs, their acceptance criteria and their security
  requirements.
- The B05 endpoint names, table names and performance budget
  (`/auth/verify` under 300 ms p95).
- ADR 0001's decision itself: no identity silo in Reservations.
- B06 authorization: roles, permissions and scopes are unaffected.
- Tenant isolation: the user is global, the session carries the active
  organisation.

## 6. Two decisions this feature forces — Product Owner input required

The module has concrete defaults. Two of them differ from what this project
recorded as its recommended answer. **Do not resolve these in code.**

### DECISION REQUIRED — D1, magic link opened in another browser

| | |
|---|---|
| Recorded recommendation | *(b) require the code on another device/IP subnet* |
| Module behaviour | The link always shows a confirmation page first; a GET consumes nothing, and the button posts. The page also offers "this was not me", which voids the challenge. It does **not** require the code on another device or IP subnet. |
| Effect of adopting as-is | D1 is answered as *(a) allow*, mitigated by an explicit confirmation and a report path, rather than *(b)*. |

Adopting the module unchanged is a defensible answer to D1, but it is a
**different** answer from the one recorded. Confirm it, or specify the
device/IP-subnet check as an addition to the contract.

### DECISION REQUIRED — D2, session duration on shared host-stand devices

| | |
|---|---|
| Recorded recommendation | *(b) 7 days with device binding, with re-confirmation for sensitive actions* |
| Module behaviour | Idle expiry 7 days, absolute expiry 30 days, a "remember me" toggle that otherwise limits the session to the tab, refresh-token rotation with reuse detection that revokes the whole session family, and step-up for sensitive actions. No device binding. |
| Effect of adopting as-is | The 7 days and the re-confirmation are met. Device binding is not implemented, and an absolute lifetime of 30 days is longer than anything this project has stated. |

Confirm the 30-day absolute lifetime and the absence of device binding, or
specify both.

## 7. Functional specification

The flow, screens and texts are the module's and are not redesigned:

1. The user enters an e-mail address. The answer is identical for a known and
   an unknown address, and an unknown address receives no e-mail.
2. One e-mail carries a 6-digit code and a sign-in link. The code is valid for
   10 minutes, the link for 15; both work once.
3. Five wrong attempts void the challenge. Resending is locked for 30 seconds.
   Rate limits: 5 requests per address per 15 minutes, 20 per client.
4. A user with several locations chooses one; a user with one does not.
5. The session survives a reload when "remember me" is on; the refresh token
   rotates on every resume, and reuse of an old one revokes the family.
6. Sign out ends this session; sign out everywhere ends all of them.
7. A sensitive action asks for a fresh code, then does not ask again for ten
   minutes.

## 8. Technical requirements

- `SERVER_CONTRACT.md` is the specification for the backend. Where it and
  `docs/security/AUTHENTICATION.md` describe the same rule, they must agree; a
  contradiction is a documentation defect under `CLAUDE.md` § 2 — stop and ask.
- HMAC-SHA-256 for codes and tokens; constant-time compare; httpOnly, Secure,
  SameSite=Lax cookies; refresh-token rotation with reuse detection.
- The `UserDirectory` port binds to the existing user table. No second user
  master, no second mailer, no second session store.
- Audit events go into the existing audit log. The audit callback never
  receives a code or a token.
- The module's 20 behaviour tests must pass unchanged against the simulation,
  **and** the same 20 behaviours must be proven against the real backend by an
  integration suite that reads the code from a mail catcher — never from logs
  or the database.

### Contract defect to fix before binding an HTTP API

Found on 2026-11-05 while integrating the module. A `directory` supplied as a
function is called in two ways: with an address, and **with no argument at
all** to obtain the full list. The second call is what resolves the user after
a correct code and after a confirmed link. A directory written only as
`email => fetch(...)` therefore leaves that lookup empty and sign-in fails with
`reason:'void'` after a *correct* code — a failure that looks like a bad code
and is hard to trace. Add this to `SERVER_CONTRACT.md` § UserDirectory, and
make the adapter answer both calls.

## 9. Integration with the existing project

- **B04 → B05:** unchanged; B05 still depends on B04.
- **B06:** consumes the session; roles and scopes come from memberships, as
  decided. Unchanged.
- **B16:** mounts the gate; every route without a session shows it.
- **B22 (HQ):** the scope chooser and HQ-004 read the same memberships.
- **Tenant isolation (ADR 0002):** unchanged. Identity does not weaken the
  three locks; out-of-scope still returns 404.

## 10. Dependencies

- B04 merged and approved (unchanged from the baseline).
- B01 discovery, reduced to: where the identity layer is hosted, and whether
  Reservations consumes it remotely or embeds it.
- D1 and D2 answered or explicitly deferred with a reason (§ 6).
- A transactional mailer, or a mail catcher in development.

## 11. Business rules, validation and edge cases

- Identical response for known and unknown addresses, always.
- A consumed code or link cannot be used again; two concurrent verifications of
  the same code produce exactly one session.
- Five wrong attempts void the challenge; after that even the right code fails.
- A code expires after 10 minutes, a link after 15.
- Reuse of an old refresh token revokes the whole family.
- Idle and absolute expiry both end a session.
- A step-up code is separate from a sign-in code and expires in its own window.
- Never store or log a code or a token in the clear.
- Never ask for information the system already knows — the e-mail address of a
  signed-in user, or their locations.

## 12. Implementation instructions

Do not rebuild what works. In this order, one commit per step, stopping to
report after each:

1. **Inventory (no code).** Where back-office users live, how the app signs in
   today, the existing mailer, the existing audit log, the existing session
   mechanism, and the locations a user may work in. Write it to
   docs/auth/INVENTORY.md with REUSE / EXTEND / NEW and a one-line reason per
   item. Unknowns are written as `UNKNOWN — needs the developer`, never guessed.
   Report and wait for approval.
2. **Front-end gate.** Vendor the module, mount it as `demo.html` does, set the
   brand, map scopes from the user's locations, override the CSS tokens after
   the stylesheet. Keep the simulation as the server for now so the gate is
   demonstrable end to end. Verify at desktop width and at 390 px.
3. **Backend.** Implement `SERVER_CONTRACT.md`: routes, `LoginChallenge` and
   `Session` tables with forward and reverse migrations, the `UserDirectory`
   adapter on the existing users, the `EmailSender` adapter on the existing
   mailer, rate limits, audit events. Unit-test every rule in the contract's
   security table.
4. **Bind the front end to the backend.** Implement the server option as a thin
   binding of the routes. Handle the sign-in link route (`?t=<token>`); GET
   shows, the button posts. Remove `demo:true`.
5. **Integration tests.** The module's 20 tests unchanged against the
   simulation, plus the same 20 behaviours against the real backend with a mail
   catcher. Both green before reporting, with command, result, environment and
   timestamp — never "should work".
6. **Step-up and sessions.** Wrap the sensitive actions, add the sessions
   dialog and sign-out to the account menu. Remove the old sign-in path, its
   reset-password flow and its tables **only** after the inventory in step 1
   says so and the Product Owner confirms.

## 13. Acceptance criteria

The four criteria B05 already carries stay in force. In addition:

1. No password field exists anywhere in the staff application, and no password
   hash column exists in the schema.
2. `npm test` in the vendored module reports 20/20 against the simulation.
3. An integration suite proves the same 20 behaviours against the real backend,
   reading the code from a mail catcher.
4. A sensitive action asks for a fresh code, succeeds after a correct code, and
   does not ask again within ten minutes.
5. A user with several locations gets the chooser; a user with one does not.
6. The `UserDirectory` adapter answers both call forms (§ 8), proven by a test
   that signs in through the link path.
7. D1 and D2 are answered in `docs/product/PRODUCT-DECISIONS.md`, or explicitly
   deferred with a reason in the PR.
8. ADR 0008 is in the same PR.

## 14. Testing requirements

Unit tests for every rule in the contract's security table: expiry, attempts,
enumeration, rotation, reuse detection, idle and absolute expiry, step-up TTL.
Security tests for token reuse, brute force, enumeration and the race on token
consumption (the baseline already requires these for B05). Integration tests as
in § 13.3. Regression: the tenant isolation suite stays green.

## 15. Expected final behaviour

A staff member opens the back office, types their e-mail, receives one e-mail,
types six digits or clicks the button, chooses a location if they have more than
one, and is in. There is no password anywhere, sessions are visible and
revocable, sensitive actions ask again, and every one of these events is in the
audit log — produced by one identity layer shared with the rest of the Guestit
platform, not by a second one built here.
