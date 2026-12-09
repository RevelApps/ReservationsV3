-- FEAT-024 P12 (prototype v48 `msgEditor`, the Archive button; register
-- DR-161 aj): staff can archive a guest conversation in Messages. The
-- messages stay; the conversation leaves the list until the guest writes
-- again (a message after archived_at brings it back). One row per
-- conversation (location and guest), replaced on every archive.
--
-- Reversible: down drops the table; the messages themselves are untouched.

-- migrate:up
CREATE TABLE conversation_archive (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  guest_id uuid NOT NULL,
  archived_at timestamptz NOT NULL,
  archived_by uuid,
  CONSTRAINT conversation_archive_pkey PRIMARY KEY (location_id, guest_id),
  CONSTRAINT conversation_archive_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT conversation_archive_guest_fkey FOREIGN KEY (guest_id) REFERENCES guest (id) ON DELETE CASCADE,
  CONSTRAINT conversation_archive_by_fkey FOREIGN KEY (archived_by) REFERENCES user_ (id) ON DELETE SET NULL
);
COMMENT ON TABLE conversation_archive IS
  'FEAT-024 P12: a guest conversation archived in Messages until the guest writes again (DR-161 aj). Scope: organisation_id, location_id.';
CREATE INDEX conversation_archive_guest_idx ON conversation_archive (guest_id);
CREATE INDEX conversation_archive_by_idx ON conversation_archive (archived_by) WHERE archived_by IS NOT NULL;
CREATE INDEX conversation_archive_organisation_idx ON conversation_archive (organisation_id);
ALTER TABLE conversation_archive ENABLE ROW LEVEL SECURITY;
CREATE POLICY conversation_archive_tenant_isolation ON conversation_archive
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON conversation_archive FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS conversation_archive;
