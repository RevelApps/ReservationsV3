-- migrate:up
-- Block B27b — the Guestit Admin console: link verification and POS
-- connections (ADM-002, ADM-003; decisions B6, T9; ADR 0015; register DR-79 c,
-- DR-02, DR-03).
--
-- Expand only; no existing table or row changes.
--   external_restaurant_link — a location's link to its record in the
--     third-party restaurant system, entered and verified by hand by a Guestit
--     Admin; no provider call (DR-02). Status proposed → verified or rejected;
--     verified → unlinked. Never deleted. One external record is verified for
--     at most one location, and a location has at most one open link
--     (proposed or verified). The external name, town and address are what the
--     admin compared side by side (DR-79 interpretation 10).
--   pos_connection — a location's POS connection record: provider name, mode
--     and status, no credentials and no provider call (DR-03). Status
--     `pending` until block B35 verifies a provider; removing one keeps the row
--     (`removed`). At most one open connection per provider per location.
--   app_admin_locations, app_admin_external_links, app_admin_pos_connections —
--     the console's cross-tenant reads (SECURITY DEFINER, what the console
--     shows and nothing else); the api checks the permission.
-- Backward compatibility: the previous application version never reads these
-- objects. Locking: new tables only. Reversible: down drops them.

CREATE TABLE external_restaurant_link (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  external_restaurant_id text NOT NULL,
  external_name text NOT NULL,
  external_town text,
  external_address text,
  status text NOT NULL DEFAULT 'proposed',
  proposed_by uuid NOT NULL,
  verified_by uuid,
  verified_at timestamptz,
  closed_by uuid,
  closed_at timestamptz,
  closed_reason text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT external_restaurant_link_pkey PRIMARY KEY (id),
  CONSTRAINT external_restaurant_link_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT external_restaurant_link_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT external_restaurant_link_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT external_restaurant_link_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT external_restaurant_link_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT external_restaurant_link_status_check CHECK (status IN ('proposed', 'verified', 'rejected', 'unlinked')),
  CONSTRAINT external_restaurant_link_external_id_check CHECK (length(btrim(external_restaurant_id)) BETWEEN 1 AND 100),
  CONSTRAINT external_restaurant_link_external_name_check CHECK (length(btrim(external_name)) BETWEEN 1 AND 200),
  CONSTRAINT external_restaurant_link_external_town_check CHECK (external_town IS NULL OR length(external_town) <= 100),
  CONSTRAINT external_restaurant_link_external_address_check
    CHECK (external_address IS NULL OR length(external_address) <= 300),
  CONSTRAINT external_restaurant_link_verified_check
    CHECK ((verified_at IS NULL) = (verified_by IS NULL)
           AND (status NOT IN ('verified', 'unlinked') OR verified_at IS NOT NULL)),
  CONSTRAINT external_restaurant_link_closed_check
    CHECK ((closed_at IS NULL) = (closed_by IS NULL)
           AND ((status IN ('rejected', 'unlinked')) = (closed_at IS NOT NULL))
           AND (closed_at IS NULL OR char_length(btrim(closed_reason)) BETWEEN 5 AND 500)),
  CONSTRAINT external_restaurant_link_version_check CHECK (version >= 1)
);
COMMENT ON TABLE external_restaurant_link IS 'A location''s link to its third-party restaurant record (ADM-002; decision B6; ADR 0015; block B27b): proposed, then verified or rejected by a Guestit Admin; a verified link can be unlinked. Never deleted. Only verified links will be synchronised (block B34). Scope: organisation_id + location_id.';
COMMENT ON COLUMN external_restaurant_link.external_name IS 'The external record''s name as the admin compared it side by side; no provider call until block B34 (DR-02).';
CREATE UNIQUE INDEX external_restaurant_link_verified_key ON external_restaurant_link (external_restaurant_id)
  WHERE status = 'verified';
CREATE UNIQUE INDEX external_restaurant_link_open_key ON external_restaurant_link (location_id)
  WHERE status IN ('proposed', 'verified');
CREATE INDEX external_restaurant_link_organisation_id_idx ON external_restaurant_link (organisation_id);
CREATE TRIGGER external_restaurant_link_set_updated_at BEFORE UPDATE ON external_restaurant_link
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE external_restaurant_link ENABLE ROW LEVEL SECURITY;
CREATE POLICY external_restaurant_link_tenant_isolation ON external_restaurant_link
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON external_restaurant_link FROM guestit_app;

