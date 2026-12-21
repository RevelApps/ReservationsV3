-- migrate:up
-- ZC item 6: staff propose another time for a booking request; the guest
-- accepts it from the manage link, which moves and confirms the request in one
-- step. The proposal lives on the request only: a CHECK keeps it there and a
-- trigger clears it whenever the status or the arrival changes (confirm,
-- cancel, a staff move, a guest change, the acceptance itself). No capacity is
-- held for it. A new guest message `time_proposal` carries it.
ALTER TABLE reservation ADD COLUMN proposed_start_at timestamptz;
ALTER TABLE reservation ADD CONSTRAINT reservation_proposal_request_check
  CHECK (proposed_start_at IS NULL OR booking_status = 'request') NOT VALID;
ALTER TABLE reservation VALIDATE CONSTRAINT reservation_proposal_request_check;
COMMENT ON COLUMN reservation.proposed_start_at IS
  'ZC item 6: the arrival staff proposed for this request, or null. Cleared when the booking status or the arrival changes.';

CREATE FUNCTION app_reservation_clear_proposal() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.booking_status IS DISTINCT FROM OLD.booking_status OR NEW.start_at IS DISTINCT FROM OLD.start_at THEN
    NEW.proposed_start_at := NULL;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER reservation_clear_proposal BEFORE UPDATE OF booking_status, start_at ON reservation
  FOR EACH ROW EXECUTE FUNCTION app_reservation_clear_proposal();

ALTER TABLE notification_template DROP CONSTRAINT notification_template_key_check;
ALTER TABLE notification_template ADD CONSTRAINT notification_template_key_check CHECK (key IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request', 'time_proposal')) NOT VALID;
ALTER TABLE notification_template VALIDATE CONSTRAINT notification_template_key_check;

ALTER TABLE notification DROP CONSTRAINT notification_template_check;
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request', 'staff_reply', 'gift_card_voucher', 'gift_card_expiry_reminder',
  'marketing_campaign', 'time_proposal')) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_template_check;

-- migrate:down
-- Reason (MIGRATION-STANDARD): proposal messages and their own templates cannot be kept without the template
-- key; only they (and the provider reports on them) are removed.
DELETE FROM delivery_event WHERE notification_id IN (SELECT id FROM notification WHERE template = 'time_proposal');
DELETE FROM notification WHERE template = 'time_proposal';
DELETE FROM notification_template WHERE key = 'time_proposal';
ALTER TABLE notification DROP CONSTRAINT notification_template_check;
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request', 'staff_reply', 'gift_card_voucher', 'gift_card_expiry_reminder',
  'marketing_campaign'));
ALTER TABLE notification_template DROP CONSTRAINT notification_template_key_check;
ALTER TABLE notification_template ADD CONSTRAINT notification_template_key_check CHECK (key IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request'));
DROP TRIGGER reservation_clear_proposal ON reservation;
DROP FUNCTION app_reservation_clear_proposal();
ALTER TABLE reservation DROP CONSTRAINT reservation_proposal_request_check;
ALTER TABLE reservation DROP COLUMN proposed_start_at;
