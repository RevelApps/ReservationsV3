# FEAT-015 — Handover specification

**Feature ID:** FEAT-015 — Permissions per staff member
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | not started |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Role defaults | EXISTING | `role_permission` |
| 2 | Per-person overrides | NEW | `staff_permission_override`, `app_user_grants()` |
| 3 | Settings → Staff screen | NEW | member list, role change, permissions |
| 4 | Floor Staff change/cancel override | UNCHANGED | not overridable until DR-133 |
