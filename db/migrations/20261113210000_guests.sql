-- Guests (block B08; decisions B7, B9; register DR-26, DR-52).
--
-- 1. Forward: tables guest (organisation-wide, HQ-005), guest_location_data
--    (per-location notes, tags and counts), consent_event (append-only) and
--    guest_merge (one row per merge, for its undo); row-level security on
--    each; SECURITY DEFINER app_guest_retention_due() for the retention job
--    (counts per organisation, ids and numbers only).
--    Identity keys: email_key is the normalised email (trimmed, lower case);
--    phone is E.164, normalised by the API. Email is unique per organisation
--    among live profiles; the phone is not unique (DR-26): a number held by
--    more than N live guests counts as shared.
--    A merged profile stays as a row with merged_into_id set, so a merge can
--    be undone; anonymised profiles keep no identifying field.
-- 2. Backward compatibility: new tables and a new function only.
-- 3. Rollback: drops the four tables and the function. Only safe before
--    production guest data exists; afterwards a roll-forward.
-- 4. Data volume: empty tables. 5. Locking: none on existing objects.
-- 6. Indexes: guest (organisation_id, email_key) unique for live profiles;
--    (organisation_id, phone) for matching; (organisation_id, name_key, id)
--    for the alphabetical list and its cursor; (organisation_id,
--    last_activity_at) for retention; external id unique per system;
--    consent_event (guest_id, kind, occurred_at); guest_merge by target and
--    by source.
-- 7. Constraints: scope columns NOT NULL with foreign keys; a guest and its
--    location data or consent belong to the same organisation (composite
--    foreign keys); E.164 format; languages nl/en; anonymised rows hold no
--    name, email, phone, notes or external id; a guest is never merged into
--    itself.
-- 8. Deployment order: migration before the code that uses it.
-- 9. Recoverability: one transaction (dbmate default).

-- migrate:up
CREATE TABLE guest (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  name text,
  name_key text GENERATED ALWAYS AS (app_normalise_text(name)) STORED,
  email citext,
  email_key text GENERATED ALWAYS AS (lower(btrim(email::text))) STORED,
  phone text,
  language text,
  tags text[] NOT NULL DEFAULT '{}',
  notes text,
  blocked boolean NOT NULL DEFAULT false,
  external_system text,
  external_id text,
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  anonymised_at timestamptz,
  merged_into_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT guest_pkey PRIMARY KEY (id),
  CONSTRAINT guest_organisation_id_id_key UNIQUE (organisation_id, id),
  CONSTRAINT guest_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT guest_merged_into_fkey FOREIGN KEY (organisation_id, merged_into_id)
    REFERENCES guest (organisation_id, id) ON DELETE RESTRICT,
  CONSTRAINT guest_not_merged_into_self CHECK (merged_into_id IS NULL OR merged_into_id <> id),
  CONSTRAINT guest_name_check CHECK (name IS NULL OR (name = btrim(name) AND length(name) BETWEEN 1 AND 200)),
  CONSTRAINT guest_email_check CHECK (email IS NULL OR (email::text = btrim(email::text) AND length(email::text) BETWEEN 3 AND 254)),
  CONSTRAINT guest_phone_check CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{6,14}$'),
  CONSTRAINT guest_language_check CHECK (language IS NULL OR language IN ('nl', 'en')),
  CONSTRAINT guest_notes_check CHECK (notes IS NULL OR length(notes) <= 4000),
  CONSTRAINT guest_tags_check CHECK (cardinality(tags) <= 50),
  CONSTRAINT guest_external_check CHECK ((external_system IS NULL) = (external_id IS NULL)),
  CONSTRAINT guest_version_check CHECK (version >= 1),
  -- A live profile has a name; an anonymised one keeps nothing that identifies the person.
  CONSTRAINT guest_identity_check CHECK (
    (anonymised_at IS NULL AND name IS NOT NULL)
    OR (anonymised_at IS NOT NULL AND name IS NULL AND email IS NULL AND phone IS NULL
        AND notes IS NULL AND external_id IS NULL AND cardinality(tags) = 0)
  )
);
COMMENT ON TABLE guest IS 'A guest of the organisation, recognised in every location (HQ-005). Scope: organisation_id.';
COMMENT ON COLUMN guest.email_key IS 'Normalised email (trimmed, lower case): the matching key; unique among live profiles (DR-26).';
COMMENT ON COLUMN guest.phone IS 'E.164, normalised by the API with the organisation country as default region; not unique (DR-26).';
COMMENT ON COLUMN guest.last_activity_at IS 'Start of the retention period (decision B9; DR-09).';
COMMENT ON COLUMN guest.merged_into_id IS 'Set when this profile was merged into another; cleared by an undo.';

