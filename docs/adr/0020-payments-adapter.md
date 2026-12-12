# 0020 — Payments adapter for gift card sales (FEAT-025 P2)

- **Status:** Accepted (in principle, product owner 2026-12-12, register DR-174 f). The shop stays off in
  production until the open items of DR-174 (g) are settled — whether the partner API token may create
  orders on each restaurant's own sales location (sub-merchant, SL code; to be confirmed with PAY. support)
  and any Guestit fee (O6); the restaurant bears the €0.29 per transaction — and
  `GIFT_CARD_SHOP_LIVE=true` is set
- **Date:** 2026-12-11 (proposed), 2026-12-12 (accepted)
- **Owner:** product owner
- **Affects:** FEAT-025 P2 (online shop); modules `gift-cards`, new `payments` and `gift-card-shop`; jobs `gift_card_order.sweep` and `gift_card_order.settle`; decision B19

## Context
Decision B19 keeps real online payments out of V1: the system is deposit-ready
in its data model, but no money moves through Guestit. FEAT-025 P2 asks for an
online shop where guests buy a gift card or package and receive it at once
(DR-164: payments through PAY.). The product owner asked on 2026-12-11 to build
P2 now (DR-171 b), against a simulated provider, so that only a real merchant
account and keys remain.

PAY. (connect.pay.nl), as read on developer.pay.nl on 2026-12-11:

- `POST https://connect.pay.nl/v1/orders` creates an order. HTTP Basic
  authentication with the sales location id (`SL-…`) and its secret (or an
  `AT-…` token code and API token). Body: `serviceId`, `amount {value (cents),
  currency}`, `description` (at most 32 characters), `reference`, `returnUrl`,
  `exchangeUrl`, optional `expire`. Answer: `id`, `orderId`, `status {code,
  action}`, `links.redirect` (the checkout page) and `links.status`.
- `GET https://connect.pay.nl/v1/orders/{id}/status` reads the status.
- PAY. calls the `exchangeUrl` when the status changes. The public
  documentation does not describe how that call is signed. Historically PAY.
  stops retrying when the answer body starts with `TRUE`.
- A refund endpoint for these orders is not described in a way we could rely
  on. *Superseded 2026-12-12 (DR-171 j):* PAY. documents Transaction:Refund,
  see "PAY. refunds, sales locations and test mode" below.

## Decision
Decision B19 is lifted **for the sale of gift cards and packages only**, behind an
adapter and a production switch:

1. **A `PaymentProvider` port** (`createCheckout`, `status`, `refund`) in a new
   `payments` module, one adapter per provider: `simulated` (development, tests
   and demonstrations; never takes money) and `paynl` (PAY.'s order API over
   `fetch`; no new dependency). Only the `payments` and `gift-card-shop`
   modules may hold payment code; the decision B19 test scans every other module.
2. **The server decides.** An order is a row (`gift_card_order`) created with
   the amount the server computes from the product; the browser never sends a
   price. The card is issued only when the provider reports the order paid —
   through the one issue path of the gift card module, in one transaction with
   the `issue` ledger entry, the `gift_card.sell` audit row (system actor,
   payment label `online`), the voucher e-mail job and the order's change to
   `issued`, under a row lock on the order (exactly once).
3. **A callback is a hint, never proof.** The exchange endpoint reads only an
   order id, looks the order up, asks the provider for the status with the id
   we stored, and only then acts; it answers `TRUE|received` in every case (no
   existence leak). The return page settles an unfinished order the same way.
   A sweep (`gift_card_order.sweep`, every five minutes) queues a settle job
   (`gift_card_order.settle`, run by the api, which holds the provider) for
   every unfinished order older than two minutes; an unpaid order expires an
   hour after it was placed, plus 15 minutes of grace. A later "paid" from the
   provider still issues the card (the provider is the source of truth for the
   money).
