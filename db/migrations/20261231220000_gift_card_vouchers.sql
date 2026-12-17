-- FEAT-025 P1 slice 2: the voucher of a gift card or package (registers DR-164,
-- DR-168).
--
-- 1. notification.gift_card_id: the voucher e-mail is a notification of its
--    own kind (`gift_card_voucher`) whose subject is a gift card instead of a
--    reservation or a waitlist entry; exactly one subject per row, except the
--    staff reply, which keeps its reservation. The worker reads the buyer's
--    address and opens the sealed code when it sends; the row holds the
--    masked address only.
-- 2. public_request kind `voucher_view`: the public voucher page and its QR
--    image are rate limited per IP like the manage link.
-- 3. app_resolve_gift_card_token(hash): the public voucher page's lookup
--    before any tenant context exists (as app_resolve_manage_token); ids
--    only. A cancelled card answers nothing (the page is 404).

-- migrate:up
ALTER TABLE notification ADD COLUMN gift_card_id uuid;
ALTER TABLE notification
  ADD CONSTRAINT notification_gift_card_fkey FOREIGN KEY (gift_card_id) REFERENCES gift_card (id) ON DELETE RESTRICT;
ALTER TABLE notification DROP CONSTRAINT notification_subject_check;
ALTER TABLE notification ADD CONSTRAINT notification_subject_check CHECK (
  (reservation_id IS NOT NULL)::int + (waitlist_entry_id IS NOT NULL)::int + (gift_card_id IS NOT NULL)::int = 1) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_subject_check;
ALTER TABLE notification ADD CONSTRAINT notification_gift_card_template_check CHECK (
  (gift_card_id IS NOT NULL) = (template = 'gift_card_voucher')) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_gift_card_template_check;
ALTER TABLE notification DROP CONSTRAINT notification_template_check;
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request', 'staff_reply', 'gift_card_voucher')) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_template_check;
CREATE INDEX notification_gift_card_idx ON notification (gift_card_id) WHERE gift_card_id IS NOT NULL;
COMMENT ON COLUMN notification.gift_card_id IS
  'FEAT-025: the gift card of a voucher e-mail (template gift_card_voucher); the code is opened from gift_card.code_sealed when it is sent, never stored here (DR-168).';

ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view'));

CREATE FUNCTION app_resolve_gift_card_token(p_token_hash bytea)
RETURNS TABLE (organisation_id uuid, location_id uuid, gift_card_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT c.organisation_id, c.location_id, c.id
  FROM public.gift_card c
  WHERE c.public_token_hash = p_token_hash AND c.status <> 'cancelled'
$$;
COMMENT ON FUNCTION app_resolve_gift_card_token(bytea) IS
  'FEAT-025: the public voucher page''s lookup by the hash of its link token; ids only, a cancelled card is not found.';
REVOKE ALL ON FUNCTION app_resolve_gift_card_token(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_gift_card_token(bytea) TO guestit_app;

-- migrate:down
DROP FUNCTION app_resolve_gift_card_token(bytea);
DELETE FROM public_request WHERE kind = 'voucher_view';
ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event'));
DROP INDEX notification_gift_card_idx;
ALTER TABLE notification DROP CONSTRAINT notification_template_check;
ALTER TABLE notification DROP CONSTRAINT notification_gift_card_template_check;
ALTER TABLE notification DROP CONSTRAINT notification_subject_check;
-- Reason (MIGRATION-STANDARD): the voucher e-mails cannot be kept without their subject; only they are removed.
DELETE FROM notification WHERE gift_card_id IS NOT NULL;
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request', 'staff_reply'));
ALTER TABLE notification ADD CONSTRAINT notification_subject_check CHECK ((reservation_id IS NULL) <> (waitlist_entry_id IS NULL));
ALTER TABLE notification DROP COLUMN gift_card_id;
