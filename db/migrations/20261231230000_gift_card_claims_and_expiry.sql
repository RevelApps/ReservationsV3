-- FEAT-025 P1 slice 3: packages booked through the widget, expiry and the
-- expiry reminder (registers DR-164, DR-170).
--
-- 1. gift_card_product.reservation_type_id: the reservation type a package is
--    booked with (FEAT-003), at its own location only (a deleted type is
--    cleared, never blocked: FEAT-003 deletes unused types); expiry_reminder: the
--    reminder e-mail 30 days before the last day (default on).
-- 2. gift_card.reminded_for: the last day a reminder was sent for, so an
--    extended card is reminded again and a card never twice for one date.
-- 3. reservation_gift_card: a package reserved for a reservation (redeemed
--    when the guest is seated, released when the booking is cancelled) or a
--    gift card noted on it. One per reservation; a package is reserved by at
--    most one live claim.
-- 4. notification template gift_card_expiry_reminder (subject: the card).
-- 5. public_request kinds gift_card_check (the widget's code check) and
--    gift_card_miss (a code that matched nothing, counted per IP).
-- 6. app_gift_card_locations(): the locations the sweep visits; ids and the
--    zone only, across organisations (as app_auto_checkout_locations).

-- migrate:up
ALTER TABLE gift_card_product
  ADD COLUMN reservation_type_id uuid,
  ADD COLUMN expiry_reminder boolean NOT NULL DEFAULT true,
  ADD CONSTRAINT gift_card_product_reservation_type_fkey
    FOREIGN KEY (reservation_type_id) REFERENCES reservation_type (id) ON DELETE SET NULL,
  ADD CONSTRAINT gift_card_product_reservation_type_check
    CHECK (reservation_type_id IS NULL OR (kind = 'package' AND location_id IS NOT NULL));
CREATE INDEX gift_card_product_reservation_type_idx ON gift_card_product (reservation_type_id)
  WHERE reservation_type_id IS NOT NULL;
COMMENT ON COLUMN gift_card_product.reservation_type_id IS
  'FEAT-025: the reservation type a package is booked with through the widget; a location''s own package only.';
COMMENT ON COLUMN gift_card_product.expiry_reminder IS
  'FEAT-025: send the buyer a reminder 30 days before the card''s last day (default on).';

ALTER TABLE gift_card ADD COLUMN reminded_for date;
COMMENT ON COLUMN gift_card.reminded_for IS
  'FEAT-025: the expires_on a reminder was sent for; a system field, not versioned.';

CREATE TABLE reservation_gift_card (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  gift_card_id uuid NOT NULL,
  kind text NOT NULL,
  status text NOT NULL,
  entry_id uuid,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT reservation_gift_card_pkey PRIMARY KEY (id),
  CONSTRAINT reservation_gift_card_organisation_fkey
    FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_gift_card_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_gift_card_reservation_fkey
    FOREIGN KEY (reservation_id) REFERENCES reservation (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_gift_card_card_fkey FOREIGN KEY (gift_card_id) REFERENCES gift_card (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_gift_card_entry_fkey FOREIGN KEY (entry_id) REFERENCES gift_card_entry (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_gift_card_reservation_key UNIQUE (reservation_id),
  CONSTRAINT reservation_gift_card_kind_check CHECK (kind IN ('package', 'gift_card')),
  CONSTRAINT reservation_gift_card_status_check CHECK (
    (kind = 'package' AND status IN ('reserved', 'redeemed', 'released'))
    OR (kind = 'gift_card' AND status = 'noted')),
  CONSTRAINT reservation_gift_card_entry_check CHECK ((status = 'redeemed') = (entry_id IS NOT NULL))
);
COMMENT ON TABLE reservation_gift_card IS
  'FEAT-025: a package reserved for a reservation, or a gift card noted on it (DR-170). Scope: organisation_id, location_id.';
CREATE UNIQUE INDEX reservation_gift_card_live_key ON reservation_gift_card (gift_card_id)
  WHERE status = 'reserved';
CREATE INDEX reservation_gift_card_card_idx ON reservation_gift_card (gift_card_id);
CREATE INDEX reservation_gift_card_organisation_idx ON reservation_gift_card (organisation_id);
CREATE INDEX reservation_gift_card_location_idx ON reservation_gift_card (location_id) WHERE status = 'reserved';
CREATE INDEX reservation_gift_card_entry_idx ON reservation_gift_card (entry_id) WHERE entry_id IS NOT NULL;
ALTER TABLE reservation_gift_card ENABLE ROW LEVEL SECURITY;
CREATE POLICY reservation_gift_card_tenant_isolation ON reservation_gift_card
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE, TRUNCATE ON reservation_gift_card FROM guestit_app;

ALTER TABLE notification DROP CONSTRAINT notification_gift_card_template_check;
ALTER TABLE notification ADD CONSTRAINT notification_gift_card_template_check CHECK (
  (gift_card_id IS NOT NULL) = (template IN ('gift_card_voucher', 'gift_card_expiry_reminder'))) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_gift_card_template_check;
ALTER TABLE notification DROP CONSTRAINT notification_template_check;
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request', 'staff_reply', 'gift_card_voucher', 'gift_card_expiry_reminder')) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_template_check;

ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view', 'gift_card_check', 'gift_card_miss'));

CREATE FUNCTION app_gift_card_locations()
RETURNS TABLE (organisation_id uuid, location_id uuid, timezone text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT l.organisation_id, l.id, l.timezone
  FROM public.location l
  WHERE l.archived_at IS NULL
    AND (EXISTS (SELECT 1 FROM public.gift_card c WHERE c.location_id = l.id AND c.status = 'active')
         OR EXISTS (SELECT 1 FROM public.reservation_gift_card g WHERE g.location_id = l.id AND g.status = 'reserved'))
  ORDER BY l.id
$$;
COMMENT ON FUNCTION app_gift_card_locations() IS
  'FEAT-025: the locations with an active card or a reserved package, for the gift card sweep; ids and the zone only.';
REVOKE ALL ON FUNCTION app_gift_card_locations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_gift_card_locations() TO guestit_app;

-- migrate:down
-- Reminder e-mails and the counters of the new kinds are removed with the
-- columns and constraints they need; the claims table goes with its rows
-- (a booking keeps its reservation; only the package link is lost).
DROP FUNCTION app_gift_card_locations();
DELETE FROM public_request WHERE kind IN ('gift_card_check', 'gift_card_miss');
ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view'));
DELETE FROM notification WHERE template = 'gift_card_expiry_reminder';
ALTER TABLE notification DROP CONSTRAINT notification_template_check;
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request', 'staff_reply', 'gift_card_voucher'));
ALTER TABLE notification DROP CONSTRAINT notification_gift_card_template_check;
ALTER TABLE notification ADD CONSTRAINT notification_gift_card_template_check CHECK (
  (gift_card_id IS NOT NULL) = (template = 'gift_card_voucher'));
DROP TABLE reservation_gift_card;
ALTER TABLE gift_card DROP COLUMN reminded_for;
ALTER TABLE gift_card_product
  DROP COLUMN expiry_reminder,
  DROP COLUMN reservation_type_id;
