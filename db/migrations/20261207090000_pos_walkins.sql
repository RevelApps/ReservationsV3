-- migrate:up
-- Block B35 — POS walk-in import (POS-001, ADM-003 adapter side; FEAT-008
-- v2.0 V1 scope; decisions B16, T9; ADR 0015; registers DR-03, DR-99).
--
-- Expand only; no existing row changes.
--   pos_connection gains the signing secret of its walk-in events: stored
--     encrypted (AES-256-GCM under ENCRYPTION_KEY; verifying an HMAC needs
--     the secret itself, so it cannot be a hash), when and by whom it was
--     issued, and the status `active` (a secret exists). Existing rows stay
--     `pending` without a secret.
--   pos_event — every walk-in event a connection delivered, keyed on
--     (connection, event id): a repeated delivery returns the first result.
--     It keeps the event's time, party size and table name, what happened
--     (seated, unassigned, refused, rejected; reason and code) and the
--     reservation it created. No guest data, no raw payload. Never deleted
--     by the application.
--   app_pos_connection_for_intake — the unauthenticated intake's only
--     cross-tenant read: one connection's scope, status and encrypted secret.
--   app_admin_pos_connections — recreated with `secret_issued_at`.
-- Backward compatibility: the previous application version ignores the new
-- columns and table and never sees `active` (no secret is issued before this
-- version). Locking: three nullable columns without default and a replaced
-- check on `pos_connection` (small table); a new table.
-- Reversible: down drops the table, the columns and the function, and turns
-- `active` connections back into `pending` (their secrets are dropped with
-- the column; the POS must get a new secret after a roll-forward).

ALTER TABLE pos_connection
  ADD COLUMN secret_ciphertext text,
  ADD COLUMN secret_issued_at timestamptz,
  ADD COLUMN secret_issued_by uuid,
  ADD CONSTRAINT pos_connection_secret_issued_by_fkey FOREIGN KEY (secret_issued_by) REFERENCES user_ (id)
    ON DELETE RESTRICT,
  DROP CONSTRAINT pos_connection_status_check,
  ADD CONSTRAINT pos_connection_status_check CHECK (status IN ('pending', 'active', 'removed')),
  ADD CONSTRAINT pos_connection_secret_check
    CHECK ((secret_ciphertext IS NULL) = (secret_issued_at IS NULL)
           AND (secret_issued_at IS NULL) = (secret_issued_by IS NULL)
           AND (status <> 'active' OR secret_ciphertext IS NOT NULL)
           AND (secret_ciphertext IS NULL OR length(secret_ciphertext) <= 500));
COMMENT ON COLUMN pos_connection.secret_ciphertext IS 'The walk-in events'' signing secret, AES-256-GCM under ENCRYPTION_KEY (block B35; DR-99 b). Never returned after issuing; never logged.';

CREATE TABLE pos_event (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  external_event_id text NOT NULL,
  kind text NOT NULL DEFAULT 'walk_in',
  occurred_at timestamptz,
  party_size integer,
  table_ref text,
  received_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'processing',
  reason text,
  code text,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  reservation_id uuid,
  seat_label text,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_event_pkey PRIMARY KEY (id),
  CONSTRAINT pos_event_connection_key UNIQUE (connection_id, external_event_id),
  CONSTRAINT pos_event_connection_fkey FOREIGN KEY (connection_id) REFERENCES pos_connection (id) ON DELETE RESTRICT,
  CONSTRAINT pos_event_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT pos_event_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT pos_event_reservation_fkey FOREIGN KEY (reservation_id) REFERENCES reservation (id) ON DELETE RESTRICT,
  CONSTRAINT pos_event_external_event_id_check CHECK (length(external_event_id) BETWEEN 1 AND 100),
  CONSTRAINT pos_event_kind_check CHECK (kind = 'walk_in'),
  CONSTRAINT pos_event_party_size_check CHECK (party_size IS NULL OR party_size BETWEEN 1 AND 100),
  CONSTRAINT pos_event_table_ref_check CHECK (table_ref IS NULL OR length(table_ref) BETWEEN 1 AND 50),
  CONSTRAINT pos_event_status_check
    CHECK (status IN ('processing', 'seated', 'unassigned', 'refused', 'rejected')),
  CONSTRAINT pos_event_reason_check
    CHECK (reason IS NULL OR reason IN ('table_taken', 'table_unknown', 'no_table', 'capacity', 'invalid',
                                         'too_old', 'in_future', 'walkins_off')),
  CONSTRAINT pos_event_code_check CHECK (code IS NULL OR length(code) <= 100),
  CONSTRAINT pos_event_issues_check CHECK (jsonb_typeof(issues) = 'array' AND jsonb_array_length(issues) <= 20),
  CONSTRAINT pos_event_seat_label_check CHECK (seat_label IS NULL OR length(seat_label) <= 100),
  -- A walk-in was created exactly when the event was seated or unassigned.
  CONSTRAINT pos_event_reservation_check
    CHECK ((reservation_id IS NOT NULL) = (status IN ('seated', 'unassigned'))),
  CONSTRAINT pos_event_processed_check CHECK ((status = 'processing') = (processed_at IS NULL))
);
COMMENT ON TABLE pos_event IS 'Walk-in events delivered by a POS connection (block B35; POS-001; DR-99): keyed on (connection_id, external_event_id) so a repeated delivery returns the first result; the outcome and the reservation created. No guest data, no raw payload. Scope: organisation_id + location_id.';
CREATE INDEX pos_event_location_idx ON pos_event (location_id, received_at DESC);
CREATE INDEX pos_event_organisation_id_idx ON pos_event (organisation_id);
CREATE INDEX pos_event_reservation_idx ON pos_event (reservation_id) WHERE reservation_id IS NOT NULL;
CREATE TRIGGER pos_event_set_updated_at BEFORE UPDATE ON pos_event
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE pos_event ENABLE ROW LEVEL SECURITY;
CREATE POLICY pos_event_tenant_isolation ON pos_event
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON pos_event FROM guestit_app;

