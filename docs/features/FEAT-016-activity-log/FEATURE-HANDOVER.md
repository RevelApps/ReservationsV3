# FEAT-016 — Handover specification

**Feature ID:** FEAT-016 — Activity log in Reports
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | **Implemented, pending review** on `feature/FEAT-016-activity-log` (2026-12-04). Details the handover leaves open follow the applied interpretation DR-150 |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Immutable audit | EXISTING | `audit_event`, REVOKE and test |
| 2 | Log tab with filters, search, CSV | NEW | `ReportsPage.tsx` |
| 3 | Names and old → new values | MODIFIED | resolved at read time (DR-141) |
| 4 | Permission "view activity log" | NEW | `audit.activity_read` |
| 5 | Indexes for 100,000 entries | NEW | per partition |

## 2. Implementation (2026-12-04)

| # | Where |
|---|---|
| 1 | unchanged: `audit_event` stays append-only (REVOKE and `apps/api/test/audit/audit.integration.test.ts`); the log adds read routes only |
| 2 | Reports → Log: `apps/web/src/features/reports/ActivityLog.tsx` (period, kind, who, text search, CSV, "Show more", a row opens the reservation), tabs in `ReportsPage.tsx`, route `/l/:id/reports/log` |
| 3 | `GET /…/:l/activity` (`apps/api/src/modules/audit/activity-log.ts`, `activity-rules.ts`): names (staff, guest, table, zone, type, phase, offer) and old → new values resolved when read; contract `packages/contracts/src/audit/activity.ts` |
| 4 | permission `audit.activity_read` (migration `20261227090000_activity_log.sql`; `AUTHORIZATION-MATRIX.md`) |
| 5 | indexes `audit_event_location_log_idx`, `audit_event_location_action_idx` on every partition (same migration) |
| item 9 | the panel's History tab reads the same entries (`ReservationEditor.tsx` `History`) |

| AC | Test |
|---|---|
| AC-1 | `apps/api/test/audit/activity.integration.test.ts` "one entry per action, with old and new values" |
| AC-2 | same file, "a table change by drag"; `apps/web/e2e/activity-log.e2e.ts` |
| AC-3 | same file, "filters, search and CSV combine"; `apps/web/src/features/reports/activity.test.tsx`; e2e |
| AC-4 | same file, "entries are immutable"; `audit.integration.test.ts` (database level) |
| AC-5 | same file, "the permission"; e2e "a host has no Log tab" |
| AC-6 | `apps/api/test/audit/activity.performance.test.ts`: 100,000 entries, every filter p95 under 300 ms (measured ≤ 115 ms locally; staging not measured) |

