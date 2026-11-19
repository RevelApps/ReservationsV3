-- migrate:up
-- Block B34 — the external restaurant data adapter (EXT-001..003, ADM-002;
-- decisions B4, B6, T8; ADR 0015; registers DR-02, DR-98;
-- docs/integrations/EXTERNAL-RESTAURANT-DATA.md).
--
-- Expand only; no existing row changes.
--   external_sync_run — one synchronisation run per verified link and kind
--     (reference, products, revenue): its checkpoint (the provider's paging
--     cursor), counts, the rejected records (ids, fields and codes only, at
--     most 50) and a failure text without secrets. A failed run is resumed
--     from its checkpoint by the next attempt. Never deleted by the
--     application.
--   external_product — the imported product catalogue (EXT-002), keyed on
--     (link, external id): a second sync with unchanged data changes no row.
--   revenue_record — imported revenue per bill or table and business date
--     (EXT-003), keyed on (link, external id); amounts in cents, no guest data.
--   location.vat_number, location.coc_number — filled only by the import
--     (DR-98 b); null for every existing location.
--   app_external_links_to_sync, app_admin_external_sync,
--   app_admin_external_counts, app_find_organisations_by_external_record —
--   the cross-tenant reads of the worker's sweep, the console's sync status
--   and onboarding's duplicate check (SECURITY DEFINER; ids and status only).
-- Imported data stays when a link is unlinked; it is then shown as no longer
-- synchronised. Products and revenue are stored only in this block (DR-98 a).
-- Backward compatibility: the previous application version never reads these
-- objects; the two location columns are nullable. Locking: new tables, and two
-- nullable columns without a default on `location` (catalogue change only).
-- Reversible: down drops them.

ALTER TABLE location
  ADD COLUMN vat_number text,
  ADD COLUMN coc_number text,
  ADD CONSTRAINT location_vat_number_check CHECK (vat_number IS NULL OR vat_number ~ '^[A-Z]{2}[A-Z0-9]{2,12}$'),
  ADD CONSTRAINT location_coc_number_check CHECK (coc_number IS NULL OR coc_number ~ '^[A-Za-z0-9]{4,20}$');
COMMENT ON COLUMN location.vat_number IS 'VAT number from the third-party restaurant system (block B34; DR-98 b); read-only in Guestit.';
COMMENT ON COLUMN location.coc_number IS 'Chamber of Commerce number from the third-party restaurant system (block B34; DR-98 b); read-only in Guestit.';

CREATE TABLE external_sync_run (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  link_id uuid NOT NULL,
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'running',
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  checkpoint text,
  attempts integer NOT NULL DEFAULT 1,
  records_seen integer NOT NULL DEFAULT 0,
  records_changed integer NOT NULL DEFAULT 0,
  records_rejected integer NOT NULL DEFAULT 0,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  failure text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT external_sync_run_pkey PRIMARY KEY (id),
  CONSTRAINT external_sync_run_link_fkey FOREIGN KEY (link_id) REFERENCES external_restaurant_link (id) ON DELETE RESTRICT,
  CONSTRAINT external_sync_run_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT external_sync_run_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT external_sync_run_kind_check CHECK (kind IN ('reference', 'products', 'revenue')),
  CONSTRAINT external_sync_run_status_check CHECK (status IN ('running', 'succeeded', 'failed')),
  CONSTRAINT external_sync_run_finished_check CHECK ((status = 'running') = (finished_at IS NULL)),
  CONSTRAINT external_sync_run_checkpoint_check CHECK (checkpoint IS NULL OR length(checkpoint) <= 500),
  CONSTRAINT external_sync_run_counts_check
    CHECK (attempts >= 1 AND records_seen >= 0 AND records_changed >= 0 AND records_rejected >= 0),
  CONSTRAINT external_sync_run_issues_check
    CHECK (jsonb_typeof(issues) = 'array' AND jsonb_array_length(issues) <= 50),
  CONSTRAINT external_sync_run_failure_check CHECK (failure IS NULL OR length(failure) <= 300)
);
COMMENT ON TABLE external_sync_run IS 'One synchronisation run per verified external link and kind (block B34; EXTERNAL-RESTAURANT-DATA.md § Synchronisation): checkpoint for resuming, counts, rejected records (ids, fields, codes; no values), failure text without secrets. Scope: organisation_id + location_id.';
CREATE INDEX external_sync_run_link_idx ON external_sync_run (link_id, kind, started_at DESC);
CREATE UNIQUE INDEX external_sync_run_open_key ON external_sync_run (link_id, kind) WHERE status <> 'succeeded';
CREATE INDEX external_sync_run_organisation_id_idx ON external_sync_run (organisation_id);
CREATE TRIGGER external_sync_run_set_updated_at BEFORE UPDATE ON external_sync_run
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE external_sync_run ENABLE ROW LEVEL SECURITY;
CREATE POLICY external_sync_run_tenant_isolation ON external_sync_run
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON external_sync_run FROM guestit_app;

