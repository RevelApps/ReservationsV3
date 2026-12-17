-- FEAT-026 P2 (registers DR-165, DR-166, DR-176): SMS campaigns.
--
-- 1. marketing_campaign: the channel may be `sms`; an SMS campaign keeps its
--    sender name (alphanumeric, 1-11 characters; null = Guestit's shared
--    reply-capable number, so STOP works) and its text per language, and,
--    once scheduled, the estimated segments it needs (the budget check).
-- 2. marketing_recipient: a guest can be left out because the location's
--    monthly SMS budget was used up (`budget`).
-- 3. marketing_location_settings: one row per location with the monthly SMS
--    budget in cents (no row = 0: no SMS campaigns until a budget is set).
-- 4. marketing_settings: an optional price per segment for the organisation
--    (thousandths of a euro), set by Guestit; null = the configured default.
-- 5. sms_usage_ledger: a category (`service` or `marketing`), one row per
--    location, month and category, so marketing SMS are billed apart; the
--    console's monthly report gains the marketing share.
-- 6. user_.mobile_phone: a staff member's own mobile number, the only number
--    an SMS test goes to (DR-176).
--
-- Personal data: user_.mobile_phone (the staff member's own number). Reversible;
-- see the reasons in the down section.

-- migrate:up
ALTER TABLE marketing_campaign ADD COLUMN sms_sender text;
ALTER TABLE marketing_campaign ADD COLUMN sms_content jsonb;
ALTER TABLE marketing_campaign ADD COLUMN sms_estimate_segments integer;
ALTER TABLE marketing_campaign DROP CONSTRAINT marketing_campaign_channel_check;
ALTER TABLE marketing_campaign ADD CONSTRAINT marketing_campaign_channel_check CHECK (channel IN ('email', 'sms'));
ALTER TABLE marketing_campaign ADD CONSTRAINT marketing_campaign_sms_check CHECK (
  (channel = 'sms') = (sms_content IS NOT NULL)
  AND (sms_content IS NULL OR jsonb_typeof(sms_content) = 'object')
  AND (channel = 'sms' OR (sms_sender IS NULL AND sms_estimate_segments IS NULL))
  AND (channel = 'email' OR image_asset_id IS NULL));
ALTER TABLE marketing_campaign ADD CONSTRAINT marketing_campaign_sms_sender_check CHECK (
  sms_sender IS NULL OR (sms_sender ~ '^[A-Za-z0-9 ]{1,11}$' AND sms_sender ~ '[A-Za-z]'));
ALTER TABLE marketing_campaign ADD CONSTRAINT marketing_campaign_sms_estimate_check CHECK (
  sms_estimate_segments IS NULL OR sms_estimate_segments >= 0);
COMMENT ON COLUMN marketing_campaign.sms_sender IS
  'FEAT-026 P2: the alphanumeric sender of an SMS campaign; null = Guestit''s shared reply-capable number (STOP works).';
COMMENT ON COLUMN marketing_campaign.sms_content IS
  'FEAT-026 P2: the SMS text per language (plain text); the opt-out line is added when sending.';
COMMENT ON COLUMN marketing_campaign.sms_estimate_segments IS
  'FEAT-026 P2: the segments the SMS campaign needed when it was scheduled (budget reservation until it starts).';

ALTER TABLE marketing_recipient DROP CONSTRAINT marketing_recipient_skip_reason_check;
ALTER TABLE marketing_recipient ADD CONSTRAINT marketing_recipient_skip_reason_check CHECK (skip_reason IS NULL OR skip_reason IN (
  'no_consent', 'unsubscribed', 'no_address', 'merged', 'anonymised', 'blocked', 'frequency_cap', 'cancelled',
  'budget')) NOT VALID;
ALTER TABLE marketing_recipient VALIDATE CONSTRAINT marketing_recipient_skip_reason_check;

CREATE TABLE marketing_location_settings (
  location_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  sms_budget_cents integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT marketing_location_settings_pkey PRIMARY KEY (location_id),
  CONSTRAINT marketing_location_settings_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT marketing_location_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT marketing_location_settings_budget_check CHECK (sms_budget_cents BETWEEN 0 AND 1000000),
  CONSTRAINT marketing_location_settings_version_check CHECK (version >= 1)
);
COMMENT ON TABLE marketing_location_settings IS
  'FEAT-026 P2: a location''s marketing settings: the monthly SMS budget in cents (UTC month, as the usage ledger). No row = 0: no SMS campaigns. Scope: organisation_id, location_id.';
CREATE INDEX marketing_location_settings_organisation_idx ON marketing_location_settings (organisation_id);
CREATE INDEX marketing_location_settings_updated_by_idx ON marketing_location_settings (updated_by)
  WHERE updated_by IS NOT NULL;
ALTER TABLE marketing_location_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY marketing_location_settings_tenant_isolation ON marketing_location_settings
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE, TRUNCATE ON marketing_location_settings FROM guestit_app;

ALTER TABLE marketing_settings ADD COLUMN sms_price_millis integer;
ALTER TABLE marketing_settings ADD CONSTRAINT marketing_settings_sms_price_check CHECK (
  sms_price_millis IS NULL OR sms_price_millis BETWEEN 1 AND 10000);
COMMENT ON COLUMN marketing_settings.sms_price_millis IS
  'FEAT-026 P2: the organisation''s price of one SMS segment in thousandths of a euro, set by Guestit (no staff route); null = MARKETING_SMS_PRICE_MILLIS.';

-- The ledger gains a category; existing rows are service messages (block B36).
ALTER TABLE sms_usage_ledger ADD COLUMN category text NOT NULL DEFAULT 'service';
ALTER TABLE sms_usage_ledger ADD CONSTRAINT sms_usage_ledger_category_check CHECK (category IN ('service', 'marketing'));
ALTER TABLE sms_usage_ledger DROP CONSTRAINT sms_usage_ledger_location_month_key;
ALTER TABLE sms_usage_ledger ADD CONSTRAINT sms_usage_ledger_location_month_key UNIQUE (location_id, month, category);
COMMENT ON COLUMN sms_usage_ledger.category IS
  'FEAT-026 P2: service (booking messages, block B36) or marketing (campaigns), billed apart.';

DROP FUNCTION app_admin_sms_usage(date);
CREATE FUNCTION app_admin_sms_usage(p_month date)
RETURNS TABLE (organisation_id uuid, organisation_name text, location_id uuid, location_name text,
               messages integer, segments integer, marketing_messages integer, marketing_segments integer,
               closed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT u.organisation_id, o.name, u.location_id, l.name,
         sum(u.messages)::integer, sum(u.segments)::integer,
         (coalesce(sum(u.messages) FILTER (WHERE u.category = 'marketing'), 0))::integer,
         (coalesce(sum(u.segments) FILTER (WHERE u.category = 'marketing'), 0))::integer,
         CASE WHEN bool_and(u.closed_at IS NOT NULL) THEN max(u.closed_at) END
  FROM public.sms_usage_ledger u
  JOIN public.organisation o ON o.id = u.organisation_id
  JOIN public.location l ON l.id = u.location_id
  WHERE u.month = p_month
  GROUP BY u.organisation_id, o.name, u.location_id, l.name
  ORDER BY o.name, l.name, u.location_id
$$;
COMMENT ON FUNCTION app_admin_sms_usage(date) IS
  'SMS usage of every location in one month, with the marketing share (FEAT-026 P2), for the Guestit Admin console (block B36; SYS-005).';
REVOKE ALL ON FUNCTION app_admin_sms_usage(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_sms_usage(date) TO guestit_app;

ALTER TABLE user_ ADD COLUMN mobile_phone text;
ALTER TABLE user_ ADD CONSTRAINT user__mobile_phone_check CHECK (mobile_phone IS NULL OR mobile_phone ~ '^\+[1-9][0-9]{7,14}$');
COMMENT ON COLUMN user_.mobile_phone IS
  'FEAT-026 P2: the staff member''s own mobile number, set by the staff member; the only number an SMS campaign test goes to. Personal data.';

-- migrate:down
-- Reason (MIGRATION-STANDARD): SMS test numbers are not kept without the feature.
ALTER TABLE user_ DROP CONSTRAINT user__mobile_phone_check;
ALTER TABLE user_ DROP COLUMN mobile_phone;

DROP FUNCTION app_admin_sms_usage(date);
CREATE FUNCTION app_admin_sms_usage(p_month date)
RETURNS TABLE (organisation_id uuid, organisation_name text, location_id uuid, location_name text,
               messages integer, segments integer, closed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT u.organisation_id, o.name, u.location_id, l.name, u.messages, u.segments, u.closed_at
  FROM public.sms_usage_ledger u
  JOIN public.organisation o ON o.id = u.organisation_id
  JOIN public.location l ON l.id = u.location_id
  WHERE u.month = p_month
  ORDER BY o.name, l.name, u.location_id
$$;
COMMENT ON FUNCTION app_admin_sms_usage(date) IS
  'SMS usage of every location in one month, for the Guestit Admin console (block B36; SYS-005).';
REVOKE ALL ON FUNCTION app_admin_sms_usage(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_sms_usage(date) TO guestit_app;

-- Reason (MIGRATION-STANDARD): the old ledger has one row per location and month, so the marketing rows are
-- added to the service rows (nothing billed is lost, only the split); the closed-month trigger is paused for it.
ALTER TABLE sms_usage_ledger DISABLE TRIGGER sms_usage_ledger_closed;
INSERT INTO sms_usage_ledger (organisation_id, location_id, month, messages, segments, closed_at, category)
SELECT m.organisation_id, m.location_id, m.month, 0, 0, m.closed_at, 'service'
FROM sms_usage_ledger m
WHERE m.category = 'marketing'
ON CONFLICT (location_id, month, category) DO NOTHING;
UPDATE sms_usage_ledger s
SET messages = s.messages + m.messages, segments = s.segments + m.segments
FROM sms_usage_ledger m
WHERE m.category = 'marketing' AND s.category = 'service' AND s.location_id = m.location_id AND s.month = m.month;
DELETE FROM sms_usage_ledger WHERE category = 'marketing';
ALTER TABLE sms_usage_ledger ENABLE TRIGGER sms_usage_ledger_closed;
ALTER TABLE sms_usage_ledger DROP CONSTRAINT sms_usage_ledger_location_month_key;
ALTER TABLE sms_usage_ledger ADD CONSTRAINT sms_usage_ledger_location_month_key UNIQUE (location_id, month);
ALTER TABLE sms_usage_ledger DROP CONSTRAINT sms_usage_ledger_category_check;
ALTER TABLE sms_usage_ledger DROP COLUMN category;

ALTER TABLE marketing_settings DROP CONSTRAINT marketing_settings_sms_price_check;
ALTER TABLE marketing_settings DROP COLUMN sms_price_millis;
DROP TABLE marketing_location_settings;

-- Reason (MIGRATION-STANDARD): the old check has no `budget`; those guests were left out, which `cancelled`
-- also says (they were never sent anything).
UPDATE marketing_recipient SET skip_reason = 'cancelled' WHERE skip_reason = 'budget';
ALTER TABLE marketing_recipient DROP CONSTRAINT marketing_recipient_skip_reason_check;
ALTER TABLE marketing_recipient ADD CONSTRAINT marketing_recipient_skip_reason_check CHECK (skip_reason IS NULL OR skip_reason IN (
  'no_consent', 'unsubscribed', 'no_address', 'merged', 'anonymised', 'blocked', 'frequency_cap', 'cancelled'));

-- Reason (MIGRATION-STANDARD): SMS campaigns cannot exist without their columns. Their messages, provider
-- reports, link tokens and recipients are removed with them (the consent history stays untouched).
DELETE FROM delivery_event WHERE notification_id IN (
  SELECT n.id FROM notification n JOIN marketing_recipient r ON r.id = n.marketing_recipient_id
  JOIN marketing_campaign c ON c.id = r.campaign_id WHERE c.channel = 'sms');
DELETE FROM notification WHERE marketing_recipient_id IN (
  SELECT r.id FROM marketing_recipient r JOIN marketing_campaign c ON c.id = r.campaign_id WHERE c.channel = 'sms');
DELETE FROM marketing_unsubscribe_token WHERE recipient_id IN (
  SELECT r.id FROM marketing_recipient r JOIN marketing_campaign c ON c.id = r.campaign_id WHERE c.channel = 'sms');
DELETE FROM marketing_recipient WHERE campaign_id IN (SELECT id FROM marketing_campaign WHERE channel = 'sms');
DELETE FROM marketing_campaign WHERE channel = 'sms';
ALTER TABLE marketing_campaign DROP CONSTRAINT marketing_campaign_sms_estimate_check;
ALTER TABLE marketing_campaign DROP CONSTRAINT marketing_campaign_sms_sender_check;
ALTER TABLE marketing_campaign DROP CONSTRAINT marketing_campaign_sms_check;
ALTER TABLE marketing_campaign DROP CONSTRAINT marketing_campaign_channel_check;
ALTER TABLE marketing_campaign ADD CONSTRAINT marketing_campaign_channel_check CHECK (channel = 'email');
ALTER TABLE marketing_campaign DROP COLUMN sms_estimate_segments;
ALTER TABLE marketing_campaign DROP COLUMN sms_content;
ALTER TABLE marketing_campaign DROP COLUMN sms_sender;
