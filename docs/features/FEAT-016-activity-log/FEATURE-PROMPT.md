# FEAT-016 — Activity log in Reports

> Handover-003 `FEAT-016`. Copied from `../../handover/handover-003/docs/features/FEAT-016-activity-log.md`; decisions on 2026-12-03 in the register (DR-132 to DR-147) override this text where they differ. The handover IDs FEAT-010, FEAT-011 and FEAT-012 inside the text mean FEAT-020, FEAT-021 and FEAT-022.


Status: specified 2026-12-03 · handover-003 · user-facing view on the existing audit data (block B07)
Reference: Reports → Log (Rapportage → Logboek); screenshot `12-logboek-1440.png`.

## v2.0 decision update (2026-12-03)

Handed over in handover-003 and approved by the product owner on 2026-12-03 ("do everything as on this new handover"). These register decisions apply and override the text below where they differ: DR-141 (names and old → new values resolved at read time; new permission `audit.activity_read` for owners and managers).

## Why
"In case of a misunderstanding the user must be able to trace what went wrong."

## Behaviour
1. Reports gets a second tab **Log** next to Overview.
2. The log lists every change to a reservation at the location: created, time changed, table changed, party size changed, status changed, cancelled (by staff or by the guest via self-service), no-show, relocated (FEAT-013), note/tags changed, override of a rule.
3. Each entry shows: date and time, who (staff member, or "Guest via website / confirmation e-mail / Google"), the reservation (guest name, date, time, party size), the action, old value → new value.
4. Filters: period, kind of activity, staff member; free-text search on guest name, table and staff member. Clicking an entry opens the reservation.
5. Export as CSV of the filtered result.
6. Entries are **immutable**: no edit, no delete, also not through the API.
7. Access through a permission "view activity log" (default: owner and manager).
8. Retention follows the audit retention of the existing spec; guest names are anonymised together with the guest record (decision B9).
9. The same entries appear per reservation under the panel's History tab.

## Acceptance criteria
- AC-1 Each of the listed actions produces exactly one log entry with correct old and new values.
- AC-2 Moving a reservation to another table by drag shows "Table changed T4 → T7" with the acting user.
- AC-3 Filters and search combine; the CSV contains exactly the filtered rows.
- AC-4 No endpoint allows changing or deleting an entry (tested).
- AC-5 A user without the permission gets 403 and does not see the tab.
- AC-6 The list stays fast with 100,000 entries (server-side paging; p95 < 300 ms on staging data).
