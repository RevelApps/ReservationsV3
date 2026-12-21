-- DR-194 (j), Codex round 2 on import-complete, point 2 (the lead, 2026-12-20):
-- a consent is given for a contact. When staff change a guest's email address
-- or phone number, the marketing consent of that channel that is in force is
-- withdrawn in the same transaction: a new event with the source
-- `contact_changed` (`marketing` for an email, `marketing_sms` for a phone).
-- Expand-only: the source check of consent_event allows one more value.
--
-- DR-194 (j), the Codex review of 0fb2c210, point 1 (the lead, 2026-12-20): a
-- consent decision belongs to the contact it was given for, not to whatever
-- contact the profile has later. consent_event records that contact itself,
-- as a key: email_key and phone_key. The organisation-wide opt-out checks
-- read these keys, so an opt-out stays with the old address after a change
-- and the new address does not inherit it. Existing events are backfilled
-- from the profile's current contact: the best approximation, since earlier
-- contacts were not kept.
--
-- The Codex review of 9ce42f96, points 2 and 3 (the lead, 2026-12-20): the
-- database fills no key itself. Every writer records the contact it acted on
-- (a booking: what the booking carried; an unsubscribe: the address or number
-- the message went to, kept on its token; staff and imports: the profile's
-- contact at that moment; contact_changed: the old contact). A trigger
-- refuses a yes without the key of its channel, so no writer can forget it;
-- a no without a key still binds its own profile, and (the lead, 2026-12-21) the
-- trigger gives such a no the key of its profile's current contact, if any.
--
-- The Codex review of 221fb1e3, point 3 (the lead, 2026-12-20): no plain
-- address or number in the consent history. A key is the sha256 (hex) of the
-- normalised contact, made in one place only: consent_email_key() (lower and
-- trimmed, as guest.email_key) and consent_phone_key() (the E.164 number as
-- the guest profile stores it). Every check compares key with key, the
-- application never hashes itself. Anonymising a guest clears the keys of its
-- yes events (they would keep a trace of the person) and keeps those of its
-- no events: the suppression of an opt-out (legitimate interest: never mail
-- that contact again).
--
-- The Codex review of 9ce42f96, point 6 (the lead, 2026-12-20): the
-- application has no update right on consent_event at all. Anonymisation
-- clears keys through app_clear_consent_grant_keys (SECURITY DEFINER), which
-- touches only the keys of yes events of the given profiles and their merge
-- family, in the caller's organisation; a no's keys cannot be changed.

-- migrate:up
ALTER TABLE consent_event DROP CONSTRAINT consent_event_source_check;
ALTER TABLE consent_event ADD CONSTRAINT consent_event_source_check
  CHECK (source IN ('staff', 'booking', 'import', 'guest', 'unsubscribe', 'import_rollback', 'contact_changed'))
  NOT VALID;
ALTER TABLE consent_event VALIDATE CONSTRAINT consent_event_source_check;

