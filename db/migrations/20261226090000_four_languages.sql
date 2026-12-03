-- migrate:up
-- FEAT-019 (handover-003, CHG-002; register DR-138): Dutch, English, German and
-- French, and the guest chooses. Expand only: every language column accepts the
-- four languages; a location gets a default language (Dutch, as before); texts a
-- restaurant writes for guests get per-language translations. No stored value
-- changes. Constraints are added NOT VALID and then validated (MIGRATION-STANDARD 7).

ALTER TABLE user_ DROP CONSTRAINT user__locale_check;
ALTER TABLE user_ ADD CONSTRAINT user__locale_check CHECK (locale IN ('nl', 'en', 'de', 'fr')) NOT VALID;
ALTER TABLE user_ VALIDATE CONSTRAINT user__locale_check;

ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_locale_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_locale_check CHECK (locale IN ('nl', 'en', 'de', 'fr')) NOT VALID;
ALTER TABLE email_outbox VALIDATE CONSTRAINT email_outbox_locale_check;

ALTER TABLE guest DROP CONSTRAINT guest_language_check;
ALTER TABLE guest ADD CONSTRAINT guest_language_check
  CHECK (language IS NULL OR language IN ('nl', 'en', 'de', 'fr')) NOT VALID;
ALTER TABLE guest VALIDATE CONSTRAINT guest_language_check;

ALTER TABLE reservation DROP CONSTRAINT reservation_language_check;
ALTER TABLE reservation ADD CONSTRAINT reservation_language_check CHECK (language IN ('nl', 'en', 'de', 'fr')) NOT VALID;
ALTER TABLE reservation VALIDATE CONSTRAINT reservation_language_check;

ALTER TABLE notification_template DROP CONSTRAINT notification_template_locale_check;
ALTER TABLE notification_template ADD CONSTRAINT notification_template_locale_check
  CHECK (locale IN ('nl', 'en', 'de', 'fr')) NOT VALID;
ALTER TABLE notification_template VALIDATE CONSTRAINT notification_template_locale_check;

ALTER TABLE notification DROP CONSTRAINT notification_language_check;
ALTER TABLE notification ADD CONSTRAINT notification_language_check CHECK (language IN ('nl', 'en', 'de', 'fr')) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_language_check;

ALTER TABLE waitlist_entry DROP CONSTRAINT waitlist_entry_language_check;
ALTER TABLE waitlist_entry ADD CONSTRAINT waitlist_entry_language_check
  CHECK (language IN ('nl', 'en', 'de', 'fr')) NOT VALID;
ALTER TABLE waitlist_entry VALIDATE CONSTRAINT waitlist_entry_language_check;

ALTER TABLE registration DROP CONSTRAINT registration_locale_check;
ALTER TABLE registration ADD CONSTRAINT registration_locale_check CHECK (locale IN ('nl', 'en', 'de', 'fr')) NOT VALID;
ALTER TABLE registration VALIDATE CONSTRAINT registration_locale_check;

-- The location's default language: the first language of a new staff member and
-- of the guest pages when neither the embed nor the browser names a supported one.
ALTER TABLE location ADD COLUMN default_language text NOT NULL DEFAULT 'nl';
ALTER TABLE location ADD CONSTRAINT location_default_language_check
  CHECK (default_language IN ('nl', 'en', 'de', 'fr'));

-- Restaurant-authored guest texts per language: {"de": {"name": "…"}, …}. A
-- missing translation falls back to the stored text, written in the location's
-- default language; nothing is machine-translated.
ALTER TABLE reservation_type ADD COLUMN translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE reservation_type ADD CONSTRAINT reservation_type_translations_check
  CHECK (jsonb_typeof(translations) = 'object');
ALTER TABLE offer ADD COLUMN translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE offer ADD CONSTRAINT offer_translations_check CHECK (jsonb_typeof(translations) = 'object');
ALTER TABLE booking_experience ADD COLUMN translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE booking_experience ADD CONSTRAINT booking_experience_translations_check
  CHECK (jsonb_typeof(translations) = 'object');

-- migrate:down
-- Rolling back narrows the languages again: rows written in German or French
-- fall back to English, the nearest language the previous version can send.
ALTER TABLE booking_experience DROP COLUMN translations;
ALTER TABLE offer DROP COLUMN translations;
ALTER TABLE reservation_type DROP COLUMN translations;
ALTER TABLE location DROP COLUMN default_language;

ALTER TABLE registration DROP CONSTRAINT registration_locale_check;
UPDATE registration SET locale = 'en' WHERE locale IN ('de', 'fr');
ALTER TABLE registration ADD CONSTRAINT registration_locale_check CHECK (locale IN ('nl', 'en'));

ALTER TABLE waitlist_entry DROP CONSTRAINT waitlist_entry_language_check;
UPDATE waitlist_entry SET language = 'en' WHERE language IN ('de', 'fr');
ALTER TABLE waitlist_entry ADD CONSTRAINT waitlist_entry_language_check CHECK (language IN ('nl', 'en'));

ALTER TABLE notification DROP CONSTRAINT notification_language_check;
UPDATE notification SET language = 'en' WHERE language IN ('de', 'fr');
ALTER TABLE notification ADD CONSTRAINT notification_language_check CHECK (language IN ('nl', 'en'));

ALTER TABLE notification_template DROP CONSTRAINT notification_template_locale_check;
DELETE FROM notification_template WHERE locale IN ('de', 'fr');
ALTER TABLE notification_template ADD CONSTRAINT notification_template_locale_check CHECK (locale IN ('nl', 'en'));

ALTER TABLE reservation DROP CONSTRAINT reservation_language_check;
UPDATE reservation SET language = 'en' WHERE language IN ('de', 'fr');
ALTER TABLE reservation ADD CONSTRAINT reservation_language_check CHECK (language IN ('nl', 'en'));

ALTER TABLE guest DROP CONSTRAINT guest_language_check;
UPDATE guest SET language = 'en' WHERE language IN ('de', 'fr');
ALTER TABLE guest ADD CONSTRAINT guest_language_check CHECK (language IS NULL OR language IN ('nl', 'en'));

ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_locale_check;
UPDATE email_outbox SET locale = 'en' WHERE locale IN ('de', 'fr');
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_locale_check CHECK (locale IN ('nl', 'en'));

ALTER TABLE user_ DROP CONSTRAINT user__locale_check;
UPDATE user_ SET locale = 'en' WHERE locale IN ('de', 'fr');
ALTER TABLE user_ ADD CONSTRAINT user__locale_check CHECK (locale IN ('nl', 'en'));
