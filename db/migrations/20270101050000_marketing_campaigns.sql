-- FEAT-026 P1 (registers DR-165, DR-166, DR-175): e-mail campaigns.
--
-- 1. Four permissions: marketing.read, marketing.edit (audiences and drafts),
--    marketing.send (schedule, send, approve, cancel) and marketing.settings
--    (sender, quiet hours, frequency cap, approval step, soft opt-in).
-- 2. marketing_settings: one row per organisation (DR-175: the sender is set
--    at organisation level). Defaults are the v2.0 answers to O2-O4: soft
--    opt-in off, open tracking off, quiet hours 21:00-09:00, at most 4
--    campaigns per guest per 30 days, results attributed for 14 days. The
--    default sender is MARKETING_FROM_ADDRESS (book@guestit.nl, no-reply);
--    an own address is used only once its domain is verified.
-- 3. marketing_audience: a saved filter of a location's guests (visits, last
--    visit, language, tags). Archived, never deleted.
-- 4. marketing_campaign: one e-mail of a location — the content per language
--    (plain text, rendered into the fixed e-mail layout; no HTML from users),
--    one image of the location's file storage, one button. Sent in batches by
--    the worker; next_batch_at is when the next batch is due (also the lease
--    of the dispatch sweep).
-- 5. marketing_recipient: the snapshot at send time, one row per guest (or
--    per test send), with the consent event that allowed it (the proof) and
--    the reason a guest was left out. Its e-mail is a notification row of the
--    marketing stream, sent through the one sender.
-- 6. marketing_unsubscribe_token: the link of one message (SHA-256 of the
--    token only), for the unsubscribe page and the tracked button.
-- 7. consent_event.source gains `unsubscribe`; notification gains the
--    marketing recipient, the template `marketing_campaign` and the stream
--    (transactional or marketing); public_request gains the unsubscribe and
--    click and image kinds.
-- 8. Four SECURITY DEFINER functions return ids (and counts) only: the token
--    lookup of the public routes, the campaign image's lookup, the dispatch
--    sweep's claim of due campaigns, and the frequency cap's count across the
--    organisation's locations (for the organisation in context only).
--
-- Personal data: none new beyond the masked address on the notification row
-- (the address is read from the guest when sent). Reversible: down drops the
-- tables, the columns and the permissions; see the reasons there.

-- migrate:up
INSERT INTO permission (key, description) VALUES
  ('marketing.read', 'See marketing campaigns, audiences and their results'),
  ('marketing.edit', 'Make audiences and campaign drafts, and send a test to yourself'),
  ('marketing.send', 'Send, schedule, approve and cancel marketing campaigns'),
  ('marketing.settings', 'Set the marketing sender, quiet hours, frequency cap and approval step');

INSERT INTO role_permission (role_id, permission_key, with_reason)
SELECT r.id, p.key, false
FROM role r
JOIN (VALUES
  ('marketing.read', ARRAY['reservation_manager', 'location_manager', 'organisation_admin', 'read_only',
                           'platform_admin']),
  ('marketing.edit', ARRAY['reservation_manager', 'location_manager', 'organisation_admin']),
  ('marketing.send', ARRAY['location_manager', 'organisation_admin']),
  ('marketing.settings', ARRAY['organisation_admin'])
) AS p(key, roles) ON r.key = ANY (p.roles)
WHERE r.organisation_id IS NULL;

