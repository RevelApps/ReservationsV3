# Pilot go-live branch: how it was merged

This branch is main (`a7b03b22`) with the feature branches for the pilot
customer's go-live merged into it, one `--no-ff` merge commit per branch, in
the order below. Merge this branch into main as a whole; do not merge the
feature branches one by one, or the conflicts below come back.

Rules used for every merge:

- Generated files are never merged by hand: `index.html`, `packages/contracts/openapi/openapi.json`,
  `packages/contracts/openapi/schema.d.ts` and `packages/backend/src/database/db.generated.ts`
  kept the branch's own version during the merges and are regenerated once, in
  the commit `chore(next4): regenerate generated files` (Kysely types from a
  migrated throwaway database, `npm run contracts:build`, the docs site from a
  clean `git archive` of the tree).
- Locale files (`apps/web/src/lib/i18n/locales/{nl,en,de,fr}.json`): a three-way
  merge on the JSON keys (base, ours, theirs). A key changed on one side takes
  that side; keys added on both sides are all kept. No key had different values
  on both sides.
- Code: resolved line by line, keeping both sides' behaviour and both sides' tests.

## Merges, in order

| # | Branch (tip) | Conflicts and resolution |
|---|---|---|
| 1 | feature/import-zenchef-complete (`5abae90c`) | None. It already contains `fix/import-ai-value-mapping-tolerant` (`877d5b71`). |
| 2 | feature/guestit-one-brand (`d6010626`) | None. |
| 3 | feature/guestit-one-shell (`eca2cb85`) | None. |
| 4 | feature/guestit-one-toolbar (`842c0b61`) | None. |
| 5 | feature/zc-welcome-text (`e27f454d`) | `index.html` only (generated). |
| 6 | feature/zc-option (`28286ecb`) | Locales: `option.*` next to the toolbar's `toolbar.*`, both kept. `index.html` (generated). |
| 7 | feature/zc-reminder-hours (`05e236a8`) | Locales: `reminder.*` changed (hours, `plannedSmsOnly`, `noneNeutral`) next to `toolbar.*` and `option.*`, all kept. `index.html` (generated). |
| 8 | feature/zc-waitlist-limits (`3390539d`) | `index.html` only (generated). |
| 9 | feature/zc-late-cancel (`8238fe47`) | 17 blocks in 12 files, all with both sides kept; see the list below. |
| 10 | feature/zc-type-price (`8755eeab`) | `storableWidgetDesign`; see below. Must come after zc-welcome-text. |
| 11 | feature/zc-required-fields (`52f4f5f2`) | `contracts/settings/settings.ts`: `WaitlistMaxParties` and `LateCancelFields` (ours) plus `RequiredFieldFields`, each with its own doc comment; `LocationSettings` and `UpdateLocationSettingsRequest` carry all three. Generated files. |
| 12 | feature/zc-slot-settings (`fb1050fc`) | `index.html` only (generated). |
| 13 | fix/type-editor-autosave (`d041d3c6`) | `index.html` only (generated). Must come before zc-type-duration, which contains it. |
| 14 | feature/zc-type-duration (`7e194ab0`) | `public-booking.service.ts`: imports only, both kept (`ReservationSettings`; `loadSettings`, `toStaySettings`, `stayRule`). |

