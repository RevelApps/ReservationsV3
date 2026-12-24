# Deployment and operations

Version 2.0 (2026-11-11). Decisions B20 (hosting), T6 (workers), T13
(observability), T14 (CI/CD and recovery). Provider choices are open
(register DR-06, DR-07, DR-08); this page describes what any choice must
provide, not a vendor.

## Environments

| Environment | Purpose | Data | Who deploys |
|---|---|---|---|
| Local | development and tests | seeds and Testcontainers | each developer / Claude Code |
| CI | every pull request | throwaway PostgreSQL per run | GitHub Actions |
| Staging | acceptance, demos, release rehearsal | synthetic or anonymised data, never production copies with personal data | GitHub Actions on merge to `main` |
| Production | restaurants and guests | live data, EU only | promotion of a tested staging release after approval |

Staging and production are fully separated: own database, own object storage,
own secrets, own provider accounts or sub-accounts.

## Topology (decision B20)

- **web** — the built React app, static files behind a web server with TLS.
- **api** — NestJS HTTP, one or more containers behind a reverse proxy.
- **Same origin for the staff app (block B16, register DR-51).** The reverse
  proxy serves the web app and forwards `/api/*` to the api with the `/api`
  prefix removed (`/api/me` → api `/me`), on the same host name, so the
  `__Host-` session cookies need no CORS. The web image's nginx serves only the
  static files; locally the Vite dev and preview servers do the forwarding.
- **worker** — NestJS pg-boss consumers: reminders, automatic check-out,
  notifications, external data sync, POS event processing, file-scan
  orchestration, retention clean-up.
- **Database** — managed PostgreSQL (version pinned in block B01) with
  `btree_gist`, encrypted connections, automated backups and point-in-time
  recovery where the provider supports it.
- **Object storage** — private EU S3-compatible buckets for attachments:
  quarantine and clean areas, versioning on.
- **Malware scanner** — a scanning service reachable only from the worker.
- Web, api and worker run as Docker containers on **self-managed VPS or
  dedicated servers**; all components and providers in the EU.

Server responsibilities that come with self-management: OS patching, firewall
(only 443 public; database reachable only from application servers), SSH key
access, container runtime updates, disk and certificate monitoring.

## Build and release (T14)

1. Every pull request: lint, typecheck, unit, integration (Testcontainers),
   contract, migration up/down, documentation validation, dependency scan.
2. Merge to `main`: build three images (web, api, worker), tag with the commit
   SHA, push to the registry, deploy to staging, run migrations, run smoke
   tests (health, sign-in, availability, a booking on a test location).
3. Production: promote the **same images** after approval; migrations first
   (expand), then the new version; health checks gate traffic.
4. Rollback: redeploy the previous image tag; migrations follow
   expand → migrate → contract, so the previous version still works on the
   expanded schema (`../engineering/MIGRATION-STANDARD.md`).

