-- Capacity, concurrency and holds (block B12; CAP-001..009; decisions B11,
-- B14, T11; ADR 0003, ADR 0004; PRODUCT-DECISIONS §4; registers DR-04,
-- DR-21, DR-60).
--
-- 1. Forward:
--    location_capacity_settings — the location-wide service limit used by
--      services with capacity `inherit`, arrival pacing, the overbooking master
--      switch and the hold length (no row = all limits off, holds 10 minutes);
--    arrival_window — arrival limits for a time window per weekday (CAP-005);
--    reservation — the capacity core of the reservation (register DR-60):
--      block B13 adds the remaining fields of docs/database/DATA-MODEL.md;
--    table_assignment — the single source of a reservation's table (ADR 0004),
--      at most one active row per reservation;
--    table_occupancy — one row per physical table of an active assignment,
--      over the stay plus turn time; an exclusion constraint makes double
--      occupancy impossible, also through combinations (CAP-003);
--    capacity_lock — one row per (location, service day, service) that a
--      capacity write locks FOR UPDATE, in a fixed order (ADR 0003);
--    capacity_hold — short-lived holds (T11; durations DR-04);
--    app_release_expired_holds(now) for the platform job.
-- 2. Backward compatibility: new tables and a new function only.
-- 3. Rollback: drops them. Only safe before production reservations exist;
--    afterwards a roll-forward.
-- 4. Data volume: empty tables. 5. Locking: none on existing objects.
-- 6. Indexes: reservation (location_id, business_date), (location_id,
--    start_at); one active assignment per reservation; occupancy exclusion
--    index (table_id, occupied); holds still claiming capacity per
--    (location_id, business_date).
-- 7. Constraints: scope columns NOT NULL; composite foreign keys keep every
--    reference inside its location; RESTRICT keeps a zone, table or
--    combination with reservations or holds from being deleted (register
--    DR-56); exactly one seat per assignment; status from the list;
--    party size ≥ 1; a hold is consumed or released at most once.
--    Reservations are cancelled, never deleted (the application may not
--    delete them, nor assignments).
-- 8. Deployment order: migration before the code that uses it.
-- 9. Recoverability: one transaction (dbmate default).

-- migrate:up
CREATE TABLE location_capacity_settings (
  location_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  service_cap integer,
  arrival_slot_minutes integer NOT NULL DEFAULT 15,
  arrival_max_per_slot integer,
  overbooking_enabled boolean NOT NULL DEFAULT false,
  hold_minutes integer NOT NULL DEFAULT 10,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_capacity_settings_pkey PRIMARY KEY (location_id),
  CONSTRAINT location_capacity_settings_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT location_capacity_settings_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT location_capacity_settings_service_cap_check CHECK (service_cap IS NULL OR service_cap BETWEEN 1 AND 100000),
  CONSTRAINT location_capacity_settings_slot_check CHECK (arrival_slot_minutes IN (5, 10, 15, 20, 30, 60)),
  CONSTRAINT location_capacity_settings_max_per_slot_check CHECK (arrival_max_per_slot IS NULL OR arrival_max_per_slot BETWEEN 1 AND 10000),
  CONSTRAINT location_capacity_settings_hold_minutes_check CHECK (hold_minutes BETWEEN 1 AND 60),
  CONSTRAINT location_capacity_settings_version_check CHECK (version >= 1)
);
COMMENT ON TABLE location_capacity_settings IS 'Location-wide capacity settings (block B12; DR-60): service_cap is the limit of services with capacity inherit (null = none); arrival pacing per slot (null = none); overbooking master switch (CAP-004); hold length (DR-04). No row = all limits off, holds 10 minutes.';

CREATE TABLE arrival_window (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  weekday smallint NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  max_guests integer NOT NULL,
  position integer NOT NULL,
  CONSTRAINT arrival_window_pkey PRIMARY KEY (id),
  CONSTRAINT arrival_window_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT arrival_window_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT arrival_window_weekday_check CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT arrival_window_times_check CHECK (end_time >= start_time),
  CONSTRAINT arrival_window_max_guests_check CHECK (max_guests BETWEEN 1 AND 10000)
);
COMMENT ON TABLE arrival_window IS 'Maximum arriving guests within a window (both ends inclusive) on one weekday; inside it the window replaces the per-slot pacing (CAP-005). Scope: organisation_id + location_id.';
CREATE INDEX arrival_window_location_idx ON arrival_window (location_id, weekday, position);

