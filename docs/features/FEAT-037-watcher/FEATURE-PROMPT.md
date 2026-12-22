# FEAT-037: the watcher (meekijker)

Asked by the product owner on 2026-12-21, after the table assignment test for the pilot customer:

> That is really the reason I want AI to think along and follow now already. Because what you are doing now is exactly what I hope to get from an AI system that watches the widget and the reservations. (translated)

Register entry: DR-197.

## v2.0 decision update (2026-12-22)

Specified after the v2.0 decision update; no v2.0 decision changes this feature. Its decisions are in the register under DR-197.

## 1. What it is

A card at the top of **Inzichten** (Reports → Overview). It gives advice on the tables and their rules for the next 31 days, together with the numbers behind it.

Book changes nothing by itself. Staff decide, and can carry a piece of advice out with one click after confirming it (part 2).

The advice itself is **not a language model**. Every piece of advice is computed by the booking engine itself, the same engine that gives the widget its times. That makes the advice exact and repeatable, and no data leaves Book.

Claude can word it (part 4). It gets only these aggregates: party sizes, times, table labels and counts. It never gets guest data.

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

## 4. One click (part 2)

Every item carries `changes`. Each change names a table or combination, a field (`minParty`, `seats` or `onlineBookable`), the value the advice saw, and the advised value.

Staff with `settings.modify` see **Advies toepassen**. The flow:
1. That button lists the changes.
2. **Bevestigen** applies them through the ordinary floor routes (`PUT /tables/:id`, `PUT /table-combinations/:id`), with their own permission and version check.
3. If any value is no longer what the advice saw, the screen writes nothing and says so.

`report.read` alone never changes anything.

## 5. Signals from what happened (part 3)

Each signal uses counts only. Below its threshold the watcher says nothing. The thresholds are set in one place (`SIGNALS` in `advice-rules.ts`).

| Kind | Period | Threshold |
|---|---|---|
| `searches-without-time` | 28 days | at least 5 searches of one party size that found no time that whole day, unless the minimum advice already covers that size |
| `idle-tables` | 28 days | live online tables that no booking used, directly or in a combination, while the location had at least 20 bookings |
| `no-shows` | 90 days | a weekday with at least 20 settled bookings and 8 % or more no-shows |

Before go-live the location has little history, so these signals stay quiet at first. That is intended.

## 6. Claude words it (part 4)

`GET …/reports/advice/summary?from&to&locale` (`report.read`) returns `{available, text}`. The card shows the text above the advice with the note that Claude summarised it. When `available` is false the card shows the computed advice only.

**When it is on:** only when `AI_ADVICE_ENABLED=true` and `ANTHROPIC_API_KEY` is set. In production it also needs one of two things:
- `AI_PROVIDER_VERIFIED=true`, once DR-23 is verified;
- `AI_ADVICE_TRIAL=true`, the internal trial.

The trial was the product owner's decision on 21 Dec 2026: "Switch it on for this internal test. We use it only to see whether it is worth it, and then apply for the official arrangements" (translated).

The watcher does not use `AI_PROVIDER`, so the trial never opens the AI import, which keeps its own DR-23 gate. Any configuration problem means off; it never stops the server.

**What is sent:** only `adviceFacts`: kinds, party sizes, dates, first and last time, table labels and counts. No ids, no guest data. A test pins the keys.

**What Claude does:** it words and orders the facts, in the user's language, in at most 120 words. It adds no numbers and triggers nothing. A refusal, a cut-off answer or an unreadable answer gives no summary.

**Cost:** each summary is kept for six hours per location and set of facts, so loading the page does not call the model each time. The call uses effort low, a 30-second timeout and one retry.

## 7. Not in this version

- Learning from history beyond the signals above.
- A notification when new advice appears.
- The funnel measurement of the AI Revenue Manager brief, phase 1: widget opened, searched, offered, booked.

## 8. Verified

- Unit tests cover the rules (`advice-rules.test.ts`).
- I ran it end to end on a throwaway database. It held the pilot customer's settings profile (no guest data) plus 46 online bookings on one Wednesday evening, filling about 70 % of the online seats. The results are in the hand-over message of the branch.
