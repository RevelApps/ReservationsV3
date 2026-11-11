# FEAT-002 — Prospect self-service sign-up and trial

**Feature ID:** FEAT-002
**Module:** Identity and access (AUTH) / Onboarding (proposed new domain ONB)
**Affects build blocks:** B05, B16, B22, plus a new block to be allocated
**Specification status:** Approved (v2.0, 2026-11-11; decisions B1, B4, B5, B9); handover: part of handover-002 (prepared); implementation: not started
**Baseline:** handover-001 (`../../handover/handover-001/HANDOVER-SUMMARY.md`)
**Depends on:** FEAT-001

---

## v2.0 decision update (2026-11-11)

> **This section takes precedence** over anything below that differs from it (decision B22). Decisions: `../../../GUESTIT-IMPLEMENTATION-MASTER.md`; open items: `../../decisions/DECISION-REGISTER.md`. Block numbers below refer to the v2.0 build plan (blocks B01–B37). Nothing in this feature is implemented in production code yet.

**Status: approved.** Built in **block B28**, after the core works and before public marketing (decision B5).

| § 6 decision | Answer (2026-11-11) |
|---|---|
| DP-1 trial length | **30 days**, starting when the email address is verified |
| DP-2 when the trial ends | **7-day grace period**, then **read-only** access with public booking **closed** until conversion; data **deleted 90 days after the grace period**, after notice and an export opportunity (decision B9; legal review DR-09) |
| DP-3 conversion | **manual, by a Guestit Admin**; there is no billing in the system (operational process: DR-11) |
| DP-4 verification bar | a **verified email** activates the trial automatically, within the abuse limits of ONB-007 |
| DP-5 duplicate restaurants | **detect possible duplicates** and offer an invitation or a link to the existing organisation instead of a second one |

Other changes:

- **ONB-003 is modified:** the email address is verified with a single-use link, and the registrant **sets a password** at sign-up (decision B1). The one-time code of FEAT-001 and "no password" no longer apply.
- "Depends on FEAT-001" is replaced by: depends on the v2.0 identity (block B05). The registrant becomes `organisation_admin` of the new organisation.
- ONB-008 (trial lifecycle) is added to the inventory; registration shares one onboarding service with Guestit Admin creation (block B27) and, later, external import (block B34) — decision B4.

---

## 1. Objective

Let a restaurant that has never used Guestit register itself, confirm its
e-mail address, and start working in a trial — without anyone at Guestit
creating the account by hand.

## 2. Business context and the problem being solved

The handed-over system has no front door. Every account originates from an
invitation: AUTH-004 lets a user who already holds `user.manage` invite someone
by e-mail. That works for a colleague of an existing customer. It does not work
for a restaurant that finds Guestit and wants to try it, because at that moment
nobody inside their organisation has `user.manage` — the organisation does not
exist yet.

Today that gap is closed by hand, outside the product. Every prospect costs
manual provisioning before they see anything, and the moment of highest intent —
the minute after they decide to try it — is spent waiting. Self-service
registration closes the loop from interest to a working system.

This also makes the trial a product concept instead of an arrangement, which is
why § 6 asks for decisions before anything is built.

## 3. Existing functionality — what was already handed over

**EXISTING**, not to be rebuilt:

| Item | Where |
|---|---|
| AUTH-001 Passwordless sign-in; AUTH-002 sessions; AUTH-004 invitations | `docs/product/FEATURE-INVENTORY.md` |
| HQ-001 Manage an organisation with several locations | idem |
| HQ-002 Create and configure a location | idem |
| HQ-004 Location switcher | idem |
| Tenant model and the three isolation locks | `docs/multistore/MULTI-TENANT-ARCHITECTURE.md`, ADR 0002 |
| Rate limiting, no account enumeration, audit events | `docs/security/AUTHENTICATION.md` |

**Not in the baseline — verified by searching every document in the package:**
self-service registration, a prospect flow, a trial period, a subscription or
any billing concept. None of these words occur.

## 4. Exact new requirements

All **NEW** unless marked. Proposed feature IDs, to be added to the inventory
when this feature is handed over:

