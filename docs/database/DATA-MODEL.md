# Data model

Version 2.0 (2026-11-11): own identity with passwords, PINs and trusted devices
(ADR 0013); time model with UTC instants (ADR 0016); holds (T11); integrations
(ADR 0015); notifications with an SMS usage ledger (T15); deposit-ready fields
(decision B19); retention per decision B9. Migrations are plain SQL run by **dbmate** only; queries
go through Kysely (ADR 0014).

Production model. Functional rules: `../product/PRODUCT-DECISIONS.md`. Scope
choices: `../multistore/MULTI-TENANT-ARCHITECTURE.md`. Differences from the
prototype are listed at the end.

Conventions: `id` = UUID v7 (sortable); instants as `timestamptz` (UTC); local
business dates as `date` together with the location's IANA zone; configured
local times (opening hours, service times) as `time` in location time; soft
delete through `archived_at` unless stated otherwise. Since block B04 the
database provides `app_uuid_v7()` (the `id` default), `app_set_updated_at()`
(trigger) and `app_normalise_text()` (comparison key for duplicate detection). Candidate entities below
are refined block by block; a block never finalises a table without checking
the feature requirements and the open items in
`../decisions/DECISION-REGISTER.md`.

## Naming conventions (block B03)

| Object | Rule | Example |
|---|---|---|
| Table | singular, `snake_case`; a reserved word gets a trailing underscore | `organisation`, `audit_event`, `table_` |
| Column | `snake_case`; foreign keys `<entity>_id`; instants `<event>_at` (`timestamptz`); local business dates `business_date` (`date`) | `organisation_id`, `archived_at` |
| Primary key | `<table>_pkey` | `reservation_pkey` |
| Foreign key | `<table>_<column>_fkey` | `location_organisation_id_fkey` |
| Unique | `<table>_<columns>_key` | `organisation_slug_key` |
| Check | `<table>_<rule>_check` | `reservation_party_size_check` |
| Exclusion | `<table>_<rule>_excl` | `table_assignment_no_overlap_excl` |
| Index | `<table>_<columns>_idx` | `reservation_location_id_business_date_idx` |
| RLS policy | `<table>_tenant_isolation` (further policies `<table>_<purpose>`) | `guest_tenant_isolation` |
| Migration file | `<YYYYMMDDHHMMSS>_<verb>_<object>.sql` (`npm run db:new`) | `20261112130000_extensions.sql` |

Key, unique, check and index names follow PostgreSQL's own defaults, so a
constraint declared without a name already complies; exclusion constraints
and policies are always named explicitly.

**Database foundation (block B03).** Extensions `btree_gist` and `citext`.
Roles: the migration role (the login that runs dbmate; owns every object;
the only role with DDL) and the application role `guestit_app` (NOLOGIN;
data access only — `SELECT`, `INSERT`, `UPDATE`, `DELETE` on tables the
migration role creates, no DDL, no `TRUNCATE`, no RLS bypass); api and worker
log in with a role that is a member of `guestit_app`. Row-level-security
context: `app_current_organisation_id()` and `app_current_location_id()` read
`app.organisation_id` and `app.location_id`, which the API sets per
transaction (`withTenantContext`, `packages/backend/src/database/tenant-context.ts`);
unset means NULL, so policies match nothing.

## ER diagram (core)

```mermaid
erDiagram
  ORGANISATION ||--o{ LOCATION : has
  ORGANISATION ||--o{ GUEST : owns
  ORGANISATION ||--o{ MEMBERSHIP : grants
  USER ||--o{ MEMBERSHIP : has
  USER ||--o{ SESSION : has
  USER ||--o| PASSWORD_CREDENTIAL : has
  USER ||--o| STAFF_PIN : has
  LOCATION ||--o{ TRUSTED_DEVICE : trusts
  TRUSTED_DEVICE ||--o{ SESSION : hosts
  MEMBERSHIP }o--|| ROLE : uses
  ROLE ||--o{ ROLE_PERMISSION : contains
  LOCATION ||--o{ SERVICE : defines
  SERVICE ||--o{ SERVICE_CHANNEL_POLICY : has
  LOCATION ||--o{ SERVICE_EXCEPTION : has
  LOCATION ||--o{ ZONE : has
  ZONE ||--o{ TABLE_ : has
  LOCATION ||--o{ TABLE_COMBINATION : has
  TABLE_COMBINATION ||--o{ COMBINATION_TABLE : includes
  LOCATION ||--o{ RESERVATION : hosts
  GUEST ||--o{ RESERVATION : books
  RESERVATION }o--o| TABLE_ : seated_at
  RESERVATION }o--o| TABLE_COMBINATION : seated_at
  RESERVATION }o--o| ZONE : reserved_in
  LOCATION ||--o{ IMPORT_JOB : runs
  IMPORT_JOB ||--o{ IMPORT_RECORD : contains
  ORGANISATION ||--o{ AUDIT_EVENT : records
  ORGANISATION ||--o| TRIAL_STATE : has
  LOCATION ||--o{ CAPACITY_HOLD : holds
  RESERVATION ||--o{ NOTIFICATION : triggers
  LOCATION ||--o| EXTERNAL_RESTAURANT_LINK : linked_by
  LOCATION ||--o{ POS_CONNECTION : has
  POS_CONNECTION ||--o{ POS_EVENT : receives
```

## Entities

### Organisation
Purpose: the tenant (restaurant group or single restaurant).
Fields: `id`, `name`, `slug` (unique), `country`, `onboarding_channel`
(`admin|self_registration|external_import`), `created_at`, `archived_at`.
PK `id`. No tenant scope (root). Audit: yes. Retention: unlimited, except an
expired, unconverted trial (see TrialState).
**Built in block B04** (`db/migrations/20261113090100_organisation_and_location.sql`),
plus `version` (optimistic concurrency) and `updated_at`. Created only by the
onboarding service (decision B4; `npm run tenancy:check`). Row-level security:
`organisation_tenant_isolation` on `id`. The application role cannot delete
rows (archive through `archived_at`).

