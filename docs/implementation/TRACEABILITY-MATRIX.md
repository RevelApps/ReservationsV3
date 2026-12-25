# Traceability

Version 2.0 (2026-11-11). Every feature from rule to test. If a rule
disappears during implementation, it shows here.

```
Feature → rule (product decisions, FEAT file) → block → pull request → test → merge
```

- **Where a feature is built** (UI, API, module, tables, permission, block):
  `../product/FEATURE-MATRIX.md`. It is not repeated here.
- **This table** names, per feature, the rule it comes from, the security
  control that must hold, the prototype test that becomes a production test,
  and **the acceptance criterion that a passing test must prove**. Block B26
  requires a passing test for every row.
- **During the build** the block's pull request fills in
  `TRACEABILITY-RUNTIME.md`. A finished block whose features have no test
  reference there is a review finding (MAJOR).

§ numbers refer to `../product/PRODUCT-DECISIONS.md`.

## Baseline features

| Feature | Rule | Security control | Test (prototype → production) | Acceptance criterion to prove |
|---|---|---|---|---|
| RES-001 | §4, §8 | scope, validation, idempotency | `acc`, `t_capaciteit` → contract, E2E | a booking above the service limit is refused with `service-cap`; with a valid override it is accepted and audited |
| RES-002 | §2, §4 | rate limiting, adaptive captcha (decision B10) | `e2e_instellingen`, `t_widget8` → E2E | a double click produces exactly one reservation |
| RES-003 | §4, §6 | optimistic locking | `t_capaciteit`, `acc` → contract | a refused change leaves the reservation unchanged |
| RES-004 | §4 | idempotency | `t_dienstid` § I → contract | capacity is free again immediately |
| RES-005 | §4 | audit with the basis recorded | `e2e_flows` § 9 → E2E | the amount is fee × party size, recorded in the audit |
| RES-006 | §6, §11 | `reservation.service` enforced by the server | `acc`, `tregr` → E2E | reverting a visit status is refused when the table is occupied |
| RES-007 | §5 | idempotent job | `t_middernacht` → integration | exactly one status change and one audit row, also across midnight |
| RES-008 | §4 | scope | `e2e_instellingen` § 4 → E2E | a walk-in occupies a table immediately |
| RES-009 | — | scope | `acc` § 20–21 → E2E | offering a table re-validates it |
| RES-010 | — | scope | `acc` → E2E | search and filters show only the user's own location |
| RES-011 | §5 | — | `tfase7` → E2E | dragging in the time matrix respects capacity |
| RES-012 | §1, §5 | — | `e2e_dienst`, `e2e_dienstid` → E2E | an arrival after midnight appears in the same service |
| RES-013 | §10 | hashed token, expiry, rate limit | `e2e_annuleren` → contract | cancelling exactly at the deadline works; one minute later it does not |
| RES-014 | §2, §11 | — | `e2e_instellingen` § 1 → E2E | a party above the online maximum arrives as a request with a zone and no table |
| CAP-001 | §4 | override audited | `t_dienstid`, `t_ronde13` § 4 → unit | both channels see the same count |
| CAP-002 | §4 | — | `t_capaciteit` → unit | bookings with and without a table count together |
| CAP-003 | §4 | exclusion constraint | `t_capaciteit` → integration | double occupancy is impossible, even under a race |
| CAP-004 | §4 | validation 0–30 | `e2e_overboeken` → unit | the margin applies only to bookings without a table |
| CAP-005 | §4 | — | `t_inst` → unit | pacing refuses arrivals above the window's limit |
| CAP-006 | §8 | caching never authoritative, rate limit | `e2e_kalender` → contract | every date within the horizon is reachable |
| CAP-007 | §4 | reason mandatory | `t_inst`, `e2e_ronde13` → contract | an override without permission is refused |
| CAP-008 | §4 | — | `t_capaciteit` → unit | capacity is correct without final tables |
| SVC-001 to SVC-003 | §1–§3 | mode validation | `t_ronde13` § 1 → unit | a channel window does not create a second service |
| SVC-004 | §2 | — | `t_ronde13` § 2 → unit | a date exception beats the week policy |
| SVC-005 | §5 | — | `t_middernacht` → unit | the business date follows the service |
| SVC-006 | §7 | — | `t_ronde13` § 7 → integration | an archived service still classifies its reservations |
| SVC-007 | §4 | — | `t_inst` → unit | turn time counts toward occupancy |
| TABLE-001 to TABLE-003 | §7, §10 | scope | `e2e_combinaties` → E2E | archiving keeps the history |
| TABLE-004, TABLE-005 | §4 | atomic with the capacity check | `e2e_toewijzen` → E2E | assigning costs no extra capacity |
| TABLE-006 | — | scope | `acc` → E2E | the status per table matches the reservations |
| TABLE-007 to TABLE-009 | §4, §7 | — | new | accessibility acts as a hard requirement |
| GUEST-001 to GUEST-004 | §10 | privacy; export audited | `t_ids`, `acc` → integration | matching uses email or phone, never the name alone |
| SET-001 to SET-007 | various | validation | `t_inst`, `t_aanbod` → E2E | every visible setting changes behaviour |
| REP-001 to REP-004 | §4 | scope | `t_rap` → contract | a cancelled reservation does not count |
| AUTH-001 to AUTH-010 | ADR 0013 | `../security/AUTHENTICATION.md` | new | unknown account and wrong password answer identically; a used reset link fails |
| HQ-001 to HQ-005 | §9 | isolation | new | an override is visible and can be reverted |
| IMPORT-001 to IMPORT-009 | — | upload limits, dry run, rollback | new | a dry run changes nothing |
| AUDIT-001 to AUDIT-003 | §6 | append-only | `t_audit` → integration | the application cannot change an audit row |
| AIMIG-001 to AIMIG-004 | — | AI output validated, identifiers masked, prompt injection | new | an unknown target field is rejected |
| AIMIG-005 to AIMIG-007 | — | no automatic merge | new | name similarity alone never merges |
| AIMIG-008 to AIMIG-013 | — | dry run touches nothing; rollback; scope | new | the same file twice warns; no duplicate data |
| OPT-001 | §4 | no AI in the validity decision | `t_capaciteit` → unit | the engine never returns an assignment validation would refuse |
| OPT-002 to OPT-004 | §4 | deterministic | new | the same input and version give the same plan |
| OPT-005 to OPT-008 | §4, §11 | advice only (decision B11) | new | nothing changes without a staff action; a locked assignment never moves |
| OPT-009 to OPT-011 | — | scope on models and logs | new | every decision is traceable to its components |
| OPT-012 | §4 | — | new | a blocked table leaves the solutions; its reservation stays, shown as a conflict |
| OPT-013 | §4 | — | new | the watcher shows advice with the figures behind it; nothing changes without a confirmed action |
| PRED-001 to PRED-005 | §4 | advisory only | new | a no-show score never changes a confirmed reservation |
| SYS-001 to SYS-003 | §11 | webhook signature | new | a notification failure never touches a reservation; a duplicate webhook gives one update |

