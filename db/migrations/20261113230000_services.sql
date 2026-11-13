-- Services, channel policy, exceptions and service settings (block B09;
-- decision T10; ADR 0016; PRODUCT-DECISIONS §1–3, §5, §7; register DR-54).
--
-- 1. Forward: tables service (week service, stable id), service_channel_policy
--    (one row per service and channel), service_exception and
--    service_exception_shift, location_service_settings (stay duration,
--    turn time, auto-checkout), stay_party_rule and stay_custom_rule (SVC-007);
--    row-level security on each (organisation and location context);
--    app_auto_checkout_locations() for the platform job (ids and settings only).
-- 2. Backward compatibility: new tables and a new function only.
-- 3. Rollback: drops them. Only safe before production configuration exists;
--    afterwards a roll-forward.
-- 4. Data volume: empty tables. 5. Locking: none on existing objects.
-- 6. Indexes: service (location_id, weekday); exception (location_id,
--    date_from, date_to); per-table foreign-key indexes where lookups need them.
-- 7. Constraints: scope columns NOT NULL; composite foreign keys keep a
--    policy, shift or rule in its own location; explicit modes, never an
--    ambiguous null (PRODUCT-DECISIONS §3): an `own`/`override` window needs
--    both times, other modes none; capacity `own` needs a value ≥ 1; weekdays
--    1–7; an exception's date range is ordered and at most 366 days.
--    Services are archived, never deleted (the application may not delete).
-- 8. Deployment order: migration before the code that uses it.
-- 9. Recoverability: one transaction (dbmate default).

-- migrate:up
CREATE TABLE service (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  weekday smallint NOT NULL,
  name text NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  active boolean NOT NULL DEFAULT true,
  capacity_mode text NOT NULL DEFAULT 'inherit',
  capacity_value integer,
  sort_order integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT service_pkey PRIMARY KEY (id),
  CONSTRAINT service_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT service_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT service_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT service_weekday_check CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT service_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 100),
  CONSTRAINT service_minutes_check CHECK (date_part('second', start_time) = 0 AND date_part('second', end_time) = 0),
  CONSTRAINT service_capacity_check CHECK (
    (capacity_mode = 'own' AND capacity_value >= 1)
    OR (capacity_mode IN ('inherit', 'unlimited') AND capacity_value IS NULL)
  ),
  CONSTRAINT service_version_check CHECK (version >= 1)
);
COMMENT ON TABLE service IS 'A week service: arrivals on one weekday between start and end (end <= start runs past midnight). Identity is id, never name or times. Scope: organisation_id + location_id.';
COMMENT ON COLUMN service.active IS 'Inactive: temporarily closed on every channel, still listed and still classifying (prototype actief).';
COMMENT ON COLUMN service.archived_at IS 'Archived: not bookable, still classifies existing reservations (PRODUCT-DECISIONS §7).';
CREATE INDEX service_location_weekday_idx ON service (location_id, weekday);

