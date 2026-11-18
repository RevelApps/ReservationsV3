-- migrate:up
-- Block B20 — optimizer: suggestions, locks and decision log (OPT-005..009;
-- decision B11 advice only; TABLE-OPTIMIZATION-ARCHITECTURE § 5–8; register
-- DR-86).
--
-- Expand only; existing rows keep their meaning.
--   optimizer_decision — the decision log (DR-86 b): one row per table
--     assignment the system or staff makes (online auto-seat, staff choice,
--     walk-in, applied suggestion or plan) and one per ignored suggestion.
--     A row holds the candidates with the reason each was discarded, the
--     constraints, the score components and weights, the versions and the
--     staff choice; the real outcome (arrival, seating, departure, no-show,
--     cancellation, final table) is written into it when it happens (DR-86 d).
--     Append-only like the audit: the application inserts rows and may update
--     only the outcome columns. No personal data: ids, seat labels, reasons
--     and numbers. Reservation and assignment ids are not foreign keys, so
--     the log outlives a changed assignment (like audit_event).
-- Backward compatibility: a new table only; the previous application version
-- never reads it. Locking: none on existing tables. Reversible: down drops it.

CREATE TABLE optimizer_decision (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL,
  kind text NOT NULL,
  trigger text NOT NULL,
  origin text,
  reservation_id uuid NOT NULL,
  reservation_version integer NOT NULL,
  assignment_id uuid,
  seat_json jsonb,
  plan_id uuid,
  optimizer_version text,
  mode text NOT NULL DEFAULT 'advice',
  candidates_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  constraints_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  scores_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  moves_json jsonb,
  predicted_duration_min integer,
  prediction_ids uuid[] NOT NULL DEFAULT '{}',
  confidence numeric(4, 3),
  staff_override boolean NOT NULL DEFAULT false,
  override_reason text,
  actor_type text NOT NULL,
  actor_id uuid,
  actual_table_id uuid,
  actual_combination_id uuid,
  actual_arrival_at timestamptz,
  actual_seated_at timestamptz,
  actual_departed_at timestamptz,
  final_status text,
  CONSTRAINT optimizer_decision_pkey PRIMARY KEY (id),
  CONSTRAINT optimizer_decision_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT optimizer_decision_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT optimizer_decision_kind_check CHECK (kind IN ('assignment', 'ignored')),
  CONSTRAINT optimizer_decision_trigger_check
    CHECK (trigger IN ('booking', 'cancel', 'late', 'no_show', 'walk_in', 'block', 'manual', 'replan')),
  CONSTRAINT optimizer_decision_origin_check
    CHECK (origin IS NULL OR origin IN ('staff', 'engine', 'optimizer', 'import', 'pos')),
  CONSTRAINT optimizer_decision_mode_check CHECK (mode = 'advice'),
  CONSTRAINT optimizer_decision_actor_type_check CHECK (actor_type IN ('staff', 'guest', 'system', 'import')),
  CONSTRAINT optimizer_decision_final_status_check
    CHECK (final_status IS NULL OR final_status IN ('finished', 'no_show', 'cancelled')),
  -- An assignment names the assignment, its seat and its origin; an ignored
  -- suggestion names the plan and the moves that were ignored.
  CONSTRAINT optimizer_decision_shape_check CHECK (
    (kind = 'assignment' AND assignment_id IS NOT NULL AND seat_json IS NOT NULL AND origin IS NOT NULL)
    OR (kind = 'ignored' AND assignment_id IS NULL AND plan_id IS NOT NULL AND moves_json IS NOT NULL)
  ),
  CONSTRAINT optimizer_decision_plan_check CHECK ((plan_id IS NULL) = (optimizer_version IS NULL)),
  CONSTRAINT optimizer_decision_json_check CHECK (
    jsonb_typeof(candidates_json) = 'array' AND jsonb_typeof(constraints_json) = 'object'
    AND jsonb_typeof(scores_json) = 'object' AND (seat_json IS NULL OR jsonb_typeof(seat_json) = 'object')
    AND (moves_json IS NULL OR jsonb_typeof(moves_json) = 'array')
  ),
  CONSTRAINT optimizer_decision_actual_seat_check CHECK (actual_table_id IS NULL OR actual_combination_id IS NULL),
  CONSTRAINT optimizer_decision_confidence_check CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  CONSTRAINT optimizer_decision_override_reason_check CHECK (override_reason IS NULL OR length(override_reason) <= 500)
);
COMMENT ON TABLE optimizer_decision IS 'The optimizer decision log (OPT-008, OPT-009; block B20; DR-86): every table assignment and every ignored suggestion with candidates, discard reasons, scores, versions and the staff choice; the real outcome is filled in when it happens. Append-only except the outcome columns; no personal data. Scope: organisation_id + location_id.';
CREATE INDEX optimizer_decision_location_occurred_idx ON optimizer_decision (location_id, occurred_at, id);
CREATE INDEX optimizer_decision_reservation_idx ON optimizer_decision (reservation_id);
CREATE INDEX optimizer_decision_assignment_idx ON optimizer_decision (assignment_id) WHERE assignment_id IS NOT NULL;
CREATE INDEX optimizer_decision_ignored_idx ON optimizer_decision (location_id, plan_id) WHERE kind = 'ignored';
ALTER TABLE optimizer_decision ENABLE ROW LEVEL SECURITY;
CREATE POLICY optimizer_decision_tenant_isolation ON optimizer_decision
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE UPDATE, DELETE ON optimizer_decision FROM guestit_app;
GRANT UPDATE (actual_table_id, actual_combination_id, actual_arrival_at, actual_seated_at, actual_departed_at, final_status)
  ON optimizer_decision TO guestit_app;

-- migrate:down
DROP TABLE IF EXISTS optimizer_decision;
