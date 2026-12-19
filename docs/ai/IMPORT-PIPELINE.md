# Import: the deterministic pipeline

> The AI-assisted interpretation layer (schema discovery, semantic mapping,
> entity resolution, confidence) lives in `AI-MIGRATION-ARCHITECTURE.md`. This
> document describes the deterministic pipeline underneath: applying a
> mapping, validating, dry run, writing, rollback and reporting. They belong
> together; `AI-MIGRATION-ARCHITECTURE.md` leads where they overlap.

Goal: a restaurant migrates from another reservation system to Guestit
without data loss and without risking silent corruption of production data.
New main section in Settings: **Data Import**.

## Flow

```mermaid
flowchart LR
  U[Upload CSV/XLSX] --> D[Detect format]
  D --> P[Parse]
  P --> M[Map columns]
  M --> V[Row validation]
  V --> PR[Preview]
  PR --> DUP[Detect duplicates]
  DUP --> C[Show conflicts]
  C --> DR[Dry run]
  DR --> OK{Confirm}
  OK -->|yes| I[Import as a job]
  OK -->|no| M
  I --> VER[Verification]
  VER --> R[Import report]
```

**Hard rule:** no step before "Confirm" changes production data. The dry run
only writes `ImportRecord` rows holding the intended result.

## Canonical import schema

External formats are translated into one canonical schema; new vendors get an
**adapter** later without Reservations changing.

```
GuestRow        { externalId, name, firstName, lastName, email, phone,
                  language, tags[], notes, marketingConsent, marketingConsentAt?,
                  smsConsent?, smsConsentAt?, dietary?, blocked }
ReservationRow  { externalId, guestRef, date, time, partySize, status,
                  source, areaOrTable, durationMin?, note, tags[],
                  cancelledAt?, noShow?, createdAt? }
```

- `dietary` (allergy/diet) is special category personal data: import it only
  when the customer has a legal basis; **off** by default, with explicit
  authorisation per import job and a lawful basis (`../security/SECURITY-PLAN.md`,
  privacy; decision B12).
- `marketingConsent` (DR-187) becomes a `ConsentEvent` (kind `marketing`,
  source `import`, the job id in its `import_job_id` column and its
  `guest.consent_granted` audit record),
  dated by `marketingConsentAt` when that is in the past, otherwise by the
  moment of the import. A date that cannot be read is no row error: the row
  is imported, the consent dated by the import, and a new profile's row with
  a yes gets the exception cause `consent_date_unreadable` (imported, with a
  notice; migration `20270104010000_import_consent_date_cause`). A yes counts
  only from a row that itself gives the email the new profile ends up with
  (rows of one guest are grouped, a shared phone joins a row without email):
  another row's yes is not recorded and gets the exception cause
  `consent_other_contact` (migration
  `20270104020000_import_consent_contact_cause`); the commit checks the
  profile's stored email itself. A professional email or phone (DR-189)
  counts only when it becomes the profile's stored contact; a row with its
  own private one gives its yes to that one only. Only a **yes**, and only for a profile **the import
  created** while it has no marketing event yet: a profile that already
  existed gets none, even without any event, so an import or a merge never
  overrides an earlier opt-out; its row gets the exception cause
  `consent_not_recorded` (migration
  `20270104030000_import_consent_not_recorded_cause`). A yes that is dated by
  the moment of the import (no date, unreadable, or in the future) is never
  recorded when its email address has opted out on any profile of the
  organisation (the latest `marketing` event of the profiles with that
  address is a no; an archived or merged profile counts too): it would
  override that opt-out. Its row gets the exception cause
  `consent_opted_out` (review 2026-12-19; migration
  `20270104040000_import_consent_opted_out_cause`); the dry run gives the
  notice, the commit checks the rule itself. A rollback leaves the event (events are never
  changed) and archives the profile, which no campaign selects; a campaign
  already under way skips it too (review 2026-12-19): the sending batch
  leaves an archived profile out (`no_consent`) and a queued message to it
  is not sent (`stale`). When the
  profile cannot be archived (changed meanwhile, or another reservation points
  at it), the rollback withdraws the import's consent with a new event
  (granted no, source `import_rollback`, the job id in its `import_job_id`
  column and its `guest.consent_withdrawn` audit record), per kind and only
  while the import's own event (the one naming this job; review 2026-12-19,
  migration `20270104050000_consent_event_import_job`) is still the latest:
  a later opt-in or opt-out of the guest or staff stays in force, also one
  that staff recorded with the source `import`. The data export lists these events with their
  source, as it lists an opt-out through a campaign link (`unsubscribe`;
  review 2026-12-19).
