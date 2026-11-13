-- The floor: zones, tables, combinations and table blocks (block B10;
-- TABLE-001..003, TABLE-006 data, TABLE-008, TABLE-009, OPT-012, the margin
-- of CAP-004; PRODUCT-DECISIONS §7, §10; register DR-56).
--
-- 1. Forward: zone (with overbook_pct 0–30), floor_table (the data model's
--    Table; `table` is an SQL keyword), table_combination, combination_table
--    (the only link between a combination and its tables), table_block
--    (a table out of service between two instants); row-level security on
--    each (organisation and location context).
-- 2. Backward compatibility: new tables only.
-- 3. Rollback: drops them. Only safe before production configuration exists;
--    afterwards a roll-forward.
-- 4. Data volume: empty tables. 5. Locking: none on existing objects.
-- 6. Indexes: floor_table (location_id, zone_id); table_combination
--    (location_id, zone_id); combination_table (table_id); table_block
--    exclusion index (table_id, period).
-- 7. Constraints: scope columns NOT NULL; composite foreign keys keep a table
--    in its zone's location and every combination member in the
--    combination's own zone (location_id, zone_id, …), so a table in a
--    combination cannot change zone and a combination cannot hold tables of
--    another zone; deleting a zone, a table or a combination that something
--    refers to is refused by RESTRICT foreign keys (hard delete only without
--    references, PRODUCT-DECISIONS §7) — reservations (block B13) add theirs;
--    overbook_pct whole 0–30; min_party ≤ seats; attributes from the fixed
--    catalogue (window, wheelchair, quiet); live blocks of one table never
--    overlap; a block ends after it starts.
-- 8. Deployment order: migration before the code that uses it.
-- 9. Recoverability: one transaction (dbmate default).

-- migrate:up
CREATE TABLE zone (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  name text NOT NULL,
  online_bookable boolean NOT NULL DEFAULT true,
  priority integer NOT NULL DEFAULT 0,
  overbook_pct integer NOT NULL DEFAULT 0,
  sort_order integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT zone_pkey PRIMARY KEY (id),
  CONSTRAINT zone_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT zone_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT zone_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT zone_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 100),
  CONSTRAINT zone_priority_check CHECK (priority BETWEEN 0 AND 1000),
  CONSTRAINT zone_overbook_pct_check CHECK (overbook_pct BETWEEN 0 AND 30),
  CONSTRAINT zone_version_check CHECK (version >= 1)
);
COMMENT ON TABLE zone IS 'A zone of the floor. overbook_pct (0–30) applies only to bookings without a table (CAP-004). Scope: organisation_id + location_id.';
CREATE INDEX zone_location_idx ON zone (location_id);

