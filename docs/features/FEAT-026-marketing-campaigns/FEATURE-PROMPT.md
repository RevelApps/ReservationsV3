# FEAT-026 — Marketing and campaigns (Marketing & campagnes)

Status: **requested** by the product owner on 2026-12-10 ("Maak dus Marketing of
campagnes als tweede module"); **approved** the same day with the answers in the
decision update below. Not handed over, not implemented.
Register: DR-165. SMS provider: DR-166 and
`../../integrations/SMS-PROVIDER-SELECTION.md`.

Origin: a feature comparison with Zenchef on 2026-12-10. Zenchef has a
"Campagnes" module (e-mail and SMS to the guest database). Guestit Book has the
guest database, marketing and SMS consent events, a notification pipeline and an
SMS usage ledger — but sends only service messages about a booking. This feature
adds marketing **as a module of its own** on top of what exists.

---

## v2.0 decision update (2026-12-10)

> **This section takes precedence** over anything below that differs from it.
> Answered by the product owner on 2026-12-10 (registers DR-165, DR-166).

| Open point | Answer (2026-12-10) |
|---|---|
| O1 menu name | **Marketing**, with Campagnes as the first tab |
| O2 soft opt-in | **Built, off by default**; only the owner can switch it on, after a legal review; e-mail only |
| O3 open tracking | **Off by default**; the restaurant can switch it on |
| O4 defaults | **Quiet hours 21:00–09:00, at most 4 marketing messages per guest per 30 days**; both adjustable per organisation |
| O5 e-mail provider | **The same provider as transactional mail**, with a separate marketing stream and sending subdomain |
| O6 pricing | **E-mail campaigns included; SMS charged per message** (cost plus margin) through the existing manual monthly billing (decision B18) |
| O7 WhatsApp | **Later, as a separate feature**; not part of FEAT-026 |
| SMS provider (DR-166) | **CM.com**, Bird as the fallback; one shared Guestit **097 number** so STOP works for marketing SMS, next to the opt-out link that is always included |

---

## 1. What it is (the explanation shown to restaurants)

**Campaigns** send one message — an e-mail or an SMS — to a chosen group of
guests: "everyone who has not visited for three months", "regulars on
Fridays", "guests with a birthday next week". **Automations** send a message
by themselves when something happens, such as a birthday or a first visit.
Only guests who agreed to receive news get marketing; every message says who
sends it and lets the guest unsubscribe in one tap. Afterwards the restaurant
sees who opened, who clicked and — the number that matters — how many
reservations and guests the campaign brought in.

In-app explanation lines (Dutch first; locale keys nl, en, de, fr):

| Screen | Explanation line (nl) |
|---|---|
| Marketing (overview) | `Bereik je gasten met e-mail en sms, en zie wat het oplevert.` |
| Doelgroepen | `Kies wie je bericht krijgt. Alleen gasten die toestemming gaven tellen mee.` |
| Nieuwe campagne | `Schrijf je bericht, kies je doelgroep en verstuur nu of later.` |
| Automatisch | `Berichten die vanzelf gaan, zoals een felicitatie op iemands verjaardag.` |
| Resultaten | `Verstuurd, geopend, geklikt en de reserveringen die het opleverde.` |
| Beheer › Marketing | `Afzender, afmeldtekst, sms-budget en wie mag versturen.` |

## 2. Phasing

| Phase | Delivers | Needs |
|---|---|---|
| **P1 — E-mail campaigns** | Audiences, e-mail composer in the fixed layout, test send, schedule, one-click unsubscribe, results with booking attribution | A marketing e-mail stream at the chosen e-mail provider (DR-06), a separate sending subdomain |
| **P2 — SMS campaigns** | SMS composer with segment count and cost estimate, opt-out link (and STOP where the number allows), budget cap per month | A live SMS provider (DR-166), SMS + marketing consent |
| **P3 — Automations** | Birthday, win-back, thank-you after a first visit, gift-card expiry reminder (FEAT-025) | P1; P2 for SMS automations |

## 3. Consent and the law — the rules the server enforces

The Dutch spam ban (Telecommunicatiewet art. 11.7, supervised by the ACM)
applies to commercial e-mail and SMS:

1. **Consent first.** A guest receives marketing only when their latest
   `ConsentEvent` of kind `marketing` is a grant (for SMS also `sms` must not
   be withdrawn). This is the existing consent model of the data model; the
   booking widget's existing `ask_marketing` setting collects it.
2. **Existing-customer exception (soft opt-in)** — the ACM allows messages to
   existing customers about similar products, if they could object when their
   details were collected and can unsubscribe in every message. This is
   **off by default** and only switchable by the owner after legal review
   (§ 11 O2). When on, it applies to e-mail only and only to guests with a
   real visit (arrived/seated/finished) within the last 24 months.
3. **Every message** names the restaurant as sender and carries a working,
   free, one-step unsubscribe: in e-mail a link plus the `List-Unsubscribe`
   and `List-Unsubscribe-Post` headers (one-click, RFC 8058); in SMS a short
   opt-out link, because an alphanumeric sender cannot receive replies. A
   STOP reply is additionally honoured where the provider gives a reply-capable
   number (the existing STOP handling of block B36).
4. **Unsubscribing** writes a `ConsentEvent` (`granted = false`, new source
   `unsubscribe`) — never deletes or overwrites. It applies to the whole
   organisation (the guest belongs to the organisation, not to one location).
5. **Service messages stay service messages.** Confirmations and reminders
   (block B22b) never carry promotions; marketing never travels through the
   transactional stream.
6. **Proof.** For each recipient the consent event that allowed the send is
   stored with the recipient row.

## 4. Audiences

- Built from filters on existing data, evaluated by the server: last visit
  before/after, number of visits, visited a location, reservation type
  (FEAT-003), day of week, party size, guest attributes (GUEST-002),
  language (FEAT-019), birthday in a window, has an active gift card
  (FEAT-025), spend per visit (only when POS data exists, FEAT-008).
- The audience screen shows the count **after** consent is applied, and how
  many were left out and why (no consent, unsubscribed, no address, merged or
  anonymised guest).
- Saved audiences are definitions, not lists; a campaign takes a **snapshot**
  of recipients at send time.
- Anonymised and merged-away profiles are never selected; the guest merge of
  block B08 keeps the survivor's consent history.

## 5. Composer

- **E-mail**: subject, preview text, heading, body text, one image (file
  storage as FEAT-005), one button (default "Reserveer een tafel" → the booking
  widget with `?ref=campaign` and the campaign id as `source_detail`, the same
  mechanism as FEAT-009's `?ref=google`), placeholders (first name, restaurant,
  location). Rendered into the fixed layout of FEAT-022: **no HTML from users**
  (THREAT-MODEL T13).
- **SMS**: plain text, live character and segment counter (GSM-7 vs UCS-2),
  sender name (alphanumeric, ≤ 11 characters), the opt-out line added
  automatically and counted, cost estimate = recipients × segments × price.
- Optional attachment of an **offer** (SET-004), a **Booking Experience**
  (FEAT-007) or a **gift card product** (FEAT-025) as the call to action —
  read only, no change to those features.
- **Test send** to the sender's own address/number; **preview** per language.

## 6. Sending

- Send now or schedule (the location's zone, ADR 0016; a non-existent local
  time is refused).
- Who may send: `marketing.send` (owner and manager by default); optional
  **approval step** — a campaign drafted by someone without `marketing.send`
  waits for approval.
- The worker sends in batches through the notification pipeline (the one
  notification-sending path of CLAUDE.md § 4.3, extended with a marketing
  stream), with a rate limit per organisation and quiet hours (default no
  sending between 21:00 and 09:00 local time, § 11 O4).
- Frequency cap: a guest receives at most N marketing messages per 30 days
  across all campaigns of the organisation (default 4).
- SMS budget: a monthly cap per location; a campaign that would exceed it
  cannot be sent. SMS usage is recorded in the existing SMS usage ledger with
  a new category `marketing`, so it can be billed separately.
- A failed send never retries forever (the retry policy of block B22b) and
  never touches a reservation.

## 7. Results

Per campaign: recipients, sent, delivered, bounced, unsubscribed, clicked,
**reservations and guests attributed** (bookings through the campaign link
within 14 days, configurable), and revenue **only** from POS payments when
available (as FEAT-009). Opens are shown only when open tracking is switched on
(off by default, § 11 O3), because tracking pixels are disputed under the
ePrivacy rules.

## 8. Screens

| Where | What |
|---|---|
| Main navigation, new item **Marketing** (`marketing.read`) | Tabs: Campagnes, Doelgroepen, Automatisch, Resultaten |
| Campagnes | List with status (concept, gepland, wacht op goedkeuring, verstuurd), *Nieuwe campagne* |
| Composer | Steps: kanaal → doelgroep → bericht → controle & versturen; right side live preview (phone frame for SMS) |
| Doelgroepen | Filter builder with live count and the "left out" breakdown |
| Automatisch (P3) | Cards per automation with a switch, the message and the last results |
| Resultaten | Per campaign and per month |
| **Beheer › Marketing** (new settings section under *Communicatie*) | Sender name and reply-to, footer address, soft opt-in switch (owner, after legal review), quiet hours, frequency cap, SMS budget, approval step |
| Guest profile | Consent history (EXISTING) plus "Ontvangen campagnes" |

New screens in the style of the staff app (prototype v48, FEAT-024), signed
off with screenshots.

## 9. Data and API

New tables (RLS, reversible migrations): `marketing_audience` (definition),
`marketing_campaign` (channel, content per language, status, schedule,
approval), `marketing_recipient` (snapshot row per guest: consent event id,
channel address hash, status, provider message id, clicked, attributed
reservation id), `marketing_automation` (P3), `marketing_unsubscribe_token`
(hashed). `ConsentEvent.source` gains `unsubscribe`. SMS usage ledger gains a
`category`.

Routes (contracts first): audiences CRUD and `POST /marketing/audiences/preview`
(count only), campaigns CRUD, `/test`, `/schedule`, `/approve`, `/cancel`,
`GET /marketing/campaigns/{id}/results`; public
`GET|POST /public/unsubscribe/{token}`; the existing messaging webhook carries
the marketing message reports. Every mutation authorized, idempotent, audited
(no message body or recipient address in the audit).

## 10. Acceptance criteria

1. A guest without a current marketing grant is never in a snapshot (unless
   soft opt-in is on and the guest qualifies) — tested with merged and
   anonymised profiles.
2. One click on the unsubscribe link (and the one-click POST) records an
   unsubscribe event; a second click changes nothing; the next campaign skips
   the guest.
3. Every marketing e-mail carries `List-Unsubscribe` and
   `List-Unsubscribe-Post`; every SMS carries the opt-out line within its
   counted segments.
4. A campaign scheduled at a local time that does not exist (spring DST) is
   refused; quiet hours are respected in the location's zone.
5. The frequency cap and the SMS budget are enforced by the server under
   concurrency (two campaigns started at once).
6. A booking through the campaign link carries the campaign as
   `source_detail` and is counted once in the results.
7. Transactional messages are unaffected (regression on block B22b and B36
   tests).
8. Tenant isolation: audiences, campaigns and unsubscribe tokens of one
   organisation are 404 for another.
9. All visible texts come from the locale files.

## 11. Open points for the product owner

- **O1** Menu name: *Marketing* or *Campagnes*? Proposed: **Marketing**, with
  *Campagnes* as the first tab.
- **O2** Soft opt-in for existing customers: allow at all? Proposed: built but
  off, switchable only after a legal review (register DR-09).
- **O3** Open tracking: off by default? Proposed: yes.
- **O4** Quiet hours and frequency cap defaults (21:00–09:00, 4 per 30 days).
- **O5** E-mail provider for marketing: the same provider as transactional
  mail with a separate stream and subdomain, or a separate marketing provider?
  Proposed: same provider, separate stream and subdomain (protects the
  deliverability of confirmations).
- **O6** Pricing: e-mail campaigns included, SMS at cost plus margin through the
  existing manual monthly billing (decision B18)?
- **O7** WhatsApp as a channel later (CM.com and Bird offer it) — out of scope
  for now.
