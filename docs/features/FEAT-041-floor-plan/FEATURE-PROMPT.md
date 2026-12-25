# FEAT-041: drawn floor plan

Asked by the product owner on 2026-12-24, with a recording of the floor plan in Quandoo (translated):

> Many of our customers were very happy with the floor plan of Quandoo. They could have two bookings on one table that
> day, at 15:00 and at 17:00. To move the one of 17:00 they set the time past 16:00, clicked and held it, and could
> move it to another table. For that we need a real floor plan. You may be able to take it over from our till. In the
> end the floor plan of the till is also the floor plan of the reservation system.

A clickable sketch with invented guests was approved the same day ("The band shows neatly which arrangement was
chosen. That is perfect"), followed by "Begin met bouwen" (start building).

Register entry: DR-208 (`docs/decisions/DECISION-REGISTER.md`).

## v2.0 decision update (2026-12-24)

Specified after the v2.0 decision update; no v2.0 decision changes this feature. Its decisions are in the register under DR-208.

## What it does

1. **Tables** gets a second view, Floor plan, beside the tiles, on a tablet and a larger screen. A phone keeps its
   tiles (DR-206).
2. The plan shows each table where it stands in the room, with walls, plants, bar and texts around it.
3. A row of times (now, and every quarter of the services) sets the moment the plan shows.
4. Hold a guest and drag them to another table. This is the existing move of `useTableMove` with its rules, question,
   swap and Undo; the plan adds no rules of its own.
5. A band on the table shows the colour of the reservation type (`bookingColour`).
6. Tables without a place on the drawing are listed beside it, so no booking is out of sight.

The table numbers and the layout are the till's; **the design is Book's own** (product owner, 2026-12-24): here the
team wants to see which arrangement is where, and the floor plan of the till shows other things. Book shares data with
the till, not drawing code, and does not change when the till changes its look.

A location without a drawing sees no switch and keeps the tiles.

## The drawing comes from the till

Book does not draw yet and has no editor; a simple one is still to be built (see below). Whoever may change the settings chooses a file with the till's layout
(the answer of its `GET administration/layout/2`). Book then shows an overview: which tables link, which stay out and
why, and which tables of Book get no place. Only after that can the drawing be saved.

- A table links by name, and only when that name occurs exactly once in the till and once in Book. Capitals and outer
  spaces do not count. Nothing is guessed, and no table is ever created.
- Seats, minimum, zone and online booking stay as they are in Book.
- Saving replaces the whole drawing. The overview has a fingerprint: if a table was renamed or a colleague saved
  another drawing in the meantime, saving answers `409 FLOOR_PLAN_CHANGED` and the overview is shown again.
- A photo as the floor is not taken over; the overview says so.

**Book never calls the till for this.** `GET administration/layout/2` also releases every table lock of the caller's
IP address. A call from a venue during service could open a table that somebody is working on. Guestit makes the file,
outside opening hours. The screen must not tell a venue to open that address. A live link is a separate decision.

## Reading the till's format

| Field | Meaning |
|---|---|
| Board | 1410 × 950 units, from the top left |
| `IdOperationType` 3 | deleted, for a floor as well as an object |
| `InteriorShapeType` 0 with `Shape` 1–6 | a table; walls (21, 22) also have `InteriorShapeType` 0 |
| `Shape` of a table | 1 square, 2 round, 3 and 5 lying, 4 and 6 standing rectangle |
| `PositionLeft + Width / 2` | the middle of the table |
| `Width`, `Height` of a table | also its scale: 100 is the normal size for its shape and seats; 0 counts as 100 |
| `IdRotationSide` | quarter turns, counted from 30 |
| `Shape` 23 | the hidden carrier of counter sales: never shown |
| `TableName` | a text only for shapes 11, 40, 41 and 42; elsewhere an internal name |

## Contract

| Route | Permission | |
|---|---|---|
| `GET /orgs/:o/locations/:l/floor-plan` | `reservation.read` | the drawing; no plans = no drawing |
| `POST /orgs/:o/locations/:l/floor-plan/import/preview` | `settings.modify` | the overview; writes nothing |
| `PUT /orgs/:o/locations/:l/floor-plan` | `settings.modify` | replaces the drawing; audited as `floor.plan_replaced` |

Limits: 30 plans and 500 objects per location. The browser sends only the fields above, so a full drawing stays under
the api's 100 kB.

Migration: `20270114090000_floor_plan.sql` (three new tables, nothing else changes).

## Which booking a table shows (DR-208, an exception to DR-206)

The tiles show whoever has the table at the chosen time. On the plan the **next** booking takes that place when it
starts within the hour **and** its start is nearer than the start of the party that is there. The party that is still
there stays named, with the time they leave. "Now" never does this.

With 15:00 and 17:00 on one table: up to and including 16:00 the plan shows 15:00, from 16:15 it shows 17:00.

The rule is `planState` in `apps/web/src/features/assignments/plan-state.ts`. The one-hour limit is an interpretation
of the product owner's example, **not yet confirmed**.

## DR-208, text for the register

> DECIDED (product owner, 2026-12-24), point e to confirm | **Tables can show a drawn floor plan, taken over
> from the till.** (a) This replaces the part of DR-71 c that says tables have no positions; this version has no layout
> editor in Book (see h). (b) In this version the till's drawing is the source. It is taken over from a file, by whoever has
> `settings.modify`, after an overview of what links; by name, once on both sides, never creating a table and never
> changing seats, minimum, zone or online booking. (c) The colour of the reservation type is a band on the table, not
> the whole table. (d) Moving is the existing move, with its rules and Undo. (e) *Exception to DR-206, plan only:* the
> next booking is shown in place of the party that is there when it starts within the hour and is nearer than the
> start of that party. The reason: on the plan a person chooses a time to pick a booking up, so with 15:00 and 17:00
> on one table any quarter after 16:00 must give the guest of 17:00. The tiles answer "who is there" and stay as they
> are. (f) The table numbers and layout are the till's, the design of the plan is Book's own: only data is shared. (g) Book never calls the till's layout route: that call releases the table locks of the caller. Guestit makes
> the file outside opening hours. A phone keeps the tiles. (h) Product owner, 2026-12-25: Book must also run without a
> till, so Book gets a simple floor plan editor (DR-214 is kept for it; not built yet). While the
> POS link is on, the table positions come from the till and are not changed in Book.

## Still to be built before this is finished

The product owner decided these on 2026-12-25, trying a clickable sketch: `docs/features/FEAT-041-floor-plan/sketch/README.md`.
**This branch is not merged before they are ready and tested on the latest `main`.**

- **A simple editor in Book**, because Book must also run without a till. The three tables of this feature already hold
  what an editor needs; it still needs a route to save a drawing made in Book, and per location where the drawing comes
  from. What the editor shows is what the floor plan shows after saving.
- **Table combinations in the editor**, with the number of guests and `onlineBookable`, on by default as in Settings.
- **An arrivals panel** beside the floor plan that is always there and folds in.
- **Swiping between sections.**
- **The question to confirm a move beside the table** where the guest was dropped, not at the bottom of the screen.

## Not in this version

- A live link with the till. While it is on, the table positions come from the till and are not changed in Book. The
  table numbers then follow the till, and linking goes by the till's own table id, so a renamed table stays linked.
- The photo a venue uses as the floor.
- The plan on a phone.

## Status

- [x] Storage, taking over with an overview, permissions, tenant isolation
- [x] The rule for what a table shows, the quarters, reading the file in the browser
- [x] The screen and its texts in four languages; end to end on a laptop and a tablet (`e2e/floor-plan.e2e.ts`)
- [x] OpenAPI document, register row and feature matrix
- [x] Merged with `main` 9a2d74e3, which holds `feature/B18-add-table`
- [ ] The parts under "Still to be built before this is finished"
- [ ] Buttons in `floor-plan.css` with `display: grid` changed to flex: on iPadOS 18 their content can disappear
- [ ] Explained or repaired: `settings.migration.test.ts` over its limit, `staff-access.e2e.ts:93`; `no-jump.e2e.ts` run
- [ ] Merged with the latest `main`, #99 included, then the full suites
- [ ] Tried on a physical iPad
- [ ] The sketch folder removed
- [ ] Confirmed by the product owner: point e, and whether a free table shows the name of who comes next
