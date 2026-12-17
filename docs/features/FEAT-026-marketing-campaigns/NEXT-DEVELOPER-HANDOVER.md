# Handover to the next developer — FEAT-025, FEAT-026 and DR-172

Date: 2026-12-14. Written for a human developer and for an AI coding agent
(Claude Code or similar). Read this file top to bottom before touching the
branches below. Everything here is a local state description, not an
approval: nothing in this file is merged into `main`.

## 0. Read first (in this order)

1. `CLAUDE.md` (repo root): the binding working rules. Especially § 4 (how a
   block is built), § 6 (stop and ask), § 7 (rules you never break).
2. `DEVELOPMENT-STATUS.md`: the newest entries at the top describe FEAT-025 and
   FEAT-026 in detail, including test numbers.
3. `docs/features/FEAT-025-gift-cards-and-packages/FEATURE-PROMPT.md` and
   `FEATURE-HANDOVER.md`.
4. `docs/features/FEAT-026-marketing-campaigns/FEATURE-PROMPT.md` and
   `FEATURE-HANDOVER.md` (sections "P1 as built", "P2 as built", "P3 as built").
5. `docs/decisions/DECISION-REGISTER.md`: DR-164 to DR-177.
6. `docs/adr/0020-payments-adapter.md` (online payments, status Accepted).

## 1. Branches on `origin` (RevelApps/ReservationsV3)

| Branch | Head | Contains |
|---|---|---|
| `feature/FEAT-026-marketing` | `12cde35` | **Everything**: FEAT-025 (gift cards, packages, online shop) + FEAT-026 (marketing P1–P3). Use this one. |
| `feature/FEAT-025-gift-cards` | `b8c2fae` | FEAT-025 only. Fully contained in `feature/FEAT-026-marketing`. |
| `fix/DR-172-embed-headers` | `52463bc` | One nginx fix on top of `main` `880d497`. Separate. |

`main` was `880d497` on 2026-12-14 and had not moved since the branches were cut.

### Merge plan

1. **`feature/FEAT-026-marketing` → `main`.** Checked with
   `git merge-tree --write-tree origin/main feature/FEAT-026-marketing`:
   **no conflicts**. FEAT-025 comes along.
2. **Then `fix/DR-172-embed-headers` → `main`.** Conflicts, documentation only:
   `DEVELOPMENT-STATUS.md`, `docs/decisions/DECISION-REGISTER.md`,
   `docs/security/SECURITY-PLAN.md`, `index.html`. Resolve as follows:
   - Keep both sides' entries in `DEVELOPMENT-STATUS.md` and `SECURITY-PLAN.md`.
   - In the register keep **one** DR-172 row, with status RESOLVED (the fix
     branch's text).
   - Do not hand-merge `index.html`: take either side, then run
     `python3 scripts/build_docs_site.py` and
     `python3 scripts/validate_docs.py` (must be 0 FAIL).
   - **Code follow-up after the merge:** `apps/web/nginx.conf`. Two fixes for
     the same problem (the `try_files … /book.html` fallback is an internal
     redirect that could lose the public security headers) now meet:
     - the DR-172 branch changes `/embed/`, `/book/` and `/manage/` to
       `try_files $uri /book.html =404;`;
     - FEAT-025 commit `7a80e2e` added a `location = /book.html` block that
       re-applies the public headers, and FEAT-025/026 added `/bon/`, `/shop/`,
       `/unsubscribe/` and `/u/` with the plain `try_files $uri /book.html;`.
     Pick one consistent pattern for all seven public locations, keep the
     `location = /book.html` block, and make
     `apps/web/src/public/embed-headers.test.ts` assert the headers for every
     public path. Git auto-merges `nginx.conf` without a conflict, so this is
     easy to miss.

### Database migrations added (all dbmate, all reversible)

```
20261231210000_gift_cards.sql
20261231220000_gift_card_vouchers.sql
20261231230000_gift_card_claims_and_expiry.sql
20270101000000_gift_card_design.sql
20270101010000_gift_card_shop.sql
20270101020000_gift_card_shop_terms.sql
20270101030000_gift_card_shop_paynl_service.sql
20270101040000_gift_card_shared_package_type.sql
20270101050000_marketing_campaigns.sql
20270101060000_marketing_sms.sql          <- down step deletes SMS campaigns (see § 5)
20270101070000_marketing_automations.sql
20270101080000_cm_webhook.sql
20270101090000_marketing_sms_consent.sql
```

`packages/db` generated types (`db.generated.ts`) were partly edited by hand
for P2/P3 because no PostgreSQL was available. **Run `npm run db:types` once the
database is up and commit any difference.**

## 2. What was built

### FEAT-025 — gift cards and packages

- Gift cards (amount) and packages (prepaid experiences, linked to a
  reservation type). Products per location or shared by HQ; HQ setting decides
  whether shared packages may use a location's own type (DR-174).
- Selling at the counter, voucher e-mail + PDF + public voucher page
  `/bon/<token>`, redeem by code or QR scan (`jsqr`, approved), partial
  redemption, expiry and a reminder 30 days before (sweep job), reports and
  outstanding liability.
- Codes stored hashed and also sealed (encrypted) for re-display (DR-168).
- Online shop (P2) `/shop/<slug>` behind `PaymentProvider`
  (`packages/backend/src/payments`): `simulated` (default, refused in
  production) and `paynl` (PAY., `fetch` only). Refund via
  `PATCH rest.pay.nl/v2/transactions/{orderId}/refund`. PAY. sales location per
  restaurant (`gift_card_shop.paynl_service_id`), set only by a Guestit Admin.
  The shop stays off until `GIFT_CARD_SHOP_LIVE=true`.
- PAY. sandbox checked (order create, paid status, refund of €1.00):
  `scripts/paynl-sandbox-check.mjs`, how-to in
  `docs/integrations/PAYNL-SANDBOX.md`.
- VAT rule (product owner): gift cards are 0 % VAT at sale (exchange of a means
  of payment); VAT applies at redemption as a normal sale. VAT on packages is
  still open (accountant).

### FEAT-026 — marketing

- **P1 e-mail campaigns:** audiences with live count, composer in the fixed
  confirmation-mail layout, test, schedule, send, optional approval step,
  results (sent, delivered, unsubscribed, clicked, attributed bookings within
  14 days). Sender `"<restaurant> via Guestit" <book@guestit.nl>` with a
  visible no-reply warning; optional own verified domain and reply-to
  (DR-175). Quiet hours 21:00–09:00, max 4 marketing messages per guest per
  30 days. Consent required.
- **Unsubscribe page asks for confirmation** (product owner decision): GET only
  shows the page, the button POSTs. RFC 8058 one-click POST from mail clients
  stays direct.
- **P2 SMS campaigns:** composer with GSM-7/UCS-2 segment counter, sender name
  ≤ 11 chars, automatic opt-out line, cost estimate, test SMS only to the
  user's own saved number (5 per 24 h), monthly budget per location (default 0
  = no SMS), usage recorded in the SMS usage ledger with category `marketing`.
  Provider port with `simulated` (default) and a CM.com adapter
  (`packages/backend/src/notifications/cm-sms.ts`, `MESSAGING_PROVIDER=cm`).
  Price per segment is a placeholder (€0.09, `MARKETING_SMS_PRICE_MILLIS=90`).
