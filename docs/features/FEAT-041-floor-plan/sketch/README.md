# Clickable sketch of the finished floor plan (FEAT-041)

`floor-plan-sketch.html` shows how the floor plan has to work when it is finished. The product owner tried it on
2026-12-25. **It is a sketch, not part of the application:** one file, no server, no connection to Book. All guests,
tables and bookings are invented and nothing is saved. It is removed before this branch is merged.

The screen is in Dutch, like the product. The words you need are translated at the end.

## Open it

1. Open `floor-plan-sketch.html` on GitHub and choose **Download raw file** (GitHub shows only the source).
2. Open the downloaded file in Chrome, Edge or Safari. It needs no internet connection.

Or check out the branch and open the file from `docs/features/FEAT-041-floor-plan/sketch/`.

It is made for a tablet (landscape and portrait) and a larger screen. A phone keeps the tiles (DR-206). To try touch on a
computer, use the device mode of the browser.

The orange bar at the top belongs to the sketch: **Plattegrond** is the floor plan, **Editor** the editor, **Opnieuw**
starts again. In the sketch it is always 15:00.

## Built or sketch only

| Part | In the code of this branch | In the sketch |
|---|---|---|
| Tables where they stand in the room, with guest, time, next booking and colour band | yes | yes |
| Choose a time in quarters | yes | yes |
| Hold a guest and drag them to another table, with swap | yes | yes |
| Take the drawing over from a file of the till | yes | no |
| The question to confirm a move, beside the table | no, it is at the bottom of the screen | yes |
| Swipe between sections | no | yes |
| Arrivals panel that folds in | no | yes |
| Editor for the floor plan | no | yes |
| Make table combinations in the editor, with "bookable online" | no; combinations themselves exist in Settings | yes |

## How the floor plan works

![The floor plan with the arrivals panel](01-floor-plan.png)

- Every table stands where it stands in the room. The band has the colour of the reservation type and holds the name of
  the guest. The time under a table is the next booking. The round mark means the guests are at the table.
- **Move a guest:** hold a guest for a moment (0.35 s), then drag. Tables that fit light up; a table that does not fit
  says why (in use, or the smallest party it takes). Drop on a taken table to swap.
- **The question appears beside the table** where the guest was dropped, not in a corner of the screen.

![The question beside the table](04-question-at-table.png)

### Swipe between sections

A short swipe sideways opens the next section (here Restaurant and Terras). It may start on a table: short is a swipe,
holding picks up a guest. The room follows the finger and springs back when the swipe is too short. With a mouse, drag
the empty floor; with a trackpad, use two fingers. The names of the sections in the top bar do the same.

![Halfway through a swipe](02-swipe.png)

### Arrivals panel

- The list shows who is still to come: first the bookings without a table, then those with one. Drag a guest from the
  list to a table.
- The arrow folds the panel into a narrow strip that still says how many bookings have no table. The arrow stays in the
  same place, so a second tap opens it again.
- With the tablet upright, the open list lies over the room, so the tables keep their size.

![The panel folded in](03-panel-folded.png)

## How the editor works

![The editor](05-editor.png)

- Drag tables to their place. Add a table, a stool or an element (wall, bar, plant, text and so on). Tap one to change
  its number, seats, shape, size or direction. Tables may not overlap.
- Tables without a place are listed under **Nog geen plek**.
- **What you see is what you get:** the room, the panel and the size of the tables are the same in the editor and on the
  floor plan after saving.
- Undo, redo, preview, cancel and save are in the tool window, which can be moved and folded.
- Sections are added and renamed under **Verdieping**. Swiping is off in the editor, because there you drag tables.
- **Met kassa** in the orange bar shows the editor while the link with the till is on: the drawing then comes from the
  till and cannot be changed in Book. Combinations stay in Book.

### Table combinations

![Making a combination](06-combination.png)

1. Tap **Combinatie**, then the tables that may be used together: two or more, in one section.
2. Choose for how many guests, from and to. Book fills in a proposal.
3. **Online boekbaar** (bookable online) is on by default, as in Settings (`onlineBookable`). Off means only the team
   can use the combination.
4. Tap **Klaar**, then **Opslaan**. A combination in the list can be opened again to change or delete it.

On the floor plan, drag a party that is too large for one table to a table of a combination: all its tables light up and
the party gets all of them. Try Kuiper (7 guests) on table 10.

The fields are those of `Combination` in `packages/contracts/src/floor/floor.ts`, so this part needs no new table.

## Words on the screen

| Dutch | English |
|---|---|
| Plattegrond | Floor plan |
| Aankomsten | Arrivals |
| Zonder tafel / Met tafel | Without a table / With a table |
| Vrij / Bezet / Vanaf 5 | Free / In use / From 5 guests |
| Nee / Akkoord / Ruilen | No / Confirm / Swap |
| Gereedschap | Tools |
| Toevoegen: Tafel, Kruk, Element | Add: table, stool, element |
| Nog geen plek | No place yet |
| Combinatie / Combinaties | Combination / Combinations |
| Gasten van … tot … | Guests from … to … |
| Online boekbaar | Bookable online |
| Alleen voor je team | Only for your team |
| Verdieping | Section or floor |
| Voorbeeld | Preview |
| Annuleren / Klaar / Opslaan | Cancel / Done / Save |

## How far the sketch was checked

On 2026-12-25 it was clicked through automatically in five screen sizes (iPad Air landscape and portrait, iPad Air and
iPad mini with the bars of Safari, iMac), in the engines of Chrome and Safari, without errors. Swiping with a finger could
only be simulated in the engine of Chrome. There was no automatic check on a physical iPad.
