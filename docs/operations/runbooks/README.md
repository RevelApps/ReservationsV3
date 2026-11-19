# Runbooks

Block B26. One page per situation: when to use it, the steps, how to check the
result, and what to record. The owner of every runbook is the role **Guestit
on-call** (register DR-109). Alerts point here (`../ALERTS.md`).

Steps that depend on the hosting provider — its console, its backup tool, its
registry — are named as such: the provider is chosen at launch (DR-07, DR-106)
and those steps are completed in the go/no-go rehearsal (`../GO-NO-GO.md`).

| Runbook | Use it when |
|---|---|
| [deploy.md](deploy.md) | releasing a version to staging or production |
| [rollback.md](rollback.md) | a release misbehaves and must be undone |
| [database-restore.md](database-restore.md) | data is lost or damaged; a backup alert |
| [file-restore.md](file-restore.md) | attachments are lost or damaged |
| [incident-response.md](incident-response.md) | something is wrong and the cause is not yet known; most alerts |
| [provider-outage.md](provider-outage.md) | email, SMS, the scanner, external data or a POS is unavailable |
| [secret-rotation.md](secret-rotation.md) | a secret leaked, a person left, or on schedule |
| [onboarding-guestit-admin.md](onboarding-guestit-admin.md) | a person needs Guestit Admin rights, or loses them |
| [trial-deletion-run.md](trial-deletion-run.md) | switching on, watching or pausing the deletion of expired trials |

Every runbook ends with **Record**: what goes into the incident log (date,
who, what was done, how long it took). Never paste personal data, secrets or
tokens there.
