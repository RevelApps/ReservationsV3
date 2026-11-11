# Security plan

Concrete, not general principles. Threats and residual risks:
`THREAT-MODEL.md`.

## Tenant isolation (the biggest risk)
- `organisation_id` and `location_id` mandatory on every operational table.
- All queries through repositories with automatic scope; raw SQL without scope
  is a BLOCKER in review.
- PostgreSQL **Row Level Security** as the second lock, driven by session
  variables the API sets per request.
- Object lookup always **after** scope determination; out of scope = 404.
- Automated test per module: A may see nothing of B (B04, repeated in B26).

## Authentication and sessions
See `AUTHENTICATION.md`: passwordless, hashed single-use tokens, rate
limiting, session rotation, server-side revocation, device overview. Cookies:
`httpOnly`, `Secure`, `SameSite=Lax`, `__Host-` prefix.

## Authorization
See `AUTHORIZATION-MATRIX.md`: capability-based, server-side, scope per role,
404 out of scope, mandatory reason on override and export.

## API security
- Validate all input against a schema (types, range, length, enum) before the
  domain layer; reject unknown fields (**no mass assignment**: explicit
  allowlist per endpoint, never `Object.assign(entity, body)`).
- Rate limiting: strict on the public widget and `/auth/*`, looser on
  authenticated endpoints; per IP **and** per account.
- CSRF: `SameSite=Lax` plus a double-submit token on every state-changing
  request from the browser.
- CORS: own origins only; the public widget gets an explicit allowlist per
  location.
- Security headers: `Content-Security-Policy` (no inline scripts),
  `Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy`,
  `Permissions-Policy`, `X-Frame-Options`/`frame-ancestors` (the widget is
  embeddable only on allowed domains).

## Injection and output
- Parameterised queries or an ORM only; no string concatenation.
- XSS: React escapes by default; `dangerouslySetInnerHTML` only on
  server-side sanitised HTML (templates) through a proven sanitiser. The
  prototype sanitises client-side — that is explicitly **not** security.
- Neutralise file names and CSV fields (escape leading `=`, `+`, `-`, `@`
  against CSV injection in exports).

## Secrets and encryption
- Secrets from a secret manager, never in the repository or in frontend
  bundles. Rotation documented.
- TLS 1.2+ everywhere; HSTS. Database connections encrypted.
- At rest: full disk encryption; manage tokens and login tokens hashed only;
  guest email and phone are personal data (see privacy).

## Upload and import
- CSV, XLS/XLSX, JSON and XML only; MIME **and** content check, maximum size,
  virus scan where available.
- Files outside the web root, with a random name and limited lifetime;
  downloading only through an authorized route.
- Import never writes directly into domain tables: always through the domain
  services, with dry run and rollback (`../ai/IMPORT-PIPELINE.md`).

## Logging and audit
- Audit events append-only; application roles have no UPDATE/DELETE.
- Application logs contain **no** tokens, cookies, full email addresses or
  phone numbers; use correlation IDs and masked values.
- Retention and access to logs explicitly recorded.

## Privacy (GDPR)
- Legal basis: performance of the contract (the reservation) and consent
  (marketing). Consent recorded separately and revocable.
- Rights: access, export and deletion per guest; deletion anonymises the
  reservation history instead of erasing it (operational figures stay
  correct).
- Retention: reservations active for 24 months, then anonymised
  (**DECISION REQUIRED** (D5), depending on the customer's policy; blocks
  B07/B26).
- Processor agreements with email, SMS and payment providers.

## Dependencies, backup and incidents
- Pinned versions, automated vulnerability scans, update policy.
- Daily backups, encrypted, with a **tested** restore (B26).
- Monitoring and alerting on error rate, latency, failed sign-ins,
  authorization errors and import failures.
- Incident procedure: detect, isolate, record, report (72 hours for a data
  breach), evaluate.

## AI-specific measures

Full detail: `../ai/AI-MIGRATION-ARCHITECTURE.md` §9 and
`../ai/AI-GOVERNANCE.md`. The core:

- **AI has no database access.** Model output is a proposal in an import
  table; only the deterministic Migration Service writes to domain tables. No
  AI-generated SQL against production.
- **AI output is untrusted input:** schema validation, allowlist of target
  fields, domain and scope validation, threshold check. A rejected proposal is
  not applied "as well as possible".
- **Prompt injection:** file content goes to the model as quoted data, never
  as instructions; instructions inside cell values are ignored and would at
  worst produce a rejected mapping.
- **Data minimisation:** column names, types and masked sample values. Full
  PII only with explicit opt-in per organisation; off by default.
- **Provider:** zero retention or a processor agreement; model, version and
  region recorded per import job.
- **No cross-tenant training or context:** models and decision logs stay
  within the organisation; platform-wide models only on aggregated, anonymised
  data with consent (open decision D11).
- **Merges:** an uncertain merge requires `guest.merge` and a human; every
  merge is recorded with signals and score in provenance and audit.
- **Files:** CSV, XLS/XLSX, JSON, XML only; size and content checks, formula
  escaping, storage outside the web root, limited lifetime, scanning where
  available.
- **Optimizer:** recommendations are advice; automatic changes are limited to
  provisional, unlocked assignments before the cutoff and are audited.
