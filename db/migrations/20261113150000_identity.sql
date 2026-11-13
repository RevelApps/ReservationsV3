-- Staff identity (block B05; ADR 0013, decisions B1, B2, T7;
-- docs/security/AUTHENTICATION.md, docs/database/DATA-MODEL.md § User …
-- Session / OneTimeToken).
--
-- 1. Forward: the global identity tables user_, password_credential,
--    staff_pin, session, one_time_token, pin_failure and auth_attempt; the
--    tenant table trusted_device (row-level security on organisation_id);
--    app_resolve_trusted_device() for the device cookie, which arrives before
--    any tenant context exists.
--    Global tables are not tenant-bound (a user may belong to several
--    organisations; sign-in happens before a tenant is chosen), so they carry
--    no scope column and no tenant policy; scripts/check_tenancy.py lists them
--    with that reason. Secrets are stored only as hashes: Argon2id for
--    passwords and PINs, SHA-256 for random 256-bit tokens (session, CSRF,
--    device, one-time tokens).
--    The application role may not DELETE from any of these tables: sessions,
--    tokens and devices are revoked or consumed, never removed (an expired
--    row is evidence until retention removes it, blocks B07/B28).
-- 2. Backward compatibility: new tables only.
-- 3. Rollback: drops the tables and the function. Only safe before
--    production data exists; afterwards a roll-forward.
-- 4. Data volume: empty tables. 5. Locking: none on existing objects.
-- 6. Indexes: unique email; unique token hashes; the lookups of the rate
--    limiter (kind + ip / user / device, by time); sessions per user and per
--    device; devices per location.
-- 7. Constraints: formats, enumerations and lifetimes in CHECKs; foreign
--    keys RESTRICT (users are deactivated, not deleted).
-- 8. Deployment order: migration before the code that uses it.
-- 9. Recoverability: one transaction (dbmate default).

-- migrate:up
CREATE TABLE user_ (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  email citext NOT NULL,
  email_verified_at timestamptz,
  name text NOT NULL,
  locale text NOT NULL DEFAULT 'nl',
  status text NOT NULL DEFAULT 'active',
  failed_login_count integer NOT NULL DEFAULT 0,
  lock_count integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user__pkey PRIMARY KEY (id),
  CONSTRAINT user__email_key UNIQUE (email),
  CONSTRAINT user__email_check CHECK (email = btrim(email) AND length(email) BETWEEN 3 AND 254 AND email ~ '^[^@\s]+@[^@\s]+$'),
  CONSTRAINT user__name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 200),
  CONSTRAINT user__locale_check CHECK (locale IN ('nl', 'en')),
  CONSTRAINT user__status_check CHECK (status IN ('active', 'disabled')),
  CONSTRAINT user__failed_login_count_check CHECK (failed_login_count >= 0),
  CONSTRAINT user__lock_count_check CHECK (lock_count >= 0),
  CONSTRAINT user__version_check CHECK (version >= 1)
);
COMMENT ON TABLE user_ IS 'A person (staff, HQ, Guestit Admin). Global: not tenant-bound (ADR 0013).';
COMMENT ON COLUMN user_.lock_count IS 'Temporary locks since the last successful sign-in; each lock lasts longer (AUTHENTICATION.md § Rules).';

CREATE TABLE password_credential (
  user_id uuid NOT NULL,
  password_hash text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT password_credential_pkey PRIMARY KEY (user_id),
  CONSTRAINT password_credential_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT password_credential_password_hash_check CHECK (password_hash LIKE '$argon2id$%')
);
COMMENT ON TABLE password_credential IS 'Argon2id password hash; never stored in clear, never logged.';

CREATE TABLE staff_pin (
  user_id uuid NOT NULL,
  pin_hash text NOT NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_pin_pkey PRIMARY KEY (user_id),
  CONSTRAINT staff_pin_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT staff_pin_pin_hash_check CHECK (pin_hash LIKE '$argon2id$%')
);
COMMENT ON TABLE staff_pin IS 'Personal six-digit PIN for switching user on trusted devices (register DR-18); Argon2id hash only.';

