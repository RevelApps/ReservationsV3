-- migrate:up
-- Block B32 — Booking Experiences and rewards (EXP-001; FEAT-007 v1.1 § 6.2
-- with its v2.0 update; decisions B14, B16; registers DR-19, DR-20, DR-95;
-- ADR 0008).
--
-- Expand only; nothing existing is dropped or rewritten, and no row is
-- backfilled. `reservation` itself is unchanged: the agreement is a child row.
--   booking_experience — a location's campaigns (P1). New ones start paused
--     (P15); one ever booked is never deleted (the foreign key below).
--   reservation_experience — the frozen agreement (P2), 1:0..1 per
--     reservation, written in the reservation's transaction. Usage against the
--     caps is counted from these rows, never stored (ADR 0008). `status`
--     `dropped`: staff decided after a move that the reward does not survive
--     (O2); a dropped agreement holds no cap place.
--   benefit_redemption — one row per use of a reward (version 1.1; DR-20).
--     Never deleted and never rewritten except the reversal columns; FEAT-008
--     extends it with POS references later (additively).
--   booking_experience_event — the booking page's "shown" and "selected"
--     signals (P13; DR-19), one row per widget session and offer, so a count
--     never runs twice for the same session. A random session id and no
--     personal data. Replaces FEAT-007's booking_experience_daily_stat: the
--     report counts these rows (DR-95 interpretation).
--   public_request — the rate-limit kind `experience_event` for those signals.
--   location_widget_settings.booking_experiences_enabled — the master switch
--     (P18; DR-95 d), on by default: nothing shows until an experience is
--     published.
--
-- Backward compatibility: the previous application version never reads the
-- new tables or column. Locking: new tables only, plus one ADD COLUMN with a
-- constant default (no rewrite). Deployment order: migration first.