4. **Off until accepted.** Guests can buy only when every switch is on: this
   ADR accepted, `PAYMENTS_PROVIDER=paynl` with `PAYNL_TOKEN_CODE` and
   `PAYNL_API_TOKEN` and a sales location for the location (its own, or the
   default `PAYNL_SERVICE_ID`; DR-171 j), `PAYNL_TEST_MODE` not `true`,
   `GIFT_CARD_SHOP_LIVE=true` (production), the location's own
   shop switch (`gift_card_shop.enabled`), the gift card code key and
   `ENCRYPTION_KEY`, and a restaurant that takes online sales. The simulated
   provider is refused when `NODE_ENV=production` (by the configuration and by
   the adapter itself).
5. **Refunds** within the withdrawal period of 14 days are started by staff
   (`giftcard.adjust`) on an unused, active card of a paid order of their own
   location. The provider's refund is asked while the card and the order are
   locked; on success the card is cancelled through the existing cancel ledger
   path and the order set `refunded`, in the same transaction. *Until
   2026-12-12 the PAY. adapter answered "not available"; since DR-171 j it
   calls PAY.'s refund API (below).* `GIFT_CARD_REFUND_UNAVAILABLE` remains for
   an order that cannot be refunded through the API (the order was paid
   through another provider than the configured one, or no PAY. `orderId` was
   stored): refund in the PAY. admin, then cancel the card. With no provider
   configured at all the answer stays `503 PAYMENTS_UNAVAILABLE`.
6. **Card data never touches Guestit**: the guest pays on the provider's page.
   No card number, IBAN or provider token is stored; only the provider's order
   ids, the amount, the status and timestamps. The return-page token is
   stored as a SHA-256 hash and sealed under `ENCRYPTION_KEY` (so a repeated
   request with the same Idempotency-Key answers the same token without the
   token resting in the idempotency store).

**Confirmed against PAY.’s sandbox on 2026-12-12** (`scripts/paynl-sandbox-check.mjs`, sales location `SL-2750-4193` in test mode, the partner API token, the product owner paying in the sandbox screen): Order:Create with `integration.test` answered an order id and a checkout link; the status mapped open → paid when the sandbox payment was set to Paid; the refund call with the stored `orderId` answered success and €1.00 refunded. Still not confirmed: the codes marked "by reading" below other than 20 and 100, and orders on a sub-merchant’s sales location.

**PAY. status mapping** (by `action`, then by `code`). Confirmed in PAY.'s list
of statuses: 20, 50 and 90 `PENDING` → open; 100 `PAID` → paid; -80 `EXPIRED`
→ expired; -90 `CANCEL` → cancelled; -63 `DENIED` and -60 `FAILURE` → failed.
Mapped by reading, **not confirmed against a live order**: 85 `VERIFY` and 95
`AUTHORIZE` → open (no money captured yet); -81/-82 `REFUND`, -71
`CHARGEBACK` → failed for an order that was never issued. Anything unknown
stays open: it neither issues nor closes an order, and the order's own expiry
ends it.

### PAY. refunds, sales locations and test mode (2026-12-12, DR-171 j)
Read on developer.pay.nl on 2026-12-12; the product owner's PAY. account is a
partner (alliance) account, each restaurant a sub-merchant with its own sales
location (DR-174 g).

- **Authentication** is the platform's partner API token for every call: the
  token code `PAYNL_TOKEN_CODE` (`AT-…`) as Basic user and `PAYNL_API_TOKEN` as
  password. PAY. lists the AT code and token for "transaction operations"; its
  Order:Create description says `serviceId` is "required when authenticating
  with Merchant API Tokens (AT-code + Token)". The sales location secret
  (`PAYNL_SECRET`) is no longer used.
- **A sales location per restaurant:** `gift_card_shop.paynl_service_id`
  (`SL-1234-5678`, migration `20270101030000_gift_card_shop_paynl_service`).
  Order:Create sends the location's own code as `serviceId`, else the
  platform's default `PAYNL_SERVICE_ID`; a location with neither cannot open
  its shop. The code decides where guests' money goes, so only a Guestit Admin
  sets it (`PUT /admin/locations/{locationId}/payment-settings`,
  `trial.convert` on a platform role, step-up, version-checked, audited); the
  restaurant sees it read-only (threat T29).
- **Not confirmed with PAY.:** whether the partner token may create orders on a
  sub-merchant's sales location. **Fallback if it may not:** a token per
  restaurant, which would need encrypted secret storage per location (sealed
  under a key of its own, never answered, rotation and audit) — not built.
  Until PAY. confirms, the default `PAYNL_SERVICE_ID` path is the one known to
  work for the platform's own sales location.
