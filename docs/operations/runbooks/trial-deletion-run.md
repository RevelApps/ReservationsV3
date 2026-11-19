# Trial deletion run

**Use when** switching on the deletion of expired trials, watching it, or
pausing it. Data-deleting: switching it on needs the product owner's written
approval (CLAUDE.md § 6; register DR-81 b, DR-83). Alert:
`trial-lifecycle-failed`.

The job `trial.lifecycle` runs hourly at :07 (block B28b). With
`TRIAL_DELETION` anything but `on`, it only moves trials through their states,
sends the notices, and **reports** which organisations are due for deletion.

## Before switching on
1. The written approval, with the date.
2. A database backup newer than 24 hours (`database-restore.md`).
3. Object storage is configured: without it the job refuses to delete an
   organisation that has files (it fails, and is retried).
4. Read the last reports: the `trial.lifecycle` lines with `deletionDue`.
   Check one due organisation by hand in the console.

## Switch on
Set `TRIAL_DELETION=on` for the worker and restart it. The next run deletes
each due organisation (files first, then its rows; a tombstone remains). One
organisation's failure never blocks the others.

## Watch
The first run's lines: `deleted` counts; any `trial lifecycle failed for an
organisation` line raises the alert — the organisation stays intact and the
job retries.

## Pause
Set `TRIAL_DELETION=off` (or remove it) and restart the worker. Nothing more
is deleted; deleted organisations cannot be restored except from a backup.

## Record
Approval reference, date switched on, organisations deleted per run, failures.
