# FEAT-026 — Handover specification

**Feature ID:** FEAT-026 — Marketing and campaigns (Marketing & campagnes)
**Version:** 0.2 (P1 built 2026-12-12)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** — product owner 2026-12-10 (O1–O7 answered; SMS provider CM.com with a shared 097 number) |
| Handover status | Handed over 2026-12-10 (product owner in chat) |
| Implementation status | **P1 (e-mail campaigns) built** on branch `feature/FEAT-026-marketing`, not merged; integration, tenant-isolation, security and concurrency suites written and NOT RUN (no PostgreSQL on the build machine). P2 (SMS) and P3 (automations) not started |
| Register | DR-165 (scope and phasing), DR-166 (SMS provider), DR-175 (sender and P1 interpretations), DR-06 (providers) |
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
| 11 | SMS usage ledger category `marketing` | MODIFIED — P2 | `sms-usage.ts`; not changed in P1 |
| 12 | SMS composer, segment counter, budget cap | NEW — P2 | |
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