- **SMS opt-out link stops marketing SMS only** (product owner decision,
  consent kind `marketing_sms`); booking SMS keep coming. An inbound STOP to
  the shared 097 number keeps its old meaning (all SMS from that number).
- **P3 automations:** win-back (no visit for N days, default 120) and thank-you
  after a first visit. Off by default; switching on needs `marketing.send` or
  approval. Uses the campaign pipeline (consent, quiet hours, cap, budget).
  Birthday not built (no birth date in the guest profile). Gift card expiry is
  not an automation: FEAT-025 already sends that reminder.
- **CM.com callbacks:** `POST /integrations/cm/:token/status` and
  `/integrations/cm/:token/inbound`, secret path token `CM_WEBHOOK_TOKEN`
  (constant-time compare), optional `CM_WEBHOOK_ALLOWED_IPS`, rate limit.
- **Logs:** `loggablePath` in
  `apps/api/src/observability/correlation.middleware.ts` masks the manage,
  voucher, shop order, unsubscribe, click and CM.com webhook tokens.

### Real bug found by the database suites (keep this in mind)

The database check `audit_event_action_check` is
`^[a-z]+(\.[a-z_]+)+$`: **no underscore before the first dot**. Audit actions
like `gift_card.create` made every audited write fail with 500. Renamed to
`giftcard.*`, `giftcardproduct.*`, `giftcardorder.*`, `giftcardshop.*`,
`marketingcampaign.*`, `marketingaudience.*`, `marketingsettings.*`,
`marketingautomation.*`. Guard tests:
`apps/api/src/modules/gift-cards/audit-actions.test.ts` and
`apps/api/src/modules/marketing/audit-actions.test.ts`. Any new audit action
must pass them.

## 3. Test status (honest)

| Suite | FEAT-025 | FEAT-026 |
|---|---|---|
| lint, typecheck, unit (all workspaces) | green | green (web 691, api ~443, backend ~245) |
| Playwright browser checks | green | `marketing.spec.ts` 17/17 |
| migration | 22/22 | **NOT RUN** |
| integration | gift card files 84/84; the rest green per file, timeouts only under load | **NOT RUN** |
| tenant-isolation | 129/129 | **NOT RUN** |
| security | 247/247 | **NOT RUN** |
| concurrency | 45/45 | **NOT RUN** |
| contract | 70/70 | **NOT RUN** |
| e2e, `npm run ci:local` | NOT RUN | NOT RUN |
| `apps/api/test/files/attachments.storage.integration.test.ts` | NOT RUN (needs S3 mock + ClamAV containers) | NOT RUN |

