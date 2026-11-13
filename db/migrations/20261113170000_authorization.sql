-- Block B06 — authorization: permissions, roles, memberships
-- (docs/security/AUTHORIZATION-MATRIX.md; docs/database/DATA-MODEL.md;
-- decisions B3, B8; registers DR-36, DR-44 to DR-47).
--
-- 1. `permission` is the catalogue of capability keys; `role` bundles them.
--    Standard roles are global (organisation_id NULL, system); custom roles
--    belong to one organisation (routes in block B22, DR-44). The matrix below
--    is generated from AUTHORIZATION-MATRIX.md, and a test compares the two.
-- 2. `membership` links a user to an organisation, optionally to one location,
--    with one role. An invitation is a membership in status `invited`.
--    Tenant table with row-level security.
-- 3. `platform_membership` holds Guestit roles (support, platform_admin):
--    no organisation, so it is global. The application only reads it; grants
--    come from block B27 (support access) and, until then, from tests (DR-45).
-- 4. The application never writes the catalogue (permission, role,
--    role_permission) and never deletes memberships (revoked, not deleted).
-- 5. Two SECURITY DEFINER functions return ids and keys only: a user's
--    grants (the permission check runs before any tenant context) and a
--    membership's scope (authorization before lookup on DELETE /memberships/:id).
-- 6. B05 tables gain what invitations and revocation need.

-- migrate:up
CREATE TABLE permission (
  key text NOT NULL,
  description text,
  CONSTRAINT permission_pkey PRIMARY KEY (key),
  CONSTRAINT permission_key_check CHECK (key ~ '^[a-z][a-z_]*\.[a-z][a-z_]*$')
);
COMMENT ON TABLE permission IS 'Capability keys (AUTHORIZATION-MATRIX.md). Global catalogue; read-only for the application.';

CREATE TABLE role (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid,
  key text NOT NULL,
  name text NOT NULL,
  scope_type text NOT NULL,
  system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT role_pkey PRIMARY KEY (id),
  CONSTRAINT role_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT role_organisation_id_key_key UNIQUE NULLS NOT DISTINCT (organisation_id, key),
  CONSTRAINT role_key_check CHECK (key ~ '^[a-z][a-z0-9_]{1,49}$'),
  CONSTRAINT role_name_check CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 100),
  -- location: the membership names a location; organisation: it covers the
  -- whole organisation; location_or_organisation: either (read_only);
  -- platform: Guestit roles, held through platform_membership only.
  CONSTRAINT role_scope_type_check CHECK (scope_type IN ('location', 'organisation', 'location_or_organisation', 'platform')),
  CONSTRAINT role_system_check CHECK (system = (organisation_id IS NULL)),
  CONSTRAINT role_platform_check CHECK (scope_type <> 'platform' OR organisation_id IS NULL)
);
COMMENT ON TABLE role IS 'A bundle of permissions. Standard roles are global (system); custom roles carry organisation_id.';
CREATE TRIGGER role_set_updated_at BEFORE UPDATE ON role FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE role ENABLE ROW LEVEL SECURITY;
CREATE POLICY role_tenant_isolation ON role
  USING (organisation_id IS NULL OR organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());

CREATE TABLE role_permission (
  role_id uuid NOT NULL,
  permission_key text NOT NULL,
  -- ◐ in the matrix: allowed with a reason, audit mandatory (enforced by the route using it).
  with_reason boolean NOT NULL DEFAULT false,
  CONSTRAINT role_permission_pkey PRIMARY KEY (role_id, permission_key),
  CONSTRAINT role_permission_role_id_fkey FOREIGN KEY (role_id) REFERENCES role (id) ON DELETE CASCADE,
  CONSTRAINT role_permission_permission_key_fkey FOREIGN KEY (permission_key) REFERENCES permission (key) ON DELETE RESTRICT
);
COMMENT ON TABLE role_permission IS 'Permissions of a role; visible exactly when its role is.';
ALTER TABLE role_permission ENABLE ROW LEVEL SECURITY;
CREATE POLICY role_permission_tenant_isolation ON role_permission
  USING (EXISTS (SELECT 1 FROM role r WHERE r.id = role_id))
  WITH CHECK (EXISTS (SELECT 1 FROM role r WHERE r.id = role_id AND r.organisation_id = app_current_organisation_id()));

