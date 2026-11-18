-- migrate:up
-- Block B31 — invoice details on a reservation and the paperclip (FEAT-006,
-- FEAT-004; RES-018, RES-016; decision B13; register DR-93).
--
-- Expand only; existing rows keep their meaning and get no invoice details
-- (FEAT-006 C12: no backfill).
--   reservation_invoice_details — the optional seven fields of one
--     reservation (1:0..1). A reservation without any value has no row; the
--     row is removed when all seven are cleared. Saved in the reservation's
--     transaction and sharing its version. Recording only: no invoice is ever
--     generated or sent (DR-11).
--   guest.invoice_details — the copy *Save to guest profile* makes, one per
--     organisation (the guest is organisation-wide; FEAT-006 P4, O2; DR-93).
-- The paperclip (FEAT-004) has no storage of its own.

CREATE TABLE reservation_invoice_details (
  reservation_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  name text,
  address text,
  email text,
  attn text,
  vat_number text,
  kvk_number text,
  description text,
  updated_by uuid,
  updated_at timestamptz NOT NULL,
  CONSTRAINT reservation_invoice_details_pkey PRIMARY KEY (reservation_id),
  CONSTRAINT reservation_invoice_details_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_invoice_details_location_fkey FOREIGN KEY (location_id)
    REFERENCES location (id) ON DELETE RESTRICT,
  -- The row belongs to a reservation of the same location (composite key).
  CONSTRAINT reservation_invoice_details_reservation_fkey FOREIGN KEY (location_id, reservation_id)
    REFERENCES reservation (location_id, id) ON DELETE CASCADE,
  CONSTRAINT reservation_invoice_details_updated_by_fkey FOREIGN KEY (updated_by)
    REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT reservation_invoice_details_name_check CHECK (name IS NULL OR length(name) BETWEEN 1 AND 200),
  CONSTRAINT reservation_invoice_details_address_check CHECK (address IS NULL OR length(address) BETWEEN 1 AND 500),
  CONSTRAINT reservation_invoice_details_email_check CHECK (email IS NULL OR length(email) BETWEEN 3 AND 254),
  CONSTRAINT reservation_invoice_details_attn_check CHECK (attn IS NULL OR length(attn) BETWEEN 1 AND 200),
  CONSTRAINT reservation_invoice_details_vat_check CHECK (vat_number IS NULL OR length(vat_number) BETWEEN 1 AND 40),
  CONSTRAINT reservation_invoice_details_kvk_check CHECK (kvk_number IS NULL OR length(kvk_number) BETWEEN 1 AND 40),
  CONSTRAINT reservation_invoice_details_description_check
    CHECK (description IS NULL OR length(description) BETWEEN 1 AND 1000),
  -- A row without any value is no invoice details: it is deleted instead (FEAT-006 § 7).
  CONSTRAINT reservation_invoice_details_not_empty_check
    CHECK (num_nonnulls(name, address, email, attn, vat_number, kvk_number, description) > 0)
);
COMMENT ON TABLE reservation_invoice_details IS 'The optional invoice details of one reservation (FEAT-006; block B31): seven fields, recording only, never sent or generated. PII: deleted with the reservation''s anonymisation. Scope: organisation_id + location_id.';
CREATE INDEX reservation_invoice_details_location_idx ON reservation_invoice_details (location_id);
ALTER TABLE reservation_invoice_details ENABLE ROW LEVEL SECURITY;
CREATE POLICY reservation_invoice_details_tenant_isolation ON reservation_invoice_details
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

ALTER TABLE guest ADD COLUMN invoice_details jsonb;
ALTER TABLE guest ADD CONSTRAINT guest_invoice_details_check
  CHECK (invoice_details IS NULL OR jsonb_typeof(invoice_details) = 'object');
COMMENT ON COLUMN guest.invoice_details IS 'Invoice details saved on the profile with *Save to guest profile* (FEAT-006 P4; block B31; DR-93): the seven fields, organisation-wide; removed on anonymisation.';

-- migrate:down
ALTER TABLE guest DROP CONSTRAINT IF EXISTS guest_invoice_details_check;
ALTER TABLE guest DROP COLUMN IF EXISTS invoice_details;
DROP TABLE IF EXISTS reservation_invoice_details;
