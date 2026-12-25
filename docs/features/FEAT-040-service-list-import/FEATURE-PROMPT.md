# FEAT-040: load printed service lists of many days

Asked by the product owner on 2026-12-23, after the reservations of two days were brought over from Zenchef by hand:

> At bookings I want an option: load reservations. Then a field for the provider, Zenchef in our case. I must be able to upload several days at once, for example 30 PDFs for the next 30 days. (translated)

Register entry: DR-200.

## v2.0 decision update (2026-12-23)

Specified after the v2.0 decision update; no v2.0 decision changes this feature. Its decisions are in the register under DR-200.

## Why a printed list

Zenchef has no export of reservations. It can print the service list of one day (Service, the menu, "Afdrukken lijst"), one PDF per day.

## Screen

Reservations, the upload button in the toolbar, `reservations/import`. Only with `import.execute`.

1. Choose the provider. Zenchef is the only one; "Another provider" points to the import in Settings.
2. Choose or drop up to 60 PDFs. Each file is its own import job; six are read side by side, because each waits for the worker (30 lists took about a minute). A refused file does not stop the others.
3. One row per day: reservations, guests, what needs attention, and a reservation type for the day, or one before and one from a time.
4. One button imports the ready days in order of date. Each day gets a new dry run just before its commit, so guests and tables of an earlier day are known.
5. A day with guests to decide on waits and shows the existing review. An imported day can be undone.
6. No reservation falls away in silence (DR-213). The screen names every reservation that is not loaded, with the reason, before and after loading. An undo names the reservations that stay because staff changed them since; the day then reads "partly undone", and loading it again never doubles those.

## Reading a list

`packages/backend/src/imports/zenchef-service-list.ts` reads the text positions of the PDF. There is no AI call: the list holds guest data, and the layout is fixed.

- Columns follow from the heading row; cells of several lines belong to the row whose time they are centred on; a remark at the top of a page belongs to the last row of the page before.
- The guests per arrival time and the day total must equal the totals printed on the list. If not, the whole list is refused (`IMPORT_SERVICE_LIST_TOTALS`). A list with another layout is refused as such (`IMPORT_SERVICE_LIST_LAYOUT`), and any other file too (`IMPORT_NOT_SERVICE_LIST`). All of this happens at upload, before anything is stored.
- The list has no reservation number. The id is a hash of the creation time, the name and the phone, so the same day printed again is skipped, not doubled.
- "Bevestigd" is confirmed. Another status is never guessed: the screen asks once for all days what the word means (load as confirmed, load as a request, or leave out) and nothing can be loaded before that answer.
- A phone number that cannot be read never drops the reservation (DR-213): the list has no e-mail address to fall back on, so what is printed goes into the note, and the screen counts them.
- A row of one guest over five or more tables closes tables. It is reported, not imported.
- A remark that may be about health is not copied; the note says to look it up in Zenchef.
- A reservation at several tables, or whose table is unknown or taken, is imported without a table; the note names the table.
- The stay is the usual stay, shortened so that it ends (turn time included) before the next booking at the same table.

## Data

Migration `20270112090000_import_type_choice.sql`: one nullable column, `import_job.type_choice_json`. No backfill.

## Verified

- `packages/backend/src/imports/zenchef-service-list.test.ts` and `apps/api/test/imports/zenchef-service-list.integration.test.ts` with a synthetic list (`fixtures/make-fixtures.mjs`); `apps/web/src/features/import/service-list-import.test.tsx` for the screen.
- In the browser on a local copy: 30 lists (28 synthetic, 2 real), 213 reservations, read in 61 s and imported in 112 s, no errors.
- Compared, counts only, with the separately checked converter on two real lists: 67 and 6 reservations, no differences. Real lists are never in the repository.

## Not in this version

- Changes and cancellations made in the other system after a day was imported.
- Other providers, and lists in another language than Dutch.
- One guest with two reservations made in the same minute, for two days: the second is taken for the first and skipped. Another id would double the lists that are already loaded.
- The reservation type "from a time" for arrivals after midnight: those get the type of the part before that time.
- A type's own fixed stay (ZC item 8) does not change the imported stay.