| ID | Requirement |
|---|---|
| ONB-001 | A public registration flow: restaurant name and town → the registrant's name and e-mail → e-mail confirmation → a minimal room setup → the working system. |
| ONB-002 | Registration creates an organisation and one location, and makes the registrant its owner. |
| ONB-003 | E-mail confirmation reuses the identity layer's one-time code (FEAT-001). No second code mechanism and no password. |
| ONB-004 | An address that already has an account is refused with a route to sign-in, **without** revealing whether the address exists to an unauthenticated caller (§ 7). |
| ONB-005 | A trial period starts at registration; its length, end behaviour and conversion are § 6 decisions. |
| ONB-006 | A getting-started checklist in the new location: tables and zones, opening hours, booking widget. |
| ONB-007 | Abuse controls on the public endpoints: rate limits per IP and per address, and a provisioning limit. |

**MODIFIED:** B16 gains an unauthenticated entry screen offering both doors —
sign in, or register. **UNCHANGED:** the invitation flow (AUTH-004) stays
exactly as specified; registration is a second way in, not a replacement.

## 5. Functional specification

### The flow

1. **Entry.** Unauthenticated visitors choose *sign in* or *register*.
2. **Step 1 — the restaurant.** Name and town. Both required.
3. **Step 2 — the person.** Name and e-mail. The address is validated; an
   address that already has an account is handled per ONB-004.
4. **Step 3 — confirm the e-mail.** A 6-digit code, with the same rules as
   sign-in: 10 minutes, five attempts, resend locked for 30 seconds. The e-mail
   also carries a confirmation button.
5. **Step 4 — the room.** Number of tables and total seats, or *do this later*.
   These seed the location; they do not replace the real floor plan.
6. **Done.** A summary, then the working system with the checklist.

### Provisioning

The organisation and the location are created **only after the e-mail is
confirmed** (see § 7 for why the account record may exist earlier). The
registrant becomes the owner of the organisation, with a membership on the
location. Every object carries `organisation_id` and `location_id` from the
start, exactly as the tenant model requires — a trial tenant is a normal tenant.

## 6. DECISION REQUIRED — five product decisions before implementation

The trial does not exist in the baseline, so none of this can be derived. Each
needs a Product Owner answer, recorded in `docs/product/PRODUCT-DECISIONS.md`.

| # | Decision | Why it cannot be assumed |
|---|---|---|
| **DP-1** | **Trial length.** | Nothing in the project states one. The prototype shows thirty days; that is a prototype value, not a decision. |
| **DP-2** | **What happens when the trial ends.** Read-only? Blocked with the data retained? Deleted after a grace period? | This determines data retention, the reservation flow at the moment of expiry, and what a guest with a future booking experiences. It touches D5 (retention) but is not the same question. |
| **DP-3** | **Conversion.** Who converts a trial to a paying account, and does it need a payment method? | There is no billing concept anywhere in the system. If conversion is manual for now, say so explicitly — it is a valid answer and keeps the scope small. |
| **DP-4** | **Verification bar.** Is a confirmed e-mail enough to provision a tenant, or is more needed (a business check, a manual release, an allowlist)? | A public endpoint that creates tenants is a standing abuse surface; the bar is a business decision, not an engineering one. |
| **DP-5** | **Duplicate restaurants.** Two people register the same restaurant, or a colleague of an existing customer registers instead of asking for an invitation. Merge, refuse, or allow and resolve later? | Affects guest data, reporting and support. Silently allowing duplicates is the expensive option. |

Do not implement around these. If they are unanswered when a round starts, stop
and ask, per `CLAUDE.md` § 5.

## 7. Security requirements

The registration endpoints are the only unauthenticated write path in the
system. They get the same care as the sign-in path.

- **No enumeration.** The sign-in flow deliberately answers identically for a
  known and an unknown address. Registration must not undo that: a response of
  "this address already has an account" to an unauthenticated caller turns the
  registration form into an account-existence oracle for the whole platform.
  Required behaviour: respond identically whether or not the address exists,
  and deliver the outcome by e-mail — an existing account receives a sign-in
  e-mail, a new address receives a confirmation code. The user-facing
  difference lives in the inbox, not in the HTTP response.
  **This is a deliberate correction of the demonstration prototype**, which
  shows the inline message "this address already has an account" and is wrong
  on exactly this point.
- **Rate limits** per IP and per address on both registration endpoints, and a
  cap on tenants provisioned per IP per period (ONB-007).
- **No tenant before confirmation.** An unconfirmed registration creates no
  organisation, no location and no membership. Unconfirmed registrations expire
  and are cleaned up.
- **Tenant isolation from the first write.** A trial tenant is scoped like any
  other: API scope, repository filters and RLS. Out of scope returns 404.
