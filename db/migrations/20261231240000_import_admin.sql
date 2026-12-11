-- migrate:up
-- FEAT-025 part 7 (DR-164; ADR 0020): the AI import in the Guestit Admin console.
--   platform_setting — Guestit-wide switches without an organisation; the only
--                      key is `import.ai_enabled` (the AI import kill switch:
--                      off = no AI call for any import, mapping by hand and
--                      no document extraction). Read by the worker before
--                      every analysis; changed only by a platform_admin with
--                      step-up, audited in platform_audit_event. No guest or
--                      tenant data; never deleted by the application.
--   app_admin_import_usage, app_admin_failed_imports, app_admin_import_templates
--                    — the console's cross-tenant reads (SECURITY DEFINER,
--                      what the console shows and nothing else: counts, tokens,
--                      cost, failure codes, template structure — never a file
--                      name, a value or a guest); the api checks the
--                      permission (import.execute on a platform grant).
-- Backward compatibility: the previous application version never reads these
-- objects. Locking: a new table and functions only. Reversible: down drops them.

CREATE TABLE platform_setting (
  key text NOT NULL,
  value_json jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_setting_pkey PRIMARY KEY (key),
  CONSTRAINT platform_setting_key_check CHECK (key IN ('import.ai_enabled')),
  CONSTRAINT platform_setting_value_check CHECK (jsonb_typeof(value_json) = 'boolean'),
  CONSTRAINT platform_setting_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE RESTRICT
);
COMMENT ON TABLE platform_setting IS
  'FEAT-025: Guestit-wide switches (no organisation); import.ai_enabled is the AI import kill switch.';
INSERT INTO platform_setting (key, value_json) VALUES ('import.ai_enabled', 'true');
GRANT SELECT, UPDATE ON platform_setting TO guestit_app;
REVOKE INSERT, DELETE ON platform_setting FROM guestit_app;

-- AI usage and cost per organisation since a moment (import.execute on a platform grant).
CREATE FUNCTION app_admin_import_usage(since timestamptz)
RETURNS TABLE (organisation_id uuid, organisation_name text, imports bigint, failed bigint, ai_calls bigint,
               input_tokens bigint, output_tokens bigint, cost_micros bigint, priced_calls bigint,
               last_import_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH jobs AS (
    SELECT j.organisation_id, count(*) AS imports, count(*) FILTER (WHERE j.status = 'failed') AS failed,
           max(j.created_at) AS last_import_at
    FROM public.import_job j
    WHERE j.created_at >= since
    GROUP BY j.organisation_id
  ), calls AS (
    SELECT c.organisation_id, count(*) AS ai_calls, sum(c.input_tokens) AS input_tokens,
           sum(c.output_tokens) AS output_tokens, sum(c.cost_micros) AS cost_micros,
           count(c.cost_micros) AS priced_calls
    FROM public.import_ai_call c
    WHERE c.created_at >= since
    GROUP BY c.organisation_id
  )
  SELECT o.id, o.name, coalesce(jobs.imports, 0), coalesce(jobs.failed, 0), coalesce(calls.ai_calls, 0),
         coalesce(calls.input_tokens, 0), coalesce(calls.output_tokens, 0), coalesce(calls.cost_micros, 0),
         coalesce(calls.priced_calls, 0), jobs.last_import_at
  FROM public.organisation o
  LEFT JOIN jobs ON jobs.organisation_id = o.id
  LEFT JOIN calls ON calls.organisation_id = o.id
  WHERE jobs.organisation_id IS NOT NULL OR calls.organisation_id IS NOT NULL
  ORDER BY coalesce(calls.cost_micros, 0) DESC, coalesce(jobs.imports, 0) DESC, o.name, o.id
  LIMIT 500
$$;
COMMENT ON FUNCTION app_admin_import_usage(timestamptz) IS
  'Imports, AI calls, tokens and estimated cost per organisation, for the Guestit Admin console (import.execute).';
REVOKE ALL ON FUNCTION app_admin_import_usage(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_import_usage(timestamptz) TO guestit_app;

-- The latest failed imports of every organisation: codes only, no file name.
CREATE FUNCTION app_admin_failed_imports()
RETURNS TABLE (id uuid, organisation_id uuid, organisation_name text, location_id uuid, location_name text,
               source_type text, failure text, ai_outcome text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT j.id, j.organisation_id, o.name, j.location_id, l.name, j.source_type, j.failure, j.ai_outcome,
         j.created_at
  FROM public.import_job j
  JOIN public.organisation o ON o.id = j.organisation_id
  JOIN public.location l ON l.id = j.location_id
  WHERE j.status = 'failed'
  ORDER BY j.created_at DESC, j.id
  LIMIT 200
$$;
COMMENT ON FUNCTION app_admin_failed_imports() IS
  'The latest failed imports (source type and failure code, no file name), for the Guestit Admin console.';
REVOKE ALL ON FUNCTION app_admin_failed_imports() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_failed_imports() TO guestit_app;

-- Learned templates of every organisation: structure only.
CREATE FUNCTION app_admin_import_templates()
RETURNS TABLE (id uuid, organisation_id uuid, organisation_name text, version integer, status text,
               source_platform text, column_count integer, mapped_count integer, uses integer,
               last_used_at timestamptz, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t.id, t.organisation_id, o.name, t.version, t.status, t.source_platform,
         cardinality(t.columns),
         (SELECT count(*)::integer FROM jsonb_array_elements(t.entries_json) e WHERE e ->> 'targetField' IS NOT NULL),
         t.uses, t.last_used_at, t.created_at
  FROM public.import_template t
  JOIN public.organisation o ON o.id = t.organisation_id
  ORDER BY t.status, t.uses DESC, t.created_at DESC, t.id
  LIMIT 500
$$;
COMMENT ON FUNCTION app_admin_import_templates() IS
  'Learned import templates (structure only: counts, platform, uses), for the Guestit Admin console.';
REVOKE ALL ON FUNCTION app_admin_import_templates() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_import_templates() TO guestit_app;

-- migrate:down
DROP FUNCTION app_admin_import_templates();
DROP FUNCTION app_admin_failed_imports();
DROP FUNCTION app_admin_import_usage(timestamptz);
DROP TABLE platform_setting;
