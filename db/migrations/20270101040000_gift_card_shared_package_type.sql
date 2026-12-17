-- FEAT-025: a location's own reservation type for a shared (HQ) package
-- (register DR-174 h). Reservation types belong to one location, so a shared
-- package carries none (DR-171 d, GIFT_CARD_SHARED_NO_TYPE). Head office may
-- now allow each location to link ONE of its own types to a shared package,
-- so a guest booking with the package code sees that type's times there.
--
-- 1. gift_card_product.locations_may_link_type: head office's switch on a
--    shared package ("locations may link their own reservation type"), off by
--    default. A CHECK keeps it false for a location's own product and for a
--    gift card: it means something only on a shared package. Turning it off
--    keeps the locations' links; they stop applying until it is on again.
-- 2. gift_card_product_location_type: per location, the type it linked to a
--    shared package. One row per (product, location), made at the location's
--    first save; reservation_type_id NULL = no type (a normal table), which is
--    how a link is removed — the application has no DELETE grant. The type
--    must be the row's own location's: a composite foreign key onto
--    reservation_type (location_id, id). A type that is deleted (only possible
--    while unused, FEAT-003) clears the link, never blocks. That the product is
--    a shared package of the same organisation is checked by the service (the
--    API answers 404 otherwise) and by the integration test. Versioned.
--    Location-scoped row-level security, like the other gift card tables.
--
-- Expand only. Reversible: down drops the table and the column (the links and
-- head office's switches are lost; shared packages then book a normal table
-- again, as before this migration).

-- migrate:up
ALTER TABLE gift_card_product
  ADD COLUMN locations_may_link_type boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT gift_card_product_link_type_check
    CHECK (NOT locations_may_link_type OR (kind = 'package' AND location_id IS NULL));
COMMENT ON COLUMN gift_card_product.locations_may_link_type IS
  'FEAT-025 (DR-174 h): a shared package whose locations may each link one of their own reservation types (default off).';

CREATE TABLE gift_card_product_location_type (
  organisation_id uuid NOT NULL,
  product_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_type_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by uuid,
  CONSTRAINT gift_card_product_location_type_pkey PRIMARY KEY (product_id, location_id),
  CONSTRAINT gift_card_product_location_type_organisation_fkey
    FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_product_location_type_product_fkey
    FOREIGN KEY (product_id) REFERENCES gift_card_product (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_product_location_type_location_fkey
    FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_product_location_type_type_fkey
    FOREIGN KEY (location_id, reservation_type_id) REFERENCES reservation_type (location_id, id)
    ON DELETE SET NULL (reservation_type_id),
  CONSTRAINT gift_card_product_location_type_updated_by_fkey
    FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT gift_card_product_location_type_version_check CHECK (version >= 1)
);
COMMENT ON TABLE gift_card_product_location_type IS
  'FEAT-025 (DR-174 h): the reservation type a location linked to a shared package; applies only while the product allows it. NULL type = a normal table. Scope: organisation_id, location_id.';
CREATE INDEX gift_card_product_location_type_location_idx ON gift_card_product_location_type (location_id);
CREATE INDEX gift_card_product_location_type_organisation_idx ON gift_card_product_location_type (organisation_id);
CREATE INDEX gift_card_product_location_type_type_idx ON gift_card_product_location_type (location_id, reservation_type_id)
  WHERE reservation_type_id IS NOT NULL;
CREATE INDEX gift_card_product_location_type_updated_by_idx ON gift_card_product_location_type (updated_by)
  WHERE updated_by IS NOT NULL;
ALTER TABLE gift_card_product_location_type ENABLE ROW LEVEL SECURITY;
CREATE POLICY gift_card_product_location_type_tenant_isolation ON gift_card_product_location_type
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE, TRUNCATE ON gift_card_product_location_type FROM guestit_app;

-- migrate:down
-- Reason (MIGRATION-STANDARD): the locations' links and head office's switches are dropped with the table and
-- the column; shared packages then book a normal table everywhere, as they did before (DR-171 d).
DROP TABLE gift_card_product_location_type;
ALTER TABLE gift_card_product DROP CONSTRAINT gift_card_product_link_type_check;
ALTER TABLE gift_card_product DROP COLUMN locations_may_link_type;
