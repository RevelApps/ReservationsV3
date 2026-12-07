# FEAT-015 — Permissions per staff member

> Handover-003 `FEAT-015`. Copied from `../../handover/handover-003/docs/features/FEAT-015-staff-permission-overrides.md`; decisions on 2026-12-03 in the register (DR-132 to DR-147) override this text where they differ. The handover IDs FEAT-010, FEAT-011 and FEAT-012 inside the text mean FEAT-020, FEAT-021 and FEAT-022.


Status: specified 2026-12-03 · handover-003 · extends roles (decisions B3, B8)
Reference: Settings → Staff (Beheer → Medewerkers) → open a staff member → Permissions.

## v2.0 decision update (2026-12-03)

Handed over in handover-003 and approved by the product owner on 2026-12-03 ("do everything as on this new handover"). These register decisions apply and override the text below where they differ: DR-133 (Floor Staff change/cancel not overridable until decided).

## Behaviour
1. The role still defines the **default** set of permissions.
2. For each staff member, each permission can be **overridden**: granted although the role does not have it, or removed although the role has it.
3. The staff editor shows per permission: the effective value, and whether it "follows the role" or is "different"; a counter ("2 different from the role"); and "Back to the default of <role>" to clear all overrides.
4. Changing the role keeps the overrides (they remain relative to the new role) and shows which ones are now redundant.
5. Overrides can never exceed what the editing user is allowed to grant; platform-only and owner-only permissions cannot be granted through an override. Floor Staff restrictions from decision B3 remain: an override may grant "change/cancel bookings" only if the product owner confirms this in the decision register (DR-NEW-2); until then that permission is not overridable.
6. Every change is audited (who, when, permission, old and new value).
7. Permission checks in the API use the effective permission (role ± overrides); the frontend only reflects it.

## Data
`staff_permission_override(staff_id, location_id, permission_key, granted boolean, updated_by, updated_at)`.

## Acceptance criteria
- AC-1 A hostess with an added "view reports" override can open Reports; another hostess cannot.
- AC-2 Removing a permission by override blocks the API call (403) as well as the UI.
- AC-3 "Back to the default" removes all overrides for that person.
- AC-4 A manager cannot grant a permission the manager does not hold.
- AC-5 Audit entries exist for each change.