CREATE TABLE booking_experience (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  name text NOT NULL,
  internal_description text,
  guest_title text NOT NULL,
  guest_text text NOT NULL,
  status text NOT NULL DEFAULT 'paused',
  mode text NOT NULL DEFAULT 'manual',
  weekdays smallint[] NOT NULL DEFAULT '{}',
  valid_from date,
  valid_until date,
  window_start time NOT NULL,
  window_end time NOT NULL,
  excluded_dates date[] NOT NULL DEFAULT '{}',
  service_name text,
  min_party smallint NOT NULL,
  max_party smallint NOT NULL,
  fixed_times time[] NOT NULL DEFAULT '{}',
  shift_earlier_min smallint[] NOT NULL DEFAULT '{}',
  shift_later_min smallint[] NOT NULL DEFAULT '{}',
  daily_cap integer NOT NULL,
  total_cap integer,
  duration_min smallint,
  min_lead_min smallint NOT NULL DEFAULT 0,
  reward_kind text NOT NULL,
  reward_label text NOT NULL,
  reward_basis text NOT NULL,
  reward_quantity smallint NOT NULL,
  reward_unit_cost numeric(8, 2) NOT NULL DEFAULT 0,
  guest_conditions text,
  version integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_experience_pkey PRIMARY KEY (id),
  CONSTRAINT booking_experience_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT booking_experience_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT booking_experience_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT booking_experience_created_by_fkey FOREIGN KEY (created_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT booking_experience_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT booking_experience_name_check CHECK (length(name) BETWEEN 1 AND 60),
  CONSTRAINT booking_experience_internal_description_check
    CHECK (internal_description IS NULL OR length(internal_description) <= 400),
  CONSTRAINT booking_experience_guest_title_check CHECK (length(guest_title) BETWEEN 1 AND 60),
  CONSTRAINT booking_experience_guest_text_check CHECK (length(guest_text) BETWEEN 1 AND 400),
  CONSTRAINT booking_experience_status_check CHECK (status IN ('active', 'paused')),
  CONSTRAINT booking_experience_mode_check CHECK (mode IN ('manual', 'smart')),
  CONSTRAINT booking_experience_weekdays_check CHECK (weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  CONSTRAINT booking_experience_valid_check CHECK (valid_from IS NULL OR valid_until IS NULL OR valid_from <= valid_until),
  CONSTRAINT booking_experience_window_check CHECK (window_start <= window_end),
  CONSTRAINT booking_experience_service_name_check CHECK (service_name IS NULL OR length(service_name) BETWEEN 1 AND 100),
  CONSTRAINT booking_experience_party_check CHECK (min_party BETWEEN 1 AND 30 AND max_party BETWEEN 1 AND 30
    AND min_party <= max_party),
  CONSTRAINT booking_experience_shifts_check CHECK (shift_earlier_min <@ ARRAY[30, 60]::smallint[]
    AND shift_later_min <@ ARRAY[30, 60]::smallint[]),
  CONSTRAINT booking_experience_caps_check CHECK (daily_cap BETWEEN 1 AND 200
    AND (total_cap IS NULL OR total_cap BETWEEN 1 AND 100000)),
  CONSTRAINT booking_experience_duration_check CHECK (duration_min IS NULL OR duration_min IN (60, 75, 90, 105, 120, 150)),
  CONSTRAINT booking_experience_lead_check CHECK (min_lead_min IN (0, 30, 60, 120, 240, 1440)),
  CONSTRAINT booking_experience_reward_kind_check CHECK (reward_kind IN
    ('first_soft_drink', 'welcome_drink', 'dessert', 'coffee', 'aperitif', 'side_dish', 'custom')),
  CONSTRAINT booking_experience_reward_label_check CHECK (length(reward_label) BETWEEN 1 AND 60),
  CONSTRAINT booking_experience_reward_basis_check CHECK (reward_basis IN ('per_person', 'per_reservation')),
  CONSTRAINT booking_experience_reward_quantity_check CHECK (reward_quantity BETWEEN 1 AND 10),
  CONSTRAINT booking_experience_reward_cost_check CHECK (reward_unit_cost >= 0),
  CONSTRAINT booking_experience_conditions_check CHECK (guest_conditions IS NULL OR length(guest_conditions) <= 300),
  CONSTRAINT booking_experience_version_check CHECK (version >= 1)
);
COMMENT ON TABLE booking_experience IS 'A location''s Booking Experiences (FEAT-007; block B32): an honest reward for booking a time that suits the restaurant better, offered only for times the availability check honours and within the daily and campaign caps. New ones start paused; one ever booked is paused, never deleted. No personal data. Scope: organisation_id + location_id.';
COMMENT ON COLUMN booking_experience.name IS 'For the team only; never sent to a guest (FEAT-007 P14).';
COMMENT ON COLUMN booking_experience.service_name IS 'Only inside a service of this name (lunch/dinner, S7), compared without regard to case; null = every service.';
COMMENT ON COLUMN booking_experience.reward_unit_cost IS 'An estimate for the report only (P12); nothing is ever charged.';
CREATE INDEX booking_experience_location_status_idx ON booking_experience (location_id, status);
CREATE TRIGGER booking_experience_set_updated_at BEFORE UPDATE ON booking_experience
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE booking_experience ENABLE ROW LEVEL SECURITY;
CREATE POLICY booking_experience_tenant_isolation ON booking_experience
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

CREATE TABLE reservation_experience (
  reservation_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  experience_id uuid NOT NULL,
  experience_name text NOT NULL,
  guest_title text NOT NULL,
  booked_date date NOT NULL,
  booked_time time NOT NULL,
  original_time time NOT NULL,
  reward_kind text NOT NULL,
  reward_label text NOT NULL,
  reward_basis text NOT NULL,
  reward_quantity smallint NOT NULL,
  reward_unit_cost numeric(8, 2) NOT NULL,
  guest_conditions text,
  committed_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'active',
  dropped_at timestamptz,
  dropped_by uuid,
  CONSTRAINT reservation_experience_pkey PRIMARY KEY (reservation_id),
  CONSTRAINT reservation_experience_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_experience_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  -- The agreement belongs to a reservation and an experience of the same location (composite keys).
  CONSTRAINT reservation_experience_reservation_fkey FOREIGN KEY (location_id, reservation_id)
    REFERENCES reservation (location_id, id) ON DELETE CASCADE,
  CONSTRAINT reservation_experience_experience_fkey FOREIGN KEY (location_id, experience_id)
    REFERENCES booking_experience (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT reservation_experience_dropped_by_fkey FOREIGN KEY (dropped_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT reservation_experience_status_check CHECK (status IN ('active', 'dropped')),
  CONSTRAINT reservation_experience_dropped_check CHECK ((status = 'dropped') = (dropped_at IS NOT NULL)),
  CONSTRAINT reservation_experience_times_check CHECK (booked_time <> original_time),
  CONSTRAINT reservation_experience_reward_basis_check CHECK (reward_basis IN ('per_person', 'per_reservation')),
  CONSTRAINT reservation_experience_reward_quantity_check CHECK (reward_quantity BETWEEN 1 AND 10),
  CONSTRAINT reservation_experience_reward_cost_check CHECK (reward_unit_cost >= 0)
);
COMMENT ON TABLE reservation_experience IS 'The frozen Booking Experience agreement of one reservation (FEAT-007 P2; block B32): everything the guest was promised at booking, never changed by a later edit of the experience. Usage against the caps is counted from live rows (ADR 0008). No personal data. Scope: organisation_id + location_id.';
COMMENT ON COLUMN reservation_experience.status IS 'active, or dropped: staff decided after a move that the reward does not survive (FEAT-007 O2); a dropped agreement holds no cap place and cannot be redeemed.';
CREATE INDEX reservation_experience_experience_idx ON reservation_experience (experience_id);
CREATE INDEX reservation_experience_location_date_idx ON reservation_experience (location_id, booked_date);
ALTER TABLE reservation_experience ENABLE ROW LEVEL SECURITY;
CREATE POLICY reservation_experience_tenant_isolation ON reservation_experience
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
-- The terms are frozen: only the drop columns may change (P2, O2).
REVOKE UPDATE, DELETE ON reservation_experience FROM guestit_app;
GRANT UPDATE (status, dropped_at, dropped_by) ON reservation_experience TO guestit_app;

CREATE TABLE benefit_redemption (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  benefit_ref text NOT NULL DEFAULT 'experience',
  quantity smallint NOT NULL,
  source text NOT NULL DEFAULT 'back_office',
  applied_by_user_id uuid,
  applied_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'applied',
  reversed_by_user_id uuid,
  reversed_at timestamptz,
  reversal_reason text,
  CONSTRAINT benefit_redemption_pkey PRIMARY KEY (id),
  CONSTRAINT benefit_redemption_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT benefit_redemption_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT benefit_redemption_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT benefit_redemption_agreement_fkey FOREIGN KEY (reservation_id)
    REFERENCES reservation_experience (reservation_id) ON DELETE CASCADE,
  CONSTRAINT benefit_redemption_reservation_fkey FOREIGN KEY (location_id, reservation_id)
    REFERENCES reservation (location_id, id) ON DELETE CASCADE,
  CONSTRAINT benefit_redemption_applied_by_fkey FOREIGN KEY (applied_by_user_id) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT benefit_redemption_reversed_by_fkey FOREIGN KEY (reversed_by_user_id)
    REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT benefit_redemption_ref_check CHECK (benefit_ref = 'experience'),
  CONSTRAINT benefit_redemption_quantity_check CHECK (quantity BETWEEN 1 AND 1000),
  CONSTRAINT benefit_redemption_source_check CHECK (source = 'back_office'),
  CONSTRAINT benefit_redemption_status_check CHECK (status IN ('applied', 'reversed')),
  CONSTRAINT benefit_redemption_reversal_check CHECK ((status = 'reversed') = (reversed_at IS NOT NULL)),
  CONSTRAINT benefit_redemption_reason_check CHECK (reversal_reason IS NULL OR length(reversal_reason) BETWEEN 3 AND 300)
);
COMMENT ON TABLE benefit_redemption IS 'One use of a reward (FEAT-007 v1.1 P7; block B32; DR-20, DR-95 b): quantity, who and when. Never deleted; a correction sets status reversed with who, when and why. Used = the sum of applied quantities. FEAT-008 adds POS references later. No personal data. Scope: organisation_id + location_id.';
CREATE INDEX benefit_redemption_reservation_idx ON benefit_redemption (reservation_id);
ALTER TABLE benefit_redemption ENABLE ROW LEVEL SECURITY;
CREATE POLICY benefit_redemption_tenant_isolation ON benefit_redemption
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
-- Append-only except the reversal (P7: a redemption is never deleted).
REVOKE UPDATE, DELETE ON benefit_redemption FROM guestit_app;
GRANT UPDATE (status, reversed_by_user_id, reversed_at, reversal_reason) ON benefit_redemption TO guestit_app;

CREATE TABLE booking_experience_event (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  experience_id uuid NOT NULL,
  session_id uuid NOT NULL,
  stat_date date NOT NULL,
  chosen_time time NOT NULL,
  alternative_time time NOT NULL,
  party_size smallint NOT NULL,
  kind text NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT booking_experience_event_pkey
    PRIMARY KEY (experience_id, session_id, stat_date, chosen_time, alternative_time, party_size, kind),
  CONSTRAINT booking_experience_event_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT booking_experience_event_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT booking_experience_event_experience_fkey FOREIGN KEY (location_id, experience_id)
    REFERENCES booking_experience (location_id, id) ON DELETE CASCADE,
  CONSTRAINT booking_experience_event_kind_check CHECK (kind IN ('shown', 'selected')),
  CONSTRAINT booking_experience_event_party_check CHECK (party_size BETWEEN 1 AND 1000)
);
COMMENT ON TABLE booking_experience_event IS 'Indicative "shown" and "selected" signals of the booking page (FEAT-007 P13; block B32; DR-19): one row per widget session and offer, so a session counts once. The session id is random; no personal data, no IP. Insert-only. Scope: organisation_id + location_id.';
CREATE INDEX booking_experience_event_location_date_idx ON booking_experience_event (location_id, stat_date);
ALTER TABLE booking_experience_event ENABLE ROW LEVEL SECURITY;
CREATE POLICY booking_experience_event_tenant_isolation ON booking_experience_event
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE UPDATE, DELETE ON booking_experience_event FROM guestit_app;

-- The booking page's experience signals get their own rate-limit kind (FEAT-007 P10, P13).
ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event'));

ALTER TABLE location_widget_settings ADD COLUMN booking_experiences_enabled boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN location_widget_settings.booking_experiences_enabled IS 'Booking Experiences on the booking page (FEAT-007 P18; DR-95 d): on by default; offers appear only once an experience is published. Off: no offers and the booking flow as without the feature; existing agreements stay.';

-- migrate:down
ALTER TABLE location_widget_settings DROP COLUMN IF EXISTS booking_experiences_enabled;
-- Rate-limiter evidence of the new kind only (IPs and times, ten minutes' worth matter); the old check needs it gone.
DELETE FROM public_request WHERE kind = 'experience_event';
ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify'));
DROP TABLE IF EXISTS booking_experience_event;
DROP TABLE IF EXISTS benefit_redemption;
DROP TABLE IF EXISTS reservation_experience;
DROP TABLE IF EXISTS booking_experience;
