-- DR-194 (k), the central rule of erasure (Codex delta on 7fce66e0, point 4):
-- anonymising a guest also takes the source values out of the value mappings
-- of the erased import jobs (a status such as a guest's name mapped to
-- `confirmed`); the source column and the target value stay. import_mapping
-- is append-only for the application role, so this goes through one SECURITY
-- DEFINER function that touches only the value mappings of erased jobs of the
-- caller's organisation. Expand-only: a new function.

-- migrate:up
CREATE FUNCTION app_redact_import_value_mappings(p_job_ids uuid[]) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH redacted AS (
    UPDATE public.import_mapping m
       SET value_mappings_json = (
             SELECT COALESCE(jsonb_agg(v || '{"sourceValue": ""}'::jsonb ORDER BY i), '[]'::jsonb)
               FROM jsonb_array_elements(m.value_mappings_json) WITH ORDINALITY AS t(v, i))
      FROM public.import_job j
     WHERE j.id = m.import_job_id AND j.erased_at IS NOT NULL
       AND j.organisation_id = public.app_current_organisation_id()
       AND m.organisation_id = public.app_current_organisation_id()
       AND m.import_job_id = ANY (p_job_ids)
       AND jsonb_typeof(m.value_mappings_json) = 'array' AND jsonb_array_length(m.value_mappings_json) > 0
    RETURNING 1
  )
  SELECT count(*)::integer FROM redacted
$$;
COMMENT ON FUNCTION app_redact_import_value_mappings(uuid[]) IS
  'DR-194 (k): empties the source values of the value mappings of these erased import jobs, in the current organisation; columns and targets stay.';
REVOKE ALL ON FUNCTION app_redact_import_value_mappings(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_redact_import_value_mappings(uuid[]) TO guestit_app;

-- migrate:down
-- Reason (MIGRATION-STANDARD): the function did not exist before; redacted value mappings stay redacted.
DROP FUNCTION app_redact_import_value_mappings(uuid[]);
