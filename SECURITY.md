# Security

## Reporting a vulnerability

Report vulnerabilities privately to security@guestit.nl with a description,
reproduction steps and impact. Do not publish before a fix exists. Response
within two working days; status within five.

Do not use GitHub issues for reports: they are public.

## Scope

This repository holds the specification and (from B02 onwards) the
implementation of Guestit Reservations — backend and frontend. In scope:
authentication, authorization, tenant isolation, reservation and capacity
logic, import, and the public booking widget.

## Principles

The full approach is in `docs/security/SECURITY-PLAN.md`; threats with
mitigation and residual risk in `docs/security/THREAT-MODEL.md`. The core:

- **Tenant isolation with three locks:** scope in the API, mandatory filters
  in the repository layer, Row Level Security in the database. An ID outside
  scope returns 404.
- **Server-side authorization** on every protected route; hiding something in
  the frontend is not security.
- **Passwordless authentication** with single-use, hashed tokens, short TTL
  and rate limiting. No home-grown cryptography.
- **AI never writes** to the database; model output is untrusted input that is
  validated deterministically first.
- **No secrets in the repository**; secret scanning and dependency scans in
  CI.
- **Audit is append-only**; logs contain no tokens or full contact details.

## Security-sensitive changes

Changes to authentication, authorization, tenant isolation, migrations, import
processing or CI configuration require review by the owners in
`.github/CODEOWNERS`. A BLOCKER or CRITICAL finding blocks the merge.

## Privacy

Guest personal data is processed to fulfil the reservation; marketing only
with consent. Retention, export and deletion are described in
`docs/security/SECURITY-PLAN.md` (§Privacy). Deletion anonymises history
rather than erasing it, so operational figures stay correct.
