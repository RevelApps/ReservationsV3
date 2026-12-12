# How to test against the PAY. sandbox

FEAT-025 (gift card shop); register DR-171 j, DR-174 g; ADR 0020.

`scripts/paynl-sandbox-check.mjs` runs the **real** PAY. adapter of the api
(`apps/api/src/modules/payments/paynl-provider.ts`, built into `apps/api/dist`)
against PAY.'s sandbox. It needs no database and no running api. It always
sends `integration: { test: true }`, so it never creates a live order, and it
refuses to run with `NODE_ENV=production`.

What it does:

1. creates a €1.00 order on the sales location (`PAYNL_SERVICE_ID`, or the one
   given with `--sales-location`);
2. prints the PAY. order ids and the checkout link — open the link and pay in
   PAY.'s sandbox screen (it asks for the sales location's secret and lets you
   choose *Paid*);
3. asks PAY. for the status every 5 seconds for at most 5 minutes and prints
   each status as the shop maps it (`open`, `paid`, `cancelled`, `expired`,
   `failed`);
4. only with `--refund`, and only when the order is paid: refunds the €1.00
   through PAY.'s refund API (`PATCH https://rest.pay.nl/v2/transactions/{orderId}/refund`)
   and prints the result (`refunded`, `retry_later`, `failed` with a `PAY-…`
   code or HTTP status, or `not_available`).

## Credentials: outside the repository only

Create `~/.config/paynl/sandbox.env` (never inside the repository, never
committed) with exactly these variables:

```
PAYNL_TOKEN_CODE=
PAYNL_API_TOKEN=
PAYNL_SERVICE_ID=
```

- `PAYNL_TOKEN_CODE`: the API token code, `AT-1234-5678` (my.pay.nl → API tokens).
- `PAYNL_API_TOKEN`: that token's secret value.
- `PAYNL_SERVICE_ID`: a sales location in test mode, `SL-1234-5678`.

The script reads them only from the environment, never prints the API token,
and masks both values in anything it prints from an error.

## Commands

From the repository root, with Node 26:

```
npm run build:packages
npm run build -w @guestit/api
node --env-file=$HOME/.config/paynl/sandbox.env scripts/paynl-sandbox-check.mjs
node --env-file=$HOME/.config/paynl/sandbox.env scripts/paynl-sandbox-check.mjs --refund
```

To check the open question of ADR 0020 — whether the partner token may create
orders on a **sub-merchant's** sales location — add
`--sales-location SL-xxxx-xxxx` with the restaurant's sales location (in test
mode).

Without credentials the script stops before anything is sent and says which
variables are missing (exit code 2). Exit code 0 = the order was paid (and,
with `--refund`, refunded); 1 = it was not, or PAY. refused.

## What to record afterwards

In the register (DR-171 j) and ADR 0020: whether Order:Create worked with the
partner token on the own and on a sub-merchant's sales location; which status
codes PAY. reported; whether the refund API accepted the `orderId` from
Order:Create; and anything PAY. answered that the adapter does not map.

## Result of 2026-12-12

**Confirmed against PAY.’s sandbox on 2026-12-12** (`scripts/paynl-sandbox-check.mjs`, sales location `SL-2750-4193` in test mode, the partner API token, the product owner paying in the sandbox screen): Order:Create with `integration.test` answered an order id and a checkout link; the status mapped open → paid when the sandbox payment was set to Paid; the refund call with the stored `orderId` answered success and €1.00 refunded. Still not confirmed: the codes marked "by reading" below other than 20 and 100, and orders on a sub-merchant’s sales location.