CREATE TABLE trusted_device (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  label text NOT NULL,
  device_token_hash bytea NOT NULL,
  trusted_by uuid NOT NULL,
  trusted_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_by uuid,
  last_seen_at timestamptz,
  CONSTRAINT trusted_device_pkey PRIMARY KEY (id),
  CONSTRAINT trusted_device_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT trusted_device_location_id_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT trusted_device_trusted_by_fkey FOREIGN KEY (trusted_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT trusted_device_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT trusted_device_device_token_hash_key UNIQUE (device_token_hash),
  CONSTRAINT trusted_device_label_check CHECK (label = btrim(label) AND length(label) BETWEEN 1 AND 100),
  CONSTRAINT trusted_device_device_token_hash_check CHECK (length(device_token_hash) = 32)
);
COMMENT ON TABLE trusted_device IS 'A shared device trusted for PIN switching at one location. Scope: organisation_id (and location_id).';
CREATE INDEX trusted_device_location_id_idx ON trusted_device (location_id);

-- A device's location must belong to the device's organisation.
CREATE FUNCTION app_check_trusted_device_location() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM location l WHERE l.id = NEW.location_id AND l.organisation_id = NEW.organisation_id) THEN
    RAISE EXCEPTION 'location % does not belong to organisation %', NEW.location_id, NEW.organisation_id
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'trusted_device_location_id_fkey', TABLE = 'trusted_device';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trusted_device_location_check BEFORE INSERT OR UPDATE OF organisation_id, location_id ON trusted_device
  FOR EACH ROW EXECUTE FUNCTION app_check_trusted_device_location();

ALTER TABLE trusted_device ENABLE ROW LEVEL SECURITY;
CREATE POLICY trusted_device_tenant_isolation ON trusted_device
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
              AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