## Features added in version 2.0

| Feature | Rule | Security control | Test | Acceptance criterion to prove |
|---|---|---|---|---|
| ONB-001 to ONB-008 | FEAT-002, decisions B4, B5, B9 | captcha, rate limits; deletion only with approval | `t_site` (demo) → E2E, clock-controlled | after the grace period every staff mutation is refused and public booking is closed |
| ADM-001 to ADM-003 | decisions B4, B6, T9 | step-up and audit on every action | new | only `platform_admin` converts a trial |
| RES-015 | FEAT-003, decision B13 | — | `e2e_klantwensen` (demo) → E2E | the confirmation email shows the type's name, never its colour |
| RES-016 | FEAT-004 | — | `e2e_klantwensen` (demo) → E2E | the paperclip shows exactly when there is a remark, an attachment or invoice details |
| RES-017 | FEAT-005, decisions B13, T12 | quarantine, fail-closed scan, short-lived links | `e2e_klantwensen` (demo) → integration | no file is downloadable before a clean scan |
| RES-018 | FEAT-006 | HQ access follows reservation access | `e2e_klantwensen` (demo) → E2E | no invoice is generated or sent |
| CAP-009 | decision T11 | — | new, concurrency | two holds never claim the same last capacity; an expired hold returns `HOLD_EXPIRED` |
| HQ-006, HQ-007 | decision B8 | `reservation.group_manage`, audited | new | an HQ user acts on every location of its own organisation and none of another |
| EXP-001 | FEAT-007, decision B14 | caps under concurrency (ADR 0008) | `e2e_experiences`, `t_experiences` (demo) → integration | two guests for the last cap unit: exactly one agreement |
| POS-001 | FEAT-008, decisions B16, T9 | per-connection authentication; replay-safe | `e2e_pos`, `t_pos` (demo) → integration | a replayed event creates no second walk-in; nothing is written to a POS |
| GGL-001 | FEAT-009 phase 1 | server refuses bookings while paused | `e2e_google`, `t_google` (demo) → E2E | a booking via `?ref=google` is stored with source `google` and source detail `link` (register DR-96; block-B37 rows with detail `google` are read as `link`) |
| EXT-001 to EXT-003 | decision B6, ADR 0015 | admin-verified links; encrypted credentials | new, against a simulated API | an unverified link is never synchronised |
| SYS-004 | decisions B7, T17 | — | new | every screen exists in Dutch and English; a guest who booked in English gets English messages |
| SYS-005 | decision B18 | — | new | the monthly SMS report equals the provider-reported segments |

