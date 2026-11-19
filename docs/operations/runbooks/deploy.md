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

## Check
`GET /health` on every api instance shows the released SHA; the worker logs
`job completed` lines again; no alert fires.

## Record
Date, released SHA, previous SHA, migrations run, who approved, duration.
