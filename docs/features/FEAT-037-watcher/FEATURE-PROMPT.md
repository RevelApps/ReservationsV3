# FEAT-037: the watcher (meekijker)

Asked by the product owner on 2026-12-21, after the table assignment test for the pilot customer:

> Dat is eigenlijk de reden dat ik nu al AI wil laten meedenken en volgen. Want wat jij nu doet is precies hetgeen wat ik hoop te krijgen van een AI systeem dat meekijkt in de widget en de reserveringen.

Register entry: DR-197.

## 1. What it is

A card at the top of **Inzichten** (Reports → Overview). It gives advice on the tables and their rules for the next 31 days, together with the numbers behind it.

It is **read only**. Book changes nothing; staff decide.

It is **not a language model yet**. Every piece of advice is computed by the booking engine itself, the same engine that gives the widget its times. That makes the advice exact and repeatable, and no data leaves Book.

FEAT-030 (the Claude connection) can later word the advice or answer questions about it. It would get only these aggregates: party sizes, times, table labels and counts. It would never get guest data.

## 2. The advice (first version)

| Kind | When | Advice |
|---|---|---|
| `minimum-blocks` | On a date in the period that has bookings, online, a party of *n* gets no time, or fewer times, **only** because of a minimum. The engine is asked twice: as set, and with every minimum lowered to *n*. The extra times in the second answer are the missing ones. | Name the free tables that are big enough and refuse *n* by their minimum. Show the online searches for *n* over the last 28 days (`availability_demand`). Advise lowering the minimum, or adding small tables that can be pushed together. |
| `combination-seats` | A combination takes more guests than its tables have seats together (found at the pilot customer: 401+402 at 12 for 2+4 seats). | Set the maximum to the seats. |
| `large-table-online` | A table of 20 seats or more is bookable online by a party of 4 or fewer. | Turn online off there, or raise the minimum. |

What came out on the pilot customer's profile, with a 70 % evening of 46 bookings: see § 5.

## 3. API

`GET /orgs/{orgId}/locations/{locationId}/reports/advice?from&to` needs `report.read`. The contract is `LocationAdvice` in `packages/contracts/src/reporting/advice.ts`.

- The rules live in `apps/api/src/modules/reporting/advice-rules.ts`. They are pure functions with unit tests.
- The service is `advice.service.ts`. It loads the availability input once for the period, then asks for party sizes 1 up to the online maximum (at most 20). It looks only at dates that have bookings.
- There is no migration and no new setting.

## 4. Not in this version

- Applying advice with one click.
- Advice that is learned from history. This version uses the counted demand only as context next to its advice.
- A "soft minimum": seat a party below the minimum online once no smaller table is free.
  - This is the product owner's preference for the pilot customer.
  - It is an engine change, so it gets its own decision.
- A notification when new advice appears.
- Wording the advice with Claude (FEAT-030).

## 5. Verified

- Unit tests cover the rules (`advice-rules.test.ts`).
- I ran it end to end on a throwaway database. It held the pilot customer's settings profile (no guest data) plus 46 online bookings on one Wednesday evening, filling about 70 % of the online seats. The results are in the hand-over message of the branch.
