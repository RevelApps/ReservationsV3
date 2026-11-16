-- migrate:up
-- Block B22a — settings and configuration inheritance (HQ-003, SET-001,
-- SET-003, SET-004, SET-006, SET-007; decisions B8, B19; register DR-72, DR-73).
--
-- Expand and migrate; nothing is dropped.
--   organisation_settings — the organisation's defaults (HQ) for exactly the
--     inheritable values (DR-72 b): lead, horizon, online maximum party,
--     cancellation window and the widget styling. One row per organisation,
--     created on the first change; without a row the defaults below apply.
--   location_reservation_settings — the four inheritable values become
--     nullable: null = from HQ, a value = the location's explicit override
--     (DR-73 interpretation 2). Values equal to the former fixed defaults are
--     turned into "from HQ", which answers the same until HQ changes them.
--     Adds the deposit settings (amounts only, never charged; decision B19).
--   location_widget_settings — the booking widget per location: the styling
--     (nullable = from HQ) and the requested fields (local).
--   offer — a time-bound offer (SET-004) of the organisation (every location)
--     or of one location; offer_location_off switches an organisation offer
--     off for one location. reservation.offer_id links a booking to one.
--   reservation_phase — a location's phase catalogue (SET-006), labels only:
--     a phase never changes the visit status (DR-73 b). reservation.phase_id.
--   tag_definition — the catalogues of reservation attributes and guest
--     characteristics (DR-73 interpretation 1); values stay the names in the
--     existing tags columns.

CREATE TABLE organisation_settings (
  organisation_id uuid NOT NULL,
  lead_minutes integer NOT NULL DEFAULT 60,
  horizon_days integer NOT NULL DEFAULT 90,
  online_max_party integer NOT NULL DEFAULT 10,
  cancel_hours integer NOT NULL DEFAULT 24,
  widget_style text NOT NULL DEFAULT 'classic',
  widget_accent text NOT NULL DEFAULT '#7D7B57',
  widget_headings text NOT NULL DEFAULT 'serif',
  widget_corners integer NOT NULL DEFAULT 12,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organisation_settings_pkey PRIMARY KEY (organisation_id),
  CONSTRAINT organisation_settings_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT organisation_settings_lead_check CHECK (lead_minutes BETWEEN 0 AND 10080),
  CONSTRAINT organisation_settings_horizon_check CHECK (horizon_days BETWEEN 0 AND 730),
  CONSTRAINT organisation_settings_max_party_check CHECK (online_max_party BETWEEN 1 AND 1000),
  CONSTRAINT organisation_settings_cancel_check CHECK (cancel_hours BETWEEN 0 AND 720),
  CONSTRAINT organisation_settings_widget_style_check CHECK (widget_style IN ('classic', 'warm', 'modern', 'fresh')),
  CONSTRAINT organisation_settings_widget_accent_check CHECK (widget_accent ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT organisation_settings_widget_headings_check CHECK (widget_headings IN ('serif', 'sans')),
  CONSTRAINT organisation_settings_widget_corners_check CHECK (widget_corners IN (8, 12, 16)),
  CONSTRAINT organisation_settings_version_check CHECK (version >= 1)
);
COMMENT ON TABLE organisation_settings IS 'The organisation''s defaults (HQ) of the inheritable settings (HQ-003; block B22a; DR-72 b). A location overrides a value explicitly in its own settings row (null there = from HQ). Scope: organisation_id.';
CREATE TRIGGER organisation_settings_set_updated_at BEFORE UPDATE ON organisation_settings
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE organisation_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY organisation_settings_tenant_isolation ON organisation_settings
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());
REVOKE DELETE ON organisation_settings FROM guestit_app;

-- The inheritable values: null = from HQ (the explicit override is a value).
ALTER TABLE location_reservation_settings
  ALTER COLUMN lead_minutes DROP NOT NULL, ALTER COLUMN lead_minutes DROP DEFAULT,
  ALTER COLUMN horizon_days DROP NOT NULL, ALTER COLUMN horizon_days DROP DEFAULT,
  ALTER COLUMN online_max_party DROP NOT NULL, ALTER COLUMN online_max_party DROP DEFAULT,
  ALTER COLUMN cancel_hours DROP NOT NULL, ALTER COLUMN cancel_hours DROP DEFAULT;