Features **not built** in V1 (no row needed): HQ-008 (unresolved, DR-01),
POS-002 and GGL-003 (deferred), GGL-002 (pending Google), AIMIG-014 and
IMPORT-010 (deferred, decision B15).

"Demo" tests live in the reference demo of the delivery package
(`reference-demo/`), not in this repository.

## Tests per row (block B26)

Block B26 acceptance 1: every row above has at least one passing test. Each
reference below (`file` › test name) was checked against the code; the
suites ran green on 2026-11-19 (`DEVELOPMENT-STATUS.md`). **Open** names a
part of a criterion no test can prove yet, because it was never built; it is
a question in the register, not a hidden gap.

| Feature | Tests | Open |
|---|---|---|
| RES-001 | `apps/api/test/capacity/capacity.integration.test.ts` › only with reservation.overbook, a reason and an overridable code; audited | — |
| RES-002 | `apps/web/e2e/public-booking.e2e.ts` › a double click on confirm produces one reservation (acceptance 2) | — |
| RES-003 | `apps/api/test/reservations/reservations.integration.test.ts` › acc 5, 6, 7: a time onto a conflict, a party too large for the table, a closed day | — |
| RES-004 | `apps/api/test/reservations/reservations.integration.test.ts` › tregr: cancelling frees the table at once; cancelling again is a no-op with one audit record | — |
| RES-005 | `apps/api/test/reservations/reservations.integration.test.ts` › tregr: a no-show frees the table and records the fee per guest × party size; nothing is charged | — |
| RES-006 | `apps/api/test/reservations/reservations.integration.test.ts` › tregr "a finished visit frees the table": from the moment they left plus turn time; the planned stay stays | — |
| RES-007 | `apps/api/test/reservations/reservations.integration.test.ts` › checks out seated guests past their planned end plus the margin, once, with one audit event each; `apps/api/test/reservations/reservations.integration.test.ts` › across midnight: a late-service guest is checked out once, with one audit event (block B26; RES-007) | — |
| RES-008 | `apps/api/test/assignments/assignments.integration.test.ts` › a walk-in without a name is seated now at the best free table: final, source walkin, audited | — |
| RES-009 | `apps/api/test/waitlist/waitlist.integration.test.ts` › the offered table was taken meanwhile: seated at another table (moved) | — |
| RES-010 | `apps/api/test/reservations-api/reservation-api.tenant-isolation.test.ts` › another organisation's reservation is 404 on every route, and nothing changes; `apps/api/test/reservations-api/reservation-api.tenant-isolation.test.ts` › a location manager finds their location’s bookings; another location of the same organisation is 404 | — |
| RES-011 | `apps/api/test/reservations/reservations.integration.test.ts` › acc 11–15: a valid drag and resize; a resize into the next stay (turn time included) is refused; `apps/web/e2e/reservations.e2e.ts` › dragging in the time matrix respects capacity: onto a taken table refused, a shorter stay saved (block B26; RES-011) | the server re-checks every move (acc 11–15); the drag is proven in Chromium, Firefox and WebKit |
| RES-012 | `apps/web/e2e/reservations.e2e.ts` › the service view keeps an arrival after midnight inside the late service, marked +1 (acceptances 4 and 6) | — |
| RES-013 | `apps/api/test/reservations-api/public-booking.integration.test.ts` › exactly on the deadline the cancellation is free; one minute later 409 CANCEL_WINDOW_CLOSED (acceptance 4) | — |
| RES-014 | `apps/web/e2e/public-booking.e2e.ts` › a party above the online maximum sends a request without a table (acceptance 4) | — |
| CAP-001 | `apps/api/src/modules/constraints/capacity-rules.test.ts` › both channels share one limit: an online booking in its window and a counter booking are both refused | — |
| CAP-002 | `apps/api/src/modules/constraints/capacity-rules.test.ts` › four guests without a table fill Kamer; then four on K1 are refused (zone-cap); online and counter alike | — |
| CAP-003 | `apps/api/test/capacity/capacity.concurrency.test.ts` › one table, many writers: exactly one wins (acceptance 2) | — |
| CAP-004 | `apps/api/src/modules/constraints/capacity-rules.test.ts` › a table is never overbooked: the margin is not for seated bookings | — |
| CAP-005 | `apps/api/src/modules/constraints/capacity-rules.test.ts` › fixed slots anchored on the hour: 19:00, 19:05 and 19:10 share one quarter | — |
| CAP-006 | `apps/api/test/availability/availability.integration.test.ts` › every date from today to the horizon is bookable; before and after it are outside | — |
| CAP-007 | `apps/api/test/capacity/capacity.integration.test.ts` › only with reservation.overbook, a reason and an overridable code; audited | — |
| CAP-008 | `apps/api/src/modules/constraints/capacity-rules.test.ts` › four guests without a table fill Kamer; then four on K1 are refused (zone-cap); online and counter alike | — |
| SVC-001 to SVC-003 | `apps/api/src/modules/services/service-rules.test.ts` › one operational service 17:00–00:00; the channel windows are not a second service | — |
| SVC-004 | `apps/api/src/modules/services/service-rules.test.ts` › 1. a date exception beats the week policy, only on its channel | — |
| SVC-005 | `apps/api/src/modules/services/service-rules.test.ts` › 23:30 Saturday and 00:15 Sunday both have business date Saturday, in the same operational service | — |
| SVC-006 | `apps/api/src/modules/services/service-rules.test.ts` › existing arrivals keep their service | — |
| SVC-007 | `apps/api/src/modules/constraints/capacity-rules.test.ts` › turn time counts in the zone: within it refused, after it allowed | — |
| TABLE-001 to TABLE-003 | `apps/api/test/floor/floor.integration.test.ts` › an archived table leaves the lists and the floor model; it stays readable and can be restored | — |
| TABLE-004, TABLE-005 | `apps/api/test/assignments/assignments.integration.test.ts` › giving a booking without a table a table consumes no extra guest capacity | — |
| TABLE-006 | `apps/web/e2e/assignments.e2e.ts` › a walk-in in three clicks, seated straight away on the floor overview; the card opens it; `apps/web/e2e/floor-plan.e2e.ts` › the guest of the second sitting is moved: choose a time after the first half, drag, undo | — |
| TABLE-007 to TABLE-009 | `apps/api/test/constraints/constraints.integration.test.ts` › a reservation requiring a wheelchair place only gets accessible tables | — |
| GUEST-001 to GUEST-004 | `apps/api/test/guests/guests.integration.test.ts` › never matches on a name, and two existing profiles are never merged by matching (acceptance 1) | — |
| SET-001 to SET-007 | `apps/api/test/settings/settings.integration.test.ts` › the inherited lead time decides online bookings; staff bookings ignore it; `apps/api/test/settings/settings.integration.test.ts` › show offers: off, the page lists none and an online booking with an offer is refused; on, it books; `apps/api/test/settings/settings.integration.test.ts` › a paused offer and an offer outside its validity dates are refused, and leave the booking page; `apps/api/test/settings/settings.integration.test.ts` › the location’s name and phone are what the booking page shows; `apps/api/test/settings/settings.integration.test.ts` › the widget asks for a phone: without one the online booking is 422; switched off, it books; `apps/api/test/capacity/capacity.integration.test.ts` › hold length: a hold lasts the configured minutes; `apps/api/test/capacity/capacity.integration.test.ts` › arrival pacing: the slot length and the maximum decide which arrivals share a slot; `apps/api/test/capacity/capacity.integration.test.ts` › an arrival window replaces the slot: its maximum counts every arrival inside it; `apps/api/test/capacity/capacity.integration.test.ts` › turn time keeps the table after a stay, for stays booked after the change; the default and party-size stays set the planned length; `apps/api/test/capacity/capacity.integration.test.ts` › without a table up to seats plus the margin, only with the master switch on; a table never; `apps/api/test/reservations-api/public-booking.integration.test.ts` › the cancellation window follows the setting: 2 hours instead of 24 (block B26; SET-001); `apps/api/test/waitlist/waitlist.integration.test.ts` › the answer time follows the setting: 5 minutes instead of 15 (block B26; SET-001); `apps/api/test/notifications/notifications.integration.test.ts` › the threshold and the switch are settings that change what is planned (acceptance 3); `apps/api/test/notifications/notifications.integration.test.ts` › switched off, the waitlist offer is logged as turned off and no e-mail goes out (block B26; SET-005); `apps/api/test/notifications/notifications.integration.test.ts` › HQ’s text reaches the location; the location’s own text wins; revert gives HQ’s back, then the default; `apps/api/test/reservation-types/reservation-types.integration.test.ts` › with the question on the guest must choose one name; the colour never reaches the guest; `apps/api/test/experiences/experiences.integration.test.ts` › the master switch takes every offer away at once, and back (P18; DR-95 d); `apps/api/test/google/google.integration.test.ts` › refuses Google-tagged bookings server-side, keeps the plain link, and re-enabling restores; `apps/web/src/features/public-booking/public-booking.test.tsx` › the note and marketing questions follow the widget: shown and sent when on, absent and not sent when off (block B26; SET-003); `apps/web/src/features/public-booking/public-booking.test.tsx` › the look settings reach the page: accent colour, corners and heading font (block B26; SET-003) | **Deferred (DR-111 b, c, decided 2026-11-19):** the fuller-times hint and the tag catalogues’ colour, description and active switch are later features; the switch and the three fields are hidden until then; labels by design (phases, DR-73 b) and Google listing data are stored for display and for Google |
| REP-001 to REP-004 | `apps/api/test/reporting/reporting.integration.test.ts` › a cancelled reservation does not count toward occupancy (acceptance 1) | — |
| AUTH-001 to AUTH-010 | `apps/api/test/identity/auth.security.test.ts` › an unknown address and a wrong password give identical answers; `apps/api/test/identity/sessions.integration.test.ts` › works once, within 30 minutes, and revokes every session of the user | — |
| HQ-001 to HQ-005 | `apps/api/test/settings/settings.integration.test.ts` › an HQ change reaches every location that has no value of its own; an override wins; revert gives HQ back | — |
| IMPORT-001 to IMPORT-009 | `apps/api/test/imports/resolution.integration.test.ts` › acceptance 3: a dry run and the decisions on it change no domain row | — |
| AUDIT-001 to AUDIT-003 | `apps/api/test/audit/audit.integration.test.ts` › no UPDATE, DELETE or TRUNCATE on audit_event, even inside its own tenant | — |
| AIMIG-001 to AIMIG-004 | `apps/api/test/imports/imports.integration.test.ts` › an unknown field rejects the whole answer; nothing of it is stored; the mapping is manual | — |
| AIMIG-005 to AIMIG-007 | `packages/backend/src/imports/resolution.test.ts` › never joins on the name; rows without contact form no group; a shared phone joins nothing | — |
| AIMIG-008 to AIMIG-013 | `apps/api/test/imports/commit.integration.test.ts` › is 409 DUPLICATE_IMPORT unless confirmed; reservation numbers already imported are skipped | — |
| OPT-001 | `apps/api/src/modules/constraints/constraint-engine.test.ts` › over ${RUNS} generated situations: a seat is in the feasible set exactly when validation accepts it | — |
| OPT-002 to OPT-004 | `apps/api/test/optimizer/optimizer.integration.test.ts` › the same situation gives the same plan, with the same id (acceptance 1) | — |
| OPT-005 to OPT-008 | `apps/api/test/optimizer/optimizer.integration.test.ts` › proposes the free two-top for the party on a four-top; the reservation and its table stay as they were; `apps/api/test/optimizer/optimizer.integration.test.ts` › a locked table stays | — |
| OPT-009 to OPT-011 | `apps/api/test/optimizer/optimizer.integration.test.ts` › every score breaks down into weighted components (acceptance 3) | — |
| OPT-012 | `apps/api/test/constraints/constraints.integration.test.ts` › a block over the stay removes the table and every combination with it; `apps/api/test/reservations/reservations.integration.test.ts` › a block over a booked table moves nothing; a new booking on it is refused as blocked | **Deferred (DR-111 a, decided 2026-11-19):** marking the existing reservation as a conflict is a later feature; staff see the block on the floor plan |
| PRED-001 to PRED-005 | `apps/api/test/predictions/predictions.integration.test.ts` › a no-show prediction never changes a confirmed reservation or adds capacity (acceptance 4; DR-21) | — |
| SYS-001 to SYS-003 | `apps/api/test/notifications/notifications.integration.test.ts` › leaves the reservation confirmed, records the attempt, and fails after the last retry; the log shows it; `apps/api/test/messaging/messaging.concurrency.test.ts` › five deliveries of one report at once: applied once, four duplicates, one ledger entry | — |
| ONB-001 to ONB-008 | `apps/api/test/onboarding/trial-lifecycle.integration.test.ts` › read-only: staff read and export, every change is 403 TRIAL_READ_ONLY, the session’s own routes stay open; `apps/api/test/onboarding/trial-lifecycle.integration.test.ts` › read-only: the booking page says closed, holds and bookings are refused, a guest can still cancel | — |
| ADM-001 to ADM-003 | `apps/api/test/onboarding/registration.integration.test.ts` › only a platform_admin converts, after the password; it is version-checked and audited | — |
| RES-015 | `apps/web/e2e/reservation-types.e2e.ts` › a guest chooses a type; the team sees, counts, filters and changes it; `apps/api/test/notifications/notifications.integration.test.ts` › names the reservation type, never its colour (block B26; RES-015; decision B13) | — |
| RES-016 | `apps/web/src/features/reservations/invoice.test.tsx` › shows only for a remark, a file or invoice details, with a count only for files, naming what is there | — |
| RES-017 | `apps/api/test/files/attachments.integration.test.ts` › while the scanner is down the file stays in quarantine and the job retries; after the last attempt it is failed | — |
| RES-018 | `apps/api/test/notifications/notifications.integration.test.ts` › never carries invoice details (block B31; FEAT-006 acceptance 8); `apps/api/test/notifications/notifications.integration.test.ts` › no invoice is ever generated or sent: no invoice message exists (block B26; RES-018) | — |
| CAP-009 | `apps/api/test/capacity/capacity.concurrency.test.ts` › the last table for two holds: one hold wins, the other is refused (acceptance 7); `apps/api/test/capacity/capacity.integration.test.ts` › an expired hold no longer counts, and consuming it fails with HOLD_EXPIRED; the job records the release | — |
| HQ-006, HQ-007 | `apps/api/test/authorization/authorization.security.test.ts` › both locations of A; nothing of B; `apps/api/test/hq/hq.integration.test.ts` › an organisation administrator books at the other location; the audit marks it as HQ with that location | — |
| EXP-001 | `apps/api/test/experiences/experiences.concurrency.test.ts` › five guests at once for a daily cap of two on one date: exactly two get it | — |
| POS-001 | `apps/api/test/pos/pos-walkins.integration.test.ts` › a repeated delivery returns the first result and creates nothing more; `apps/api/src/modules/integrations/pos/pos-walkins.config.test.ts` › the POS code makes no outgoing call: no fetch, http client or socket | — |
| GGL-001 | `apps/api/test/google/google.integration.test.ts` › a booking through the link is source google, detail link, and proves the connection | criterion corrected to source detail `link` (DR-96) |
| EXT-001 to EXT-003 | `apps/api/test/external/external-data.integration.test.ts` › an unverified or unlinked link is never synchronised; imported data stays, shown as not synchronised | — |
| SYS-004 | `apps/web/src/lib/i18n/i18n.test.ts` › Dutch and English contain exactly the same keys; `apps/web/e2e/public-booking.e2e.ts` › a guest books in English: confirmation e-mail in English, manage link, free cancellation (acceptance 1, 6) | — |
| SYS-005 | `apps/api/test/messaging/messaging.integration.test.ts` › matches the provider’s report of a month, per location | — |
