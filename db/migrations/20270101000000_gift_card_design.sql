-- FEAT-025 P1: the voucher design of a product (FEATURE-PROMPT § 3.1 "design
-- (image, colour, message field on/off)"; register DR-171 e).
--
-- gift_card_product gains three columns:
-- 1. design_colour: the card colour of the voucher page, e-mail and PDF
--    (#RRGGBB); NULL follows the location's widget accent.
-- 2. design_image_id: an image from the location's widget images (FEAT-021,
--    scanned before use; DR-146). Only a location's own product can have one:
--    HQ has no image store, so a shared product (location_id NULL) has none.
--    That the image belongs to the product's own location is checked by the
--    API (and by row-level security on widget_asset); widget images are never
--    deleted by the application, the foreign key clears the column if one is.
-- 3. message_enabled: whether a sale may carry a personal message (default on,
--    so every existing product keeps today's behaviour).
--
-- Expand only: nullable or defaulted columns, no rewrite of existing rows.
-- Reversible: down drops the three columns (the chosen designs are lost).

-- migrate:up
ALTER TABLE gift_card_product
  ADD COLUMN design_colour text,
  ADD COLUMN design_image_id uuid,
  ADD COLUMN message_enabled boolean NOT NULL DEFAULT true,
  ADD CONSTRAINT gift_card_product_design_colour_check
    CHECK (design_colour IS NULL OR design_colour ~ '^#[0-9A-Fa-f]{6}$'),
  ADD CONSTRAINT gift_card_product_design_image_fkey
    FOREIGN KEY (design_image_id) REFERENCES widget_asset (id) ON DELETE SET NULL,
  ADD CONSTRAINT gift_card_product_design_image_check
    CHECK (design_image_id IS NULL OR location_id IS NOT NULL);
CREATE INDEX gift_card_product_design_image_idx ON gift_card_product (design_image_id)
  WHERE design_image_id IS NOT NULL;
COMMENT ON COLUMN gift_card_product.design_colour IS
  'FEAT-025: the voucher card colour (#RRGGBB); null = the location''s widget accent (DR-171 e).';
COMMENT ON COLUMN gift_card_product.design_image_id IS
  'FEAT-025: a widget image of the product''s own location shown on the voucher; never on a shared product (DR-171 e).';
COMMENT ON COLUMN gift_card_product.message_enabled IS
  'FEAT-025: whether a sale of this product may carry a personal message (default on).';

-- migrate:down
DROP INDEX gift_card_product_design_image_idx;
ALTER TABLE gift_card_product
  DROP CONSTRAINT gift_card_product_design_image_check,
  DROP CONSTRAINT gift_card_product_design_image_fkey,
  DROP CONSTRAINT gift_card_product_design_colour_check,
  DROP COLUMN message_enabled,
  DROP COLUMN design_image_id,
  DROP COLUMN design_colour;
