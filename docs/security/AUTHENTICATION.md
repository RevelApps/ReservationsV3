# Authentication

Updated 2026-11-23 (DR-119, FEAT-012). Guestit Book has **its own accounts and
sessions** (ADR 0013). The normal login uses an emailed one-time code; legacy
password endpoints remain compatible. On trusted shared devices staff switch
user with a personal PIN (decisions B1, B2 as amended by DR-119, T7). Guests do
not sign in: they use the public booking pages and a personal manage link
(RES-013).

**No home-grown cryptography.** Use proven libraries for password and PIN
hashing (Argon2id), random tokens and constant-time comparison. Build only the
domain logic around them: memberships, roles, invitations, devices.

## Identity model

```mermaid
flowchart LR
  U[User<br/>email, global] -.optional.-> PW[PasswordCredential<br/>Argon2id hash]
  U --> EC[EmailCodeChallenge<br/>browser-bound Argon2id hash]
  U --> PIN[StaffPin<br/>Argon2id hash]
  U --> M[Membership]
  M --> O[Organisation]
  M -.optional.-> L[Location]
  M --> R[Role]
  U --> S[Session]
  D[TrustedDevice<br/>per location] --> S
```

- **User** is global (one email address, verified) and may hold a legacy password
  credential and one personal PIN. New self-registration needs no password.
- **Membership** links a user to an organisation, optionally to one location,
  with exactly one role. Several memberships are allowed.
- **Session** belongs to a user, carries the active organisation and location,
  and records whether it was opened by email, password or PIN.
- **TrustedDevice** is a shared device (for example the host-stand iPad) that a
  location manager has marked as trusted for PIN switching.

## Email-code sign-in (DR-119)

`POST /auth/email-code/request` accepts an email and the explicit `remember`
choice. The response contains a challenge identifier, expiry and resend time,
never a code. Unknown, disabled, unverified and address-limited users receive
the same public shape. The mail worker generates six cryptographically random
digits and stores only an Argon2id hash. The code is valid for ten minutes,
single-use, limited to five guesses, and bound to the initiating browser by a
separate Secure, HttpOnly, SameSite=Strict `__Host-` cookie (only its hash is
stored). Consumption and the attempt counter are transactional and locked.

`POST /auth/email-code/verify` requires both the challenge and `loginCode`.
Rate limits apply across API instances (`EMAIL_CODE_LIMITS`, changed by the
review of 2026-11-24 so that nobody can lock another person out):

- **Request:** 60 per network (IP) per 15 minutes — a busy restaurant shares
  one address — and 600 per minute globally.
- **Delivery:** 3 per address *and network* per 15 minutes, at least 60
  seconds apart, so a stranger on another network cannot use up a person's
  codes; at most 10 per address across all networks per 15 minutes against
  mail flooding. The challenge stores a SHA-256 hash of the requesting IP.
- **Wrong codes per account:** after 10 wrong codes in 24 hours no new code
  is sent until the day has passed (wrong codes = attempts on the account's
  challenges minus successful ones). With at most five guesses per code this
  caps guessing at about 15 tries per account per day.
- **Verification:** 30 wrong codes per network per 15 minutes; a successful
  sign-in adds a success row that cancels its own reservation (the attempt
  log stays append-only), so sign-ins at shift change do not count. 600 per
  minute globally.

Address and account limits are silent to avoid account enumeration. No raw
code, browser token or code hash is logged.

The welcome step and new restaurant signup contain no password field. A small
**"Inloggen met wachtwoord / Sign in with password"** link on the email step
remains as a backup for accounts that have a password (owner 2026-11-24): it
uses the unchanged `POST /auth/login` below, with "Forgot your password?" next
to it, so sign-in does not depend on email delivery alone. Signup retains its
existing email verification link and trial provisioning; its email proof opens
a non-persistent 12-hour session. Existing credential records and
invitation/password-recovery routes remain compatible.

**Resend minute (owner 2026-11-24).** The one-minute resend gap and the three-per-15-minutes limit per address and network count only codes that were actually sent; a request inside the minute sends nothing and does not push the next code back. The ceiling of ten requests per address counts every request.

**Demo inbox (DR-120, development only).** For local demos the dev server can
show the code that was just emailed in a marked card on the code screen. It
reads the local mail catcher's file through a Vite dev-server route that exists
only with `DEMO_INBOX_FILE` set, and the card renders only in development with
`VITE_DEMO_INBOX=on`; production builds contain neither. Never enable it where
real accounts exist.
Since DR-128 the same card shows the link that confirms a registration, under
the same switches; no other emailed link is shown.

