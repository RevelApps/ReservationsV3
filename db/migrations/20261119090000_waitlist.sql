-- migrate:up
-- Block B17 — the waitlist (RES-009; register DR-68).
--
-- Expand only.
--   location_reservation_settings — the waitlist settings of the prototype
--     (rules.waitlist, gen.quotedWait, gen.waitResponse): on or off (default
--     on), the wait time quoted to a new guest (null = not mentioned) and the
--     minutes a guest has to answer an offer (default 15). The screen arrives
--     in block B22; SMS on/off with messaging (block B36).
--   waitlist_entry — a guest waiting for a table on one business date: name,
--     phone (needed to offer a place), party size, wanted time, priority, and
--     the current offer (a table or combination, with its answer deadline).
--     It ends seated (an accepted offer), booked (converted to a reservation)
--     or removed; never deleted. Holds personal data (name, phone): retention
--     arrives with block B28, like the contact on a reservation (DR-67).

ALTER TABLE location_reservation_settings
  ADD COLUMN waitlist_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN waitlist_quoted_minutes integer,
  ADD COLUMN waitlist_answer_minutes integer NOT NULL DEFAULT 15,
  ADD CONSTRAINT location_reservation_settings_waitlist_quoted_check
    CHECK (waitlist_quoted_minutes IS NULL OR waitlist_quoted_minutes BETWEEN 1 AND 240),
  ADD CONSTRAINT location_reservation_settings_waitlist_answer_check
    CHECK (waitlist_answer_minutes BETWEEN 1 AND 120);

COMMENT ON COLUMN location_reservation_settings.waitlist_enabled IS 'The waitlist is in use (prototype rules.waitlist; block B17).';
COMMENT ON COLUMN location_reservation_settings.waitlist_quoted_minutes IS 'Wait time quoted to a new waitlist guest; null = not mentioned (prototype gen.quotedWait).';
COMMENT ON COLUMN location_reservation_settings.waitlist_answer_minutes IS 'Minutes a waitlist guest has to answer an offer (prototype gen.waitResponse).';

CREATE TABLE waitlist_entry (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  business_date date NOT NULL,
  name text NOT NULL,
  phone text,
  party_size integer NOT NULL,
  wanted_time time,
  quoted_minutes integer,
  priority text NOT NULL DEFAULT 'normal',
  note text,
  status text NOT NULL DEFAULT 'waiting',
  offer_table_id uuid,
  offer_combination_id uuid,
  offer_expires_at timestamptz,
  offered_at timestamptz,
  reservation_id uuid,
  closed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT waitlist_entry_pkey PRIMARY KEY (id),
  CONSTRAINT waitlist_entry_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT waitlist_entry_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT waitlist_entry_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT waitlist_entry_offer_table_fkey FOREIGN KEY (location_id, offer_table_id)
    REFERENCES floor_table (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT waitlist_entry_offer_combination_fkey FOREIGN KEY (location_id, offer_combination_id)
    REFERENCES table_combination (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT waitlist_entry_reservation_fkey FOREIGN KEY (location_id, reservation_id)
    REFERENCES reservation (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT waitlist_entry_name_check CHECK (length(name) BETWEEN 1 AND 200),
  CONSTRAINT waitlist_entry_phone_check CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{6,14}$'),
  CONSTRAINT waitlist_entry_party_size_check CHECK (party_size BETWEEN 1 AND 1000),
  CONSTRAINT waitlist_entry_quoted_check CHECK (quoted_minutes IS NULL OR quoted_minutes BETWEEN 1 AND 240),
  CONSTRAINT waitlist_entry_priority_check CHECK (priority IN ('normal', 'high')),
  CONSTRAINT waitlist_entry_note_check CHECK (note IS NULL OR length(note) BETWEEN 1 AND 1000),
  CONSTRAINT waitlist_entry_status_check CHECK (status IN ('waiting', 'offered', 'seated', 'booked', 'removed')),
  -- An open offer names exactly one table or combination, its time and its deadline; nothing else has one.
  CONSTRAINT waitlist_entry_offer_check CHECK (
    (status = 'offered') = (offer_expires_at IS NOT NULL)
    AND (offer_expires_at IS NULL) = (offered_at IS NULL)
    AND (status = 'offered') = ((offer_table_id IS NULL) <> (offer_combination_id IS NULL))
  ),
  -- Seated and booked entries point at their reservation; closed entries carry the moment.
  CONSTRAINT waitlist_entry_reservation_check CHECK ((status IN ('seated', 'booked')) = (reservation_id IS NOT NULL)),
  CONSTRAINT waitlist_entry_closed_check CHECK ((status IN ('seated', 'booked', 'removed')) = (closed_at IS NOT NULL)),
  CONSTRAINT waitlist_entry_version_check CHECK (version >= 1)
);
COMMENT ON TABLE waitlist_entry IS 'A guest waiting for a table (RES-009; block B17). Never deleted: it ends seated, booked or removed. Holds personal data (name, phone). Scope: organisation_id + location_id.';
CREATE INDEX waitlist_entry_open_idx ON waitlist_entry (location_id, business_date)
  WHERE status IN ('waiting', 'offered');

CREATE TRIGGER waitlist_entry_set_updated_at BEFORE UPDATE ON waitlist_entry
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();

ALTER TABLE waitlist_entry ENABLE ROW LEVEL SECURITY;
CREATE POLICY waitlist_entry_tenant_isolation ON waitlist_entry
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

REVOKE DELETE ON waitlist_entry FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS waitlist_entry;
ALTER TABLE location_reservation_settings
  DROP CONSTRAINT IF EXISTS location_reservation_settings_waitlist_answer_check,
  DROP CONSTRAINT IF EXISTS location_reservation_settings_waitlist_quoted_check,
  DROP COLUMN IF EXISTS waitlist_answer_minutes,
  DROP COLUMN IF EXISTS waitlist_quoted_minutes,
  DROP COLUMN IF EXISTS waitlist_enabled;
