# Go / no-go

Block B26 (register DR-106). Go-live stays blocked until **every launch step
below has passed**. Block B26 built and tested what can be done without a
host, vendors, a legal reviewer or devices; what needs them is listed here
and is never simulated. Each step: owner, result (PASS / FAIL / ACCEPTED
RISK with name and date), evidence.

Signed at the end by the product owner and the technical lead, after human
review #5 (`../implementation/PRODUCTION-READINESS.md`).

## A — Hosting and data (DR-07, DR-106 a)
| # | Step | Owner | Result |
|---|---|---|---|
| A1 | Hosting, managed PostgreSQL with point-in-time recovery, object storage with versioning and a backup copy chosen; all EU; processor agreements signed | product owner | |
| A2 | Recovery targets (RPO, RTO) set and written in `DEPLOYMENT-AND-OPERATIONS.md` § Backups | product owner | |
| A3 | Staging running the release candidate's images; `STAGING_DEPLOY_ENABLED=true` | Guestit on-call | |
| A4 | **Database restore drill** on staging: the provider's point-in-time restore to a new database, then `scripts/drills/restore-drill.mjs`-style comparison; timed against the RTO (block B26 acceptance 3) | Guestit on-call | |
| A5 | **File restore drill** on staging from object versions and from the backup copy (`runbooks/file-restore.md`; `scripts/drills/file-restore-drill.mjs` against the real buckets); timed | Guestit on-call | |
| A6 | **Rollback rehearsal** of staging to the previous image tags, then the checks of `scripts/drills/rollback-drill.mjs` (acceptance 4) | Guestit on-call | |
| A7 | Daylight saving and a service past midnight walked through on staging (`../implementation/DEVICE-CHECKLIST.md`) | product owner | |
| A8 | Performance budgets measured on staging (`../engineering/PERFORMANCE-BUDGETS.md`) | Guestit on-call | |
| A9 | Production runs the same images that passed staging (acceptance 8) | Guestit on-call | |

## B — Vendors and monitoring (DR-08, DR-106 b)
| # | Step | Owner | Result |
|---|---|---|---|
| B1 | Error monitoring chosen (Sentry EU region or self-hosted GlitchTip); `ERROR_MONITORING_DSN` set; a test error from api, worker and browser arrives scrubbed | Guestit on-call | |
| B2 | Malware scanner and object storage configured in staging and production (`MALWARE_SCANNER_URL`, `OBJECT_STORAGE_*`) | Guestit on-call | |
| B3 | Log platform receives api and worker logs; the log and probe rules of `ALERTS.md` configured, each made to fire once on staging | Guestit on-call | |
| B4 | Provider alerts `disk-usage`, `certificate-expiry`, `backup-failed` configured and made to fire once (acceptance 5) | Guestit on-call | |
| B5 | A named person fills the role Guestit on-call (DR-109) | product owner | |
| B6 | Email provider, sending domain verified (SPF, DKIM, DMARC); `EMAIL_PROVIDER` on | product owner | |
| B7 | SMS stays off unless DR-06 is settled (consent, opt-out, provider) | product owner | |
| B8 | Control of `reserve.guestit.com` confirmed and TLS in place (DR-05) | product owner | |

## C — Legal (DR-09, DR-106 c)
| # | Step | Owner | Result |
|---|---|---|---|
| C1 | Legal review answers `LEGAL-REVIEW-QUESTIONS.md`; answers recorded in DR-09 | product owner → legal | |
| C2 | Guest privacy notice, consent texts and email texts approved, in Dutch and English, in the locale files | product owner | |
| C3 | Terms and processing agreement for restaurants | product owner → legal | |
| C4 | Deletion and anonymisation switches (`RETENTION_GUEST_ANONYMISE`, `TRIAL_DELETION`, `REGISTRATION_PURGE`, `ATTACHMENT_PURGE`, `IDEMPOTENCY_PURGE`) stay **off** until C1 and written approval; then switched on one at a time (`runbooks/trial-deletion-run.md`) | product owner | |

## D — Security test and devices (DR-25, DR-106 d)
| # | Step | Owner | Result |
|---|---|---|---|
| D1 | External security test on staging per `../security/PENTEST-SCOPE.md`; every finding fixed and retested, or accepted by name and date (acceptance 6) | product owner | |
| D2 | `npm run test:e2e:browsers` green on Chromium, Firefox, WebKit, Chrome and **Edge** (Edge was not installed on the build machine in block B26) | Guestit on-call | |
| D3 | Device checklist on physical iPads and phones (`../implementation/DEVICE-CHECKLIST.md`) | product owner | |
| D4 | Second factor for Guestit Admin accounts decided (DR-17) | product owner | |

## E — Organisation
| # | Step | Owner | Result |
|---|---|---|---|
| E1 | The first Guestit Admin granted with `npm run admin:grant` (`runbooks/onboarding-guestit-admin.md`) | product owner | |
| E2 | Support and escalation process agreed; restaurants know whom to call | product owner | |
| E3 | Human review #5 approved (`../engineering/HUMAN-REVIEWS.md`) | product owner | PASS — APPROVED 2026-11-19 (`../../reviews/REVIEW-5.md`) |

## Launch day
1. Freeze: no merge to `main` from the go decision until launch is done.
2. Promote the approved images to production (`runbooks/deploy.md`).
3. Smoke checks with the Guestit test location; watch the alerts for an hour.
4. Grant the first Guestit Admin (E1) if not done; onboard the first
   restaurant through the console.
5. Tag the release `v1.0.0` on the deployed commit.

## Sign-off
| Role | Name | Decision | Date |
|---|---|---|---|
| Product owner | | go / no-go | |
| Technical lead | | go / no-go | |