CREATE TABLE marketing_settings (
  organisation_id uuid NOT NULL,
  reply_to text,
  footer_address text,
  own_from_address text,
  own_domain text,
  own_domain_token text,
  own_domain_status text NOT NULL DEFAULT 'none',
  own_domain_checked_at timestamptz,
  own_domain_verified_at timestamptz,
  quiet_start time NOT NULL DEFAULT '21:00',
  quiet_end time NOT NULL DEFAULT '09:00',
  frequency_cap smallint NOT NULL DEFAULT 4,
  frequency_days smallint NOT NULL DEFAULT 30,
  rate_per_minute integer NOT NULL DEFAULT 200,
  attribution_days smallint NOT NULL DEFAULT 14,
  approval_required boolean NOT NULL DEFAULT false,
  soft_opt_in boolean NOT NULL DEFAULT false,
  open_tracking boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT marketing_settings_pkey PRIMARY KEY (organisation_id),
  CONSTRAINT marketing_settings_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT marketing_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT marketing_settings_reply_to_check CHECK (reply_to IS NULL OR char_length(reply_to) BETWEEN 3 AND 254),
  CONSTRAINT marketing_settings_footer_check CHECK (footer_address IS NULL OR char_length(footer_address) BETWEEN 1 AND 200),
  CONSTRAINT marketing_settings_own_address_check CHECK (
    (own_from_address IS NULL AND own_domain IS NULL AND own_domain_token IS NULL AND own_domain_status = 'none')
    OR (own_from_address IS NOT NULL AND char_length(own_from_address) BETWEEN 3 AND 254
        AND own_domain IS NOT NULL AND own_domain_token ~ '^[a-z0-9]{16,64}$'
        AND own_domain_status IN ('pending', 'verified', 'failed'))),
  CONSTRAINT marketing_settings_verified_check CHECK ((own_domain_status = 'verified') = (own_domain_verified_at IS NOT NULL)),
  CONSTRAINT marketing_settings_cap_check CHECK (frequency_cap BETWEEN 1 AND 30 AND frequency_days BETWEEN 1 AND 90),
  CONSTRAINT marketing_settings_rate_check CHECK (rate_per_minute BETWEEN 1 AND 5000),
  CONSTRAINT marketing_settings_attribution_check CHECK (attribution_days BETWEEN 1 AND 60),
  CONSTRAINT marketing_settings_quiet_check CHECK (quiet_start <> quiet_end),
  CONSTRAINT marketing_settings_version_check CHECK (version >= 1)
);
COMMENT ON TABLE marketing_settings IS
  'FEAT-026: an organisation''s marketing settings (DR-175): optional reply-to, own sender address used only once its domain is verified (else MARKETING_FROM_ADDRESS), quiet hours, frequency cap, rate, attribution window, approval step, soft opt-in (off). No row = the defaults. Scope: organisation_id.';
CREATE INDEX marketing_settings_updated_by_idx ON marketing_settings (updated_by) WHERE updated_by IS NOT NULL;
ALTER TABLE marketing_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY marketing_settings_tenant_isolation ON marketing_settings
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());
REVOKE DELETE, TRUNCATE ON marketing_settings FROM guestit_app;