CREATE TABLE service_channel_policy (
  service_id uuid NOT NULL,
  channel text NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  mode text NOT NULL DEFAULT 'inherit',
  start_time time,
  end_time time,
  CONSTRAINT service_channel_policy_pkey PRIMARY KEY (service_id, channel),
  CONSTRAINT service_channel_policy_service_fkey FOREIGN KEY (location_id, service_id)
    REFERENCES service (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT service_channel_policy_channel_check CHECK (channel IN ('online', 'counter')),
  CONSTRAINT service_channel_policy_mode_check CHECK (
    (mode = 'own' AND start_time IS NOT NULL AND end_time IS NOT NULL)
    OR (mode IN ('inherit', 'closed') AND start_time IS NULL AND end_time IS NULL)
  )
);
COMMENT ON TABLE service_channel_policy IS 'Default channel window of a week service (inherit | own | closed), clamped to the service. Scope: organisation_id + location_id.';

CREATE TABLE service_exception (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  kind text NOT NULL,
  date_from date NOT NULL,
  date_to date NOT NULL,
  applies_online boolean NOT NULL,
  applies_counter boolean NOT NULL,
  reason text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT service_exception_pkey PRIMARY KEY (id),
  CONSTRAINT service_exception_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT service_exception_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT service_exception_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT service_exception_kind_check CHECK (kind IN ('close', 'amend')),
  CONSTRAINT service_exception_dates_check CHECK (date_from <= date_to AND date_to - date_from <= 366),
  CONSTRAINT service_exception_channel_check CHECK (applies_online OR applies_counter),
  CONSTRAINT service_exception_reason_check CHECK (reason IS NULL OR length(reason) <= 500),
  CONSTRAINT service_exception_version_check CHECK (version >= 1)
);
COMMENT ON TABLE service_exception IS 'Date exception (close | amend) per channel; takes precedence over the week policy. Scope: organisation_id + location_id.';
CREATE INDEX service_exception_dates_idx ON service_exception (location_id, date_from, date_to);

CREATE TABLE service_exception_shift (
  exception_id uuid NOT NULL,
  service_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  mode text NOT NULL,
  start_time time,
  end_time time,
  CONSTRAINT service_exception_shift_pkey PRIMARY KEY (exception_id, service_id),
  CONSTRAINT service_exception_shift_exception_fkey FOREIGN KEY (location_id, exception_id)
    REFERENCES service_exception (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT service_exception_shift_service_fkey FOREIGN KEY (location_id, service_id)
    REFERENCES service (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT service_exception_shift_mode_check CHECK (
    (mode = 'override' AND start_time IS NOT NULL AND end_time IS NOT NULL)
    OR (mode IN ('inherit', 'closed') AND start_time IS NULL AND end_time IS NULL)
  )
);
COMMENT ON TABLE service_exception_shift IS 'Per service of an amend exception: inherit | override | closed; a service not listed is closed. Scope: organisation_id + location_id.';
CREATE INDEX service_exception_shift_service_idx ON service_exception_shift (service_id);

CREATE TABLE location_service_settings (
  location_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  default_stay_minutes integer NOT NULL DEFAULT 90,
  turn_minutes integer NOT NULL DEFAULT 15,
  auto_checkout_minutes integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_service_settings_pkey PRIMARY KEY (location_id),
  CONSTRAINT location_service_settings_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT location_service_settings_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT location_service_settings_stay_check CHECK (default_stay_minutes BETWEEN 15 AND 720),
  CONSTRAINT location_service_settings_turn_check CHECK (turn_minutes BETWEEN 0 AND 240),
  CONSTRAINT location_service_settings_checkout_check CHECK (auto_checkout_minutes BETWEEN 0 AND 720),
  CONSTRAINT location_service_settings_version_check CHECK (version >= 1)
);
COMMENT ON TABLE location_service_settings IS 'Stay duration default, turn time and auto-checkout margin (0 = off) of a location (SVC-007; DR-54). Scope: organisation_id + location_id.';

CREATE TABLE stay_party_rule (
  location_id uuid NOT NULL,
  party_size integer NOT NULL,
  organisation_id uuid NOT NULL,
  min_minutes integer NOT NULL,
  max_minutes integer NOT NULL,
  CONSTRAINT stay_party_rule_pkey PRIMARY KEY (location_id, party_size),
  CONSTRAINT stay_party_rule_settings_fkey FOREIGN KEY (location_id)
    REFERENCES location_service_settings (location_id) ON DELETE RESTRICT,
  CONSTRAINT stay_party_rule_size_check CHECK (party_size BETWEEN 1 AND 100),
  CONSTRAINT stay_party_rule_minutes_check CHECK (min_minutes BETWEEN 15 AND 720 AND max_minutes BETWEEN min_minutes AND 720)
);
COMMENT ON TABLE stay_party_rule IS 'Stay duration (min–max minutes) per party size. Scope: organisation_id + location_id.';

CREATE TABLE stay_custom_rule (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  location_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  position integer NOT NULL,
  party_size integer NOT NULL,
  weekdays smallint[] NOT NULL DEFAULT '{}',
  start_time time,
  end_time time,
  min_minutes integer NOT NULL,
  max_minutes integer NOT NULL,
  CONSTRAINT stay_custom_rule_pkey PRIMARY KEY (id),
  CONSTRAINT stay_custom_rule_settings_fkey FOREIGN KEY (location_id)
    REFERENCES location_service_settings (location_id) ON DELETE RESTRICT,
  CONSTRAINT stay_custom_rule_position_key UNIQUE (location_id, position),
  CONSTRAINT stay_custom_rule_size_check CHECK (party_size BETWEEN 1 AND 100),
  CONSTRAINT stay_custom_rule_weekdays_check CHECK (weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  CONSTRAINT stay_custom_rule_window_check CHECK ((start_time IS NULL) = (end_time IS NULL)),
  CONSTRAINT stay_custom_rule_minutes_check CHECK (min_minutes BETWEEN 15 AND 720 AND max_minutes BETWEEN min_minutes AND 720)
);
COMMENT ON TABLE stay_custom_rule IS 'Stay duration for a party size on chosen weekdays (empty = every day) and an optional time window; the narrowest matching window wins, then the lowest position. Scope: organisation_id + location_id.';

CREATE TRIGGER service_set_updated_at BEFORE UPDATE ON service
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
CREATE TRIGGER service_exception_set_updated_at BEFORE UPDATE ON service_exception
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
CREATE TRIGGER location_service_settings_set_updated_at BEFORE UPDATE ON location_service_settings
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();

-- Row-level security (ADR 0002): organisation and, when set, location context.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['service', 'service_channel_policy', 'service_exception', 'service_exception_shift',
                           'location_service_settings', 'stay_party_rule', 'stay_custom_rule'] LOOP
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

-- Services and exceptions are archived, never deleted; settings are replaced.
-- Policies, shifts and stay rules are rewritten with their parent, so the
-- application may delete those child rows.
REVOKE DELETE ON service, service_exception, location_service_settings FROM guestit_app;

-- The auto-checkout job (platform job): which locations have it switched on,
-- with their zone. Ids and settings only, across organisations.
CREATE FUNCTION app_auto_checkout_locations()
RETURNS TABLE (organisation_id uuid, location_id uuid, timezone text, auto_checkout_minutes integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT s.organisation_id, s.location_id, l.timezone, s.auto_checkout_minutes
  FROM public.location_service_settings s
  JOIN public.location l ON l.id = s.location_id
  WHERE s.auto_checkout_minutes > 0 AND l.archived_at IS NULL
  ORDER BY s.location_id
$$;
REVOKE ALL ON FUNCTION app_auto_checkout_locations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_auto_checkout_locations() TO guestit_app;

-- migrate:down
DROP FUNCTION IF EXISTS app_auto_checkout_locations();
DROP TABLE IF EXISTS stay_custom_rule;
DROP TABLE IF EXISTS stay_party_rule;
DROP TABLE IF EXISTS location_service_settings;
DROP TABLE IF EXISTS service_exception_shift;
DROP TABLE IF EXISTS service_exception;
DROP TABLE IF EXISTS service_channel_policy;
DROP TABLE IF EXISTS service;
