# FEAT-012 — Guestit Book passwordless entry

Owner request: 2026-11-23. Scope: this Reservations repository only.
Decision: DR-119. Base: `8a7c5c374f297353c1608e0d9295ab6e6663bb14`.

## v2.0 decision update

DR-119 records the owner's 2026-11-23 amendment to B1/B2. The new normal login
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

## Review changes, 2026-11-24 (Claude Code; owner: "do as Codex says" plus a password backup)

Renumbered from FEAT-010 / DR-117 (taken by the floors draft and FEAT-011).
Branch `feature/B05-passwordless-review`, built on FEAT-011 with Codex's
`ea7401b` merged. Items: EXISTING = Codex's work, NEW / MODIFIED = this review.

| # | Item | Kind | Change |
|---|---|---|---|
| 1 | Password backup | NEW | "Inloggen met wachtwoord / Sign in with password" on the email step, with "Forgot your password?"; uses the unchanged `POST /auth/login`. The welcome and signup stay passwordless. |
| 2 | Resend limit | MODIFIED | 3 per address *and network* (stored `ip_hash`), plus 10 per address overall: a stranger cannot use up a person's codes. |
| 3 | Wrong codes per account | NEW | No new code after 10 wrong codes in 24 hours. |
| 4 | Per-network limits | MODIFIED | Requests 60 per 15 minutes (was 20); only wrong codes count for verification (a success row cancels its reservation). |
| 5 | Trial e2e | MODIFIED | `trial-lifecycle.e2e.ts` signs up without a password and confirms the data download with an emailed code. |
| 6 | Phone layout | MODIFIED | Link row wraps whole links at ≤ 760 px; the lower dot no longer crosses the footer. |
| 8 | Demo inbox | NEW | DR-120: a *Demo-inbox* card shows the emailed code in the local demo only (dev server, `DEMO_INBOX_FILE` + `VITE_DEMO_INBOX=on`); absent from production builds. |
| 7 | Tests | NEW | Four security tests (stranger, per-address ceiling, daily wrong codes, verify counting); password-backup unit and e2e tests. |

Not changed (accepted, recorded in DR-119): the global caps of 600 per minute
(they protect email sending and Argon2 work; infrastructure rate limiting is
expected in front of them), retention of challenge and attempt rows (agree
before production), and the migration's refused rollback once passwordless
registrations exist.
