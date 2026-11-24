# Guestit Book — passwordless entry

2026-11-23. **IMPLEMENTED_PENDING_REVIEW**.
Branch: `feature/B05-book-passwordless`.
Base: `8a7c5c374f297353c1608e0d9295ab6e6663bb14`.
Owner authorization: welcome, email-code login, optional seven-day session and
animated dot, retaining the photo and preventing login-field movement.
Specification: [FEAT-010](../features/FEAT-010-book-passwordless-login/FEATURE-PROMPT.md).

## Changes

Welcome → email → six-digit code; separate restaurant signup entry. Dutch and
English, resend countdown, generic errors, keyboard focus and safe return
routes. Passwordless signup keeps email verification and trial provisioning.
The restaurant photo and Book wordmark are reused. Background dots orbit slowly
and stop for reduced motion. Fixed rows and reserved feedback prevent recentering.

Remember is unchecked by default. Opt-in creates seven-day absolute session
and cookie expiry; otherwise cookies are non-persistent and the server caps
the session at 12 hours. Rotation preserves expiry. Revocation remains effective.
Email/PIN sessions can confirm sensitive actions with a code; legacy password
sessions keep their confirmation. Password settings are hidden for email sessions.

Public booking, tenant permissions and technical identifiers are preserved.
Legacy password/recovery/invitation endpoints remain compatible. Control, Teams,
guestit.nl and the expired collaboration scheduler are outside scope.

## Security and delivery

Six digits from cryptographic randomness, ten-minute expiry, five committed
guesses, row-locked single consumption. A Secure, HttpOnly, SameSite=Strict
cookie binds the challenge to its initiating browser. Step-up also binds it to
the current session and requires CSRF. Only hashes are stored; raw codes never
enter API responses, queue payloads or logs. The existing SMTP worker generates
and hashes each code with Argon2id during transactional delivery.

Unknown, disabled, unverified and address-limited identities receive the same
public shape. Requests: 20/IP/15 minutes, 600/minute globally. Delivery:
3/address/15 minutes, at least 60 seconds apart. Verification: 30/IP/15 minutes,
600/minute globally, counted before hash verification. Challenge rows are global
identity data before tenant selection, explicitly listed in the tenancy checker.

## Fresh local evidence

- All migrations applied to isolated PostgreSQL 18.7; Kysely types generated
  from the resulting 85-table database. No production database used.
- 31 API security tests passed (24 legacy + 7 email-code): generic response,
  browser binding, concurrent single use, five failed guesses, expiry/disabled
  users, 12-hour/7-day cookies, CSRF, step-up rotation/purpose binding and limits.
- 13 registration integration tests passed, including a passwordless account
  with no password credential and a 12-hour email session.
- 13 Chromium E2E tests passed against the built API, real PostgreSQL and local
  SMTP catcher: new signup, returning new user with emailed code, keyboard
  email login, invalid code, language, revocation and staff/PIN flows. Unrelated
  business fixtures use the retained password API; new login flows use UI/SMTP.
- Four final presentation checks compare exact card/input rectangles at 1440,
  768, 390 and 320px through loading, code, error and language changes. Reduced
  motion and no horizontal overflow pass. These use synthetic HTTP fixtures;
  three earlier photo/brand presentation checks also passed.

- `npm run verify` passed: lint, migration/tenancy checks, all workspace types,
  42 Python and 12 Node script tests, and 938 unit tests (contracts 62,
  observability 25, backend 151, API 334, worker 1, web 365).
- Final account/PIN guidance follows email authentication. After that copy update,
  46 focused web tests, web typechecking and focused ESLint passed. Code layout
  is unchanged from the final four viewport captures. Desktop and phone images
  were inspected directly; the dot, photo, inputs and feedback are visible.
- Documentation validation: 76 passed, zero failed; optional pyflakes skipped
  because it is not installed. Generated documentation site updated.

Initial failures corrected: new OpenAPI route expectations, password-oriented UI
fixtures and formatting. A first E2E startup exited before tests; after stopping
owned local processes the run passed. Startup diagnostics now preserve the cause
and stop test children on failure. One unchanged floor-navigation test failed in
an intermediate web run, then passed both focused and final full verification
without source changes. Unchanged broader feature coverage is reused
from the base revision; no full production acceptance is claimed.

## Screenshots

Actual built web UI; synthetic presentation data and errors:

- [Desktop welcome](screenshots/book-login/welcome-desktop.png)
- [Desktop email](screenshots/book-login/email-desktop.png)
- [Phone email](screenshots/book-login/email-mobile.png)
- [Phone code/error](screenshots/book-login/code-error-mobile.png)

## Review and rollout

Independent security review and visual acceptance are pending. Review the exact
feature diff and [Claude handoff](../../reviews/CLAUDE-BOOK-LOGIN-2026-11-23.txt).
Apply `20261220090000_email_code_login.sql`, then the matching API and worker
before enabling the web entry. Its filename follows the existing migration
ordering. Check session/outbox locks and the existing native Argon2 packaging.
Verify real SMTP sender/domain and delivery on staging before rollout.

Prefer a forward fix after passwordless registrations exist: migration down
refuses to invent missing passwords (`SET NOT NULL`). Do not force rollback or
discard identity records. No destructive migration was run. Challenge/attempt
retention follows the existing identity-data legal gate; no deletion scheduler
was enabled. Agree retention before production.

No live deployment/provider test, external penetration test, physical iOS
keyboard test, Firefox/WebKit run or independent approval is claimed.