CREATE TABLE membership (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  user_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid,
  role_id uuid NOT NULL,
  status text NOT NULL,
  invited_by uuid,
  invited_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT membership_pkey PRIMARY KEY (id),
  CONSTRAINT membership_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT membership_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT membership_location_id_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT membership_role_id_fkey FOREIGN KEY (role_id) REFERENCES role (id) ON DELETE RESTRICT,
  CONSTRAINT membership_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT membership_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT membership_status_check CHECK (
    (status = 'invited' AND invited_at IS NOT NULL AND accepted_at IS NULL AND revoked_at IS NULL)
    OR (status = 'active' AND accepted_at IS NOT NULL AND revoked_at IS NULL)
    OR (status = 'revoked' AND revoked_at IS NOT NULL)),
  CONSTRAINT membership_version_check CHECK (version >= 1)
);
COMMENT ON TABLE membership IS 'A user''s role in an organisation (location_id NULL) or at one location. Scope: organisation_id (and location_id).';
-- One live membership per user and place; revoked rows stay as history and allow a new invitation.
CREATE UNIQUE INDEX membership_live_key ON membership (user_id, organisation_id, location_id) NULLS NOT DISTINCT
  WHERE status <> 'revoked';
CREATE INDEX membership_organisation_id_idx ON membership (organisation_id) WHERE status <> 'revoked';
CREATE INDEX membership_user_id_idx ON membership (user_id) WHERE status <> 'revoked';
CREATE TRIGGER membership_set_updated_at BEFORE UPDATE ON membership FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();

-- The location belongs to the organisation; the role is a standard role or one
-- of this organisation's own, never a platform role; the role's scope type
-- matches whether a location is named. Runs with the caller's rights: the
-- caller sees the role only when it is global or its own organisation's.
CREATE FUNCTION app_check_membership() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_scope text;
BEGIN
  IF NEW.location_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM location l WHERE l.id = NEW.location_id AND l.organisation_id = NEW.organisation_id) THEN
    RAISE EXCEPTION 'location % does not belong to organisation %', NEW.location_id, NEW.organisation_id
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'membership_location_id_fkey', TABLE = 'membership';
  END IF;
  SELECT r.scope_type INTO v_scope FROM role r
   WHERE r.id = NEW.role_id AND (r.organisation_id IS NULL OR r.organisation_id = NEW.organisation_id);
  IF v_scope IS NULL OR v_scope = 'platform' THEN
    RAISE EXCEPTION 'role % cannot be held in organisation %', NEW.role_id, NEW.organisation_id
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'membership_role_id_fkey', TABLE = 'membership';
  END IF;
  IF (v_scope = 'location' AND NEW.location_id IS NULL) OR (v_scope = 'organisation' AND NEW.location_id IS NOT NULL) THEN
    RAISE EXCEPTION 'role scope % does not match the membership', v_scope
      USING ERRCODE = 'check_violation', CONSTRAINT = 'membership_scope_check', TABLE = 'membership';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER membership_check BEFORE INSERT OR UPDATE OF organisation_id, location_id, role_id ON membership
  FOR EACH ROW EXECUTE FUNCTION app_check_membership();

ALTER TABLE membership ENABLE ROW LEVEL SECURITY;
CREATE POLICY membership_tenant_isolation ON membership
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
              AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()));

CREATE TABLE platform_membership (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  user_id uuid NOT NULL,
  role_id uuid NOT NULL,
  reason text,
  granted_by uuid,
  granted_at timestamptz NOT NULL,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  CONSTRAINT platform_membership_pkey PRIMARY KEY (id),
  CONSTRAINT platform_membership_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT platform_membership_role_id_fkey FOREIGN KEY (role_id) REFERENCES role (id) ON DELETE RESTRICT,
  CONSTRAINT platform_membership_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT platform_membership_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT platform_membership_expiry_check CHECK (expires_at IS NULL OR expires_at > granted_at)
);
COMMENT ON TABLE platform_membership IS 'Guestit roles (support, platform_admin); no organisation. Read-only for the application until block B27.';
CREATE INDEX platform_membership_user_id_idx ON platform_membership (user_id) WHERE revoked_at IS NULL;

CREATE FUNCTION app_check_platform_membership() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM role r WHERE r.id = NEW.role_id AND r.scope_type = 'platform') THEN
    RAISE EXCEPTION 'role % is not a platform role', NEW.role_id
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'platform_membership_role_id_fkey', TABLE = 'platform_membership';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER platform_membership_check BEFORE INSERT OR UPDATE OF role_id ON platform_membership
  FOR EACH ROW EXECUTE FUNCTION app_check_platform_membership();

