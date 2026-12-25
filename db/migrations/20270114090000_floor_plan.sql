-- FEAT-041 (DR-208): the drawn floor plan of a location, taken over from the till.
--
--   floor_plan        — one drawn room: a name, an order and a floor colour. Not a zone: one drawing may show
--     several zones, and a zone may be spread over drawings.
--   floor_plan_table  — where a table stands on a plan. A table stands on at most one plan. It goes with the
--     table when that is deleted; an archived table keeps its row and is not shown.
--   floor_plan_object — walls, bar, plants and texts: shown only.
--
-- 1. Forward: three new tables with row-level security (organisation and location context).
-- 2. Backward compatibility: new tables only; floor_table and zone do not change.
-- 3. Rollback: drops them; the drawing can be taken over from the till again.
-- 4. Data volume: at most 30 plans and 500 objects per location. 5. Locking: none on existing rows.
-- 6. Indexes: floor_plan (location_id); floor_plan_table (plan_id), its primary key covers the table;
--    floor_plan_object (plan_id).
-- 7. Constraints: positions and sizes in the till's board units (1410 × 950); composite foreign keys keep a plan
--    and its tables in one location.
-- 8. Deployment order: migration before the code that uses it. 9. Recoverability: one transaction.

-- migrate:up
CREATE TABLE floor_plan (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  name text NOT NULL,
  sort_order integer NOT NULL,
  background_colour text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT floor_plan_pkey PRIMARY KEY (id),
  CONSTRAINT floor_plan_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT floor_plan_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT floor_plan_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT floor_plan_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 100),
  CONSTRAINT floor_plan_sort_order_check CHECK (sort_order >= 0),
  CONSTRAINT floor_plan_background_check CHECK (background_colour IS NULL OR background_colour ~ '^#[0-9a-f]{6}$')
);
COMMENT ON TABLE floor_plan IS 'A drawn room of a location, taken over from the till (FEAT-041; DR-208). Replaced as a whole, never edited in Book. Scope: organisation_id + location_id.';

CREATE TABLE floor_plan_table (
  table_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  board_left integer NOT NULL,
  board_top integer NOT NULL,
  board_width integer NOT NULL,
  board_height integer NOT NULL,
  shape text NOT NULL,
  turned boolean NOT NULL DEFAULT false,
  CONSTRAINT floor_plan_table_pkey PRIMARY KEY (table_id),
  CONSTRAINT floor_plan_table_table_fkey FOREIGN KEY (location_id, table_id)
    REFERENCES floor_table (location_id, id) ON DELETE CASCADE,
  CONSTRAINT floor_plan_table_plan_fkey FOREIGN KEY (location_id, plan_id)
    REFERENCES floor_plan (location_id, id) ON DELETE CASCADE,
  CONSTRAINT floor_plan_table_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT floor_plan_table_position_check
    CHECK (board_left BETWEEN -5000 AND 5000 AND board_top BETWEEN -5000 AND 5000),
  CONSTRAINT floor_plan_table_size_check
    CHECK (board_width BETWEEN 1 AND 5000 AND board_height BETWEEN 1 AND 5000),
  CONSTRAINT floor_plan_table_shape_check CHECK (shape IN ('round', 'square', 'rectangle'))
);
COMMENT ON TABLE floor_plan_table IS 'Where a table stands on a drawn plan, in the till''s board units (1410 x 950); a table stands on one plan at most. The middle of the box is the middle of the table; width and height are also its scale (100 = normal size). Shape here is how it is drawn; seats, minimum and online booking stay on floor_table. Scope: organisation_id + location_id.';
CREATE INDEX floor_plan_table_plan_idx ON floor_plan_table (plan_id);

CREATE TABLE floor_plan_object (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  plan_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  sort_order integer NOT NULL,
  board_left integer NOT NULL,
  board_top integer NOT NULL,
  board_width integer NOT NULL,
  board_height integer NOT NULL,
  till_shape integer NOT NULL,
  till_backdrop integer NOT NULL DEFAULT 0,
  quarter_turns integer NOT NULL DEFAULT 0,
  label text,
  CONSTRAINT floor_plan_object_pkey PRIMARY KEY (id),
  CONSTRAINT floor_plan_object_plan_fkey FOREIGN KEY (location_id, plan_id)
    REFERENCES floor_plan (location_id, id) ON DELETE CASCADE,
  CONSTRAINT floor_plan_object_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT floor_plan_object_position_check
    CHECK (board_left BETWEEN -5000 AND 5000 AND board_top BETWEEN -5000 AND 5000),
  CONSTRAINT floor_plan_object_size_check
    CHECK (board_width BETWEEN 1 AND 5000 AND board_height BETWEEN 1 AND 5000),
  CONSTRAINT floor_plan_object_till_check
    CHECK (till_shape BETWEEN 0 AND 32767 AND till_backdrop BETWEEN 0 AND 32767),
  CONSTRAINT floor_plan_object_turns_check CHECK (quarter_turns BETWEEN 0 AND 3),
  CONSTRAINT floor_plan_object_label_check
    CHECK (label IS NULL OR (label = btrim(label) AND length(label) BETWEEN 1 AND 100))
);
COMMENT ON TABLE floor_plan_object IS 'Walls, bar, plants and texts of a drawn plan, shown only (FEAT-041). Scope: organisation_id + location_id.';
COMMENT ON COLUMN floor_plan_object.till_shape IS 'The till''s own code for the kind of object (its ShapeType), kept as it came: the screen decides how to draw it and leaves out what it does not know.';
CREATE INDEX floor_plan_object_plan_idx ON floor_plan_object (plan_id);

-- Row-level security (ADR 0002): organisation and, when set, location context.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['floor_plan', 'floor_plan_table', 'floor_plan_object'] LOOP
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
DROP TABLE floor_plan_object;
DROP TABLE floor_plan_table;
DROP TABLE floor_plan;
