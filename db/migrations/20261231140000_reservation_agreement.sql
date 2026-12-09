-- migrate:up
-- FEAT-024 P5 part 3 (register DR-161 o): "Agreements and benefits" in the
-- reservation editor (prototype `voordelenSectie`): a discount, a free product
-- or another agreement staff make with the guest of one reservation. Beside
-- the frozen Booking Experience agreement (reservation_experience), which is
-- unchanged. Nothing is charged or sent to a POS (integrations are inbound
-- only): staff register the use here. The product is a group plus an optional
-- free-text name, because the system holds no POS catalogue.
-- Removal sets removed_at (only while unused); rows are never deleted except
-- with their reservation. The text and conditions are free text: guest
-- retention clears them with the reservation note.

CREATE TABLE reservation_agreement (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  kind text NOT NULL,
  product_group text,
  product_name text,
  quantity smallint,
  per text,
  discount_kind text,
  discount_value numeric(8, 2),
  discount_group text,
  text text,
  conditions text,
  used_quantity smallint NOT NULL DEFAULT 0,
  used_at timestamptz,
  used_by_user_id uuid,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL,
  removed_at timestamptz,
  removed_by_user_id uuid,
  redacted_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT reservation_agreement_pkey PRIMARY KEY (id),
  CONSTRAINT reservation_agreement_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT reservation_agreement_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_agreement_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_agreement_reservation_fkey FOREIGN KEY (location_id, reservation_id)
    REFERENCES reservation (location_id, id) ON DELETE CASCADE,
  CONSTRAINT reservation_agreement_used_by_fkey FOREIGN KEY (used_by_user_id) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT reservation_agreement_created_by_fkey FOREIGN KEY (created_by_user_id) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT reservation_agreement_removed_by_fkey FOREIGN KEY (removed_by_user_id) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT reservation_agreement_kind_check CHECK (kind IN ('product', 'discount', 'other')),
  CONSTRAINT reservation_agreement_group_check CHECK (product_group IS NULL OR product_group IN
    ('welcome', 'soft_drinks', 'beer', 'wine', 'coffee', 'starters', 'mains', 'desserts')),
  CONSTRAINT reservation_agreement_discount_group_check CHECK (discount_group IS NULL OR discount_group IN
    ('welcome', 'soft_drinks', 'beer', 'wine', 'coffee', 'starters', 'mains', 'desserts')),
  CONSTRAINT reservation_agreement_product_check CHECK (kind <> 'product' OR (
    product_group IS NOT NULL AND quantity BETWEEN 1 AND 20 AND per IN ('person', 'reservation'))),
  CONSTRAINT reservation_agreement_discount_check CHECK (kind <> 'discount' OR (
    discount_kind IN ('pct_bill', 'eur_bill', 'pct_group') AND discount_value > 0
    AND (discount_kind = 'eur_bill' AND discount_value <= 500 OR discount_kind <> 'eur_bill' AND discount_value <= 100)
    AND ((discount_kind = 'pct_group') = (discount_group IS NOT NULL)))),
  CONSTRAINT reservation_agreement_other_check CHECK (kind <> 'other' OR text IS NOT NULL OR redacted_at IS NOT NULL),
  CONSTRAINT reservation_agreement_product_name_check CHECK (product_name IS NULL OR
    (product_name = btrim(product_name) AND length(product_name) BETWEEN 1 AND 80)),
  CONSTRAINT reservation_agreement_text_check CHECK (text IS NULL OR (text = btrim(text) AND length(text) BETWEEN 1 AND 80)),
  CONSTRAINT reservation_agreement_conditions_check CHECK (conditions IS NULL OR
    (conditions = btrim(conditions) AND length(conditions) BETWEEN 1 AND 160)),
  CONSTRAINT reservation_agreement_used_check CHECK (used_quantity >= 0 AND (used_quantity = 0) = (used_at IS NULL)),
  CONSTRAINT reservation_agreement_removed_check CHECK (removed_at IS NULL OR used_quantity = 0)
);
COMMENT ON TABLE reservation_agreement IS 'FEAT-024 P5 (DR-161 o): agreements and benefits staff make for one reservation (discount, free product, other). Use registered by staff; nothing charged or sent to a POS. removed_at = removed while unused; never deleted except with the reservation. text/conditions are free text, cleared by guest retention (redacted_at). Scope: organisation_id + location_id.';
CREATE INDEX reservation_agreement_reservation_idx ON reservation_agreement (location_id, reservation_id);
ALTER TABLE reservation_agreement ENABLE ROW LEVEL SECURITY;
CREATE POLICY reservation_agreement_tenant_isolation ON reservation_agreement
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
-- Never deleted by the application; only use, removal and redaction change a row.
REVOKE DELETE ON reservation_agreement FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS reservation_agreement;
