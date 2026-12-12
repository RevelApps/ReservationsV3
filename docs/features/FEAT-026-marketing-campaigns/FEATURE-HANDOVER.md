# FEAT-026 — Handover specification

**Feature ID:** FEAT-026 — Marketing and campaigns (Marketing & campagnes)
**Version:** 0.4 (P1, P2 and P3 built 2026-12-12)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** — product owner 2026-12-10 (O1–O7 answered; SMS provider CM.com with a shared 097 number) |
| Handover status | Handed over 2026-12-10 (product owner in chat) |
| Implementation status | **P1 (e-mail campaigns), P2 (SMS campaigns) and P3 (automations; CM.com status reports and inbound STOP) built** on branch `feature/FEAT-026-marketing`, not merged; integration, tenant-isolation, security, concurrency and migration suites written and NOT RUN (no PostgreSQL on the build machine) |
| Register | DR-165 (scope and phasing), DR-166 (SMS provider), DR-175 (sender and P1 interpretations), DR-176 (P2 SMS interpretations; the opt-out link decided 2026-12-12), DR-177 (P3 automations and CM.com callbacks), DR-06 (providers) |
| Provider research | `../../integrations/SMS-PROVIDER-SELECTION.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Guest profiles, attributes, history | EXISTING | GUEST-001…003; read only |
| 2 | Marketing and SMS consent events | EXISTING | `ConsentEvent`; GUEST-004 |
| 3 | Consent source `unsubscribe` | MODIFIED | `ConsentEvent.source` gains a value |
| 4 | Booking widget marketing question | EXISTING | `ask_marketing` |
| 5 | Audiences (definitions, live count, left-out breakdown) | NEW | `marketing_audience` |
| 6 | Campaigns, recipients snapshot, approval | NEW | `marketing_campaign`, `marketing_recipient` |
| 7 | E-mail composer in the fixed layout | NEW (screen) | layout renderer of FEAT-022 EXISTING |
| 8 | Notification pipeline | MODIFIED | marketing stream added to the one sending path; transactional behaviour UNCHANGED |
| 9 | One-click unsubscribe (link, headers, public page) | NEW | `marketing_unsubscribe_token` |
| 10 | SMS sending, delivery reports, STOP handling | EXISTING | block B36; real provider per DR-166 |
| 11 | SMS usage ledger category `marketing` | MODIFIED — P2 (built) | `sms-usage.ts`; `sms_usage_ledger.category` |
| 12 | SMS composer, segment counter, budget cap | NEW — P2 (built) | § 5 |
| 13 | Campaign attribution via `?ref=campaign` | NEW | `source_detail`, same mechanism as FEAT-009 |
| 14 | Results and reports | NEW | per campaign in P1 (results tab); the reports module is unchanged |
| 15 | Automations (birthday, win-back, thank-you, gift-card expiry) | NEW — P3 | |
| 16 | Settings section Beheer › Marketing | NEW | `Afzender marketing` under Communication (DR-175) |
| 17 | Permissions `marketing.read`, `marketing.edit`, `marketing.send`, `marketing.settings` | NEW | FEAT-015 overrides apply |
| 18 | Offers, Booking Experiences, gift cards as call to action | UNCHANGED | read only (SET-004, FEAT-007, FEAT-025) |
| 19 | Confirmations, reminders, waitlist messages | UNCHANGED | block B22b; regression tests must stay green |

| 20 | Default sender `book@guestit.nl` (no-reply) and the own verified address | NEW | DR-175; `MARKETING_FROM_ADDRESS`; sender-domain port with a simulated adapter |

## 2. Order of work (P1)

1. Contracts and migrations (audiences, campaigns, recipients, unsubscribe
   tokens, consent source, ledger category).
2. Audience evaluation with consent rules and tests (merged, anonymised,
   withdrawn, soft opt-in off/on).
3. Marketing stream in the notification pipeline, batch sending, frequency cap,
   quiet hours; unsubscribe page and headers.
4. Screens: Marketing overview, composer, audiences, results, settings.
5. Attribution and results.
6. Screenshot sign-off (nl and en; desktop, tablet, 390 px phone).

P2 starts when DR-166 is resolved and the provider passes staging (DR-07).

## 3. Risks

- **Legal**: sending to guests without valid consent is fined by the ACM —
  mitigated by server-enforced consent, proof per recipient and soft opt-in off.
- **Deliverability**: marketing complaints can hurt confirmation e-mails —
  mitigated by a separate stream and subdomain (O5).
- **Cost**: SMS campaigns to large audiences — mitigated by the cost estimate
  and the monthly budget cap.

## 4. P1 as built (2026-12-12)

Branch `feature/FEAT-026-marketing` (from `feature/FEAT-025-gift-cards` at 04c6980). Interpretations in
register DR-175.

| Part | Kind | Where |
|---|---|---|
| Migration `20270101050000_marketing_campaigns.sql` (reversible) | NEW | permissions, `marketing_settings`, `marketing_audience`, `marketing_campaign`, `marketing_recipient`, `marketing_unsubscribe_token`; consent source `unsubscribe`; `notification.marketing_recipient_id` and `stream`; four SECURITY DEFINER lookups |
| Contracts `packages/contracts/src/marketing/marketing.ts` | NEW | schemas, limits, OpenAPI paths |
| Pure rules `packages/backend/src/marketing/rules.ts` | NEW | audience filter, consent decision, frequency cap, quiet hours and scheduling in the location's zone, tokens, attribution, placeholders, sender and warning |
| Sender-domain port `packages/backend/src/marketing/sender-domain.ts` | NEW | provider-neutral DNS records and Verify; simulated adapter; no real provider in tests |
| Campaign render and batch send | NEW | `message.ts`, `audience.ts`, `campaign-send.ts`; jobs `marketing.dispatch` (every minute) and `marketing.campaign-send` |
| Notification sending path | MODIFIED | `intents.ts` (`marketing()`), `sender.ts` (`sendCampaign`), `transport.ts` (From, headers, stream), `render.ts`, `email-design.ts`; transactional e-mails UNCHANGED |
| API module `apps/api/src/modules/marketing/` | NEW | audiences, campaigns (preview and its page, test, schedule, approve, cancel, results, image), images, settings and Verify; public unsubscribe, click and campaign image |
| Public booking | MODIFIED | `?ref=campaign&cid=<id>` books with `source_detail` = campaign id |
| Screens `apps/web/src/features/marketing/` | NEW | Marketing menu: `Campagnes` (list, composer, preview and test, send, results), `Doelgroepen`, `Automatisch` (P3 placeholder) |
| Settings → `Afzender marketing` | NEW | `MarketingSenderPanel.tsx` |
| Public page `/unsubscribe/<token>` | NEW | `UnsubscribePage.tsx`; nginx and Vite serve it from `book.html`. Since 2026-12-12 (DR-175 i) opening it only shows the restaurant and the masked address with the button *Afmelden bevestigen*; the button posts the unsubscribe. The RFC 8058 one-click POST of mail clients is unchanged |
| Guests, consent model, guest matching, file storage, time conversion | UNCHANGED | reused as they are |
| Confirmations, reminders, waitlist messages | UNCHANGED | |

**Tests:** unit tests for every pure rule (41 in `rules.test.ts`), contract tests, the route scan (every marketing
route and its permission), web tests (`marketing.test.tsx`, 13) and a browser check
(`apps/web/browser-checks/marketing.spec.ts`). Integration, tenant-isolation, security and concurrency suites under
`apps/api/test/marketing/` are written and **NOT RUN**.

**Left for P2 (SMS):** SMS composer with segment counter and budget cap, the `marketing` category of the SMS usage
ledger, STOP handling for campaigns, a real SMS provider (DR-166, DR-06).
**Left for P3:** automations (birthday, win-back, thank-you, gift card expiry) on the `Automatisch` tab.
**Decided 2026-12-12:** the unsubscribe page no longer acts on opening; the guest confirms (link scanners).
**Open with the product owner (DR-175):** the sending subdomain
(O5), per-location audiences, the display name, open tracking not built, revenue in the results, the public image URL.

## 5. P2 as built (2026-12-12)

SMS campaigns on the same branch, after P1 and the merge of FEAT-025 (b87c555). Interpretations in register
DR-176; the provider is CM.com per DR-166.

| Part | Kind | Where |
|---|---|---|
| Migration `20270101060000_marketing_sms.sql` (reversible; the down step names what it drops and why) | NEW | `marketing_campaign.channel` `email|sms` with `sms_sender`, `sms_content`, `sms_estimate_segments`; recipient skip reason `budget`; `marketing_location_settings` (monthly SMS budget per location, version-checked, RLS); `marketing_settings.sms_price_millis`; `sms_usage_ledger.category` (`service|marketing`, unique per location, month and category); `app_admin_sms_usage` with the marketing share; `user_.mobile_phone` (the own test number) |
| Contracts | MODIFIED | `marketing.ts` (channel, `MarketingSms`, SMS preview, SMS results, `MarketingSmsSettings`, test number), `sms.ts` (limits, sender pattern, mobile number, cost), `integrations/messaging.ts` (`smsCount`: the one GSM-7/UCS-2 counter) |
| SMS counter | MODIFIED | `smsCount` in contracts: GSM-7 160/153 (extension characters count twice), UCS-2 70/67 (an emoji counts twice); the server and the composer use the same function |
| Audience and consent | MODIFIED | `rules.ts` (`classifyRecipient(…, 'sms')`), `audience.ts` (phone, SMS consent, budget queries) |
| Sending | MODIFIED | the one notification path: `intents.ts` (`marketing()` with channel `sms`, masked phone, segments), `sender.ts` (`sendCampaignSms`), `campaign-send.ts` (SMS snapshot, budget skip), `message.ts` (`renderCampaignSms`, opt-out line); quiet hours and the frequency cap are shared with e-mail |
| Usage ledger | MODIFIED | `recordSmsUsage(…, 'marketing')` at send; the webhook adds segments only for messages without them, so nothing is counted twice |
| CM.com adapter | NEW | `packages/backend/src/notifications/cm-sms.ts`; `MESSAGING_PROVIDER=cm` with `SMS_PROVIDER_API_KEY` (product token) and `SMS_SENDER_ID`; fake-fetch unit tests only, never called from tests |
| API | NEW / MODIFIED | `GET/PUT …/marketing/sms` (budget, use, price), `PUT …/marketing/sms/test-number`; preview, test, schedule, approve and results know the channel; 409 `MARKETING_SMS_BUDGET_EXCEEDED`, `MARKETING_SMS_UNAVAILABLE`, `MARKETING_SMS_NO_TEST_NUMBER`; 429 `MARKETING_SMS_TEST_LIMIT`; 422 `MARKETING_SMS_TOO_LONG` |
| Public opt-out `/u/<token>` | NEW | the same confirm page as e-mail, SMS wording (no "booking e-mails keep coming"); nginx, Vite and the headers test serve it like `/unsubscribe/` |
| Screens | MODIFIED | the composer's channel choice; `SmsFields.tsx` (SMS text per language with the live counter and the opt-out line, sender name, cost estimate against the budget, the `Sms` budget tab, the own test number); SMS preview and results; Guestit Admin → SMS usage shows the campaign share |
| Preview demo | MODIFIED | an SMS draft, the budget tab and `/u/DemoSmsAfmeldToken012345` (`apps/web/preview-demo/`) |
| Booking SMS, confirmations, reminders, the B36 webhook and STOP handling | UNCHANGED | |

**Tests:** `sms.test.ts` (who may get an SMS, the text, GSM-7 opt-out lines in nl/en/de/fr, the counter, price,
budget, the UTC month), `cm-sms.test.ts` (request shape, rejection without personal data, 400 vs 5xx vs offline),
`messaging.test.ts` (provider `cm`), contract tests, the route scan, web tests (`marketing.test.tsx` SMS cases,
`sms-usage.test.tsx`), the browser check (SMS composer and `/u/` page) and the preview smoke test.
`marketing-sms.integration.test.ts` and the SMS cases added to the tenant-isolation, security and concurrency
suites are written and **NOT RUN**.

**Not done in P2:** mapping CM.com status reports (delivered stays 0 with CM.com) and inbound STOP on the 097
number (DR-176 h); a route for the per-organisation price override; verifying the test number by code.
**Open with the product owner (DR-176):** the price per segment (placeholder €0.09), whether the SMS opt-out may
also stop booking SMS, marketing SMS without the location's `sms_enabled`, the unverified test number, the budget
month in UTC.

**Decided after P2 (product owner, 2026-12-12; DR-176 b):** the SMS opt-out link withdraws marketing SMS only
(consent kind `marketing_sms`, migration `20270101090000_marketing_sms_consent`); booking SMS keep arriving. A
STOP reply keeps its B36 meaning (every SMS from the shared number).

## 6. P3 as built (2026-12-12)

Automations, and CM.com's status reports and inbound STOP, on the same branch. Interpretations in register
DR-177.

| Part | Kind | Where |
|---|---|---|
| Migration `20270101070000_marketing_automations.sql` (reversible; the down step names what it drops) | NEW | `marketing_automation` (one per location and kind, RLS, version-checked); `marketing_campaign.automation_id` / `automation_run_date` (a run, unique per automation, date and channel); `marketing_recipient.automation_id` / `occurrence` (unique per automation, guest and occurrence); `app_marketing_automation_locations()` for the sweep |
| Migration `20270101080000_cm_webhook.sql` (reversible) | NEW | the public rate-limit kind `cm_webhook` |
| Contracts | NEW | `marketing/automation.ts` (kinds, channel, status, day ranges, send window, update request, preview query); `integrations/cm.ts` (CM.com's status report and incoming message, accepted loosely) |
| Evaluation | NEW | `packages/backend/src/marketing/automation.ts`: due range, send window, candidates (win-back, thank-you), the per-guest channel, run creation; jobs `marketing.automation-sweep` (platform, hourly at minute 7) and `marketing.automation-run` (tenant, singleton per location) in the catalogue |
| Sending | UNCHANGED | a run is a campaign row sent by `marketing.dispatch` / `marketing.campaign-send`: consent, quiet hours, frequency cap, SMS budget and the one notification path as for campaigns |
| API | NEW | `GET …/marketing/automations`, `PUT …/automations/:kind`, `POST …/:kind/enable|approve|disable`, `GET …/:kind/preview`, `GET …/:kind/results`; runs are hidden from the campaign routes |
| CM.com callbacks | NEW | `POST /integrations/cm/:token/status` and `/inbound` (`cm-webhook.controller.ts`, `cm-webhook.service.ts`; mapping in `packages/backend/src/notifications/cm-webhook.ts`), applied through the B36 webhook path; `CM_WEBHOOK_TOKEN`, `CM_WEBHOOK_ALLOWED_IPS` |
| Usage ledger | MODIFIED | booking SMS sent through CM.com are counted at send from CM.com's parts |
| Screens | NEW / MODIFIED | Marketing → **Automatisch**: cards (win-back, thank-you; birthday and gift card explained), the side panel with the switch, the editor (only while off), the preview and the results (`AutomationsPanel.tsx`; `ResultsTiles` shared with campaigns) |
| Preview demo | MODIFIED | win-back on with results, thank-you never saved (`preview-demo/fixtures/marketing-automations.ts`) |
| Birthday automation | NOT BUILT | no date of birth in the guest profile (DR-177 a) |
| Gift card expiry automation | NOT BUILT | FEAT-025 already reminds (DR-177 a) |

**Tests:** `automation.test.ts` (due range, window, channel per guest, contract), `jobs.test.ts` (catalogue),
`cm-webhook.test.ts` (token, allowlist, number and time handling, status and inbound mapping with fake
payloads), contract tests, the route scan, the audit-action guard, `idempotency.test.ts` (the token is masked
in the log), web tests (`marketing.test.tsx` automation cases), the browser check (Automations at 768, 1024
and 1440 px) and the preview smoke. `marketing-automations.integration.test.ts` (including two evaluations at
once), the automation cases in `marketing.tenant-isolation.test.ts`, `cm-webhook.integration.test.ts` and the
migration suite are written and **NOT RUN**.

**Open with the product owner (DR-177):** a date of birth for a birthday automation; whether switching off
needs `marketing.send`; no backlog when switched on; "e-mail and/or SMS" built as e-mail-else-SMS; the
re-evaluation of a day; booking SMS counted at CM.com's acceptance. **Not confirmed with CM.com:** see DR-177.
