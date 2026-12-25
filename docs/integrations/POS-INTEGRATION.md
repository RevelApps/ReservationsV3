# Guestit Book and Guestit POS: what exists and what is needed

For the POS team (Marko). State of branch `book-test`, 2026-12-25.
**Test branch only. Do not merge into `main` and do not deploy to production.** The parts go to `main` as their own pull requests.

Each part below says what it is:

- **Built**: in this branch, with tests.
- **Designed**: approved by the product owner, not built.
- **Wish**: asked for by the product owner on 2026-12-25; no register decision yet, so names and fields are a proposal.

## The goal

No double work. Guestit POS gets a **Book** tab that shows Book's own floor plan. The two floor plans stay separate: Book
shows which guest and which reservation type is where, the POS shows orders and bills. They share information, so staff
never enter the same thing twice.

Four rules hold for everything here:

1. Book never calls or writes to the POS (ADR 0015). The POS sends to Book or reads from Book.
2. One message per change. No constant table status, no polling of tables.
3. If Book cannot be reached, the POS keeps working. It sends the message again later.
4. Tables are matched by **name**: trimmed, upper and lower case the same. A name that occurs twice on one side is not linked.

## Overview

| What | Direction | State |
|---|---|---|
| Walk-in: guests sit down without a reservation | POS to Book | **Built**, tested with a simulated POS only |
| Floor plan drawing | file from the POS, saved in Book | **Built** (FEAT-041, DR-208) |
| Reservations and tables of a location | POS reads from Book | **Designed** (product owner, 2026-12-16) |
| Table opened, closed or paid | POS to Book | **Wish** |
| Tables linked, one bill | both | **Wish** |
| Book tab in the POS | screen | **Wish** |

## 1. Walk-ins (built)

`POST /api/integrations/pos/{connectionId}/events`

```json
{
  "eventId": "a unique id of the POS, at most 100 characters",
  "type": "walk_in",
  "occurredAt": "2026-12-25T18:05:00+01:00",
  "partySize": 4,
  "tableRef": "12"
}
```

- No login. The connection decides the restaurant. The request is signed with the secret of that connection:
  `X-Guestit-Timestamp` holds the Unix time in seconds, `X-Guestit-Signature` holds `v1=` and the hex HMAC-SHA256 of
  `<timestamp>.<raw body>`. A timestamp more than 5 minutes off is refused.
- The same `eventId` again gives the same answer, so sending again is safe.
- The answer is `200` with a `status`: `seated`, `unassigned` (table taken or unknown; staff give it a table), `refused` or
  `rejected`. Do not send those again. A `409` with `POS_EVENT_IN_PROGRESS` means: send the same event again shortly.
- An event older than 2 hours, or more than 5 minutes in the future, is rejected.
- Leave out names and phone numbers. Book drops them.

Code: `packages/contracts/src/integrations/pos.ts` and `apps/api/src/modules/integrations/pos/`.

## 2. Floor plan (built)

Book takes the drawing over from the answer of `GET administration/layout/2`, saved as a file: Settings, Tables & zones,
Floor plan. Book shows first which tables match by name. Seats, minimum, zone and online booking stay Book's own.

Book does not call that address itself, because it also releases the table locks of the caller's address. For drawings that
update by themselves we need another way. See question 5.

Code: `packages/contracts/src/floor/floor-plan.ts` and `apps/web/src/features/assignments/FloorPlanView.tsx`.

## 3. The POS reads reservations (designed, not built)

Approved on 2026-12-16: reading only, per location, with its own secret key, without a signed-in employee, without the
phone number. The full design is on a branch that is not on GitHub yet, and it gets its register number there; this is the short
version.

`GET /api/integrations/pos/{connectionId}/reservations?from=2026-12-25&to=2026-12-26`

```json
{
  "id": "0193d0a2-0000-7000-8000-000000000001",
  "version": 4,
  "startAt": "2026-12-25T18:30:00Z",
  "durationMinutes": 120,
  "partySize": 8,
  "guestName": "De Vries",
  "note": "Window table if possible",
  "bookingStatus": "confirmed",
  "visitStatus": "expected",
  "tables": [
    { "id": "0193d0a2-0000-7000-8000-00000000000b", "name": "63" },
    { "id": "0193d0a2-0000-7000-8000-00000000000c", "name": "65" }
  ]
}
```

- `bookingStatus`: `confirmed`, `request`, `cancelled`, `no_show`. `visitStatus`: `expected`, `arrived`, `seated`, `done`.
- `tables` holds **every** table of the party. Two tables together are one reservation.
- 2 days back, 14 days ahead. At most one call a minute.
- The answer is complete or it is an error. A reservation that is missing was moved out of the period or removed.
- `GET /api/integrations/pos/{connectionId}/tables` gives the tables with id, name, seats and zone.

**How soon can a reservation appear?** Online guests book at least 60 minutes ahead by default. Each restaurant can set this
from 0 minutes to 7 days. Staff have no minimum: they can add one for right now. So do not build a fixed hour into the POS.

## 4. Table opened, closed or paid (wish)

The same address and signature as the walk-in, with more types. Proposal:

| `type` | When | Fields | What Book does |
|---|---|---|---|
| `walk_in` | table opened, no reservation | as in part 1 | adds a walk-in (exists) |
| `table_opened` | table opened for a reservation | `eventId`, `occurredAt`, `tableRef`, `partySize`, `reservationId` | sets the guests to seated |
| `table_closed` | bill paid or table released | `eventId`, `occurredAt`, `tableRef` | sets the guests to done, table free |
| `table_moved` | bill moved to another table | `eventId`, `occurredAt`, `fromTableRef`, `tableRef` | moves the reservation too |

This goes further than reading only, so it needs a decision of the product owner first. It should run through the one
general reservations connector of the POS (Book, Zenchef, later more), not through something made only for Book.

## 5. Linked tables, one bill (wish)

The handheld already does what we want (`HandheldTableLinks`, `api/handheld/v1/tablelinks`): every table keeps its own
orders, and the bills become one at checkout. So a tablet menu on table 65 orders for table 65, also when 65 is linked to 63.

In Book, staff link tables for a reservation, before the guests arrive. The handheld links only tables with an open bill. So:

1. The POS reads the reservation and sees two tables in `tables`.
2. When both tables have an open bill, the POS links them by itself.
3. When staff link or unlink on the POS, Book hears it. Proposal: `tables_linked` and `tables_unlinked` with `tableRefs`.

What Book can do today: a reservation can hold several tables of one zone (a table combination, see DR-207). Linking and
unlinking on the floor plan is being sketched and is **not** in this branch.

## 6. Book tab in the POS (wish)

Our advice is to show Book's real screen in the tab, so there is one floor plan to maintain. To find out first:

- The POS runs from the address of the restaurant's own server, so Book is another site inside a frame. Safari on the iPad
  then probably keeps no sign-in cookie. We have not tested this. It may need a sign-in per device, without a cookie.
- Which name does Book write down for a change? On the POS the employee changes all the time, with a PIN.
- The POS does not see touches inside the frame and may lock itself. Book then has to report activity.

## Questions for Marko

1. Can the POS server send one message when a table is opened, closed, paid or moved? Where does that happen now?
2. When a table is opened, can the waiter choose the reservation, so `reservationId` comes along?
3. Can POS4 use the same table links as the handheld? The handheld addresses do not know the employee, and the POS needs that.
4. Can the POS link tables by itself once they have an open bill and belong to one reservation?
5. Is there a safe way to get the floor drawing, or to send it when it changes, without releasing table locks?
6. Are the table names unique within one restaurant, over all floors?
7. What happens to messages when the internet is down for longer than 2 hours? Walk-ins older than that are rejected now.

## Try it on your computer

Node.js 26.13.1 and Docker are needed. More in `README.md`, Development.

```bash
git fetch origin
git switch book-test
npm ci
cp .env.example .env
docker compose up -d
npm run db:up
npm run db:seed
npm run dev
```

Staff screens: `http://localhost:5173`. The seed shows the password of the demo user once. To try walk-ins, set in `.env`:

```bash
POS_WALKINS=on
POS_WALKINS_PROVIDER=simulated
```

The demo restaurant starts empty, so first add a zone and a few tables in Settings, Tables & zones. Then add a POS connection
in Settings, Integrations, POS and issue its secret. The secret is shown once, with the address that holds the connection id.
Send this event with the name of one of your tables (on Windows: in Git Bash). Port 3000 is the API itself, so the address has
no `/api` in front; through the website, and on a server, it does. These steps follow the code and its tests, but nobody has
run them by hand on this branch yet.

```bash
BODY='{"eventId":"test-1","type":"walk_in","occurredAt":"'$(date -u +%Y-%m-%dT%H:%M:%SZ)'","partySize":2,"tableRef":"12"}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$POS_SECRET" -hex | sed 's/^.* //')
curl -s "http://localhost:3000/integrations/pos/$POS_CONNECTION_ID/events" \
  -H 'content-type: application/json' -H "x-guestit-timestamp: $TS" -H "x-guestit-signature: v1=$SIG" -d "$BODY"
```

## What is in this branch

| Part | Branch | Known points |
|---|---|---|
| `main` of 2026-12-24 | `main` (3005477d) | |
| Tables together for a large party (DR-207) | `feature/B18-add-table` (4bacece6) | see 1 and 2 below |
| Load reservations from a file | `feature/B24-reserveringen-inladen` (0287374d) | see 3 and 4 below |
| Clearer Save while times load | `fix/B18-save-while-times-load` (c2dd426d) | |
| Swipe through dates in the widget | `feature/B37-swipe-dates` (b0a72f57) | |
| Drawn floor plan (FEAT-041, DR-208) | `feature/B10-floor-plan` | shown on tablet and computer; a phone keeps the tiles |

Known mistakes, not repaired yet:

1. After tables are put together, raising the number of guests or "Open all options" gives an error message.
2. A party that is too large cannot be saved on a time with a limit of its own (outside service hours, or outside the times
   of the reservation type).
3. Undoing a loaded file says it is undone, but reservations that were changed meanwhile stay. Loading the file again then
   makes them double.
4. Lines of a file with another status or an unreadable number are left out without a question.

When you run the tests, these are known on `main` too:

- The performance test "a year of KPIs" has a tight limit: 996 ms of 1000 ms on `main`, up to 1022 ms here.
- `no-jump.e2e.ts` leaves the demo user in French. Run it last, or `reports.e2e.ts` and `type-availability.e2e.ts` fail after it.
- When the database closes an idle connection, the API and the worker stop. A test run can therefore end with an error code
  while every test passed. Look at the number of tests, not only at the code.
