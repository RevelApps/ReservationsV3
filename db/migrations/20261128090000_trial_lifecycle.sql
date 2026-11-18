-- migrate:up
-- Block B28b — the trial lifecycle (FEAT-002 ONB-008; decisions B5, B9;
-- register DR-81 b, DR-83; legal review DR-09).
--
-- Expand only; existing rows keep their meaning.
--   email_outbox — an email can name the organisation it is about
--     (`organisation_id`), for the four trial notices sent to an organisation's
--     administrators; a notice for a trial converted before sending is
--     discarded (`trial_converted`).
--   trial_state — a partial index for the hourly lifecycle sweep.
--   app_trials_open — the trials still running, for the worker's sweep
--     (cross-tenant read, no personal data).
--   app_trial_read_only — whether an organisation is read-only now; the API's
--     access guard asks it before any tenant mutation (no tenant context yet).
--   app_trial_delete — counts (p_execute false) or removes (p_execute true)
--     the data of ONE organisation whose deletion is due: every tenant-scoped
--     row, the accounts that belong to no other organisation and no Guestit
--     role, and keeps the organisation as a tombstone (name and slug blanked,
--     state `deleted`) with a platform audit record holding only counts
--     (DR-83 d). It refuses any organisation that is not
--     `deletion_scheduled` with its date passed, so a customer can never be
--     deleted by it. The worker calls it with p_execute true only when
--     TRIAL_DELETION=on (DR-81 b: off until DR-09 and written approval).
--   app_registrations_stale — counts, or with p_delete removes, sign-ups that
--     never became a restaurant and are older than the cut-off (DR-81
--     interpretation 12); deleting needs REGISTRATION_PURGE=on.
-- Backward compatibility: the previous application version never reads the
-- new objects; existing outbox rows keep organisation_id NULL.
-- Locking: email_outbox takes a brief ACCESS EXCLUSIVE lock for its constraint
-- changes (small table). Reversible: down drops the new objects and removes
-- the trial notice emails (rows the previous version cannot send).

ALTER TABLE email_outbox
  ADD COLUMN organisation_id uuid,
  ADD CONSTRAINT email_outbox_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id),
  DROP CONSTRAINT email_outbox_template_check,
  ADD CONSTRAINT email_outbox_template_check CHECK (template IN (
    'account_locked', 'password_reset', 'invitation',
    'registration_verify', 'registration_exists', 'registration_access_request',
    'trial_ending', 'trial_grace', 'trial_read_only', 'trial_deletion_notice')),
  ADD CONSTRAINT email_outbox_trial_organisation_check
    CHECK (template NOT LIKE 'trial\_%' OR organisation_id IS NOT NULL),
  DROP CONSTRAINT email_outbox_discard_reason_check,
  ADD CONSTRAINT email_outbox_discard_reason_check
    CHECK (discard_reason IS NULL OR discard_reason IN
      ('user_inactive', 'invitation_not_pending', 'registration_closed', 'trial_converted'));
CREATE INDEX email_outbox_organisation_idx ON email_outbox (organisation_id) WHERE organisation_id IS NOT NULL;
COMMENT ON COLUMN email_outbox.organisation_id IS
  'The organisation a trial notice is about (block B28b); NULL for every other email.';

CREATE INDEX trial_state_open_idx ON trial_state (state)
  WHERE state IN ('trial', 'grace', 'read_only', 'deletion_scheduled');

CREATE FUNCTION app_trials_open()
RETURNS TABLE (organisation_id uuid, state text, trial_ends_at timestamptz, grace_ends_at timestamptz,
               deletion_due_at timestamptz, notices jsonb, version integer)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t.organisation_id, t.state, t.trial_ends_at, t.grace_ends_at, t.deletion_due_at, t.notices, t.version
  FROM public.trial_state t
  WHERE t.state IN ('trial', 'grace', 'read_only', 'deletion_scheduled')
  ORDER BY t.organisation_id
$$;
COMMENT ON FUNCTION app_trials_open() IS
  'The trials still running (block B28b): the lifecycle sweep reads them across tenants, then changes each in its own tenant.';
REVOKE ALL ON FUNCTION app_trials_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_trials_open() TO guestit_app;

CREATE FUNCTION app_trial_read_only(p_organisation uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.trial_state t
    WHERE t.organisation_id = p_organisation AND t.state IN ('read_only', 'deletion_scheduled', 'deleted'))
$$;
COMMENT ON FUNCTION app_trial_read_only(uuid) IS
  'True when the organisation''s trial has ended its grace period (block B28b): staff may read, not change; public booking is closed.';
