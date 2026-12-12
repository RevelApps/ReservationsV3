-- FEAT-025: a PAY. sales location per restaurant (registers DR-171 j, DR-174 g;
-- ADR 0020). Under the product owner's PAY. partner (alliance) account every
-- restaurant becomes a sub-merchant with its own sales location, an `SL-…`
-- code. The PAY. adapter creates a location's orders on that sales location
-- when one is set here, else on the platform's default (`PAYNL_SERVICE_ID`).
--
-- The column routes money, so only a Guestit Admin sets it (platform role,
-- `trial.convert`, step-up; `PUT /admin/locations/:l/payment-settings`),
-- version-checked on the shop row and audited; the restaurant reads it in its
-- Webshop card and cannot change it (`giftcard.manage` does not reach it).
-- The code is an identifier, not a secret: authentication stays the
-- platform's partner token from the environment. Not personal data.
--
-- Expand only. Reversible: down drops the column (the locations fall back to
-- the platform's default sales location).

-- migrate:up
ALTER TABLE gift_card_shop ADD COLUMN paynl_service_id text;
ALTER TABLE gift_card_shop ADD CONSTRAINT gift_card_shop_paynl_service_check
  CHECK (paynl_service_id IS NULL OR paynl_service_id ~ '^SL-[0-9]{4}-[0-9]{4}$');
COMMENT ON COLUMN gift_card_shop.paynl_service_id IS
  'FEAT-025 (DR-171 j): the location''s own PAY. sales location (SL-1234-5678), set by a Guestit Admin only; NULL = the platform default (PAYNL_SERVICE_ID).';

-- migrate:down
-- Reason (MIGRATION-STANDARD): the locations' own PAY. sales locations are dropped with the column; their
-- orders then go to the platform's default sales location until a Guestit Admin sets them again.
ALTER TABLE gift_card_shop DROP CONSTRAINT gift_card_shop_paynl_service_check;
ALTER TABLE gift_card_shop DROP COLUMN paynl_service_id;
