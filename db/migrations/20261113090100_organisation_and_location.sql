-- Tenancy: organisation and location (block B04; ADR 0002, decisions B4, B17).
--
-- 1. Forward: tables organisation (the tenant root) and location, each with
--    row-level security on its scope column; a time-zone guard on location;
--    updated_at triggers. The application role may not DELETE either table:
--    organisations and locations are archived, never hard-deleted
--    (docs/database/DATA-MODEL.md § Location, lifecycle).
-- 2. Backward compatibility: new tables; no existing code reads them.
-- 3. Rollback: drops both tables, the trigger function and the policies with
--    them. Only safe before production data exists; afterwards a roll-forward.
-- 4. Data volume: empty tables. 5. Locking: none on existing objects.
-- 6. Indexes: organisation.slug unique; location (organisation_id, slug)
--    unique (also serves organisation_id lookups); location.public_slug
--    unique across the platform; normalised name and town for duplicate
--    detection.
-- 7. Constraints: scope column NOT NULL with a foreign key; slug and country
--    formats; IANA time zone checked against PostgreSQL's zone list.
-- 8. Deployment order: migration before the code that uses it.
-- 9. Recoverability: one transaction (dbmate default).

-- migrate:up
CREATE TABLE organisation (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  name text NOT NULL,
  slug text NOT NULL,
  country text NOT NULL,
  onboarding_channel text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT organisation_pkey PRIMARY KEY (id),
  CONSTRAINT organisation_slug_key UNIQUE (slug),
  CONSTRAINT organisation_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 200),
  CONSTRAINT organisation_slug_check CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) BETWEEN 3 AND 63),
  CONSTRAINT organisation_country_check CHECK (country ~ '^[A-Z]{2}$'),
  CONSTRAINT organisation_onboarding_channel_check
    CHECK (onboarding_channel IN ('admin', 'self_registration', 'external_import')),
  CONSTRAINT organisation_version_check CHECK (version >= 1)
);
COMMENT ON TABLE organisation IS 'The tenant (restaurant group or single restaurant). Scope: its own id (root).';

CREATE TABLE location (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  name text NOT NULL,
  slug text NOT NULL,
  public_slug text NOT NULL,
  timezone text NOT NULL,
  address_line text,
  postal_code text,
  town text NOT NULL,
  country text NOT NULL,
  phone text,
  email citext,
  settings_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT location_pkey PRIMARY KEY (id),
  CONSTRAINT location_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT location_organisation_id_slug_key UNIQUE (organisation_id, slug),
  CONSTRAINT location_public_slug_key UNIQUE (public_slug),
  CONSTRAINT location_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 200),
  CONSTRAINT location_slug_check CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) BETWEEN 3 AND 63),
  CONSTRAINT location_public_slug_check
    CHECK (public_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(public_slug) BETWEEN 3 AND 63),
  CONSTRAINT location_town_check CHECK (town = btrim(town) AND length(town) BETWEEN 1 AND 100),
  CONSTRAINT location_country_check CHECK (country ~ '^[A-Z]{2}$'),
  CONSTRAINT location_settings_json_check CHECK (jsonb_typeof(settings_json) = 'object'),
  CONSTRAINT location_version_check CHECK (version >= 1)
);
COMMENT ON TABLE location IS 'One location; carrier of all operational configuration. Scope: organisation_id.';
COMMENT ON COLUMN location.public_slug IS 'Unique across the platform: reserve.guestit.com/book/<public_slug> (decision B17).';
COMMENT ON COLUMN location.timezone IS 'IANA time zone, mandatory (ADR 0016).';

CREATE INDEX organisation_name_normalised_idx ON organisation (app_normalise_text(name));
CREATE INDEX location_town_normalised_idx ON location (app_normalise_text(town));

-- An IANA zone name ("Europe/Amsterdam", or "UTC") that this server knows.
-- A trigger, not a CHECK: the zone list is not immutable.
CREATE FUNCTION app_check_location_timezone() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (NEW.timezone = 'UTC' OR NEW.timezone ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+)+$')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'invalid IANA time zone: %', NEW.timezone
      USING ERRCODE = 'check_violation', CONSTRAINT = 'location_timezone_check',
            TABLE = 'location', COLUMN = 'timezone';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER location_timezone_check BEFORE INSERT OR UPDATE OF timezone ON location
  FOR EACH ROW EXECUTE FUNCTION app_check_location_timezone();
CREATE TRIGGER organisation_set_updated_at BEFORE UPDATE ON organisation
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
CREATE TRIGGER location_set_updated_at BEFORE UPDATE ON location
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();

-- Second lock (ADR 0002): rows are visible and writable only inside the
-- tenant context set per transaction (withTenantContext). No context = no rows.
ALTER TABLE organisation ENABLE ROW LEVEL SECURITY;
CREATE POLICY organisation_tenant_isolation ON organisation
  USING (id = app_current_organisation_id())
  WITH CHECK (id = app_current_organisation_id());

ALTER TABLE location ENABLE ROW LEVEL SECURITY;
CREATE POLICY location_tenant_isolation ON location
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
              AND (app_current_location_id() IS NULL OR id = app_current_location_id()));

-- Archive, never delete (the default privileges granted DELETE).
REVOKE DELETE ON organisation, location FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS location;
DROP TABLE IF EXISTS organisation;
DROP FUNCTION IF EXISTS app_check_location_timezone();