CREATE TABLE floor_table (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  zone_id uuid NOT NULL,
  label text NOT NULL,
  seats integer NOT NULL,
  min_party integer NOT NULL DEFAULT 1,
  shape text NOT NULL DEFAULT 'rectangle',
  priority integer NOT NULL DEFAULT 0,
  online_bookable boolean NOT NULL DEFAULT true,
  excluded boolean NOT NULL DEFAULT false,
  attributes text[] NOT NULL DEFAULT '{}',
  sort_order integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT floor_table_pkey PRIMARY KEY (id),
  CONSTRAINT floor_table_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT floor_table_location_zone_id_key UNIQUE (location_id, zone_id, id),
  CONSTRAINT floor_table_zone_fkey FOREIGN KEY (location_id, zone_id) REFERENCES zone (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT floor_table_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT floor_table_label_check CHECK (label = btrim(label) AND length(label) BETWEEN 1 AND 50),
  CONSTRAINT floor_table_seats_check CHECK (seats BETWEEN 1 AND 100 AND min_party BETWEEN 1 AND seats),
  CONSTRAINT floor_table_shape_check CHECK (shape IN ('round', 'square', 'rectangle')),
  CONSTRAINT floor_table_priority_check CHECK (priority BETWEEN 0 AND 1000),
  CONSTRAINT floor_table_attributes_check CHECK (attributes <@ ARRAY['window', 'wheelchair', 'quiet']::text[]),
  CONSTRAINT floor_table_version_check CHECK (version >= 1)
);
COMMENT ON TABLE floor_table IS 'A table (data model: Table). Identity is id; label is only a label (PRODUCT-DECISIONS §10). excluded = not proposed automatically. Scope: organisation_id + location_id.';
CREATE INDEX floor_table_zone_idx ON floor_table (location_id, zone_id);

CREATE TABLE table_combination (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  zone_id uuid NOT NULL,
  name text NOT NULL,
  seats integer NOT NULL,
  min_party integer NOT NULL DEFAULT 1,
  priority integer NOT NULL DEFAULT 0,
  online_bookable boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT table_combination_pkey PRIMARY KEY (id),
  CONSTRAINT table_combination_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT table_combination_location_zone_id_key UNIQUE (location_id, zone_id, id),
  CONSTRAINT table_combination_zone_fkey FOREIGN KEY (location_id, zone_id) REFERENCES zone (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT table_combination_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT table_combination_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 100),
  CONSTRAINT table_combination_seats_check CHECK (seats BETWEEN 1 AND 500 AND min_party BETWEEN 1 AND seats),
  CONSTRAINT table_combination_priority_check CHECK (priority BETWEEN 0 AND 1000),
  CONSTRAINT table_combination_version_check CHECK (version >= 1)
);
COMMENT ON TABLE table_combination IS 'Tables booked together; linked only through combination_table (PRODUCT-DECISIONS §10). Scope: organisation_id + location_id.';
CREATE INDEX table_combination_zone_idx ON table_combination (location_id, zone_id);

CREATE TABLE combination_table (
  combination_id uuid NOT NULL,
  table_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  zone_id uuid NOT NULL,
  CONSTRAINT combination_table_pkey PRIMARY KEY (combination_id, table_id),
  -- Members live in the combination's own zone. Deferred, so a combination
  -- can move zone and replace its members in one transaction.
  CONSTRAINT combination_table_combination_fkey FOREIGN KEY (location_id, zone_id, combination_id)
    REFERENCES table_combination (location_id, zone_id, id) ON DELETE CASCADE ON UPDATE NO ACTION
    DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT combination_table_table_fkey FOREIGN KEY (location_id, zone_id, table_id)
    REFERENCES floor_table (location_id, zone_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION
    DEFERRABLE INITIALLY DEFERRED
);
COMMENT ON TABLE combination_table IS 'The only link between a combination and its tables; a booked combination occupies every table here (CAP-003). Scope: organisation_id + location_id.';
CREATE INDEX combination_table_table_idx ON combination_table (table_id);

CREATE TABLE table_block (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  table_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  reason text NOT NULL,
  note text,
  created_by uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT table_block_pkey PRIMARY KEY (id),
  CONSTRAINT table_block_table_fkey FOREIGN KEY (location_id, table_id) REFERENCES floor_table (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT table_block_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT table_block_period_check CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '366 days'),
  CONSTRAINT table_block_reason_check CHECK (reason IN ('maintenance', 'private_hire', 'damaged', 'other')),
  CONSTRAINT table_block_note_check CHECK (note IS NULL OR length(note) <= 500),
  CONSTRAINT table_block_version_check CHECK (version >= 1),
  CONSTRAINT table_block_no_overlap EXCLUDE USING gist (table_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
);
COMMENT ON TABLE table_block IS 'A table out of service from starts_at until ends_at (UTC instants): unavailable for new bookings; existing reservations are never moved, they show a conflict (OPT-012). Scope: organisation_id + location_id.';

CREATE TRIGGER zone_set_updated_at BEFORE UPDATE ON zone
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
CREATE TRIGGER floor_table_set_updated_at BEFORE UPDATE ON floor_table
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
CREATE TRIGGER table_combination_set_updated_at BEFORE UPDATE ON table_combination
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
CREATE TRIGGER table_block_set_updated_at BEFORE UPDATE ON table_block
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();

-- Row-level security (ADR 0002): organisation and, when set, location context.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['zone', 'floor_table', 'table_combination', 'combination_table', 'table_block'] LOOP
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

-- migrate:down
DROP TABLE IF EXISTS table_block;
DROP TABLE IF EXISTS combination_table;
DROP TABLE IF EXISTS table_combination;
DROP TABLE IF EXISTS floor_table;
DROP TABLE IF EXISTS zone;
