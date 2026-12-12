-- FEAT-025: the location's own gift card terms (register DR-174 e). The
-- system generates the terms from what it already holds (validity per
-- product, the withdrawal period for online sales, the e-mail, partial use,
-- where the card is valid, packages booked in advance and for how many
-- guests); the location may add its own text after them, never remove them.
--
-- The text is stored on the per-location shop row (gift_card_shop), the only
-- per-location gift card settings row there is: written with the shop switch
-- by the same version-checked PUT, read by the public shop and the voucher
-- page of the location that sold the card. NULL = no own text. Not personal
-- data.
--
-- Expand only. Reversible: down drops the column (the locations' own texts
-- are lost; the generated terms stay).

-- migrate:up
ALTER TABLE gift_card_shop ADD COLUMN terms_extra text;
ALTER TABLE gift_card_shop ADD CONSTRAINT gift_card_shop_terms_extra_check
  CHECK (terms_extra IS NULL OR char_length(terms_extra) BETWEEN 1 AND 2000);
COMMENT ON COLUMN gift_card_shop.terms_extra IS
  'FEAT-025 (DR-174 e): the location''s own text after the generated gift card terms; NULL = none.';

-- migrate:down
-- Reason (MIGRATION-STANDARD): the locations' own terms texts are dropped with the column.
ALTER TABLE gift_card_shop DROP CONSTRAINT gift_card_shop_terms_extra_check;
ALTER TABLE gift_card_shop DROP COLUMN terms_extra;
