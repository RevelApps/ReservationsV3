# Questions for the legal review

Block B26 (register DR-09, DR-106 c). The legal review is a launch step
(`GO-NO-GO.md`): no deletion or anonymisation switch goes on, and no real
guest books, before it is done and the texts below are approved. Each
question names what the product does today, so the reviewer answers against
the built behaviour. Answers go into the register (DR-09) with the
reviewer's name and date.

## Retention and deletion
1. **Guest data, 60 months.** Guests are anonymised 60 months after their
   last activity (`RETENTION_GUEST_MONTHS`, start `last_activity`; decision
   B9). Is 60 months right for a restaurant's guest file, and is the last
   visit the right starting point? Anonymisation, not deletion: name,
   contact details and notes are removed; visit counts stay for statistics.
   Is that sufficient?
2. **Allergies and dietary needs** are health data (GDPR art. 9). There is no
   separate field: staff write them in guest and reservation notes and tags
   (for example the tag "Allergy"), visible to the restaurant's staff. An
   import brings them in only with the Organisation Admin's permission and a
   recorded lawful basis (DR-102). What legal basis applies to staff noting
   them, and what shorter retention, if any?
3. **Audit trail, 60 months** (`RETENTION_AUDIT_MONTHS`). It records who
   changed what, including guest-related changes (no free personal text in
   the summaries). Is 60 months proportionate? Today nothing is deleted; the
   daily job only reports (DR-48).
4. **Expired trials.** A trial lasts 30 days, then 7 days of grace, then the
   organisation is read-only; 90 days later — 97 days after the trial ended —
   an organisation that was not converted is deleted, after notices 30 and 7
   days before (`TRIAL_DELETION`, block B28b). A tombstone remains (name, dates,
   no personal data). Is the procedure and the notice text adequate?
5. **Invoice details** on reservations and guest profiles (name, address,
   email, attention line, VAT and Chamber of Commerce numbers, description;
   FEAT-006) — Guestit makes no invoice. Does statutory bookkeeping
   retention (7 years) apply to Guestit, to the restaurant, or to neither for
   these details?
6. **Attachments** (photos, PDFs of reservations; FEAT-005) can contain
   personal data. They are deleted with the reservation's anonymisation.
   Any further limit?
7. **Sign-ups that never became a restaurant** are removed after 30 days
   (`REGISTRATION_PURGE`). Adequate?

## Roles and agreements
8. **Controller and processor.** The restaurant is the controller of its
   guests' data and Guestit its processor; Guestit is controller of staff
   accounts. Is that the right split? A processing agreement template for
   restaurants is needed — who drafts it?
9. **Sub-processors** (chosen at launch, DR-07, DR-08): hosting, managed
   database, object storage, malware scanner, error monitoring, email, SMS,
   and later the AI provider (DR-23). All in the EU. What must the
   sub-processor list and the processor agreements contain?
10. **Error monitoring** receives error reports with personal data removed
    before sending (messages scrubbed, no request, user or IP data). Is it a
    sub-processor nonetheless?
11. **AI import** (off in production until DR-23): column names and masked
    sample values only, never names, email addresses or phone numbers.
    Requirements before it may be switched on?

## Guests' rights and texts
12. **Privacy notice for guests** on the booking page and in the
    confirmation email — to be written. Who provides it: Guestit (one text),
    or each restaurant (its own, linked)?
13. **Consent:** marketing consent is recorded per guest with history
    (`consent_event`); SMS reminders need consent and an opt-out (DR-06).
    Are the consent texts and the opt-out wording adequate (texts to be
    supplied in Dutch and English)?
14. **Access and erasure requests:** a restaurant can export one guest
    (with the reason recorded) and anonymise them. Is that sufficient to
    answer GDPR art. 15 and 17 requests, and within what time?
15. **No-show fees** are recorded (fee × party size) but never charged by
    Guestit (decision B19). Must the booking page state the fee before
    booking, and in what words?
16. **Data breach procedure:** the incident runbook names the 72-hour duty
    (`runbooks/incident-response.md`). Who notifies the authority — the
    restaurant as controller, with Guestit's help?

## Texts the review must approve before real guests book
- Guest privacy notice (Dutch, English).
- Consent texts: marketing, SMS reminders, dietary data.
- Confirmation, reminder, cancellation and trial notice emails (drafts in
  the locale files; DR-48 item 2).
- Terms for restaurants, including the processing agreement.
