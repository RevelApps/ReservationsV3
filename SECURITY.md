# Security

## Reporting a vulnerability

Report vulnerabilities privately to security@guestit.nl with a description,
reproduction steps and impact. Do not publish before a fix exists. Response
within two working days; status within five.

Do not use GitHub issues for reports: they are public.

## Scope

This repository holds the specification and (from block B01 onwards) the
implementation of Guestit Reservations, a standalone application: backend,
worker, database and frontend. In scope: staff sign-in and sessions,
authorization, tenant isolation, reservation and capacity logic, the public
booking pages, the Guestit Admin console, file uploads, integrations (external
restaurant data, POS walk-ins, messaging webhooks) and import.

## Principles

The full approach is in `docs/security/SECURITY-PLAN.md`; threats with
mitigation and residual risk in `docs/security/THREAT-MODEL.md`. The core:

- **Tenant isolation with three locks:** scope in the API, mandatory filters
  in the repository layer, Row Level Security in the database. An ID outside
  scope returns 404.
- **Server-side authorization** on every protected route; hiding something in
  the frontend is not security.
- **Own staff sign-in** (ADR 0013): email and password (Argon2id), opaque
  server-side sessions with CSRF protection, a personal PIN only on trusted
  shared devices, step-up for sensitive actions, lockout and rate limits;
  single-use, hashed tokens for resets and invitations. No home-grown
  cryptography.
- **Files** are stored privately in the EU, quarantined and released only
  after a clean malware scan; a scanner failure keeps them blocked.
- **Integrations are inbound only**; every event is authenticated and
  replay-safe; credentials are encrypted.
- **AI never writes** to the database; model output is untrusted input that is
  validated deterministically first.
- **No secrets in the repository**; secret scanning and dependency scans in
  CI.
- **Audit is append-only**; logs contain no tokens or full contact details.

## Security-sensitive changes

Changes to sign-in, authorization, tenant isolation, migrations, file uploads,
integrations, import processing or CI configuration require review by the
owners in `.github/CODEOWNERS`; most of these blocks are high-risk and need
explicit approval (`docs/engineering/REVIEW-LOOP.md`). A BLOCKER or CRITICAL
finding blocks the merge.

## Privacy

Guest personal data is processed to fulfil the reservation; marketing and SMS
only with consent, recorded as events. Guest data is kept 60 months and then
anonymised; expired trials are deleted 90 days after their grace period
(decision B9; legal review pending, register DR-09). Retention, export and
deletion: `docs/security/SECURITY-PLAN.md` (§ Privacy) and
`docs/database/DATA-MODEL.md` (§ Retention).
