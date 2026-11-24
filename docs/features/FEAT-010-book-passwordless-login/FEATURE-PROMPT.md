# FEAT-010 — Guestit Book passwordless entry

Owner request: 2026-11-23. Scope: this Reservations repository only.
Decision: DR-117. Base: `8a7c5c374f297353c1608e0d9295ab6e6663bb14`.

## v2.0 decision update

DR-117 records the owner's 2026-11-23 amendment to B1/B2. The new normal login
and restaurant signup use email proof; legacy password endpoints are retained.
Implementation is pending independent security review, not production acceptance.

## Outcome and acceptance

1. Retain the restaurant-photo design and `guestit. book` wordmark. Use the
   supplied prototype for Inloggen / Restaurant aanmelden and the floating dot.
2. Active, verified users sign in with an emailed single-use code. New restaurant
   signup requires no password; keep email verification and trial provisioning.
3. Remember is off by default. Opt-in gives a seven-day absolute server session;
   otherwise use a browser-session cookie with a 12-hour server maximum.
4. Card and input stay in place across steps, errors, loading and language changes.
   Verify desktop/tablet/phone geometry, keyboard focus and reduced motion.
5. Use the real API, database, outbox and SMTP worker. Never copy the prototype's
   simulated users, mailbox or browser-side authentication.
6. Preserve tenant permissions, public booking, technical identifiers and shared
   device PIN. Retain legacy password/invitation/recovery endpoints. Sensitive
   actions require fresh email proof for email/PIN sessions, or the existing
   password confirmation for legacy password sessions.
7. Test browser/session binding, single use, expiry, attempts, rate limits,
   cookie lifetime, CSRF and generic failures. Publish screenshots and handoff.

Implementation and feature-branch publication are authorized. Independent
security review is required before merge. No deployment or trial restart.