CREATE TABLE external_product (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  link_id uuid NOT NULL,
  external_id text NOT NULL,
  name text NOT NULL,
  group_external_id text,
  group_name text,
  price_cents integer,
  active boolean NOT NULL,
  synced_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT external_product_pkey PRIMARY KEY (id),
  CONSTRAINT external_product_link_key UNIQUE (link_id, external_id),
  CONSTRAINT external_product_link_fkey FOREIGN KEY (link_id) REFERENCES external_restaurant_link (id) ON DELETE RESTRICT,
  CONSTRAINT external_product_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT external_product_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT external_product_external_id_check CHECK (length(external_id) BETWEEN 1 AND 100),
  CONSTRAINT external_product_name_check CHECK (length(name) BETWEEN 1 AND 200),
  CONSTRAINT external_product_group_check
    CHECK ((group_external_id IS NULL OR length(group_external_id) <= 100)
           AND (group_name IS NULL OR length(group_name) <= 200)),
  CONSTRAINT external_product_price_check CHECK (price_cents IS NULL OR price_cents BETWEEN 0 AND 10000000)
);
COMMENT ON TABLE external_product IS 'Product catalogue imported from the third-party restaurant system (EXT-002; block B34; DR-98 a: stored only). Keyed on (link_id, external_id); synced_at is the last time the import changed the row. Scope: organisation_id + location_id.';
CREATE INDEX external_product_location_idx ON external_product (location_id);
CREATE INDEX external_product_organisation_id_idx ON external_product (organisation_id);
CREATE TRIGGER external_product_set_updated_at BEFORE UPDATE ON external_product
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE external_product ENABLE ROW LEVEL SECURITY;
CREATE POLICY external_product_tenant_isolation ON external_product
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON external_product FROM guestit_app;

CREATE TABLE revenue_record (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  link_id uuid NOT NULL,
  external_id text NOT NULL,
  business_date date NOT NULL,
  amount_cents bigint NOT NULL,
  currency text NOT NULL,
  table_ref text,
  closed_at timestamptz,
  synced_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT revenue_record_pkey PRIMARY KEY (id),
  CONSTRAINT revenue_record_link_key UNIQUE (link_id, external_id),
  CONSTRAINT revenue_record_link_fkey FOREIGN KEY (link_id) REFERENCES external_restaurant_link (id) ON DELETE RESTRICT,
  CONSTRAINT revenue_record_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT revenue_record_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT revenue_record_external_id_check CHECK (length(external_id) BETWEEN 1 AND 100),
  CONSTRAINT revenue_record_amount_check CHECK (amount_cents BETWEEN -100000000 AND 100000000),
  CONSTRAINT revenue_record_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT revenue_record_table_ref_check CHECK (table_ref IS NULL OR length(table_ref) <= 50)
);
COMMENT ON TABLE revenue_record IS 'Revenue per bill or table and business date imported from the third-party restaurant system (EXT-003; block B34; DR-98 a: stored only, not yet shown in reports). Amounts in cents; no guest data. Keyed on (link_id, external_id). Scope: organisation_id + location_id.';
CREATE INDEX revenue_record_location_date_idx ON revenue_record (location_id, business_date);
CREATE INDEX revenue_record_organisation_id_idx ON revenue_record (organisation_id);
CREATE TRIGGER revenue_record_set_updated_at BEFORE UPDATE ON revenue_record
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE revenue_record ENABLE ROW LEVEL SECURITY;
CREATE POLICY revenue_record_tenant_isolation ON revenue_record
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON revenue_record FROM guestit_app;

