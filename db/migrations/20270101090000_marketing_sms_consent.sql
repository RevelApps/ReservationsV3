-- FEAT-026 (register DR-176, question 2, decided by the product owner 2026-12-12):
-- the opt-out LINK of a campaign or automation SMS (/u/<token>) withdraws
-- marketing SMS only. Booking confirmations and reminders (service SMS) keep
-- arriving. The consent history gets a third kind, `marketing_sms`, written
-- (granted = false, source `unsubscribe`) by that link only. Marketing SMS is
-- withheld while the latest `marketing_sms` event or the latest `sms` event
-- is a no. A STOP reply to the shared number keeps writing `sms` (B36: it stops
-- every SMS from that number). E-mail unsubscribing is unchanged (`marketing`).

-- migrate:up
ALTER TABLE consent_event DROP CONSTRAINT consent_event_kind_check;
ALTER TABLE consent_event ADD CONSTRAINT consent_event_kind_check
  CHECK (kind IN ('marketing', 'sms', 'marketing_sms')) NOT VALID;
ALTER TABLE consent_event VALIDATE CONSTRAINT consent_event_kind_check;
COMMENT ON COLUMN consent_event.kind IS
  'marketing = marketing e-mail; sms = every SMS (STOP reply, staff); marketing_sms = marketing SMS only (the SMS opt-out link, DR-176).';

-- migrate:down
-- Reason (MIGRATION-STANDARD): the old check has no `marketing_sms`. A marketing-SMS withdrawal is kept as the
-- broader SMS withdrawal it was before this decision (kind `sms`, granted = false); nothing is deleted from the
-- consent history.
ALTER TABLE consent_event DROP CONSTRAINT consent_event_kind_check;
UPDATE consent_event SET kind = 'sms' WHERE kind = 'marketing_sms';
ALTER TABLE consent_event ADD CONSTRAINT consent_event_kind_check CHECK (kind IN ('marketing', 'sms'));
COMMENT ON COLUMN consent_event.kind IS NULL;
