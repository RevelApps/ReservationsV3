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
                  cancelledAt?, noShow?, createdAt?, noteField* }
                  (* several columns may map to it)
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
  `20270104030000_import_consent_not_recorded_cause`). A yes, dated by the
  file or by the moment of the import, is never recorded when its email
  address has opted out on any profile of the organisation (the latest
  `marketing` event of the profiles with that address is a no; an archived
  or merged profile counts too), unless the yes is dated after that no: it
  would override that opt-out (Codex review of `e960dd01`, register DR-194
  (h)). Its row gets the exception cause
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
  count). A yes is never recorded for a number that has opted out on any
  profile, unless it is dated after that no (phone numbers are not unique: the latest `marketing_sms` or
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
- Dates (register DR-189): `YYYY-MM-DD` (also with `/`, with or without a
  time) is always year, month, day. A notation with the year last
  (`31-12-1980`, `31/12/1980`, `31.12.1980`) is read day first. A date that
  could only be read month first (`12/31/1980`) is never read: it is
  unreadable, not silently a different day (a required date stops the row;
  the optional `birthday` and `lastActivityAt` get the notice
  `ignored_value`).
- Guest fields of a Zenchef guest export (register DR-189, part 1; only
  columns the guest already has). They extend `GuestRow` with `salutation`,
  `companyName`, `status`, `emailAlt`, `phoneAlt` and `lastActivityAt`, and
  (part 2) `country`, `birthday`, `addressLine`, `postalCode`, `town` and
  `noteField*`:
  - `salutation` is value-mapped onto `mr|mrs|family|company|none` (`none`
    imports no salutation). A canonical value passes as is; then the column's
    own value mapping; then the known values, applied without the AI (also
    when masking keeps the values from it or the AI is off): Mr, M., Mister,
    Meneer, Dhr. → `mr`; Mrs, Ms, Miss, Mme, Madame, Mevrouw, Mevr. → `mrs`;
    Fam., Familie, Family → `family`; Mx → `none` (a neutral salutation is
    none, never mr or mrs) (case, accents and punctuation ignored). Any other
    value is left out with the notice `ignored_value` (the row is imported;
    the value can still be mapped by hand and the dry run run again).
  - `firstName` and `lastName` still form `name` and are also kept as
    `first_name` and `last_name` (a part longer than its column, 100 or 200
    characters, is left out; the full name keeps it); `companyName` fills
    `company_name` and never sets the salutation.
  - `status` (the source's guest rating, e.g. Zenchef "Guest Status") is
    value-mapped onto `excellent|very_good|issue|none` and becomes the staff-only
    guest tag `Excellent`, `Very good` or `Issue`; `none` adds no tag.
    Zenchef's labels "Excellent customer" → `excellent` and "Very good
    customer" → `very_good` are known values; "Good customer" has no rating
    yet and, like any other unknown value, is left out with the notice
    `ignored_value`, never a higher rating. A
    row that already has 50 tags (the profile's limit) gets no rating tag and
    the notice `tag_limit` for `status`.
  - Tags (review 2026-12-19): a guest holds at most 50 tags
    (`guest_tags_check`). A row's own tags count once each; past 50 the first
    50 are kept and the row gets the notice `tag_limit` (migration
    `20270104140000_import_tag_limit_notice`). A fill into an existing
    profile (or a later row of a new one) keeps the profile's tags and adds
    the file's first new ones up to 50; the dry run marks the rest
    `not_filled` for `tags`, and the commit stores exactly that. Guest
    tags are never sent to the guest. Known values, as for the salutation:
    Excellent, Very good, Issue, Normal (→ `none`) and their Dutch words. A
    column whose name points at a person (such as "Guest Status") never sends
    its values to the AI; other values are mapped by hand in the dry run.
  - `emailAlt` and `phoneAlt` (Zenchef "Professional email/phone") are used
    only for a row without its own email (phone), and only when no other guest
    of the file gives the value (own or second, counted over every row, also
    a row with its own value) and no live profile of the organisation has it.
    Such a value is unique, so it never joins rows or matches a guest. A
    shared one (an office address) is left out: the row is imported without
    it, with the notice `shared_value` (counted per field in the preview,
    `notices`). An invalid own value never falls back to the second one.
    Review 2026-12-19: the guests are first found from their own values
    (grouping, else the source customer id); a guest with its own value in
    any row, or a later second value of a guest that already has one, gets
    `not_filled` (one guest stays one profile); a row without a name makes no
    profile, so its second value is left out with `ignored_value`.
  - `lastActivityAt` (Zenchef "Updated at") is the last activity of a new
    profile (past only, read in the location's time zone; none, unreadable or
    in the future gives the moment of the import); an existing profile keeps
    its own. The dry run counts the new profiles whose last activity is
    already past the guest retention period (`guests.beyondRetention`).
    An unreadable value is left out with the notice `ignored_value`.
  - On an existing profile the salutation and the name parts only fill what
    is empty, and the rollback reverts them.
- Values that do not reach the guest (register DR-189): a profile is only
  filled where it is empty, so a value of the file that an existing profile
  already has otherwise, or that a later row of the same new guest gives
  after an earlier one, is left out. The dry run marks each such row with the
  notice `not_filled`, per field (note lines under `notes`/`noteField`), but
  only when the value differs from what the profile holds, normalised as the
  commit does (case and spaces ignored; notes that already contain it; the
  last activity compared as an instant): an equal value is no loss. It also
  marks the file's last activity on a profile that existed (the profile
  keeps its own) and a block (`blocked`: a fill never blocks a guest).
  - A group waiting for a decision (conflict or ambiguous match) is marked
    when the decision is made (`resolve` runs the same rule and counts the
    notices of the run again): a new guest starts from its first row, a link
    fills the chosen profile, a merge takes no values from the file at all
    (the merge only joins the two profiles: everything the survivor does not
    already hold is marked, tags and the dietary line included), a skip leaves
    the group out and gets no notices. The dry run keeps which columns each
    row's values came from in `facts_json.fill` (never the values) for this.
  - Every notice (`shared_value`, `ignored_value`, `too_long`, `not_filled`)
    is counted per field in the dry-run summary (`notices`) before the commit.
- Computed tags (register DR-189): Zenchef exports its own visit-frequency
  labels as tags (Dutch: Nieuw, Recent, Regelmatig, Zeer regelmatig, Vaste
  gast, Te reactiveren, Verloren). They describe Zenchef's visit count, not a
  choice of staff, so a mapped `guest.tags` column never imports them,
  whoever made the mapping; case and spaces are ignored. A row that had one
  gets the notice `computed_value` for `guest.tags` (counted per field in the
  summary); its other tags are imported. Only whole values match (case,
  surrounding and repeated spaces ignored): "Nieuwjaar" or "Vaste gast VIP"
  stay. The Dutch labels are listed (one constant,
  `ZENCHEF_COMPUTED_TAGS` in `rows.ts`), and since DR-194 (l), in a file
  recognised as a Zenchef export only, the English "New" and the code
  `tags.new` of an English export (`ZENCHEF_EXPORT_COMPUTED_TAGS`); no other English,
  French or German labels are known from our own documents or tests. The dry-run summary also lists
  the guest tag names the import brings that the location has not defined as
  a guest tag yet (`newGuestTags`), so a stray label shows before the
  commit; the import itself creates no tag definitions.
- The rest of a Zenchef guest export (register DR-189, part 2):
  - `country` takes an ISO 3166-1 alpha-2 code or a country name in Dutch,
    English, German or French (NL, Netherlands, Nederland, België, Belgique,
    Deutschland, France…; case, accents and punctuation ignored; the names
    come from the runtime's Unicode data, old codes such as DD or UK are
    read as their current one). It is stored as `guest.country`. A row's
    phone without a country code is read in the row's country, otherwise
    in the organisation's.
  - `birthday` takes a date (`YYYY-MM-DD`, `DD-MM-YYYY`, with `/` or `.`,
    a time after it ignored) or day and month (`DD-MM`). Only day and month
    are stored (`guest.birth_month`, `guest.birth_day`); the year is dropped
    when the row is read and is never stored, so no age either. 29 February
    is a birthday.
  - `addressLine`, `postalCode` and `town` are no columns: together they form
    the guest's invoice details, address `street\npostal code town`, name the
    company (`companyName`) if mapped and given, otherwise the guest's name.
    The profile's own rules apply (`InvoiceDetailsInput`: name at most 200,
    address at most 500). A row without all three parts and a name, or that
    fails those rules, gets no invoice details (never half a record) and the
    notice `ignored_value` on `addressLine`. Invoice details are written only
    on a new profile or one without any; never over existing ones. Marketing
    audiences and campaign filters never read invoice details.
  - `guest.noteField` and `reservation.noteField` may each take several
    columns (the only fields that may; any other field takes one column,
    `IMPORT_DUPLICATE_TARGET`). Each value becomes the line
    `<column header>: <value>` after the notes column's text. When the notes
    would pass their limit (guest 4000, reservation 1000 characters; the
    database checks), the lines are left out whole with the notice
    `too_long`; a note is never cut. The room for a new profile's dietary
    line is kept only when the dietary import is on. The import writes no location notes
    (`guest_location_data`).
  - A country or birthday that cannot be read gets the notice
    `ignored_value`: the row is imported without it.
  - On an existing profile the country, the birthday (both parts) and the
    invoice details only fill what is empty; a merge keeps the target's own
    and fills what it lacks, and its undo restores both; the rollback reverts
    what the import filled; anonymisation clears country and birthday.
  - Anonymising a guest (staff or retention) erases the values of its import
    rows (committed, matched, merged or a candidate) and of their group in
    every dry run of the job, and the column
    samples of that job; plans, results and figures stay; the commit refuses
    such a row (`guest_anonymised`). The uploaded file is kept (DR-194,
    post-go-live).
  - Such a job is marked erased (`import_job.erased_at`): analysis, dry run,
    decisions, commit and resume give 409 `IMPORT_SOURCE_ERASED`; its preview
    loses the unmapped values, status values and new tag names.
  - The simulated AI never maps a column named "Has no show" (a guest fact of
    Zenchef's guest export) to `reservation.noShow`, nor the review opt-ins
    ("Mail optin review", "SMS optin review") and their dates ("Registration
    date optin review mail/SMS", otherwise read as `reservation.date`): a
    guest file stays a guest file.

## Mapping

- Column recognition is done by the AI layer
  (`AI-MIGRATION-ARCHITECTURE.md` §4) or, for a known platform, by an adapter;
  manual correction is always possible and is also the fallback when the AI
  layer is unavailable.
- The mapping is stored on the job (`mapping_json`) and is reusable, so a
  second file from the same vendor runs deterministically.
- Mandatory fields per entity are checked before validation.
- A guest file stays a guest file: when no column of an AI proposal is a
  reservation date, time or party size (a guest export such as Zenchef's),
  the proposal keeps no reservation field (`keepGuestFile` in `mapping.ts`).
  A note becomes the guest note while that field is free; any other
  reservation field (a no-show flag, a reference) becomes "do not import",
  with that reason on the column. One stray column no longer turns the file
  into a reservations file whose rows all lack a date, a time and a party
  size. An approved template's choices and a person's own mapping are left
  as they are.
- **Zenchef guest export (register DR-194).** A deterministic header pass
  (`dictionary.ts`) gives each of the 32 columns its guest field by exact
  name ("Bookings number <location>" only under the exact name of the job's
  location, case and spacing aside; another location's column is not
  imported and never a note line, also when the AI or a template learned at
  another location proposes it; a template is recomputed for the location;
  when two locations of the organisation share the name, none is the count,
  no automatic mapping of another column is either, and the job gets the
  notice `bookings_location_ambiguous`; such a column is marked
  `otherLocation` and can only be ignored: the API refuses any field for it
  with 422 `IMPORT_OTHER_LOCATION_COLUMN`; the guarantee is a central filter
  in the dry run, the batch link and the commit worker, and a commit carries
  out a dry run only while the mappings it read still hold, DR-194), with the AI
  off as well
  and over an AI answer; the file is recognised as Zenchef from its columns
  (`recognisedSource`), and then `'-` is an empty cell in every column. New
  fields: `guest.reviewEmailConsent`/`At`, `guest.reviewSmsConsent`/`At`
  (consent kinds `review_email`, `review_sms`; a yes is not recorded over a
  review opt-out of its address or number on another profile unless dated
  after it, `consent_opted_out`; consent dates keep their seconds for that
  comparison), `guest.customerSince`,
  `guest.importedBookings`, `guest.importedNoShow` (the source's own history,
  never our counts), `guest.allergens` and `guest.allergyText` (table
  `guest_allergy`, unconfirmed; only with the dietary permission, otherwise
  `dietary_skipped`, and the values are dropped when the row is read, so
  they are not in `import_record.normalised_json` either). Naive dates are read in the location's time zone.
  Open: register DR-188 (no content on any branch).
- **The standard Zenchef guest export (register DR-194 (l), Alex
  2026-12-21).** A file with exactly the 32 columns (`isZenchefGuestExport`:
  case and spacing aside, any order, each once, one "Bookings number
  <location>") is mapped by the built-in template: the header pass alone, no
  AI call (also with the AI on), before a template the organisation learned;
  `ai_outcome` `template`, mapping origin `template`, source Zenchef, no
  value mappings (the audit names `builtinTemplate`). Its rows: Zenchef's
  computed "Guest Status" (`Normal/Good/Very good/Excellent customer`) is
  left out with `computed_value`, never a tag; the codes Zenchef writes as
  tags (`tags.<code>`) are never tags (`tags.new` is a computed label,
  `tags.no_show` the source's no-show flag, any other code `ignored_value`);
  a guest with a name and without email and phone becomes a profile of its
  own (no duplicate check; `guests.withoutContact`); a guest without a name
  takes its company's name (`guests.nameFromCompany`) or, with a contact,
  "Onbekend" (`guests.nameUnknown`); an unreadable email or phone, also a
  professional one, is left out with `ignored_value`. The status, label and
  code rules hold in a file recognised as a Zenchef export only; elsewhere a
  tag stays a tag. The preview's `rowOutcomes` give every row exactly one
  outcome; together they are `records`.

## Validation and duplicates

| Check | Behaviour |
|---|---|
| Mandatory field empty | row error `required_field` |
| Invalid date/time/count | row error `invalid_value` |
| Unknown status or source | row error `unmapped_value` |
| Unknown guest rating (`status`) or salutation | notice `ignored_value`: the row is imported without it |
| Customer since, the source's booking count or no-show flag, a review consent or its date that cannot be read (DR-194) | notice `ignored_value`: the row is imported without it; an unreadable review consent records nothing |
| A phone that cannot be read, on a row with a valid email of its own (DR-194), in a guest or a reservations file | notice `ignored_value`: the row is imported without the phone; without a valid email the row stays invalid (`invalid_value`) |
| An email that cannot be read, on a row with a valid phone of its own (DR-194 l); in a Zenchef guest export an unreadable email or phone always | notice `ignored_value`: the row is imported without it; elsewhere without a valid phone the row stays invalid (`invalid_value`) |
| A Zenchef guest without a name (DR-194 l) | the company's name, else with a contact "Onbekend" (counted in the preview); with neither a company nor a contact `required_field` |
| Allergy text over 2,000 characters (DR-194) | notice `too_long`: the allergies of the row are imported without that text, never cut |
| Blocked, marketing or SMS consent that cannot be read | notice `ignored_value`: the row is imported without it; an unreadable block imports the guest as **not blocked** and the dry run says so per field before the commit; an unreadable consent records **no consent**, never a yes. Yes/no reads `true/false`, `yes/no`, `ja/nee`, `oui/non`, `1/0`, `y/n`, `j`, `waar/onwaar`, `x` (case and surrounding spaces ignored) |
| Second email or phone another row or a live guest has (DR-189) | notice `shared_value`: the row is imported without that value |
| Country, birthday or address that cannot be read (DR-189) | notice `ignored_value`: the row is imported without it |
| Note lines over the notes limit (DR-189) | notice `too_long`: the row is imported without those lines, never cut |
| A guest value the profile already has otherwise (DR-189) | notice `not_filled`: the value does not reach the guest (only empty fields are filled) |
| A computed frequency tag of the source (DR-189) | notice `computed_value`: the tag is left out, the other tags are imported |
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
