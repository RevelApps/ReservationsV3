# FEAT-015 — Handover specification

**Feature ID:** FEAT-015 — Permissions per staff member
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | **Implemented, pending review** on `feature/FEAT-015-staff-permission-overrides` (2026-12-05). Details the handover leaves open follow the applied interpretation DR-152 |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Role defaults | EXISTING | `role_permission` |
| 2 | Per-person overrides | NEW | `staff_permission_override`, `app_user_grants()` |
| 3 | Settings → Staff screen | NEW | member list, role change, permissions |
| 4 | Floor Staff change/cancel override | UNCHANGED | not overridable until DR-133 |

## 2. Implementation (2026-12-05)

| # | Where |
|---|---|
| 1 | unchanged: `role_permission`; the role stays the default |
| 2 | migration `db/migrations/20261229090000_staff_permission_overrides.sql` (`staff_permission_override`, check and trigger, `app_user_grants` applies the overrides; reversible); `apps/api/src/modules/authorization/staff-permissions.service.ts`, `staff.controller.ts`; contract `packages/contracts/src/authorization/staff.ts` |
| 3 | Settings → Staff: `apps/web/src/features/settings/StaffPanel.tsx` (list, role, permissions per group, "different from the role", counter, back to the default, redundant after a role change, step-up) |
| 4 | Floor Staff change and cancel not overridable (DR-133): contract `FLOOR_STAFF_NEVER`, service, database trigger and `app_user_grants` |

| AC | Test |
|---|---|
| AC-1 | `apps/api/test/authorization/staff-permissions.integration.test.ts` (Floor Staff with "Reports" added, another without; DR-152 h); `apps/web/e2e/staff-permissions.e2e.ts` |
| AC-2 | integration test (a removed permission answers `403` on the next request); e2e |
| AC-3 | integration test and e2e ("back to the default" removes every override) |
| AC-4 | integration test (`PERMISSION_NOT_GRANTABLE`, `ROLE_NOT_GRANTABLE`, `OWN_PERMISSIONS`, head office `404`); `settings.test.tsx` (a permission the manager lacks is not switchable) |
| AC-5 | integration test (`auth.permission_changed` per permission with old and new value, `auth.role_changed`, step-up required) |