REVOKE ALL ON FUNCTION app_trial_read_only(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_trial_read_only(uuid) TO guestit_app;

CREATE FUNCTION app_trial_delete(p_organisation uuid, p_now timestamptz, p_execute boolean)
RETURNS TABLE (table_name text, row_count bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  -- The organisation and its trial row stay (the tombstone); everything else
  -- with an organisation_id is the organisation's data.
  v_tables text[];
  v_remaining text[];
  v_next text[];
  v_users uuid[];
  v_user uuid;
  v_table text;
  v_n bigint;
  v_counts jsonb := '{}'::jsonb;
  v_deleted_users bigint := 0;
  v_kept_users bigint := 0;
BEGIN
  PERFORM 1 FROM public.trial_state t
  WHERE t.organisation_id = p_organisation AND t.state = 'deletion_scheduled' AND t.deletion_due_at <= p_now
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'organisation % is not due for deletion', p_organisation USING ERRCODE = 'P0001';
  END IF;

  SELECT array_agg(c.relname::text ORDER BY c.relname)
  INTO v_tables
  FROM pg_catalog.pg_attribute a
  JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND a.attname = 'organisation_id' AND NOT a.attisdropped
    AND c.relkind IN ('r', 'p') AND NOT c.relispartition
    AND c.relname NOT IN ('organisation', 'trial_state');

  -- The accounts that exist only for this organisation: no membership elsewhere
  -- (any status) and no Guestit role.
  SELECT array_agg(DISTINCT m.user_id)
  INTO v_users
  FROM public.membership m
  WHERE m.organisation_id = p_organisation
    AND NOT EXISTS (SELECT 1 FROM public.membership o WHERE o.user_id = m.user_id AND o.organisation_id <> p_organisation)
    AND NOT EXISTS (SELECT 1 FROM public.platform_membership p WHERE p.user_id = m.user_id);
  v_users := coalesce(v_users, '{}');

  IF NOT p_execute THEN
    FOREACH v_table IN ARRAY v_tables LOOP
      EXECUTE format('SELECT count(*) FROM public.%I WHERE organisation_id = $1', v_table) INTO v_n USING p_organisation;
      IF v_n > 0 THEN
        table_name := v_table; row_count := v_n; RETURN NEXT;
      END IF;
    END LOOP;
    table_name := 'user_'; row_count := cardinality(v_users); RETURN NEXT;
    RETURN;
  END IF;

  -- Rows outside the tenant tables that point into them: sessions on this
  -- organisation, its locations or its trusted devices (those people are
  -- signed out), PIN failures and sign-in attempts on its devices, and the
  -- invitation tokens and emails of its memberships.
  DELETE FROM public.session s
  WHERE s.active_organisation_id = p_organisation
     OR s.active_location_id IN (SELECT l.id FROM public.location l WHERE l.organisation_id = p_organisation)
     OR s.trusted_device_id IN (SELECT d.id FROM public.trusted_device d WHERE d.organisation_id = p_organisation);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN v_counts := v_counts || jsonb_build_object('session', v_n); END IF;
  DELETE FROM public.pin_failure f
  WHERE f.trusted_device_id IN (SELECT d.id FROM public.trusted_device d WHERE d.organisation_id = p_organisation);
  DELETE FROM public.auth_attempt a
  WHERE a.trusted_device_id IN (SELECT d.id FROM public.trusted_device d WHERE d.organisation_id = p_organisation);
  DELETE FROM public.email_outbox o
  WHERE o.membership_id IN (SELECT m.id FROM public.membership m WHERE m.organisation_id = p_organisation);
  DELETE FROM public.one_time_token t
  WHERE t.membership_id IN (SELECT m.id FROM public.membership m WHERE m.organisation_id = p_organisation);

  -- Delete table by table; a table still referenced by another one is retried
  -- in the next pass, until every table is empty for this organisation.
  v_remaining := v_tables;
  LOOP
    EXIT WHEN cardinality(v_remaining) = 0;
    v_next := '{}';
    FOREACH v_table IN ARRAY v_remaining LOOP
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE organisation_id = $1', v_table) USING p_organisation;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        IF v_n > 0 THEN
          v_counts := v_counts || jsonb_build_object(v_table, coalesce((v_counts ->> v_table)::bigint, 0) + v_n);
        END IF;
      EXCEPTION WHEN foreign_key_violation THEN
        v_next := v_next || v_table;
      END;
    END LOOP;
    IF cardinality(v_next) = cardinality(v_remaining) THEN
      RAISE EXCEPTION 'cannot delete the data of organisation %: % still referenced', p_organisation, v_next
        USING ERRCODE = 'P0001';
    END IF;
    v_remaining := v_next;
  END LOOP;

  FOREACH v_user IN ARRAY v_users LOOP
    BEGIN
      DELETE FROM public.session WHERE user_id = v_user;
      DELETE FROM public.password_credential WHERE user_id = v_user;
      DELETE FROM public.one_time_token WHERE user_id = v_user;
      DELETE FROM public.staff_pin WHERE user_id = v_user;
      DELETE FROM public.pin_failure WHERE user_id = v_user;
      DELETE FROM public.auth_attempt WHERE user_id = v_user;
      DELETE FROM public.email_outbox WHERE user_id = v_user;
      UPDATE public.registration SET user_id = NULL WHERE user_id = v_user;
      DELETE FROM public.user_ WHERE id = v_user;
      v_deleted_users := v_deleted_users + 1;
    EXCEPTION WHEN foreign_key_violation THEN
      -- Still named by another organisation's records: the account stays.
      v_kept_users := v_kept_users + 1;
    END;
  END LOOP;

  UPDATE public.organisation
  SET name = 'Deleted organisation',
      slug = 'deleted-' || left(replace(id::text, '-', ''), 20),
      archived_at = coalesce(archived_at, p_now),
      version = version + 1,
      updated_at = p_now
  WHERE id = p_organisation;
  UPDATE public.trial_state
  SET state = 'deleted', version = version + 1
  WHERE organisation_id = p_organisation;

  INSERT INTO public.platform_audit_event (actor_type, actor_id, occurred_at, action, entity_type, entity_id, after_json)
  VALUES ('system', NULL, p_now, 'trial.deleted', 'organisation', p_organisation,
          jsonb_build_object('tables', v_counts, 'usersDeleted', v_deleted_users, 'usersKept', v_kept_users));

  FOR v_table, v_n IN SELECT key, value::bigint FROM jsonb_each_text(v_counts) ORDER BY key LOOP
    table_name := v_table; row_count := v_n; RETURN NEXT;
  END LOOP;
  table_name := 'user_'; row_count := v_deleted_users; RETURN NEXT;
END
$$;
COMMENT ON FUNCTION app_trial_delete(uuid, timestamptz, boolean) IS
  'Counts, or with p_execute removes, the data of one organisation whose trial deletion is due (block B28b; decision B9; DR-83 d). Refuses any other organisation. Execution only with TRIAL_DELETION=on (DR-81 b, DR-09).';
REVOKE ALL ON FUNCTION app_trial_delete(uuid, timestamptz, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_trial_delete(uuid, timestamptz, boolean) TO guestit_app;

CREATE FUNCTION app_registrations_stale(p_before timestamptz, p_delete boolean)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  IF p_delete THEN
    DELETE FROM public.email_outbox o
    USING public.registration r
    WHERE o.registration_id = r.id AND r.status <> 'provisioned' AND r.created_at < p_before;
    DELETE FROM public.registration WHERE status <> 'provisioned' AND created_at < p_before;
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSE
    SELECT count(*)::integer INTO n FROM public.registration WHERE status <> 'provisioned' AND created_at < p_before;
  END IF;
  RETURN n;
END
$$;
COMMENT ON FUNCTION app_registrations_stale(timestamptz, boolean) IS
  'Counts, or with p_delete removes, sign-ups that never became a restaurant and were made before p_before (block B28b; DR-81 interpretation 12).';
REVOKE ALL ON FUNCTION app_registrations_stale(timestamptz, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_registrations_stale(timestamptz, boolean) TO guestit_app;

-- migrate:down
DROP FUNCTION IF EXISTS app_registrations_stale(timestamptz, boolean);
DROP FUNCTION IF EXISTS app_trial_delete(uuid, timestamptz, boolean);
DROP FUNCTION IF EXISTS app_trial_read_only(uuid);
DROP FUNCTION IF EXISTS app_trials_open();
DROP INDEX IF EXISTS trial_state_open_idx;
DELETE FROM email_outbox WHERE template LIKE 'trial\_%';
DROP INDEX IF EXISTS email_outbox_organisation_idx;
ALTER TABLE email_outbox
  DROP CONSTRAINT IF EXISTS email_outbox_trial_organisation_check,
  DROP CONSTRAINT IF EXISTS email_outbox_organisation_fkey,
  DROP COLUMN IF EXISTS organisation_id,
  DROP CONSTRAINT email_outbox_template_check,
  ADD CONSTRAINT email_outbox_template_check CHECK (template IN (
    'account_locked', 'password_reset', 'invitation',
    'registration_verify', 'registration_exists', 'registration_access_request')) NOT VALID,
  DROP CONSTRAINT email_outbox_discard_reason_check,
  ADD CONSTRAINT email_outbox_discard_reason_check
    CHECK (discard_reason IS NULL OR discard_reason IN ('user_inactive', 'invitation_not_pending', 'registration_closed')) NOT VALID;