CREATE FUNCTION consent_email_key(email text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  RETURN encode(sha256(convert_to(lower(btrim(email)), 'UTF8')), 'hex');
CREATE FUNCTION consent_phone_key(phone text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  RETURN encode(sha256(convert_to(phone, 'UTF8')), 'hex');

ALTER TABLE consent_event ADD COLUMN email_key text, ADD COLUMN phone_key text;
COMMENT ON COLUMN consent_event.email_key IS
  'DR-194 (j): the key (consent_email_key, sha256) of the address the decision was given for; the organisation-wide opt-out checks read it. Events before 20270108100000: the profile''s address then. Cleared on a yes when the guest is anonymised.';
COMMENT ON COLUMN consent_event.phone_key IS
  'DR-194 (j): the key (consent_phone_key, sha256) of the number the decision was given for; the organisation-wide opt-out checks read it. Events before 20270108100000: the profile''s number then. Cleared on a yes when the guest is anonymised.';
UPDATE consent_event c SET email_key = consent_email_key(g.email_key), phone_key = consent_phone_key(g.phone)
  FROM guest g
  WHERE g.id = c.guest_id AND g.organisation_id = c.organisation_id;
-- The key of the address or number a campaign message went to: its unsubscribe binds that contact.
ALTER TABLE marketing_unsubscribe_token ADD COLUMN contact_key text;
COMMENT ON COLUMN marketing_unsubscribe_token.contact_key IS
  'DR-194 (j): the key (consent_email_key or consent_phone_key) of the address or number the message went to; NULL for a token minted before 20270108100000.';
CREATE INDEX consent_event_email_key_idx ON consent_event (organisation_id, email_key) WHERE email_key IS NOT NULL;
CREATE INDEX consent_event_phone_key_idx ON consent_event (organisation_id, phone_key) WHERE phone_key IS NOT NULL;
-- Anonymisation clears the keys of a yes (eraseGuestTraces), through this function only: the application role
-- may not update consent_event. The organisation is the caller's tenant context; without one nothing happens.
CREATE FUNCTION app_clear_consent_grant_keys(p_guest_ids uuid[]) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH RECURSIVE family(id) AS (
    SELECT g.id FROM public.guest g
      WHERE g.organisation_id = public.app_current_organisation_id() AND g.id = ANY (p_guest_ids)
    UNION
    SELECT g.id FROM public.guest g JOIN family f ON g.merged_into_id = f.id
      WHERE g.organisation_id = public.app_current_organisation_id()
  ), cleared AS (
    UPDATE public.consent_event c SET email_key = NULL, phone_key = NULL
      WHERE c.organisation_id = public.app_current_organisation_id()
        AND c.guest_id IN (SELECT id FROM family) AND c.granted
        AND (c.email_key IS NOT NULL OR c.phone_key IS NOT NULL)
      RETURNING 1
  )
  SELECT count(*)::integer FROM cleared
$$;
COMMENT ON FUNCTION app_clear_consent_grant_keys(uuid[]) IS
  'DR-194 (j): anonymisation clears the contact keys of the yes events of these guests and their merge family, in the current organisation; the keys of a no (the suppression) stay.';
REVOKE ALL ON FUNCTION app_clear_consent_grant_keys(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_clear_consent_grant_keys(uuid[]) TO guestit_app;

-- A yes names its contact: `marketing` an address or a number, `review_email` an address, the SMS kinds a number.
-- DR-194 (j) item 17, the safety net (the lead, 2026-12-21): a no that arrives with no key at all gets, for the
-- same channels, the key of its profile's current contact (when the profile has one), so it binds that address
-- or number too: it can only block too much, never too little. A no that carries a key is left as it is
-- (contact_changed and a STOP pass the old contact explicitly); a no whose profile has no contact stays local.
CREATE FUNCTION consent_event_contact_keys() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  profile_email_key text;
  profile_phone_key text;
BEGIN
  IF NOT NEW.granted AND NEW.email_key IS NULL AND NEW.phone_key IS NULL THEN
    SELECT consent_email_key(g.email_key), consent_phone_key(g.phone) INTO profile_email_key, profile_phone_key
      FROM guest g WHERE g.id = NEW.guest_id AND g.organisation_id = NEW.organisation_id;
    IF NEW.kind IN ('marketing', 'review_email') THEN
      NEW.email_key := profile_email_key;
    END IF;
    IF NEW.kind <> 'review_email' THEN
      NEW.phone_key := profile_phone_key;
    END IF;
  END IF;
  IF NEW.granted AND (CASE NEW.kind
      WHEN 'marketing' THEN NEW.email_key IS NULL AND NEW.phone_key IS NULL
      WHEN 'review_email' THEN NEW.email_key IS NULL
      ELSE NEW.phone_key IS NULL
    END) THEN
    RAISE EXCEPTION 'consent_event: a yes (%) without the key of its contact', NEW.kind
      USING ERRCODE = 'check_violation';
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
ALTER TABLE marketing_unsubscribe_token DROP COLUMN contact_key;
DROP INDEX consent_event_email_key_idx;
DROP FUNCTION app_clear_consent_grant_keys(uuid[]);
ALTER TABLE consent_event DROP COLUMN phone_key, DROP COLUMN email_key;
DROP FUNCTION consent_phone_key(text);
DROP FUNCTION consent_email_key(text);
-- Reason (MIGRATION-STANDARD): the old check has no `contact_changed`; the withdrawal stays (granted = false) and is
-- labelled `staff`, the person whose change made it. Not reversible: up does not tell these from staff's own.
ALTER TABLE consent_event DROP CONSTRAINT consent_event_source_check;
UPDATE consent_event SET source = 'staff' WHERE source = 'contact_changed';
ALTER TABLE consent_event ADD CONSTRAINT consent_event_source_check
  CHECK (source IN ('staff', 'booking', 'import', 'guest', 'unsubscribe', 'import_rollback'));
