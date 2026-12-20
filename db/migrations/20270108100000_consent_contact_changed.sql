-- DR-194 (j), Codex round 2 on import-complete, point 2 (the lead, 2026-12-20):
-- a consent is given for a contact. When staff change a guest's email address
-- or phone number, the marketing consent of that channel that is in force is
-- withdrawn in the same transaction: a new event with the source
-- `contact_changed` (`marketing` for an email, `marketing_sms` for a phone).
-- Expand-only: the source check of consent_event allows one more value.
--
-- DR-194 (j), the Codex review of 0fb2c210, point 1 (the lead, 2026-12-20): a
-- consent decision belongs to the contact it was given for, not to whatever
-- contact the profile has later. consent_event records that contact itself:
-- email_key (the address normalised as guest.email_key: lower(btrim(email)))
-- and phone_key (the E.164 number). The organisation-wide opt-out checks read
-- these keys, so an opt-out stays with the old address after a change and the
-- new address does not inherit it. A trigger fills both from the profile when
-- the writer sets neither (every writer but `contact_changed`, which records
-- the contact the withdrawn consent was given for: the old one). Existing
-- events are backfilled from the profile's current contact: the best
-- approximation, since earlier contacts were not kept.

-- migrate:up
ALTER TABLE consent_event DROP CONSTRAINT consent_event_source_check;
ALTER TABLE consent_event ADD CONSTRAINT consent_event_source_check
  CHECK (source IN ('staff', 'booking', 'import', 'guest', 'unsubscribe', 'import_rollback', 'contact_changed'))
  NOT VALID;
ALTER TABLE consent_event VALIDATE CONSTRAINT consent_event_source_check;

ALTER TABLE consent_event ADD COLUMN email_key text, ADD COLUMN phone_key text;
COMMENT ON COLUMN consent_event.email_key IS
  'DR-194 (j): the address the decision was given for, normalised as guest.email_key; the organisation-wide opt-out checks read it. Events before 20270108100000: the profile''s address then.';
COMMENT ON COLUMN consent_event.phone_key IS
  'DR-194 (j): the number (E.164) the decision was given for; the organisation-wide opt-out checks read it. Events before 20270108100000: the profile''s number then.';
UPDATE consent_event c SET email_key = g.email_key, phone_key = g.phone
  FROM guest g
  WHERE g.id = c.guest_id AND g.organisation_id = c.organisation_id;
CREATE INDEX consent_event_email_key_idx ON consent_event (organisation_id, email_key) WHERE email_key IS NOT NULL;
CREATE INDEX consent_event_phone_key_idx ON consent_event (organisation_id, phone_key) WHERE phone_key IS NOT NULL;

-- The profile's contact when the event is written, unless the writer recorded one (SECURITY INVOKER: the
-- writer's tenant context and row-level security apply).
CREATE FUNCTION consent_event_contact_keys() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.email_key IS NULL AND NEW.phone_key IS NULL THEN
    SELECT g.email_key, g.phone INTO NEW.email_key, NEW.phone_key
      FROM guest g
      WHERE g.id = NEW.guest_id AND g.organisation_id = NEW.organisation_id;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER consent_event_contact_keys BEFORE INSERT ON consent_event
  FOR EACH ROW EXECUTE FUNCTION consent_event_contact_keys();

-- migrate:down
-- Reason (MIGRATION-STANDARD): the keys go with their columns; the checks before this migration read the
-- profile's current contact again.
DROP TRIGGER consent_event_contact_keys ON consent_event;
DROP FUNCTION consent_event_contact_keys();
DROP INDEX consent_event_phone_key_idx;
DROP INDEX consent_event_email_key_idx;
ALTER TABLE consent_event DROP COLUMN phone_key, DROP COLUMN email_key;
-- Reason (MIGRATION-STANDARD): the old check has no `contact_changed`; the withdrawal stays (granted = false) and is
-- labelled `staff`, the person whose change made it. Not reversible: up does not tell these from staff's own.
ALTER TABLE consent_event DROP CONSTRAINT consent_event_source_check;
UPDATE consent_event SET source = 'staff' WHERE source = 'contact_changed';
ALTER TABLE consent_event ADD CONSTRAINT consent_event_source_check
  CHECK (source IN ('staff', 'booking', 'import', 'guest', 'unsubscribe', 'import_rollback'));
