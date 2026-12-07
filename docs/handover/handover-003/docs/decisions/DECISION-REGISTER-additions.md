# Decision register — additions and changes of 3 December 2026 (handover-003)

Apply these to `docs/decisions/DECISION-REGISTER.md` and, where a decision changes, to `GUESTIT-IMPLEMENTATION-MASTER.md`.

## Decisions taken by the product owner

| ID | Decision | Replaces / affects |
|---|---|---|
| CHG-001 | Product name is **Guestit Book** (wordmark "guestit. book"). Technical keys, routes and table names keep `reservations`. | Product overview; user-visible names only |
| CHG-002 | **Four languages**: Dutch, English, German, French; **the guest chooses** the language. | B18, T15, T17; block B16; FEAT-019 |
| CHG-003 | Public booking domain is **`book.guestit.nl`**. | DR-05, block B37, FEAT-009 (was `reserve.guestit.com`) |
| CHG-004 | **Reserve with Google: start with level 1** (the reservation link). After that is live, apply to Google for the integration; phases 2–3 of FEAT-009 follow Google's approval. | B17, FEAT-009, DR-05 |
| CHG-005 | **Messages stays in the phone version**; phone scope is Today, Bookings, Messages, Reports. | FEAT-017 |
| CHG-006 | On tablets the workspace shows the **desktop layout** by default. | FEAT-018 |

## New open items

| ID | Question | Needed for |
|---|---|---|
| DR-NEW-1 | Native-speaker review of the German and French texts — who and when? | FEAT-019 release |
| DR-NEW-2 | May a per-person override grant "change/cancel bookings" to Floor Staff (decision B3 forbids it for the role)? | FEAT-015 |
| DR-NEW-3 | Bottom reserve for the iPhone Safari toolbar: measure on devices; keep, change or remove. | FEAT-017 |
| DR-NEW-4 | Image library for the widget editor (shared stock of the restaurant's photos)? | later; not in this handover |
| DR-NEW-5 | Should occasion, offers and Booking Experiences appear as steps in the new widget design? | later; not in this handover |
| DR-NEW-6 | How long can a zone removal be undone? | FEAT-013 |
