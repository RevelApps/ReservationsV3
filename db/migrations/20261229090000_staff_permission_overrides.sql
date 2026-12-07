-- FEAT-015: permissions per staff member (handover-003; register DR-133, DR-152).
--
-- 1. staff_permission_override: per location membership and permission,
--    granted (the role lacks it) or removed (the role has it). The role stays
--    the default; no row means "follows the role".
-- 2. Never overridable (check and trigger, the database lock under the API):
--    the Guestit permissions, the owner's (organisation-wide) permissions,
--    location.read (the base of every membership), and — until DR-133 is
--    decided — granting reservation.modify or reservation.cancel to Floor Staff
--    (decision B3). Only a location membership carries overrides.
-- 3. app_user_grants applies the overrides: role permissions minus the removed
--    ones plus the granted ones. It is read on every request (DR-45), so a
--    change takes effect on the next request.
-- Reversible: down restores app_user_grants of 20261125090000_admin_console
-- and drops the table (the overrides are lost; the roles are untouched).

-- migrate:up
CREATE TABLE staff_permission_override (
  organisation_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  permission_key text NOT NULL,
  granted boolean NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_permission_override_pkey PRIMARY KEY (membership_id, permission_key),
  CONSTRAINT staff_permission_override_membership_id_fkey FOREIGN KEY (membership_id)
    REFERENCES membership (id) ON DELETE CASCADE,
  CONSTRAINT staff_permission_override_permission_key_fkey FOREIGN KEY (permission_key)
    REFERENCES permission (key) ON DELETE RESTRICT,
  CONSTRAINT staff_permission_override_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT staff_permission_override_key_check CHECK (permission_key NOT IN (
    'location.read',
    'location.manage', 'reservation.group_manage', 'import.dietary',
    'organisation.create', 'external_link.verify', 'trial.convert',
    'organisation.read', 'support.access', 'support.manage'))
);
COMMENT ON TABLE staff_permission_override IS
  'FEAT-015: a permission granted (granted = true) or removed (false) for one location membership, on top of its role. Scope: organisation_id.';
CREATE INDEX staff_permission_override_organisation_id_idx ON staff_permission_override (organisation_id);
ALTER TABLE staff_permission_override ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff_permission_override_tenant_isolation ON staff_permission_override
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());

-- The membership is a location membership of the same organisation; Floor
-- Staff are never granted change or cancel (decision B3; DR-133). Runs with the
-- caller's rights, so another organisation's membership is not found.
CREATE FUNCTION app_check_staff_permission_override() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_location uuid;
  v_role text;
  v_system boolean;
BEGIN
  SELECT m.location_id, r.key, r.system INTO v_location, v_role, v_system
    FROM membership m JOIN role r ON r.id = m.role_id
   WHERE m.id = NEW.membership_id AND m.organisation_id = NEW.organisation_id;
  IF NOT FOUND OR v_location IS NULL THEN
    RAISE EXCEPTION 'membership % is not a location membership of organisation %', NEW.membership_id, NEW.organisation_id
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'staff_permission_override_membership_id_fkey',
            TABLE = 'staff_permission_override';
  END IF;
  IF NEW.granted AND v_role = 'floor_staff' AND v_system
     AND NEW.permission_key IN ('reservation.modify', 'reservation.cancel') THEN
    RAISE EXCEPTION 'Floor Staff are never granted %', NEW.permission_key
      USING ERRCODE = 'check_violation', CONSTRAINT = 'staff_permission_override_floor_staff_check',
            TABLE = 'staff_permission_override';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER staff_permission_override_check BEFORE INSERT OR UPDATE ON staff_permission_override
  FOR EACH ROW EXECUTE FUNCTION app_check_staff_permission_override();

