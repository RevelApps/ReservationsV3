-- migrate:up
-- Block B15 — reservation API, including the public booking API (RES-001..006,
-- RES-010, RES-012..014; decisions B10, B17, T3, T11; registers DR-64, DR-67).
--
-- Expand only.
--   reservation — the contact details the booker gave (name, email, phone),
--     kept on the reservation as in the prototype, so a booking that cannot be
--     linked to one guest profile (conflicting evidence, register DR-26) keeps
--     them for staff; a note and tags (RES-001 inputs); the guest's manage
--     link: only the SHA-256 hash of a 128-bit token and its expiry, the
--     planned end of the visit (RES-013).
--   location_reservation_settings — cancel_hours: free self-service
--     cancellation up to and including exactly this many hours before the
--     arrival (prototype cancelHrs, default 24).
--   guest_merge — moved_reservation_ids: the reservations a merge re-pointed
--     to the surviving guest, so its undo moves exactly those back (DR-64).
--   idempotency_record — stored answers of mutations for 24 hours (API
--     contract § Common): one row per organisation, caller and key, with the
--     hash of the request; row-level security like every tenant table.
--   public_request — rate-limiter evidence of the public booking and manage
--     routes (per IP and per location), like auth_attempt; holds IP addresses.
--   app_resolve_public_location / app_resolve_manage_token — the public routes
--     arrive before any tenant context exists: find the scope of a public slug
--     or a manage-token hash and return ids only (SECURITY DEFINER, like
--     app_resolve_trusted_device). The caller then works inside that context.

ALTER TABLE reservation
  ADD COLUMN guest_name text,
  ADD COLUMN guest_email citext,
  ADD COLUMN guest_phone text,
  ADD COLUMN note text,
  ADD COLUMN tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN manage_token_hash bytea,
  ADD COLUMN manage_token_expires_at timestamptz,
  ADD CONSTRAINT reservation_guest_name_check CHECK (guest_name IS NULL OR length(guest_name) BETWEEN 1 AND 200),
  ADD CONSTRAINT reservation_guest_email_check CHECK (guest_email IS NULL OR length(guest_email) BETWEEN 3 AND 254),
  ADD CONSTRAINT reservation_guest_phone_check CHECK (guest_phone IS NULL OR guest_phone ~ '^\+[1-9][0-9]{6,14}$'),
  ADD CONSTRAINT reservation_note_check CHECK (note IS NULL OR length(note) BETWEEN 1 AND 1000),
  ADD CONSTRAINT reservation_tags_check CHECK (cardinality(tags) <= 20),
  ADD CONSTRAINT reservation_manage_token_check
    CHECK ((manage_token_hash IS NULL) = (manage_token_expires_at IS NULL));

COMMENT ON COLUMN reservation.guest_name IS 'Contact as the booker gave it (block B15); personal data, anonymised with the guest.';
COMMENT ON COLUMN reservation.guest_email IS 'Contact as the booker gave it (block B15); personal data.';
COMMENT ON COLUMN reservation.guest_phone IS 'E.164 (block B15); personal data.';
COMMENT ON COLUMN reservation.manage_token_hash IS 'SHA-256 of the 128-bit manage-link token (RES-013); the token itself is never stored.';
COMMENT ON COLUMN reservation.manage_token_expires_at IS 'The manage link works until the planned end of the visit (block B15).';

CREATE UNIQUE INDEX reservation_manage_token_hash_key ON reservation (manage_token_hash)
  WHERE manage_token_hash IS NOT NULL;

ALTER TABLE location_reservation_settings
  ADD COLUMN cancel_hours integer NOT NULL DEFAULT 24,
  ADD CONSTRAINT location_reservation_settings_cancel_hours_check CHECK (cancel_hours BETWEEN 0 AND 720);

COMMENT ON COLUMN location_reservation_settings.cancel_hours IS 'Guests cancel free of charge up to and including exactly this many hours before arrival (RES-013; prototype cancelHrs).';

ALTER TABLE guest_merge
  ADD COLUMN moved_reservation_ids uuid[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN guest_merge.moved_reservation_ids IS 'Reservations re-pointed to the target by this merge; the undo moves exactly these back (register DR-64).';

CREATE TABLE idempotency_record (
  organisation_id uuid NOT NULL,
  caller text NOT NULL,
  key text NOT NULL,
  request_hash bytea NOT NULL,
  status_code integer,
  response_body jsonb,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  CONSTRAINT idempotency_record_pkey PRIMARY KEY (organisation_id, caller, key),
  CONSTRAINT idempotency_record_organisation_id_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT idempotency_record_key_check CHECK (length(key) BETWEEN 8 AND 128),
  CONSTRAINT idempotency_record_caller_check CHECK (caller ~ '^(user|public|manage):' AND length(caller) <= 200),
  CONSTRAINT idempotency_record_status_check CHECK (status_code IS NULL OR status_code BETWEEN 200 AND 299)
);
COMMENT ON TABLE idempotency_record IS 'Stored answers of mutations for 24 hours (block B15). status_code NULL = still running. Holds personal data until expires_at.';
CREATE INDEX idempotency_record_expires_at_idx ON idempotency_record (expires_at);

ALTER TABLE idempotency_record ENABLE ROW LEVEL SECURITY;
CREATE POLICY idempotency_record_tenant_isolation ON idempotency_record
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());

