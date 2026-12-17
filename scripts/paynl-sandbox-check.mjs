#!/usr/bin/env node
// PAY. sandbox check (FEAT-025; register DR-171 j; ADR 0020;
// docs/integrations/PAYNL-SANDBOX.md). Runs the REAL PAY. adapter of the api
// (apps/api/dist, built with `npm run build:packages && npm run build -w
// @guestit/api`) against PAY.'s sandbox: no database, no api server.
//
//   1. creates a €1.00 order with `integration.test` (PAYNL_TEST_MODE=true is
//      forced here; this script never creates a live order);
//   2. prints the checkout link: open it and pay in PAY.'s sandbox screen;
//   3. asks the status every 5 seconds for at most 5 minutes and prints each
//      status as the shop maps it;
//   4. only with --refund, and only when the order is paid: refunds it through
//      PAY.'s refund API and prints the result.
//
// Options: --refund; --sales-location SL-1234-5678 creates the order on that
// sales location instead of PAYNL_SERVICE_ID (to check whether the partner
// token may create orders on a sub-merchant's sales location).
//
// Credentials come ONLY from the environment — keep them outside the
// repository, e.g. in ~/.config/paynl/sandbox.env, and load them with
// `node --env-file=<that file> scripts/paynl-sandbox-check.mjs`. The API token
// is never printed; anything printed from an error is masked.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REQUIRED = ['PAYNL_TOKEN_CODE', 'PAYNL_API_TOKEN', 'PAYNL_SERVICE_ID'];
const POLL_MS = 5_000;
const POLL_FOR_MS = 5 * 60_000;
const AMOUNT_CENTS = 100;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = join(ROOT, 'apps/api/dist/modules/payments/payments.config.js');

const args = process.argv.slice(2);
const refund = args.includes('--refund');
const at = args.indexOf('--sales-location');
const salesLocation = at >= 0 ? (args[at + 1] ?? '') : null;
const known = new Set(['--refund', '--sales-location']);
const unknown = args.filter((arg, i) => !known.has(arg) && !(at >= 0 && i === at + 1));

const secrets = [process.env.PAYNL_API_TOKEN, process.env.PAYNL_TOKEN_CODE].filter(
  (value) => typeof value === 'string' && value.length > 0,
);
/** Never print a credential, also not inside an error message. */
const mask = (text) => secrets.reduce((out, secret) => out.split(secret).join('***'), String(text));
const say = (text) => console.log(mask(text));
const fail = (text, code = 1) => {
  console.error(mask(text));
  process.exit(code);
};

if (unknown.length > 0) {
  fail(`Unknown option(s): ${unknown.join(' ')}. Use --refund and/or --sales-location SL-1234-5678.`, 2);
}
if (salesLocation !== null && !/^SL-\d{4}-\d{4}$/.test(salesLocation)) {
  fail('--sales-location needs a code like SL-1234-5678.', 2);
}
const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length > 0) {
  fail(
    [
      `PAY. sandbox check: missing ${missing.join(', ')}. Nothing was sent to PAY.`,
      'Put the sandbox credentials in a file outside the repository, for example ~/.config/paynl/sandbox.env:',
      ...REQUIRED.map((name) => `  ${name}=...`),
      'and run: node --env-file=$HOME/.config/paynl/sandbox.env scripts/paynl-sandbox-check.mjs [--refund]',
      'See docs/integrations/PAYNL-SANDBOX.md.',
    ].join('\n'),
    2,
  );
}
if (process.env.NODE_ENV === 'production') {
  fail('PAY. sandbox check: refused with NODE_ENV=production. Nothing was sent to PAY.', 2);
}
if (!existsSync(CONFIG)) {
  fail(
    'PAY. sandbox check: the api is not built. Run `npm run build:packages && npm run build -w @guestit/api` first.',
    2,
  );
}

const { paymentProviderFor, paymentsSetupFromEnv } = createRequire(import.meta.url)(CONFIG);
const setup = paymentsSetupFromEnv({
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  PAYMENTS_PROVIDER: 'paynl',
  PAYNL_TOKEN_CODE: process.env.PAYNL_TOKEN_CODE,
  PAYNL_API_TOKEN: process.env.PAYNL_API_TOKEN,
  PAYNL_SERVICE_ID: process.env.PAYNL_SERVICE_ID,
  // Always the sandbox: this script never creates a live order.
  PAYNL_TEST_MODE: 'true',
});
if (setup.refused) fail(`PAY. sandbox check: ${setup.refused}. Nothing was sent to PAY.`, 2);
const provider = paymentProviderFor(setup, { NODE_ENV: process.env.NODE_ENV ?? 'development' });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString().slice(11, 19);

try {
  const reference = randomUUID();
  say(
    `Creating a €1.00 sandbox order (integration.test) on ${salesLocation ?? setup.paynl.serviceId}, reference ${reference}…`,
  );
  const checkout = await provider.createCheckout({
    reference,
    amountCents: AMOUNT_CENTS,
    currency: 'EUR',
    description: 'Guestit sandbox check',
    returnUrl: 'https://example.com/guestit-paynl-sandbox/return',
    exchangeUrl: 'https://example.com/guestit-paynl-sandbox/exchange',
    expiresAt: new Date(Date.now() + 60 * 60_000),
    salesLocationId: salesLocation,
  });
  say(`PAY. order id (stored as provider_order_id):   ${checkout.providerOrderId}`);
  say(`PAY. orderId (stored as provider_payment_id): ${checkout.providerPaymentId ?? '(none)'}`);
  say(`Status now: ${checkout.status}`);
  say(`\nOpen this link and pay in PAY.'s sandbox screen:\n  ${checkout.redirectUrl}\n`);

  let status = checkout.status;
  const until = Date.now() + POLL_FOR_MS;
  while (status === 'open' && Date.now() < until) {
    await sleep(POLL_MS);
    try {
      status = await provider.status(checkout.providerOrderId);
      say(`${now()}  status: ${status}`);
    } catch (error) {
      say(`${now()}  status could not be read: ${error instanceof Error ? error.message : 'unexpected'}`);
    }
  }
  if (status === 'open') say('Still open after 5 minutes; stopped asking.');

  if (!refund) {
    say(`\nDone: final status ${status}. Run again with --refund to also refund a paid order.`);
    process.exit(status === 'paid' ? 0 : 1);
  }
  if (status !== 'paid') fail(`\nNot refunding: the order is ${status}, not paid.`, 1);
  say('\nRefunding €1.00 through PAY.’s refund API…');
  const result = await provider.refund({
    providerOrderId: checkout.providerOrderId,
    providerPaymentId: checkout.providerPaymentId,
    amountCents: AMOUNT_CENTS,
    currency: 'EUR',
    description: 'Guestit sandbox refund',
  });
  say(`Refund result: ${JSON.stringify(result)}`);
  process.exit(result.status === 'refunded' ? 0 : 1);
} catch (error) {
  fail(`PAY. sandbox check failed: ${error instanceof Error ? error.message : 'unexpected error'}`, 1);
}
