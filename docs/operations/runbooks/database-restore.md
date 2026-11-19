# Database restore

**Use when** data is lost or damaged (a wrong job, an operator mistake, a
storage failure), or the `backup-failed` alert fires. Drilled before launch
and then quarterly (`DEPLOYMENT-AND-OPERATIONS.md` § Backups and recovery;
block B26 acceptance 3; `scripts/drills/restore-drill.mjs`).

Recovery targets (RPO, RTO) are set when the database provider is chosen
(DR-07) and are written in the operations guide.

## Decide the point in time
1. Find when the damage started: the audit trail (`audit_event`,
   `platform_audit_event`) and the logs by correlation id.
2. Choose a point just before it. Everything after it is lost from the
   restored copy and must be re-entered or merged by hand — tell the affected
   restaurants.

## Steps
1. **Never restore over production.** Restore to a new database (the
   provider's point-in-time recovery; logical: `pg_restore` of the latest dump).
2. Verify the copy: `npm run db:status` with `DATABASE_MIGRATION_URL` pointing
   at it shows every migration of the running release; row counts of
   `reservation`, `guest`, `audit_event` are plausible.
3. Either switch the api and worker to the copy (`DATABASE_URL`) during a
   short maintenance window, or copy the lost rows from it into production
   with a reviewed script — the second keeps later changes.
4. A switch: stop the worker first (no jobs on the old database), switch,
   start the api, then the worker.

## Check
`GET /health/ready` 200; a day view with known reservations; the audit trail
continues; no `jobs-stuck` alert.

## Record
Date, the point in time chosen, what was lost, duration (against the RTO),
who decided. A drill records the same, marked as a drill.
