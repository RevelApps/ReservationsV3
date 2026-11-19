-- migrate:up
-- Block B36 — messaging providers: delivery webhooks and SMS usage (SYS-001,
-- SYS-005; decisions B18, T15; registers DR-06, DR-100).
--
-- Expand only; nothing is dropped or rewritten.
--   notification — the provider's report: `undelivered` beside `delivered`,
--     when it was reported (delivered_at), the billable SMS segments, and one
--     message per provider message id.
--   delivery_event — every provider event matched to a tenant, once per
--     provider event id: a delivery report of a message, or an SMS opt-out
--     reply matched to an organisation's guests. Insert-only. Events matched
--     to nobody change nothing and are not stored.
--   sms_usage_ledger — one row per location and month (UTC) of the
--     provider-reported messages and segments; a closed month never changes
--     (trigger), closed by the worker on the 5th (DR-100 c).
--   Functions: the webhook finds a message by the provider's id and the
--     guests with a phone number before any tenant context exists; the
--     worker closes months; the console reads the monthly report.

-- The check changes below only widen what is allowed: before block B36 no
-- row is ever `delivered` (nothing set it), so the new delivered check holds.
ALTER TABLE notification
  DROP CONSTRAINT notification_status_check,
  ADD CONSTRAINT notification_status_check
    CHECK (status IN ('queued', 'sent', 'delivered', 'undelivered', 'failed', 'skipped')),
  DROP CONSTRAINT notification_sent_check,
  ADD CONSTRAINT notification_sent_check
    CHECK ((status IN ('sent', 'delivered', 'undelivered')) = (sent_at IS NOT NULL)),
  ADD COLUMN delivered_at timestamptz,
  ADD COLUMN segments integer,
  ADD CONSTRAINT notification_delivered_check CHECK ((status IN ('delivered', 'undelivered')) = (delivered_at IS NOT NULL)),
  ADD CONSTRAINT notification_segments_check CHECK (segments IS NULL OR (channel = 'sms' AND segments BETWEEN 1 AND 50));
COMMENT ON COLUMN notification.delivered_at IS 'When the provider reported the message delivered or undelivered (block B36).';
COMMENT ON COLUMN notification.segments IS 'SMS: the billable segments the provider reported, counted once in sms_usage_ledger (block B36).';
CREATE UNIQUE INDEX notification_provider_message_key ON notification (provider, provider_message_id)
  WHERE provider_message_id IS NOT NULL;