- **Audit.** Registration started, e-mail confirmed, tenant provisioned, trial
  started — with no code or token in the log.
- **Input validation** by allowlist; restaurant and town are free text and are
  escaped on output, never interpolated into queries or markup.

## 8. Technical requirements and integration

- **Identity:** reuse FEAT-001 end to end. The confirmation code is the
  identity layer's code; after confirmation the session is created by the same
  mechanism as any sign-in. No parallel flow.
- **Tenancy:** provisioning uses the same code path as HQ-002 (create and
  configure a location) rather than a second one. If HQ-002 is not built yet,
  this feature waits for it or builds that path in a way HQ-002 then uses —
  decide in the round, do not duplicate.
- **Transactionality:** organisation, location, user, membership and trial are
  created in one transaction. A half-provisioned tenant is not acceptable.
- **Idempotency:** confirming the same code twice provisions once.
- **Observability:** a funnel metric per step (started, confirmed, provisioned,
  checklist completed) is the only way to see whether this works at all.

## 9. Dependencies

- **FEAT-001** — the identity layer. This feature cannot ship first.
- **B05** merged; **B16** for the entry screen; **HQ-002** for provisioning.
- **DP-1 … DP-5** answered (§ 6).
- A transactional mailer.

## 10. Business rules and edge cases

- An unconfirmed registration expires; the address stays free.
- Confirming twice provisions once.
- Abandoning at step 4 leaves a usable tenant with an empty room, not a broken
  one.
- Registering with an address that already has an account never creates a
  second account.
- The registrant is the owner and can invite colleagues immediately (AUTH-004).
- The tables and seats from step 4 are a starting point; the real floor plan
  replaces them without migration.
- A trial tenant appears in no other tenant's data, ever.

## 11. Implementation instructions

1. Answer DP-1 … DP-5. Without them the round does not start.
2. Contract first (`CLAUDE.md` § 3d): define the two public endpoints —
   request and confirm — with request, response, errors, validation, rate
   limits and idempotency, before writing them.
3. Build provisioning on the existing tenant path, in one transaction.
4. Build the entry screen and the four steps on the module's existing screens
   and styles; this is the same visual system as sign-in, not a new one.
5. Add the checklist to the new location.
6. Tests per § 12, including the enumeration test.
7. ADR for public tenant provisioning: it is a new trust boundary, so it needs
   a recorded decision (`CLAUDE.md` § 3c).

## 12. Acceptance criteria

1. A prospect registers, confirms by code, and reaches a working location
   without anyone at Guestit intervening.
2. Registering with an address that already has an account produces an
   identical HTTP response to a fresh address, and no second account.
3. No organisation, location or membership exists before confirmation.
4. Confirming the same code twice yields exactly one tenant.
5. The new tenant's data is invisible to every other tenant; out-of-scope
   requests return 404.
6. Rate limits refuse the documented abuse patterns.
7. The trial's end behaviour matches the DP-2 answer, proven by a test that
   moves the clock past the end.
8. Audit shows: registration started, e-mail confirmed, tenant provisioned,
   trial started — with no code or token.
9. The flow works at desktop width and at 390 px.

## 13. Testing requirements

Unit tests for validation, expiry of unconfirmed registrations and idempotent
confirmation. **A security test for enumeration**, asserting that the responses
for an existing and a fresh address are indistinguishable. A transactional test
that a failure midway leaves nothing behind. Tenant isolation tests extended to
a freshly provisioned tenant. A clock-based test for the trial boundary. An
end-to-end test of the whole flow at both widths.

## 14. Expected final behaviour

A restaurant owner finds Guestit, registers in four short steps, receives one
e-mail, types six digits, and is inside their own system with a checklist
telling them what to do first. No password, no sales call, no manual
provisioning — and from the first write, their data is as isolated as any
paying customer's.

## 15. Reference implementation

A working, tested prototype of this flow exists: the access environment built
on 2026-11-05 (sign-up, sign-in, scope chooser, step-up, session dialog, NL/EN),
with 55 browser checks passing across desktop and 390 px.

It is a **demonstration of the intended behaviour and wording**, not an
implementation to copy. Its server, mailbox and user directory run in the page.
Two points where production must deliberately differ from it:

1. It shows "this address already has an account" inline. Production must not
   (§ 7).
2. It provisions in browser storage. Production provisions a real tenant
   transactionally, after confirmation.
