# FEAT-025 — Gift cards and packages (Cadeaubonnen & arrangementen)

Status: **requested** by the product owner on 2026-12-10 ("voeg cadeaubonnen en
arrangementen toe … iedere aanvulling moet een eigen feature zijn met uitleg");
**approved** the same day with the answers in the decision update below. Not
handed over, not implemented. Register: DR-164.

Origin: a feature comparison with Zenchef on 2026-12-10. Zenchef sells gift
cards and packages from a "Shop" module and shares gift cards across
locations; Guestit Book has neither. This feature adds them **as a module of
its own** next to reservations, without rebuilding anything that exists.

---

## v2.0 decision update (2026-12-10)

> **This section takes precedence** over anything below that differs from it.
> Answered by the product owner on 2026-12-10 (register DR-164).

| Open point | Answer (2026-12-10) |
|---|---|
| O1 menu name | **One menu item "Cadeaubonnen" with two tabs**: Cadeaubonnen and Arrangementen |
| O2 payment provider for P2 | **PAY.** — the P2 payments adapter is built for PAY. first (provider-neutral interface, one implementation) |
| O3 validity | **Set by the location** per product: a required field without a preset value (no system default of 24 months); the legal check of DR-09 still applies before the first sale |
| O4 VAT | **Gift cards answered 2026-12-12 (DR-174 d):** a gift card is a means of payment — no VAT at the sale (0 %), VAT falls on the normal revenue at redemption. **Packages still open:** a package for one specific menu may be a single-purpose voucher with VAT at the sale; the accountant confirms. Guestit computes no VAT |
| O5 packages without buying | **No** — a package is always bought first; booking without paying stays an offer (SET-004) |
| O6 Guestit fee on sales | **Open** — commercial decision; does not block building P1 |

---

## 1. What it is, in one paragraph (the explanation shown to restaurants)

A **gift card** (*cadeaubon*) is a prepaid value — for example € 50 — that a
guest buys for someone else and that is spent at the restaurant, in one visit
or several. A **package** (*arrangement*) is a prepaid, fixed experience — for
example "three-course dinner for two with wine pairing" — that is redeemed by
booking a table. Both are sold by the restaurant, carry a unique code, have a
validity period and are recorded in a ledger that shows what has been sold,
what has been spent and what is still outstanding. The restaurant earns the
money up front, the guest gets a reason to visit, and the reservation knows
the guest is coming with a voucher.

In-app explanation lines (Dutch first; locale keys, also English, German,
French per FEAT-019):

| Screen | Explanation line (nl) |
|---|---|
| Cadeaubonnen (list) | `Verkochte bonnen, wat er nog openstaat en wat er is ingewisseld.` |
| Beheer › Cadeaubonnen & arrangementen | `Wat je verkoopt: bedragen, arrangementen, geldigheid en ontwerp.` |
| Bon verkopen | `Verkoop een bon aan de balie. De gast krijgt hem per e-mail of geprint.` |
| Inwisselen | `Scan of typ de code. Je ziet direct het saldo en wat er te gebruiken is.` |
| Public voucher page | `Je cadeaubon van <restaurant>. Toon deze code bij je bezoek.` |

## 2. Phasing — why, and what each phase delivers

Online payment collection is deferred in V1 (decision B19, register DR-12;
enforced by `apps/api/src/modules/reservations/no-payment.test.ts`). Selling
online needs a payment provider, which needs its own decision and ADR. The
feature is therefore split so that the first phase is useful without one.

| Phase | Delivers | Needs |
|---|---|---|
| **P1 — Sell at the counter, redeem everywhere** | Products (amounts and packages), selling by staff with the payment taken at the restaurant's own till, voucher e-mail and PDF with QR, public voucher page, redemption in Guestit Book and through the booking widget, the ledger, expiry, reporting | Nothing new outside this repository |
| **P2 — Online shop** | A public shop page per location (and per organisation for shared cards), checkout through the restaurant's own payment provider, automatic issue on payment, refunds within the withdrawal period | Payment-provider decision (DR-164 b), a new ADR "Payments adapter", lifting B19 for this module only |
| **P3 — POS redemption** | Redeem a gift card or package at the Guestit Kassa, partial use against a bill | FEAT-008 POS-facing API (post-launch), the redemption record of FEAT-007 v1.1 |

## 3. Concepts and rules

### 3.1 Products (configuration, per location; optionally organisation-wide)

- **Gift card product**: name, fixed amounts (e.g. 25 / 50 / 75 / 100) and/or a
  free amount between a minimum and maximum; currency of the location;
  validity in months (required, chosen by the location; no preset — decision update O3); design (image from the
  existing file storage of FEAT-005 rules, colour, message field on/off).
- **Package product**: name, description (plain text, no HTML — THREAT-MODEL
  T13), price, number of guests it covers, what it includes (free text shown
  to staff and guest), optional link to a **reservation type** (FEAT-003) and
  a **menu** (`menus` module) so the booking is made with the right type, and
  optional weekdays/services when it can be redeemed (the same availability
  rules as FEAT-020 — never a second capacity engine).
- **Scope**: location (default) or organisation ("shared": valid in every
  location of the organisation — Zenchef's *gedeelde cadeaubonnen*). Shared
  products are created by HQ and follow `MULTI-TENANT-ARCHITECTURE.md`
  inheritance (HQ value, no copied values).
- Products are archived, never deleted, once a card has been issued.

### 3.2 Issued cards

- One **gift card** row per issued voucher: product snapshot (name, kind,
  package contents and guests frozen at issue — like the experience agreement
  of FEAT-007), initial value, currency, issue date, expiry date (in the
  location's business calendar, ADR 0016), buyer (name, e-mail), optional
  recipient name and message, scope, status (`active | used | expired |
  cancelled`).
- **Code**: 16 characters from an unambiguous alphabet (no 0/O, 1/I), shown
  as 4×4 groups, plus a QR of the public link. The code is a bearer secret:
  stored as an HMAC (keyed hash) for lookup plus the last 4 characters for
  display; never logged, never in audit details. The public link carries a
  separate random token (stored hashed), so the code itself never appears in
  a URL.
- **Balance** is never a column that is overwritten: it is the sum of the
  card's **ledger entries** (`issue`, `redeem`, `reverse`, `expire`,
  `adjust`, `cancel`). Entries are immutable; a correction is a new entry
  (same principle as `ConsentEvent` and `benefit_redemption`).
- A package is redeemed **as a whole** (one `redeem` entry for its value); a
  gift card can be redeemed **partly**, never below zero (enforced in the
  database: a check under a row lock on the card, like the redeemed-count
  floor of FEAT-007).

### 3.3 Selling (P1)

- Staff with `giftcard.sell` open *Bon verkopen*, choose product and amount,
  enter buyer e-mail and optional recipient/message, and confirm that the
  payment was taken ("Betaald via kassa / pin / contant / factuur" — a
  recorded label, **no money moves through Guestit**, B19 holds).
- The server issues the card in one transaction with its `issue` entry and
  enqueues the voucher e-mail in the same transaction (rule: notifications
  never undo; jobs enqueued in the same transaction).
- The voucher e-mail uses the fixed layout of FEAT-022 (no user HTML) with the
  design image, amount or package, code, QR, expiry and the restaurant's
  details; a PDF is generated for printing.

### 3.4 Redeeming

- **In Guestit Book** (*Inwisselen*): scan the QR or type the code → the card,
  its balance, expiry and package contents are shown; staff enter the amount
  used (gift card) or confirm the package; optionally link the redemption to
  today's reservation of that guest. Reversal within the same business day
  with a reason (`giftcard.redeem`); later corrections need `giftcard.adjust`.
- **Through the booking widget**: a field "Ik heb een cadeaubon of
  arrangement". For a **package**, the code is checked by the public booking
  path, the package's type, guests and availability constrain the offered
  times (via the existing availability service), and the reservation carries
  the package as a reserved claim; the package is redeemed when the visit is
  recorded as arrived/seated, and released if the booking is cancelled or a
  no-show (staff decide, as FEAT-007 O2). For a **gift card**, the code is
  only noted on the reservation ("Gast komt met een cadeaubon", the existing
  prototype text) and the balance is shown to staff; nothing is deducted
  before the visit.
- Code checks on public routes are rate-limited per IP and per location, and
  failed attempts are counted (brute-force protection; answers never reveal
  whether a code exists in another organisation — out of scope is 404).

### 3.5 Expiry and liability

- A daily job (pg-boss, business date of the location) writes an `expire`
  entry for the remaining balance after the expiry date. Before that, an
  optional reminder e-mail 30 days ahead (switch, default on).
- Staff with `giftcard.adjust` can extend a card (new expiry, audited).
- **Outstanding liability** (sold minus redeemed minus expired) is shown per
  location and per organisation, for the bookkeeper.

### 3.6 VAT (to be confirmed by an accountant — § 10 O4)

Under the EU voucher rules a value gift card usable for food (9 %) and drinks
(21 %) is normally a **multi-purpose voucher**: VAT is due at redemption, not
at sale. A package with fixed contents at known VAT rates can be a
**single-purpose voucher**: VAT is due at sale. Guestit records the voucher
kind and the VAT split of a package; it does not file VAT. The report shows
sales and redemptions so the bookkeeper can account for them.

*Product owner, 2026-12-12 (DR-174 d):* a gift card is a means of payment —
no VAT at the sale (0 %), VAT falls on the normal revenue when it is redeemed.
The report's note says so. Packages are not covered: VAT on packages stays
open under O4 until the accountant confirms.

## 4. Screens

| Where | What |
|---|---|
| Main navigation, new item **Cadeaubonnen** (permission `giftcard.read`) | List of issued cards: search by last 4 / buyer / recipient, filter by status and product; totals at the top: sold this month, redeemed, outstanding; buttons *Bon verkopen* and *Inwisselen* |
| Card detail panel | Product snapshot, balance, ledger entries with who and when, linked reservations, resend e-mail, download PDF, extend, cancel |
| **Beheer › Cadeaubonnen & arrangementen** (new settings section under *Gast & reservering*) | Products: gift card amounts, packages, validity, design, scope, reminder switch |
| Reservation editor | A line "Cadeaubon/arrangement" showing a noted code (gift card) or the reserved package, with *Inwisselen* |
| Booking widget | Optional field for a code; package booking flow |
| Public voucher page `/bon/<token>` | Design, amount or package, current balance, expiry, a "Reserveer" button to the widget |
| Reports (REP) | Gift cards: sold, redeemed, expired, outstanding, by product and month; packages booked |

Layout and style follow the staff app as in prototype v48 (FEAT-024); new
screens are designed in that style and signed off with screenshots, as block
B22c did for screens without a prototype.

## 5. Permissions (FEAT-015 overrides apply)

`giftcard.read`, `giftcard.sell`, `giftcard.redeem`, `giftcard.adjust`
(extend, cancel, correct — owner and manager by default), `giftcard.manage`
(products). Floor staff: read and redeem by default.

## 6. Data (new tables; reversible dbmate migrations; RLS on all)

`gift_card_product`, `gift_card` (with `code_hmac`, `code_last4`,
`public_token_hash`), `gift_card_entry` (append-only; trigger refuses UPDATE
and DELETE), `reservation_gift_card` (the claim of a package or a noted card on
a reservation). All carry `organisation_id` (and `location_id` unless shared).
Amounts in minor units (integer cents) with currency.

## 7. API (contracts first, `packages/contracts`)

Staff: products CRUD; `POST /gift-cards` (sell), `GET /gift-cards`,
`GET /gift-cards/{id}`, `POST /gift-cards/lookup` (code in the body, never the
path), `POST /gift-cards/{id}/redemptions`, `POST /gift-cards/{id}/reversals`,
`POST /gift-cards/{id}/extend`, `POST /gift-cards/{id}/cancel`. Public:
`GET /public/vouchers/{token}`, code check inside the public booking request.
Every mutation: authorized, `Idempotency-Key`, audited (no code, no buyer
contact in the audit), version-checked.

## 8. Acceptance criteria (P1)

1. A sold gift card has an `issue` entry, an e-mail job in the same
   transaction, and a balance equal to its value.
2. Two concurrent redemptions of the same card can never take the balance
   below zero (concurrency test).
3. A package is redeemed once; a second redemption is refused with a clear
   reason.
4. A package booking through the widget only offers times the normal
   availability check honours, with the package's reservation type.
5. Cancelling a package booking releases the claim; a no-show leaves the
   decision to staff.
6. The code never appears in logs, audit details, URLs or error responses
   (security test).
7. Expired cards get an `expire` entry on the first business day after the
   expiry date in the location's zone (time test across the DST change).
8. A shared card is redeemable in another location of the same organisation
   and is 404 in another organisation (tenant-isolation test).
9. Outstanding liability = issued − redeemed + reversed − expired − cancelled,
   per location and organisation (report test).
10. All visible texts come from the locale files (nl, en, de, fr).

## 9. What this feature does not do

No online payment in P1; no VAT filing; no loyalty points (a separate module);
no physical card printing service; no change to capacity rules, the table
assignment path or the existing offers (SET-004) and Booking Experiences
(FEAT-007), which it reads only.

## 10. Open points for the product owner

- **O1** Name in the app: *Cadeaubonnen* as one menu item for both, or two
  items (*Cadeaubonnen*, *Arrangementen*)? Proposed: one item, two tabs.
- **O2** P2 payment provider: Mollie, Pay.nl or Adyen (the prototype shows
  all three as "own provider")? Proposed: one adapter, Mollie first.
- **O3** Default validity: 24 months proposed; legal check on Dutch rules for
  voucher expiry (register DR-09 legal review).
- **O4** VAT treatment of value cards and packages: confirm with an
  accountant (§ 3.6). *Gift cards answered 2026-12-12 (DR-174 d): no VAT at
  the sale, VAT at redemption. Packages still open.*
- **O5** Should packages be bookable without buying first (pay at the
  restaurant)? That is an offer (SET-004), not a voucher — proposed: no.
- **O6** Guestit fee on gift card sales (Zenchef charges none on sales but
  bundles it in a paid plan)? Commercial decision.