CREATE TABLE marketing_audience (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  name text NOT NULL,
  filters jsonb NOT NULL DEFAULT '{}',
  archived_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT marketing_audience_pkey PRIMARY KEY (id),
  CONSTRAINT marketing_audience_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT marketing_audience_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT marketing_audience_created_by_fkey FOREIGN KEY (created_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT marketing_audience_name_check CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT marketing_audience_filters_check CHECK (jsonb_typeof(filters) = 'object'),
  CONSTRAINT marketing_audience_version_check CHECK (version >= 1)
);
COMMENT ON TABLE marketing_audience IS
  'FEAT-026: a saved filter of a location''s guests (visits, last visit, language, tags); consent is never a filter, it is always applied. Archived, never deleted. Scope: organisation_id, location_id.';
CREATE INDEX marketing_audience_location_idx ON marketing_audience (location_id, created_at DESC) WHERE archived_at IS NULL;
CREATE INDEX marketing_audience_organisation_idx ON marketing_audience (organisation_id);
CREATE INDEX marketing_audience_created_by_idx ON marketing_audience (created_by) WHERE created_by IS NOT NULL;
ALTER TABLE marketing_audience ENABLE ROW LEVEL SECURITY;
CREATE POLICY marketing_audience_tenant_isolation ON marketing_audience
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE, TRUNCATE ON marketing_audience FROM guestit_app;

CREATE TABLE marketing_campaign (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  channel text NOT NULL DEFAULT 'email',
  audience_id uuid,
  default_language text NOT NULL,
  content jsonb NOT NULL DEFAULT '{}',
  image_asset_id uuid,
  cta jsonb NOT NULL DEFAULT '{"kind":"booking"}',
  scheduled_at timestamptz,
  next_batch_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  submitted_by uuid,
  submitted_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  cancelled_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT marketing_campaign_pkey PRIMARY KEY (id),
  CONSTRAINT marketing_campaign_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT marketing_campaign_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT marketing_campaign_audience_fkey FOREIGN KEY (location_id, audience_id)
    REFERENCES marketing_audience (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT marketing_campaign_image_fkey FOREIGN KEY (image_asset_id) REFERENCES widget_asset (id) ON DELETE RESTRICT,
  CONSTRAINT marketing_campaign_created_by_fkey FOREIGN KEY (created_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT marketing_campaign_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT marketing_campaign_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT marketing_campaign_name_check CHECK (char_length(name) BETWEEN 1 AND 120),
  CONSTRAINT marketing_campaign_status_check CHECK (
    status IN ('draft', 'awaiting_approval', 'scheduled', 'sending', 'sent', 'cancelled')),
  CONSTRAINT marketing_campaign_channel_check CHECK (channel = 'email'),
  CONSTRAINT marketing_campaign_language_check CHECK (default_language IN ('nl', 'en', 'de', 'fr')),
  CONSTRAINT marketing_campaign_content_check CHECK (jsonb_typeof(content) = 'object'),
  CONSTRAINT marketing_campaign_cta_check CHECK (jsonb_typeof(cta) = 'object' AND cta ? 'kind'),
  CONSTRAINT marketing_campaign_scheduled_check CHECK (
    status NOT IN ('scheduled', 'sending', 'sent') OR scheduled_at IS NOT NULL),
  CONSTRAINT marketing_campaign_batch_check CHECK ((status IN ('scheduled', 'sending')) = (next_batch_at IS NOT NULL)),
  CONSTRAINT marketing_campaign_cancelled_check CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  CONSTRAINT marketing_campaign_version_check CHECK (version >= 1)
);
COMMENT ON TABLE marketing_campaign IS
  'FEAT-026: one e-mail campaign of a location: the content per language as plain text in the fixed layout (no user HTML), one image, one button to the booking page (?ref=campaign). audience_id null = every guest of the location who may be mailed. Scope: organisation_id, location_id.';
COMMENT ON COLUMN marketing_campaign.next_batch_at IS
  'When the next batch is due (scheduled or sending only); the dispatch sweep moves it five minutes on when it claims the campaign, the batch job sets it again.';
CREATE INDEX marketing_campaign_location_idx ON marketing_campaign (location_id, created_at DESC);
CREATE INDEX marketing_campaign_organisation_idx ON marketing_campaign (organisation_id);
CREATE INDEX marketing_campaign_due_idx ON marketing_campaign (next_batch_at) WHERE status IN ('scheduled', 'sending');
CREATE INDEX marketing_campaign_audience_idx ON marketing_campaign (audience_id) WHERE audience_id IS NOT NULL;
CREATE INDEX marketing_campaign_image_idx ON marketing_campaign (image_asset_id) WHERE image_asset_id IS NOT NULL;
CREATE INDEX marketing_campaign_created_by_idx ON marketing_campaign (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX marketing_campaign_submitted_by_idx ON marketing_campaign (submitted_by) WHERE submitted_by IS NOT NULL;
CREATE INDEX marketing_campaign_approved_by_idx ON marketing_campaign (approved_by) WHERE approved_by IS NOT NULL;
ALTER TABLE marketing_campaign ENABLE ROW LEVEL SECURITY;
CREATE POLICY marketing_campaign_tenant_isolation ON marketing_campaign
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE, TRUNCATE ON marketing_campaign FROM guestit_app;

CREATE TABLE marketing_recipient (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  guest_id uuid,
  test_user_id uuid,
  language text NOT NULL,
  basis text NOT NULL,
  consent_event_id uuid,
  status text NOT NULL DEFAULT 'pending',
  skip_reason text,
  clicked_at timestamptz,
  unsubscribed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT marketing_recipient_pkey PRIMARY KEY (id),
  CONSTRAINT marketing_recipient_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT marketing_recipient_campaign_fkey FOREIGN KEY (location_id, campaign_id)
    REFERENCES marketing_campaign (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT marketing_recipient_guest_fkey FOREIGN KEY (guest_id) REFERENCES guest (id) ON DELETE RESTRICT,
  CONSTRAINT marketing_recipient_test_user_fkey FOREIGN KEY (test_user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT marketing_recipient_consent_fkey FOREIGN KEY (consent_event_id) REFERENCES consent_event (id) ON DELETE RESTRICT,
  CONSTRAINT marketing_recipient_subject_check CHECK ((guest_id IS NULL) <> (test_user_id IS NULL)),
  CONSTRAINT marketing_recipient_language_check CHECK (language IN ('nl', 'en', 'de', 'fr')),
  -- The proof (FEAT-026 § 3): a guest mailed on consent carries the consent event that allowed it.
  CONSTRAINT marketing_recipient_basis_check CHECK (
    (basis = 'test' AND test_user_id IS NOT NULL AND consent_event_id IS NULL)
    OR (basis = 'consent' AND guest_id IS NOT NULL AND consent_event_id IS NOT NULL)
    OR (basis = 'soft_opt_in' AND guest_id IS NOT NULL AND consent_event_id IS NULL)
    OR (basis = 'none' AND guest_id IS NOT NULL AND consent_event_id IS NULL AND status = 'skipped')),
  CONSTRAINT marketing_recipient_status_check CHECK (status IN ('pending', 'queued', 'skipped')),
  CONSTRAINT marketing_recipient_skip_check CHECK ((status = 'skipped') = (skip_reason IS NOT NULL)),
  CONSTRAINT marketing_recipient_skip_reason_check CHECK (skip_reason IS NULL OR skip_reason IN (
    'no_consent', 'unsubscribed', 'no_address', 'merged', 'anonymised', 'blocked', 'frequency_cap', 'cancelled'))
);
COMMENT ON TABLE marketing_recipient IS
  'FEAT-026: the snapshot of a campaign at send time: one row per guest (with the consent event that allowed the e-mail, or the reason the guest was left out) or per test send to a staff member. Its e-mail is a notification row of the marketing stream. Scope: organisation_id, location_id.';
CREATE UNIQUE INDEX marketing_recipient_guest_key ON marketing_recipient (campaign_id, guest_id) WHERE guest_id IS NOT NULL;
CREATE INDEX marketing_recipient_campaign_idx ON marketing_recipient (campaign_id, status);
CREATE INDEX marketing_recipient_organisation_idx ON marketing_recipient (organisation_id);
CREATE INDEX marketing_recipient_guest_idx ON marketing_recipient (guest_id, created_at) WHERE guest_id IS NOT NULL;
CREATE INDEX marketing_recipient_test_user_idx ON marketing_recipient (test_user_id) WHERE test_user_id IS NOT NULL;
CREATE INDEX marketing_recipient_consent_idx ON marketing_recipient (consent_event_id) WHERE consent_event_id IS NOT NULL;
CREATE TRIGGER marketing_recipient_set_updated_at BEFORE UPDATE ON marketing_recipient
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE marketing_recipient ENABLE ROW LEVEL SECURITY;
CREATE POLICY marketing_recipient_tenant_isolation ON marketing_recipient
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE, TRUNCATE ON marketing_recipient FROM guestit_app;

CREATE TABLE marketing_unsubscribe_token (
  token_hash bytea NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  CONSTRAINT marketing_unsubscribe_token_pkey PRIMARY KEY (token_hash),
  CONSTRAINT marketing_unsubscribe_token_recipient_fkey FOREIGN KEY (location_id, recipient_id)
    REFERENCES marketing_recipient (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT marketing_unsubscribe_token_hash_check CHECK (length(token_hash) = 32)
);
COMMENT ON TABLE marketing_unsubscribe_token IS
  'FEAT-026: the link of one campaign e-mail (SHA-256 of the 128-bit token only): the unsubscribe page and the tracked booking button. Minted in the send transaction, so a failed send leaves none. Scope: organisation_id, location_id.';
CREATE INDEX marketing_unsubscribe_token_recipient_idx ON marketing_unsubscribe_token (recipient_id);
CREATE INDEX marketing_unsubscribe_token_organisation_idx ON marketing_unsubscribe_token (organisation_id);
ALTER TABLE marketing_unsubscribe_token ENABLE ROW LEVEL SECURITY;
CREATE POLICY marketing_unsubscribe_token_tenant_isolation ON marketing_unsubscribe_token
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE, TRUNCATE ON marketing_unsubscribe_token FROM guestit_app;

ALTER TABLE consent_event DROP CONSTRAINT consent_event_source_check;
ALTER TABLE consent_event ADD CONSTRAINT consent_event_source_check
  CHECK (source IN ('staff', 'booking', 'import', 'guest', 'unsubscribe')) NOT VALID;
ALTER TABLE consent_event VALIDATE CONSTRAINT consent_event_source_check;

ALTER TABLE notification ADD COLUMN marketing_recipient_id uuid;
ALTER TABLE notification ADD COLUMN stream text NOT NULL DEFAULT 'transactional';
ALTER TABLE notification
  ADD CONSTRAINT notification_marketing_recipient_fkey FOREIGN KEY (location_id, marketing_recipient_id)
    REFERENCES marketing_recipient (location_id, id) ON DELETE RESTRICT;
ALTER TABLE notification DROP CONSTRAINT notification_subject_check;
ALTER TABLE notification ADD CONSTRAINT notification_subject_check CHECK (
  (reservation_id IS NOT NULL)::int + (waitlist_entry_id IS NOT NULL)::int + (gift_card_id IS NOT NULL)::int
  + (marketing_recipient_id IS NOT NULL)::int = 1) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_subject_check;
ALTER TABLE notification DROP CONSTRAINT notification_template_check;
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request', 'staff_reply', 'gift_card_voucher', 'gift_card_expiry_reminder',
  'marketing_campaign')) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_template_check;
-- O5 (DR-165): a separate marketing stream; a campaign e-mail is always on it, nothing else is.
ALTER TABLE notification ADD CONSTRAINT notification_marketing_check CHECK (
  (marketing_recipient_id IS NOT NULL) = (template = 'marketing_campaign')
  AND (stream = 'marketing') = (template = 'marketing_campaign')
  AND stream IN ('transactional', 'marketing')) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_marketing_check;
CREATE INDEX notification_marketing_recipient_idx ON notification (marketing_recipient_id)
  WHERE marketing_recipient_id IS NOT NULL;
COMMENT ON COLUMN notification.marketing_recipient_id IS
  'FEAT-026: the campaign recipient of a marketing e-mail (template marketing_campaign).';
COMMENT ON COLUMN notification.stream IS
  'FEAT-026 (O5): transactional or marketing; the provider sends the two streams apart, so a campaign never harms the delivery of a confirmation.';

ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view', 'gift_card_check', 'gift_card_miss',
                    'shop_view', 'shop_order', 'shop_status', 'payment_exchange',
                    'unsubscribe_view', 'unsubscribe', 'campaign_click', 'campaign_image'));

-- The public unsubscribe page and the tracked button, before any tenant context exists; ids only.
CREATE FUNCTION app_resolve_marketing_token(p_token_hash bytea)
RETURNS TABLE (organisation_id uuid, location_id uuid, recipient_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t.organisation_id, t.location_id, t.recipient_id
  FROM public.marketing_unsubscribe_token t
  WHERE t.token_hash = p_token_hash
$$;
COMMENT ON FUNCTION app_resolve_marketing_token(bytea) IS
  'FEAT-026: the unsubscribe page''s and the campaign button''s lookup by the hash of the link token; ids only.';
REVOKE ALL ON FUNCTION app_resolve_marketing_token(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_marketing_token(bytea) TO guestit_app;

-- The campaign's image in the e-mail, by campaign id (the same URL for every recipient, so mail providers' image
-- proxies can cache it); ids only, a cancelled campaign is not found.
CREATE FUNCTION app_resolve_marketing_campaign(p_campaign_id uuid)
RETURNS TABLE (organisation_id uuid, location_id uuid, campaign_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT c.organisation_id, c.location_id, c.id
  FROM public.marketing_campaign c
  WHERE c.id = p_campaign_id AND c.status <> 'cancelled'
$$;
COMMENT ON FUNCTION app_resolve_marketing_campaign(uuid) IS
  'FEAT-026: the public campaign image''s lookup by campaign id; ids only, a cancelled campaign is not found.';
REVOKE ALL ON FUNCTION app_resolve_marketing_campaign(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_marketing_campaign(uuid) TO guestit_app;

-- The dispatch sweep (platform job, no tenant context): claims the campaigns whose next batch is due and
-- moves next_batch_at five minutes on (the lease); the caller enqueues one tenant job per row in the same
-- transaction, and that job sets next_batch_at again. SKIP LOCKED: two sweeps never claim the same campaign.
CREATE FUNCTION app_claim_due_marketing_campaigns(p_now timestamptz, p_limit integer)
RETURNS TABLE (organisation_id uuid, location_id uuid, campaign_id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  UPDATE public.marketing_campaign c
  SET next_batch_at = p_now + interval '5 minutes'
  WHERE c.id IN (
    SELECT q.id FROM public.marketing_campaign q
    WHERE q.status IN ('scheduled', 'sending') AND q.next_batch_at <= p_now
    ORDER BY q.next_batch_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED)
  RETURNING c.organisation_id, c.location_id, c.id
$$;
COMMENT ON FUNCTION app_claim_due_marketing_campaigns(timestamptz, integer) IS
  'FEAT-026: leases the campaigns whose next batch is due for five minutes and returns their scope and id (dispatch sweep).';
REVOKE ALL ON FUNCTION app_claim_due_marketing_campaigns(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_claim_due_marketing_campaigns(timestamptz, integer) TO guestit_app;

-- O4 (DR-165): the frequency cap counts a guest's campaign e-mails across the organisation's locations, while
-- the batch runs in one location's context. Answers only for the organisation in context (else nothing).
CREATE FUNCTION app_marketing_sent_since(p_organisation_id uuid, p_since timestamptz)
RETURNS TABLE (guest_id uuid, sent bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT r.guest_id, count(*)
  FROM public.marketing_recipient r
  WHERE r.organisation_id = p_organisation_id
    AND p_organisation_id = public.app_current_organisation_id()
    AND r.guest_id IS NOT NULL
    AND r.status = 'queued'
    AND r.updated_at >= p_since
  GROUP BY r.guest_id
$$;
COMMENT ON FUNCTION app_marketing_sent_since(uuid, timestamptz) IS
  'FEAT-026: campaign e-mails queued per guest since a moment, across the organisation in context (frequency cap); guest ids and counts only.';
REVOKE ALL ON FUNCTION app_marketing_sent_since(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_marketing_sent_since(uuid, timestamptz) TO guestit_app;

-- migrate:down
DROP FUNCTION app_marketing_sent_since(uuid, timestamptz);
DROP FUNCTION app_claim_due_marketing_campaigns(timestamptz, integer);
DROP FUNCTION app_resolve_marketing_campaign(uuid);
DROP FUNCTION app_resolve_marketing_token(bytea);
DELETE FROM public_request WHERE kind IN ('unsubscribe_view', 'unsubscribe', 'campaign_click', 'campaign_image');
ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify',
                    'experience_event', 'voucher_view', 'gift_card_check', 'gift_card_miss',
                    'shop_view', 'shop_order', 'shop_status', 'payment_exchange'));
DROP INDEX notification_marketing_recipient_idx;
ALTER TABLE notification DROP CONSTRAINT notification_marketing_check;
ALTER TABLE notification DROP CONSTRAINT notification_template_check;
ALTER TABLE notification DROP CONSTRAINT notification_subject_check;
ALTER TABLE notification DROP CONSTRAINT notification_marketing_recipient_fkey;
-- Reason (MIGRATION-STANDARD): campaign e-mails cannot be kept without their recipient; only they (and the
-- provider reports on them) are removed.
DELETE FROM delivery_event WHERE notification_id IN (SELECT id FROM notification WHERE marketing_recipient_id IS NOT NULL);
DELETE FROM notification WHERE marketing_recipient_id IS NOT NULL;
ALTER TABLE notification DROP COLUMN stream;
ALTER TABLE notification DROP COLUMN marketing_recipient_id;
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request', 'staff_reply', 'gift_card_voucher', 'gift_card_expiry_reminder'));
ALTER TABLE notification ADD CONSTRAINT notification_subject_check CHECK (
  (reservation_id IS NOT NULL)::int + (waitlist_entry_id IS NOT NULL)::int + (gift_card_id IS NOT NULL)::int = 1);
-- Reason (MIGRATION-STANDARD): the old check has no `unsubscribe`; the withdrawal stays (granted = false) and is
-- relabelled `guest`, which is who made it. Nothing is deleted from the consent history.
ALTER TABLE consent_event DROP CONSTRAINT consent_event_source_check;
UPDATE consent_event SET source = 'guest' WHERE source = 'unsubscribe';
ALTER TABLE consent_event ADD CONSTRAINT consent_event_source_check
  CHECK (source IN ('staff', 'booking', 'import', 'guest'));
DROP TABLE marketing_unsubscribe_token;
DROP TABLE marketing_recipient;
DROP TABLE marketing_campaign;
DROP TABLE marketing_audience;
DROP TABLE marketing_settings;
DELETE FROM role_permission WHERE permission_key LIKE 'marketing.%';
DELETE FROM permission WHERE key LIKE 'marketing.%';