UPDATE location_reservation_settings SET lead_minutes = NULL WHERE lead_minutes = 60;
UPDATE location_reservation_settings SET horizon_days = NULL WHERE horizon_days = 90;
UPDATE location_reservation_settings SET online_max_party = NULL WHERE online_max_party = 10;
UPDATE location_reservation_settings SET cancel_hours = NULL WHERE cancel_hours = 24;
COMMENT ON COLUMN location_reservation_settings.lead_minutes IS 'Minimum notice for online bookings; null = from HQ (organisation_settings; block B22a).';
COMMENT ON COLUMN location_reservation_settings.horizon_days IS 'How far ahead online bookings may be made; null = from HQ (block B22a).';
COMMENT ON COLUMN location_reservation_settings.online_max_party IS 'Largest party bookable online; null = from HQ (block B22a).';
COMMENT ON COLUMN location_reservation_settings.cancel_hours IS 'Free cancellation up to this many hours before arrival; null = from HQ (block B22a).';

ALTER TABLE location_reservation_settings
  ADD COLUMN deposit_from_party integer,
  ADD COLUMN deposit_per_guest numeric(10, 2),
  ADD COLUMN deposit_currency text,
  ADD CONSTRAINT location_reservation_settings_deposit_check CHECK (
    (deposit_from_party IS NULL AND deposit_per_guest IS NULL AND deposit_currency IS NULL)
    OR (deposit_from_party BETWEEN 1 AND 1000 AND deposit_per_guest > 0 AND deposit_currency ~ '^[A-Z]{3}$'));
COMMENT ON COLUMN location_reservation_settings.deposit_from_party IS 'A deposit is asked from this party size; null = no deposit. Shown to the guest, never charged in V1 (decision B19; SET-007).';

