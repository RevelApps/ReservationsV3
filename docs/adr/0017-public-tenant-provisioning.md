# 0017 — Public tenant provisioning (self-registration)

- **Status:** Proposed (block B28a; for the product owner's approval with the B28a pull request) · **Date:** 2026-11-18 · **Owner:** Product Owner + Architecture
- **Affects:** blocks B28a, B28b, B26
- **Relates to:** 0002 (tenancy), 0013 (own identity); decisions B1, B4, B5, B9; FEAT-002; register DR-81

## Context
Until block B28 every organisation was created by a Guestit Admin (block B27)
or by seed and import code. FEAT-002 lets anyone on the internet create a
tenant: a new trust boundary between an anonymous visitor and the database.
The risks are account takeover through someone else's address, account
enumeration, mass provisioning, duplicate tenants for an existing restaurant
and half-created tenants.

## Decision
- **Nothing exists before verification.** A sign-up writes one global
  `registration` row (no tenant scope, row-level security not applicable): the
  email, the name, the restaurant, a password hash (Argon2id) and a token hash.
  The link token is minted by the worker when the email is sent and travels in
  the URL fragment; only its SHA-256 is stored. The link is valid 24 hours.
- **Every sign-up is separate.** A second sign-up for the same address gets its
  own row, password and token; the first verified one wins and later links
  answer `REGISTRATION_ACCOUNT_EXISTS`. Signing up again can therefore never
  replace another person's password.
- **The answer never tells whether an account exists.** `POST
  /onboarding/registrations` always answers `202 {status: accepted}` and hashes
  the password on both paths; an existing account gets a "you already have an
  account" email instead of a link.
- **Provisioning is one transaction through the one onboarding service**
  (decision B4): the user (email verified, password credential), the
  organisation, its first location, the registrant as active
  `organisation_admin`, the trial record and the audit — under the onboarding
  advisory lock, with the duplicate check inside the same transaction. A
  failure leaves nothing behind and the link still works.
- **A likely duplicate is a choice after verification** (DR-81 c): the
  registrant sees only the matches' names and towns and either asks that
  restaurant's administrators for access (nothing is created) or provisions
  anyway with a written reason, which is audited and shown in the console.
- **Abuse controls on every public route** (ONB-007): per-IP request limits,
  a captcha after a burst of sign-ups from one IP, at most three emails per
  address per hour, at most three provisioned restaurants per IP per day.
- **The visitor confirms with a button.** Opening the link does not provision,
  so an email scanner that follows links does not start a trial.
- **Only self-registration starts a trial** (DR-81 d): `trial_state` is created
  for every organisation; self-registered ones start in `trial` (30 days, then
  7 days of grace, deletion due 90 days after grace), all others are `active`.
  Conversion is manual by a `platform_admin` with step-up (decision B5, DR-11).
- The lifecycle job (grace, read-only, closing public booking, notices, export,
  deletion) is block B28b and is built switched off (DR-81 b).

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Create the user at sign-up, verify later | someone could register another person's address first and hold the account |
| Provision at sign-up, lock until verified | leaves unverified tenants behind; FEAT-002 requires nothing before verification |
| Refuse a duplicate outright | blocks a genuinely different restaurant with the same name and town |
| Provision when the link is opened | email security scanners open links and would start trials |
| Store the link token encrypted | the hash is enough; the worker mints it at send time like the other link emails |

## Consequences
- One more global table (`registration`) in `scripts/check_tenancy.py`'s
  unscoped list, with its reason; it holds personal data and needs a
  retention rule (B28b, DR-09).
- `email_outbox` can address a registration instead of a user.
- The public routes add load the abuse limits must absorb; the captcha provider
  is still to be chosen (DR-67).
- The registrant has no way to invite colleagues until a staff invitation
  screen exists (gap recorded in DR-81).
