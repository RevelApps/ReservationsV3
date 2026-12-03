# FEAT-016 — Handover specification

**Feature ID:** FEAT-016 — Activity log in Reports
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
| 1 | Immutable audit | EXISTING | `audit_event`, REVOKE and test |
| 2 | Log tab with filters, search, CSV | NEW | `ReportsPage.tsx` |
| 3 | Names and old → new values | MODIFIED | resolved at read time (DR-141) |
| 4 | Permission "view activity log" | NEW | `audit.activity_read` |
| 5 | Indexes for 100,000 entries | NEW | per partition |