-- The standard roles and the matrix (generated from AUTHORIZATION-MATRIX.md).
INSERT INTO role (key, name, scope_type, system) VALUES
  ('floor_staff', 'Floor staff', 'location', true),
  ('host', 'Host', 'location', true),
  ('reservation_manager', 'Reservation manager', 'location', true),
  ('location_manager', 'Location manager', 'location', true),
  ('organisation_admin', 'Organisation administrator', 'organisation', true),
  ('read_only', 'Read only', 'location_or_organisation', true),
  ('support', 'Guestit support', 'platform', true),
  ('platform_admin', 'Guestit administrator', 'platform', true);
INSERT INTO permission (key) VALUES
  ('reservation.read'),
  ('location.read'),
  ('reservation.create'),
  ('reservation.modify'),
  ('reservation.cancel'),
  ('reservation.overbook'),
  ('table.assign'),
  ('capacity.modify'),
  ('settings.modify'),
  ('guest.read'),
  ('guest.modify'),
  ('guest.export'),
  ('guest.merge'),
  ('table.lock'),
  ('optimizer.configure'),
  ('prediction.read'),
  ('import.execute'),
  ('user.manage'),
  ('location.manage'),
  ('report.read'),
  ('audit.read'),
  ('reservation.service'),
  ('reservation.group_manage'),
  ('device.trust'),
  ('integration.manage'),
  ('organisation.create'),
  ('external_link.verify'),
  ('trial.convert');
INSERT INTO role_permission (role_id, permission_key, with_reason)
SELECT r.id, g.permission_key, g.with_reason
FROM (VALUES
  ('floor_staff', 'reservation.read', false),
  ('host', 'reservation.read', false),
  ('reservation_manager', 'reservation.read', false),
  ('location_manager', 'reservation.read', false),
  ('organisation_admin', 'reservation.read', false),
  ('read_only', 'reservation.read', false),
  ('support', 'reservation.read', false),
  ('platform_admin', 'reservation.read', false),
  ('floor_staff', 'location.read', false),
  ('host', 'location.read', false),
  ('reservation_manager', 'location.read', false),
  ('location_manager', 'location.read', false),
  ('organisation_admin', 'location.read', false),
  ('read_only', 'location.read', false),
  ('support', 'location.read', false),
  ('platform_admin', 'location.read', false),
  ('host', 'reservation.create', false),
  ('reservation_manager', 'reservation.create', false),
  ('location_manager', 'reservation.create', false),
  ('organisation_admin', 'reservation.create', false),
  ('platform_admin', 'reservation.create', false),
  ('host', 'reservation.modify', false),
  ('reservation_manager', 'reservation.modify', false),
  ('location_manager', 'reservation.modify', false),
  ('organisation_admin', 'reservation.modify', false),
  ('platform_admin', 'reservation.modify', false),
  ('host', 'reservation.cancel', false),
  ('reservation_manager', 'reservation.cancel', false),
  ('location_manager', 'reservation.cancel', false),
  ('organisation_admin', 'reservation.cancel', false),
  ('platform_admin', 'reservation.cancel', false),
  ('reservation_manager', 'reservation.overbook', true),
  ('location_manager', 'reservation.overbook', true),
  ('organisation_admin', 'reservation.overbook', true),
  ('platform_admin', 'reservation.overbook', true),
  ('host', 'table.assign', false),
  ('reservation_manager', 'table.assign', false),
  ('location_manager', 'table.assign', false),
  ('organisation_admin', 'table.assign', false),
  ('platform_admin', 'table.assign', false),
  ('reservation_manager', 'capacity.modify', false),
  ('location_manager', 'capacity.modify', false),
  ('organisation_admin', 'capacity.modify', false),
  ('platform_admin', 'capacity.modify', false),
  ('location_manager', 'settings.modify', false),
  ('organisation_admin', 'settings.modify', false),
  ('platform_admin', 'settings.modify', false),
  ('floor_staff', 'guest.read', false),
  ('host', 'guest.read', false),
  ('reservation_manager', 'guest.read', false),
  ('location_manager', 'guest.read', false),
  ('organisation_admin', 'guest.read', false),
  ('read_only', 'guest.read', false),
  ('support', 'guest.read', false),
  ('platform_admin', 'guest.read', false),
  ('host', 'guest.modify', false),
  ('reservation_manager', 'guest.modify', false),
  ('location_manager', 'guest.modify', false),
  ('organisation_admin', 'guest.modify', false),
  ('platform_admin', 'guest.modify', false),
  ('location_manager', 'guest.export', false),
  ('organisation_admin', 'guest.export', false),
  ('platform_admin', 'guest.export', true),
  ('location_manager', 'guest.merge', false),
  ('organisation_admin', 'guest.merge', false),
  ('platform_admin', 'guest.merge', true),
  ('host', 'table.lock', false),
  ('reservation_manager', 'table.lock', false),
  ('location_manager', 'table.lock', false),
  ('organisation_admin', 'table.lock', false),
  ('platform_admin', 'table.lock', false),
  ('location_manager', 'optimizer.configure', false),
  ('organisation_admin', 'optimizer.configure', false),
  ('platform_admin', 'optimizer.configure', false),
  ('host', 'prediction.read', false),
  ('reservation_manager', 'prediction.read', false),
  ('location_manager', 'prediction.read', false),
  ('organisation_admin', 'prediction.read', false),
  ('read_only', 'prediction.read', false),
  ('support', 'prediction.read', false),
  ('platform_admin', 'prediction.read', false),
  ('location_manager', 'import.execute', false),
  ('organisation_admin', 'import.execute', false),
  ('platform_admin', 'import.execute', false),
  ('location_manager', 'user.manage', false),
  ('organisation_admin', 'user.manage', false),
  ('platform_admin', 'user.manage', false),
  ('organisation_admin', 'location.manage', false),
  ('platform_admin', 'location.manage', false),
  ('host', 'report.read', false),
  ('reservation_manager', 'report.read', false),
  ('location_manager', 'report.read', false),
  ('organisation_admin', 'report.read', false),
  ('read_only', 'report.read', false),
  ('support', 'report.read', false),
  ('platform_admin', 'report.read', false),
  ('location_manager', 'audit.read', false),
  ('organisation_admin', 'audit.read', false),
  ('support', 'audit.read', false),
  ('platform_admin', 'audit.read', false),
  ('floor_staff', 'reservation.service', false),
  ('host', 'reservation.service', false),
  ('reservation_manager', 'reservation.service', false),
  ('location_manager', 'reservation.service', false),
  ('organisation_admin', 'reservation.service', false),
  ('platform_admin', 'reservation.service', false),
  ('organisation_admin', 'reservation.group_manage', false),
  ('platform_admin', 'reservation.group_manage', false),
  ('location_manager', 'device.trust', false),
  ('organisation_admin', 'device.trust', false),
  ('platform_admin', 'device.trust', false),
  ('location_manager', 'integration.manage', false),
  ('organisation_admin', 'integration.manage', false),
  ('support', 'integration.manage', true),
  ('platform_admin', 'integration.manage', false),
  ('platform_admin', 'organisation.create', false),
  ('support', 'external_link.verify', true),
  ('platform_admin', 'external_link.verify', false),
  ('platform_admin', 'trial.convert', false)
) AS g (role_key, permission_key, with_reason)
JOIN role r ON r.organisation_id IS NULL AND r.key = g.role_key;