CREATE TABLE public_request (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  kind text NOT NULL,
  ip text,
  location_id uuid,
  occurred_at timestamptz NOT NULL,
  CONSTRAINT public_request_pkey PRIMARY KEY (id),
  CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel'))
);
COMMENT ON TABLE public_request IS 'Rate-limiter evidence of the public routes (block B15). Holds IP addresses: retention arrives with block B28, like auth_attempt.';
CREATE INDEX public_request_kind_ip_occurred_at_idx ON public_request (kind, ip, occurred_at);
CREATE INDEX public_request_location_occurred_at_idx ON public_request (location_id, occurred_at);
REVOKE UPDATE ON public_request FROM guestit_app;

CREATE FUNCTION app_resolve_public_location(p_slug text)
RETURNS TABLE (organisation_id uuid, location_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT l.organisation_id, l.id
  FROM public.location l
  WHERE l.public_slug = p_slug
    AND l.archived_at IS NULL
$$;
COMMENT ON FUNCTION app_resolve_public_location(text) IS
  'Scope of the active location with this public slug (public booking pages); returns ids only.';
REVOKE ALL ON FUNCTION app_resolve_public_location(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_public_location(text) TO guestit_app;

CREATE FUNCTION app_resolve_manage_token(p_token_hash bytea)
RETURNS TABLE (organisation_id uuid, location_id uuid, reservation_id uuid, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT r.organisation_id, r.location_id, r.id, r.manage_token_expires_at
  FROM public.reservation r
  WHERE r.manage_token_hash = p_token_hash
$$;
COMMENT ON FUNCTION app_resolve_manage_token(bytea) IS
  'Scope of the reservation with this manage-token hash (guest self-service); returns ids and the expiry only.';
REVOKE ALL ON FUNCTION app_resolve_manage_token(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_manage_token(bytea) TO guestit_app;

-- Expired stored answers (personal data) are removed by the idempotency.purge
-- job, through this function (platform scope, no tenant context). It deletes
-- only rows past their expiry, and only when called with p_delete = true (the
-- job's IDEMPOTENCY_PURGE=on switch); otherwise it counts them.
CREATE FUNCTION app_purge_idempotency(p_now timestamptz, p_delete boolean)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  IF p_delete THEN
    DELETE FROM public.idempotency_record WHERE expires_at <= p_now;
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSE
    SELECT count(*)::integer INTO n FROM public.idempotency_record WHERE expires_at <= p_now;
  END IF;
  RETURN n;
END
$$;
COMMENT ON FUNCTION app_purge_idempotency(timestamptz, boolean) IS
  'Counts, or with p_delete removes, idempotency records past their expiry (block B15); returns the number.';
REVOKE ALL ON FUNCTION app_purge_idempotency(timestamptz, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_purge_idempotency(timestamptz, boolean) TO guestit_app;

-- migrate:down
DROP FUNCTION IF EXISTS app_purge_idempotency(timestamptz, boolean);
DROP FUNCTION IF EXISTS app_resolve_manage_token(bytea);
DROP FUNCTION IF EXISTS app_resolve_public_location(text);
DROP TABLE IF EXISTS public_request;
DROP TABLE IF EXISTS idempotency_record;
ALTER TABLE guest_merge DROP COLUMN IF EXISTS moved_reservation_ids;
ALTER TABLE location_reservation_settings
  DROP CONSTRAINT IF EXISTS location_reservation_settings_cancel_hours_check,
  DROP COLUMN IF EXISTS cancel_hours;
DROP INDEX IF EXISTS reservation_manage_token_hash_key;
ALTER TABLE reservation
  DROP CONSTRAINT IF EXISTS reservation_manage_token_check,
  DROP CONSTRAINT IF EXISTS reservation_tags_check,
  DROP CONSTRAINT IF EXISTS reservation_note_check,
  DROP CONSTRAINT IF EXISTS reservation_guest_phone_check,
  DROP CONSTRAINT IF EXISTS reservation_guest_email_check,
  DROP CONSTRAINT IF EXISTS reservation_guest_name_check,
  DROP COLUMN IF EXISTS manage_token_expires_at,
  DROP COLUMN IF EXISTS manage_token_hash,
  DROP COLUMN IF EXISTS tags,
  DROP COLUMN IF EXISTS note,
  DROP COLUMN IF EXISTS guest_phone,
  DROP COLUMN IF EXISTS guest_email,
  DROP COLUMN IF EXISTS guest_name;