- `smsConsent` and `smsConsentAt` (DR-189; Zenchef "SMS optin market") follow
  the same rules, with the **phone** as the row's own contact: a yes becomes
  one `ConsentEvent` of kind `marketing_sms` (marketing SMS; `sms` stays the
  kind of a STOP reply and of staff, covering every SMS), source `import`,
  only from a row that itself gives the phone the new profile ends up with
  (the dry run compares the number as written with the group's first number;
  the commit compares it, read in the organisation's country, with the
  profile's stored number), dated as above, never on a profile that existed
  and never a second event of that kind (an event of another kind does not
  count). An undated yes is never recorded for a number that has opted out
  on any profile (phone numbers are not unique: the latest `marketing_sms` or
  `sms` event of the profiles with that number is a no, as the sender reads
  it), with the cause `consent_opted_out`. The causes are the same four, once
  per row whichever consent gives them. A rollback withdraws it as the marketing consent. An SMS campaign
  counts a `marketing_sms` yes as consent, after every no (a marketing no,
  the SMS opt-out link, STOP); it is no consent for e-mail. Each channel
  needs its own consent (review 2026-12-19): the imported `marketing` yes
  (the newsletter) is consent for e-mail only, never for an SMS campaign,
  both in the audience count and in the sending batch.
- Status values are converted through a mapping table into Guestit statuses
  (`confirmed|request|cancelled|no_show`); unknown values produce a row error,
  never a guess.
- Date and time are read in the **location timezone**; the businessDate
  follows from the service (`../product/PRODUCT-DECISIONS.md` §5).

## Mapping

- Column recognition is done by the AI layer
  (`AI-MIGRATION-ARCHITECTURE.md` §4) or, for a known platform, by an adapter;
  manual correction is always possible and is also the fallback when the AI
  layer is unavailable.
- The mapping is stored on the job (`mapping_json`) and is reusable, so a
  second file from the same vendor runs deterministically.
- Mandatory fields per entity are checked before validation.

## Validation and duplicates

| Check | Behaviour |
|---|---|
| Mandatory field empty | row error `required_field` |
| Invalid date/time/count | row error `invalid_value` |
| Unknown status or source | row error `unmapped_value` |
| Guest already exists (email or phone within the organisation) | merge: fill missing fields, do not overwrite existing ones unless chosen |
| Reservation already exists (`externalSystem` + `externalId`) | skip (`duplicate`) |
| Reservation clashes with existing occupancy | show the conflict; import without a table or skip, chosen per job |
| Future reservation outside the current services | import and flag `SERVICE_TIME_CONFLICT`, never move silently |

## Job, idempotency and rollback

- Every import is an `ImportJob` with status, progress and counters.
- Per row an `ImportRecord` with raw and normalised data, result and messages;
  failed rows are downloadable as an error report.
- **Idempotent:** restarting the same job processes only rows without a
  `created` record; the row key is `(importJobId, rowNumber)` and additionally
  `(externalSystem, externalId)`.
- **Rollback:** everything a job created carries `import_job_id`. Rolling back
  means cancelling created reservations and archiving created guests (not hard
  deletion), with an audit record per action. Updated existing records follow
  the version-safe contract in ADR 0006: they are reverted only when no human
  changed them afterwards.
- History stays traceable through `external_system`, `external_id`,
  `import_job_id`.

## Security

CSV, XLS/XLSX, JSON and XML only; size and content checks; storage outside the
web root with a limited lifetime; formula escaping on export; the import
always runs through the domain services (so the same validation as manual
entry), never with direct SQL. Permission: `import.execute` (location_manager
or higher). Every job emits audit events (`import.started`, `import.committed`,
`import.rolled_back`).

## Import report

Counts per result, the list of errors, the chosen mapping, duration, actor and
timestamp; downloadable as CSV and kept with the job.