-- The intake has no session: it learns the connection's scope here, then works in that tenant context.
CREATE FUNCTION app_pos_connection_for_intake(p_connection_id uuid)
RETURNS TABLE (id uuid, organisation_id uuid, location_id uuid, provider text, status text,
               secret_ciphertext text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT c.id, c.organisation_id, c.location_id, c.provider, c.status, c.secret_ciphertext
  FROM public.pos_connection c
  WHERE c.id = p_connection_id
$$;
COMMENT ON FUNCTION app_pos_connection_for_intake(uuid) IS
  'One POS connection''s scope, status and encrypted secret, for the signed walk-in intake (block B35).';
REVOKE ALL ON FUNCTION app_pos_connection_for_intake(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_pos_connection_for_intake(uuid) TO guestit_app;

DROP FUNCTION app_admin_pos_connections();
CREATE FUNCTION app_admin_pos_connections()
RETURNS TABLE (id uuid, organisation_id uuid, organisation_name text, location_id uuid, location_name text,
               provider text, mode text, status text, version integer, created_at timestamptz,
               removed_at timestamptz, last_event_at timestamptz, secret_issued_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT c.id, c.organisation_id, o.name, c.location_id, l.name, c.provider, c.mode, c.status, c.version,
         c.created_at, c.removed_at, c.last_event_at, c.secret_issued_at
  FROM public.pos_connection c
  JOIN public.organisation o ON o.id = c.organisation_id
  JOIN public.location l ON l.id = c.location_id
  ORDER BY c.created_at DESC, c.id
  LIMIT 500
$$;
COMMENT ON FUNCTION app_admin_pos_connections() IS
  'POS connection records of every organisation, for the Guestit Admin console (integration.manage).';
REVOKE ALL ON FUNCTION app_admin_pos_connections() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_pos_connections() TO guestit_app;

-- migrate:down
DROP FUNCTION app_admin_pos_connections();
CREATE FUNCTION app_admin_pos_connections()
RETURNS TABLE (id uuid, organisation_id uuid, organisation_name text, location_id uuid, location_name text,
               provider text, mode text, status text, version integer, created_at timestamptz,
               removed_at timestamptz, last_event_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT c.id, c.organisation_id, o.name, c.location_id, l.name, c.provider, c.mode, c.status, c.version,
         c.created_at, c.removed_at, c.last_event_at
  FROM public.pos_connection c
  JOIN public.organisation o ON o.id = c.organisation_id
  JOIN public.location l ON l.id = c.location_id
  ORDER BY c.created_at DESC, c.id
  LIMIT 500
$$;
COMMENT ON FUNCTION app_admin_pos_connections() IS
  'POS connection records of every organisation, for the Guestit Admin console (integration.manage).';
REVOKE ALL ON FUNCTION app_admin_pos_connections() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_pos_connections() TO guestit_app;
DROP FUNCTION app_pos_connection_for_intake(uuid);
DROP TABLE pos_event;
UPDATE pos_connection SET status = 'pending' WHERE status = 'active';
ALTER TABLE pos_connection
  DROP CONSTRAINT pos_connection_secret_check,
  DROP CONSTRAINT pos_connection_status_check,
  ADD CONSTRAINT pos_connection_status_check CHECK (status IN ('pending', 'removed')),
  DROP CONSTRAINT pos_connection_secret_issued_by_fkey,
  DROP COLUMN secret_issued_by,
  DROP COLUMN secret_issued_at,
  DROP COLUMN secret_ciphertext;