- **Refund:** `PATCH https://rest.pay.nl/v2/transactions/{transactionId}/refund`,
  body `amount {value (cents), currency}` and `description`; PAY. says "You can
  use the EX code or the order ID". The adapter sends the `orderId` from
  Order:Create, already stored as `provider_payment_id` (no migration needed);
  without it the answer is `not_available`. 2xx → refunded (PAY.'s
  `amountRefunded` is recorded in the audit row when given); `PAY-3000`
  ("Refund too fast") or 429 → `409 GIFT_CARD_REFUND_RETRY_LATER`, nothing
  changed; another 4xx → `502 GIFT_CARD_REFUND_FAILED` with only the `PAY-…`
  code or the HTTP status in the log; 5xx or no answer → the same 502, the
  outcome unknown, so staff check the PAY. admin before trying again. **Not
  confirmed:** that the refund API accepts the connect `orderId` (rather than
  only the EX code); the sandbox check answers it.
- **Test mode:** `PAYNL_TEST_MODE=true` adds `integration: { test: true }` to
  every Order:Create (PAY.'s sandbox: the sandbox screen asks the sales
  location's secret and lets you choose *Paid*; exchange calls are sent);
  refused when `NODE_ENV=production`, like the simulated provider. How to run
  the check: [PAYNL-SANDBOX.md](../integrations/PAYNL-SANDBOX.md).
- **Kept risk:** the refund is still asked inside the database transaction.
  If PAY. refunds and the commit then fails, the money is back but the card is
  still active; staff see the card unchanged and cancel it by hand (the
  warning is in the log). This can now happen with PAY.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Keep decision B19 and sell only at the counter (P1) | The product owner asked for the online shop (DR-164, DR-171 b) |
| Trust the exchange payload's status | The signing scheme is not documented publicly; re-reading the status costs one call and removes the forgery risk |
| A provider SDK as dependency | Not needed for two calls over HTTPS; every dependency needs approval |
| Issue the card at checkout and cancel it if unpaid | A code would exist before payment; issuing on payment keeps the ledger clean |
| Call PAY.'s older refund API from the adapter | Not documented for these orders in a way we could verify; a wrong call could refund twice or not at all. *Revisited 2026-12-12: PAY.'s documented Transaction:Refund (rest.pay.nl v2) is now used (DR-171 j)* |
| A PAY. token per restaurant, stored by Guestit | Needs encrypted per-location secret storage and rotation; the partner token covers it if PAY. confirms sub-merchant orders. Kept as the fallback (DR-171 j) |
| Let the restaurant (`giftcard.manage`) set its own sales location | The code routes money; a restaurant account could send sales elsewhere. Only a Guestit Admin sets it (threat T29) |
| The shop switch as a column on the location or a product | A location row has no gift card settings; a product is the wrong level. A small `gift_card_shop` table, one row per location (no row = off) |

## Consequences
**Positive:** guests buy and receive vouchers without staff; the adapter is
ready for deposits later (the post-launch item of decision B19) and for a second provider.
**Negative or cost:** a payments module to secure and test; a PAY. merchant
account, keys and a reachable exchange address per environment; the VAT on
packages (O4), the Guestit fee (DR-164) and orders on each restaurant's own
PAY. sales location under the partner account (DR-174 g; the restaurant bears
the €0.29 transaction cost; PAY.'s refund API is used since DR-171 j) are
still open and must be settled before the first live sale (the VAT on gift
cards was answered in DR-174 d: none at the sale, VAT at redemption). The provider's refund is asked inside the
database transaction: if the refund succeeds and the commit then fails, the
money is back but the card is still active — staff see the card unchanged and
cancel it by hand (logged). Since DR-171 j the PAY. adapter refunds for real,
so this can now happen with PAY. The simulated provider keeps its outcomes in memory:
after a restart an unfinished simulated order stays open until it expires.
**What this blocks or enforces:** no live sale before this ADR is accepted and
the production switch is set; the simulated provider can never run in
production; an issued order never changes again through a provider status.
