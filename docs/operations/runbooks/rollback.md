# Rollback

**Use when** a release misbehaves and a fix forward is not quick. Rehearsed
before launch (block B26 acceptance 4; `scripts/drills/rollback-drill.mjs`).

## Decide
Roll back when errors or wrong behaviour started with the release and the
cause is not understood within 15 minutes. Data damage → also
`incident-response.md` and possibly `database-restore.md`.

## Steps
1. Redeploy the **previous image tags** (api, worker, web) — the SHA recorded
   in the deploy log (`deploy.md`).
2. **Do not run `db:down`.** Migrations are expand-only within a release, so
   the previous version runs on the expanded schema. A down migration can
   delete data and needs the product owner's written approval.
3. If the release contained a *contract* step (dropping or renaming
   something the previous version uses), the previous image will fail its
   readiness check: stop and escalate — this needed approval before release
   and its rollback plan is in that pull request.

## Check
`GET /health` shows the previous SHA on every instance; `GET /health/ready`
answers 200; the alert that triggered the rollback stops; a booking on the
test location works.

## Record
Date, the bad SHA, the restored SHA, why, duration, the follow-up issue.