## Legacy sign-in with email and password

```mermaid
sequenceDiagram
  participant U as Staff member
  participant FE as App
  participant API
  U->>FE: email + password
  FE->>API: POST /auth/login {email, password}
  API->>API: rate limit per account and per IP
  API->>API: verify Argon2id hash (constant time)
  API-->>FE: session cookie (HttpOnly, Secure, SameSite=Lax) + CSRF token
  FE->>API: GET /me → profile, memberships, permissions, active location
```

**Rules**
- The answer to a failed sign-in is identical for an unknown address and a
  wrong password (no account enumeration).
- Rate limiting: 5 failed attempts per account per 15 minutes, then a temporary
  lock with growing delay; 20 attempts per IP per 15 minutes; a global limit.
  The account owner gets an email when the account is locked.
- Passwords are hashed with Argon2id; never logged, never sent back, never
  stored in clear.
- **Password policy (default, changeable in Phase 0 without a product
  decision):** at least 12 characters; common and breached passwords refused
  where a list is available; no forced periodic change.

## Sessions

- Stored server-side in PostgreSQL; the cookie holds only an opaque, random
  identifier (at least 128 bits), stored hashed.
- **Email lifetime (DR-119):** the opt-in remembered session and cookie expire
  at **7 days absolute**. Without opt-in, cookies are browser-session cookies
  and the server expires the session after **12 hours absolute**. Browser session
  restoration cannot exceed that server limit. Rotation never extends either.
- **Legacy password/PIN lifetime (decision B2):** expires after **7 days without
  use**, and after **30 days** at most, whatever the use.
- The identifier **rotates** on sign-in, on PIN switch, on step-up and on a
  change of privilege or active organisation.
- **CSRF protection** on every state-changing request: SameSite cookie plus a
  per-session token checked by the API.
- `GET /auth/sessions` lists the user's sessions (device, IP, last seen);
  revocation per session or all at once. Deactivating a user, a password reset
  and a password change revoke all of that user's sessions (**central
  revocation**).
- Signing out revokes the session server-side; a stolen cookie is worthless
  afterwards.

## PIN quick switch on shared devices

Restaurants often share one tablet at the host stand. PIN switching lets each
staff member work under their own name without typing a password during
service (decisions B1, B15).

1. A location manager marks a device as **trusted** for that location
   (`POST /auth/devices`); the device receives a long-lived device token in its
   own cookie. Trust can be revoked at any time.
2. A staff member sets a personal **PIN** after an email or legacy password sign-in
   (`PUT /auth/pin`). It is stored as an Argon2id hash.
3. On a trusted device the app shows the people with a membership at that
   location; a staff member picks their name and enters their PIN
   (`POST /auth/pin-switch`). The API opens a new, PIN-based session for that
   person on that device; the previous person's session on the device is ended.
4. A PIN works only on trusted devices of locations where the person has a
   membership.

**PIN defaults** (register DR-18, confirmed 2026-11-12):
6 digits; 5 wrong PINs disable PIN switching for that person on that device
until they sign in with email proof or their legacy password; PIN attempts rate-limited per device
and per person.

A PIN-based session can do the daily work its role allows. It can **never**
perform a sensitive action without step-up.

## Step-up for sensitive actions

Sensitive actions ask for fresh proof and then do not ask again for 10 minutes
(decision B2, DR-119). Email/PIN sessions use an email code; legacy password
sessions keep their password confirmation. The email request and verify routes
under `/auth/step-up/email-code` require the current session and CSRF token.
The challenge is bound to that exact session and cannot be used for sign-in;
success rotates identifiers while preserving the original absolute expiry.
The minimum list:

- deleting a guest, exporting guest data;
- changing a user's role, inviting or deactivating a user;
- trusting or untrusting a device, changing security settings;
- adding or changing integration credentials (POS, external data);
- Guestit Admin actions: creating or deleting an organisation, verifying an
  external restaurant link, converting a trial.

`POST /auth/step-up {password}` marks the session as recently confirmed. A
second factor for Guestit Admin and support accounts is recommended but not
decided (register DR-17).

## Account management

- **Invite:** a user with `user.manage` invites by email with a role and scope.
  The invitation link is single-use, expires after 7 days, and lets the invitee
  set their password. Built in block B06: an invitee who already has an
  account confirms their current password instead — an invitation never
  replaces a password (register DR-45); only roles the inviter holds can be
  granted (DR-46); the last organisation administrator cannot be removed (DR-47).
- **Remove or deactivate:** revoke the membership (`revoked_at`) and that user's
  sessions for the organisation. The user continues to exist for other
  organisations.