CREATE TABLE location_widget_settings (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  style text,
  accent text,
  headings text,
  corners integer,
  ask_phone boolean NOT NULL DEFAULT true,
  ask_occasion boolean NOT NULL DEFAULT true,
  ask_note boolean NOT NULL DEFAULT true,
  ask_marketing boolean NOT NULL DEFAULT false,
  fuller_times_hint boolean NOT NULL DEFAULT true,
  show_offers boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_widget_settings_pkey PRIMARY KEY (location_id),
  CONSTRAINT location_widget_settings_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT location_widget_settings_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT location_widget_settings_style_check CHECK (style IS NULL OR style IN ('classic', 'warm', 'modern', 'fresh')),
  CONSTRAINT location_widget_settings_accent_check CHECK (accent IS NULL OR accent ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT location_widget_settings_headings_check CHECK (headings IS NULL OR headings IN ('serif', 'sans')),
  CONSTRAINT location_widget_settings_corners_check CHECK (corners IS NULL OR corners IN (8, 12, 16)),
  CONSTRAINT location_widget_settings_version_check CHECK (version >= 1)
);
COMMENT ON TABLE location_widget_settings IS 'The booking widget of a location (SET-003; block B22a; DR-73 c): styling (null = from HQ) and the requested fields. Served to the public pages of block B37. Scope: organisation_id + location_id.';
CREATE TRIGGER location_widget_settings_set_updated_at BEFORE UPDATE ON location_widget_settings
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE location_widget_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY location_widget_settings_tenant_isolation ON location_widget_settings
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON location_widget_settings FROM guestit_app;

CREATE TABLE offer (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid,
  name text NOT NULL,
  description text NOT NULL,
  weekdays smallint[] NOT NULL DEFAULT '{}',
  from_time time,
  to_time time,
  min_party integer NOT NULL DEFAULT 1,
  max_party integer,
  valid_from date,
  valid_to date,
  active boolean NOT NULL DEFAULT true,
  online boolean NOT NULL DEFAULT true,
  archived boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT offer_pkey PRIMARY KEY (id),
  CONSTRAINT offer_organisation_id_id_key UNIQUE (organisation_id, id),
  CONSTRAINT offer_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT offer_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT offer_name_check CHECK (length(name) BETWEEN 1 AND 100),
  CONSTRAINT offer_description_check CHECK (length(description) BETWEEN 1 AND 500),
  CONSTRAINT offer_weekdays_check CHECK (weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  -- An arrival window has both ends or none; it may pass midnight (to before from).
  CONSTRAINT offer_window_check CHECK ((from_time IS NULL) = (to_time IS NULL)),
  CONSTRAINT offer_party_check CHECK (min_party BETWEEN 1 AND 1000 AND (max_party IS NULL OR max_party BETWEEN min_party AND 1000)),
  CONSTRAINT offer_dates_check CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to),
  CONSTRAINT offer_version_check CHECK (version >= 1)
);
COMMENT ON TABLE offer IS 'A time-bound offer (SET-004; block B22a; DR-73 c): of the organisation (location_id null: every location, switched off per location in offer_location_off) or of one location. Archived, never deleted once used. Scope: organisation_id (+ location_id).';
CREATE INDEX offer_organisation_location_idx ON offer (organisation_id, location_id);
CREATE TRIGGER offer_set_updated_at BEFORE UPDATE ON offer
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE offer ENABLE ROW LEVEL SECURITY;
CREATE POLICY offer_tenant_isolation ON offer
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

CREATE TABLE offer_location_off (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  offer_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT offer_location_off_pkey PRIMARY KEY (location_id, offer_id),
  CONSTRAINT offer_location_off_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT offer_location_off_offer_fkey FOREIGN KEY (organisation_id, offer_id)
    REFERENCES offer (organisation_id, id) ON DELETE CASCADE
);
COMMENT ON TABLE offer_location_off IS 'An organisation offer switched off for one location (explicit override; DR-73 interpretation 2). Deleting the row switches it back on. Scope: organisation_id + location_id.';
ALTER TABLE offer_location_off ENABLE ROW LEVEL SECURITY;
CREATE POLICY offer_location_off_tenant_isolation ON offer_location_off
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

CREATE TABLE reservation_phase (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  stage text NOT NULL,
  icon text NOT NULL,
  name text NOT NULL,
  description text,
  active boolean NOT NULL DEFAULT true,
  position integer NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reservation_phase_pkey PRIMARY KEY (id),
  CONSTRAINT reservation_phase_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT reservation_phase_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_phase_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_phase_stage_check CHECK (stage IN ('before', 'seated')),
  CONSTRAINT reservation_phase_icon_check CHECK (icon IN ('check', 'help', 'phoneoff', 'keypad', 'halfclock', 'star',
    'hourglass', 'seatedic', 'bowl', 'cloche', 'icecream', 'receipt', 'money', 'droplet')),
  CONSTRAINT reservation_phase_name_check CHECK (length(name) BETWEEN 1 AND 60),
  CONSTRAINT reservation_phase_description_check CHECK (description IS NULL OR length(description) BETWEEN 1 AND 300),
  CONSTRAINT reservation_phase_position_check CHECK (position >= 0),
  CONSTRAINT reservation_phase_version_check CHECK (version >= 1)
);
COMMENT ON TABLE reservation_phase IS 'A location''s reservation phases (SET-006; block B22a): labels staff set on a reservation; a phase never changes the visit status (DR-73 b). Deleted only while no reservation uses it. Scope: organisation_id + location_id.';
CREATE UNIQUE INDEX reservation_phase_name_key ON reservation_phase (location_id, lower(name));
CREATE TRIGGER reservation_phase_set_updated_at BEFORE UPDATE ON reservation_phase
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE reservation_phase ENABLE ROW LEVEL SECURITY;
CREATE POLICY reservation_phase_tenant_isolation ON reservation_phase
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

CREATE TABLE tag_definition (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  colour text NOT NULL,
  description text,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tag_definition_pkey PRIMARY KEY (id),
  CONSTRAINT tag_definition_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT tag_definition_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT tag_definition_kind_check CHECK (kind IN ('reservation', 'guest')),
  CONSTRAINT tag_definition_name_check CHECK (length(name) BETWEEN 1 AND 40),
  CONSTRAINT tag_definition_colour_check CHECK (colour ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT tag_definition_description_check CHECK (description IS NULL OR length(description) BETWEEN 1 AND 200),
  CONSTRAINT tag_definition_version_check CHECK (version >= 1)
);
COMMENT ON TABLE tag_definition IS 'The catalogues of reservation attributes and guest characteristics of a location (SET-006; block B22a; DR-73 interpretation 1). Values stay the names in reservation.tags and guest_location_data.tags; a rename rewrites them, a used name cannot be deleted. Scope: organisation_id + location_id.';
CREATE UNIQUE INDEX tag_definition_name_key ON tag_definition (location_id, kind, lower(name));
CREATE TRIGGER tag_definition_set_updated_at BEFORE UPDATE ON tag_definition
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE tag_definition ENABLE ROW LEVEL SECURITY;
CREATE POLICY tag_definition_tenant_isolation ON tag_definition
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

ALTER TABLE reservation
  ADD COLUMN offer_id uuid,
  ADD COLUMN phase_id uuid,
  ADD CONSTRAINT reservation_offer_fkey FOREIGN KEY (organisation_id, offer_id)
    REFERENCES offer (organisation_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT reservation_phase_fkey FOREIGN KEY (location_id, phase_id)
    REFERENCES reservation_phase (location_id, id) ON DELETE RESTRICT;
COMMENT ON COLUMN reservation.offer_id IS 'The offer the guest booked (SET-004; block B22a); validity checked by the server at booking time.';
COMMENT ON COLUMN reservation.phase_id IS 'The phase staff set (SET-006; block B22a); a label, never the visit status (DR-73 b).';
CREATE INDEX reservation_offer_idx ON reservation (offer_id) WHERE offer_id IS NOT NULL;
CREATE INDEX reservation_phase_idx ON reservation (phase_id) WHERE phase_id IS NOT NULL;

-- The prototype's fourteen default phases, in one place: every existing
-- location now, and every new location on creation (whichever path creates it).
CREATE FUNCTION app_seed_default_phases(p_organisation uuid, p_location uuid) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO reservation_phase (organisation_id, location_id, stage, icon, name, description, position)
  SELECT p_organisation, p_location, p.stage, p.icon, p.name, p.description, p.position
  FROM (VALUES
  ('before', 'check', 'Bevestigd', 'De gast heeft bevestigd, of je hebt bevestigd bij het boeken.', 0),
  ('before', 'help', 'Niet bevestigd', 'Geboekt, maar nog geen reactie op de bevestiging of de herinnering.', 1),
  ('before', 'phoneoff', 'Geen gehoor', 'Je hebt gebeld om te bevestigen en niemand nam op.', 2),
  ('before', 'keypad', 'Verkeerd nummer', 'Het opgegeven nummer klopt niet.', 3),
  ('before', 'halfclock', 'Te laat', 'De gast is over de afgesproken tijd heen.', 4),
  ('before', 'star', 'VIP onderweg', 'Een gast die extra aandacht krijgt.', 5),
  ('before', 'hourglass', 'Wacht aan de bar', 'De gast is er, maar de tafel is nog niet vrij.', 6),
  ('seated', 'seatedic', 'Deels gezeten', 'Een deel van het gezelschap zit al.', 7),
  ('seated', 'bowl', 'Voorgerecht', 'De eerste gang staat op tafel.', 8),
  ('seated', 'cloche', 'Hoofdgerecht', 'De hoofdgang is geserveerd.', 9),
  ('seated', 'icecream', 'Dessert', 'Bijna klaar.', 10),
  ('seated', 'receipt', 'Rekening gevraagd', 'De gast wil afrekenen.', 11),
  ('seated', 'money', 'Betaald', 'Afgerekend.', 12),
  ('seated', 'droplet', 'Tafel afgeruimd', 'Gedekt en klaar voor de volgende gast.', 13)
) AS p (stage, icon, name, description, position);
$$;

CREATE FUNCTION app_location_default_phases() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM app_seed_default_phases(NEW.organisation_id, NEW.id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER location_default_phases AFTER INSERT ON location
  FOR EACH ROW EXECUTE FUNCTION app_location_default_phases();

SELECT app_seed_default_phases(l.organisation_id, l.id) FROM location l;

-- migrate:down
DROP TRIGGER IF EXISTS location_default_phases ON location;
DROP FUNCTION IF EXISTS app_location_default_phases();
DROP FUNCTION IF EXISTS app_seed_default_phases(uuid, uuid);
DROP INDEX IF EXISTS reservation_phase_idx;
DROP INDEX IF EXISTS reservation_offer_idx;
ALTER TABLE reservation
  DROP CONSTRAINT IF EXISTS reservation_phase_fkey,
  DROP CONSTRAINT IF EXISTS reservation_offer_fkey,
  DROP COLUMN IF EXISTS phase_id,
  DROP COLUMN IF EXISTS offer_id;
DROP TABLE IF EXISTS tag_definition;
DROP TABLE IF EXISTS reservation_phase;
DROP TABLE IF EXISTS offer_location_off;
DROP TABLE IF EXISTS offer;
DROP TABLE IF EXISTS location_widget_settings;
ALTER TABLE location_reservation_settings
  DROP CONSTRAINT IF EXISTS location_reservation_settings_deposit_check,
  DROP COLUMN IF EXISTS deposit_currency,
  DROP COLUMN IF EXISTS deposit_per_guest,
  DROP COLUMN IF EXISTS deposit_from_party;
-- Back to fixed values: a location following HQ keeps HQ's current value (else the former default).
UPDATE location_reservation_settings r SET
  lead_minutes = COALESCE(r.lead_minutes, o.lead_minutes, 60),
  horizon_days = COALESCE(r.horizon_days, o.horizon_days, 90),
  online_max_party = COALESCE(r.online_max_party, o.online_max_party, 10),
  cancel_hours = COALESCE(r.cancel_hours, o.cancel_hours, 24)
FROM location_reservation_settings r2
LEFT JOIN organisation_settings o ON o.organisation_id = r2.organisation_id
WHERE r2.location_id = r.location_id;
ALTER TABLE location_reservation_settings
  ALTER COLUMN lead_minutes SET DEFAULT 60, ALTER COLUMN lead_minutes SET NOT NULL,
  ALTER COLUMN horizon_days SET DEFAULT 90, ALTER COLUMN horizon_days SET NOT NULL,
  ALTER COLUMN online_max_party SET DEFAULT 10, ALTER COLUMN online_max_party SET NOT NULL,
  ALTER COLUMN cancel_hours SET DEFAULT 24, ALTER COLUMN cancel_hours SET NOT NULL;
DROP TABLE IF EXISTS organisation_settings;