### TrialState (decisions B5, B9)
Fields: `organisation_id` (PK), `state` (`pending_verification|trial|grace|
read_only|active|deletion_scheduled|deleted`), `verified_at`, `trial_ends_at`
(verification + 30 days), `grace_ends_at` (+ 7 days), `deletion_due_at`
(`grace_ends_at` + 90 days), `notices_json` (which notices went out when),
`converted_at`, `converted_by` (a Guestit Admin). In `read_only` public booking
is closed and staff can read but not change. Deletion follows notice and an
export opportunity; statutory exceptions per register DR-09.
**Built in block B28a** (`db/migrations/20261127090000_self_registration.sql`;
register DR-81): table `trial_state` with `notices` (jsonb object) for
`notices_json` and a `version`; `pending_verification` is not used (an
unverified sign-up is a Registration, not an organisation). Every organisation
has a row: the migration backfills `active`, the onboarding service writes
`trial` for `self_registration` and `active` otherwise. Check constraints keep
the dates in order and `converted_at`/`converted_by` together. Row-level
security on `organisation_id`; the application role cannot delete rows. The
state changes after the trial are block B28b.
**Lifecycle built in block B28b** (`db/migrations/20261128090000_trial_lifecycle.sql`;
register DR-83): the hourly job `trial.lifecycle` moves the state at the three
dates and records each notice in `notices` (`trial_ending`, `grace_started`,
`read_only_started`, `deletion_30`, `deletion_7`, with the time sent or
`skipped:<time>`); `deleted` only with `TRIAL_DELETION=on`. A partial index
serves the sweep. `SECURITY DEFINER` functions: `app_trials_open()` (the
running trials), `app_trial_read_only(org)` (the access guard's check) and
`app_trial_delete(org, now, execute)` — refuses any organisation not
`deletion_scheduled` past its date; counts per table, or removes every row with
that `organisation_id`, the accounts that belong to no other organisation and no
Guestit role, and the sessions, device records and invitation tokens pointing
into it; keeps the organisation as a tombstone (name `Deleted organisation`,
slug `deleted-<id>`, archived) and writes `trial.deleted` to the platform audit
with counts only.

### Registration (block B28a; FEAT-002; ADR 0017)
A sign-up before verification; global (no tenant scope — listed in
`scripts/check_tenancy.py`). Fields: `id`, `email` (citext), `name`, `locale`,
`password_hash` (Argon2id), `restaurant_name`, `town`, `country`, `timezone`,
`status` (`pending|verified|provisioned|access_requested`), `token_hash`
(SHA-256 of the emailed link token, set by the worker when it sends),
`expires_at` (24 hours), `verified_at`, `matches` (uuid[] of look-alike
organisations), `duplicate_reason`, `access_requested_for`,
`organisation_id` and `user_id` (set when provisioned), `provisioned_at`, `ip`,
`created_at`. Unique on `token_hash`. The application role cannot delete rows;
since block B28b `app_registrations_stale(before, delete)` counts the sign-ups
that never became a restaurant after 30 days and deletes them only with
`REGISTRATION_PURGE=on` (DR-09, DR-83 interpretation 8). `email_outbox` can address a
registration (`registration_id`; `user_id` became nullable) for the templates
`registration_verify`, `registration_exists` and
`registration_access_request`.

### Location
Purpose: one location; carrier of all operational configuration.
Fields: `id`, `organisation_id` (FK), `name`, `slug`, `timezone` (IANA, mandatory), `address`, `phone`, `email`, `settings_json`, `archived_at`.
`public_slug` is unique across the whole platform and forms the public address
`reserve.guestit.com/book/<public_slug>` (decision B17, FEAT-009 O2).
Index: `(organisation_id, slug)` unique; `public_slug` unique. Lifecycle:
archive, never hard-delete while reservations exist.
**Built in block B04:** `address` is stored as `address_line`, `postal_code`,
`town` (mandatory; duplicate detection compares organisation name and town)
and `country` (ISO 3166-1 alpha-2); plus `version` and `updated_at`. The time
zone is checked against PostgreSQL's zone list by a trigger
(`location_timezone_check`), slugs are lower-case words joined by hyphens
(3–63 characters). Row-level security: `location_tenant_isolation` on
`organisation_id`, narrowed to one location when the context names one. The
application role cannot delete rows.

*Block B22c (register DR-75 d):* `sibling_shown` (boolean, default true) —
"suggest me on the other locations' booking pages". The public page reads the
suggestions through `app_public_siblings(location_id)` (SECURITY DEFINER;
name, public slug and town of the other non-archived, opted-in locations of
the same organisation, only while the organisation's switch is on), because
public routes have no tenant context.

*DR-191 (1):* `hide_phone_in_guest_messages` (boolean, default false) — while
true, the public booking page and the guest's reservation page answer no
phone; staff screens keep the number.

*DR-191 (2):* `location_opening_hours` (`organisation_id`, `location_id`,
`weekday` ISO 1–7, `opens`, `closes` as `time` in the location's zone,
`closes_next_day`; key `(location_id, weekday, opens)`) — the opening hours
shown to guests, several blocks a day, a block may run past midnight. Display
only: availability never reads them; closing days stay in `service_exception`.
The application replaces a location's blocks at once and refuses overlaps.

*DR-191 (A):* `service_zone` (`organisation_id`, `location_id`, `service_id`,
`zone_id`; key `(service_id, zone_id)`) — the zones a service may seat guests
in; no rows = every zone. The constraint engine applies it (overridable as
`service-zone`); a zone is archived, never deleted, so its links stay.

*DR-191 (B):* `zone.booking_mode` (`instant` default | `request`) — online,
a request zone's tables are never booked at once; an online booking that
only a request zone can take arrives there as a request without a table.

### User
Purpose: a person (staff, HQ, Guestit Admin). Global, not tenant-bound.
Fields: `id`, `email` (citext, unique), `email_verified_at`, `name`, `locale`
(`nl|en`, UI language; Dutch default for restaurant staff), `status`
(`active|disabled|locked`), `failed_login_count`, `locked_until`,
`last_login_at`, `created_at`.

### PasswordCredential / StaffPin / TrustedDevice (ADR 0013)
PasswordCredential: `user_id` (PK), `password_hash` (Argon2id), `changed_at`.
StaffPin: `user_id` (PK), `pin_hash` (Argon2id), `set_at`.
TrustedDevice: `id`, `location_id`, `label`, `device_token_hash`,
`trusted_by`, `trusted_at`, `revoked_at`, `last_seen_at`.
PinFailure: `(device_id, user_id)`, `failures`, `disabled_until_password_at`.
Never stored in clear; never logged (`../security/AUTHENTICATION.md`).

**Built in block B05** (`db/migrations/20261113150000_identity.sql`,
`20261113150100_audit_and_email_outbox.sql`). The user table is `user_`
(`user` is a reserved word) with `lock_count` (temporary locks since the last
successful sign-in; each lasts longer) and `version`; `status` is
`active|disabled` — a temporary lock is `locked_until`. `trusted_device` also
carries `organisation_id` (row-level security) and `revoked_by`; a trigger
checks that its location belongs to its organisation. `pin_failure` is keyed
by `(trusted_device_id, user_id)`. New: `auth_attempt` (rate-limiter evidence:
kind, IP, user, device, outcome, time; insert-only), `email_outbox` (DR-40)
and `platform_audit_event` (DR-32). The identity tables, `auth_attempt`,
`email_outbox` and `platform_audit_event` are global (no tenant scope; register
DR-43); the application role never deletes from them. Since block B07 the
application role reads `email_outbox` and updates only its delivery state
(`sent_at`, or `discarded_at` with `discard_reason` `user_inactive` |
`invitation_not_pending`); the worker delivers it (DR-48). Since block B28b
`email_outbox.organisation_id` names the organisation of the trial notices
(`trial_ending`, `trial_grace`, `trial_read_only`, `trial_deletion_notice`;
required for them), discarded as `trial_converted` when the trial was
converted before sending. The pg-boss job
tables live in schema `pgboss`, created by a dbmate migration; job data holds
ids only. Two `SECURITY DEFINER`
functions return scope ids only: `app_resolve_trusted_device(token_hash)` and
`app_trusted_device_scope(id)`.

### Membership
Purpose: links a user to an organisation and optionally a location, with a role.
Fields: `id`, `user_id`, `organisation_id`, `location_id` (nullable = whole organisation), `role_id`, `status`, `invited_by`, `invited_at`,
`accepted_at`, `revoked_at`.
Unique: `(user_id, organisation_id, location_id)`. Audit: yes (AUTH-004/005).

**Built in block B06:** `status` (`invited|active|revoked`, CHECK that the
timestamps match), `version`, `created_at`, `updated_at`; the unique key is a
partial index on non-revoked rows (NULLS NOT DISTINCT), so a revoked person
can be invited again (DR-45). A trigger checks that the location belongs to
the organisation, that the role is a standard role or the organisation's own,
never a platform role, and that the role's scope type fits (a location role
needs a location, an organisation role none). Tenant table with row-level
security; the application role cannot delete memberships.
**FEAT-024 P11 (DR-161 ah):** `status` also takes `suspended` (access switched
off at the location: accepted, not revoked, `suspended_at` set), with
`suspended_at` and `suspended_by`; every access check reads `status = 'active'`,
so a suspended membership grants nothing and keeps its history.
`platform_membership` (`user_id`, `role_id`, `reason`, `granted_by`,
`granted_at`, `expires_at`, `revoked_at`, `revoked_by`) holds the Guestit
roles; read-only for the application (DR-45; granted by the owner until a
console screen for it is decided).
`support_access_grant` (block B27a; decision B5; register DR-79 b): `id`,
`organisation_id`, `user_id`, `reason` (5–500 characters), `granted_at`,
`expires_at` (after `granted_at`, at most 8 hours later), `revoked_at`,
`revoked_by` (both or neither), `created_at`. A support user's access to one
organisation; revoked, never deleted. Tenant table with row-level security;
the application inserts and sets `revoked_at`/`revoked_by` only. A `support`
platform membership holds only `organisation.read` and `support.access`
everywhere; `app_user_grants` adds the role's other permissions for the
organisation of each live grant. The console reads across tenants only
through SECURITY DEFINER functions: `app_admin_organisations()`,
`app_support_grants(user, grant)` and, for the owner-email duplicate signal,
`app_find_organisations_by_member_email(email)` (ids only).

### Role / Permission / RolePermission
Role: `id`, `organisation_id` (null = platform role), `key`, `name`,
`scope_type` (`location|organisation|platform`), `system` (bool).
Permission: `key` (e.g. `reservation.create`), `description`.
RolePermission: `(role_id, permission_key)`.
See `../security/AUTHORIZATION-MATRIX.md`.

**Built in block B06:** `scope_type` adds `location_or_organisation`
(`read_only`); `role_permission.with_reason` marks the ◐ cells. The migration
seeds the 28 permissions and the 8 standard roles of the matrix; the
application role can only read `permission`, `role` and `role_permission`.
Organisation roles (`organisation_id` set, `system = false`) are evaluated
like the standard ones; their routes come in block B22 (DR-44). Two
`SECURITY DEFINER` functions return ids and keys only: `app_user_grants(user,
at)` (the active grants of a user at an instant, ignoring revoked and invited
memberships, archived places and disabled users) and
`app_membership_scope(id)`. `one_time_token.membership_id` and
`email_outbox.membership_id` link an invitation; `session.revoked_reason` adds
`membership_revoked`.

### StaffPermissionOverride (FEAT-015; register DR-133, DR-152)
`staff_permission_override`: `organisation_id`, `membership_id` (deleted with
the membership), `permission_key` (foreign key to `permission`), `granted`
(true = granted although the role lacks it, false = removed although the role
has it), `updated_by`, `updated_at`; key `(membership_id, permission_key)`.
No row means the permission follows the role. A CHECK refuses
`location.read`, the owner's organisation-wide permissions
(`location.manage`, `reservation.group_manage`, `import.dietary`) and the
Guestit permissions; a trigger allows only a location membership of the same
organisation and refuses granting `reservation.modify` or `reservation.cancel`
to the standard Floor Staff role (decision B3, until DR-133 is decided).
Tenant table with row-level security. `app_user_grants` returns the role's
permissions without the removed ones plus the granted ones, so the API checks
the effective permission on the next request (DR-45).

### Session / OneTimeToken
Session: `id` (stored as a hash of the opaque cookie value), `user_id`,
`active_organisation_id`, `active_location_id`, `auth_method` (`password|pin`),
`trusted_device_id` (nullable), `step_up_at`, `csrf_secret_hash`, `created_at`,
`last_seen_at`, `idle_expires_at` (+7 days on use), `absolute_expires_at`
(created + 30 days), `revoked_at`, `ip`, `user_agent`, `rotated_from`.
OneTimeToken: `id`, `user_id` or `email`, `purpose`
(`password_reset|email_verification|invitation`), `token_hash`, `expires_at`,
`consumed_at`. Single use; stored **hashed** only.

**Built in block B05:** `session.id` is a UUID and the cookie value is stored
only as a SHA-256 hash in `token_hash` (so a session can be listed and revoked
by id without exposing anything; DR-43); `csrf_token_hash` replaces
`csrf_secret_hash`; `revoked_reason` records why
(`logout|rotated|revoked|password_changed|password_reset|pin_switch|device_untrusted`).
CHECKs: at most 30 days, idle expiry never past the absolute expiry, a PIN
session always on a trusted device. `one_time_token.user_id` is NOT NULL;
consuming is one atomic UPDATE (of two simultaneous uses exactly one wins).

### Service (week service)
Purpose: a block in which guests may arrive.
Fields: `id`, `organisation_id`, `location_id`, `weekday` (1–7), `name`,
`start_time`, `end_time`, `active`, `capacity_mode` (`inherit|own|unlimited`),
`capacity_value`, `sort_order`, `version`, `created_at`, `updated_at`,
`archived_at`.
Invariant: `end_time <= start_time` means the service runs into the next day.
Identity is `id` — never name or time (PRODUCT-DECISIONS §1).
CHECKs (block B09): `capacity_value` ≥ 1 exactly when `capacity_mode = own`;
whole minutes. `active = false` closes it on every channel, while it stays
listed and still classifies; `archived_at` set means it is no longer bookable
or listed but still classifies existing arrivals (PRODUCT-DECISIONS §7;
register DR-55). The application role may not delete it.

### ServiceChannelPolicy
Fields: `service_id`, `channel` (`online|counter`), `organisation_id`,
`location_id`, `mode` (`inherit|own|closed`), `start_time`, `end_time`.
Unique: `(service_id, channel)`. Clamped to the service (PRODUCT-DECISIONS §2).
CHECK: times exactly when `mode = own`. Composite foreign key
`(location_id, service_id)` keeps it in its service's location.

### ServiceException
Fields: `id`, `organisation_id`, `location_id`, `kind` (`close|amend`),
`date_from`, `date_to`, `applies_online`, `applies_counter`, `reason`,
`version`, `created_at`, `updated_at`, `archived_at`, and per service a
`ServiceExceptionShift`: `(exception_id, service_id, organisation_id,
location_id, mode (inherit|override|closed), start_time, end_time)` (times
exactly when `mode = override`; a service not listed in an amend is closed).
Takes precedence over the week policy (PRODUCT-DECISIONS §2). CHECKs: ordered
dates, at most 366 days, at least one channel. Archived, never deleted.
FEAT-024 P8 (register DR-161 s; migration `20261231150000`): a closing day as
in the prototype — `name` (1–100), `closed_from`/`closed_to` (both or neither,
only for `close`, end after start: no arrivals in that part of each day of the
period; null = the whole day), `widget_notice` (default false), `guest_text`
(≤ 500, shown on the booking page) and `note` (≤ 1000, team only).

### LocationServiceSettings, StayPartyRule, StayCustomRule (block B09; SVC-007)
`location_service_settings`: one row per location — `default_stay_minutes`
(15–720, default 90), `turn_minutes` (0–240, default 15),
`auto_checkout_minutes` (0–720, 0 = off), `version`. Absent until first
saved; the API then answers the defaults with version 0.
`stay_party_rule`: `(location_id, party_size)` → `min_minutes`, `max_minutes`.
`stay_custom_rule`: `id`, `location_id`, `position` (unique per location),
`party_size`, `weekdays` (ISO 1–7; empty = every day), optional
`start_time`–`end_time` (both or neither; may pass midnight), `min_minutes`,
`max_minutes`. Resolution: the narrowest matching custom window, then the
lowest position; else the party-size rule; else the default (register DR-54).
Every table carries `organisation_id` and `location_id` with row-level
security. `app_auto_checkout_locations()` (SECURITY DEFINER) gives the
auto-checkout job the switched-on locations and their zone — ids and settings
only.

### Zone
Fields: `id`, `organisation_id`, `location_id`, `name`, `online_bookable`,
`priority`, `overbook_pct` (whole 0–30, CHECK), `sort_order`, `version`,
`created_at`, `updated_at`, `archived_at`.

### ZoneRemoval (FEAT-013; register DR-137, DR-140, DR-153)
`zone_removal`: `id`, `organisation_id`, `location_id`, `zone_id`,
`snapshot` (jsonb: the archived table and combination ids, and per relocated
reservation its table and zone before and after, whether it was locked, and
its version after the move), `removed_by`, `removed_at`, `undo_until`
(after `removed_at`, CHECK), `undone_at`, `undone_by`. One row per removal;
the undo reads it. Removing archives the zone, its tables and combinations —
never deletes them — so `reservation.zone_id` keeps pointing at the zone in
history. Tenant table with row-level security (organisation and location).

### GuestMessage (FEAT-017, FEAT-014 item 7; register DR-145, DR-155)
`guest_message`: `id`, `organisation_id`, `location_id`, `guest_id`
(deleted with the guest), `reservation_id` (the guest's latest reservation at
the location; set null when it goes), `direction` (`in|out`), `channel`
(`sms|email`; only `sms` arrives so far, DR-155 b), `body` (1–2000, personal
data), `address` (the guest's number, to answer on; shown masked), `provider`
and `provider_event_id` (inbound; unique per organisation and provider, so a
repeated event is stored once), `notification_id` (a reply: its notification
with template `staff_reply`), `sent_by` (a reply's writer), `occurred_at`,
`read_at` (inbound only, CHECK), `created_at`. An inbound row needs its
provider event, CHECK. Tenant table with row-level security (organisation and
location). `notification.template` also allows `staff_reply` (a reply staff
wrote; its text lives here, not in the notification). A guest merge moves the
merged guest's messages to the survivor and records them in
`guest_merge.moved_message_ids`, so its undo moves exactly these back; guest
retention deletes the messages of an anonymised guest.

### WidgetDesign (FEAT-021; register DR-146, DR-157)
`widget_design`: primary key (`location_id`, `status`), `organisation_id`,
`status` (`draft|published`), `design` (jsonb, the `WidgetDesign` document of
`packages/contracts/src/widget/widget-design.ts`: layout, logo, packages with
description and price per reservation type, `palette`, button text, corners,
font, texts per language, placement), `version` (the draft's guard against two
editors), `updated_at`, `updated_by`, `published_at` and `published_by` (set on
the published row, CHECK). At most one draft and one published row per
location; a location without a published row shows the design derived from its
widget look settings. Rows are replaced, never deleted (DELETE revoked from the
application role). Tenant table with row-level security (organisation and
location).

Part (b) (DR-158): the design also carries `logo.image`, `top` (variant, photo,
height, zoom, focus point) and a `photo` per package — ids of widget assets.

FEAT-022 (DR-159): the design also carries `email` — the confirmation e-mail's
own logo (`image`, `height`, `background`, `bar`, `centred`), `heading` per
language and `promotion` (`enabled`, `photo`, `title`, `text`, `button` per
language, `url`, https only). No new table: it is published with the widget.

`widget_asset`: `id`, `organisation_id`, `location_id`, `content_type`
(`image/jpeg|image/png|image/webp`, CHECK), `size_bytes`, `sha256` (UNIQUE per
location), `storage_key`, `scan_status` (`quarantined|clean|infected|failed`),
`scan_detail`, `scanned_at`, `created_at`, `created_by`. The bytes are in the
object store (`org/<o>/loc/<l>/widget/<id>`). Never deleted (DELETE revoked).

`location_menu` (FEAT-024 P9; DR-161 ab): `id`, `organisation_id`,
`location_id`, `name` (1–80), `description` (≤ 200), `position`, `published`,
the file (`file_name`, `content_type` = `application/pdf`, `size_bytes`,
`sha256`, `storage_key` `org/<o>/loc/<l>/menu/<id>/<sha256>`, `scan_status`
`quarantined|clean|infected|failed`, `scan_detail`, `scanned_at`,
`file_uploaded_at` — all or none), `removed_at`, `version`, `created_at`,
`created_by`, `updated_at`. CHECK: published only with `scan_status = clean`.
Never deleted (DELETE revoked); removing sets `removed_at`. RLS by
organisation and location.

`location_menu_view`: primary key (`menu_id`, `month`), `organisation_id`,
`location_id`, `views`: guest opens of a card's file per calendar month of the
location (first day of the month, CHECK). RLS by organisation and location.

`location_setup_step` (FEAT-024 P10; DR-161 ad): primary key (`location_id`,
`step`), `organisation_id`, `step` (`widget|emails`, CHECK), `done_at`,
`done_by`: the setup steps a restaurant marked as done by hand. The other three
steps (tables, opening hours, staff) are read from the location's data and not
stored. Never deleted (DELETE revoked). RLS by organisation and location.

`guest_review` (FEAT-024 P10; DR-161 af): one review per reservation (`reservation_id` unique), with `organisation_id`, `location_id`, `guest_id` (nullable), `score` 1–5, `liked` and `disliked` (text arrays, subsets of service, food, waiting, atmosphere, never overlapping), `body` and `reply` (each up to 2000 characters), `replied_at`, `replied_by` (user, set null), `redacted_at`, `created_at`, `updated_at`, `version`. Row-level security on organisation and location; no `DELETE` for the application role. Written by the guest through the manage token once the visit is done; staff only set the reply. Guest anonymisation and retention clear `body` and `reply` and set `redacted_at`; the score stays for the figures.

`conversation_archive` (FEAT-024 P12; DR-161 aj): one row per guest conversation at a location (primary key `location_id`, `guest_id`), with `organisation_id`, `archived_at` and `archived_by` (user, set null). Archiving again replaces the moment. The Messages list leaves a conversation out while its latest message is not after `archived_at`, so a new message from the guest brings it back; the messages themselves stay. Row-level security on organisation and location; no `DELETE` for the application role; deleted with the guest (cascade).

`widget_embed`: primary key `location_id`, `organisation_id`, `domains`
(text[], at most 20, CHECK), `version`, `updated_at`, `updated_by`: the hosts
that may frame the location's widget. Never deleted (DELETE revoked). Both are
tenant tables with row-level security (organisation and location).

### Table (stored as `floor_table`, block B10)
Fields: `id`, `organisation_id`, `location_id`, `zone_id`, `label`, `seats`,
`min_party` (1–`seats`), `shape` (`round|square|rectangle`), `priority`,
`online_bookable`, `excluded` (not proposed automatically), `attributes`
(`text[]` from `window|wheelchair|quiet`; register DR-56), `sort_order`,
`version`, `created_at`, `updated_at`, `archived_at`.
Identity is `id`; `label` is only a label (PRODUCT-DECISIONS §10).
`table` is an SQL keyword, hence `floor_table` (register DR-57).

### FloorPlan / FloorPlanTable / FloorPlanObject (FEAT-041, DR-208)
The drawn floor plan of a location, taken over from the till and replaced as a
whole; Book has no editor.
`floor_plan`: `id`, `organisation_id`, `location_id`, `name`, `sort_order`,
`background_colour` (`#rrggbb` or null), `created_at`. A plan is not a zone: one
drawing may show several zones.
`floor_plan_table`: primary key `table_id` (a table stands on at most one plan),
`plan_id`, `organisation_id`, `location_id`, `board_left`, `board_top`,
`board_width`, `board_height` (the till's board of 1410 x 950; the middle of the
box is the middle of the table, and 100 is the normal size), `shape`, `turned`.
It goes with the table when that is deleted; an archived table keeps its row and
is not shown. Seats, minimum and zone stay on `floor_table`.
`floor_plan_object`: `id`, `plan_id`, `organisation_id`, `location_id`,
`sort_order`, the same four board columns, `till_shape` and `till_backdrop` (the
till's own codes), `quarter_turns`, `label`: walls, plants, bar and texts, shown
only.

### TableCombination / CombinationTable
Combination: `id`, `organisation_id`, `location_id`, `zone_id`, `name`,
`min_party`, `seats`, `priority`, `online_bookable`, `version`, `created_at`,
`updated_at`, `archived_at`.
CombinationTable: `(combination_id, table_id)` — the only link — with
`organisation_id`, `location_id`, `zone_id`. Composite foreign keys
`(location_id, zone_id, …)` to both sides keep every member in the
combination's zone (deferred, so a combination can move zone with new members
in one transaction). Deleting a combination removes its links; a table in a
combination cannot be deleted (RESTRICT).

Deleting a zone, table or combination is refused by RESTRICT foreign keys
while anything refers to it (PRODUCT-DECISIONS §7; register DR-56).

### Reservation
Purpose: the booking itself.
Fields: `id`, `location_id`, `organisation_id` (denormalised for reporting),
`guest_id` (nullable), `start_at` (UTC instant, ADR 0016), `business_date`
(local service day, stored), `time_zone` (IANA zone used), `duration_min`,
`party_size`, `seat_type` (`table|combination|none`), `table_id`,
`combination_id`, `zone_id`, `booking_status` (`confirmed|request|cancelled|
no_show`), `visit_status` (`expected|arrived|seated|done`), `source` (`widget|
google|thefork|phone|walkin|manual`), `source_detail` (for example `link` for a
booking through the Google-tagged link `?ref=google` — register DR-96; the
values `link`, `business_link`, `e2e` and the block-B37 spelling `google` are
written only by the public booking path and read as Google evidence; `pos` for
a walk-in imported from a POS), `channel`
(`online|counter`), `language` (`nl|en`, for messages to the guest),
`reservation_type_id` (FEAT-003), `occasion` (free text; stays alongside types,
decision B13), `transferred` (DR-191 NM: created by staff with `notifyGuest: false`, no
confirmation or reminder planned at creation; default false), `note`, `tags`, `offer_id`, `marketing_consent`, `deposit_required`,
`deposit_amount`, `deposit_currency`, `deposit_status` (`none|required|waived`;
payment statuses arrive with online payments after launch, decision B19), `no_show_fee`,
`manage_token_hash`, `request_id`, `version` (int, optimistic locking),
`external_system`, `external_id`, `import_job_id`, `created_at`, `updated_at`,
`cancelled_at`.
- `business_date` is stored on write and recomputed by a job when a service
  changes (decision T10; former D3). The local wall-clock time is derived from
  `start_at` and `time_zone`.
- Invariants: `seat_type='none'` ⇒ `zone_id NOT NULL`; otherwise
  `table_id`/`combination_id NOT NULL`; `party_size >= 1`.
- Indexes: `(location_id, business_date)`, `(location_id, start_at)`,
  `(guest_id)`, `(request_id)` unique per location, `(table_id, start_at)`,
  unique `(external_system, external_id)` where filled.
- `table_id` and `combination_id` are **derived** from the active
  TableAssignment (ADR 0004), for example through a view; no code writes them
  on the reservation directly.
- Exclusion constraint (PostgreSQL, `btree_gist`) on table occupancy including
  turn time, on the active assignments, so double occupancy is impossible even
  under a race; a combination occupies each of its tables (block B12).
- Lifecycle: cancelling is a status, not a delete. A request (`request`) counts
  toward capacity and caps (decision B14). Retention: see below.
- **Built in block B12 (the capacity core, register DR-60):** `id`,
  `organisation_id`, `location_id`, `start_at`, `business_date`, `time_zone`,
  `duration_min`, `party_size`, `zone_id` (always filled: the zone of the
  table, or the zone booked without a table), `booking_status`, `channel`,
  `source`, `request_id` (unique per location), `version`, `created_at`,
  `updated_at`, `cancelled_at` (CHECK: filled exactly when cancelled). Block
  B13 adds the remaining fields. The seat is not a column: it is the active
  TableAssignment. The application role cannot delete reservations.
- **Added in block B13 (register DR-62, DR-63):** `guest_id` (optional; the
  organisation's guest, composite foreign key; matching arrives in block B15),
  `visit_status` (`expected|arrived|seated|done`, default `expected`),
  `arrived_at`, `seated_at`, `left_at`, `language` (`nl|en`, default `nl`),
  `occasion`, `reservation_type_id` (no foreign key until block B29, which adds
  it), `source_detail`, `deposit_required`, `deposit_amount`,
  `deposit_currency`, `deposit_status`, `no_show_at`, `no_show_fee`,
  `no_show_fee_currency`. Database constraints: a visit other than `expected`
  only while `confirmed`; `left_at` filled exactly when `done`; `no_show_at`
  filled exactly when `no_show`; a recorded no-show fee only on a no-show; the
  deposit is either `none` with no amount, or `required`/`waived` with an
  amount above 0 and an ISO currency. `seat_type` is not stored: it follows
  from the active assignment. Note, tags, offer, marketing consent, the manage
  token and the import and external ids arrive with the blocks that use them.
  A visit given free before its planned end frees the table from `left_at`
  plus turn time; the capacity check counts it until then.
- **Added in FEAT-024 P5 (register DR-161 e, n):** `hidden_at` — set by
  "Delete" in the reservation editor, which always cancels first; a hidden
  reservation is left out of the day lists but stays readable by id, with its
  history and audit records. Nullable; null = shown. Nothing is deleted.
- **Added in FEAT-023 (register DR-160 b):** `guest_salutation` (mr, mrs,
  family, company), `guest_first_name`, `guest_last_name`,
  `guest_company_name` — the name in parts beside `guest_name`, which stays
  the full name; the same four on `guest` as `salutation`, `first_name`,
  `last_name`, `company_name`. Nullable; retention anonymisation clears them.
- **Added in block B15 (register DR-64, DR-67):** `guest_name`, `guest_email`
  (citext) and `guest_phone` (E.164) — the contact the booker gave, kept even
  when no guest profile is linked; `note` (up to 1000 characters); `tags`
  (text array, at most 20); `manage_token_hash` (SHA-256 of the guest's
  128-bit manage token, unique where filled) and `manage_token_expires_at`
  (the planned end of the visit; both null or both set). Guest anonymisation
  clears the contact and note of the guest's reservations. `marketing_consent`
  is not a column: consent is a guest consent event.
- **Added in block B22a (register DR-73):** `offer_id` (the booked offer,
  checked by the server on every booking that names one; offers are SET-004,
  not FEAT-007's Booking Experiences) and `phase_id` (a label from the
  location's phase catalogue; it never changes the visit status). Both
  nullable, with composite tenant foreign keys.

### IdempotencyRecord (block B15; register DR-67)
One stored answer per `(organisation_id, caller, key)`: `caller`
(`user:<id>`, `public:<location>` or `manage:<reservation>`), `request_hash`
(SHA-256 of method, path and canonical body), `status_code` (null while the
first request runs), `response_body` (jsonb; a public booking's manage link is
stripped before storing), `created_at`, `expires_at` (24 hours). Row-level
security per organisation. Expired rows are removed by the `idempotency.purge`
job only with `IDEMPOTENCY_PURGE=on` (function `app_purge_idempotency`).

### WaitlistEntry (block B17; RES-009; register DR-68)
A guest waiting for a table on one business date: `business_date`, `name`,
`phone` (E.164; needed to offer a place), `party_size`, `wanted_time`,
`quoted_minutes` (the location's setting when added), `priority`
(`normal|high`), `note`, `status` (`waiting|offered|seated|booked|removed`),
the open offer (`offer_table_id` or `offer_combination_id`, `offered_at`,
`offer_expires_at` — all set exactly while `offered`), `reservation_id` (set
exactly when `seated` or `booked`), `closed_at` (set exactly when closed),
`version`, `created_at`, `updated_at`. Row-level security per organisation and
location; the application role cannot delete entries. Personal data (name,
phone): retention arrives with block B28. Block B22b (register DR-74 i) adds
an optional `email` (for the e-mail when a table is offered) and the guest's
`language` (`nl|en`, default `nl`).

### PublicRequest (block B15; register DR-67)
The abuse-protection counter of the public routes: `kind` (`availability`,
`hold`, `reservation`, `manage_view`, `manage_cancel`; later also the sign-up kinds,
`experience_event` and, since FEAT-025, `voucher_view`, `gift_card_check` and
`gift_card_miss`), `ip`, `location_id`
(null when not yet known), `occurred_at`. Not tenant-scoped (recorded before a
slug or token names a tenant; IPs only, like `auth_attempt`); listed in
`scripts/check_tenancy.py`. The application role cannot update it. The public
scope is resolved by the `SECURITY DEFINER` functions
`app_resolve_public_location(slug)` and `app_resolve_manage_token(hash)`.

### TableAssignment / TableOccupancy (block B12; ADR 0004)
TableAssignment: `id`, `organisation_id`, `location_id`, `reservation_id`,
`table_id` XOR `combination_id`, `state` (`provisional|final`), `locked`,
`origin` (`staff|engine|optimizer|import|pos`), `active`, `starts_at`,
`ends_at` (the stay), `turn_minutes`, `created_by`, `created_at`,
`deactivated_at` (CHECK: filled exactly when inactive). At most one active
assignment per reservation (unique partial index). Never deleted by the
application; a change deactivates the old row.
Block B18 (register DR-71) adds `locked_by` (staff user) and `locked_at`, with
CHECK `locked = (locked_at IS NOT NULL)` and CHECK `NOT locked OR state =
'final'`. `state` follows `origin`: `engine` is provisional, every other
origin final; setting the visit to arrived or seated turns a provisional
assignment final in place. A locked assignment is not re-seated until staff
unlock it (`409 ASSIGNMENT_LOCKED`).

TableOccupancy: `(assignment_id, table_id)` with `organisation_id`,
`location_id` and `occupied` (`tstzrange [start, end + turn time)`). One row
per physical table of an active assignment: a combination writes one row per
member table. The exclusion constraint `table_occupancy_no_overlap_excl`
(`table_id WITH =, occupied WITH &&`) makes double occupancy of a table
impossible, also under a race (CAP-003; register DR-61). Rows are removed when
the assignment is deactivated. Only `AssignmentService`
(`apps/api/src/modules/assignments/`) writes either table; a unit test scans
the code for other writers.

### CapacityLock (block B12; ADR 0003)
`(location_id, service_day, service_ref)` with `organisation_id`. One row per
operational service and service day, created on first use and locked
`FOR UPDATE` by every capacity write, in a fixed order. `service_ref` is the
nil UUID for an override outside every service (register DR-61).

### LocationCapacitySettings / ArrivalWindow (block B12; register DR-60)
LocationCapacitySettings, one row per location (absent = defaults):
`service_cap` (the limit of services with capacity `inherit`; null = none),
`arrival_slot_minutes` (5, 10, 15, 20, 30 or 60; default 15),
`arrival_max_per_slot` (null = no pacing), `overbooking_enabled` (the master
switch of CAP-004; default off), `hold_minutes` (1–60; default 10), `version`,
`created_at`, `updated_at`. ArrivalWindow: `weekday` (1–7), `start_time`,
`end_time` (both inclusive), `max_guests`, `position`; windows of one weekday
do not overlap. A window wins over the fixed slot.

### LocationReservationSettings (block B13; register DR-62)
One row per location (absent = defaults): `online_max_party` (1–1000, default
10), `group_requests_enabled` (default true: an online party above the maximum
arrives as a request, RES-014), `no_show_fee_per_guest` and
`no_show_fee_currency` (both null = no fee; RES-005), `lead_minutes` (0–10080,
default 60) and `horizon_days` (0–730, default 90) — the online booking window,
added in block B14 (register DR-65): online only, staff at the counter are not
limited — `version`, `created_at`, `updated_at`. Read by the reservation domain
and the availability service; block B22 adds the route and the screen. The
application role cannot delete it. Block B14 also adds the read index
`reservation (location_id, updated_at)`. Block B15 adds `cancel_hours`
(0–720, default 24): guests cancel free of charge up to and including this
many hours before arrival (register DR-67).
Block B17 adds the waitlist settings (register DR-68): `waitlist_enabled`
(default true), `waitlist_quoted_minutes` (1–240, null = not mentioned) and
`waitlist_answer_minutes` (1–120, default 15).
Block B18 adds `walkins_enabled` (default true; register DR-71 d): off, the
walk-in routes answer `422` with `walkins/off`. The screen comes in block B22.
Block B22a (register DR-72 b, DR-73) makes `lead_minutes`, `horizon_days`,
`online_max_party` and `cancel_hours` nullable: null = from HQ
(`organisation_settings`), a value = the location's override. It adds the
deposit settings `deposit_from_party`, `deposit_per_guest` and
`deposit_currency` (all null or all set; shown to the guest, never charged,
decision B19).
ZC item 3 adds `change_hours` (0–720, null = the same as `cancel_hours`):
guests change their booking online up to and including this many hours before
arrival. With it, `reservation.guest_cancel_until` (timestamptz, null = none)
keeps the free-cancellation deadline that had already passed when the guest
moved the booking online; the guest's online cancellation deadline never goes
past it, so a late move does not reopen free cancellation.

### OrganisationSettings (block B22a; HQ-003; register DR-72 b)
One row per organisation, created on HQ's first change (absent = the built-in
defaults): `lead_minutes` (60), `horizon_days` (90), `online_max_party` (10),
`cancel_hours` (24), `widget_style` (`classic`, `warm`, `modern`, `fresh`),
`widget_accent` (hex colour), `widget_headings` (`serif`, `sans`),
`widget_corners` (8, 12 or 16), `version`, `created_at`, `updated_at`. The
values every location follows until it sets its own. The application role
cannot delete it.

*Block B22c (register DR-75 d):* `sibling_links_enabled` (boolean, default
true) — whether the public booking pages suggest the organisation's other
locations. It shares the row's `version` with the HQ defaults; each PUT
writes only its own columns.

### LocationWidgetSettings (block B22a; SET-003)
One row per location (absent = defaults): the styling `style`, `accent`,
`headings`, `corners` (each null = from HQ) and the requested fields
`ask_phone` (default true; a required phone is enforced by the public booking
API), `ask_occasion`, `ask_note`, `fuller_times_hint`, `show_offers` (default
true) and `ask_marketing` (default false); `version`, `created_at`,
`updated_at`. Block B29 adds `reservation_types_enabled` (default false): the
booking page asks for a reservation type (FEAT-003 C1). ZC item 11 adds
`require_occasion` and `require_note` (default false): an asked occasion or
note is also required by the public booking API (422 with the field).

### Offer / OfferLocationOff (block B22a; SET-004; register DR-73 c)
`offer`: `id`, `organisation_id`, `location_id` (null = an HQ offer for every
location), `name`, `description`, `weekdays` (ISO 1–7, empty = every day),
`from_time`/`to_time` (both null or both set; a window may pass midnight and
then counts toward the previous day), `min_party`, `max_party`,
`valid_from`/`valid_to`, `active`, `online` (false = counter only),
`archived`, `version`, timestamps. An offer that was ever booked is archived,
not deleted (`409 OFFER_IN_USE`). `offer_location_off` (`organisation_id`,
`location_id`, `offer_id`, `created_at`): an HQ offer switched off for one
location; deleting the row switches it back on.

### ReservationPhase (block B22a; SET-006; register DR-73 b)
`id`, `organisation_id`, `location_id`, `stage` (`before`, `seated`), `icon`
(one of 14), `name` (unique per location, case-insensitive), `description`,
`active`, `position`, `version`, timestamps. Labels only. Every location gets
the prototype's 14 defaults (a trigger on new locations; the migration for
existing ones). A phase on a reservation cannot be deleted
(`409 PHASE_IN_USE`); it is switched off.

### ReservationType (block B29; RES-015; FEAT-003; register DR-78)
`reservation_type`: `id`, `organisation_id`, `location_id`, `name` (1–60
characters, unique per location, case-insensitive), `colour` (`#RRGGBB`, upper
case; for the team only), `active`, `position`, `version`, timestamps;
row-level security like every tenant table. `reservation.reservation_type_id`
has a composite foreign key (`location_id`, `reservation_type_id`), so a
reservation carries only a type of its own location; a type a reservation
carries cannot be deleted (`409 RESERVATION_TYPE_IN_USE`, the foreign key is
the second lock) and is switched off instead. There is no archived state
(DR-78 c). A type changes no capacity or duration (FEAT-003 P9).

DR-191 (K): `valid_from` and `valid_until` (`date`, both inclusive, on the
location's calendar; null = no limit on that side; CHECK from on or before
until) limit the dates the type is offered; staff may book outside them as an
override (`type-period`). `visibility` (`public` default, `staff`; CHECK):
a staff type never reaches a guest and does not count for the widget's type
question.

FEAT-020 (DR-139, DR-151) replaces P9 for days, times and zones:
`reservation_type_zone` (`organisation_id`, `location_id`,
`reservation_type_id`, `zone_id`; key type + zone; composite foreign keys to
the type, deleted with it, and to the zone) and `reservation_type_day`
(`organisation_id`, `location_id`, `reservation_type_id`, `weekday` 1–7 with
Monday = 1, `arrival_from`, `arrival_until`; key type + weekday; `from` before
`until` when both are set). No rows means no limit. Both have row-level
security. Saving them raises the type's `version`; reservations are never
changed by it.

### ReservationAttachment (block B30; RES-017; FEAT-005; ADR 0018; register DR-91)
`reservation_attachment`: `id`, `organisation_id`, `location_id`,
`reservation_id` (composite foreign key with the location), `filename` (1–160
characters, cleaned), `content_type` (`image/jpeg`, `image/png`, `image/webp`,
`application/pdf` — detected from the bytes), `size_bytes` (1 byte–10 MB, after
metadata removal), `sha256`, `storage_key` (unique;
`org/…/loc/…/res/…/<id>`), `scan_status` (`quarantined|clean|infected|failed`),
`scan_detail` (the signature or failure reason, never content), `scanned_at`,
`uploaded_by`, `created_at`, `deleted_at`, `deleted_by`, `purged_at`. Metadata
only; the bytes live in object storage. Soft delete (`DELETE` is revoked from
the application role); one live copy of the same bytes per reservation (partial
unique index); `app_attachments_due_for_purge` and `app_mark_attachment_purged`
serve the switched-off purge job. Row-level security like every tenant table.
Limits (10 per reservation, 2 GB per location) count rows that are neither
deleted nor purged; there is no separate quota table.

### ReservationInvoiceDetails (block B31; RES-018; FEAT-006; register DR-93)
`reservation_invoice_details`: `reservation_id` (primary key; composite foreign
key with `location_id` to the reservation, removed with it), `organisation_id`,
`location_id`, `name` (≤ 200), `address` (≤ 500), `email` (≤ 254), `attn`
(≤ 200), `vat_number` (≤ 40), `kvk_number` (≤ 40), `description` (≤ 1000),
`updated_by`, `updated_at`. At most one row per reservation (1:0..1); at least
one field filled (a check) — clearing every field removes the row. Changes
share the reservation's version (`reservation.version + 1`). Row-level security
like every tenant table. Recording only: no invoice, tax rate or numbering
(register DR-11). The paperclip's facts are derived in the reservation read
(`hasInvoiceDetails`, `attachmentCount`), not stored.

### Booking Experiences (block B32; EXP-001; FEAT-007 v1.1 § 6.2; ADR 0008; registers DR-19, DR-20, DR-95)
Migration `20261204090000_booking_experiences` (expand only). Row-level
security like every tenant table; every row carries `organisation_id` and
`location_id`.
- `booking_experience` — a location's campaign: `name` (≤ 60, the team's),
  `internal_description`, `guest_title`, `guest_text` (with `{alternative}`,
  `{chosen}`, `{reward}`), `status` (`active`, `paused`; new ones start
  paused), `mode` (`manual`, `smart`), `weekdays` (empty = every day),
  `valid_from`, `valid_until`, `window_start`, `window_end`, `excluded_dates`,
  `service_name` (null = every service), `min_party`, `max_party`,
  `fixed_times` (≤ 8, inside the window), `shift_earlier_min`,
  `shift_later_min` (30 and/or 60), `daily_cap` (1–200), `total_cap` (null =
  none), `duration_min` (null = the stay rules), `min_lead_min`, `reward_kind`,
  `reward_label`, `reward_basis` (`per_person`, `per_reservation`),
  `reward_quantity` (1–10), `reward_unit_cost` (an estimate for the report),
  `guest_conditions`, `version`, `created_by`, `created_at`, `updated_by`,
  `updated_at`. Checks repeat the contract's rules. Usage is never stored: it
  is counted from the agreements (ADR 0008).
- `reservation_experience` — the frozen agreement, 1:0..1 per reservation
  (primary key `reservation_id`; removed with the reservation), written in the
  reservation's transaction: `experience_id` (restricts deleting the
  experience), `experience_name`, `guest_title`, `booked_date`, `booked_time`,
  `original_time` (the guest's own choice), the reward fields as agreed,
  `guest_conditions`, `committed_at`, `status` (`active`, `dropped`),
  `dropped_at`, `dropped_by`. A live agreement (status `active` on a confirmed
  or requested reservation) holds a cap place; a dropped one does not.
- `benefit_redemption` — one row per use of a reward: `reservation_id`,
  `benefit_ref` (`experience`), `quantity`, `source` (`back_office`; FEAT-008
  adds the POS), `applied_by_user_id`, `applied_at`, `status` (`applied`,
  `reversed`), `reversed_by_user_id`, `reversed_at`, `reversal_reason`. Never
  deleted; only the reversal columns can be updated. Used = the sum of the
  applied quantities; the reward's total is derived (`rewardTotal`: per person
  × the current party, never below what was used; decision B16).
- `reservation_agreement` (FEAT-024 P5 part 3; register DR-161 o) — the
  agreements and benefits staff make for one reservation, beside the frozen
  experience agreement: `kind` (`product`, `discount`, `other`); for a product
  `product_group` (welcome, soft_drinks, beer, wine, coffee, starters, mains,
  desserts), `product_name` (optional free text; there is no POS catalogue),
  `quantity` 1–20 and `per` (`person`, `reservation`); for a discount
  `discount_kind` (`pct_bill`, `eur_bill`, `pct_group`), `discount_value`
  (≤ 100 %, ≤ € 500) and `discount_group` (exactly for `pct_group`); for
  another agreement `text` (≤ 80); `conditions` (≤ 160); `used_quantity`,
  `used_at`, `used_by_user_id`; `created_by_user_id`, `created_at`;
  `removed_at`, `removed_by_user_id` (only while unused); `redacted_at`;
  `version`. Never deleted by the application (only with its reservation);
  guest retention clears `text`, `conditions` and `product_name`. Nothing is
  charged or sent to a POS.
- `booking_experience_event` — the booking page's `shown` and `selected`
  signals (P13; DR-19): `experience_id`, `session_id` (random, per widget
  session), `stat_date`, `chosen_time`, `alternative_time`, `party_size`,
  `kind`, `created_at`; the primary key makes a repeat in the same session a
  no-op. No personal data. It replaces FEAT-007's
  `booking_experience_daily_stat`: the report counts these rows (DR-95).
- `booking_attempt_event` — FEAT-039 (DR-199): one row per step of a booking
  widget attempt (`attempt_id`, random, per tab; `query_id` per search),
  insert-only (no UPDATE or DELETE for the app role), RLS per location.
  Steps the page reports and steps the server records (searches, answers,
  confirmations, with `reservation_id`, unique per location). No personal
  data: the device is a category, times are local wall-clock times.
  `public_request.kind` gains `attempt_event`. Since 22 Dec 2026: `withheld` (jsonb, `availability_returned` only) holds per reason how many arrival times the online channel left out (online maximum, booking window, closed online, limit, type rule, table or zone setting, full), never shown to a guest; the kind `party_too_large` carries the party the widget refused online.
- `location_widget_settings.booking_experiences_enabled` — the master switch
  (P18; DR-95 d), default true; `public_request.kind` gains
  `experience_event`.

### Google Reservations, phase 1 (block B33; GGL-001; FEAT-009 § 6.4; ADR 0011; registers DR-96, DR-97)
Migration `20261205090000_google_integration` (expand only). Row-level
security like every tenant table.
- `google_integration` — 0..1 per location (`location_id` unique), created on
  the first save from the Google page; no row means Google is active with
  nothing recorded. `state` (`active`, `paused`, `off`; paused and off both
  stop Google-tagged bookings), `link_added_at`, `link_added_by` ("I added the
  link"), the listing data for the owner's own check (`match_name`,
  `match_street`, `match_postcode`, `match_locality`, `match_phone`,
  `maps_url`, `place_id`; nothing is sent to Google), `last_check_at`,
  `last_check_ok` (the owner's last link check, DR-97 a), `version`,
  `updated_by`, timestamps. Never deleted by the application. The status is
  derived when read, never stored (P3). The partner columns of FEAT-009 § 6.4
  (`partner_opt_in_*`, `match_status`) and the tables `google_feed_run`,
  `google_attribution` and `google_rtu_outbox` belong to phases 2–3 and are
  not created (DR-97 b).
- `reservation_google_link_idx` — `reservation (location_id, business_date)
  WHERE source = 'google'`, for the evidence and the channel report.
- No change to `reservation`: the origin uses the existing `source` and
  `source_detail` (DR-96).

### TagDefinition (block B22a; SET-006; register DR-73 interpretation 1)
`id`, `organisation_id`, `location_id`, `kind` (`reservation`, `guest`),
`name` (unique per location and kind, case-insensitive), `colour`,
`description`, `active`, `version`, timestamps. The catalogue of reservation
attributes and guest characteristics; the values stay the names in
`reservation.tags` and `guest_location_data.tags`. A rename rewrites them in
the same transaction (reservation version + 1); a name in use cannot be
deleted (`409 TAG_IN_USE`).

### CapacityHold (T11; block B12)
Fields: `id`, `organisation_id`, `location_id`, `business_date`, `service_id`,
`start_at`, `duration_min`, `party_size`, `zone_id`, `table_id` or
`combination_id` (nullable), `channel`, `created_by` (staff user) or
`widget_session_id`, `expires_at`, `consumed_by_reservation_id`,
`consumed_at`, `released_at`, `created_at`. Created and consumed inside the
capacity transaction. A hold counts until it expires, is released or is
consumed; it stops counting at `expires_at`, before the job
`capacity.hold-expiry` records `released_at = expires_at` (register DR-04,
resolved in DR-60). The application role cannot delete holds.

### Guest
Fields (block B08): `id`, `organisation_id`, `name`, `name_key` (generated,
normalised for search), `email`, `email_key` (generated: trimmed, lower case),
`phone` (E.164, normalised by the API with the organisation's country),
`language` (preferred language for messages, B7: `nl|en`), `tags`, `notes`,
`blocked`, `external_system`, `external_id`, `last_activity_at` (start of the
retention period), `anonymised_at`, `merged_into_id`, `version`,
`created_at`, `updated_at`, `archived_at`. Block B31 adds `invoice_details`
(JSON object with the seven invoice fields, or null): the details saved on the
guest for a one-tap fill on that guest's later reservations (FEAT-006 P4;
register DR-93), written only through its own route; a merge keeps the
survivor's copy or takes the other's, anonymisation clears it. FEAT-023 adds
`salutation`, `first_name`, `last_name` and `company_name`; register DR-189
makes them part of the profile contract (edited with PUT; an omitted field
keeps its value), lets a merge fill the survivor's empty ones from the other
profile (the undo restores both), and lets an import fill them (only where
empty on an existing profile). Register DR-189 (part 2, migration
`20270104110000_guest_country_birthday`) adds `country` (ISO 3166-1 alpha-2,
check `^[A-Z]{2}$`) and the birthday as `birth_month` (1-12) and `birth_day`:
both or neither, on a day the month has (29 February allowed). The year is
never stored, so no age is known. They follow the name parts: edited with PUT
(the contract's `birthday` is `{ month, day }`), filled by a merge and an
import only where empty, audited by field name, cleared by anonymisation. An
import may also write `invoice_details` (from address columns), only on a
profile without any. Marketing and SMS consent are not
columns: the current state is derived from `ConsentEvent` (the latest event of
the guest or of a profile merged into it decides).
Register DR-194 (migration `20270107110000_guest_customer_since`) adds
`customer_since` (timestamptz, null): when the guest became a customer in
the source system, from an import of a new profile; shown on the profile,
cleared by anonymisation. `guest_location_data` gains the source's own
history (`20270107120000`): `imported_bookings` (≥ 0, as given),
`imported_no_show`, `imported_source` and `imported_job_id` (the rollback
clears them); never part of `visits` or `no_shows`. `GuestAllergy`
(`guest_allergy`, `20270107130000`; health data, DR-194 and DR-181): one row
per guest — `allergens` (keys of the 14 EU allergens, checked), `text`
(1–2,000 characters), `source` (`import|staff`), `import_job_id`,
`confirmed_at`/`confirmed_by` (null: imported, not confirmed), `version`;
row-level security on `organisation_id`. Read only for the guest detail;
not in the organisation data ZIP. An import writes it only with the dry
run's dietary permission; anonymisation deletes it for the whole merge
family, the guest detail of an anonymised profile shows none, and the
import's rollback deletes it.
An anonymised guest keeps no name, email, phone, notes, tags or external id
(a check constraint); a merged guest stays as a row with `merged_into_id`,
so the merge can be undone. The application may not delete guests.
DR-191 (BG): a guest counts as blocked when its canonical profile (followed up
`merged_into_id`) or any profile merged into it is `blocked`; a partial index
`guest_merged_into_idx` on `(organisation_id, merged_into_id)` for merged profiles
serves the way down the chain.
`ConsentEvent`: `id`, `organisation_id`, `guest_id`, `kind` (`marketing|sms|marketing_sms|review_email|review_sms`;
the review kinds are register DR-194),
`granted`, `source` (`staff|booking|import|guest`), `recorded_by`,
`occurred_at` — consent and opt-out are recorded, never overwritten (the
application may neither update nor delete them). An import (DR-187) records
only a yes, for a profile it created, with source `import`; the import job
is named in the event's audit record and, since migration
`20270104050000_consent_event_import_job` (review 2026-12-19), in the nullable
column `import_job_id` (set only on events with source `import` or
`import_rollback`; the down step drops the column, the audit records keep the
job). The rollback withdraws only the event of its own job. Migration
`20270104000000_consent_import_rollback`: `source` gains `import_rollback`, the
withdrawal the rollback of an import writes when the profile it created stays
live and the import's yes is still its latest event of that kind (the down
step relabels these rows `import`, deleting nothing).
Migration `20270108100000_consent_contact_changed` (DR-194 (j)): `source` gains
`contact_changed`, the withdrawal written when staff change the contact the
consent was given for (the down step relabels these rows `staff`); and the
nullable columns `email_key` and `phone_key`: the key of the contact the
decision was given for, which the organisation-wide opt-out checks read. A key
is the sha256 (hex) of the contact as the database normalises it, in one place:
`consent_email_key()` (lower and trimmed, as `guest.email_key`) and
`consent_phone_key()` (the E.164 number as stored); no plain contact is kept.
Every writer records the contact it acted on (a booking: what it carried; an
unsubscribe: the address or number the message went to; staff and imports: the
profile's contact at that moment; `contact_changed`: the old contact); a
trigger refuses a yes without the key of its channel. Events from before the
migration carry the profile's contact at that time (the best approximation). Anonymising a guest clears the keys of its yes events and keeps
those of its no events (the suppression of an opt-out), through the SECURITY
DEFINER function `app_clear_consent_grant_keys` only: the application may not
update `consent_event`. The down step drops both columns and functions.
`GuestMerge` (block B08): `id`, `organisation_id`, `target_guest_id`,
`source_guest_id`, `merged_by`, `merged_at`, `target_version_after`,
`undone_at`, `undone_by`; the before- and after-state of both profiles is the
audit event `guest.merged`, from which the undo restores (register DR-53). Block B15 adds `moved_reservation_ids` (uuid array): the merged guest's reservations re-pointed to the survivor in the same transaction; the undo moves exactly those back (register DR-64).
Unique: `(organisation_id, email_key)` where filled, among live (not merged) profiles. The phone is
not unique: it is used to find matching guests, and a number held by several
guests (family, company switchboard) is flagged as shared, so staff choose the
right guest (register DR-26, product owner 2026-11-13).
`GuestLocationData`: `(guest_id, organisation_id, location_id, notes, tags, visits, no_shows, version)`; shown only for the locations the caller reaches. Block B08 creates and merges it; staff will edit it from the guest screens of their own later block (register DR-69), and reservations count visits from block B13.

### ImportJob / ImportRecord
ImportJob: `id`, `organisation_id`, `location_id`, `created_by`, `source_type`
(`csv|xlsx|adapter:<name>`), `external_system`, `file_ref`, `mapping_json`,
`status` (`uploaded|mapped|validated|dry_run|importing|completed|failed|
rolled_back`), `counts_json`, `started_at`, `finished_at`.
ImportRecord: `id`, `import_job_id`, `row_number`, `raw_json`,
`normalised_json`, `entity_type`, `entity_id`, `result`
(`created|updated|skipped|duplicate|error`), `messages_json`.
The row issue codes (`import_record.issues`) are `required_field`,
`invalid_value`, `unmapped_value`, `nonexistent_time` and, since register
DR-189 (migration `20270104100000_import_row_notices`), the notice
`shared_value`: a second email or phone left out because another row or a
live guest has it; a notice does not stop the row. DR-189 part 2 (migration
`20270104110000_guest_country_birthday`) adds the notices `ignored_value` (a
country, birthday or address that could not be read, left out) and
`too_long` (note lines that would pass the notes limit, left out whole).
Migration `20270104120000_import_fill_notice` adds `not_filled`: a value of
the file that does not reach the guest because the profile already has
another one (fill only where empty). Migration
`20270104130000_import_computed_notice` adds `computed_value`: a tag the
source computes itself (Zenchef's visit frequency), left out. Migration
`20270104140000_import_tag_limit_notice` adds `tag_limit`: tags past the 50
a guest holds (`guest_tags_check`); the first 50 are kept.

### Migration entities (AI Migration Engine, `../ai/AI-MIGRATION-ARCHITECTURE.md`)

**ImportSource** — `id`, `import_job_id`, `source_type` (`csv|xlsx|json|xml|adapter:<name>`), `file_ref`, `file_hash` (recognises the same file),
`encoding`, `sheet`, `record_count`, `schema_json` (columns with type, fill
rate, uniqueness).

**ImportMapping** — `id`, `import_job_id`, `source_column`, `target_field`,
`value_mappings_json`, `confidence` (0–1), `level` (`high|medium|low`),
`origin` (`ai|adapter|manual`), `rationale`, `model_version`,
`accepted_by`, `accepted_at`. One row per proposed mapping; a manual
correction does not overwrite but adds a row with `origin='manual'`.

**EntityResolutionCandidate** — `id`, `import_job_id`, `import_record_id`,
`candidate_guest_id`, `signals_json` (which signal, which value, which weight), `score`, `level`, `decision` (`auto_merged|merged_by_user|
rejected|pending`), `decided_by`, `decided_at`.

**Provenance** — `id`, `entity_type`, `entity_id`, `import_job_id`,
`source_row`, `external_system`, `external_id`, `mapping_snapshot_json`,
`created_at`. One row per imported domain object; makes every value traceable
back to its source row.

`ImportJob` (from `../ai/IMPORT-PIPELINE.md`) gains: `ai_enabled`, `model_version`,
`resume_cursor`, `reconciliation_json` (no personal-data sharing option: identifiers are always masked, decision B12).

*Built in block B23 (migration `20261209090000_import_analysis`; register
DR-101):* `import_job` — `id`, `organisation_id`, `location_id`, `created_by`,
`source_type` (`csv|xlsx|json|xml`), `filename`, `status`
(`uploaded|analyzing|analyzed|mapped`, later `validated|dry_run|importing|
completed|failed|rolled_back`), `failure` (why a file could not be read; set
exactly when `failed`), `ai_enabled`, `ai_outcome`
(`off|proposed|rejected|unavailable`), `ai_provider`, `model_version`,
`ai_rejection`, `mapping_version` (the version in force, 0 before analysis),
`analyzed_at`, `version`, `created_at`, `updated_at`. `import_source` — one per
job: `source_type`, `file_ref` (the private object-store key), `file_hash`
(SHA-256; index per location for "the same file again"), `size_bytes`,
`encoding`, `sheet` (the XLSX sheet or the JSON/XML records path),
`record_count`, `schema_json` (the columns with type, samples, empty and unique
ratios). `import_mapping` — append-only, one row per column per
`mapping_version`: `position`, `source_column`, `target_field` (null = not
imported; the allowlist is enforced in code), `value_mappings_json`,
`confidence`, `level`, `origin` (`ai|adapter|manual`), `rationale`,
`sample_valid`, `issues` (`type_mismatch|sample_invalid|unmapped_value|
low_confidence`), `model_version`, `accepted_by`, `accepted_at` (required for
`manual`). All three are tenant-scoped with row-level security; the
application role cannot delete them, nor update `import_mapping`.
`counts_json`, `external_system`, `resume_cursor` and `reconciliation_json`
follow with blocks B24 and B25.

*Built in block B24 (migration `20261210090000_import_resolution`; register
DR-102):* `import_job` gains the statuses `validating` and `validated` and
`dry_run` (the number of the latest dry run, 0 before the first),
`dry_run_at`, `occupancy_choice` (`without_table|skip`), `type_choice_json` (FEAT-040: `{splitAt, beforeTypeId, fromTypeId}`, null = none), `counts_json` (the
preview), and the dietary permission: `dietary_lawful_basis`
(`consent|other`), `dietary_note`, `dietary_granted_by`, `dietary_granted_at`
(all set together or not at all). `import_record` — one per source row per dry
run (`run`, `row_number`; unique per job): `normalised_json` (the values as
read; the raw row is not stored), `facts_json` (match, readings, table, clash),
`group_key` (the rows of one guest), `issues`, `causes`, `occurrence`,
`guest_action`, `reservation_action`, `plan_json` (what the commit will do),
`result`, `entity_type`, `entity_id` (filled by block B25), `version`.
`entity_resolution_candidate` — per dry run and guest group, one row per
existing profile the evidence points at: `group_key`, `import_record_id`,
`candidate_guest_id`, `signals` (`email|phone` — which keys matched, never the
values), `score`, `level`, `decision` (`auto_merged|merged_by_user|rejected|
pending`), `resolution` (`link|new|skip|merge`), `decided_by`, `decided_at`.
Both are tenant-scoped with row-level security and the application role cannot
delete them; a new dry run adds rows with the next `run`, earlier runs stay.
DR-187 (review 2026-12-19): `causes` gains `consent_date_unreadable` (migration
`20270104010000_import_consent_date_cause`), a notice that the consent date of
a new profile's row could not be read and the import moment dates the consent,
and `consent_other_contact` (migration
`20270104020000_import_consent_contact_cause`), a yes from a row without the
new profile's own email, which is not recorded, and `consent_not_recorded`
(migration `20270104030000_import_consent_not_recorded_cause`), a yes for a
profile that existed, which is never recorded, and `consent_opted_out`
(migration `20270104040000_import_consent_opted_out_cause`, review
2026-12-19), a yes for an email or phone number that opted out on another
profile, which is never recorded either unless it is dated after that no
(DR-194 (h)).
Permission `import.dietary` is granted to `organisation_admin` only.

*Built in block B25 (migration `20261211090000_import_commit`; register
DR-103; ADR 0006):* `import_job` gains the statuses `committing`, `committed`,
`interrupted`, `rolling_back`, `rolled_back`, `rollback_incomplete` and
`commit_run` (the dry run committed; set exactly in those statuses),
`resume_cursor`, `duplicate_confirmed_by`, `committed_by`,
`commit_started_at`, `commit_finished_at`, `reconciliation_json`,
`rolled_back_by`, `rollback_reason` (1–500 characters, set with
`rollback_started_at`), `rollback_started_at`, `rollback_finished_at` and
`stop_reason` (a code). The file hash stays on `import_source`.
`import_record` gains `guest_id`, `reservation_id`, `result_code`,
`rollback_result` (`reverted|skipped|unchanged|error`) and `rollback_code`
(codes, never values); `entity_type`/`entity_id` stay unused. **Provenance**
as built — `id`, `organisation_id`, `location_id`, `import_job_id`,
`import_record_id`, `source_row`, `entity_type` (`guest|reservation`),
`entity_id`, `action` (`created|updated|merged`), `external_system`,
`external_id`, `mapping_version`, `before_json`, `after_json` (only the
fields the import filled), `version_after` (the version the import left; the
rollback reverts only while it still matches), `merge_id` (with `merged`),
`rolled_back_at`, `rollback_result`, `rollback_code`, `created_at`;
tenant-scoped with row-level security, the application role cannot delete it.
`reservation.source` gains `import`. `guest.archived_at` marks a guest archived
by a rollback: the live email and external-id keys ignore archived guests.

*Built in FEAT-027 (migrations `20270101110000_import_ai_usage`,
`20270101120000_import_templates`, `20270101130000_import_formats_batches`;
ADR 0021; register DR-178):*
**ImportAiCall** (`import_ai_call`) — append-only, one row per call of an
import job to the AI provider: `purpose` (`mapping|extraction`), `provider`,
`model`, `input_tokens`, `output_tokens`, `cache_read_tokens`,
`cache_write_tokens`, `cost_micros` (the estimate in millionths of a US
dollar; null without a price), `duration_ms`, `outcome`
(`ok|refused|failed|incomplete`), `inference_geo`, `created_at`; never file
content. `import_job` gains `source_platform`, `source_confidence`,
`source_json` (the recognised source system), `template_id`,
`template_match` (`exact|partial`) and `template_matched_columns`;
`ai_outcome` gains `template` and `import_mapping.origin` gains `template`.
**ImportTemplate** (`import_template`) — a learned mapping for one file
structure, private to the organisation and shared by its locations (row-level
security on `organisation_id` only): `fingerprint` (SHA-256 of the sorted,
normalised column names), `version`, `status` (`active|retired`; one active
version per fingerprint), `columns` (the normalised names), `entries_json`
(column → target field or null), `value_mappings_json` (status and language
only), `source_platform`, `location_id` and `learned_from_job_id` (where it
was learned), `uses`, `last_used_at`, `retired_at`, `retired_by`,
`row_version`. Never guest data. Learned when an import is committed;
retired by a rollback of that import or by a person. The application role
cannot delete templates, nor update or delete `import_ai_call`.
**ImportBatch** (`import_batch`) — the files of one upload: `kind`
(`zip|parts|files`), `filename`, `created_by`, `created_at`; location-scoped
with row-level security, never updated or deleted by the application role.
`import_job` gains `batch_id`, `batch_part` (the sheet, table or ZIP entry
name) and `batch_index` (all three set together or all null),
`extraction_consent_by` / `extraction_consent_at` (the person who allowed a
document to be read by the AI layer, DR-178 b), `extraction_json` (records
found, kinds of information without a target field), `cancelled_by` /
`cancelled_at` (set exactly when `status = cancelled`). Statuses gain
`awaiting_consent` and `cancelled`; failures gain `document_ai_off`,
`extraction_failed` and `sql_unsupported`. `import_source` gains `part` (the
sheet or table this job reads), `notes_json` (what a reader or the ZIP
expansion skipped, codes and counts only) and `extracted_ref` (the private
stored table an extraction produced, read by the mapping check and the dry
run so the model is called once); source types gain `tsv`, `txt`, `xls`,
`ods`, `html`, `docx`, `sql`, `pdf` and `image`, and a file may be up to
200 MB (the api's limit, `AI_IMPORT_MAX_FILE_SIZE_MB`, is 50 MB by default).
The down migration refuses while any of the new values is in use.
**PlatformSetting** (`platform_setting`, FEAT-027 part 7) — Guestit-wide
switches without an organisation (listed in `UNSCOPED_TABLES`): `key` (only
`import.ai_enabled`, the AI import kill switch), `value_json` (a JSON
boolean), `version`, `updated_by`, `updated_at`. Seeded by the migration; the
application role may read and update it, never insert or delete. Changed by a
platform_admin with step-up, audited in `platform_audit_event`; read by the
worker before every analysis. The console's cross-tenant reads are the
SECURITY DEFINER functions `app_admin_import_usage(since)`,
`app_admin_failed_imports()` and `app_admin_import_templates()`, which return
counts, codes and template structure only — never a file name, a value or a
guest.

### Optimization entities (`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md`)

**TableBlock** — `id`, `organisation_id`, `location_id`, `table_id`,
`starts_at`, `ends_at` (UTC instants, covering `[starts_at, ends_at)`, at most
366 days), `reason` (`maintenance|private_hire|damaged|other`), `note`,
`created_by`, `version`, `created_at`, `updated_at`. Built in block B10 as
`table_block`. Live blocks of one table never overlap (exclusion constraint).
A blocked table drops out of the valid solutions; existing reservations are
never moved.

**TableAssignment** — `id`, `location_id`, `reservation_id`, `table_id` or
`combination_id`, `state` (`provisional|final`), `locked` (bool),
`locked_by`, `locked_reason`, `assigned_by` (`optimizer|staff|import`),
`optimizer_decision_id`, `valid_from`, `valid_to`, `version`.
Invariant: at most one active assignment per reservation; a `final` or
`locked` assignment is never changed by the optimizer.

**OptimizerDecision** — `id`, `organisation_id`, `location_id`,
`occurred_at`, `trigger` (`booking|cancel|late|no_show|walk_in|block|manual|
replan`), `reservation_id`, `candidates_json` (candidates with discard reason),
`constraints_json`, `scores_json` (components and weights),
`predicted_duration_min`, `prediction_ids`, `chosen_assignment_id`,
`optimizer_version`, `confidence`, `mode` (`advice`; V1 has no automatic mode, decision B11),
`staff_override` (bool), `override_reason`, plus the reality afterwards:
`actual_table_id`, `actual_arrival_at`, `actual_seated_at`,
`actual_departed_at`, `final_status`. Append-only, like the audit.
*Block B20 as built (register DR-86):* table `optimizer_decision` also holds
`kind` (`assignment|ignored`), `origin`, `reservation_version`,
`assignment_id` (instead of `chosen_assignment_id`), `seat_json`, `plan_id`,
`moves_json` (the ignored moves), `actor_type`, `actor_id` and
`actual_combination_id`; `final_status` is `finished|no_show|cancelled`.
Reservation and assignment ids are not foreign keys (the log outlives an
assignment, like `audit_event`). Row-level security on organisation and
location; the application role may insert and select, and update only the
`actual_*` columns and `final_status`; no delete.

**OptimizerConfig** — `id`, `organisation_id`, `location_id` (null = organisation default), `weights_json`, `cutoff_minutes`,
`walk_in_buffer`, `time_budget_ms`, `updated_by`, `updated_at`.
*Block B19 as built (register DR-85):* two tables in the inheritance pattern
of block B22a instead of one with a nullable `location_id`:
`organisation_optimizer_config` (`organisation_id` primary key, `weights`
jsonb object, `cutoff_minutes` 0–1440 default 120, `version`, `updated_by`,
timestamps; no DELETE) and `location_optimizer_config` (`location_id` primary
key, `organisation_id`, nullable `weights` and `cutoff_minutes` — null follows
the organisation — `version`, `updated_by`, timestamps). Both have row-level
security. No row means the built-in defaults. `walk_in_buffer` and
`time_budget_ms` are not stored (the walk-in buffer is a score component from
block B21; the time budget is fixed by PERFORMANCE-BUDGETS).

**Prediction** — `id`, `organisation_id`, `location_id`, `kind`
(`duration|demand|no_show|cancellation`), `subject_type`, `subject_id`,
`horizon`, `value`, `interval_low`, `interval_high`, `model_version`,
`source` (`model|baseline`), `created_at`. Advisory; never a hard block.
*Block B21b as built (register DR-89):* table `prediction` has
`subject_type` (`reservation`), `subject_id`, `party_size`, `start_at`,
`horizon_minutes` (minutes from recording to the arrival) instead of
`horizon`, `value` numeric(10,4), `interval_low`/`interval_high` (null in
`baseline-1`), `samples`, `model_version`, and `source` gains `default` (no
history: the planned length). Indexes on (`subject_id`, `kind`, `created_at`)
and (`location_id`, `start_at`); row-level security on organisation and
location; append-only (UPDATE and DELETE revoked). Without history no
no-show or cancellation row is recorded.

**AvailabilityDemand** (block B21b; OPT-010 rejected demand; DR-89
interpretation 5) — table `availability_demand`: `organisation_id`,
`location_id`, `business_date`, `party_size`, `requests`, `rejected`
(≤ `requests`), `updated_at`; primary key (`location_id`, `business_date`,
`party_size`). Counted from the public day availability; row-level security;
no DELETE.

`Table` gains `attributes` (the fixed catalogue `window`, `wheelchair`,
`quiet`; built in block B10 as `floor_table.attributes`, register DR-56) —
accessibility (`wheelchair`) acts as a hard requirement, the rest as a
preference in the score. `Reservation` gains `required_attributes` (hard) and
`preferred_attributes`.
*Block B19 as built:* `reservation.required_attributes` and
`preferred_attributes` (text[], default empty, subset of the catalogue);
existing reservations have none. `table_assignment` gains `plan_id` (uuid) and
`optimizer_version` (text), set exactly when `origin` is `optimizer` (CHECK).

### AuditEvent
Fields: `id`, `organisation_id`, `location_id` (nullable), `actor_type`
(`staff|guest|system|import`), `actor_id`, `occurred_at`, `action`,
`entity_type`, `entity_id`, `before_json`, `after_json`, `reason`,
`correlation_id`, `request_id`.
Append-only: no UPDATE/DELETE for application roles; partitioned per month.
**Minimal table since block B05** (register DR-31): the fields above with row-level
security on `organisation_id`, not yet partitioned; block B07 adds
partitioning, search, immutability tests and retention. Events without an
organisation go to `platform_audit_event` (insert-only for the application).
**Partitioned since block B07** (`db/migrations/20261113190100_audit_partitions_and_delivery.sql`;
register DR-49): monthly partitions on `occurred_at` named
`audit_event_yYYYYmMM`, primary key `(id, occurred_at)`, from January 2026 to
twelve months ahead; the daily job `audit.partitions` keeps three months
ahead through `app_ensure_audit_partitions(months_ahead)` (SECURITY DEFINER).
The application role has no rights on a partition itself and no `UPDATE`,
`DELETE` or `TRUNCATE` on the table. `app_retention_due(table, before)`
counts rows older than a cutoff for the retention report; nothing is deleted
until the legal review (DR-09, DR-48).
Retention: 60 months, like the guest data it describes (decision B9); guest data in
`before/after` is pseudonymised after a deletion request or anonymisation.

**Activity log indexes since FEAT-016** (`db/migrations/20261227090000_activity_log.sql`;
register DR-141, DR-150): `audit_event_location_log_idx (organisation_id,
location_id, occurred_at DESC, id DESC)` and `audit_event_location_action_idx
(organisation_id, location_id, action, occurred_at DESC)`, both `WHERE
location_id IS NOT NULL`, created on every partition. The log reads them;
display names are looked up when read and never written into the audit row.

**Actor scope since block B22c** (`db/migrations/20261123090000_hq.sql`;
register DR-75 b): `actor_scope` (nullable; `location`, `organisation` or
`platform`) records how a staff actor reached the change, so a change HQ
makes at a location is visible as such. The audit writer sets it through
`app_actor_scope(user, organisation, location, at)` (SECURITY DEFINER over
`app_user_grants`): a grant at the event's location → `location`; else an
organisation-wide grant → `organisation`; else a platform grant →
`platform`; else any grant in the organisation → `location`. It is null for
guests, the system and imports, and for rows written before block B22c.

### Notification, delivery events and SMS usage (decisions B18, T15)
Notification (built in block B22b; register DR-74): `id`, `organisation_id`,
`location_id`, exactly one of `reservation_id` and `waitlist_entry_id`,
`channel` (`email|sms`), `template` (`confirmation`, `request_received`,
`request_confirmed`, `reminder`, `cancellation`, `waitlist_offer`), `language`
(`nl|en`), `to_masked` (never the address), `status`
(`queued|sent|delivered|undelivered|failed|skipped`), `skip_reason` (set
exactly when `skipped`: `no_address`, `turned_off`, `sms_unavailable`,
`opted_out`, `replaced`, `cancelled`, `stale`), `due_at`, `enqueued_at` (when the send job was queued),
`provider`, `provider_message_id`, `attempts`, `last_attempt_at`, `error_code`
(a short class, never the provider's text), `sent_at` (set exactly when sent,
delivered or undelivered), `delivered_at` (block B36: the time of the
provider's latest report, set exactly when `delivered` or `undelivered`),
`segments` (block B36: SMS only, 1–50, the provider-reported billable
segments), `created_at`, `updated_at`. `(provider, provider_message_id)` is
unique when the id is set. Created in the same transaction as the
change that causes it; a confirmation's send job is queued in that transaction,
a reminder waits as a row until the platform job `notification.dispatch`
claims it (`app_claim_due_notifications`, SECURITY DEFINER) — pg-boss drops a
job that waits longer than 14 days. A failure never changes the reservation.
Row-level security per organisation and location.
NotificationTemplate (block B22b; SET-005; DR-74 c, g): `organisation_id`,
`location_id` (null = HQ's text for the organisation), `key`, `locale`,
`subject` (one line, at most 200), `body` (plain text, at most 5,000),
`version`; unique per level, key and locale. The text that applies is the
location's, else HQ's, else the built-in text
(`packages/backend/src/notifications/locales/`). Row-level security per
organisation.
ReservationManageToken (block B22b; DR-74 b): `token_hash` (SHA-256, 32
bytes), `organisation_id`, `location_id`, `reservation_id`, `expires_at` (the
reservation's end), `created_at`. One token per message that carries the
manage link, minted when the message is sent; `app_resolve_manage_token`
checks this table as well as the booking's own token
(`reservation.manage_token_hash`).
DeliveryEvent (stored as `delivery_event`, built in block B36; register
DR-100): `id`, `organisation_id`, `location_id` (null for an SMS reply, which
belongs to no location), `provider`, `provider_event_id` (unique per
organisation and provider: a repeated event changes nothing), `kind`
(`delivery|inbound`), `channel`, `notification_id` (a delivery report),
`status` (`delivered|failed|opt_out`), `segments`, `error_code` (the
provider's short class), `outcome` (`applied|ignored`), `reason`
(`not_newer|already_opted_out`), `occurred_at`, `received_at`. Never the
reply's text or a phone number. Append-only: the application cannot update or
delete it. Row-level security per organisation.
SmsUsageLedger (stored as `sms_usage_ledger`, block B36; SYS-005; DR-100 c):
`id`, `organisation_id`, `location_id`, `month` (the first day of the UTC
month), `messages` (messages with a segment report), `segments`
(provider-reported, at least `messages`), `closed_at`, `created_at`,
`updated_at`; unique per location and month. The basis for the monthly manual
invoice; no separate `billable_units` — the segments are what is billed. The
job `sms.usage-close` closes every month up to the previous one from the 5th
on (`app_close_sms_usage`); a trigger refuses any change to a closed row, for
every login. The application cannot delete rows. Row-level security per
organisation.
Functions (SECURITY DEFINER, block B36): `app_notification_by_provider_message`
finds a report's message across tenants; `app_guests_with_phone` finds the
guest profiles of an SMS reply's number; `app_admin_sms_usage` serves the
console report.
SMS is off by default per location (`location.sms_enabled`, block B22b).
Since block B36 an SMS row is queued when a provider is configured
(`MESSAGING_PROVIDER`), otherwise `skipped` with `sms_unavailable`; when it is
sent the switch is checked again and the guest's SMS opt-out (a `sms` consent
event) skips it with `opted_out`. The message switches live on
`location_reservation_settings` (block B22b): `reminder_enabled`,
`reminder_min_days` (0, 1, 2, 3 or 7; default 2; 0 = always, only the `reminder_hours` window counts, ZC item 4), `cancellation_email_enabled`,
`waitlist_offer_email_enabled`.

### Integration entities (ADR 0015; details unverified, register DR-02, DR-03)
ExternalRestaurantLink (table `external_restaurant_link`, block B27b): `id`,
`organisation_id`, `location_id`, `external_restaurant_id`, `external_name`,
`external_town`, `external_address` (the external record as the admin compared
it, DR-79 interpretation 10), `status` (`proposed|verified|rejected|unlinked`),
`proposed_by`, `verified_by`, `verified_at`, `closed_by`, `closed_at`,
`closed_reason` (reject and unlink, 5–500 characters), `version`. One external
record is verified for at most one location (partial unique index); a location
has at most one open link (proposed or verified). Never deleted (the
application role has no DELETE). Row-level security on organisation and
location.
ExternalSyncRun (table `external_sync_run`, block B34; register DR-98):
`id`, `organisation_id`, `location_id`, `link_id`, `kind`
(`reference|products|revenue`), `status` (`running|succeeded|failed`),
`started_at`, `finished_at` (set exactly when not running), `checkpoint`
(≤ 500; JSON with the cursor and the revenue window), `attempts`,
`records_seen`, `records_changed`, `records_rejected`, `issues` (JSON array of
at most 50 `{externalId, field, code}` — never values), `failure` (a short code,
≤ 300). At most one open (not succeeded) run per link and kind: it is resumed.
ExternalProduct (table `external_product`, block B34): `id`,
`organisation_id`, `location_id`, `link_id`, `external_id` (unique per link),
`name`, `group_external_id`, `group_name`, `price_cents` (0–10,000,000 or
null), `active`, `synced_at` (normalised; read-only in Guestit; stored only,
DR-98 a).
RevenueRecord (table `revenue_record`, block B34): `id`, `organisation_id`,
`location_id`, `link_id`, `external_id` (unique per link), `business_date`,
`amount_cents` (refunds negative), `currency`, `table_ref`, `closed_at`,
`synced_at`; indexed on location and business date. No guest data; matching to
reservations (`reservation_id`) is left to the reporting change that uses it
(DR-98 a).
All three: row-level security on organisation and location, no DELETE for the
application role. Cross-tenant reads go through SECURITY DEFINER functions:
`app_external_links_to_sync()` (the sweep), `app_admin_external_sync()` and
`app_admin_external_counts()` (console status),
`app_find_organisations_by_external_record(text)` (the onboarding duplicate
signal).
Location reference fields (block B34; DR-98 b): `location.vat_number` (EU
format, upper case) and `location.coc_number` (4–20 letters or digits), filled
only by the import. While the location's link is verified, `name`,
`address_line`, `postal_code`, `town` and `phone` are owned by the import
(enforced in the location repository: `409 EXTERNALLY_OWNED`).
PosConnection (table `pos_connection`, block B27b): `id`, `organisation_id`,
`location_id`, `provider`, `mode` (`self_service|admin_managed`), `status`
(`pending|active|removed`), `created_by`,
`removed_by`, `removed_at`, `last_event_at`, `version`. No credentials were
stored in block B27b (DR-79 c). *Since block B35 (register DR-99):*
`secret_ciphertext` (the signing secret, AES-256-GCM under `ENCRYPTION_KEY`,
bound to the connection id; never returned), `secret_issued_at`,
`secret_issued_by`; issuing a secret makes the connection `active`, removing it
wipes the secret (check: an active connection has a secret, a removed one has
none). The intake reads a connection only through the SECURITY DEFINER function
`app_pos_connection_for_intake(id)`, before any tenant context exists. One open
connection per provider per location; removed, never deleted. Row-level
security on organisation and location.
PosEvent (table `pos_event`, block B35; register DR-99): `id`,
`organisation_id`, `location_id`, `connection_id`, `external_event_id` (unique
per connection), `occurred_at`, `received_at`, `party_size`, `table_ref`,
`status` (`processing|seated|unassigned|refused|rejected`), `reason`
(`table_taken|table_unknown|no_table|capacity|invalid|too_old|in_future|walkins_off`),
`code` (the capacity code), `issues` (field and code, at most 20, never
values), `reservation_id` (set exactly when seated or unassigned),
`processed_at`. No guest data. Row-level security; the application cannot
delete events.

### Gift cards and packages (FEAT-025 P1; register DR-164, DR-168)

Migration `20261231210000_gift_cards.sql`. Amounts are integer cents; all three tables
carry `organisation_id` and row-level security.

- `gift_card_product`: what a location sells — `kind` `gift_card` (fixed
  `amounts_cents` and/or a free range `custom_min_cents`–`custom_max_cents`) or `package`
  (`price_cents`, `guests`, `includes`), `validity_months` (required, 1–120, no preset),
  `position`, `active`, `archived_at` (never deleted), `version`. `location_id` is null for
  a shared product made by HQ: a location sees its own and the shared ones.
- `gift_card`: one sold card with a frozen snapshot (`kind`, `product_name`,
  `package_guests`, `package_includes`), `initial_cents`, `currency`, `issued_on` and
  `expires_on` (local business dates; valid up to and including `expires_on`), `status`
  (`active | used | expired | cancelled`), buyer name and e-mail, recipient, message,
  `payment_method` (a label: no money moves through Guestit, decision B19), `shared`, `version`.
  The code is looked up by `code_hmac` (HMAC-SHA-256 under `GIFT_CARD_CODE_SECRET`, unique)
  and shown as `code_last4`; `code_sealed` keeps it encrypted (AES-256-GCM under
  `ENCRYPTION_KEY`, bound to the card id) only for the voucher e-mail and PDF (DR-168). The public
  link token is looked up by `public_token_hash` (SHA-256) and kept as `public_token_sealed`
  (bound to `<card id>/link`, so the two sealed values cannot be swapped) for the same voucher.
  `language` (`nl | en | de | fr`) is the voucher's language. `location_id` is where it was
  sold; a shared card is visible in every location of its organisation.
- `gift_card_entry`: the ledger, numbered per card (`seq`, unique with the card): `kind`
  (`issue | redeem | reverse | extend | expire | cancel`), `amount_cents` (sign fixed per
  kind), `balance_after_cents` (never negative), `business_date`, `location_id` (where it
  happened), optional `reservation_id`, `reverses_entry_id` (unique: a redemption is undone
  once), `reason`, `expires_on` (extend), `actor_user_id`, `occurred_at`. The balance of a
  card is the `balance_after_cents` of its highest `seq`, written under a row lock on the
  card. Append-only: no UPDATE or DELETE grant, and a trigger refuses both for every role.
- P1 slice 2 (migration `20261231220000_gift_card_vouchers.sql`): `notification.gift_card_id`
  makes the voucher e-mail a notification of its own kind (`gift_card_voucher`; exactly one
  subject per notification: reservation, waitlist entry or gift card); the row holds the masked
  address only. `app_resolve_gift_card_token(hash)` (SECURITY DEFINER, ids only) resolves the
  public voucher page before any tenant context; a cancelled card is not found.
- P1 slice 3 (migration `20261231230000_gift_card_claims_and_expiry.sql`; DR-170):
  `gift_card_product.reservation_type_id` (a package's reservation type, own location only;
  cleared when the type is deleted) and `expiry_reminder` (default on);
  `gift_card.reminded_for` (the last day a reminder was sent for; a system field, not
  versioned); `reservation_gift_card`: one per reservation, `kind` `package | gift_card`,
  `status` `reserved | redeemed | released` for a package and `noted` for a gift card,
  `entry_id` (the redemption, set exactly when redeemed); a package has at most one
  `reserved` claim (partial unique index). Notification template
  `gift_card_expiry_reminder`; `app_gift_card_locations()` (SECURITY DEFINER, ids and zone
  only) lists the locations the gift card sweep visits.
- Voucher design (migration `20270101000000_gift_card_design.sql`; DR-171 e):
  `gift_card_product.design_colour` (`#RRGGBB`, checked; null = the location's widget accent),
  `design_image_id` (a `widget_asset` of the product's own location, checked by the API;
  foreign key ON DELETE SET NULL; a check keeps it null on a shared product, `location_id`
  null) and `message_enabled` (default on: whether a sale may carry a message). The design is
  read from the product when a voucher is shown, not frozen on the card.
- A location's own reservation type for a shared package (migration
  `20270101040000_gift_card_shared_package_type.sql`; DR-174 h):
  `gift_card_product.locations_may_link_type` (default off; head office's switch; check
  `gift_card_product_link_type_check` keeps it false unless `kind = 'package'` and `location_id`
  is null). `gift_card_product_location_type` — per location, the type it linked to a shared
  package: `organisation_id`, `product_id`, `location_id` (primary key `(product_id,
  location_id)`), `reservation_type_id` (null = none, a normal table; composite foreign key
  `(location_id, reservation_type_id)` → `reservation_type (location_id, id)`, so only a type of
  that location, ON DELETE SET NULL of the type column only), `version`, `updated_by`. Row-level
  security by location like the gift card tables; no DELETE grant: a link is removed by setting
  the type to null. That `product_id` is a shared package of the same organisation is checked by
  the API (404 otherwise). The link applies only while the product's switch is on; turning the
  switch off keeps the rows.
- Online shop (migration `20270101010000_gift_card_shop.sql`; FEAT-025 P2, ADR 0020
  accepted in principle, DR-171 b, DR-174 f): `gift_card_shop` — one row per location (`location_id` primary key),
  `enabled` (default off; no row = off), `version`, `updated_by`; the location's own shop switch
  (a small table: no gift card settings row exists, and a product is the wrong level).
  `terms_extra` (migration `20270101020000_gift_card_shop_terms.sql`, DR-174 e): the location's
  own terms text, shown after the terms generated from the products; null or 1–2000 characters
  (check `gift_card_shop_terms_extra_check`); the generated part is not stored.
  `paynl_service_id` (migration `20270101030000_gift_card_shop_paynl_service.sql`, DR-171 j): the
  location's own PAY. sales location `SL-1234-5678` (check `gift_card_shop_paynl_service_check`),
  null = the platform's default `PAYNL_SERVICE_ID`; set only by a Guestit Admin through the
  console (it routes money; the restaurant's switch never writes it), version-checked on the
  row. An identifier, not a secret: no PAY. token or secret is stored per location.
  `gift_card_order` — a guest's order: `product_id`, `kind`, `product_name`, `amount_cents`
  (computed by the server from the product), `currency`, buyer name and e-mail, recipient,
  message, `language`, `provider` (`simulated | paynl`), `provider_order_id` (unique per
  provider) and `provider_payment_id` (PAY.'s `orderId`, also the id sent to PAY.'s refund API,
  DR-171 j), `status`
  (`open | paid | issued | cancelled | expired | failed | refunded`), `gift_card_id` (unique; set
  exactly when issued or refunded, by a check), `return_token_hash` (SHA-256 of the return
  page's token, unique) and `return_token_sealed` (AES-256-GCM under `ENCRYPTION_KEY`, bound to
  the order, for an idempotent repeat), `expires_at` (one hour), `paid_at`, `refunded_at`,
  `version`. No card number, IBAN or provider token is stored. `gift_card.payment_method` gains
  `online` (a card the shop issued). `app_resolve_gift_card_order(provider, reference)` and
  `app_gift_card_orders_due(now)` (SECURITY DEFINER, ids only) serve the exchange call and the
  order sweep before any tenant context. Both tables: row-level security like the gift card
  tables, no DELETE grant. `public_request.kind` gains `shop_view`, `shop_order`,
  `shop_status` and `payment_exchange`.

### Marketing campaigns (FEAT-026 P1; registers DR-165, DR-175)

Migration `20270101050000_marketing_campaigns.sql` (reversible). Every table carries
`organisation_id` and row-level security; the location tables are filtered by location as
well. Nothing is deleted: audiences are archived, campaigns cancelled.

- `marketing_settings`: one row per organisation (primary key `organisation_id`): `reply_to`,
  `footer_address`, the own sender `own_from_address` / `own_domain` / `own_domain_token`
  (16–64 lowercase letters and digits, for the DKIM records) / `own_domain_status`
  (`none | pending | verified | failed`, checked together with the address) /
  `own_domain_checked_at` / `own_domain_verified_at` (set exactly when verified),
  `quiet_start` and `quiet_end` (local times, default 21:00–09:00), `frequency_cap` and
  `frequency_days` (default 4 per 30), `rate_per_minute` (default 200), `attribution_days`
  (default 14, 1–60), `approval_required`, `soft_opt_in` and `open_tracking` (all default off),
  `version`, `updated_by`. No row = the defaults. The default sender address is not stored: it
  is `MARKETING_FROM_ADDRESS`.
- `marketing_audience`: a location's saved filter — `name`, `filters` (JSON object: visits,
  last visit, no visit for, languages, tags; consent is never a filter), `archived_at`,
  `version`, `created_by`.
- `marketing_campaign`: one e-mail of a location — `name`, `status`
  (`draft | awaiting_approval | scheduled | sending | sent | cancelled`), `channel` (`email`),
  `audience_id` (null = every guest who may be mailed; composite foreign key by location),
  `default_language`, `content` (plain text per language: subject, preview text, heading,
  body, button label), `image_asset_id` (a clean `widget_asset` of the location), `cta`
  (`booking`, or an offer, experience or gift card product by id), `scheduled_at`,
  `next_batch_at` (set exactly while scheduled or sending; the dispatch sweep's lease),
  `started_at`, `finished_at`, `submitted_by`/`submitted_at`, `approved_by`/`approved_at`,
  `cancelled_at` (set exactly when cancelled), `version`.
- `marketing_recipient`: the snapshot made when sending starts, one row per guest (or test
  send): `campaign_id`, `guest_id` or `test_user_id` (exactly one), `language`, `basis`
  (`consent` with the `consent_event_id` that allowed it — the proof — or `soft_opt_in`,
  `test`, or `none` for a guest left out), `status` (`pending | queued | skipped`),
  `skip_reason` (`no_consent | unsubscribed | no_address | merged | anonymised | blocked |
  frequency_cap | cancelled`), `clicked_at`, `unsubscribed_at`. Unique per campaign and guest.
  Its e-mail is a `notification` row; the address is never stored here.
- `marketing_unsubscribe_token`: the link of one message — `token_hash` (SHA-256 of a
  128-bit token, unique; the token itself is never stored), `recipient_id`, `used_at`;
  `contact_key` (DR-194 (j), migration `20270108100000`): the key of the address or number the
  message went to, which its unsubscribe binds; cleared when the guest (or its merge family) is
  anonymised.
- `consent_event.source` gains `unsubscribe`.
- FEAT-026 P3 (DR-177; migration `20270101070000_marketing_automations`): `marketing_automation` — one row per
  location and kind (`win_back`, `thank_you`): `status` (`off`, `awaiting_approval`, `on`), `channel`
  (`email`, `sms`, `email_or_sms`), `days`, the local send window `window_start`/`window_end`, the message
  as a campaign's (`default_language`, `content`, `sms_sender`, `sms_content`, `image_asset_id`, `cta`),
  `enabled_at`/`enabled_by`, `submitted_at`/`submitted_by`, `last_run_date` (local), `version`. Scope:
  organisation_id + location_id, RLS. `marketing_campaign` gains `automation_id` and `automation_run_date` (a
  run; unique per automation, date and channel; never listed as a campaign); `marketing_recipient` gains
  `automation_id` and `occurrence` (win-back: the last visit's business date; thank-you: `first`), unique per
  automation, guest and occurrence. Migration `20270101080000_cm_webhook`: `public_request.kind` gains
  `cm_webhook`.
- `consent_event.kind` gains `marketing_sms` (DR-176, product owner decision 2026-12-12; migration
  `20270101090000_marketing_sms_consent`): the withdrawal of marketing SMS only, written by the SMS opt-out
  link. A marketing SMS is withheld when the latest `marketing_sms` or the latest `sms` event is a no; a
  booking SMS checks `sms` only (a STOP reply writes `sms`). The down migration turns these rows into `sms`
  withdrawals, the broader meaning they had before, and deletes nothing. Register DR-189: an import writes
  a `marketing_sms` yes (source `import`) for a source's marketing-SMS opt-in of a profile it created, from
  a row that gives the profile its own phone; an SMS campaign counts that yes as consent, after every no
  (marketing, `marketing_sms`, `sms`), and never for e-mail; the `marketing` yes an import writes counts for
  e-mail only, never for an SMS campaign (review 2026-12-19). `notification` gains `marketing_recipient_id`
  (one subject per notification, as before), `stream` (`transactional | marketing`) and the
  template `marketing_campaign`. `public_request.kind` gains `unsubscribe_view`,
  `unsubscribe`, `campaign_click` and `campaign_image`.
- SECURITY DEFINER functions (ids and counts only): `app_resolve_marketing_token(hash)` for the
  public unsubscribe and click routes, `app_resolve_marketing_campaign(id)` for the public
  campaign image (a cancelled campaign is not found), the dispatch sweep's list of due
  campaigns, and the organisation-wide count for the frequency cap.

### SMS campaigns (FEAT-026 P2; register DR-176)

Migration `20270101060000_marketing_sms.sql` (reversible; the down step merges marketing ledger
rows into the service rows, turns the skip reason `budget` into `cancelled` and deletes SMS
campaigns with their notifications, recipients and tokens, each with its reason).

- `marketing_campaign.channel` is `email | sms`. An SMS campaign has `sms_content` (JSON: per
  language `{text}`), an optional `sms_sender` (1–11 letters, digits or spaces with at least one
  letter; null = the provider's shared number), `sms_estimate_segments` (the segments reserved when
  it is scheduled or approved), an empty `content` and no image; an e-mail campaign has none of
  the SMS columns (`marketing_campaign_sms_check`).
- `marketing_recipient.skip_reason` gains `budget` (the month's SMS budget was used up when the
  batch reached the guest).
- `marketing_location_settings`: one row per location (primary key `location_id`,
  `organisation_id`): `sms_budget_cents` (0–1,000,000; 0 = no SMS campaigns), `version`,
  `updated_at`, `updated_by`. No row reads as budget 0, version 0. Row-level security as every
  tenant table; `guestit_app` cannot delete or truncate it.
- `marketing_settings.sms_price_millis`: an organisation's price per segment in thousandths of a
  euro (1–10,000), null = `MARKETING_SMS_PRICE_MILLIS` (default 90).
- `sms_usage_ledger.category` is `service | marketing` (default `service`); the unique key is
  `(location_id, month, category)`. Campaign SMS (tests included) are recorded as `marketing`
  with their segments at send. `app_admin_sms_usage(month)` now returns one line per location
  with `marketing_messages` and `marketing_segments` beside the totals.
- `notification.segments` is filled at send for a campaign SMS (the provider's parts, or our
  count); `notification.channel` is `sms` and `stream` `marketing`.
- `user_.mobile_phone` (E.164, nullable): the staff member's own mobile number, the only number an
  SMS campaign test goes to. **Personal data** of the staff member; set by the staff member only,
  audited masked, never shown unmasked.

### Feature entities (defined in their specifications)
ReservationType (FEAT-003 P1; built in block B29, above) · ReservationAttachment with scan state and object
key (FEAT-005 P1, T12; built in block B30, above) · ReservationInvoiceDetails and the details saved
on the guest (FEAT-006 P1, P4; built in block B31, above; register DR-93) · BookingExperience, ExperienceAgreement and
Redemption (FEAT-007 v1.1 § 6; built in block B32, above). Their fields live in the feature documents under
`../features/`; this file does not repeat them.

## Retention (decision B9)

- **Guest data:** 60 months after the guest's last activity, then identifying
  details are anonymised; non-identifying statistics stay. The exact start point
  and statutory exceptions are part of the legal review (register DR-09).
- **Audit:** same period; guest data inside audit records is pseudonymised.
- **Expired trials:** all data deleted 90 days after the 7-day grace period,
  after notices and an export opportunity (TrialState).
- **Attachments and invoice details:** follow their reservation. Since block
  B30, guest anonymisation soft-deletes the attachments of that guest's
  reservations and a trial deletion removes the files from storage first.
  Since block B31, guest anonymisation also deletes the invoice details of that
  guest's reservations and clears the guest's saved copy.
- **Reviews:** since FEAT-024 P10 (DR-161 af), guest anonymisation and retention
  clear the text and the reply of that guest's reviews; the score stays.
- **Sessions, holds, one-time tokens:** removed after expiry by a job.

## Differences from the prototype model

| Prototype | Production | Why |
|---|---|---|
| `S.week[day].svc[]` with inline channel policy | `Service` + `ServiceChannelPolicy` per weekday | queryable, per location, migratable |
| Everything in one `S` object in the browser | normalised tables with tenant scope | isolation, integrity, scale |
| `locationId` as a loose field | `location_id NOT NULL` + RLS | enforced instead of agreed |
| No users/roles (simulated role switch); the demo site used a simulated email-code sign-in | User, PasswordCredential, StaffPin, TrustedDevice, Membership, Role, Permission | real authentication and authorization (ADR 0013) |
| Manage token readable in state | `manage_token_hash` + expiry | security |
| No import | ImportJob/ImportRecord + ImportSource, ImportMapping, EntityResolutionCandidate, Provenance | AI-assisted migration with traceability (`../ai/AI-MIGRATION-ARCHITECTURE.md`) |
| First fitting table (`suggestSeats`) | Constraint Engine + TableAssignment + OptimizerDecision | planning across a whole service, with explanation and a learning loop (`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md`) |
| Fixed stay duration per party size | Prediction (duration) with baseline and fallback | better planning without loosening the rules |
| Audit inside the reservation object | its own append-only table | searchable, immutable |
