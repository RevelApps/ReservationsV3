# FEAT-019 — Handover specification

**Feature ID:** FEAT-019 — Four languages; the guest chooses
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | **Implemented, pending review** on `feature/FEAT-019-languages` (2026-12-03). German and French texts need a native-speaker review before release (DR-132); items 7 and 8 follow the applied interpretation DR-148 |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Keyed catalogues | EXISTING | nl, en |
| 2 | German and French | NEW | catalogues for web, e-mail, notifications |
| 3 | ICU messages and plurals | MODIFIED | was i18next suffixes (DR-138) |
| 4 | Location default language | NEW | `location.default_language` |
| 5 | Switch in the user menu | MODIFIED | was the top bar |
| 6 | Restaurant-authored translations | NEW | `translations` per text |
| 7 | Change and review-request messages | NEW | DR-138 (e) |
| 8 | CSV headers in the staff language | MODIFIED |  |
