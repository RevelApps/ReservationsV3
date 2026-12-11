-- FEAT-025 P1 (register DR-164): gift cards and packages, sold at the counter.
--
-- 1. Five permissions: giftcard.read, giftcard.sell, giftcard.redeem,
--    giftcard.adjust (extend, cancel, correct) and giftcard.manage (products).
-- 2. gift_card_product: what a location sells — a gift card (fixed amounts
--    and/or a free amount between a minimum and a maximum) or a package (a
--    fixed price for a number of guests, with what it includes). The validity
--    in months is required and chosen by the location (DR-164: no preset).
--    Products are archived, never deleted. A shared product (organisation-
--    wide, made by HQ) has no location; its cards are valid in every location
--    of the organisation, so the policies show a shared card everywhere there.
-- 3. gift_card: one issued voucher with a frozen snapshot of its product.
--    The code is a bearer secret. It is looked up by its keyed HMAC
--    (GIFT_CARD_CODE_SECRET) and kept encrypted (code_sealed: AES-256-GCM under
--    ENCRYPTION_KEY, bound to the card id) only so the voucher can be e-mailed
--    and printed again (DR-168); never in clear, never logged. The public link
--    has its own random token, stored as a hash. Money is never taken through Guestit in P1 (decision
--    B19): payment_method only records how the restaurant was paid.
-- 4. gift_card_entry: the ledger. Append-only: no UPDATE or DELETE grant, and a
--    trigger refuses both for every role; the balance is the balance_after of the entry with the highest seq (1, 2, 3 … per card, written under a row lock on the card) and can
--    never be negative (check). A correction is a new entry.
--
-- Amounts are integer cents. Personal data: buyer and recipient name, buyer
-- e-mail and the message (retention follows the guest rules, DR-09).
-- Reversible: down drops the tables and the permissions.

-- migrate:up
INSERT INTO permission (key, description) VALUES
  ('giftcard.read', 'See sold gift cards and packages, their balance and history'),
  ('giftcard.sell', 'Sell a gift card or package at the counter'),
  ('giftcard.redeem', 'Redeem a gift card or package, and reverse a redemption the same day'),
  ('giftcard.adjust', 'Extend, cancel or correct a sold gift card or package'),
  ('giftcard.manage', 'Set up the gift cards and packages a location sells');

INSERT INTO role_permission (role_id, permission_key, with_reason)
SELECT r.id, p.key, false
FROM role r
JOIN (VALUES
  ('giftcard.read', ARRAY['floor_staff', 'host', 'reservation_manager', 'location_manager', 'organisation_admin',
                          'read_only', 'support', 'platform_admin']),
  ('giftcard.sell', ARRAY['host', 'reservation_manager', 'location_manager', 'organisation_admin']),
  ('giftcard.redeem', ARRAY['floor_staff', 'host', 'reservation_manager', 'location_manager', 'organisation_admin']),
  ('giftcard.adjust', ARRAY['location_manager', 'organisation_admin']),
  ('giftcard.manage', ARRAY['location_manager', 'organisation_admin'])
) AS p(key, roles) ON r.key = ANY (p.roles)
WHERE r.organisation_id IS NULL;