CREATE OR REPLACE FUNCTION app_user_grants(p_user_id uuid, p_at timestamptz)
RETURNS TABLE (membership_id uuid, organisation_id uuid, location_id uuid, role_key text, role_name text,
               scope_type text, permission_key text, with_reason boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT m.id, m.organisation_id, m.location_id, r.key, r.name, r.scope_type, p.permission_key, p.with_reason
  FROM public.membership m
  JOIN public.user_ u ON u.id = m.user_id AND u.status = 'active'
  JOIN public.organisation o ON o.id = m.organisation_id AND o.archived_at IS NULL
  LEFT JOIN public.location l ON l.id = m.location_id
  JOIN public.role r ON r.id = m.role_id
  -- FEAT-015: the role's permissions without the removed ones, plus the granted ones.
  LEFT JOIN LATERAL (
    SELECT rp.permission_key, rp.with_reason
    FROM public.role_permission rp
    WHERE rp.role_id = r.id
      AND NOT EXISTS (SELECT 1 FROM public.staff_permission_override x
                      WHERE x.membership_id = m.id AND x.permission_key = rp.permission_key AND NOT x.granted)
    UNION ALL
    SELECT x.permission_key, false
    FROM public.staff_permission_override x
    WHERE x.membership_id = m.id AND x.granted
      AND NOT EXISTS (SELECT 1 FROM public.role_permission rp
                      WHERE rp.role_id = r.id AND rp.permission_key = x.permission_key)
      AND NOT (r.key = 'floor_staff' AND r.system AND x.permission_key IN ('reservation.modify', 'reservation.cancel'))
  ) p ON true
  WHERE m.user_id = p_user_id AND m.status = 'active'
    AND (m.location_id IS NULL OR l.archived_at IS NULL)
  UNION ALL
  -- Platform memberships: platform_admin everywhere; support only its console permissions.
  SELECT p.id, NULL, NULL, r.key, r.name, r.scope_type, rp.permission_key, rp.with_reason
  FROM public.platform_membership p
  JOIN public.user_ u ON u.id = p.user_id AND u.status = 'active'
  JOIN public.role r ON r.id = p.role_id
  LEFT JOIN public.role_permission rp ON rp.role_id = r.id
  WHERE p.user_id = p_user_id AND p.revoked_at IS NULL AND (p.expires_at IS NULL OR p.expires_at > p_at)
    AND (r.key <> 'support' OR public.app_console_permission(rp.permission_key))
  UNION ALL
  -- Support access (DR-79 b): the support role's other permissions, in one organisation, while the grant lives.
  SELECT g.id, g.organisation_id, NULL, r.key, r.name, r.scope_type, rp.permission_key, rp.with_reason
  FROM public.support_access_grant g
  JOIN public.platform_membership p ON p.user_id = g.user_id AND p.revoked_at IS NULL
    AND (p.expires_at IS NULL OR p.expires_at > p_at)
  JOIN public.role r ON r.id = p.role_id AND r.key = 'support'
  JOIN public.user_ u ON u.id = g.user_id AND u.status = 'active'
  JOIN public.organisation o ON o.id = g.organisation_id AND o.archived_at IS NULL
  JOIN public.role_permission rp ON rp.role_id = r.id AND NOT public.app_console_permission(rp.permission_key)
  WHERE g.user_id = p_user_id AND g.revoked_at IS NULL AND g.granted_at <= p_at AND g.expires_at > p_at
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION app_user_grants(p_user_id uuid, p_at timestamptz)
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
  -- Platform memberships: platform_admin everywhere; support only its console permissions.
  SELECT p.id, NULL, NULL, r.key, r.name, r.scope_type, rp.permission_key, rp.with_reason
  FROM public.platform_membership p
  JOIN public.user_ u ON u.id = p.user_id AND u.status = 'active'
  JOIN public.role r ON r.id = p.role_id
  LEFT JOIN public.role_permission rp ON rp.role_id = r.id
  WHERE p.user_id = p_user_id AND p.revoked_at IS NULL AND (p.expires_at IS NULL OR p.expires_at > p_at)
    AND (r.key <> 'support' OR public.app_console_permission(rp.permission_key))
  UNION ALL
  -- Support access (DR-79 b): the support role's other permissions, in one organisation, while the grant lives.
  SELECT g.id, g.organisation_id, NULL, r.key, r.name, r.scope_type, rp.permission_key, rp.with_reason
  FROM public.support_access_grant g
  JOIN public.platform_membership p ON p.user_id = g.user_id AND p.revoked_at IS NULL
    AND (p.expires_at IS NULL OR p.expires_at > p_at)
  JOIN public.role r ON r.id = p.role_id AND r.key = 'support'
  JOIN public.user_ u ON u.id = g.user_id AND u.status = 'active'
  JOIN public.organisation o ON o.id = g.organisation_id AND o.archived_at IS NULL
  JOIN public.role_permission rp ON rp.role_id = r.id AND NOT public.app_console_permission(rp.permission_key)
  WHERE g.user_id = p_user_id AND g.revoked_at IS NULL AND g.granted_at <= p_at AND g.expires_at > p_at
$$;

DROP TRIGGER staff_permission_override_check ON staff_permission_override;
DROP FUNCTION app_check_staff_permission_override();
DROP TABLE staff_permission_override;
