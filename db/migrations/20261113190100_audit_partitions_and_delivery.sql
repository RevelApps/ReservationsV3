-- Block B07 — audit foundation: monthly partitions, search indexes, the
-- retention framework, and email delivery state (docs/database/DATA-MODEL.md
-- § AuditEvent, § Retention; decision B9; registers DR-31, DR-40, DR-48).
--
-- 1. Forward:
--    - audit_event becomes a table partitioned by month on occurred_at. The
--      write interface of block B05 is unchanged (DR-31). Primary key
--      (id, occurred_at): a partitioned table's key must contain the
--      partition column. Rows of B05/B06 are copied into the new table in
--      this transaction; then the old table is dropped (no row is lost).
--    - Partitions are named audit_event_yYYYYmMM. The application role has no
--      DDL, so it creates future months only through
--      app_ensure_audit_partitions (SECURITY DEFINER; this table only; at
--      most 24 months ahead). The application role has no privileges on the
--      partitions themselves, so row-level security on audit_event cannot be
--      bypassed by reading a partition directly.
--    - Append-only: no UPDATE, DELETE or TRUNCATE for the application role.
--    - app_retention_due reports how many audit rows are older than a cutoff,
--      per table, counts only. Nothing in this block deletes audit data: the
--      deletion is switched on in a later block after the legal review
--      (DR-09; product owner 2026-11-13, DR-48).
--    - email_outbox gains discarded_at/discard_reason (an email that must not
--      be sent any more: the invitation was withdrawn, the account disabled).
--      The worker logs in as the application role, so the role may now read
--      the outbox and set only these delivery columns.
-- 2. Backward compatibility: same columns and policy for audit_event; the
--    outbox gains nullable columns.
-- 3. Rollback: rebuilds the unpartitioned table with every row, drops the
--    functions and the outbox columns.
-- 4. Data volume: the audit rows of development and test databases (no
--    production data yet). 5. Locking: audit_event is replaced inside one
--    transaction; writers wait for it.
-- 6. Indexes: by organisation and time; by entity; by actor (audit search).
-- 7. Constraints: unchanged; the outbox cannot be both sent and discarded.
-- 8. Deployment order: migration before the code that uses it.
-- 9. Recoverability: one transaction (dbmate default).

-- migrate:up
ALTER TABLE audit_event RENAME TO audit_event_b05;
ALTER INDEX audit_event_pkey RENAME TO audit_event_b05_pkey;
ALTER INDEX audit_event_organisation_id_occurred_at_idx RENAME TO audit_event_b05_organisation_id_occurred_at_idx;

CREATE TABLE audit_event (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid,
  actor_type text NOT NULL,
  actor_id uuid,
  occurred_at timestamptz NOT NULL,
  action text NOT NULL,
  entity_type text,
  entity_id uuid,
  before_json jsonb,
  after_json jsonb,
  reason text,
  correlation_id text,
  request_id text,
  CONSTRAINT audit_event_pkey PRIMARY KEY (id, occurred_at),
  CONSTRAINT audit_event_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT audit_event_location_id_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT audit_event_actor_type_check CHECK (actor_type IN ('staff', 'guest', 'system', 'import')),
  CONSTRAINT audit_event_action_check CHECK (action ~ '^[a-z]+(\.[a-z_]+)+$'),
  CONSTRAINT audit_event_json_check CHECK ((before_json IS NULL OR jsonb_typeof(before_json) = 'object')
                                           AND (after_json IS NULL OR jsonb_typeof(after_json) = 'object'))
) PARTITION BY RANGE (occurred_at);
COMMENT ON TABLE audit_event IS 'Append-only tenant audit, partitioned per month (block B07). Scope: organisation_id.';
CREATE INDEX audit_event_organisation_id_occurred_at_idx ON audit_event (organisation_id, occurred_at);
CREATE INDEX audit_event_entity_idx ON audit_event (organisation_id, entity_id, occurred_at) WHERE entity_id IS NOT NULL;
CREATE INDEX audit_event_actor_idx ON audit_event (organisation_id, actor_id, occurred_at) WHERE actor_id IS NOT NULL;

ALTER TABLE audit_event ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_event_tenant_isolation ON audit_event
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
              AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()));

REVOKE UPDATE, DELETE, TRUNCATE ON audit_event FROM guestit_app;

