# Data model

Production model. Functional rules: `../product/PRODUCT-DECISIONS.md`. Scope
choices: `../multistore/MULTI-TENANT-ARCHITECTURE.md`. Differences from the
prototype are listed at the end.

Conventions: `id` = UUID v7 (sortable), timestamps `timestamptz` in UTC, local
dates as `date` and times as `time`/`text HH:MM` in location time, soft delete
through `archived_at` unless stated otherwise.

## ER diagram (core)

```mermaid
erDiagram
  ORGANISATION ||--o{ LOCATION : has
  ORGANISATION ||--o{ GUEST : owns
  ORGANISATION ||--o{ MEMBERSHIP : grants
  USER ||--o{ MEMBERSHIP : has
  USER ||--o{ SESSION : has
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
```

## Entities

### Organisation
Purpose: the tenant (restaurant group or single restaurant).
Fields: `id`, `name`, `slug` (uniek), `country`, `created_at`, `archived_at`.
PK `id`. No tenant scope (root). Audit: yes. Retention: unlimited.

### Location
Purpose: one location; carrier of all operational configuration.
Fields: `id`, `organisation_id` (FK), `name`, `slug`, `timezone` (IANA, mandatory), `address`, `phone`, `email`, `settings_json`, `archived_at`.
Index: `(organisation_id, slug)` uniek. Lifecycle: archive, never hard-delete while reservations exist.

### User
Purpose: a person (staff, HQ, support). Global, not tenant-bound.
Fields: `id`, `email` (citext, uniek), `name`, `locale`, `status`
(`active|disabled`), `last_login_at`, `created_at`.
No password field: sign-in is passwordless (`../security/AUTHENTICATION.md`).

### Membership
Purpose: links a user to an organisation and optionally a location, with a role.
Fields: `id`, `user_id`, `organisation_id`, `location_id` (nullable = whole organisation), `role_id`, `status`, `invited_by`, `invited_at`,
`accepted_at`, `revoked_at`.
Unique: `(user_id, organisation_id, location_id)`. Audit: yes (AUTH-004/005).

### Role / Permission / RolePermission
Role: `id`, `organisation_id` (null = platform role), `key`, `name`,
`scope_type` (`location|organisation|platform`), `system` (bool).
Permission: `key` (e.g. `reservation.create`), `description`.
RolePermission: `(role_id, permission_key)`.
See `../security/AUTHORIZATION-MATRIX.md`.

### Session / LoginToken
Session: `id`, `user_id`, `active_organisation_id`, `created_at`,
`last_seen_at`, `expires_at`, `revoked_at`, `ip`, `user_agent`,
`rotated_from`.
LoginToken: `id`, `email`, `type` (`magic|otp`), `token_hash`, `expires_at`,
`consumed_at`, `attempts`, `ip`, `organisation_hint`.
Store tokens **hashed** only; single use.

### Service (week service)
Purpose: a block in which guests may arrive.
Fields: `id`, `location_id`, `weekday` (1–7), `name`, `start_time`,
`end_time`, `active`, `capacity_mode` (`inherit|own|unlimited`),
`capacity_value`, `sort_order`, `archived_at`.
Invariant: `end_time <= start_time` means the service runs into the next day.
Identity is `id` — never name or time (PRODUCT-DECISIONS §1).

### ServiceChannelPolicy
Fields: `service_id`, `channel` (`online|counter`), `mode`
(`inherit|own|closed`), `start_time`, `end_time`.
Unique: `(service_id, channel)`. Clamped to the service (PRODUCT-DECISIONS §2).

### ServiceException
Fields: `id`, `location_id`, `kind` (`close|amend`), `date_from`, `date_to`,
`applies_online`, `applies_counter`, `reason`, and per service a
`ServiceExceptionShift`: `(exception_id, service_id, mode
(inherit|override|closed), start_time, end_time)`.
Takes precedence over the week policy (PRODUCT-DECISIONS §2).

### Zone
Fields: `id`, `location_id`, `name`, `online_bookable`, `priority`,
`overbook_pct` (0–30), `archived_at`.

### Table
Fields: `id`, `location_id`, `zone_id`, `label`, `seats`, `min_party`,
`shape`, `priority`, `online_bookable`, `excluded`, `archived_at`.
Identity is `id`; `label` is only a label (PRODUCT-DECISIONS §10).

### TableCombination / CombinationTable
Combination: `id`, `location_id`, `zone_id`, `name`, `min_party`, `seats`,
`priority`, `online_bookable`, `archived_at`.
CombinationTable: `(combination_id, table_id)` — the only link.

### Reservation
Purpose: the booking itself.
Fields: `id`, `location_id`, `organisation_id` (denormalised for reporting), `guest_id` (nullable), `reservation_date` (calendar date of arrival), `arrival_time`, `duration_min`, `party_size`, `seat_type`
(`table|combination|none`), `table_id`, `combination_id`, `zone_id`,
`booking_status` (`confirmed|request|cancelled|no_show`), `visit_status`
(`expected|arrived|seated|done`), `source` (`widget|google|thefork|phone|
walkin|manual`), `channel` (`online|counter`), `note`, `tags`, `offer_id`,
`marketing_consent`, `no_show_fee`, `manage_token_hash`, `request_id`,
`version` (int, optimistic locking), `external_system`, `external_id`,
`import_job_id`, `created_at`, `updated_at`, `cancelled_at`.
- Derived, not stored: `business_date` and the operational service —
  **DECISION REQUIRED** (D3): compute it (always consistent with the current
  configuration) or denormalise it (faster reporting, but frozen on change).
  Recommended default: compute **and** fill a denormalised `business_date`
  column on write for reporting indexes, with a recompute job. Blocks
  B09/B21.
