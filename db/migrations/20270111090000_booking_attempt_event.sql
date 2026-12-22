-- migrate:up
-- FEAT-039 (DR-199): booking analysis, phase 1 of the revenue manager brief.
--
--   booking_attempt_event — the steps of one widget attempt, from opening the
--     widget to a confirmed booking. The widget reports what only it sees; the
--     server records the searches it answers and the bookings it makes. An
--     attempt is a random id the page makes. No names, contact details, free
--     text, payment data, IP addresses or device fingerprints: the device is a
--     category from the screen width. Insert-only; a repeated event id or a
--     second confirmation of the same reservation changes nothing.
--   public_request — the rate-limit kind `attempt_event`.

CREATE TABLE booking_attempt_event (
  event_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  query_id uuid,
  kind text NOT NULL,
  occurred_at timestamptz NOT NULL,
  device text NOT NULL,
  surface text,
  measure_version text NOT NULL,
  service_date date,
  party_size smallint,
  preference text,
  desired_time time,
  offered_times time[],
  day_status text,
  withheld jsonb,
  chosen_time time,
  error_code text,
  reservation_id uuid,
  booking_status text,
  CONSTRAINT booking_attempt_event_pkey PRIMARY KEY (event_id),
  CONSTRAINT booking_attempt_event_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT booking_attempt_event_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT booking_attempt_event_kind_check CHECK (kind IN (
    'widget_opened', 'preference_selected', 'availability_requested', 'availability_returned', 'offer_viewed',
    'slot_selected', 'form_started', 'booking_submitted', 'booking_confirmed', 'booking_failed', 'technical_error',
    'calendar_opened', 'week_browsed', 'all_times_opened', 'party_too_large')),
  CONSTRAINT booking_attempt_event_device_check CHECK (device IN ('mobile', 'tablet', 'desktop', 'unknown')),
  CONSTRAINT booking_attempt_event_surface_check CHECK (surface IS NULL OR surface IN ('embed', 'page')),
  CONSTRAINT booking_attempt_event_preference_check CHECK (preference IS NULL OR preference IN ('explicit', 'period', 'unknown')),
  CONSTRAINT booking_attempt_event_party_check CHECK (party_size IS NULL OR party_size BETWEEN 1 AND 1000),
  CONSTRAINT booking_attempt_event_offered_check CHECK (offered_times IS NULL OR cardinality(offered_times) <= 200),
  CONSTRAINT booking_attempt_event_error_check CHECK (error_code IS NULL OR error_code ~ '^[a-z0-9_.-]{1,40}$'),
  CONSTRAINT booking_attempt_event_day_status_check CHECK (day_status IS NULL OR day_status ~ '^[a-z_]{1,20}$'),
  CONSTRAINT booking_attempt_event_withheld_check CHECK (withheld IS NULL OR jsonb_typeof(withheld) = 'object'),
  CONSTRAINT booking_attempt_event_version_check CHECK (measure_version ~ '^[A-Za-z0-9_.-]{1,40}$'),
  CONSTRAINT booking_attempt_event_booking_check CHECK (
    (kind = 'booking_confirmed') = (reservation_id IS NOT NULL)
    AND (booking_status IS NULL OR booking_status IN ('confirmed', 'request')))
);
COMMENT ON TABLE booking_attempt_event IS 'The steps of a widget attempt (FEAT-039; DR-199): a random attempt id, no personal data, no IP, no fingerprint. Insert-only. Scope: organisation_id + location_id.';
COMMENT ON COLUMN booking_attempt_event.occurred_at IS 'When the server received the step (UTC); local analysis uses the location''s time zone.';
COMMENT ON COLUMN booking_attempt_event.withheld IS 'availability_returned only: per reason the arrival times the online channel left out (FEAT-039). Never shown to a guest.';
COMMENT ON COLUMN booking_attempt_event.reservation_id IS 'booking_confirmed only: the reservation this attempt made. A reservation is linked to one attempt.';
-- One attempt per reservation: a repeated confirmation is ignored.
CREATE UNIQUE INDEX booking_attempt_event_reservation_key ON booking_attempt_event (location_id, reservation_id)
  WHERE reservation_id IS NOT NULL;
CREATE INDEX booking_attempt_event_attempt_idx ON booking_attempt_event (location_id, attempt_id);
CREATE INDEX booking_attempt_event_location_time_idx ON booking_attempt_event (location_id, occurred_at);
ALTER TABLE booking_attempt_event ENABLE ROW LEVEL SECURITY;
CREATE POLICY booking_attempt_event_tenant_isolation ON booking_attempt_event
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE UPDATE, DELETE ON booking_attempt_event FROM guestit_app;

ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view', 'gift_card_check', 'gift_card_miss',
                    'shop_view', 'shop_order', 'shop_status', 'payment_exchange',
                    'unsubscribe_view', 'unsubscribe', 'campaign_click', 'campaign_image', 'cm_webhook',
                    'attempt_event'));

-- migrate:down
DELETE FROM public_request WHERE kind = 'attempt_event';
ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view', 'gift_card_check', 'gift_card_miss',
                    'shop_view', 'shop_order', 'shop_status', 'payment_exchange',
                    'unsubscribe_view', 'unsubscribe', 'campaign_click', 'campaign_image', 'cm_webhook'));
DROP TABLE booking_attempt_event;
