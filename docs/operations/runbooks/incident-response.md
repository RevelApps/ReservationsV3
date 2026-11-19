# Incident response

**Use when** something is wrong and the cause is not yet known, or an alert
points here (`../ALERTS.md`).

## First 15 minutes
1. **Acknowledge** the alert so others know someone is on it.
2. **Scope:** one restaurant or all? Bookings, staff screens, emails? Check
   `GET /health/ready`, the error monitoring, and the logs by `operation`
   (`http.request` with `statusCode >= 500`, `job.*` with `outcome = failed`).
3. **Started with a release?** → `rollback.md`.
4. **A provider?** → `provider-outage.md`.
5. **Security** (a leak, an account taken over, data of one restaurant visible
   to another): treat as severity 1. Revoke the sessions involved (the user's
   sessions screen; a password reset ends every session of the account), rotate what may have leaked
   (`secret-rotation.md`), keep the logs and audit trail, and inform the
   product owner at once — a personal-data breach has a 72-hour reporting
   duty (GDPR art. 33).

## Common causes by alert
| Alert | Look at |
|---|---|
| `api-server-errors`, `error-reports` | the error monitoring: the newest error and its correlation id; the database (`GET /health/ready`) |
| `api-slow-requests` | which `path` is slow; database load; the optimizer (`optimizer over its hard time budget` lines) |
| `job-dead-lettered`, `job-failures` | the job's `operation`; the provider it calls; `dead.<name>` queue in `pgboss.job` |
| `jobs-stuck` | is the worker running? its last log line; database connections |
| `disk-usage`, `certificate-expiry` | the provider console |

## Communicate
Restaurants affected for more than 30 minutes hear it from Guestit support,
in their language. Guests are never told about internal causes.

## Close
The alert is quiet for an hour; the cause is known or an issue is open.

## Record
Timeline, impact (restaurants, bookings), cause, fix, follow-up issues. A
security incident: also what data, whose, and whether it was reported.