CREATE TABLE delivery_event (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid,
  provider text NOT NULL,
  provider_event_id text NOT NULL,
  kind text NOT NULL,
  channel text NOT NULL,
  notification_id uuid,
  status text NOT NULL,
  segments integer,
  error_code text,
  outcome text NOT NULL,
  reason text,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL,
  CONSTRAINT delivery_event_pkey PRIMARY KEY (id),
  CONSTRAINT delivery_event_provider_event_key UNIQUE (organisation_id, provider, provider_event_id),
  CONSTRAINT delivery_event_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT delivery_event_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT delivery_event_notification_fkey FOREIGN KEY (location_id, notification_id)
    REFERENCES notification (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT delivery_event_kind_check CHECK (kind IN ('delivery', 'inbound')),
  CONSTRAINT delivery_event_channel_check CHECK (channel IN ('email', 'sms')),
  CONSTRAINT delivery_event_status_check CHECK (status IN ('delivered', 'failed', 'opt_out')),
  CONSTRAINT delivery_event_outcome_check CHECK (outcome IN ('applied', 'ignored')),
  CONSTRAINT delivery_event_reason_check CHECK (reason IS NULL OR reason IN ('not_newer', 'already_opted_out')),
  CONSTRAINT delivery_event_shape_check CHECK (
    (kind = 'delivery' AND location_id IS NOT NULL AND notification_id IS NOT NULL AND status IN ('delivered', 'failed'))
    OR (kind = 'inbound' AND channel = 'sms' AND location_id IS NULL AND notification_id IS NULL AND status = 'opt_out')),
  CONSTRAINT delivery_event_segments_check CHECK (segments IS NULL OR segments BETWEEN 1 AND 50),
  CONSTRAINT delivery_event_error_code_check CHECK (error_code IS NULL OR error_code ~ '^[a-z0-9_.-]{1,40}$'),
  CONSTRAINT delivery_event_provider_event_id_check CHECK (length(provider_event_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE delivery_event IS 'A provider event matched to a tenant, once per provider event id (block B36; DR-100): a delivery report of a message or an SMS opt-out reply. Holds no address and no SMS text. Insert-only. Scope: organisation_id (+ location_id for delivery reports).';
CREATE INDEX delivery_event_notification_idx ON delivery_event (notification_id) WHERE notification_id IS NOT NULL;
ALTER TABLE delivery_event ENABLE ROW LEVEL SECURITY;
CREATE POLICY delivery_event_tenant_isolation ON delivery_event
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()));
REVOKE UPDATE, DELETE ON delivery_event FROM guestit_app;

CREATE TABLE sms_usage_ledger (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  month date NOT NULL,
  messages integer NOT NULL DEFAULT 0,
  segments integer NOT NULL DEFAULT 0,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sms_usage_ledger_pkey PRIMARY KEY (id),
  CONSTRAINT sms_usage_ledger_location_month_key UNIQUE (location_id, month),
  CONSTRAINT sms_usage_ledger_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT sms_usage_ledger_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT sms_usage_ledger_month_check CHECK (month = date_trunc('month', month)::date),
  CONSTRAINT sms_usage_ledger_counts_check CHECK (messages >= 0 AND segments >= messages)
);
COMMENT ON TABLE sms_usage_ledger IS 'SMS usage of one location in one UTC month (SYS-005; block B36; DR-100 c): the messages and billable segments the provider reported. Closed on the 5th of the next month; a closed month never changes. Scope: organisation_id + location_id.';
CREATE TRIGGER sms_usage_ledger_set_updated_at BEFORE UPDATE ON sms_usage_ledger
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();

CREATE FUNCTION app_sms_usage_ledger_closed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'sms_usage_ledger %: month % is closed and cannot change', OLD.location_id, OLD.month
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER sms_usage_ledger_closed BEFORE UPDATE ON sms_usage_ledger
  FOR EACH ROW EXECUTE FUNCTION app_sms_usage_ledger_closed();
ALTER TABLE sms_usage_ledger ENABLE ROW LEVEL SECURITY;
CREATE POLICY sms_usage_ledger_tenant_isolation ON sms_usage_ledger
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON sms_usage_ledger FROM guestit_app;

-- The webhook arrives without a tenant: find the message by the provider's id.
CREATE FUNCTION app_notification_by_provider_message(p_providers text[], p_channel text, p_message_id text)
RETURNS TABLE (organisation_id uuid, location_id uuid, notification_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT n.organisation_id, n.location_id, n.id
  FROM public.notification n
  WHERE n.provider = ANY (p_providers) AND n.channel = p_channel AND n.provider_message_id = p_message_id
$$;
COMMENT ON FUNCTION app_notification_by_provider_message(text[], text, text) IS
  'The scope and id of the message with this provider message id (messaging webhook, block B36).';
REVOKE ALL ON FUNCTION app_notification_by_provider_message(text[], text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_notification_by_provider_message(text[], text, text) TO guestit_app;

-- An SMS opt-out reply: the guest profiles with this number, in every organisation (DR-100 b).
CREATE FUNCTION app_guests_with_phone(p_phone text)
RETURNS TABLE (organisation_id uuid, guest_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT g.organisation_id, g.id
  FROM public.guest g
  WHERE g.phone = p_phone AND g.merged_into_id IS NULL
  ORDER BY g.organisation_id, g.id
$$;
COMMENT ON FUNCTION app_guests_with_phone(text) IS
  'Guest profiles with this phone number across organisations, ids only (SMS opt-out reply, block B36; DR-100 b).';
REVOKE ALL ON FUNCTION app_guests_with_phone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_guests_with_phone(text) TO guestit_app;

-- The worker closes every open month up to and including p_through (DR-100 c).
CREATE FUNCTION app_close_sms_usage(p_through date, p_now timestamptz)
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH closed AS (
    UPDATE public.sms_usage_ledger SET closed_at = p_now
    WHERE closed_at IS NULL AND month <= p_through
    RETURNING 1)
  SELECT count(*)::integer FROM closed
$$;
COMMENT ON FUNCTION app_close_sms_usage(date, timestamptz) IS
  'Closes the SMS usage of every location for the months up to p_through (worker job sms.usage-close, block B36).';
REVOKE ALL ON FUNCTION app_close_sms_usage(date, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_close_sms_usage(date, timestamptz) TO guestit_app;

-- The console's monthly report: every location with usage that month.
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

-- migrate:down
DROP FUNCTION IF EXISTS app_admin_sms_usage(date);
DROP FUNCTION IF EXISTS app_close_sms_usage(date, timestamptz);
DROP FUNCTION IF EXISTS app_guests_with_phone(text);
DROP FUNCTION IF EXISTS app_notification_by_provider_message(text[], text, text);
DROP TABLE IF EXISTS sms_usage_ledger;
DROP FUNCTION IF EXISTS app_sms_usage_ledger_closed();
DROP TABLE IF EXISTS delivery_event;
DROP INDEX IF EXISTS notification_provider_message_key;
-- Reports become plain sends again so the narrower checks hold.
UPDATE notification SET status = 'sent' WHERE status IN ('delivered', 'undelivered');
ALTER TABLE notification
  DROP CONSTRAINT IF EXISTS notification_segments_check,
  DROP CONSTRAINT IF EXISTS notification_delivered_check,
  DROP COLUMN IF EXISTS segments,
  DROP COLUMN IF EXISTS delivered_at,
  DROP CONSTRAINT notification_sent_check,
  ADD CONSTRAINT notification_sent_check CHECK ((status IN ('sent', 'delivered')) = (sent_at IS NOT NULL)),
  DROP CONSTRAINT notification_status_check,
  ADD CONSTRAINT notification_status_check CHECK (status IN ('queued', 'sent', 'delivered', 'failed', 'skipped'));
