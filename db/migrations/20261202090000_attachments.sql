-- migrate:up
-- Block B30 — reservation attachments (FEAT-005, RES-017; decisions B13, T12;
-- register DR-91).
--
-- Expand only; existing rows keep their meaning.
--   reservation_attachment — the metadata of a file attached to a reservation;
--     the bytes are in private object storage under `storage_key` (tenant
--     path: organisation/location/reservation/attachment). A new file is
--     `quarantined` until the malware scan: `clean` makes it downloadable,
--     `infected` never, `failed` (the scanner could not judge it) never.
--     Soft delete (`deleted_at`): hidden and never downloadable at once; the
--     stored object is removed only by the purge job with ATTACHMENT_PURGE=on
--     (DR-91 d), which then sets `purged_at`. The application role cannot
--     delete rows.
-- Backward compatibility: a new table only; the previous application version
-- never reads it. Locking: none on existing tables. Reversible: down drops
-- the table and its functions (the stored objects are not touched).

CREATE TABLE reservation_attachment (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  filename text NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL,
  sha256 text NOT NULL,
  storage_key text NOT NULL,
  scan_status text NOT NULL DEFAULT 'quarantined',
  -- The scanner's finding (a signature name) or failure reason; never file content.
  scan_detail text,
  scanned_at timestamptz,
  uploaded_by uuid,
  created_at timestamptz NOT NULL,
  deleted_at timestamptz,
  deleted_by uuid,
  purged_at timestamptz,
  CONSTRAINT reservation_attachment_pkey PRIMARY KEY (id),
  CONSTRAINT reservation_attachment_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT reservation_attachment_storage_key_key UNIQUE (storage_key),
  CONSTRAINT reservation_attachment_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_attachment_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_attachment_reservation_fkey FOREIGN KEY (location_id, reservation_id)
    REFERENCES reservation (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT reservation_attachment_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT reservation_attachment_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT reservation_attachment_content_type_check
    CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  CONSTRAINT reservation_attachment_size_check CHECK (size_bytes BETWEEN 1 AND 10485760),
  CONSTRAINT reservation_attachment_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT reservation_attachment_filename_check CHECK (length(filename) BETWEEN 1 AND 160),
  CONSTRAINT reservation_attachment_scan_status_check
    CHECK (scan_status IN ('quarantined', 'clean', 'infected', 'failed')),
  CONSTRAINT reservation_attachment_scan_detail_check CHECK (scan_detail IS NULL OR length(scan_detail) <= 200),
  CONSTRAINT reservation_attachment_deleted_check CHECK (deleted_by IS NULL OR deleted_at IS NOT NULL),
  CONSTRAINT reservation_attachment_purged_check CHECK (purged_at IS NULL OR deleted_at IS NOT NULL OR scan_status = 'infected')
);
COMMENT ON TABLE reservation_attachment IS 'A file attached to a reservation (FEAT-005; block B30; DR-91): metadata only, the bytes are in private object storage. Quarantined until a clean scan; soft delete; purged only with ATTACHMENT_PURGE=on. Scope: organisation_id + location_id.';
-- The same bytes are accepted once per reservation (FEAT-005 § 7).
CREATE UNIQUE INDEX reservation_attachment_reservation_sha256_key
  ON reservation_attachment (reservation_id, sha256) WHERE deleted_at IS NULL AND purged_at IS NULL;
CREATE INDEX reservation_attachment_reservation_idx ON reservation_attachment (reservation_id) WHERE deleted_at IS NULL AND purged_at IS NULL;
CREATE INDEX reservation_attachment_location_idx ON reservation_attachment (location_id) WHERE deleted_at IS NULL AND purged_at IS NULL;
CREATE INDEX reservation_attachment_purge_idx ON reservation_attachment (created_at)
  WHERE purged_at IS NULL AND (deleted_at IS NOT NULL OR scan_status = 'infected');
ALTER TABLE reservation_attachment ENABLE ROW LEVEL SECURITY;
CREATE POLICY reservation_attachment_tenant_isolation ON reservation_attachment
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON reservation_attachment FROM guestit_app;

-- The purge job is a platform job (no tenant scope): it lists the objects due,
-- removes them from storage, then marks each row purged. Both functions only
-- touch rows that are deleted or infected and not yet purged.
CREATE FUNCTION app_attachments_due_for_purge(p_limit integer)
RETURNS TABLE (id uuid, storage_key text, scan_status text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT a.id, a.storage_key, a.scan_status
    FROM public.reservation_attachment a
   WHERE a.purged_at IS NULL AND (a.deleted_at IS NOT NULL OR a.scan_status = 'infected')
   ORDER BY a.created_at
   LIMIT least(greatest(p_limit, 0), 1000)
$$;
COMMENT ON FUNCTION app_attachments_due_for_purge(integer) IS
  'Attachments whose stored object is due for removal: soft-deleted or infected, not yet purged (block B30; DR-91 d).';
REVOKE ALL ON FUNCTION app_attachments_due_for_purge(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_attachments_due_for_purge(integer) TO guestit_app;

CREATE FUNCTION app_mark_attachment_purged(p_id uuid, p_now timestamptz)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  UPDATE public.reservation_attachment
     SET purged_at = p_now
   WHERE id = p_id AND purged_at IS NULL AND (deleted_at IS NOT NULL OR scan_status = 'infected');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END
$$;
COMMENT ON FUNCTION app_mark_attachment_purged(uuid, timestamptz) IS
  'Records that the stored object of a deleted or infected attachment was removed (block B30; DR-91 d).';
REVOKE ALL ON FUNCTION app_mark_attachment_purged(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_mark_attachment_purged(uuid, timestamptz) TO guestit_app;

-- migrate:down
DROP FUNCTION IF EXISTS app_mark_attachment_purged(uuid, timestamptz);
DROP FUNCTION IF EXISTS app_attachments_due_for_purge(integer);
DROP TABLE IF EXISTS reservation_attachment;
