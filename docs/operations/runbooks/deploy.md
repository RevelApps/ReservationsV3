# Deploy

**Use when** releasing a version. Production only after the release passed
staging and was approved (block B26 acceptance 8: the same images).

## Before
1. The pull request is merged to `main`; CI is green (while GitHub Actions is
   paused: the `npm run ci:local` summary, register DR-38).
2. Read the release's migrations (`db/migrations`, new files since the last
   release). Each follows expand → migrate → contract
   (`../../engineering/MIGRATION-STANDARD.md`). A destructive or contract step
   needs the product owner's written approval before it runs.
3. Note the image tag (the commit SHA) that runs now — that is the rollback
   target (`rollback.md`).

## Staging
1. Merging to `main` builds the three images (`web`, `api`, `worker`), tagged
   with the commit SHA (`.github/workflows/deploy-staging.yml`). Pushing and
   deploying stay off until the registry and staging exist and
   `STAGING_DEPLOY_ENABLED=true` (DR-07, DR-34).
2. Migrations first, with the migration role:
   `DATABASE_MIGRATION_URL=… npm run db:up`.
3. Then the new api and worker, then web.
4. Smoke checks: `GET /health` shows the new `commitSha`; `GET /health/ready`
   answers 200; sign in; open a day view; book on the test location; the web
   answers `/healthz`.

## Production
1. Promote the **same image tags** that passed staging — never a rebuild.
2. Migrations (expand) with the migration role, then api and worker, then web.
   Health checks gate traffic.
3. The smoke checks above, without a booking on a real restaurant: use the
   Guestit test location.
4. Watch the alerts (`../ALERTS.md`) for 30 minutes: `api-server-errors`,
   `error-reports`, `jobs-stuck`.

## Captcha keys (Cloudflare Turnstile) — for Slobodan, server admin

The public booking pages and `/signup` show a captcha only when the abuse
signals fire (decision B10). The provider is Cloudflare Turnstile (register
DR-67 a, DR-77 a), widget "Guestit Book" (mode Managed), set up in Cloudflare
for `reserveer.guestit.nl` and `book.guestit.nl`.

Ask Alex for the Turnstile keys (TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY); server environment only, never in the repo, a chat or logs.

1. In the **api** environment (not the web image, not the repository) set:
   - `CAPTCHA_PROVIDER=turnstile`
   - `TURNSTILE_SITE_KEY=<site key from Alex>` (public; the api hands it to the pages)
   - `TURNSTILE_SECRET_KEY=<secret key from Alex>` (secret store only)
   - optional `TURNSTILE_ALLOWED_HOSTNAMES=reserveer.guestit.nl,book.guestit.nl`
     (comma-separated, no `https://`, no port). Unset = the hosts of
     `PUBLIC_BOOKING_BASE_URL` and `APP_BASE_URL`. A token solved on any other
     hostname is refused, so every hostname here must also be on the widget in
     Cloudflare — including the staff host if `/signup` is to work.
2. Restart the api. With `turnstile` and a missing key or no hostname the api
   **does not start** (one `fatal` log line naming the missing variable, never
   a key value). Never use Cloudflare's public test keys outside local
   development: with `NODE_ENV=production` the api does not start with one
   (site keys such as `1x00000000000000000000AA`, secrets such as
   `1x0000000000000000000000000000000AA`; the log line names the variable).
   The api sends Cloudflare only the secret and the token, never the guest's
   IP address (`remoteip` is left out, register DR-77).
3. The web image needs no setting: its Content-Security-Policy already allows
   `https://challenges.cloudflare.com` as `script-src` and `frame-src`
   (`apps/web/security-headers.conf`, `embed-headers.conf`,
   `staff-headers.conf`). A reverse proxy in front of it must not replace these
   headers.
4. Check: `GET /api/onboarding/settings` answers
   `"captcha":{"provider":"turnstile","siteKey":"…"}` and never the secret.
   The widget appears only after many bookings or sign-ups from one address
   (403 `CAPTCHA_REQUIRED`).
5. If Cloudflare is unreachable or slow (4 seconds), a challenged request is
   refused (fails closed); ordinary bookings are not affected. Log lines
   `turnstile siteverify …` show the reason. To switch the captcha off, unset
   `CAPTCHA_PROVIDER` and restart: challenged guests are then referred to the
   restaurant.

## Check
`GET /health` on every api instance shows the released SHA; the worker logs
`job completed` lines again; no alert fires.

## Record
Date, released SHA, previous SHA, migrations run, who approved, duration.