CREATE TABLE gift_card_product (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid,
  kind text NOT NULL,
  name text NOT NULL,
  description text,
  currency text NOT NULL DEFAULT 'EUR',
  amounts_cents integer[] NOT NULL DEFAULT '{}',
  custom_min_cents integer,
  custom_max_cents integer,
  price_cents integer,
  guests smallint,
  includes text,
  validity_months smallint NOT NULL,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gift_card_product_pkey PRIMARY KEY (id),
  CONSTRAINT gift_card_product_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_product_created_by_fkey FOREIGN KEY (created_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT gift_card_product_kind_check CHECK (kind IN ('gift_card', 'package')),
  CONSTRAINT gift_card_product_name_check CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT gift_card_product_description_check CHECK (description IS NULL OR char_length(description) <= 500),
  CONSTRAINT gift_card_product_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT gift_card_product_amounts_check CHECK (
    cardinality(amounts_cents) <= 8 AND 0 < ALL (amounts_cents) AND 10000000 >= ALL (amounts_cents)),
  CONSTRAINT gift_card_product_custom_check CHECK (
    (custom_min_cents IS NULL AND custom_max_cents IS NULL)
    OR (custom_min_cents > 0 AND custom_max_cents >= custom_min_cents AND custom_max_cents <= 10000000)),
  CONSTRAINT gift_card_product_includes_check CHECK (includes IS NULL OR char_length(includes) <= 500),
  CONSTRAINT gift_card_product_validity_check CHECK (validity_months BETWEEN 1 AND 120),
  -- A gift card has amounts (fixed or free) and no package fields; a package has a price and guests.
  CONSTRAINT gift_card_product_shape_check CHECK (
    (kind = 'gift_card' AND price_cents IS NULL AND guests IS NULL AND includes IS NULL
       AND (cardinality(amounts_cents) > 0 OR custom_min_cents IS NOT NULL))
    OR (kind = 'package' AND price_cents BETWEEN 1 AND 10000000 AND guests BETWEEN 1 AND 50
       AND cardinality(amounts_cents) = 0 AND custom_min_cents IS NULL)),
  CONSTRAINT gift_card_product_version_check CHECK (version >= 1)
);
COMMENT ON TABLE gift_card_product IS
  'FEAT-025: a gift card or package a location sells, or the whole organisation when location_id is null (DR-164). Archived, never deleted. Scope: organisation_id, location_id.';
CREATE INDEX gift_card_product_location_idx ON gift_card_product (location_id, position) WHERE archived_at IS NULL;
CREATE INDEX gift_card_product_organisation_idx ON gift_card_product (organisation_id);
CREATE INDEX gift_card_product_created_by_idx ON gift_card_product (created_by) WHERE created_by IS NOT NULL;
ALTER TABLE gift_card_product ENABLE ROW LEVEL SECURITY;
-- A location sees its own products and the shared ones; only HQ (no location in scope) writes shared ones.
CREATE POLICY gift_card_product_tenant_isolation ON gift_card_product
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON gift_card_product FROM guestit_app;

CREATE TABLE gift_card (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  product_id uuid NOT NULL,
  kind text NOT NULL,
  product_name text NOT NULL,
  package_guests smallint,
  package_includes text,
  currency text NOT NULL,
  initial_cents integer NOT NULL,
  shared boolean NOT NULL DEFAULT false,
  code_hmac bytea NOT NULL,
  code_last4 text NOT NULL,
  code_sealed text NOT NULL,
  public_token_hash bytea NOT NULL,
  public_token_sealed text NOT NULL,
  language text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  issued_on date NOT NULL,
  expires_on date NOT NULL,
  buyer_name text NOT NULL,
  buyer_email text,
  recipient_name text,
  message text,
  payment_method text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL,
  created_by uuid,
  updated_at timestamptz NOT NULL,
  CONSTRAINT gift_card_pkey PRIMARY KEY (id),
  CONSTRAINT gift_card_code_key UNIQUE (code_hmac),
  CONSTRAINT gift_card_token_key UNIQUE (public_token_hash),
  CONSTRAINT gift_card_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_product_fkey FOREIGN KEY (product_id) REFERENCES gift_card_product (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_created_by_fkey FOREIGN KEY (created_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT gift_card_kind_check CHECK (kind IN ('gift_card', 'package')),
  CONSTRAINT gift_card_package_check CHECK ((kind = 'package') = (package_guests IS NOT NULL)),
  CONSTRAINT gift_card_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT gift_card_initial_check CHECK (initial_cents BETWEEN 1 AND 10000000),
  CONSTRAINT gift_card_code_hmac_check CHECK (octet_length(code_hmac) = 32),
  CONSTRAINT gift_card_token_hash_check CHECK (octet_length(public_token_hash) = 32),
  CONSTRAINT gift_card_last4_check CHECK (code_last4 ~ '^[A-Z2-9]{4}$'),
  CONSTRAINT gift_card_sealed_check CHECK (code_sealed ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  CONSTRAINT gift_card_token_sealed_check CHECK (public_token_sealed ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  CONSTRAINT gift_card_language_check CHECK (language IN ('nl', 'en', 'de', 'fr')),
  CONSTRAINT gift_card_status_check CHECK (status IN ('active', 'used', 'expired', 'cancelled')),
  CONSTRAINT gift_card_dates_check CHECK (expires_on > issued_on),
  CONSTRAINT gift_card_buyer_check CHECK (char_length(buyer_name) BETWEEN 1 AND 120),
  CONSTRAINT gift_card_email_check CHECK (buyer_email IS NULL OR char_length(buyer_email) BETWEEN 3 AND 254),
  CONSTRAINT gift_card_recipient_check CHECK (recipient_name IS NULL OR char_length(recipient_name) BETWEEN 1 AND 120),
  CONSTRAINT gift_card_message_check CHECK (message IS NULL OR char_length(message) BETWEEN 1 AND 500),
  CONSTRAINT gift_card_payment_check CHECK (payment_method IN ('till', 'card', 'cash', 'invoice', 'other')),
  CONSTRAINT gift_card_version_check CHECK (version >= 1)
);
COMMENT ON TABLE gift_card IS
  'FEAT-025: a sold gift card or package with a frozen product snapshot; code as HMAC for lookup and sealed (AES-256-GCM) for the voucher only, link token as a hash for lookup and sealed for the voucher (DR-168); language = the voucher''s language; location_id is where it was sold, shared cards are valid in the whole organisation (DR-164). Scope: organisation_id, location_id.';
CREATE INDEX gift_card_location_idx ON gift_card (location_id, created_at DESC);
CREATE INDEX gift_card_organisation_idx ON gift_card (organisation_id);
CREATE INDEX gift_card_product_idx ON gift_card (product_id);
CREATE INDEX gift_card_created_by_idx ON gift_card (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX gift_card_expiry_idx ON gift_card (expires_on) WHERE status = 'active';
ALTER TABLE gift_card ENABLE ROW LEVEL SECURITY;
CREATE POLICY gift_card_tenant_isolation ON gift_card
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR shared OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR shared OR location_id = app_current_location_id()));
REVOKE DELETE ON gift_card FROM guestit_app;

CREATE TABLE gift_card_entry (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  gift_card_id uuid NOT NULL,
  seq integer NOT NULL,
  kind text NOT NULL,
  amount_cents integer NOT NULL,
  balance_after_cents integer NOT NULL,
  business_date date NOT NULL,
  reservation_id uuid,
  reverses_entry_id uuid,
  reason text,
  expires_on date,
  actor_user_id uuid,
  occurred_at timestamptz NOT NULL,
  CONSTRAINT gift_card_entry_pkey PRIMARY KEY (id),
  CONSTRAINT gift_card_entry_seq_key UNIQUE (gift_card_id, seq),
  CONSTRAINT gift_card_entry_reverses_key UNIQUE (reverses_entry_id),
  CONSTRAINT gift_card_entry_card_fkey FOREIGN KEY (gift_card_id) REFERENCES gift_card (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_entry_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_entry_reservation_fkey FOREIGN KEY (reservation_id) REFERENCES reservation (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_entry_reverses_fkey FOREIGN KEY (reverses_entry_id) REFERENCES gift_card_entry (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_entry_actor_fkey FOREIGN KEY (actor_user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_entry_kind_check CHECK (kind IN ('issue', 'redeem', 'reverse', 'extend', 'expire', 'cancel')),
  CONSTRAINT gift_card_entry_seq_check CHECK (seq >= 1),
  CONSTRAINT gift_card_entry_balance_check CHECK (balance_after_cents >= 0),
  -- The sign of each kind: issue and reverse add; redeem, expire and cancel take; extend gives back
  -- what an expiry took (0 for a card still valid) and carries the new date.
  CONSTRAINT gift_card_entry_amount_check CHECK (
    (kind IN ('issue', 'reverse') AND amount_cents > 0)
    OR (kind IN ('redeem', 'expire', 'cancel') AND amount_cents <= 0 AND (kind <> 'redeem' OR amount_cents < 0))
    OR (kind = 'extend' AND amount_cents >= 0 AND expires_on IS NOT NULL)),
  CONSTRAINT gift_card_entry_reverse_check CHECK ((kind = 'reverse') = (reverses_entry_id IS NOT NULL)),
  CONSTRAINT gift_card_entry_reason_check CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 300)
);
COMMENT ON TABLE gift_card_entry IS
  'FEAT-025: the ledger of a gift card; append-only for the application, balance never below zero (DR-164). Scope: organisation_id, location_id.';
CREATE INDEX gift_card_entry_organisation_idx ON gift_card_entry (organisation_id);
CREATE INDEX gift_card_entry_location_idx ON gift_card_entry (location_id, business_date);
CREATE INDEX gift_card_entry_reservation_idx ON gift_card_entry (reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX gift_card_entry_actor_idx ON gift_card_entry (actor_user_id) WHERE actor_user_id IS NOT NULL;
ALTER TABLE gift_card_entry ENABLE ROW LEVEL SECURITY;
-- The ledger of a shared card is read in full wherever the card is valid (its balance spans locations).
CREATE POLICY gift_card_entry_tenant_isolation ON gift_card_entry
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()
              OR EXISTS (SELECT 1 FROM gift_card c WHERE c.id = gift_card_id AND c.shared)))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE UPDATE, DELETE, TRUNCATE ON gift_card_entry FROM guestit_app;

CREATE FUNCTION app_refuse_gift_card_entry_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'gift_card_entry is append-only: write a new entry instead'
    USING ERRCODE = 'restrict_violation';
END;
$$;
CREATE TRIGGER gift_card_entry_append_only BEFORE UPDATE OR DELETE ON gift_card_entry
  FOR EACH ROW EXECUTE FUNCTION app_refuse_gift_card_entry_change();

-- migrate:down
DROP TABLE gift_card_entry;
DROP FUNCTION app_refuse_gift_card_entry_change();
DROP TABLE gift_card;
DROP TABLE gift_card_product;
DELETE FROM role_permission WHERE permission_key LIKE 'giftcard.%';
DELETE FROM permission WHERE key LIKE 'giftcard.%';