CREATE TABLE session (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  token_hash bytea NOT NULL,
  csrf_token_hash bytea NOT NULL,
  user_id uuid NOT NULL,
  auth_method text NOT NULL,
  active_organisation_id uuid,
  active_location_id uuid,
  trusted_device_id uuid,
  step_up_at timestamptz,
  created_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  idle_expires_at timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_reason text,
  rotated_from uuid,
  ip inet,
  user_agent text,
  CONSTRAINT session_pkey PRIMARY KEY (id),
  CONSTRAINT session_token_hash_key UNIQUE (token_hash),
  CONSTRAINT session_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT session_active_organisation_id_fkey FOREIGN KEY (active_organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT session_active_location_id_fkey FOREIGN KEY (active_location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT session_trusted_device_id_fkey FOREIGN KEY (trusted_device_id) REFERENCES trusted_device (id) ON DELETE RESTRICT,
  CONSTRAINT session_rotated_from_fkey FOREIGN KEY (rotated_from) REFERENCES session (id) ON DELETE RESTRICT,
  CONSTRAINT session_token_hash_check CHECK (length(token_hash) = 32 AND length(csrf_token_hash) = 32),
  CONSTRAINT session_auth_method_check CHECK (auth_method IN ('password', 'pin')),
  CONSTRAINT session_pin_on_device_check CHECK (auth_method <> 'pin' OR trusted_device_id IS NOT NULL),
  CONSTRAINT session_lifetime_check CHECK (absolute_expires_at <= created_at + interval '30 days'
                                           AND idle_expires_at <= absolute_expires_at),
  CONSTRAINT session_revoked_reason_check CHECK (
    (revoked_at IS NULL AND revoked_reason IS NULL)
    OR (revoked_at IS NOT NULL AND revoked_reason IN
        ('logout', 'rotated', 'revoked', 'password_changed', 'password_reset', 'pin_switch', 'device_untrusted')))
);
COMMENT ON TABLE session IS 'Server-side session (decision B2: 7 days idle, 30 days absolute). Only hashes of the cookie and CSRF token are stored.';
CREATE INDEX session_user_id_idx ON session (user_id) WHERE revoked_at IS NULL;
CREATE INDEX session_trusted_device_id_idx ON session (trusted_device_id) WHERE revoked_at IS NULL;

CREATE TABLE one_time_token (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  user_id uuid NOT NULL,
  purpose text NOT NULL,
  token_hash bytea NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT one_time_token_pkey PRIMARY KEY (id),
  CONSTRAINT one_time_token_token_hash_key UNIQUE (token_hash),
  CONSTRAINT one_time_token_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT one_time_token_purpose_check CHECK (purpose IN ('password_reset', 'email_verification', 'invitation')),
  CONSTRAINT one_time_token_token_hash_check CHECK (length(token_hash) = 32),
  CONSTRAINT one_time_token_expires_at_check CHECK (expires_at > created_at)
);
COMMENT ON TABLE one_time_token IS 'Single-use link tokens (reset 30 minutes); SHA-256 hash only.';

CREATE TABLE pin_failure (
  trusted_device_id uuid NOT NULL,
  user_id uuid NOT NULL,
  failures integer NOT NULL DEFAULT 0,
  disabled_until_password_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pin_failure_pkey PRIMARY KEY (trusted_device_id, user_id),
  CONSTRAINT pin_failure_trusted_device_id_fkey FOREIGN KEY (trusted_device_id) REFERENCES trusted_device (id) ON DELETE RESTRICT,
  CONSTRAINT pin_failure_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT pin_failure_failures_check CHECK (failures >= 0)
);
COMMENT ON TABLE pin_failure IS 'Wrong PINs per person per device; disabled_until_password_at blocks PIN switching until a password sign-in (DR-18).';

CREATE TABLE auth_attempt (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  kind text NOT NULL,
  ip inet,
  user_id uuid,
  trusted_device_id uuid,
  succeeded boolean NOT NULL,
  occurred_at timestamptz NOT NULL,
  CONSTRAINT auth_attempt_pkey PRIMARY KEY (id),
  CONSTRAINT auth_attempt_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT auth_attempt_trusted_device_id_fkey FOREIGN KEY (trusted_device_id) REFERENCES trusted_device (id) ON DELETE RESTRICT,
  CONSTRAINT auth_attempt_kind_check CHECK (kind IN ('login', 'password_forgot', 'password_reset', 'step_up', 'pin_switch'))
);
COMMENT ON TABLE auth_attempt IS 'Rate-limiter evidence (per account, per IP, per device, global). Holds IP addresses: retention arrives with blocks B07/B28.';
CREATE INDEX auth_attempt_kind_occurred_at_idx ON auth_attempt (kind, occurred_at);
CREATE INDEX auth_attempt_kind_ip_occurred_at_idx ON auth_attempt (kind, ip, occurred_at);
CREATE INDEX auth_attempt_kind_user_id_occurred_at_idx ON auth_attempt (kind, user_id, occurred_at);
CREATE INDEX auth_attempt_kind_trusted_device_id_occurred_at_idx ON auth_attempt (kind, trusted_device_id, occurred_at);

CREATE TRIGGER user__set_updated_at BEFORE UPDATE ON user_
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
CREATE TRIGGER pin_failure_set_updated_at BEFORE UPDATE ON pin_failure
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();

-- The device cookie arrives before any tenant context exists: find the
-- active device for a token hash and return its scope only (SECURITY DEFINER,
-- like app_find_duplicate_organisations). The caller then works inside that
-- tenant context.
CREATE FUNCTION app_resolve_trusted_device(p_token_hash bytea)
RETURNS TABLE (trusted_device_id uuid, organisation_id uuid, location_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT d.id, d.organisation_id, d.location_id
  FROM public.trusted_device d
  JOIN public.location l ON l.id = d.location_id
  WHERE d.device_token_hash = p_token_hash
    AND d.revoked_at IS NULL
    AND l.archived_at IS NULL
$$;
COMMENT ON FUNCTION app_resolve_trusted_device(bytea) IS
  'Scope of the active trusted device with this token hash (PIN switching); returns ids only.';
REVOKE ALL ON FUNCTION app_resolve_trusted_device(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_trusted_device(bytea) TO guestit_app;

-- Untrusting a device names it by id only: return its scope so the caller
-- can check the permission (404 when out of scope, the same as unknown).
CREATE FUNCTION app_trusted_device_scope(p_device_id uuid)
RETURNS TABLE (organisation_id uuid, location_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT d.organisation_id, d.location_id FROM public.trusted_device d WHERE d.id = p_device_id
$$;
COMMENT ON FUNCTION app_trusted_device_scope(uuid) IS 'Scope of a trusted device by id (authorization before lookup); returns ids only.';
REVOKE ALL ON FUNCTION app_trusted_device_scope(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_trusted_device_scope(uuid) TO guestit_app;

-- Revoked, consumed or deactivated — never deleted by the application.
REVOKE DELETE ON user_, password_credential, staff_pin, trusted_device, session, one_time_token,
  pin_failure, auth_attempt FROM guestit_app;
-- Attempts are evidence: written once, never changed.
REVOKE UPDATE ON auth_attempt FROM guestit_app;

-- migrate:down
DROP FUNCTION IF EXISTS app_trusted_device_scope(uuid);
DROP FUNCTION IF EXISTS app_resolve_trusted_device(bytea);
DROP TABLE IF EXISTS auth_attempt;
DROP TABLE IF EXISTS pin_failure;
DROP TABLE IF EXISTS one_time_token;
DROP TABLE IF EXISTS session;
DROP TABLE IF EXISTS trusted_device;
DROP FUNCTION IF EXISTS app_check_trusted_device_location();
DROP TABLE IF EXISTS staff_pin;
DROP TABLE IF EXISTS password_credential;
DROP TABLE IF EXISTS user_;