CREATE UNIQUE INDEX guest_live_email_key ON guest (organisation_id, email_key)
  WHERE email_key IS NOT NULL AND merged_into_id IS NULL;
CREATE INDEX guest_phone_idx ON guest (organisation_id, phone) WHERE phone IS NOT NULL AND merged_into_id IS NULL;
CREATE INDEX guest_name_idx ON guest (organisation_id, name_key, id);
CREATE INDEX guest_last_activity_idx ON guest (organisation_id, last_activity_at) WHERE anonymised_at IS NULL;
CREATE UNIQUE INDEX guest_live_external_key ON guest (organisation_id, external_system, external_id)
  WHERE external_id IS NOT NULL AND merged_into_id IS NULL;

CREATE TABLE guest_location_data (
  guest_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  notes text,
  tags text[] NOT NULL DEFAULT '{}',
  visits integer NOT NULL DEFAULT 0,
  no_shows integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT guest_location_data_pkey PRIMARY KEY (guest_id, location_id),
  CONSTRAINT guest_location_data_guest_fkey FOREIGN KEY (organisation_id, guest_id)
    REFERENCES guest (organisation_id, id) ON DELETE RESTRICT,
  CONSTRAINT guest_location_data_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT guest_location_data_counts_check CHECK (visits >= 0 AND no_shows >= 0),
  CONSTRAINT guest_location_data_notes_check CHECK (notes IS NULL OR length(notes) <= 4000),
  CONSTRAINT guest_location_data_tags_check CHECK (cardinality(tags) <= 50),
  CONSTRAINT guest_location_data_version_check CHECK (version >= 1)
);
COMMENT ON TABLE guest_location_data IS 'Notes, tags and visit counts of a guest at one location. Scope: organisation_id + location_id.';
CREATE INDEX guest_location_data_location_idx ON guest_location_data (organisation_id, location_id);

CREATE TABLE consent_event (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  guest_id uuid NOT NULL,
  kind text NOT NULL,
  granted boolean NOT NULL,
  source text NOT NULL,
  recorded_by uuid,
  occurred_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consent_event_pkey PRIMARY KEY (id),
  CONSTRAINT consent_event_guest_fkey FOREIGN KEY (organisation_id, guest_id)
    REFERENCES guest (organisation_id, id) ON DELETE RESTRICT,
  CONSTRAINT consent_event_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT consent_event_kind_check CHECK (kind IN ('marketing', 'sms')),
  CONSTRAINT consent_event_source_check CHECK (source IN ('staff', 'booking', 'import', 'guest'))
);
COMMENT ON TABLE consent_event IS 'Consent and opt-out as events, never changed; the current state is derived. Scope: organisation_id.';
CREATE INDEX consent_event_guest_idx ON consent_event (guest_id, kind, occurred_at);