FEAT-026 test files written but never run against PostgreSQL:
`apps/api/test/marketing/*` (integration, sms, automations, security,
concurrency, tenant-isolation), `apps/api/test/messaging/cm-webhook.integration.test.ts`
and the new booking-SMS case in `messaging.integration.test.ts`. Expect some
set-up mistakes in these tests (as happened with FEAT-025): fix the set-up,
never weaken what a test asserts.

### How to run the database suites

The FEAT-025 run used one throwaway PostgreSQL container instead of compose,
because compose's fixed project name is shared by worktrees:

```bash
docker run -d --name feat-testdb -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=postgres -p 127.0.0.1:55433:5432 postgres:16.15-alpine
```

Environment for the test run:

```
TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@127.0.0.1:55433/postgres?sslmode=disable
```

Then, one suite at a time, from the repo root:

```bash
npm run build:packages
```
```bash
TEST_SUITE=migration npm exec -w @guestit/api -- vitest run --no-file-parallelism
```

Repeat with `integration`, `tenant-isolation`, `security`, `concurrency`,
`contract`. Files must run one at a time against the shared server (in
parallel the migration tests time out on its lock). On a strong machine
`npm run test:<suite>` and `npm run ci:local` may work as designed; on the
original iMac they overloaded it. `docker logs feat-testdb` shows failing SQL
(the API log is silenced in tests). Remove the container afterwards with
`docker rm -f -v feat-testdb`.

## 4. Local preview without a database

`apps/web/preview-demo/` is a clickable demo with made-up data (not shipped):

```bash
npm -w @guestit/web exec -- vite --config vite.preview-demo.config.ts
```

Port 4190 by default; `PREVIEW_DEMO_PORT=4191` for a second instance.

## 5. Open items and decisions waiting for the product owner

Do not fill these with assumptions (CLAUDE.md § 6).

- **Approval of the destructive down step** in
  `20270101060000_marketing_sms.sql` (it deletes SMS campaigns with their
  recipients and tokens). Needed before merge under the high-risk rule.
- **DR-175, DR-176, DR-177** have status PENDING CONFIRMATION for the
  interpretations not yet answered. Open questions include: birth-date field
  for a birthday automation; whether "e-mail and/or SMS" means e-mail-else-SMS
  (built) or both; no backlog when an automation is switched on; who may edit
  the SMS budget (built: organisation admin only, UTC months); verifying a
  test number with a code; whether marketing SMS also need the location's
  `sms_enabled` switch.
- **PAY.:** whether the partner token may create orders on a sub-merchant's
  sales location (asked by the product owner); whether Guestit adds its own fee
  on top of PAY.'s €0.29 per transaction (the restaurant pays the €0.29).
- **VAT on packages:** waiting for the accountant.
- **CM.com:** no account yet. Not confirmed without a test account: `+31…`
  vs `0031…` numbers, `reference` max length, the shape of inbound replies on
  the 097 number, the Dutch price, XML reports, current IP ranges. Production
  stays on `simulated` until a staging check passes.
- **DR-173 hosting:** `book.guestit.nl`, DNS at TransIP, one EU provider with
  managed PostgreSQL. Open: which parts run on that host, and whether the
  DR-119 backup password link goes.
- **FEAT-025 small choices (commit `fc774d9`):** links kept when the HQ switch is
  turned off; a location may clear its link; `giftcard.manage` is needed to
  read.
- **Out-of-scope findings (logged, not fixed):** the guest export's
  `ConsentSource` enum lacks `'unsubscribe'` although the export emits it
  through a cast.
- **Dependabot** reports 9 vulnerabilities on `main` (1 critical, 3 high); not
  related to these branches, not investigated.

## 6. Environment variables introduced

```
PAYMENTS_PROVIDER=simulated|paynl
PAYNL_TOKEN_CODE=            # AT-xxxx-xxxx
PAYNL_API_TOKEN=             # secret, never in the repo
PAYNL_SERVICE_ID=            # default SL-xxxx-xxxx, optional
PAYNL_TEST_MODE=true|false   # refused in production
GIFT_CARD_SHOP_LIVE=false
MARKETING_FROM_ADDRESS=book@guestit.nl
MARKETING_SMS_PRICE_MILLIS=90
MESSAGING_PROVIDER=simulated|cm
SMS_PROVIDER_API_KEY=        # CM.com product token, secret
SMS_SENDER_ID=               # shared 097 number
CM_WEBHOOK_TOKEN=            # 32-128 chars, secret
CM_WEBHOOK_ALLOWED_IPS=      # optional, comma-separated CIDRs
```

All are listed in `.env.example` and in
`docs/operations/DEPLOYMENT-AND-OPERATIONS.md`.

## 7. Suggested next steps

1. Run the FEAT-026 database suites (§ 3), fix test set-up, commit as
   `FEAT-026: <what>`.
2. `npm run db:types`, commit the diff.
3. Merge per § 1; align the nginx fallbacks for `/bon/`, `/shop/`,
   `/unsubscribe/`, `/u/` with DR-172.
4. Get the product owner's answers on § 5 before enabling anything in
   production (`GIFT_CARD_SHOP_LIVE`, `PAYMENTS_PROVIDER=paynl`,
   `MESSAGING_PROVIDER=cm`).
