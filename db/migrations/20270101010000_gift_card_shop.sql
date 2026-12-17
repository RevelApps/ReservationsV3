-- FEAT-025 P2: the online shop of gift cards and packages (registers DR-164,
-- DR-171 b; ADR 0020 "Payments adapter", Proposed). Built against a simulated
-- payment provider; no real payment can be taken until ADR 0020 is accepted
-- and the production switch GIFT_CARD_SHOP_LIVE is set.
--
-- 1. gift_card_shop: the per-location shop switch (one row per location,
--    created when staff first save it; no row = off). Its own small table:
--    gift cards have no settings row, and a column on a product would be the
--    wrong level.
-- 2. gift_card_order: a guest's order in the shop. The amount is computed by
--    the server from the product; the product name and kind are kept so the
--    return page can show them. provider_order_id is the provider's checkout
--    id (unique per provider), provider_payment_id the provider's second
--    reference (PAY.'s `orderId`), both looked up when an exchange call comes
--    in. The return page's token is stored as a SHA-256 hash (for the lookup) and
--    sealed under ENCRYPTION_KEY, bound to the order (so a repeated request with
--    the same Idempotency-Key gets the same token back without the token resting
--    in the idempotency store; DR-40). The card
--    exists only once the provider reports the order paid (gift_card_id,
--    unique: one card per order, at most one order per card). No card number,
--    IBAN or provider token is ever stored. Personal data: buyer name and
--    e-mail, recipient name and message (as on gift_card; retention DR-09).
-- 3. gift_card.payment_method gains `online` (a card the shop issued).
-- 4. public_request kinds shop_view, shop_order, shop_status (the public shop)
--    and payment_exchange (the provider's exchange call), each rate limited.
-- 5. app_resolve_gift_card_order(provider, reference): the exchange call's
--    lookup before any tenant context exists (as app_resolve_gift_card_token);
--    ids only. app_gift_card_orders_due(now): the unfinished orders the
--    sweep re-checks; ids only, across organisations (as
--    app_gift_card_locations).
--
-- Expand only. Reversible: down drops the tables and functions; see the
-- reason there for the cards issued online.

-- migrate:up
CREATE TABLE gift_card_shop (
  location_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by uuid,
  CONSTRAINT gift_card_shop_pkey PRIMARY KEY (location_id),
  CONSTRAINT gift_card_shop_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_shop_organisation_fkey
    FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_shop_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT gift_card_shop_version_check CHECK (version >= 1)
);
COMMENT ON TABLE gift_card_shop IS
  'FEAT-025 P2: whether a location sells gift cards and packages in its online shop (no row = off; ADR 0020). Scope: organisation_id, location_id.';
CREATE INDEX gift_card_shop_organisation_idx ON gift_card_shop (organisation_id);
CREATE INDEX gift_card_shop_updated_by_idx ON gift_card_shop (updated_by) WHERE updated_by IS NOT NULL;
ALTER TABLE gift_card_shop ENABLE ROW LEVEL SECURITY;
CREATE POLICY gift_card_shop_tenant_isolation ON gift_card_shop
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE, TRUNCATE ON gift_card_shop FROM guestit_app;

CREATE TABLE gift_card_order (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  product_id uuid NOT NULL,
  kind text NOT NULL,
  product_name text NOT NULL,
  amount_cents integer NOT NULL,
  currency text NOT NULL,
  buyer_name text NOT NULL,
  buyer_email text NOT NULL,
  recipient_name text,
  message text,
  language text NOT NULL,
  provider text NOT NULL,
  provider_order_id text,
  provider_payment_id text,
  status text NOT NULL DEFAULT 'open',
  gift_card_id uuid,
  return_token_hash bytea NOT NULL,
  return_token_sealed text NOT NULL,
  expires_at timestamptz NOT NULL,
  paid_at timestamptz,
  refunded_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT gift_card_order_pkey PRIMARY KEY (id),
  CONSTRAINT gift_card_order_provider_key UNIQUE (provider, provider_order_id),
  CONSTRAINT gift_card_order_card_key UNIQUE (gift_card_id),
  CONSTRAINT gift_card_order_token_key UNIQUE (return_token_hash),
  CONSTRAINT gift_card_order_organisation_fkey
    FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_order_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_order_product_fkey FOREIGN KEY (product_id) REFERENCES gift_card_product (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_order_card_fkey FOREIGN KEY (gift_card_id) REFERENCES gift_card (id) ON DELETE RESTRICT,
  CONSTRAINT gift_card_order_kind_check CHECK (kind IN ('gift_card', 'package')),
  CONSTRAINT gift_card_order_name_check CHECK (char_length(product_name) BETWEEN 1 AND 80),
  CONSTRAINT gift_card_order_amount_check CHECK (amount_cents BETWEEN 1 AND 10000000),
  CONSTRAINT gift_card_order_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT gift_card_order_buyer_check CHECK (char_length(buyer_name) BETWEEN 1 AND 120),
  CONSTRAINT gift_card_order_email_check CHECK (char_length(buyer_email) BETWEEN 3 AND 254),
  CONSTRAINT gift_card_order_recipient_check
    CHECK (recipient_name IS NULL OR char_length(recipient_name) BETWEEN 1 AND 120),
  CONSTRAINT gift_card_order_message_check CHECK (message IS NULL OR char_length(message) BETWEEN 1 AND 500),
  CONSTRAINT gift_card_order_language_check CHECK (language IN ('nl', 'en', 'de', 'fr')),
  CONSTRAINT gift_card_order_provider_check CHECK (provider IN ('simulated', 'paynl')),
  CONSTRAINT gift_card_order_provider_id_check CHECK (
    (provider_order_id IS NULL OR char_length(provider_order_id) BETWEEN 1 AND 100)
    AND (provider_payment_id IS NULL OR char_length(provider_payment_id) BETWEEN 1 AND 100)),
  CONSTRAINT gift_card_order_status_check
    CHECK (status IN ('open', 'paid', 'issued', 'cancelled', 'expired', 'failed', 'refunded')),
  -- A card exists exactly for an issued (or later refunded) order.
  CONSTRAINT gift_card_order_issued_check CHECK ((status IN ('issued', 'refunded')) = (gift_card_id IS NOT NULL)),
  CONSTRAINT gift_card_order_paid_check CHECK (status NOT IN ('paid', 'issued', 'refunded') OR paid_at IS NOT NULL),
  CONSTRAINT gift_card_order_refunded_check CHECK ((status = 'refunded') = (refunded_at IS NOT NULL)),
  CONSTRAINT gift_card_order_token_hash_check CHECK (octet_length(return_token_hash) = 32),
  CONSTRAINT gift_card_order_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT gift_card_order_version_check CHECK (version >= 1)
);
COMMENT ON TABLE gift_card_order IS
  'FEAT-025 P2: an order in the online shop; the card is issued only when the provider reports it paid (ADR 0020, Proposed). Return-page token hashed and sealed; no card or bank data. Scope: organisation_id, location_id.';
CREATE INDEX gift_card_order_location_idx ON gift_card_order (location_id, created_at DESC);
CREATE INDEX gift_card_order_organisation_idx ON gift_card_order (organisation_id);
CREATE INDEX gift_card_order_product_idx ON gift_card_order (product_id);
CREATE INDEX gift_card_order_payment_idx ON gift_card_order (provider, provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;
CREATE INDEX gift_card_order_due_idx ON gift_card_order (created_at) WHERE status IN ('open', 'paid');
ALTER TABLE gift_card_order ENABLE ROW LEVEL SECURITY;
CREATE POLICY gift_card_order_tenant_isolation ON gift_card_order
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE, TRUNCATE ON gift_card_order FROM guestit_app;

ALTER TABLE gift_card DROP CONSTRAINT gift_card_payment_check;
ALTER TABLE gift_card ADD CONSTRAINT gift_card_payment_check
  CHECK (payment_method IN ('till', 'card', 'cash', 'invoice', 'other', 'online'));

ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view', 'gift_card_check', 'gift_card_miss',
                    'shop_view', 'shop_order', 'shop_status', 'payment_exchange'));

CREATE FUNCTION app_resolve_gift_card_order(p_provider text, p_reference text)
RETURNS TABLE (organisation_id uuid, location_id uuid, order_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT o.organisation_id, o.location_id, o.id
  FROM public.gift_card_order o
  WHERE o.provider = p_provider
    AND (o.provider_order_id = p_reference OR o.provider_payment_id = p_reference)
  LIMIT 1
$$;
COMMENT ON FUNCTION app_resolve_gift_card_order(text, text) IS
  'FEAT-025 P2: the payment exchange call''s lookup of an order by the provider''s reference; ids only.';
REVOKE ALL ON FUNCTION app_resolve_gift_card_order(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_gift_card_order(text, text) TO guestit_app;

CREATE FUNCTION app_gift_card_orders_due(p_now timestamptz)
RETURNS TABLE (organisation_id uuid, location_id uuid, order_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT o.organisation_id, o.location_id, o.id
  FROM public.gift_card_order o
  WHERE o.status IN ('open', 'paid')
    AND o.gift_card_id IS NULL
    AND o.created_at <= p_now - interval '2 minutes'
  ORDER BY o.created_at
  LIMIT 500
$$;
COMMENT ON FUNCTION app_gift_card_orders_due(timestamptz) IS
  'FEAT-025 P2: unfinished shop orders older than two minutes, for the order sweep; ids only, at most 500 per run.';
REVOKE ALL ON FUNCTION app_gift_card_orders_due(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_gift_card_orders_due(timestamptz) TO guestit_app;

-- migrate:down
DROP FUNCTION app_gift_card_orders_due(timestamptz);
DROP FUNCTION app_resolve_gift_card_order(text, text);
DELETE FROM public_request WHERE kind IN ('shop_view', 'shop_order', 'shop_status', 'payment_exchange');
ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view', 'gift_card_check', 'gift_card_miss'));
DROP TABLE gift_card_order;
-- Reason (MIGRATION-STANDARD): the old check has no `online`; a card the shop issued keeps its value and
-- ledger and is relabelled `other` (the order rows that said "online" are dropped with their table).
UPDATE gift_card SET payment_method = 'other' WHERE payment_method = 'online';
ALTER TABLE gift_card DROP CONSTRAINT gift_card_payment_check;
ALTER TABLE gift_card ADD CONSTRAINT gift_card_payment_check
  CHECK (payment_method IN ('till', 'card', 'cash', 'invoice', 'other'));
DROP TABLE gift_card_shop;