- Invariants: `seat_type='none'` ⇒ `zone_id NOT NULL`; otherwise
  `table_id`/`combination_id NOT NULL`; `party_size >= 1`.
- Indexes: `(location_id, reservation_date)`, `(location_id, business_date)`,
  `(guest_id)`, `(request_id)` unique per location,
  `(table_id, reservation_date)`.
- Exclusion constraint (PostgreSQL, `btree_gist`) on table occupancy including
  turn time, so double occupancy is impossible even under a race.
- Lifecycle: cancelling is a status, not a delete. Retention: see privacy.

### Guest
Fields: `id`, `organisation_id`, `name`, `email`, `phone`, `language`,
`marketing_consent`, `tags`, `notes`, `blocked`, `external_system`,
`external_id`, `created_at`, `archived_at`.
Unique: `(organisation_id, email)` and `(organisation_id, phone)` where filled.
`GuestLocationData`: `(guest_id, location_id, notes, tags, visits, no_shows)`.

### ImportJob / ImportRecord
ImportJob: `id`, `organisation_id`, `location_id`, `created_by`, `source_type`
(`csv|xlsx|adapter:<name>`), `external_system`, `file_ref`, `mapping_json`,
`status` (`uploaded|mapped|validated|dry_run|importing|completed|failed|
rolled_back`), `counts_json`, `started_at`, `finished_at`.
ImportRecord: `id`, `import_job_id`, `row_number`, `raw_json`,
`normalised_json`, `entity_type`, `entity_id`, `result`
(`created|updated|skipped|duplicate|error`), `messages_json`.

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
`pii_sharing_opt_in`, `resume_cursor`, `reconciliation_json`.

### Optimization entities (`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md`)

**TableBlock** — `id`, `location_id`, `table_id`, `from_ts`, `to_ts`,
`reason` (`maintenance|private_hire|damaged|other`), `created_by`. A blocked
table drops out of the valid solutions.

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
`optimizer_version`, `confidence`, `mode` (`advice|automatic`),
`staff_override` (bool), `override_reason`, plus the reality afterwards:
`actual_table_id`, `actual_arrival_at`, `actual_seated_at`,
`actual_departed_at`, `final_status`. Append-only, like the audit.

**OptimizerConfig** — `id`, `organisation_id`, `location_id` (null = organisation default), `weights_json`, `cutoff_minutes`, `mode`,
`walk_in_buffer`, `time_budget_ms`, `updated_by`, `updated_at`.

**Prediction** — `id`, `organisation_id`, `location_id`, `kind`
(`duration|demand|no_show|cancellation`), `subject_type`, `subject_id`,
`horizon`, `value`, `interval_low`, `interval_high`, `model_version`,
`source` (`model|baseline`), `created_at`. Advisory; never a hard block.

`Table` gains `attributes_json` (e.g. `window`, `wheelchair`, `quiet`) —
accessibility acts as a hard requirement, the rest as a preference in the
score. `Reservation` gains `required_attributes` (hard) and
`preferred_attributes`.

### AuditEvent
Fields: `id`, `organisation_id`, `location_id` (nullable), `actor_type`
(`staff|guest|system|import`), `actor_id`, `occurred_at`, `action`,
`entity_type`, `entity_id`, `before_json`, `after_json`, `reason`,
`correlation_id`, `request_id`.
Append-only: no UPDATE/DELETE for application roles; partitioned per month.
Retention: at least 24 months (**DECISION REQUIRED** (D5): exact term, and
whether audit data is anonymised after a guest is deleted; recommended: 24
months, guest data in `before/after` pseudonymised after a deletion request;
blocks B07).

### Notification
`id`, `location_id`, `reservation_id`, `channel` (`email|sms`), `template`,
`to_masked`, `status` (`queued|sent|delivered|failed`), `provider_ref`,
`error`, `sent_at`.

## Differences from the prototype model

| Prototype | Production | Why |
|---|---|---|
| `S.week[day].svc[]` with inline channel policy | `Service` + `ServiceChannelPolicy` per weekday | queryable, per location, migratable |
| Everything in one `S` object in the browser | normalised tables with tenant scope | isolation, integrity, scale |
| `locationId` as a loose field | `location_id NOT NULL` + RLS | enforced instead of agreed |
| No users/roles (simulated role switch) | User, Membership, Role, Permission | real authorization |
| Manage token readable in state | `manage_token_hash` + expiry | security |
| No import | ImportJob/ImportRecord + ImportSource, ImportMapping, EntityResolutionCandidate, Provenance | AI-assisted migration with traceability (`../ai/AI-MIGRATION-ARCHITECTURE.md`) |
| First fitting table (`suggestSeats`) | Constraint Engine + TableAssignment + OptimizerDecision | planning across a whole service, with explanation and a learning loop (`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md`) |
| Fixed stay duration per party size | Prediction (duration) with baseline and fallback | better planning without loosening the rules |
| Audit inside the reservation object | its own append-only table | searchable, immutable |