- **Email verification:** a new address is confirmed by a single-use link before
  it is used to sign in; self-registration (FEAT-002) starts the trial only
  after this confirmation.
- **Password reset:** "forgot password" sends a single-use link (token stored
  hashed, valid 30 minutes). The answer is identical for known and unknown
  addresses. A reset revokes all sessions and all PIN-based sessions of that
  user.
- **Email change:** password step-up, then confirmation on both the old and the
  new address.
- **Last administrator** of an organisation who loses access: Guestit support
  with a four-eyes procedure, audited.
- **Suspicious sign-in:** too many failed attempts → temporary lock and an email
  to the owner of the address.

## Audit

`auth.login`, `auth.login_failed`, `auth.logout`, `auth.session_revoked`,
`auth.pin_set`, `auth.pin_switch`, `auth.pin_failed`, `auth.pin_locked`,
`auth.device_trusted`, `auth.device_untrusted`, `auth.step_up`,
`auth.password_changed`, `auth.password_reset_requested`,
`auth.password_reset_completed`, `auth.invite_sent`, `auth.invite_accepted`,
`auth.membership_revoked`, `auth.email_changed`, `auth.role_changed`,
`auth.locale_changed` (block B16). Never log
passwords, PINs, tokens or codes.

## Endpoints

`POST /auth/login` · `POST /auth/logout` · `GET /auth/sessions` ·
`DELETE /auth/sessions/{id}` · `DELETE /auth/sessions` (all others) · `POST /auth/password/forgot` ·
`POST /auth/password/reset` · `PUT /auth/password` · `PUT /auth/pin` ·
`POST /auth/devices` · `DELETE /auth/devices/{id}` · `GET /auth/devices/{id}/staff` ·
`POST /auth/pin-switch` · `POST /auth/step-up` · `POST /auth/email/verify` ·
`PUT /auth/locale` (block B16) · `GET /me`. Contracts: `../api/API-CONTRACT.md`;
build: block B05.

## Sign-in screens (block B16)

The staff app's screens use these routes: `/login`, `/forgot-password`,
`/reset-password#token=…` and `/accept-invitation#token=…` (the token stays
in the URL fragment, is never sent to a server as part of a URL and is removed
from the address bar on load), `/pin` (PIN switch on the trusted device whose
id the browser remembers), and the account page `/l/:locationId/account`
(language, PIN, password change, sessions, trust this device). Step-up is an
inline panel at the action that needs it, never a dialog; the action repeats
after confirming. Every other route needs a session; without one the browser
goes to `/login` and returns to where the user wanted to go (same-app paths
only). A session that ends while the app is open (`401 UNAUTHENTICATED`)
forgets all data and asks to sign in again. The user's language is stored with
`PUT /auth/locale` and applies after sign-in and to emails (registers DR-50,
DR-51).

## As built in block B05

- Module `apps/api/src/modules/identity/`; contracts
  `packages/contracts/src/auth/auth.ts`. Cookies `__Host-guestit_session`
  (HttpOnly, SameSite=Lax), `__Host-guestit_csrf` (readable; double submit)
  and `__Host-guestit_device` (HttpOnly, SameSite=Strict, 400 days).
- Argon2id at 19 MiB, 2 iterations, 1 lane (`@node-rs/argon2`); session, CSRF,
  device and link tokens are 256 random bits stored as SHA-256 hashes. An
  unknown address costs the same hashing work as a wrong password.
- The access guard checks, in order: the route's rule, the device or session
  cookie (401), the CSRF token on changes (403), a password session where
  required and a step-up within 10 minutes for sensitive actions (403).
- Limits and the choices this document left open: register DR-43. Emails
  (lock notice, reset link) are queued in `email_outbox` and delivered from
  block B07 (DR-40): the worker mints the reset or invitation token when it
  sends, inside the delivery transaction, and puts it only in the link's URL
  fragment (`/reset-password#token=…`, `/accept-invitation#token=…`), so it
  never reaches a server log; a failed send rolls the token back (DR-49). PIN switching and device trust fail closed until block
  B06 provides memberships and permissions (DR-39; bound in block B06: only
  staff with a membership at the device's location appear and can switch).
  Users are created by invitations (block B06) and otherwise only through the
  seed and tests (DR-41).
- Audit events go to `platform_audit_event` (sign-in, sign-out, sessions,
  step-up, PIN set, password change and reset, email verification) or, with
  an organisation, to `audit_event` (device trusted or untrusted, PIN switch,
  PIN failed or locked).
