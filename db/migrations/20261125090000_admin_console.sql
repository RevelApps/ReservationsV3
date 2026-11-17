-- Block B27a — the Guestit Admin console: support access per organisation,
-- the console's permissions and the cross-tenant reads it needs
-- (ADM-001; decisions B4, B5; register DR-79, DR-37, DR-17 deferred).
--
-- 1. Three platform permissions (DR-79 interpretation 1): organisation.read
--    (support, platform_admin), support.access (support) and support.manage
--    (platform_admin).
-- 2. support_access_grant: a support user's access to one organisation, with a
--    reason and at most 8 hours; revoked, never deleted (DR-79 b). Row-level
--    security like every tenant table; the console reads across tenants only
--    through the SECURITY DEFINER functions below, which return what the
--    console shows and nothing else.
-- 3. app_user_grants: a support platform membership keeps only the console
--    permissions everywhere; its other permissions apply to an organisation
--    with a live grant (DR-79 interpretation 2). platform_admin is unchanged.
-- 4. app_actor_scope: an action through a support grant is `platform` (DR-79
--    interpretation 3).
-- 5. app_find_organisations_by_member_email: the owner-email duplicate signal
--    (decision B4; DR-79 interpretation 5).
-- Reversible: down restores the B06/B22c functions and drops the table and
-- the permissions.

-- migrate:up
INSERT INTO permission (key, description) VALUES
  ('organisation.read', 'See every organisation in the Guestit Admin console'),
  ('support.access', 'Open and end one''s own time-bound support access to an organisation'),
  ('support.manage', 'See every support access and revoke one');

INSERT INTO role_permission (role_id, permission_key, with_reason)
SELECT r.id, v.permission_key, false
FROM (VALUES
  ('support', 'organisation.read'),
  ('support', 'support.access'),
  ('platform_admin', 'organisation.read'),
  ('platform_admin', 'support.manage')
) AS v (role_key, permission_key)
JOIN role r ON r.key = v.role_key AND r.organisation_id IS NULL;

CREATE TABLE support_access_grant (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  user_id uuid NOT NULL,
  reason text NOT NULL,
  granted_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_access_grant_pkey PRIMARY KEY (id),
  CONSTRAINT support_access_grant_organisation_id_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT support_access_grant_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT support_access_grant_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT support_access_grant_reason_check CHECK (char_length(btrim(reason)) BETWEEN 5 AND 500),
  CONSTRAINT support_access_grant_expiry_check
    CHECK (expires_at > granted_at AND expires_at <= granted_at + interval '8 hours'),
  CONSTRAINT support_access_grant_revoked_check
    CHECK ((revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL OR revoked_at >= granted_at))
);
COMMENT ON TABLE support_access_grant IS
  'A support user''s time-bound access to one organisation: reason, at most 8 hours, revoked never deleted (DR-79 b).';
CREATE INDEX support_access_grant_user_idx ON support_access_grant (user_id, expires_at) WHERE revoked_at IS NULL;
CREATE INDEX support_access_grant_organisation_id_idx ON support_access_grant (organisation_id);
ALTER TABLE support_access_grant ENABLE ROW LEVEL SECURITY;
CREATE POLICY support_access_grant_tenant_isolation ON support_access_grant
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());
GRANT SELECT, INSERT ON support_access_grant TO guestit_app;
GRANT UPDATE (revoked_at, revoked_by) ON support_access_grant TO guestit_app;

-- The permissions a support platform membership holds everywhere (the console).
CREATE FUNCTION app_console_permission(p_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT p_key IN ('organisation.read', 'support.access') $$;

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

CREATE OR REPLACE FUNCTION app_actor_scope(p_user_id uuid, p_organisation_id uuid, p_location_id uuid, p_at timestamptz)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN p_user_id IS NULL THEN NULL
    WHEN p_location_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.app_user_grants(p_user_id, p_at) g
      WHERE g.organisation_id = p_organisation_id AND g.location_id = p_location_id) THEN 'location'
    WHEN EXISTS (
      SELECT 1 FROM public.app_user_grants(p_user_id, p_at) g
      WHERE g.organisation_id = p_organisation_id AND g.location_id IS NULL AND g.scope_type <> 'platform')
      THEN 'organisation'
    WHEN EXISTS (
      SELECT 1 FROM public.app_user_grants(p_user_id, p_at) g
      WHERE g.scope_type = 'platform' AND (g.organisation_id IS NULL OR g.organisation_id = p_organisation_id))
      THEN 'platform'
    WHEN EXISTS (
      SELECT 1 FROM public.app_user_grants(p_user_id, p_at) g
      WHERE g.organisation_id = p_organisation_id) THEN 'location'
    ELSE NULL
  END
$$;

