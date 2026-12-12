# FEAT-025 — Handover specification

**Feature ID:** FEAT-025 — Gift cards and packages (Cadeaubonnen & arrangementen)
**Version:** 0.1 (requested 2026-12-10)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** — product owner 2026-12-10 (O1, O2 PAY., O3 set by the location, O5 answered; O4 VAT and O6 fee open, not blocking). 2026-12-12 (DR-174): image access for `giftcard.manage`, the shop terms, ADR 0020 accepted in principle; O4 answered for gift cards (no VAT at the sale), still open for packages; DR-174 (g): the restaurant bears the €0.29 PAY. cost; orders on each restaurant's own PAY. sales location (sub-merchant) to be confirmed with PAY. support; PAY. refund API next |
| Handover status | Handed over 2026-12-10 (product owner in chat: "Ja, begin fase 1") |
| Implementation status | P1 in progress (`feature/FEAT-025-gift-cards`): slice 1 (data, permissions, core API, tests) committed, not merged; integration suites not yet run; DR-168 resolved (code also stored encrypted); slice 2 (voucher e-mail, resend, PDF, public voucher API; DR-169) committed, not merged; slice 3 backend (package booking with a code, the gift card sweep: claims, expiry, reminder; DR-170 resolved, DR-142 kept: no gift card screens on a phone) committed, not merged; slice 3 staff screens (Gift cards list and totals, sell, redeem, card panel with corrections, Settings › Gift cards & packages, the reservation editor line) committed, not merged; slice 3 guest side (the code on the booking page, the public voucher page `/bon/<token>`) committed, not merged; DR-170 point 11 items committed, not merged: shared products and list tabs, voucher design, QR camera (DR-171 d–f), and item 12 gift card reports with the outstanding liability (DR-171 g; `GET …/reports/gift-cards` at location and organisation scope, a section in Reports and the HQ report). **P1 complete in code, not merged**. P2 (item 15) built against the simulated provider, committed, not merged, **not live** (ADR 0020 accepted in principle, DR-174 f): backend (DR-171 h) and screens (DR-171 i). DR-174 applied, committed, not merged: voucher images for `giftcard.manage` (routes `…/gift-card-images`), the generated shop terms with the location's own text (migration `20270101020000_gift_card_shop_terms`) in the shop, on the voucher page and in Settings, and the report's VAT note. DR-174 (h) applied, committed, not merged: head office's switch "locations may link a reservation type" on a shared package and each location's own type for it (migration `20270101040000_gift_card_shared_package_type`, routes `…/gift-card-products/:productId/reservation-type`), used where a package code is applied. The database suites RAN on 2026-12-12 (PostgreSQL 16 in Docker): they found that every gift card audit action broke the database's action check (renamed `giftcard.*` and similar, fixed) and five set-up mistakes in the shop and claims tests (fixed). Migration 22/22, tenant-isolation 129/129, security 247/247 (one timeout passed alone), concurrency 45/45, contract 70/70, integration 65 of 66 files with all gift card files green (84 tests) and main's 5 s timeouts under load passing on rerun; `attachments.storage` integration, e2e and `ci:local` NOT RUN (details in DEVELOPMENT-STATUS.md) |
| Register | DR-164 (scope, phasing and payments for P2) |
| Required ADR | P2 only: "Payments adapter" with PAY. as the first provider (lifts decision B19 for gift-card sales only) |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Gift card and package products (settings) | NEW | `gift_card_product`; Beheer › Cadeaubonnen & arrangementen |
| 2 | Issued cards with hashed code and public token | NEW | `gift_card` |
| 3 | Append-only ledger; balance derived | NEW | `gift_card_entry`; same principle as `ConsentEvent`, `benefit_redemption` |
| 4 | Selling at the counter (payment recorded, not taken) | NEW | B19 unchanged in P1 |
| 5 | Voucher e-mail and PDF | NEW (template) | fixed layout of FEAT-022; e-mail adapter and outbox EXISTING |
| 6 | Public voucher page `/bon/<token>` | NEW | public module next to `public-booking` |
| 7 | Redemption screen in Guestit Book | NEW | |
| 8 | Code field and package flow in the booking widget | MODIFIED | widget (SET-003, FEAT-021); public booking path EXISTING |
| 9 | Package claim on a reservation | NEW | `reservation_gift_card`; reservation write path UNCHANGED |
| 10 | Availability for package bookings | UNCHANGED | read through the existing availability service; FEAT-020 rules |
| 11 | Expiry job and reminder e-mail | NEW | pg-boss job in the worker |
| 12 | Gift card reports and outstanding liability | NEW | reporting module |
| 13 | Permissions `giftcard.*` | NEW | FEAT-015 overrides apply |
| 14 | Shared (organisation-wide) products | NEW | HQ inheritance as in `MULTI-TENANT-ARCHITECTURE.md`; DR-174 (h): a shared package may let each location link one of its own reservation types (`gift_card_product.locations_may_link_type`, `gift_card_product_location_type`) |
| 15 | Online shop with payment | NEW — **P2**, built against the simulated provider, **not live** (ADR 0020 accepted in principle 2026-12-12, DR-174 f; no real payment can be taken) | DR-164 (b) provider, ADR 0020 "Payments adapter"; backend DR-171 (h), screens DR-171 (i): `/shop/:slug`, the return page `/shop/:slug/order/:token` with the simulated test checkout, the staff shop switch and the refund; PAY. refunds through its refund API, a sales location per restaurant set by a Guestit Admin (console → Payments; `PAYNL_SERVICE_ID` as the default), the partner token `PAYNL_TOKEN_CODE` + `PAYNL_API_TOKEN`, `PAYNL_TEST_MODE` and the sandbox check `scripts/paynl-sandbox-check.mjs` built 2026-12-12 (DR-171 j; not yet run against PAY.); live sale needs PAY. to confirm orders on a sub-merchant's sales location with the partner token (DR-174 g; the restaurant bears the €0.29 per transaction), a passing sandbox check, the keys, the VAT on packages (O4) and the fee decision (O6), then `GIFT_CARD_SHOP_LIVE=true` |
| 16 | POS redemption | NEW — **P3**, blocked | FEAT-008 POS-facing API |
| 17 | Capacity, table assignment, offers, Booking Experiences | UNCHANGED | read only |

## 2. Order of work (P1)

1. Contracts and migrations (products, cards, entries, claim) with RLS and the
   append-only trigger.
2. Backend: sell, lookup, redeem, reverse, extend, cancel; expiry job;
   concurrency and tenant-isolation tests.
3. Voucher e-mail, PDF, public page.
4. Staff screens: settings, list, detail, sell, redeem; reservation editor line.
5. Widget code field and package flow.
6. Reports.
7. Screenshot sign-off (nl and en, desktop, tablet, 390 px phone).

## 3. Risks

- **Bearer codes**: brute force and leakage — mitigated by 16-character codes,
  HMAC storage, rate limits and no code in URLs or logs.
- **Money without payments**: P1 records "paid at the restaurant"; a sold card
  that was never paid is the restaurant's risk, shown in the audit.
- **Legal and VAT**: validity and VAT treatment need confirmation (O3, O4)
  before the first restaurant sells. Gift cards answered 2026-12-12 (DR-174 d:
  no VAT at the sale, VAT at redemption); packages still open.
