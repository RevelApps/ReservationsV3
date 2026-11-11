# Authentication (Guestit Identity)

One identity layer for all Guestit modules (Reservations, CMS, POS
management, KDS, HQ, Support, Reporting). Reservations is the first consumer;
the design is not reservation-specific (ADR 0001).

**No home-grown cryptography.** Use a proven provider or library for tokens,
hashing and sessions (an OIDC provider, or a server framework with a tested
session and token implementation). Build only the domain logic around it:
memberships, roles, invitations.

## Identity model

```mermaid
flowchart LR
  U[User<br/>email, global] --> M[Membership]
  M --> O[Organisation]
  M -.optional.-> L[Location]
  M --> R[Role]
  U --> S[Session]
  U --> T[LoginToken<br/>magic link or OTP]
```

- **User** is global and has no password.
- **Membership** links a user to an organisation, optionally to one location,
  with exactly one role. Several memberships are allowed.
- **Session** belongs to a user and carries the active organisation.

## Sign-in flow (passwordless)

```mermaid
sequenceDiagram
  participant G as User
  participant FE as App
  participant API
  participant M as Mail/SMS
  G->>FE: enters email address
  FE->>API: POST /auth/request-link {email}
  API->>API: rate limit per email, IP and global
  API->>API: generate token, store HASH, TTL 10 min
  API->>M: magic link + 6-digit code
  API-->>FE: 202 (always the same answer, also for unknown addresses)
  G->>FE: clicks the link or types the code
  FE->>API: POST /auth/verify {token|code}
  API->>API: compare hash, mark single-use, count attempts
  API-->>FE: session cookie (httpOnly, Secure, SameSite=Lax)
  FE->>API: GET /me → profile, memberships, permissions
```

**Rules**
- Token: at least 128 bits of entropy, stored **hashed** only (SHA-256 or
  Argon2id), TTL 10 minutes, **single use**.
- OTP: 6 digits, same TTL, at most 5 attempts, then invalidated.
- The answer is always identical, including for an unknown email address (no
  account enumeration).
- Rate limiting: per email (5/hour), per IP (20/hour) and global; exponential
  backoff on repeated failures.
- The magic link works only in the same browser, or it asks for the code; that
  prevents a forwarded link granting immediate access.
  **DECISION REQUIRED** (D1): allow link-in-another-browser (convenience) or
  always ask for the code (safer). Recommended default: ask for the code on a
  different browser or IP subnet. Blocks B05.

## Sessions

- Stored server-side (session table); the cookie holds only a session
  identifier. The identifier rotates on sign-in and on privilege change
  (switching organisation).
- Lifetime: 12 hours of activity, extended on use; absolute limit 30 days.
  Host-stand devices in the restaurant: a longer session with device binding —
  **DECISION REQUIRED** (D2), recommended: 7 days with mandatory
  re-confirmation for sensitive actions. Blocks B05.
- `GET /auth/sessions` lists devices (IP, user agent, last seen); revocation
  is per session or all at once.
- Signing out revokes the session server-side; a stolen cookie is worthless
  afterwards.

## Account management

- **Invite:** `user.manage` invites by email with a role and scope; the
  invitation is single-use and expires after 7 days.
- **Remove/deactivate:** revoke the membership (`revoked_at`) and revoke that
  user's active sessions for that organisation. The user continues to exist
  for other organisations.
- **Email change:** confirmation on both the old and the new address; sessions
  remain, tokens expire.
- **Account recovery:** there is no password, so recovery equals access to the
  mailbox. If someone loses that, an administrator changes the email address
  (audited). For the last administrator of an organisation: support with a
  four-eyes procedure.
- **Suspicious sign-in:** new device or new country → email notification and
  an extra code confirmation; too many failed attempts → temporary block.

## Audit
`auth.login`, `auth.login_failed`, `auth.logout`, `auth.session_revoked`,
`auth.invite_sent`, `auth.invite_accepted`, `auth.membership_revoked`,
`auth.email_changed`, `auth.role_changed`. Never log tokens or codes.

## What Reservations uses from this
Only `GET /me` (identity, memberships, permissions) and the session cookie.
Reservations contains no sign-in logic of its own.