-- The console's organisation list (organisation.read is checked by the api).
CREATE FUNCTION app_admin_organisations()
RETURNS TABLE (id uuid, name text, slug text, country text, onboarding_channel text, created_at timestamptz,
               archived_at timestamptz, location_count integer, first_location_id uuid, town text,
               owner_email text, owner_status text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT o.id, o.name, o.slug::text, o.country, o.onboarding_channel, o.created_at, o.archived_at,
    (SELECT count(*)::int FROM public.location l WHERE l.organisation_id = o.id AND l.archived_at IS NULL),
    first.id, first.town,
    owner.email::text, owner.status
  FROM public.organisation o
  LEFT JOIN LATERAL (
    SELECT l.id, l.town FROM public.location l WHERE l.organisation_id = o.id ORDER BY l.created_at, l.id LIMIT 1
  ) first ON true
  LEFT JOIN LATERAL (
    SELECT u.email, m.status FROM public.membership m
    JOIN public.user_ u ON u.id = m.user_id
    JOIN public.role r ON r.id = m.role_id AND r.key = 'organisation_admin'
    WHERE m.organisation_id = o.id AND m.status <> 'revoked'
    ORDER BY m.created_at, m.id LIMIT 1
  ) owner ON true
  ORDER BY o.created_at DESC, o.id
$$;
COMMENT ON FUNCTION app_admin_organisations() IS
  'Every organisation with its first location and owner, for the Guestit Admin console (organisation.read).';
REVOKE ALL ON FUNCTION app_admin_organisations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_organisations() TO guestit_app;

-- Support access across organisations for the console: one user's or every one (p_user_id null),
-- or one grant by id (p_grant_id).
CREATE FUNCTION app_support_grants(p_user_id uuid, p_grant_id uuid)
RETURNS TABLE (id uuid, organisation_id uuid, organisation_name text, user_id uuid, user_name text,
               user_email text, reason text, granted_at timestamptz, expires_at timestamptz,
               revoked_at timestamptz, revoked_by uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT g.id, g.organisation_id, o.name, g.user_id, u.name, u.email::text, g.reason, g.granted_at,
         g.expires_at, g.revoked_at, g.revoked_by
  FROM public.support_access_grant g
  JOIN public.organisation o ON o.id = g.organisation_id
  JOIN public.user_ u ON u.id = g.user_id
  WHERE (p_user_id IS NULL OR g.user_id = p_user_id) AND (p_grant_id IS NULL OR g.id = p_grant_id)
  ORDER BY g.granted_at DESC, g.id
  LIMIT 200
$$;
COMMENT ON FUNCTION app_support_grants(uuid, uuid) IS
  'Support access grants with organisation and user names, for the console (support.access, support.manage).';
REVOKE ALL ON FUNCTION app_support_grants(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_support_grants(uuid, uuid) TO guestit_app;

-- Owner-email duplicate signal: organisations where this address holds a live or invited membership.
CREATE FUNCTION app_find_organisations_by_member_email(p_email text)
RETURNS TABLE (organisation_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT m.organisation_id
  FROM public.membership m
  JOIN public.user_ u ON u.id = m.user_id
  JOIN public.organisation o ON o.id = m.organisation_id AND o.archived_at IS NULL
  WHERE lower(u.email::text) = lower(btrim(p_email)) AND m.status <> 'revoked'
$$;
COMMENT ON FUNCTION app_find_organisations_by_member_email(text) IS
  'Organisations where an address is a member or invited (duplicate detection, decision B4); ids only.';
REVOKE ALL ON FUNCTION app_find_organisations_by_member_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_find_organisations_by_member_email(text) TO guestit_app;

-- migrate:down
DROP FUNCTION app_find_organisations_by_member_email(text);
DROP FUNCTION app_support_grants(uuid, uuid);
DROP FUNCTION app_admin_organisations();

CREATE OR REPLACE FUNCTION app_actor_scope(p_user_id uuid, p_organisation_id uuid, p_location_id uuid, p_at timestamptz)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN p_user_id IS NULL THEN NULL
    WHEN p_location_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.app_user_grants(p_user_id, p_at) g
      WHERE g.organisation_id = p_organisation_id AND g.location_id = p_location_id) THEN 'location'
    WHEN EXISTS (
      SELECT 1 FROM public.app_user_grants(p_user_id, p_at) g
      WHERE g.organisation_id = p_organisation_id AND g.location_id IS NULL) THEN 'organisation'
    WHEN EXISTS (
      SELECT 1 FROM public.app_user_grants(p_user_id, p_at) g WHERE g.organisation_id IS NULL) THEN 'platform'
    WHEN EXISTS (
      SELECT 1 FROM public.app_user_grants(p_user_id, p_at) g
      WHERE g.organisation_id = p_organisation_id) THEN 'location'
    ELSE NULL
  END
$$;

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
  SELECT p.id, NULL, NULL, r.key, r.name, r.scope_type, rp.permission_key, rp.with_reason
  FROM public.platform_membership p
  JOIN public.user_ u ON u.id = p.user_id AND u.status = 'active'
  JOIN public.role r ON r.id = p.role_id
  LEFT JOIN public.role_permission rp ON rp.role_id = r.id
  WHERE p.user_id = p_user_id AND p.revoked_at IS NULL AND (p.expires_at IS NULL OR p.expires_at > p_at)
$$;

DROP FUNCTION app_console_permission(text);
DROP TABLE support_access_grant;
DELETE FROM role_permission WHERE permission_key IN ('organisation.read', 'support.access', 'support.manage');
DELETE FROM permission WHERE key IN ('organisation.read', 'support.access', 'support.manage');
