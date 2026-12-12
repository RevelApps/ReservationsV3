-- FEAT-026 P3, part B (registers DR-177): CM.com's status reports and replies
-- arrive at a public route protected by a secret path token, an optional IP
-- allowlist and the public rate limit. The rate limit counts in
-- public_request, whose kinds are fixed by a check: `cm_webhook` is added.
-- Nothing else changes: the events are recorded in delivery_event (provider
-- `cm`) by the existing webhook path.

-- migrate:up
ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view', 'gift_card_check', 'gift_card_miss',
                    'shop_view', 'shop_order', 'shop_status', 'payment_exchange',
                    'unsubscribe_view', 'unsubscribe', 'campaign_click', 'campaign_image', 'cm_webhook'));

-- migrate:down
-- Reason (MIGRATION-STANDARD): the old check has no `cm_webhook`; its rows are rate-limit evidence of at most
-- ten minutes and are removed so the old check can be restored.
DELETE FROM public_request WHERE kind = 'cm_webhook';
ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view', 'gift_card_check', 'gift_card_miss',
                    'shop_view', 'shop_order', 'shop_status', 'payment_exchange',
                    'unsubscribe_view', 'unsubscribe', 'campaign_click', 'campaign_image'));
