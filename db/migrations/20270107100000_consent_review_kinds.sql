-- DR-194: consent to review requests, separate from marketing consent. Two
-- more consent kinds: `review_email` (the guest may be asked by e-mail to
-- review a visit) and `review_sms` (the same by SMS; stored, not used to send).
-- Written as a yes by an import (Zenchef "Mail optin review", "SMS optin
-- review"), under the DR-187 rules; a later no is a withdrawal that the review
-- request respects. Neither kind ever counts as, or derives from, `marketing`
-- or `marketing_sms`. Expand-only: the kind check allows two more values.

-- migrate:up
ALTER TABLE consent_event DROP CONSTRAINT consent_event_kind_check;
ALTER TABLE consent_event ADD CONSTRAINT consent_event_kind_check
  CHECK (kind IN ('marketing', 'sms', 'marketing_sms', 'review_email', 'review_sms')) NOT VALID;
ALTER TABLE consent_event VALIDATE CONSTRAINT consent_event_kind_check;
COMMENT ON COLUMN consent_event.kind IS
  'marketing = marketing e-mail; sms = every SMS (STOP reply, staff); marketing_sms = marketing SMS only (the SMS opt-out link, DR-176); review_email, review_sms = review requests (DR-194).';

-- migrate:down
-- Reason (MIGRATION-STANDARD; DR-194, Codex review of e960dd01, point 6): consent evidence is never erased. While
-- review consent events exist (a yes of an import, a later withdrawal) this down step fails and changes nothing;
-- the events stay. Without them the old check comes back.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM consent_event WHERE kind IN ('review_email', 'review_sms')) THEN
    RAISE EXCEPTION 'review consent events exist: the review consent kinds cannot be removed (consent evidence stays)';
  END IF;
END
$$;
ALTER TABLE consent_event DROP CONSTRAINT consent_event_kind_check;
ALTER TABLE consent_event ADD CONSTRAINT consent_event_kind_check
  CHECK (kind IN ('marketing', 'sms', 'marketing_sms'));
COMMENT ON COLUMN consent_event.kind IS
  'marketing = marketing e-mail; sms = every SMS (STOP reply, staff); marketing_sms = marketing SMS only (the SMS opt-out link, DR-176).';