CREATE TABLE pos_connection (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  provider text NOT NULL,
  mode text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_by uuid NOT NULL,
  removed_by uuid,
  removed_at timestamptz,
  last_event_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_connection_pkey PRIMARY KEY (id),
  CONSTRAINT pos_connection_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT pos_connection_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT pos_connection_created_by_fkey FOREIGN KEY (created_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT pos_connection_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT pos_connection_provider_check CHECK (length(btrim(provider)) BETWEEN 2 AND 60),
  CONSTRAINT pos_connection_mode_check CHECK (mode IN ('self_service', 'admin_managed')),
  CONSTRAINT pos_connection_status_check CHECK (status IN ('pending', 'removed')),
  CONSTRAINT pos_connection_removed_check
    CHECK ((removed_at IS NULL) = (removed_by IS NULL) AND ((status = 'removed') = (removed_at IS NOT NULL))),
  CONSTRAINT pos_connection_version_check CHECK (version >= 1)
);
COMMENT ON TABLE pos_connection IS 'A location''s POS connection record (ADM-003; decision T9; block B27b): provider, mode (the restaurant itself or a Guestit Admin) and status. No credentials and no provider call until block B35 (DR-03); status stays pending. Removed, never deleted. Scope: organisation_id + location_id.';
CREATE UNIQUE INDEX pos_connection_open_key ON pos_connection (location_id, lower(btrim(provider)))
  WHERE status <> 'removed';
CREATE INDEX pos_connection_organisation_id_idx ON pos_connection (organisation_id);
CREATE TRIGGER pos_connection_set_updated_at BEFORE UPDATE ON pos_connection
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE pos_connection ENABLE ROW LEVEL SECURITY;
CREATE POLICY pos_connection_tenant_isolation ON pos_connection
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON pos_connection FROM guestit_app;

-- The console's locations of every organisation (for the link and POS forms; organisation.read).
CREATE FUNCTION app_admin_locations()
RETURNS TABLE (id uuid, organisation_id uuid, organisation_name text, name text, town text, address_line text,
               postal_code text, phone text, archived_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT l.id, l.organisation_id, o.name, l.name, l.town, l.address_line, l.postal_code, l.phone, l.archived_at
  FROM public.location l
  JOIN public.organisation o ON o.id = l.organisation_id
  WHERE o.archived_at IS NULL
  ORDER BY o.name, l.name, l.id
$$;
COMMENT ON FUNCTION app_admin_locations() IS
  'Every location of a live organisation with its address, for the Guestit Admin console (organisation.read).';
REVOKE ALL ON FUNCTION app_admin_locations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_locations() TO guestit_app;

-- External links with the location they point at (external_link.verify); one by id with p_id.
CREATE FUNCTION app_admin_external_links(p_id uuid)
RETURNS TABLE (id uuid, organisation_id uuid, organisation_name text, location_id uuid, location_name text,
               location_town text, location_address text, external_restaurant_id text, external_name text,
               external_town text, external_address text, status text, verified_at timestamptz,
               closed_at timestamptz, closed_reason text, version integer, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT x.id, x.organisation_id, o.name, x.location_id, l.name, l.town,
         concat_ws(', ', l.address_line, l.postal_code), x.external_restaurant_id, x.external_name,
         x.external_town, x.external_address, x.status, x.verified_at, x.closed_at, x.closed_reason, x.version,
         x.created_at
  FROM public.external_restaurant_link x
  JOIN public.organisation o ON o.id = x.organisation_id
  JOIN public.location l ON l.id = x.location_id
  WHERE p_id IS NULL OR x.id = p_id
  ORDER BY x.created_at DESC, x.id
  LIMIT 500
$$;
COMMENT ON FUNCTION app_admin_external_links(uuid) IS
  'External restaurant links with their location, for the Guestit Admin console (external_link.verify).';
REVOKE ALL ON FUNCTION app_admin_external_links(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_external_links(uuid) TO guestit_app;

-- POS connections of every organisation (integration.manage on a platform grant).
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

-- migrate:down
DROP FUNCTION app_admin_pos_connections();
DROP FUNCTION app_admin_external_links(uuid);
DROP FUNCTION app_admin_locations();
DROP TABLE pos_connection;
DROP TABLE external_restaurant_link;
