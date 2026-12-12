# SMS provider selection (register DR-06, DR-166)

Research of 2026-12-10, for the real SMS provider behind the provider-neutral
messaging adapter of block B36 (register DR-100), now also needed for SMS
campaigns (FEAT-026 P2). Nothing here is decided; the product owner chooses.
Facts are from the providers' public pages on 2026-12-10 (sources at the end);
anything not found is marked **to verify** — never assumed (CLAUDE.md § 9).

## 1. What our code already expects

Block B36 built everything except the real provider:

| Expectation | Where | Status |
|---|---|---|
| A provider-neutral SMS transport | `packages/backend/src/notifications/messaging.ts` (`MessagingProvider = 'simulated'`) | EXISTING — a real provider is one more value plus a transport |
| Delivery reports by webhook, matched on the provider's message id | `apps/api/src/modules/notifications/messaging/` | EXISTING |
| Webhook authenticity ("signed like the POS intake") | DR-100 (2) | EXISTING for the simulated provider |
| Segment counts per message for the monthly usage ledger | `packages/backend/src/notifications/sms-usage.ts` | EXISTING |
| Inbound STOP replies through a signed inbound webhook | DR-100 (b), (6) | EXISTING; the open point "STOP from an unknown number" waits for the provider |
| Reserved settings `SMS_PROVIDER`, `SMS_PROVIDER_API_KEY`, `SMS_SENDER_ID`, `SMS_WEBHOOK_SECRET` | `.env.example` | reserved |

So the choice is about: EU processing and a DPA, delivery in the Netherlands,
alphanumeric sender, a reply-capable number for STOP, delivery-report webhooks
with a message id, **how webhooks are authenticated**, **whether segments are
reported**, price, and support.

## 2. Two facts that shape the integration

1. **An alphanumeric sender (e.g. "DeKonsument") cannot receive replies.**
   "Reply STOP" only works with a reply-capable number. CM.com states that in
   the Netherlands two-way messaging needs a **097 number**. Consequence:
   - service SMS (reminders) keep the alphanumeric sender and need no STOP
     (they are not marketing; DR-100 (7));
   - marketing SMS (FEAT-026) carry an **opt-out link** (works with any
     sender) and, if a 097 number is taken, also honour STOP.
2. **Marketing SMS and e-mail need prior consent** under Telecommunicatiewet
   art. 11.7 (ACM), with an existing-customer exception for similar products,
   and every commercial message must contain a quick, free way to
   unsubscribe. FEAT-026 § 3 enforces this in the server.

## 3. Candidates

| | **CM.com** (Breda, NL) | **Spryng** (NL) | **Bird** (formerly MessageBird, NL origin) | **Brevo** (FR) | **Twilio** (US) |
|---|---|---|---|---|---|
| Fit for Dutch restaurants | Dutch, direct operator connections; also e-mail, WhatsApp, voice | Dutch, Benelux focus; ISO 27001 + NEN 7510 | Large platform; SMS, e-mail, WhatsApp | E-mail marketing platform with SMS; one tool for campaigns | Global; EU region available — **to verify** for our DPA |
| Price per SMS to NL | Not public: "one fixed price per country", **no monthly costs**, volume discount from 50,000 | Indication **€ 0.07** on its pricing page, no start-up costs, from 100 SMS | Not reliably public; quote needed | SMS credits bought separately; NL price **to verify** | Public per-country list — **to verify** |
| Delivery-report webhook | Yes (JSON/XML), status 0 accepted, 1 rejected, 2 delivered, 3 failed | Yes — **to verify** fields | Yes | Yes (`webUrl` per message, or account webhook) | Yes |
| Webhook authenticity | **No signature documented**: verify by CM.com's IP ranges (31.169.56.0/21, 85.119.48.0/21, 188.94.184.0/22) | **to verify** | **HMAC-SHA256** (`webhook-id`, `webhook-timestamp`, `webhook-signature`), 5-minute window, dedupe on id | **to verify** | HMAC signature header |
| Message id in report | `reference` = **our own** reference set when sending (good fit: we send our notification id) | **to verify** | Yes | Yes | Yes |
| Segments in report | **Not in the report** — count at send time (GSM-7/UCS-2) and reconcile with the invoice | **to verify** | **to verify** | **to verify** | Yes (`NumSegments`) |
| Inbound / STOP | Inbound webhook (JSON) with a 097 number | **to verify** | Inbound with a long code | Not found for SMS | Yes, with a number; EU numbers have rules |
| Marketing campaigns built in | Yes (Mobile Marketing Cloud) — we build our own (FEAT-026) | No | Yes | Yes — its core | No |

## Decision (2026-12-10)

The product owner chose **CM.com**, with **Bird** as the fallback, and **one
shared Guestit 097 number** for STOP (register DR-166). The two adaptations in
§ 4 are approved with that choice. Next: test account, quote and DPA (§ 5).

## 4. Recommendation (as presented)

**Shortlist CM.com first, Bird second; ask both for a test account and a
quote.**

