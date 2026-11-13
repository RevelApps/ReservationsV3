-- migrate:up
-- Block B13 — reservation domain and lifecycle (RES-001, RES-003..007,
-- RES-014; decisions B3, B13, B19; register DR-62).
--
-- Expand only: new nullable or defaulted columns on `reservation` (block B12
-- created its capacity core) and one new table.
--
--   reservation — the second axis, visit status (expected, arrived, seated,
--     done) with its moments; the guest link (matching arrives in block B15);
--     language, occasion, reservation type (its table arrives in block B29),
--     source detail; the deposit-ready fields (nothing is ever charged in
--     V1, decision B19); the no-show moment and the recorded fee (RES-005).
--   location_reservation_settings — the online maximum party size, whether
--     larger online parties may send a request (RES-014), and the no-show fee
--     per guest. Block B22 adds the route and screen (register DR-62).
--
-- The table a reservation sits at is never a column: it is the active
-- table_assignment (ADR 0004).

ALTER TABLE reservation
  ADD COLUMN guest_id uuid,
  ADD COLUMN visit_status text NOT NULL DEFAULT 'expected',
  ADD COLUMN arrived_at timestamptz,
  ADD COLUMN seated_at timestamptz,
  ADD COLUMN left_at timestamptz,
  ADD COLUMN language text NOT NULL DEFAULT 'nl',
  ADD COLUMN occasion text,
  ADD COLUMN reservation_type_id uuid,
  ADD COLUMN source_detail text,
  ADD COLUMN deposit_required boolean NOT NULL DEFAULT false,
  ADD COLUMN deposit_amount numeric(10, 2),
  ADD COLUMN deposit_currency text,
  ADD COLUMN deposit_status text NOT NULL DEFAULT 'none',
  ADD COLUMN no_show_at timestamptz,
  ADD COLUMN no_show_fee numeric(10, 2),
  ADD COLUMN no_show_fee_currency text,
  ADD CONSTRAINT reservation_guest_fkey FOREIGN KEY (organisation_id, guest_id)
    REFERENCES guest (organisation_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT reservation_visit_status_check CHECK (visit_status IN ('expected', 'arrived', 'seated', 'done')),
  -- Only a confirmed reservation is visited; a request, cancellation or no-show stays expected.
  ADD CONSTRAINT reservation_visit_live_check CHECK (visit_status = 'expected' OR booking_status = 'confirmed'),
  ADD CONSTRAINT reservation_left_check CHECK ((visit_status = 'done') = (left_at IS NOT NULL)),
  ADD CONSTRAINT reservation_language_check CHECK (language IN ('nl', 'en')),
  ADD CONSTRAINT reservation_occasion_check CHECK (occasion IS NULL OR length(occasion) BETWEEN 1 AND 200),
  ADD CONSTRAINT reservation_source_detail_check CHECK (source_detail IS NULL OR source_detail ~ '^[a-z0-9_.-]{1,50}$'),
  ADD CONSTRAINT reservation_deposit_status_check CHECK (deposit_status IN ('none', 'required', 'waived')),
  -- Waived means it was required and then waived: both keep the amount (decision B19).
  ADD CONSTRAINT reservation_deposit_check CHECK (
    (deposit_status = 'none' AND NOT deposit_required AND deposit_amount IS NULL AND deposit_currency IS NULL)
    OR (deposit_status IN ('required', 'waived') AND deposit_required
        AND deposit_amount > 0 AND deposit_currency ~ '^[A-Z]{3}$')),
  ADD CONSTRAINT reservation_no_show_check CHECK ((booking_status = 'no_show') = (no_show_at IS NOT NULL)),
  ADD CONSTRAINT reservation_no_show_fee_check CHECK (
    (no_show_fee IS NULL AND no_show_fee_currency IS NULL)
    OR (booking_status = 'no_show' AND no_show_fee > 0 AND no_show_fee_currency ~ '^[A-Z]{3}$'));

CREATE INDEX reservation_guest_idx ON reservation (guest_id) WHERE guest_id IS NOT NULL;
-- The auto-checkout job looks for seated guests per location.
CREATE INDEX reservation_seated_idx ON reservation (location_id, start_at) WHERE visit_status = 'seated';

COMMENT ON COLUMN reservation.visit_status IS 'The visit axis, separate from booking_status (RES-006): expected, arrived, seated, done. done records left_at; the table is free from left_at plus turn time.';
COMMENT ON COLUMN reservation.left_at IS 'When the table was given free (visit done). Earlier than the planned end frees the table early; the auto-checkout job records the planned end.';
COMMENT ON COLUMN reservation.deposit_status IS 'Deposit-ready only (decision B19): none, required or waived. No code path charges or refunds money in V1.';
COMMENT ON COLUMN reservation.no_show_fee IS 'The fee recorded when marked a no-show: the location''s fee per guest times the party size (RES-005). Recorded, never charged.';
COMMENT ON COLUMN reservation.reservation_type_id IS 'The reservation type (decision B13); its table and foreign key arrive in block B29.';

CREATE TABLE location_reservation_settings (
  location_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  online_max_party integer NOT NULL DEFAULT 10,
  group_requests_enabled boolean NOT NULL DEFAULT true,
  no_show_fee_per_guest numeric(10, 2),
  no_show_fee_currency text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_reservation_settings_pkey PRIMARY KEY (location_id),
  CONSTRAINT location_reservation_settings_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT location_reservation_settings_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT location_reservation_settings_max_party_check CHECK (online_max_party BETWEEN 1 AND 1000),
  CONSTRAINT location_reservation_settings_fee_check CHECK (
    (no_show_fee_per_guest IS NULL AND no_show_fee_currency IS NULL)
    OR (no_show_fee_per_guest > 0 AND no_show_fee_currency ~ '^[A-Z]{3}$')),
  CONSTRAINT location_reservation_settings_version_check CHECK (version >= 1)
);
COMMENT ON TABLE location_reservation_settings IS 'Reservation rules of a location (SET-001, SET-007 in part; register DR-62): the online maximum party, large-party requests on or off, the no-show fee per guest (null = off). Absent row = defaults. Scope: organisation_id + location_id.';

CREATE TRIGGER location_reservation_settings_set_updated_at BEFORE UPDATE ON location_reservation_settings
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();

ALTER TABLE location_reservation_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY location_reservation_settings_tenant_isolation ON location_reservation_settings
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON location_reservation_settings FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS location_reservation_settings;
DROP INDEX IF EXISTS reservation_seated_idx;
DROP INDEX IF EXISTS reservation_guest_idx;
ALTER TABLE reservation
  DROP CONSTRAINT IF EXISTS reservation_no_show_fee_check,
  DROP CONSTRAINT IF EXISTS reservation_no_show_check,
  DROP CONSTRAINT IF EXISTS reservation_deposit_check,
  DROP CONSTRAINT IF EXISTS reservation_deposit_status_check,
  DROP CONSTRAINT IF EXISTS reservation_source_detail_check,
  DROP CONSTRAINT IF EXISTS reservation_occasion_check,
  DROP CONSTRAINT IF EXISTS reservation_language_check,
  DROP CONSTRAINT IF EXISTS reservation_left_check,
  DROP CONSTRAINT IF EXISTS reservation_visit_live_check,
  DROP CONSTRAINT IF EXISTS reservation_visit_status_check,
  DROP CONSTRAINT IF EXISTS reservation_guest_fkey,
  DROP COLUMN IF EXISTS no_show_fee_currency,
  DROP COLUMN IF EXISTS no_show_fee,
  DROP COLUMN IF EXISTS no_show_at,
  DROP COLUMN IF EXISTS deposit_status,
  DROP COLUMN IF EXISTS deposit_currency,
  DROP COLUMN IF EXISTS deposit_amount,
  DROP COLUMN IF EXISTS deposit_required,
  DROP COLUMN IF EXISTS source_detail,
  DROP COLUMN IF EXISTS reservation_type_id,
  DROP COLUMN IF EXISTS occasion,
  DROP COLUMN IF EXISTS language,
  DROP COLUMN IF EXISTS left_at,
  DROP COLUMN IF EXISTS seated_at,
  DROP COLUMN IF EXISTS arrived_at,
  DROP COLUMN IF EXISTS visit_status,
  DROP COLUMN IF EXISTS guest_id;