**State after block B02.** Pull requests run `docs-validate`, `pr-hygiene`,
`build-lint-unit`, `contract-diff` (the committed OpenAPI document must equal
the one generated from the Zod contracts), `migrations` (dbmate up, down, up
and the Kysely types), `security-scan` (`npm audit --audit-level=high` and a
gitleaks scan of the pull request's commits) and `images / build-and-smoke`;
integration suites run in `block-tests.yml` when the block selects them. The
images come from the root `Dockerfile` (`--target api|worker|web`), carry
`COMMIT_SHA` and are smoke-tested in CI (`.github/workflows/images.yml`): api
on port 3000 with a `/health` check, worker without a port, web as
unprivileged nginx on port 8080 with `/healthz`. On merge to `main`,
`.github/workflows/deploy-staging.yml` builds the images; its push and deploy
steps stay off until a registry and the staging environment exist (DR-07,
decision DR-34) and the product owner sets `STAGING_DEPLOY_ENABLED=true`.

## Database migrations (dbmate)

- dbmate is the **only** migration tool (T2). Migrations live in
  `db/migrations` as versioned plain SQL, each with `-- migrate:up` and
  `-- migrate:down`.
- Two database roles: a **migration role** (DDL) used only by the migration
  step, and an **application role** without DDL and without UPDATE/DELETE on
  audit tables.
- Commands (from the repository root, defined in block B01):
  `npm run db:up` (dbmate up) · `npm run db:down` (one step back) ·
  `npm run db:new <name>` · `npm run db:status` · after each migration
  `npm run db:types` regenerates the Kysely types.
- `npm run db:seed` (block B04) creates fictitious demo tenants through the
  onboarding service, for development and manual testing; running it again
  changes nothing, and it refuses to run with `NODE_ENV=production`.
- Until blocks B05 and B06 nobody can sign in, so every tenant route answers
  401 in every environment (register DR-35); only the health routes are open.

## Configuration and environment variables

Names below are the configuration contract for blocks B01 and B02; values
differ per environment and come from a secret store, never from the
repository. Integration credentials per restaurant (POS) are stored encrypted
in the database, not as environment variables.

| Variable | Used by | Purpose |
|---|---|---|
| `NODE_ENV` | all | `development`, `test`, `staging`, `production` |
| `DATABASE_URL` | api, worker | application connection (TLS): a LOGIN role that is a member of `guestit_app` and owns nothing (`GRANT guestit_app TO <login>`, block B03) |
| `DATABASE_MIGRATION_URL` | migration step | migration role connection; always the same login, which owns every object (`../engineering/MIGRATION-STANDARD.md`) |
| `TEST_DATABASE_ADMIN_URL` | tests only | optional: a disposable server where integration tests create one database per test file instead of starting Testcontainers; never set in staging or production |
| `APP_BASE_URL` | api, worker | staff app address, for links in emails; the worker needs it to run jobs (block B07) |
| `PUBLIC_BOOKING_BASE_URL` | api, web, worker | public pages, proposed `https://reserve.guestit.com` (decision B17; domain control: DR-05; routes `/book/<slug>` and `/manage/<token>`, ADR 0012; since FEAT-025 also `/bon/<token>`, the public voucher page, whose QR and e-mail links the api and the worker build from this address). Since block B15 the api builds the guest's manage link from it (`<base>/manage/<token>`); since block B22b the worker too, for the link in guest e-mails (empty = no working link) |
| `SESSION_COOKIE_NAME` | api | optional; session cookie name, default `__Host-guestit_session`; must keep the `__Host-` prefix or the API refuses it (block B05) |
| `CSRF_SECRET` | api | reserved, not used since block B05: CSRF tokens are random per session and stored hashed (register DR-43) |
| `TRUST_PROXY` | api | behind a load balancer: the trusted proxy hops (a number) or addresses (Express `trust proxy` list), so per-IP sign-in limits see the client address; unset = no proxy (block B05) |
| `CAPTCHA_PROVIDER` | api | the captcha of the public booking pages (block B37; register DR-67 a, DR-77): unset or `unconfigured` = no provider: holds and bookings are held to the hard limits only (DR-201; 30 holds and 20 bookings per address in ten minutes), a challenged sign-up or shop order is refused; `test` = the test double for local development and the end-to-end tests, refused when `NODE_ENV=production`; `turnstile` = Cloudflare Turnstile (register DR-67 a, DR-77 a: the provider for now, because it is free; Cloudflare is a US party, an EU service may follow — open point): needs `TURNSTILE_SECRET_KEY` and `TURNSTILE_SITE_KEY`, else the api stops at start; any other value stops the api at start |
| `EXTERNAL_DATA` | api, worker | the third-party restaurant data import (block B34; register DR-02, DR-98 d; the `reservations.external_data` switch): `on` = the worker synchronises verified links hourly and the console can search the provider and onboard from a record; anything else = off (default): nothing is fetched or enqueued, search and onboarding answer `503 EXTERNAL_DATA_UNAVAILABLE`, links can still be entered by hand. Stays off in production until DR-02 |
| `EXTERNAL_DATA_PROVIDER` | api, worker | the provider behind the import: `simulated` = the fixed simulated restaurant system for local development and the end-to-end tests, refused when `NODE_ENV=production`; unset = none. The real provider, its address and credential (secret store) are added once DR-02 documents its API |
| `POS_WALKINS` | api | the POS walk-in import (block B35; register DR-03, DR-99 a; the `reservations.pos_walkins` switch): `on` = the signed intake accepts events and restaurants can issue signing secrets; anything else = off (default): both answer `503 POS_WALKINS_UNAVAILABLE`, connection records still work. Stays off in production until DR-03 |
| `POS_WALKINS_PROVIDER` | api | the POS behind the import: `simulated` = events in the normalised model, for local development and the end-to-end tests, refused when `NODE_ENV=production`; unset = none. A real provider's mapping is added once DR-03 verifies its format |
| `ENCRYPTION_KEY` | api, worker | encrypts integration credentials at rest; at least 32 characters (the api refuses to start with a shorter one). Since block B35 it protects the POS signing secrets (AES-256-GCM); since FEAT-025 also the gift card codes kept for the voucher (DR-168), so selling a gift card needs it. *Rotation:* a new key makes the stored secrets unreadable — the intake then answers `401` for those connections — so after changing it every restaurant issues a new secret in Settings → Integrations → POS and enters it in its POS; sold gift cards stay valid (looked up by HMAC) but their voucher can no longer be e-mailed again or printed |
| `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_REGION`, `OBJECT_STORAGE_BUCKET_QUARANTINE`, `OBJECT_STORAGE_BUCKET_CLEAN`, `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY` | api, worker | attachment storage (T12; block B30, ADR 0018): two private buckets, path-style S3. Without the buckets and keys the attachment routes answer 503 and scan jobs retry (files stay in quarantine); the endpoint may be empty for the provider's default |
| `MALWARE_SCANNER_URL` | worker | clamd for the attachment scan (T12; block B30), `tcp://host:port`. Without it, or while it is unreachable, scan jobs retry with back-off for about a day and then mark the file `failed`; nothing is released unscanned |
| `ATTACHMENT_LINK_SECRET` | api | signs the 5-minute download links of attachments (block B30; ADR 0018), at least 32 characters, random per environment; changing it invalidates open links only. Without it the attachment routes answer 503 |
| `GIFT_CARD_CODE_SECRET` | api | the HMAC key under which gift card codes are stored and looked up (FEAT-025; register DR-164), at least 32 characters, random per environment, a key of its own. **Never rotate it while cards are valid**: every sold code would stop being found. Without it selling and looking up a code answer 503 |
| `EMAIL_PROVIDER`, `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_WEBHOOK_SECRET` | worker, api | transactional email (T15). Since block B07 `EMAIL_PROVIDER=smtp` with `SMTP_URL` sends through SMTP (locally the mail catcher); any other value leaves sending off: email jobs retry, are dead-lettered and alert, and nothing is marked sent. The production provider follows when register DR-06 is resolved; block B22b keeps the adapter provider-neutral. Since block B22b guest e-mails go out as `<restaurant> via Guestit` from `EMAIL_FROM_ADDRESS`, with the location's e-mail as Reply-To (register DR-74 h) |
| `MARKETING_FROM_ADDRESS` | worker, api | the default sender of campaign e-mails (FEAT-026; register DR-175), default `book@guestit.nl`; a value that is not an address stops the process at start. It is a **no-reply** address: campaigns from it go out as `<restaurant> via Guestit`, and the composer, the sender settings and the test send warn that replies are lost unless the organisation sets a reply-to. An organisation's own address is used instead only after the e-mail adapter verified its domain (SPF, DKIM, return-path; DMARC advised). Campaign e-mails carry `X-Guestit-Stream: marketing` and the RFC 8058 one-click unsubscribe headers. Whether campaigns get a sending subdomain of their own (O5) is open with the product owner |
| `MESSAGING_PROVIDER` | api, worker | the messaging provider (block B36; register DR-06, DR-100 a): `simulated` = SMS go to the simulated provider (nothing leaves the machine) and its webhook is accepted, for local development and the end-to-end tests; refused when `NODE_ENV=production`. `cm` = CM.com (DR-166; FEAT-026 P2, DR-176): booking and campaign SMS go to CM.com's Business Messaging API (`https://gw.messaging.cm.com/v1.0/message`) with our notification id as `reference`; CM.com status reports and inbound STOP are **not mapped yet** (the webhook accepts the simulated provider only), so with `cm` campaign results show *sent*, STOP replies do not arrive and booking SMS are not counted in the usage ledger (service usage comes from the status report) — keep production off until that is built and staging passes (DR-07). Unset (default; production until DR-06) = no SMS is sent — a queued SMS is logged `sms_unavailable`, SMS campaigns answer 409 `MARKETING_SMS_UNAVAILABLE` — and the webhook answers `503` |
| `MESSAGING_WEBHOOK_SECRET` | api | signs the messaging webhook (block B36), at least 32 characters (the api refuses a shorter one); without it the webhook answers `503` |
| `PAYMENTS_PROVIDER` | api | online payments for the gift card shop (FEAT-025 P2; ADR 0020, accepted in principle; register DR-164, DR-171 b, j): unset (default) = no online shop; `simulated` = the simulated provider, which never takes money, for local development and the tests — **refused when `NODE_ENV=production`**: the shop stays off and the start-up log says why; `paynl` = PAY. (needs `PAYNL_TOKEN_CODE` and `PAYNL_API_TOKEN`; without them the shop stays off). Any other value stops the api at start. No live sale until `GIFT_CARD_SHOP_LIVE=true` |
| `PAYNL_TOKEN_CODE`, `PAYNL_API_TOKEN` | api | PAY.: the platform's partner (alliance) API token — the token code (`AT-1234-5678`) and the token — the HTTP Basic credentials of PAY.'s order, status and refund APIs (FEAT-025; DR-171 j; they replace the sales location secret `PAYNL_SECRET` of DR-171 h). A malformed token code keeps the shop off. The API token comes from the secret store and is never logged or answered |
| `PAYNL_SERVICE_ID` | api | PAY.: the platform's default sales location (`SL-1234-5678`), optional. A location whose own sales location a Guestit Admin set (console → Payments) uses that one; a location with neither cannot sell online. A malformed value keeps the shop off |
| `PAYNL_TEST_MODE` | api | `true` = every PAY. order carries `integration.test` and goes to PAY.'s sandbox, no real money (DR-171 j); **refused when `NODE_ENV=production`** (the shop stays off and the start-up log says why); unset or `false` = live orders; any other value stops the api at start. How to try the sandbox: `docs/integrations/PAYNL-SANDBOX.md` |
| `GIFT_CARD_SHOP_LIVE` | api | the production switch of the gift card shop (FEAT-025 P2; ADR 0020): in production guests can buy only when exactly `true` — set it only after ADR 0020 is accepted, the PAY. merchant account and keys exist and the VAT and fee decisions (DR-164) are made. Outside production it is not needed. Each location still switches its own shop on |
| `SMS_PROVIDER`, `SMS_PROVIDER_API_KEY`, `SMS_SENDER_ID`, `SMS_WEBHOOK_SECRET` | worker, api | SMS (T15). Since FEAT-026 P2 (DR-176), with `MESSAGING_PROVIDER=cm`: `SMS_PROVIDER_API_KEY` is the CM.com **product token** (secret store only; sent as the `X-CM-PRODUCTTOKEN` header, never logged) and `SMS_SENDER_ID` the default sender — the shared reply-capable 097 number, so STOP works; either missing stops the process at start. `SMS_PROVIDER` and `SMS_WEBHOOK_SECRET` stay reserved (block B36 uses `MESSAGING_PROVIDER` and `MESSAGING_WEBHOOK_SECRET`, DR-100 interpretation 2) |
| `CM_WEBHOOK_TOKEN`, `CM_WEBHOOK_ALLOWED_IPS` | api | FEAT-026 P3 (DR-177): CM.com's status reports and incoming SMS. CM.com signs nothing, so its callback URLs carry a secret token: configure `https://<api>/integrations/cm/<CM_WEBHOOK_TOKEN>/status` (JSON status reports) and `…/inbound` (incoming messages on the shared 097 number) in CM.com's portal. The token is 32-128 characters of `A-Z a-z 0-9 _ -` (a shorter or other one stops the api at start), random per environment, secret store only; it is compared in constant time and logged as `:token`. Unset, or `MESSAGING_PROVIDER` not `cm`: both routes answer `404`. `CM_WEBHOOK_ALLOWED_IPS` optionally limits the callers to comma-separated CIDRs — CM.com publishes `31.169.56.0/21, 85.119.48.0/21, 188.94.184.0/22` (check before use); empty = any address. The api must see the real client address (`TRUST_PROXY` set behind the load balancer) for the allowlist and the rate limit (kind `cm_webhook`, 6000 per IP per 10 minutes). A wrong token or address answers `404` and is audited as `integration.messaging_webhook_rejected` (reason only). Rotating the token: set the new one, restart the api, change both URLs in CM.com's portal; callbacks to the old URL fail and CM.com retries them for up to 7 days |
| `MARKETING_SMS_PRICE_MILLIS` | api, worker | FEAT-026 P2 (DR-176): the price of one SMS segment in thousandths of a euro for campaign cost estimates and the monthly SMS budgets, default `90` (EUR 0.09), 1–10000; another value falls back to the default. A **placeholder until CM.com's quote**; `marketing_settings.sms_price_millis` overrides it per organisation. A location's monthly SMS budget starts at 0 (no SMS campaigns) until an organisation admin sets one under Marketing → Sms |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | api | Cloudflare Turnstile (`CAPTCHA_PROVIDER=turnstile`; DR-77 a), the widget "Guestit Book" (mode Managed). The site key is public: the api sends it to the pages in `GET /public/book/:slug` and `GET /onboarding/settings` (`captcha.siteKey`), so the web image needs no setting. The secret key stays in the api's environment (secret store), is sent only to Cloudflare's siteverify and is never logged. siteverify never receives the guest's IP address (`remoteip` is not sent, DR-77). With `NODE_ENV=production` Cloudflare's public Turnstile test keys stop the api at start. Ask Alex for the Turnstile keys (TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY); server environment only, never in the repo, a chat or logs. |
| `TURNSTILE_ALLOWED_HOSTNAMES` | api | optional: comma-separated hostnames a Turnstile token may be solved on (no scheme, port or path; an invalid one stops the api at start); unset = the hosts of `PUBLIC_BOOKING_BASE_URL` and `APP_BASE_URL`. A token from any other hostname is refused. With `turnstile` and no hostname at all the api stops at start. Each hostname must also be listed on the widget in Cloudflare |
| `ERROR_MONITORING_DSN` | api, worker | EU-hosted error monitoring over the Sentry protocol (T13; block B26, DR-107 c): Sentry's EU region or a self-hosted GlitchTip. Empty: errors are only logged. A value that is not a DSN stops start-up (decision DR-34). The browser apps learn it from `GET /client-config` and send through the api's relay `POST /monitoring/envelope` (DR-108 c), so the web image needs no setting. Choosing the vendor is a launch step (DR-08, DR-106) |
| `LOG_LEVEL` | api, worker | `fatal`, `error`, `warn`, `info` (default; production), `debug`, `trace` or `silent`; any other value stops start-up. Health-probe request lines are `debug` |
| `EXTERNAL_RESTAURANT_API_BASE_URL`, `EXTERNAL_RESTAURANT_API_CREDENTIALS` | worker | third-party .NET API (unverified, DR-02) |
| `AI_PROVIDER` | worker | import AI layer (blocks B23–B25, FEAT-027; ADR 0021; register DR-23, DR-101, DR-178): unset or `off` (default) = no AI call — the analysis discovers the columns and the mapping is manual; `simulated` = the simulated provider (a fixed dictionary of column names; nothing leaves the machine), for local development and the end-to-end tests, refused when `NODE_ENV=production`; `anthropic` = Anthropic Claude, which needs `ANTHROPIC_API_KEY` and, in production, `AI_PROVIDER_VERIFIED=true`; any other value stops the worker. Structured files are always masked before a call. Unsetting it is the kill switch of `reservations.import.ai_mapping` |
| `AI_PROVIDER_VERIFIED` | worker | `true` only after DR-23 is verified (EU processing, zero data retention, processor agreement); without it `AI_PROVIDER=anthropic` refuses to start in production |
| `AI_IMPORT_ENABLED` | worker | `false` turns the AI layer off whatever `AI_PROVIDER` says (the operator's switch); default on. Since FEAT-027 part 7 a platform_admin can also turn it off at runtime in the Guestit Admin console (`platform_setting import.ai_enabled`, read before every analysis); either switch off means off |
| `AI_IMPORT_MAX_FILE_SIZE_MB` | api | the largest import file in megabytes, 1–200 (FEAT-027); default 50 |
| `AI_IMPORT_DOCUMENTS` | worker | `true` allows original content of unstructured documents (PDF, scans, images, free text) to be sent to the provider, only for an import whose user confirmed it and, in production, only with `AI_PROVIDER_VERIFIED=true` (DR-178 b); default off |
| `ANTHROPIC_API_KEY` | worker | the Anthropic key; a secret (secret manager), never in the repository, logs or the browser |
| `ANTHROPIC_MODEL` | worker | the Claude model; default `claude-opus-5-5` |
| `ANTHROPIC_EFFORT` | worker | `low`, `medium` (default), `high`, `xhigh` or `max` |
| `ANTHROPIC_MAX_TOKENS`, `ANTHROPIC_EXTRACTION_MAX_TOKENS` | worker | output token limit of a mapping call (default 16000) and of a document extraction (default 64000, streamed) |
| `ANTHROPIC_MAX_RETRIES`, `ANTHROPIC_TIMEOUT_MS` | worker | the SDK's retries with exponential backoff on 429, 5xx and connection errors (default 4) and the request timeout (default 600000) |
| `ANTHROPIC_INFERENCE_GEO` | worker | optional: the inference region sent with each call; empty = the workspace default |
| `ANTHROPIC_PRICE_INPUT`, `ANTHROPIC_PRICE_OUTPUT` | worker | optional: dollars per million tokens for the cost estimate, overriding the built-in price table (needed for a model not in it) |
| `ANTHROPIC_BASE_URL` | worker | optional: another API endpoint (tests, a proxy) |
| `TZ` | all | always `UTC`; restaurant logic uses each location's IANA zone |
| `PORT` | api | HTTP port of the API (default 3000) |
| `API_UPSTREAM` | web (container) | where nginx asks the api for a location's frame policy for `/embed/<slug>` (default `http://api:3000`; FEAT-021 part (b), DR-158); unreachable = the embed page answers 500 |
| `NGINX_RESOLVER` | web (container) | the DNS resolver nginx uses for `API_UPSTREAM` (default `127.0.0.11`, Docker's) |
| `API_PROXY_TARGET` | web (dev and preview only) | where the Vite dev and preview servers forward `/api` (default `http://localhost:3000`); the end-to-end tests point it at their own api (block B16) |
| `E2E_API_PORT`, `E2E_BUILD_API`, `E2E_SCREENSHOTS` | tests only | end-to-end tests (block B16): port of the test api (default 3100); `0` reuses an existing api build; `1` writes the review screenshots to `docs/implementation/screenshots/b16/` |
| `COMMIT_SHA` | api | commit of the running build, reported by `GET /health`; set at image build (block B02); outside production the API falls back to the local git checkout |
| `SMTP_URL` | worker | SMTP server for `EMAIL_PROVIDER=smtp`; locally the mail catcher of `docker-compose.yml` (`smtp://localhost:1025`); not used in production before block B22 |
| `RETENTION_GUEST_MONTHS`, `RETENTION_GUEST_START`, `RETENTION_GUEST_ANONYMISE` | worker | guest retention (block B08, decision B9): period in whole months (1–240, default 60), start point `last_activity` (default) or `created`, and the anonymisation switch — **off** unless exactly `on`; while off the daily job only reports per organisation how many guests are due. Switch it on only after the legal review and with the product owner's written approval (DR-09, DR-52) |
| `IDEMPOTENCY_PURGE` | worker | removal of expired idempotency answers (block B15, job `idempotency.purge`, hourly at :20) — **off** unless exactly `on`; while off the job only reports how many are expired. A data-deleting job: switch it on only with the product owner's written approval (register DR-67) |
| `TRIAL_DELETION`, `REGISTRATION_PURGE` | worker | the trial lifecycle (block B28b, job `trial.lifecycle`, hourly at :07; register DR-81 b, DR-83): deletion of organisations whose trial deletion date passed, and of sign-ups that never became a restaurant (older than 30 days) — each **off** unless exactly `on`; while off the job only reports what it would delete (per table, counts only). The trial states and notices run regardless. Data-deleting: switch on only after the legal review (DR-09) and with the product owner's written approval; since block B30 a deletion first removes the organisation's attachment files from object storage and is refused (the job fails and retries) while storage is not configured (DR-83 interpretation 11) |
| `ATTACHMENT_PURGE` | worker | removal of the stored files of deleted and infected attachments (block B30, job `attachment.purge`, hourly at :35; register DR-91 d) — **off** unless exactly `on`; while off the job only reports how many are due. Deleted attachments are hidden at once regardless. Data-deleting: switch on only with the product owner's written approval |
| `API_JOBS` | api | the api's own job consumer (block B25; register DR-103 a): the import commit and rollback jobs (`import.commit`, `import.rollback`) run in the api process, not the worker — **on** unless exactly `off`. Keep it on in at least one api instance, or started imports wait; the worker never processes these jobs |
| `GUEST_SHARED_PHONE_THRESHOLD` | api, worker | a phone on more than this many live guests counts as shared and is no matching signal (default 3, 1–100; DR-26); the worker reads it for the import dry run (block B24) — set it the same on both |
| `RETENTION_AUDIT_MONTHS`, `RETENTION_PLATFORM_AUDIT_MONTHS` | worker | retention periods of the audit tables in whole months (1–240, default 60, decision B9); the daily report only counts what is due, nothing is deleted before the legal review (DR-09, DR-48) |
| `POSTGRES_PORT`, `MAIL_SMTP_PORT`, `MAIL_UI_PORT`, `STORAGE_PORT`, `SCANNER_PORT` | docker compose | local development only: host ports of the compose services |

## Backups and recovery (T14, DR-07)

- Managed PostgreSQL: daily backups and point-in-time recovery where supported;
  retention per the recovery targets.
- Object storage: versioning plus a separate backup copy.
- **Restore drills** on a schedule (proposed: quarterly) and before launch: a
  database restore to a point in time and a file restore, timed and recorded.
- Recovery targets (RPO and RTO) are set when the vendors are chosen and are
  written here; until then they are open (DR-07).

## Monitoring and alerting (T13)

- Structured JSON logs with correlation ids; no passwords, PINs, tokens,
  cookies, full email addresses or phone numbers.
- EU-hosted error monitoring for web, api and worker.
- Health checks: `GET /health` (liveness) and `GET /health/ready` (database,
  job queue).
- Alerts with an owner: error rate, slow requests (budgets in
  `../engineering/PERFORMANCE-BUDGETS.md`), failed or stuck jobs, notification
  failures, external sync failures, scanner backlog, disk, certificate expiry,
  backup failures.
- Audit trails are separate from application logs and access-controlled.
- Table growth (human review #5, register DR-112 b): the optimizer decision
  log (`optimizer_decision`) is not partitioned. Watch its size with the
  database metrics; partition it by month with the audit-log pattern before a
  large roll-out or when its size slows queries or retention.
- Background jobs (block B07): the worker logs one line per job run
  (operation `job.<name>`, outcome, attempt, duration; never the payload). A
  job that exhausts its retries moves to `dead.<name>` and raises an alert
  through the error reporter plus an error line with `alert: true`. Daily
  jobs (UTC): `audit.partitions` 02:15, `retention.report` 02:30,
  `guest.retention` 02:45. Every 5 minutes: `services.auto-checkout` (block
  B09). It checks out seated reservations past their planned end plus the
  location's margin (since block B13: visit status done, left at the planned
  end, one `reservation.auto_checkout` audit event each, in the location's
  tenant scope), and logs only when it checked something out (registers DR-54,
  DR-63). Every minute:
  `capacity.hold-expiry` (block B12) records the release of holds past their
  expiry (an expired hold already stopped counting at its expiry) and logs
  only when it released something (registers DR-04, DR-60). Every 10 minutes:
  `gift_card.sweep` (FEAT-025 P1 slice 3; DR-170), per location in its tenant
  scope: a package reserved through the widget is redeemed once its guest has
  arrived and released when the booking was cancelled (a no-show is left to
  staff); an active card past its last day in the location's business calendar
  gets an `expire` entry; the reminder e-mail is queued 30 days before the last
  day. Idempotent; logs only when it changed something. Every 5 minutes:
  `gift_card_order.sweep` (FEAT-025 P2; ADR 0020) queues one
  `gift_card_order.settle` per unfinished shop order older than two minutes
  (open, or paid without a card); the api runs that job — it asks the payment
  provider for the status, issues the card at most once, or marks the order
  cancelled, expired or failed (an unpaid order expires an hour after it was
  placed, plus 15 minutes of grace). An issued order is never touched.

## Runbooks (written in block B26)

Deploy · rollback · database restore · file restore · incident response ·
provider outage (email, SMS, scanner, external data, POS) · secret rotation ·
onboarding a Guestit Admin · trial deletion run.