-- The worker's sweep: every verified link with its scope (only verified links sync).
CREATE FUNCTION app_external_links_to_sync()
RETURNS TABLE (id uuid, organisation_id uuid, location_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT x.id, x.organisation_id, x.location_id
  FROM public.external_restaurant_link x
  JOIN public.organisation o ON o.id = x.organisation_id AND o.archived_at IS NULL
  JOIN public.location l ON l.id = x.location_id AND l.archived_at IS NULL
  WHERE x.status = 'verified'
  ORDER BY x.id
$$;
COMMENT ON FUNCTION app_external_links_to_sync() IS
  'Verified external restaurant links with their scope, for the synchronisation sweep (block B34).';
REVOKE ALL ON FUNCTION app_external_links_to_sync() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_external_links_to_sync() TO guestit_app;

-- The console's sync status: per link and kind the last run and the last success.
CREATE FUNCTION app_admin_external_sync()
RETURNS TABLE (link_id uuid, kind text, last_success_at timestamptz, last_run_at timestamptz, last_status text,
               records_rejected integer, issues jsonb, failure text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT ON (r.link_id, r.kind)
         r.link_id, r.kind,
         (SELECT max(s.finished_at) FROM public.external_sync_run s
          WHERE s.link_id = r.link_id AND s.kind = r.kind AND s.status = 'succeeded'),
         r.started_at, r.status, r.records_rejected, r.issues, r.failure
  FROM public.external_sync_run r
  ORDER BY r.link_id, r.kind, r.started_at DESC, r.id DESC
$$;
COMMENT ON FUNCTION app_admin_external_sync() IS
  'Last synchronisation run and last success per external link and kind, for the Guestit Admin console (external_link.verify).';
REVOKE ALL ON FUNCTION app_admin_external_sync() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_external_sync() TO guestit_app;

-- The console's counts per link: imported products and revenue records.
CREATE FUNCTION app_admin_external_counts()
RETURNS TABLE (link_id uuid, products bigint, revenue_records bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT x.id,
         (SELECT count(*) FROM public.external_product p WHERE p.link_id = x.id),
         (SELECT count(*) FROM public.revenue_record v WHERE v.link_id = x.id)
  FROM public.external_restaurant_link x
$$;
COMMENT ON FUNCTION app_admin_external_counts() IS
  'Imported products and revenue records per external link, for the Guestit Admin console (external_link.verify).';
REVOKE ALL ON FUNCTION app_admin_external_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_external_counts() TO guestit_app;

-- Onboarding's duplicate check (decision B4): organisations with an open link to the record.
CREATE FUNCTION app_find_organisations_by_external_record(p_external_id text)
RETURNS TABLE (organisation_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT x.organisation_id
  FROM public.external_restaurant_link x
  JOIN public.organisation o ON o.id = x.organisation_id AND o.archived_at IS NULL
  WHERE x.external_restaurant_id = p_external_id AND x.status IN ('proposed', 'verified')
$$;
COMMENT ON FUNCTION app_find_organisations_by_external_record(text) IS
  'Organisations with a proposed or verified link to an external record, for onboarding''s duplicate check (block B34; ids only).';
REVOKE ALL ON FUNCTION app_find_organisations_by_external_record(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_find_organisations_by_external_record(text) TO guestit_app;

-- migrate:down
DROP FUNCTION app_find_organisations_by_external_record(text);
DROP FUNCTION app_admin_external_counts();
DROP FUNCTION app_admin_external_sync();
DROP FUNCTION app_external_links_to_sync();
DROP TABLE revenue_record;
DROP TABLE external_product;
DROP TABLE external_sync_run;
ALTER TABLE location
  DROP CONSTRAINT location_coc_number_check,
  DROP CONSTRAINT location_vat_number_check,
  DROP COLUMN coc_number,
  DROP COLUMN vat_number;
