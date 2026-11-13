-- Duplicate detection across tenants (block B04; decision B4,
-- docs/multistore/MULTI-TENANT-ARCHITECTURE.md § How an organisation comes
-- into existence).
--
-- 1. Forward: app_find_duplicate_organisations(name, town) returns the ids of
--    active organisations with the same normalised name and a location in the
--    same normalised town. Row-level security hides other tenants from the
--    application role, so the function runs as its owner (the migration
--    role, SECURITY DEFINER) and returns ids only — no names, no addresses.
--    search_path is pinned and every object is schema-qualified.
-- 2. Backward compatibility: new function only.
-- 3. Rollback: drops the function.
-- 4. Data volume: none. 5. Locking: none.
-- 6. Indexes: uses organisation_name_normalised_idx and
--    location_town_normalised_idx (previous migration).
-- 7. Constraints: none. 8. Deployment order: before the onboarding code.
-- 9. Recoverability: one transaction (dbmate default).

-- migrate:up
CREATE FUNCTION app_find_duplicate_organisations(p_name text, p_town text)
RETURNS TABLE (organisation_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT o.id
  FROM public.organisation o
  JOIN public.location l ON l.organisation_id = o.id
  WHERE o.archived_at IS NULL
    AND public.app_normalise_text(o.name) = public.app_normalise_text(p_name)
    AND public.app_normalise_text(l.town) = public.app_normalise_text(p_town)
  ORDER BY o.id
  LIMIT 10
$$;
COMMENT ON FUNCTION app_find_duplicate_organisations(text, text) IS
  'Onboarding duplicate check (same name and town) across tenants; returns organisation ids only.';
REVOKE ALL ON FUNCTION app_find_duplicate_organisations(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_find_duplicate_organisations(text, text) TO guestit_app;

-- migrate:down
DROP FUNCTION IF EXISTS app_find_duplicate_organisations(text, text);
