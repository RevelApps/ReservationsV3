# Security plan

Version 2.0 (2026-11-11): password and PIN sign-in (decisions B1, B2, T7), adaptive
captcha (decision B10), retention (decision B9), private file storage with fail-closed scanning
(T12), inbound integrations (ADR 0015).

Concrete, not general principles. Threats and residual risks:
`THREAT-MODEL.md`.

## Tenant isolation (the biggest risk)
- `organisation_id` and `location_id` mandatory on every operational table.
- All queries through repositories with automatic scope; raw SQL without scope
  is a BLOCKER in review.
- PostgreSQL **Row Level Security** as the second lock, driven by session
  variables the API sets per request.
- Object lookup always **after** scope determination; out of scope = 404.
- Automated test per module: A may see nothing of B (block B04, repeated in block B26).

## Authentication and sessions
See `AUTHENTICATION.md`: email and password (Argon2id), personal PINs on
trusted devices only, rate limits and lockout for passwords and PINs, step-up for
sensitive actions, opaque server-side sessions (7 days idle, 30 days absolute),
rotation, central revocation, CSRF tokens. Cookies: `HttpOnly`, `Secure`,
`SameSite=Lax`, `__Host-` prefix. A second factor for Guestit Admin accounts is
open (register DR-17).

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
- CORS: own origins only (the browser reaches the api under `/api` on its
  own origin, register DR-51).
- Security headers (block B26; `apps/web/security-headers.conf`, sent by the
  web image and by the preview server the end-to-end tests run against):
  `Content-Security-Policy` (`default-src 'self'`, no inline scripts or
  styles, no `eval`, `connect-src 'self'` — browser error reports go through
  the api's relay; `script-src` and `frame-src` also allow
  `https://challenges.cloudflare.com` for the Cloudflare Turnstile captcha,
  register DR-77 a, in all three header files), `Strict-Transport-Security`, `X-Content-Type-Options`,
  `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`,
  `X-Frame-Options: DENY` and `frame-ancestors 'none'`: no page — staff app
  or booking page — may be framed by another site (register DR-108).
  One exception (FEAT-021 part (b), DR-158): `/embed/<slug>` answers with
  `frame-ancestors` set to the location's allowed hosts and no
  `X-Frame-Options`; with no hosts it stays `'none'`; when the api cannot be
  asked the web server answers 500 (fails closed). nginx serves the page from
  the `/embed/` location itself, never through an internal redirect that would
  swap in another location's headers (register DR-172). A second exception
  (FEAT-025, DR-171 f): the staff app answers `Permissions-Policy` with
  `camera=(self)` (`apps/web/staff-headers.conf`) so staff can scan a voucher
  QR; the public pages (`/book/`, `/embed/`, `/manage/`, `/bon/`) keep
  `camera=()`. Test: `apps/web/src/public/staff-headers.test.ts`. Widget images are scanned
  before they show and served with `nosniff` and a sandbox policy. Tests:
  `apps/web/e2e/security-headers.e2e.ts`, `apps/web/e2e/widget-embed.e2e.ts`.

- **Online payments (FEAT-025 P2; ADR 0020, Proposed).** Only the gift card
  shop takes money, through the `payments` port; no card number, IBAN or
  provider token reaches Guestit (the guest pays on the provider's page). The
  amount is computed by the server. The provider's exchange call
  (`POST /public/payments/paynl/exchange`) is treated as a hint: only an order
  id is read, the status is asked from the provider, and the answer is the same
  for every call. The card is issued once under a row lock. `PAYNL_API_TOKEN`
  (the partner token, DR-171 j) comes from the secret store and is never
  logged or answered; provider errors are logged without bodies (a refund
  refusal keeps only PAY.'s `PAY-…` code or the HTTP status). The simulated
  provider and PAY.'s test mode are refused in production, and guests can buy
  in production only with `GIFT_CARD_SHOP_LIVE=true`. A location's PAY. sales
  location decides where its money goes: only a Guestit Admin with
  `trial.convert` sets it (step-up, version-checked, audited). Threats T28,
  T29.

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
- At rest: full disk encryption; passwords, PINs, session identifiers, reset
  links and manage tokens stored hashed only; integration credentials
  encrypted; guest email and phone are personal data (see privacy).

## Upload and import
- Reservation attachments (FEAT-005): private EU object storage; uploads land in
  **quarantine** and are released only after a clean malware scan; a scanner
  failure keeps the file in quarantine (**fail closed**); short-lived authorised
  download links; limits 10 MB per file, 10 files per reservation, 2 GB per
  location (decisions B13, T12).
- Import files: CSV, XLS/XLSX, JSON and XML only; MIME **and** content check,
  maximum size, malware scan.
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
- Retention (decision B9): personal guest data is kept **60 months**, then identifying
  details are anonymised while non-identifying statistics stay; data of an
  expired trial is deleted **90 days after the 7-day grace period**, with notice
  and an export opportunity first. Statutory exceptions (for example invoice
  retention) and the legal review are open (register DR-09).
- Allergy and dietary data is special-category data: imported only with
  explicit authorisation and a lawful basis (decision B12).
- Processor agreements with email, SMS, storage, monitoring and AI providers
  (register DR-06, DR-08, DR-23); payment providers once deposits go live.

## Dependencies, backup and incidents
- Pinned versions, automated vulnerability scans, update policy.
- Daily backups, encrypted, with a **tested** restore (block B26).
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
- **Data minimisation:** column names, types and masked sample values.
  Personal identifiers are always masked before an external AI call (decision
  B12); no option sends them unmasked.
- **Provider:** zero retention or a processor agreement; model, version and
  region recorded per import job.
- **No cross-tenant training or context:** models and decision logs stay
  within the organisation; learning across restaurants only on anonymised
  data, opt-in and off by default (decision B12).
- **Merges:** an uncertain merge requires `guest.merge` and a human; every
  merge is recorded with signals and score in provenance and audit.
- **Files:** CSV, XLS/XLSX, JSON, XML only; size and content checks, formula
  escaping, storage outside the web root, limited lifetime, scanning where
  available.
- **Optimizer:** recommendations are advice; automatic changes are limited to
  provisional, unlocked assignments before the cutoff and are audited.