| 15 | feature/zc-change-window-on-late (`ebec904f`) | Contains zc-late-cancel; merge after it. `contracts/settings/settings.ts` (3): `RequiredFieldFields` plus `ChangeHours`, each with its own doc comment; both settings objects carry `...RequiredFieldFields` and `changeHours`. `manage-change.integration.test.ts`: option's "a booking under option" block and the change-window blocks, all kept whole. Generated files. |
| 16 | fix/location-settings-zenchef (`5d8a21d5`) | 14 files, both sides kept: `public-booking.service.ts` imports (`refuseStaffType` plus `typeDurationOf`); `reservation-type-records.ts` (`typeDurationOf` plus the DR-191 (K) doc comment of `reservationTypeName`); `reservation-types.service.ts`, contracts `reservation-types.ts` (2), `ReservationTypesPanel.tsx` (5), `settings.test.tsx`: the type carries the period, `visibility` and `durationMinutes`, and a save checks `badPeriod` and autosave's rival-name rule; `service-records.ts`, `service-rules.ts`, contracts `service.ts`, `HoursPanel.tsx`: `onlineClosedTimes` plus `zoneIds` (the copy keeps autosave's settled copy); `ReservationsPage.tsx`: the print button next to the toolbar's search; `entry-staff.css`: `g1-shell.css`, then `print.css` last; `DATA-MODEL.md`: DR-191 (BG) plus the review consent kinds; `DECISION-REGISTER.md`: DR-179, DR-191, DR-194 in number order, no number used twice. Locales and generated files as above. |
| 17 | feature/zc-propose-time (`f350206d`) | 13 files, both sides kept: `capacity.service.ts` (`requestZones`, `notGuest` plus `otherZoneIfFull`); `reservations.service.ts` (`serviceZones` plus the accepted proposal's move rules); `reservation-records.ts` (2), `reservations.controller.ts`, contracts `reservation.ts`: `optionUntil`, `cancelledLate` and `proposal`; `ReservationEditor.tsx` (2), `ReservationList.tsx`: option actions plus the propose action, and `bookingLabel`, `OptionPill` and the proposal pill or badge; `ManagePage.tsx`: late-cancel's confirmation state plus the proposal's accept state; `manage.test.tsx`: one import block; `reservations.css`: the toolbar rules plus `.propmark`; `sender.ts`: the review withdrawal check plus `time_proposal`; `contracts.test.ts`: both ManageView tests; contracts `public-booking.ts`: `AcceptProposalRequest` plus late-cancel's `ManageCancelRequest` with `acceptLate`. Locales and generated files as above. |

### 9. zc-late-cancel

- `guest-records.ts`: the import's `importedBookings`/`importedNoShow`/`importedSource` and late-cancel's `lateCancellations` in the guest mapping.
- `reservation-records.ts` (2): `optionUntil` (option) and `cancelledLate`, in the record type and in the row mapping.
- `reservations.controller.ts`: the response carries both `optionUntil` and `cancelledLate`.
- `settings.service.ts`: the update writes both `waitlist_max_parties` and `late_cancel_online`.
- `commit.integration.test.ts`: late-cancel's legacy-merge rollback test kept; the import's timeout comment stays on the test that follows it.
- `ReservationEditor.tsx` (2), `ReservationList.tsx` (2): one labels import (`bookingLabel`, `optionUntilFor`) plus `OptionPill`; the status shows `bookingLabel(t, r)` followed by `<OptionPill r={r} />`.
- `labels.ts`, `labels.test.ts`: option's `optionUntilFor`/`optionExpired` and late-cancel's `bookingLabel`; both describe blocks.
- contracts `guest.ts` (imported fields plus `lateCancellations`), `reservation.ts` (`optionUntil` plus `cancelledLate`), `settings.ts` (3; `WaitlistMaxParties` plus `LateCancelFields`).

### 10. zc-type-price after zc-welcome-text

- `packages/contracts/src/widget/widget-design.ts`: one `storableWidgetDesign` that applies both filters: empty welcome entries are dropped, and the welcome key when none is left (item 10); a package without a price basis is stored without the key (item 9).
- `widget-design.test.ts`: both sides' tests kept. The base test "a chosen price basis of a later release (item 9) is the only thing dropped" stays removed, as zc-type-price removed it on purpose (`4e95cdd8`).
- `widget-design.integration.test.ts`: both pairs of tests kept whole, each rebuilt from its own side.

## Also needed on main

- **Notification send / reservation cancel deadlock** (commit `080a6994`, branch `fix/next4-sender-lock-order`):
  `packages/backend/src/notifications/sender.ts` (`NotificationSender.send`) and the regression test
  `apps/api/test/notifications/send-cancel-lock-order.integration.test.ts`.
  - The problem: a reservation writer (for example a staff cancel) locks the reservation and then drops its
    queued messages. The sender locked the message first and then inserted the manage-link token, whose foreign
    key needs the reservation. The opposite lock order deadlocked, and the cancel answered 500.
  - The fix: the sender now locks the reservation (`FOR KEY SHARE`) before the message.
  - Main `a7b03b22` has the same code, so it has this deadlock too. Take this commit into main together with this
    branch, or on its own.