CREATE TABLE reservation (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  start_at timestamptz NOT NULL,
  business_date date NOT NULL,
  time_zone text NOT NULL,
  duration_min integer NOT NULL,
  party_size integer NOT NULL,
  zone_id uuid NOT NULL,
  booking_status text NOT NULL DEFAULT 'confirmed',
  channel text NOT NULL,
  source text NOT NULL,
  request_id text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  CONSTRAINT reservation_pkey PRIMARY KEY (id),
  CONSTRAINT reservation_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT reservation_location_request_id_key UNIQUE (location_id, request_id),
  CONSTRAINT reservation_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_zone_fkey FOREIGN KEY (location_id, zone_id) REFERENCES zone (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT reservation_duration_check CHECK (duration_min BETWEEN 1 AND 1440),
  CONSTRAINT reservation_party_size_check CHECK (party_size BETWEEN 1 AND 1000),
  CONSTRAINT reservation_booking_status_check CHECK (booking_status IN ('confirmed', 'request', 'cancelled', 'no_show')),
  CONSTRAINT reservation_channel_check CHECK (channel IN ('online', 'counter')),
  CONSTRAINT reservation_source_check CHECK (source IN ('widget', 'google', 'thefork', 'phone', 'walkin', 'manual')),
  CONSTRAINT reservation_cancelled_check CHECK ((booking_status = 'cancelled') = (cancelled_at IS NOT NULL)),
  CONSTRAINT reservation_request_id_check CHECK (request_id IS NULL OR length(request_id) BETWEEN 1 AND 200),
  CONSTRAINT reservation_version_check CHECK (version >= 1)
);
COMMENT ON TABLE reservation IS 'The booking (capacity core, block B12; block B13 adds the remaining fields). confirmed and request count toward capacity (decision B14). The table comes only from the active table_assignment (ADR 0004). Scope: organisation_id + location_id.';
CREATE INDEX reservation_location_business_date_idx ON reservation (location_id, business_date);
CREATE INDEX reservation_location_start_idx ON reservation (location_id, start_at);

CREATE TABLE table_assignment (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  table_id uuid,
  combination_id uuid,
  state text NOT NULL DEFAULT 'final',
  locked boolean NOT NULL DEFAULT false,
  origin text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  turn_minutes integer NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  deactivated_at timestamptz,
  CONSTRAINT table_assignment_pkey PRIMARY KEY (id),
  CONSTRAINT table_assignment_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT table_assignment_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT table_assignment_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT table_assignment_reservation_fkey FOREIGN KEY (location_id, reservation_id) REFERENCES reservation (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT table_assignment_table_fkey FOREIGN KEY (location_id, table_id) REFERENCES floor_table (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT table_assignment_combination_fkey FOREIGN KEY (location_id, combination_id) REFERENCES table_combination (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT table_assignment_seat_check CHECK ((table_id IS NULL) <> (combination_id IS NULL)),
  CONSTRAINT table_assignment_state_check CHECK (state IN ('provisional', 'final')),
  CONSTRAINT table_assignment_origin_check CHECK (origin IN ('staff', 'engine', 'optimizer', 'import', 'pos')),
  CONSTRAINT table_assignment_period_check CHECK (ends_at > starts_at),
  CONSTRAINT table_assignment_turn_check CHECK (turn_minutes BETWEEN 0 AND 240),
  CONSTRAINT table_assignment_active_check CHECK (active = (deactivated_at IS NULL))
);
COMMENT ON TABLE table_assignment IS 'The single source of a reservation''s table or combination (ADR 0004): at most one active row per reservation; history as inactive rows. Written only by the assignment service. Scope: organisation_id + location_id.';
CREATE UNIQUE INDEX table_assignment_one_active_idx ON table_assignment (reservation_id) WHERE active;
CREATE INDEX table_assignment_table_idx ON table_assignment (table_id) WHERE table_id IS NOT NULL;
CREATE INDEX table_assignment_combination_idx ON table_assignment (combination_id) WHERE combination_id IS NOT NULL;

CREATE TABLE table_occupancy (
  assignment_id uuid NOT NULL,
  table_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  occupied tstzrange NOT NULL,
  CONSTRAINT table_occupancy_pkey PRIMARY KEY (assignment_id, table_id),
  CONSTRAINT table_occupancy_assignment_fkey FOREIGN KEY (location_id, assignment_id) REFERENCES table_assignment (location_id, id) ON DELETE CASCADE,
  CONSTRAINT table_occupancy_table_fkey FOREIGN KEY (location_id, table_id) REFERENCES floor_table (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT table_occupancy_occupied_check CHECK (NOT isempty(occupied) AND lower_inc(occupied) AND NOT upper_inc(occupied)),
  CONSTRAINT table_occupancy_no_overlap_excl EXCLUDE USING gist (table_id WITH =, occupied WITH &&)
);
COMMENT ON TABLE table_occupancy IS 'The physical tables an active assignment holds, over [start, end + turn time): a combination holds each of its tables. The exclusion constraint makes double occupancy impossible, also under a race (CAP-003). Rows exist only for active assignments. Scope: organisation_id + location_id.';

CREATE TABLE capacity_lock (
  location_id uuid NOT NULL,
  service_day date NOT NULL,
  service_ref uuid NOT NULL,
  organisation_id uuid NOT NULL,
  CONSTRAINT capacity_lock_pkey PRIMARY KEY (location_id, service_day, service_ref),
  CONSTRAINT capacity_lock_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT capacity_lock_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT
);
COMMENT ON TABLE capacity_lock IS 'Lock rows of the capacity domain (ADR 0003): a capacity write locks every operational service touching its time range, in the order (service_day, service_ref). service_ref is the service id, or the nil UUID for an override outside every service. Scope: organisation_id + location_id.';

CREATE TABLE capacity_hold (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  business_date date NOT NULL,
  service_id uuid,
  start_at timestamptz NOT NULL,
  duration_min integer NOT NULL,
  party_size integer NOT NULL,
  zone_id uuid NOT NULL,
  table_id uuid,
  combination_id uuid,
  channel text NOT NULL,
  created_by uuid,
  widget_session_id text,
  expires_at timestamptz NOT NULL,
  consumed_by_reservation_id uuid,
  consumed_at timestamptz,
  released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT capacity_hold_pkey PRIMARY KEY (id),
  CONSTRAINT capacity_hold_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT capacity_hold_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT capacity_hold_zone_fkey FOREIGN KEY (location_id, zone_id) REFERENCES zone (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT capacity_hold_table_fkey FOREIGN KEY (location_id, table_id) REFERENCES floor_table (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT capacity_hold_combination_fkey FOREIGN KEY (location_id, combination_id) REFERENCES table_combination (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT capacity_hold_reservation_fkey FOREIGN KEY (location_id, consumed_by_reservation_id) REFERENCES reservation (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT capacity_hold_seat_check CHECK (table_id IS NULL OR combination_id IS NULL),
  CONSTRAINT capacity_hold_duration_check CHECK (duration_min BETWEEN 1 AND 1440),
  CONSTRAINT capacity_hold_party_size_check CHECK (party_size BETWEEN 1 AND 1000),
  CONSTRAINT capacity_hold_channel_check CHECK (channel IN ('online', 'counter')),
  CONSTRAINT capacity_hold_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT capacity_hold_consumed_check CHECK ((consumed_by_reservation_id IS NULL) = (consumed_at IS NULL)),
  CONSTRAINT capacity_hold_once_check CHECK (consumed_at IS NULL OR released_at IS NULL)
);
COMMENT ON TABLE capacity_hold IS 'A short-lived hold on capacity while a booking is completed (T11; DR-04): counts until consumed, released or expired; an expired hold stops counting at expires_at, before the release job runs. Scope: organisation_id + location_id.';
CREATE INDEX capacity_hold_live_idx ON capacity_hold (location_id, business_date)
  WHERE consumed_at IS NULL AND released_at IS NULL;
CREATE INDEX capacity_hold_expiry_idx ON capacity_hold (expires_at)
  WHERE consumed_at IS NULL AND released_at IS NULL;

CREATE TRIGGER location_capacity_settings_set_updated_at BEFORE UPDATE ON location_capacity_settings
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
CREATE TRIGGER reservation_set_updated_at BEFORE UPDATE ON reservation
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();

-- Row-level security (ADR 0002): organisation and, when set, location context.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['location_capacity_settings', 'arrival_window', 'reservation', 'table_assignment',
                           'table_occupancy', 'capacity_lock', 'capacity_hold'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I
         USING (organisation_id = app_current_organisation_id()
                AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
         WITH CHECK (organisation_id = app_current_organisation_id()
                AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))',
      t || '_tenant_isolation', t);
  END LOOP;
END
$$;

-- Reservations are cancelled, never deleted; assignment history stays; holds are released.
REVOKE DELETE ON reservation, table_assignment, capacity_hold, location_capacity_settings FROM guestit_app;

-- The release job (platform scope): marks holds past their expiry as released. Ids only.
CREATE FUNCTION app_release_expired_holds(p_now timestamptz)
RETURNS integer
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH released AS (
    UPDATE public.capacity_hold
       SET released_at = expires_at
     WHERE expires_at <= p_now AND consumed_at IS NULL AND released_at IS NULL
    RETURNING 1
  )
  SELECT count(*)::integer FROM released
$$;
REVOKE ALL ON FUNCTION app_release_expired_holds(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_release_expired_holds(timestamptz) TO guestit_app;

-- migrate:down
DROP FUNCTION IF EXISTS app_release_expired_holds(timestamptz);
DROP TABLE IF EXISTS capacity_hold;
DROP TABLE IF EXISTS capacity_lock;
DROP TABLE IF EXISTS table_occupancy;
DROP TABLE IF EXISTS table_assignment;
DROP TABLE IF EXISTS reservation;
DROP TABLE IF EXISTS arrival_window;
DROP TABLE IF EXISTS location_capacity_settings;
