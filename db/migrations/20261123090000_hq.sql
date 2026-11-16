-- migrate:up
-- Block B22c — HQ (HQ-001, HQ-006, HQ-007; decision B8; register DR-72, DR-75).
--
-- Expand only; nothing is dropped or rewritten.
--   audit_event.actor_scope — how a staff member reached the change
--     (DR-75 b): 'location' (a membership at the location), 'organisation'
--     (an organisation-wide membership: HQ) or 'platform' (Guestit); null
--     for guests, the system and imports, and for rows written before this
--     block. Set by the audit writer through app_actor_scope at the event's
--     time.
--   organisation_settings.sibling_links_enabled — "suggest our other
--     locations" on the public booking page (DR-75 d; shown in block B37);
--     on by default.
--   location.sibling_shown — "show me as a suggestion" (DR-75 d); on by
--     default.
--   app_public_siblings — the other active, opted-in locations of a
--     location's organisation for the public booking page, when the
--     organisation suggests them (public routes have no tenant context).

ALTER TABLE audit_event ADD COLUMN actor_scope text;
ALTER TABLE audit_event ADD CONSTRAINT audit_event_actor_scope_check
  CHECK (actor_scope IS NULL OR actor_scope IN ('location', 'organisation', 'platform'));
COMMENT ON COLUMN audit_event.actor_scope IS
  'How a staff actor reached the change: location, organisation (HQ) or platform; null for other actors (DR-75 b).';

ALTER TABLE organisation_settings ADD COLUMN sibling_links_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE location ADD COLUMN sibling_shown boolean NOT NULL DEFAULT true;

CREATE FUNCTION app_actor_scope(p_user_id uuid, p_organisation_id uuid, p_location_id uuid, p_at timestamptz)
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
COMMENT ON FUNCTION app_actor_scope(uuid, uuid, uuid, timestamptz) IS
  'How a staff member reaches a location or organisation at a moment (ids only; DR-75 b).';
REVOKE ALL ON FUNCTION app_actor_scope(uuid, uuid, uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_actor_scope(uuid, uuid, uuid, timestamptz) TO guestit_app;

CREATE FUNCTION app_public_siblings(p_location_id uuid)
RETURNS TABLE (name text, public_slug text, town text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT other.name, other.public_slug::text, other.town
  FROM public.location self
  JOIN public.organisation o ON o.id = self.organisation_id AND o.archived_at IS NULL
  JOIN public.location other ON other.organisation_id = self.organisation_id
  LEFT JOIN public.organisation_settings s ON s.organisation_id = self.organisation_id
  WHERE self.id = p_location_id
    AND coalesce(s.sibling_links_enabled, true)
    AND other.id <> self.id
    AND other.archived_at IS NULL
    AND other.sibling_shown
  ORDER BY other.name, other.id
$$;
COMMENT ON FUNCTION app_public_siblings(uuid) IS
  'The other suggested locations of a location''s group for the public booking page (DR-75 d).';
REVOKE ALL ON FUNCTION app_public_siblings(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_public_siblings(uuid) TO guestit_app;

-- migrate:down
DROP FUNCTION IF EXISTS app_public_siblings(uuid);
DROP FUNCTION IF EXISTS app_actor_scope(uuid, uuid, uuid, timestamptz);
ALTER TABLE location DROP COLUMN IF EXISTS sibling_shown;
ALTER TABLE organisation_settings DROP COLUMN IF EXISTS sibling_links_enabled;
ALTER TABLE audit_event DROP CONSTRAINT IF EXISTS audit_event_actor_scope_check;
ALTER TABLE audit_event DROP COLUMN IF EXISTS actor_scope;