-- A user's effective grants, before any tenant context exists (the permission
-- check, GET /me). Only active memberships of active users in organisations
-- and locations that are not archived, and platform memberships that are
-- neither revoked nor expired at p_at (the request's clock). A role without
-- permissions still yields one row (permission_key NULL): in scope, nothing allowed.
CREATE FUNCTION app_user_grants(p_user_id uuid, p_at timestamptz)
RETURNS TABLE (membership_id uuid, organisation_id uuid, location_id uuid, role_key text, role_name text,
               scope_type text, permission_key text, with_reason boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT m.id, m.organisation_id, m.location_id, r.key, r.name, r.scope_type, rp.permission_key, rp.with_reason
  FROM public.membership m
  JOIN public.user_ u ON u.id = m.user_id AND u.status = 'active'
  JOIN public.organisation o ON o.id = m.organisation_id AND o.archived_at IS NULL
  LEFT JOIN public.location l ON l.id = m.location_id
  JOIN public.role r ON r.id = m.role_id
  LEFT JOIN public.role_permission rp ON rp.role_id = r.id
  WHERE m.user_id = p_user_id AND m.status = 'active'
    AND (m.location_id IS NULL OR l.archived_at IS NULL)
  UNION ALL
  SELECT p.id, NULL, NULL, r.key, r.name, r.scope_type, rp.permission_key, rp.with_reason
  FROM public.platform_membership p
  JOIN public.user_ u ON u.id = p.user_id AND u.status = 'active'
  JOIN public.role r ON r.id = p.role_id
  LEFT JOIN public.role_permission rp ON rp.role_id = r.id
  WHERE p.user_id = p_user_id AND p.revoked_at IS NULL AND (p.expires_at IS NULL OR p.expires_at > p_at)
$$;
COMMENT ON FUNCTION app_user_grants(uuid, timestamptz) IS 'Effective grants of one user (ids and keys only); the permission check.';
REVOKE ALL ON FUNCTION app_user_grants(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_user_grants(uuid, timestamptz) TO guestit_app;

-- DELETE /memberships/:id and invitation acceptance name a membership by id
-- only: return its scope so the caller can authorize first (404 when out of scope).
CREATE FUNCTION app_membership_scope(p_membership_id uuid)
RETURNS TABLE (organisation_id uuid, location_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT m.organisation_id, m.location_id FROM public.membership m WHERE m.id = p_membership_id
$$;
COMMENT ON FUNCTION app_membership_scope(uuid) IS 'Scope of a membership by id (authorization before lookup); returns ids only.';
REVOKE ALL ON FUNCTION app_membership_scope(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_membership_scope(uuid) TO guestit_app;

-- B05 tables: an invitation link and its email name the membership; revoking
-- a membership ends the sessions bound to that organisation; accepting an
-- invitation is rate limited like a sign-in.
ALTER TABLE one_time_token ADD COLUMN membership_id uuid,
  ADD CONSTRAINT one_time_token_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES membership (id) ON DELETE RESTRICT,
  ADD CONSTRAINT one_time_token_membership_check CHECK ((purpose = 'invitation') = (membership_id IS NOT NULL));
ALTER TABLE email_outbox ADD COLUMN membership_id uuid,
  ADD CONSTRAINT email_outbox_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES membership (id) ON DELETE RESTRICT,
  DROP CONSTRAINT email_outbox_template_check,
  ADD CONSTRAINT email_outbox_template_check CHECK (template IN ('account_locked', 'password_reset', 'invitation')),
  ADD CONSTRAINT email_outbox_membership_check CHECK ((template = 'invitation') = (membership_id IS NOT NULL));
ALTER TABLE session DROP CONSTRAINT session_revoked_reason_check,
  ADD CONSTRAINT session_revoked_reason_check CHECK (
    (revoked_at IS NULL AND revoked_reason IS NULL)
    OR (revoked_at IS NOT NULL AND revoked_reason IN
        ('logout', 'rotated', 'revoked', 'password_changed', 'password_reset', 'pin_switch', 'device_untrusted',
         'membership_revoked')));
ALTER TABLE auth_attempt DROP CONSTRAINT auth_attempt_kind_check,
  ADD CONSTRAINT auth_attempt_kind_check CHECK (kind IN ('login', 'password_forgot', 'password_reset', 'step_up',
                                                         'pin_switch', 'invitation_accept'));

-- The catalogue is migration data; grants are revoked, never deleted.
REVOKE INSERT, UPDATE, DELETE ON permission, role, role_permission, platform_membership FROM guestit_app;
REVOKE DELETE ON membership FROM guestit_app;

-- migrate:down
-- The narrower B05 checks come back NOT VALID, so rows written meanwhile do not block the rollback.
ALTER TABLE auth_attempt DROP CONSTRAINT auth_attempt_kind_check,
  ADD CONSTRAINT auth_attempt_kind_check CHECK (kind IN ('login', 'password_forgot', 'password_reset', 'step_up', 'pin_switch')) NOT VALID;
ALTER TABLE session DROP CONSTRAINT session_revoked_reason_check,
  ADD CONSTRAINT session_revoked_reason_check CHECK (
    (revoked_at IS NULL AND revoked_reason IS NULL)
    OR (revoked_at IS NOT NULL AND revoked_reason IN
        ('logout', 'rotated', 'revoked', 'password_changed', 'password_reset', 'pin_switch', 'device_untrusted'))) NOT VALID;
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_membership_check,
  DROP CONSTRAINT email_outbox_template_check,
  DROP COLUMN membership_id;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_template_check CHECK (template IN ('account_locked', 'password_reset')) NOT VALID;
ALTER TABLE one_time_token DROP CONSTRAINT one_time_token_membership_check, DROP COLUMN membership_id;
DROP FUNCTION IF EXISTS app_membership_scope(uuid);
DROP FUNCTION IF EXISTS app_user_grants(uuid, timestamptz);
DROP TABLE IF EXISTS platform_membership;
DROP FUNCTION IF EXISTS app_check_platform_membership();
DROP TABLE IF EXISTS membership;
DROP FUNCTION IF EXISTS app_check_membership();
DROP TABLE IF EXISTS role_permission;
DROP TABLE IF EXISTS role;
DROP TABLE IF EXISTS permission;