-- Creates the monthly partitions from p_from (a month) up to p_months_ahead
-- months after the current month; returns how many it created. Owned by the
-- migration role, so it may run DDL for the application, on this table only.
CREATE FUNCTION app_ensure_audit_partitions(p_months_ahead integer, p_from date DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  first_month date := date_trunc('month', coalesce(p_from, now()::date))::date;
  last_month date;
  month date;
  part text;
  created integer := 0;
BEGIN
  IF p_months_ahead IS NULL OR p_months_ahead < 0 OR p_months_ahead > 24 THEN
    RAISE EXCEPTION 'months ahead must be between 0 and 24' USING ERRCODE = '22023';
  END IF;
  last_month := (date_trunc('month', now()) + make_interval(months => p_months_ahead))::date;
  IF first_month > last_month THEN
    RETURN 0;
  END IF;
  month := first_month;
  WHILE month <= last_month LOOP
    part := format('audit_event_y%sm%s', to_char(month, 'YYYY'), to_char(month, 'MM'));
    IF to_regclass(format('public.%I', part)) IS NULL THEN
      EXECUTE format('CREATE TABLE public.%I PARTITION OF public.audit_event FOR VALUES FROM (%L) TO (%L)',
                     part, month::timestamptz, (month + interval '1 month')::timestamptz);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM guestit_app, PUBLIC', part);
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', part);
      EXECUTE format('COMMENT ON TABLE public.%I IS %L', part, 'Monthly partition of audit_event. Access only through audit_event.');
      created := created + 1;
    END IF;
    month := (month + interval '1 month')::date;
  END LOOP;
  RETURN created;
END;
$$;
REVOKE ALL ON FUNCTION app_ensure_audit_partitions(integer, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_ensure_audit_partitions(integer, date) TO guestit_app;

-- Partitions from the first month that holds data (at the latest 2026-01,
-- before any data of this system) to twelve months ahead; then the rows.
SELECT app_ensure_audit_partitions(12, least(
  '2026-01-01'::date,
  coalesce((SELECT min(occurred_at)::date FROM audit_event_b05), '2026-01-01'::date)));
INSERT INTO audit_event SELECT * FROM audit_event_b05;
DROP TABLE audit_event_b05;

-- The retention framework (counts only; nothing is deleted in block B07).
CREATE FUNCTION app_retention_due(p_table text, p_before timestamptz)
RETURNS TABLE (rows_due bigint, oldest timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_table = 'audit_event' THEN
    RETURN QUERY SELECT count(*), min(a.occurred_at) FROM public.audit_event a WHERE a.occurred_at < p_before;
  ELSIF p_table = 'platform_audit_event' THEN
    RETURN QUERY SELECT count(*), min(p.occurred_at) FROM public.platform_audit_event p WHERE p.occurred_at < p_before;
  ELSE
    RAISE EXCEPTION 'no retention rule for %', p_table USING ERRCODE = '22023';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION app_retention_due(text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_retention_due(text, timestamptz) TO guestit_app;

-- Email delivery state (the worker, block B07).
ALTER TABLE email_outbox
  ADD COLUMN discarded_at timestamptz,
  ADD COLUMN discard_reason text,
  ADD CONSTRAINT email_outbox_discard_reason_check
    CHECK (discard_reason IS NULL OR discard_reason IN ('user_inactive', 'invitation_not_pending')),
  ADD CONSTRAINT email_outbox_delivery_check
    CHECK (NOT (sent_at IS NOT NULL AND discarded_at IS NOT NULL)
           AND (discarded_at IS NULL) = (discard_reason IS NULL));
DROP INDEX email_outbox_pending_idx;
CREATE INDEX email_outbox_pending_idx ON email_outbox (created_at) WHERE sent_at IS NULL AND discarded_at IS NULL;
GRANT SELECT ON email_outbox TO guestit_app;
GRANT UPDATE (sent_at, discarded_at, discard_reason) ON email_outbox TO guestit_app;

-- migrate:down
REVOKE UPDATE (sent_at, discarded_at, discard_reason) ON email_outbox FROM guestit_app;
REVOKE SELECT ON email_outbox FROM guestit_app;
DROP INDEX email_outbox_pending_idx;
ALTER TABLE email_outbox
  DROP CONSTRAINT email_outbox_delivery_check,
  DROP CONSTRAINT email_outbox_discard_reason_check,
  DROP COLUMN discard_reason,
  DROP COLUMN discarded_at;
CREATE INDEX email_outbox_pending_idx ON email_outbox (created_at) WHERE sent_at IS NULL;

DROP FUNCTION app_retention_due(text, timestamptz);

ALTER TABLE audit_event RENAME TO audit_event_b07;
ALTER INDEX audit_event_pkey RENAME TO audit_event_b07_pkey;
ALTER INDEX audit_event_organisation_id_occurred_at_idx RENAME TO audit_event_b07_organisation_id_occurred_at_idx;
ALTER INDEX audit_event_entity_idx RENAME TO audit_event_b07_entity_idx;
ALTER INDEX audit_event_actor_idx RENAME TO audit_event_b07_actor_idx;
CREATE TABLE audit_event (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid,
  actor_type text NOT NULL,
  actor_id uuid,
  occurred_at timestamptz NOT NULL,
  action text NOT NULL,
  entity_type text,
  entity_id uuid,
  before_json jsonb,
  after_json jsonb,
  reason text,
  correlation_id text,
  request_id text,
  CONSTRAINT audit_event_pkey PRIMARY KEY (id),
  CONSTRAINT audit_event_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT audit_event_location_id_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT audit_event_actor_type_check CHECK (actor_type IN ('staff', 'guest', 'system', 'import')),
  CONSTRAINT audit_event_action_check CHECK (action ~ '^[a-z]+(\.[a-z_]+)+$'),
  CONSTRAINT audit_event_json_check CHECK ((before_json IS NULL OR jsonb_typeof(before_json) = 'object')
                                           AND (after_json IS NULL OR jsonb_typeof(after_json) = 'object'))
);
COMMENT ON TABLE audit_event IS 'Append-only tenant audit (minimal in B05, DR-31; partitioning and retention in B07). Scope: organisation_id.';
CREATE INDEX audit_event_organisation_id_occurred_at_idx ON audit_event (organisation_id, occurred_at);
INSERT INTO audit_event SELECT * FROM audit_event_b07;
DROP TABLE audit_event_b07;
DROP FUNCTION app_ensure_audit_partitions(integer, date);
ALTER TABLE audit_event ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_event_tenant_isolation ON audit_event
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
              AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()));
REVOKE UPDATE, DELETE ON audit_event FROM guestit_app;
