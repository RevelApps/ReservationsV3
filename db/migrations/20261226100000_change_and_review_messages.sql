-- migrate:up
-- FEAT-019 item 7 (handover-003; register DR-138 e, DR-148): two new guest
-- messages. "change" goes out when staff move a confirmed reservation to another
-- date or time (a switch, on by default); "review_request" goes out by e-mail
-- three hours after the visit, only when the location switched it on and gave a
-- review link (off by default). Expand only; no stored value changes.

ALTER TABLE notification_template DROP CONSTRAINT notification_template_key_check;
ALTER TABLE notification_template ADD CONSTRAINT notification_template_key_check CHECK (key IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request')) NOT VALID;
ALTER TABLE notification_template VALIDATE CONSTRAINT notification_template_key_check;

ALTER TABLE notification DROP CONSTRAINT notification_template_check;
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request')) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_template_check;

ALTER TABLE location_reservation_settings
  ADD COLUMN change_email_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN review_request_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN review_link text,
  ADD CONSTRAINT location_reservation_settings_review_link_check
    CHECK (review_link IS NULL OR (review_link ~ '^https://[^[:space:]]+$' AND length(review_link) <= 500)),
  ADD CONSTRAINT location_reservation_settings_review_request_check
    CHECK (NOT review_request_enabled OR review_link IS NOT NULL);

-- migrate:down
-- Rolling back removes the two messages: their texts and log rows go, because
-- the previous version cannot name them.
ALTER TABLE location_reservation_settings
  DROP CONSTRAINT location_reservation_settings_review_request_check,
  DROP CONSTRAINT location_reservation_settings_review_link_check,
  DROP COLUMN review_link,
  DROP COLUMN review_request_enabled,
  DROP COLUMN change_email_enabled;

ALTER TABLE notification DROP CONSTRAINT notification_template_check;
DELETE FROM notification WHERE template IN ('change', 'review_request');
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer'));

ALTER TABLE notification_template DROP CONSTRAINT notification_template_key_check;
DELETE FROM notification_template WHERE key IN ('change', 'review_request');
ALTER TABLE notification_template ADD CONSTRAINT notification_template_key_check CHECK (key IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer'));