- **CM.com** suits Guestit best commercially and legally: Dutch company, EU
  processing, direct operator connections, 097 numbers for two-way, and the
  same supplier can later carry WhatsApp (FEAT-026 O7). Two adaptations to our
  design, both small:
  1. **Authenticity**: CM.com documents IP allowlisting, not a signature. Use
     the IP ranges **plus** a long random secret in the webhook URL path
     (`/integrations/messaging/cm/webhook/<secret>`), compared in constant
     time. This changes DR-100 (2) from "signed" to "authenticated"; needs the
     product owner's approval.
  2. **Segments**: count segments ourselves when sending (the encoding rules
     are fixed) and store them on the notification; reconcile the monthly
     ledger with CM.com's invoice. Changes DR-100 (4) "segments from the first
     report" to "segments at send, reconciled".
- **Bird** fits the existing code most directly (HMAC-signed webhooks exactly
  like our design). Before choosing it, verify the Dutch price, the DPA and
  EU data location, and the segment field.
- **Spryng** is a good transactional-only option (certifications, simple
  pricing) if two-way and marketing are not needed; verify webhooks first.
- **Brevo** only if the product owner wants e-mail and SMS marketing from one
  marketing tool instead of building FEAT-026 on our own pipeline — that would
  move guest data to a third-party marketing platform and is not proposed.

## 5. What has to happen before the first real SMS

1. Product owner: choose the provider (DR-166), sign the DPA, request a sender
   name and (for STOP) a 097 number.
2. Development: add the provider as a `MessagingProvider` value with its
   transport, its webhook verification and its report mapping, behind
   `MESSAGING_PROVIDER`; contract tests against recorded provider examples.
3. Staging (DR-07): a real delivery test to Dutch numbers on KPN, VodafoneZiggo
   and Odido; a STOP test; a month-end ledger reconciliation against the
   invoice (DR-06 "billing reconciliation").
4. Only then switch production on (CLAUDE.md § 7: production switches stay off
   until the provider is verified).

## 6. CM.com adapter as built (FEAT-026 P2, 2026-12-12; register DR-176)

`packages/backend/src/notifications/cm-sms.ts`, behind `MESSAGING_PROVIDER=cm` with
`SMS_PROVIDER_API_KEY` (the product token) and `SMS_SENDER_ID` (the default sender). It uses
`fetch` only; its unit tests use a fake fetch and CM.com is never called from tests.

**Confirmed from CM.com's developer documentation (checked 2026-12-12), and what the adapter does:**

- `POST https://gw.messaging.cm.com/v1.0/message`, JSON, product token in the
  `X-CM-PRODUCTTOKEN` header (the token in the body is deprecated);
- the body `messages.msg[]` with `from`, `to[].number`, `body {type: "auto", content}`,
  `reference`, `allowedChannels ["SMS"]` and `minimum/maximumNumberOfMessageParts` (we allow 1–8);
- the answer holds `errorCode` (0 = OK) and per message `status` (`Accepted`/`Rejected`),
  `parts` and `messageErrorCode`; HTTP 200 can still hold a rejected message, 400 means the
  whole request failed. The adapter treats a network failure, a timeout (15 s) or a 5xx as
  retryable and any rejection as final (`provider_rejected`), logging only codes;
- acceptance is not delivery; status reports carry our `reference` and a status code, no part
  count and no signature (IP ranges only), one webhook URL per account, retried for days;
- segments are counted by us at send (`parts` from the answer when present), as approved with
  DR-166 (DR-100 4).

**Not confirmed — to verify on the test account before staging (DR-07):**

- whether `to.number` accepts `+31…`; the documentation's examples use `0031…`, which the adapter
  sends;
- the maximum length of `reference` (we send the notification id, a 36-character UUID);
- whether replies to the shared 097 number reach an inbound webhook as documented, and in what
  shape (STOP for campaigns depends on it);
- the Dutch price per segment (the code uses a placeholder of EUR 0.09, `MARKETING_SMS_PRICE_MILLIS`);
- the IP ranges at the time of go-live.

**Not built yet:** the CM.com status-report and inbound mapping (the messaging webhook still accepts
only the simulated provider). Until then, with `cm`, campaign results show *sent* only and STOP
replies do not arrive; production stays off (§ 5).

## Sources (checked 2026-12-10)

- CM.com SMS pricing (NL): https://www.cm.com/nl-nl/prijzen/sms/
- CM.com status reports: https://developers.cm.com/messaging/docs/incoming-status-report
- CM.com inbound messages: https://developers.cm.com/messaging/docs/incoming-messages
- CM.com sender ID rules (097 for two-way): https://knowledgecenter.cm.com/knowledge-center/communications-platform/sms/is-it-possible-to-use-a-custom-sender-name-sender-
- Spryng pricing: https://spryng.nl/en/pricing
- Bird webhooks: https://bird.com/docs/guides/webhooks
- Bird on alphanumeric senders: https://bird.com/explained/sms/what-is-an-alphanumeric-sender-id
- Brevo transactional SMS: https://developers.brevo.com/docs/transactional-sms-endpoints
- Twilio NL guidelines: https://www.twilio.com/en-us/guidelines/nl/sms
- ACM, spam in advertising: https://www.acm.nl/nl/verkoop-aan-consumenten/reclame-en-verleiden/spam-voorkomen-uw-reclame