CREATE TABLE guest_merge (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  target_guest_id uuid NOT NULL,
  source_guest_id uuid NOT NULL,
  merged_by uuid NOT NULL,
  merged_at timestamptz NOT NULL,
  target_version_after integer NOT NULL,
  undone_at timestamptz,
  undone_by uuid,
  CONSTRAINT guest_merge_pkey PRIMARY KEY (id),
  CONSTRAINT guest_merge_target_fkey FOREIGN KEY (organisation_id, target_guest_id)
    REFERENCES guest (organisation_id, id) ON DELETE RESTRICT,
  CONSTRAINT guest_merge_source_fkey FOREIGN KEY (organisation_id, source_guest_id)
    REFERENCES guest (organisation_id, id) ON DELETE RESTRICT,
  CONSTRAINT guest_merge_merged_by_fkey FOREIGN KEY (merged_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT guest_merge_undone_by_fkey FOREIGN KEY (undone_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT guest_merge_distinct_check CHECK (target_guest_id <> source_guest_id),
  CONSTRAINT guest_merge_undone_check CHECK ((undone_at IS NULL) = (undone_by IS NULL))
);
COMMENT ON TABLE guest_merge IS 'One merge of two guest profiles; its before-state is the audit event guest.merged. Scope: organisation_id.';
CREATE INDEX guest_merge_target_idx ON guest_merge (organisation_id, target_guest_id);
CREATE INDEX guest_merge_source_idx ON guest_merge (organisation_id, source_guest_id);

CREATE TRIGGER guest_set_updated_at BEFORE UPDATE ON guest
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
CREATE TRIGGER guest_location_data_set_updated_at BEFORE UPDATE ON guest_location_data
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();

-- Row-level security (ADR 0002): guests, consent and merges are
-- organisation-wide; location data also respects a location context.
ALTER TABLE guest ENABLE ROW LEVEL SECURITY;
CREATE POLICY guest_tenant_isolation ON guest
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());

ALTER TABLE guest_location_data ENABLE ROW LEVEL SECURITY;
CREATE POLICY guest_location_data_tenant_isolation ON guest_location_data
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
              AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

ALTER TABLE consent_event ENABLE ROW LEVEL SECURITY;
CREATE POLICY consent_event_tenant_isolation ON consent_event
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());

ALTER TABLE guest_merge ENABLE ROW LEVEL SECURITY;
CREATE POLICY guest_merge_tenant_isolation ON guest_merge
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());

-- Guests are anonymised, never deleted; consent events are never changed;
-- a merge row changes only when it is undone.
REVOKE DELETE ON guest, guest_location_data, guest_merge FROM guestit_app;
REVOKE UPDATE, DELETE ON consent_event FROM guestit_app;
REVOKE UPDATE ON guest_merge FROM guestit_app;
GRANT UPDATE (undone_at, undone_by) ON guest_merge TO guestit_app;

-- Retention (decision B9; DR-09, DR-52): live or merged profiles whose
-- retention period has passed, counted per organisation. Ids and numbers
-- only, across organisations, for the platform job that then works inside
-- each organisation's tenant context.
CREATE FUNCTION app_guest_retention_due(p_before timestamptz, p_start text)
RETURNS TABLE (organisation_id uuid, rows_due bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_start = 'last_activity' THEN
    RETURN QUERY SELECT g.organisation_id, count(*) FROM public.guest g
      WHERE g.anonymised_at IS NULL AND g.last_activity_at < p_before GROUP BY g.organisation_id;
  ELSIF p_start = 'created' THEN
    RETURN QUERY SELECT g.organisation_id, count(*) FROM public.guest g
      WHERE g.anonymised_at IS NULL AND g.created_at < p_before GROUP BY g.organisation_id;
  ELSE
    RAISE EXCEPTION 'unknown retention start %', p_start USING ERRCODE = '22023';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION app_guest_retention_due(timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_guest_retention_due(timestamptz, text) TO guestit_app;

-- migrate:down
DROP FUNCTION IF EXISTS app_guest_retention_due(timestamptz, text);
DROP TABLE IF EXISTS guest_merge;
DROP TABLE IF EXISTS consent_event;
DROP TABLE IF EXISTS guest_location_data;
DROP TABLE IF EXISTS guest;
