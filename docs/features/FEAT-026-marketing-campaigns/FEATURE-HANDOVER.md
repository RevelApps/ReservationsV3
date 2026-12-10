# FEAT-026 — Handover specification

**Feature ID:** FEAT-026 — Marketing and campaigns (Marketing & campagnes)
**Version:** 0.1 (requested 2026-12-10)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** — product owner 2026-12-10 (O1–O7 answered; SMS provider CM.com with a shared 097 number) |
| Handover status | Handed over 2026-12-10 (product owner in chat) |
| Implementation status | Not started |
| Register | DR-165 (scope and phasing), DR-166 (SMS provider), DR-06 (providers) |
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
| 11 | SMS usage ledger category `marketing` | MODIFIED | `sms-usage.ts` |
| 12 | SMS composer, segment counter, budget cap | NEW — P2 | |
| 13 | Campaign attribution via `?ref=campaign` | NEW | `source_detail`, same mechanism as FEAT-009 |
| 14 | Results and reports | NEW | reporting module |
| 15 | Automations (birthday, win-back, thank-you, gift-card expiry) | NEW — P3 | |
| 16 | Settings section Beheer › Marketing | NEW | |
| 17 | Permissions `marketing.read`, `marketing.edit`, `marketing.send`, `marketing.settings` | NEW | FEAT-015 overrides apply |
| 18 | Offers, Booking Experiences, gift cards as call to action | UNCHANGED | read only (SET-004, FEAT-007, FEAT-025) |
| 19 | Confirmations, reminders, waitlist messages | UNCHANGED | block B22b; regression tests must stay green |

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
