-- migrate:up
-- Block B22b — notifications (SYS-001, SYS-002, SET-005, RES-007; decisions
-- B7, B18, T15; register DR-72, DR-74).
--
-- Expand only; nothing is dropped or rewritten.
--   notification_template — the e-mail texts per message and language:
--     an organisation text (location_id null, HQ) or a location text over the
--     built-in defaults in code (DR-74 g). Plain text with placeholders; the
--     server renders it into a fixed layout (DR-74 c).
--   notification — one message to one guest: created in the same
--     transaction as the change that causes it, sent by the worker. The
--     recipient is stored masked only; the address is read at send time.
--   reservation_manage_token — a manage link per message (DR-74 b): several
--     hashes per reservation, never a token. app_resolve_manage_token also
--     finds these.
--   location.sms_enabled — the SMS switch, off for every location (decision
--     B18, DR-74 d); no SMS is enqueued while it is off.
--   location_reservation_settings — the reminder (on, 24 h before, only for
--     bookings made at least reminder_min_days ahead; DR-74 e) and the
--     cancellation and waitlist e-mails on or off.
--   waitlist_entry — an optional e-mail and the guest's language (DR-74 i).

CREATE TABLE notification_template (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid,
  key text NOT NULL,
  locale text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_template_pkey PRIMARY KEY (id),
  CONSTRAINT notification_template_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT notification_template_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT notification_template_key_check CHECK (key IN ('confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer')),
  CONSTRAINT notification_template_locale_check CHECK (locale IN ('nl', 'en')),
  CONSTRAINT notification_template_subject_check CHECK (length(subject) BETWEEN 1 AND 200),
  CONSTRAINT notification_template_body_check CHECK (length(body) BETWEEN 1 AND 5000),
  CONSTRAINT notification_template_version_check CHECK (version >= 1)
);
COMMENT ON TABLE notification_template IS 'E-mail text of one message in one language (SET-005; block B22b; DR-74 c, g): of the organisation (location_id null, HQ) or of one location; absent = the built-in default. Plain text with placeholders, never HTML. Scope: organisation_id (+ location_id).';
CREATE UNIQUE INDEX notification_template_organisation_key ON notification_template (organisation_id, key, locale)
  WHERE location_id IS NULL;
CREATE UNIQUE INDEX notification_template_location_key ON notification_template (location_id, key, locale)
  WHERE location_id IS NOT NULL;
CREATE TRIGGER notification_template_set_updated_at BEFORE UPDATE ON notification_template
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE notification_template ENABLE ROW LEVEL SECURITY;
CREATE POLICY notification_template_tenant_isolation ON notification_template
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

CREATE TABLE notification (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_id uuid,
  waitlist_entry_id uuid,
  channel text NOT NULL,
  template text NOT NULL,
  language text NOT NULL,
  to_masked text,
  status text NOT NULL DEFAULT 'queued',
  skip_reason text,
  due_at timestamptz NOT NULL,
  enqueued_at timestamptz,
  provider text,
  provider_message_id text,
  attempts integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz,
  error_code text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_pkey PRIMARY KEY (id),
  CONSTRAINT notification_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT notification_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT notification_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT notification_reservation_fkey FOREIGN KEY (location_id, reservation_id)
    REFERENCES reservation (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT notification_waitlist_entry_fkey FOREIGN KEY (location_id, waitlist_entry_id)
    REFERENCES waitlist_entry (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT notification_subject_check CHECK ((reservation_id IS NULL) <> (waitlist_entry_id IS NULL)),
  CONSTRAINT notification_channel_check CHECK (channel IN ('email', 'sms')),
  CONSTRAINT notification_template_check CHECK (template IN ('confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer')),
  CONSTRAINT notification_language_check CHECK (language IN ('nl', 'en')),
  CONSTRAINT notification_status_check CHECK (status IN ('queued', 'sent', 'delivered', 'failed', 'skipped')),
  CONSTRAINT notification_skip_reason_check CHECK ((status = 'skipped') = (skip_reason IS NOT NULL)),
  CONSTRAINT notification_attempts_check CHECK (attempts >= 0),
  CONSTRAINT notification_sent_check CHECK ((status IN ('sent', 'delivered')) = (sent_at IS NOT NULL))
);
COMMENT ON TABLE notification IS 'One message to one guest (SYS-001, SYS-002; block B22b): created in the same transaction as the change that causes it, sent by the worker; a failed send never touches the reservation. The recipient is stored masked only. Scope: organisation_id + location_id.';
COMMENT ON COLUMN notification.due_at IS 'When it is to be sent: the commit for a confirmation, 24 hours before arrival for a reminder (DR-74 e).';
COMMENT ON COLUMN notification.enqueued_at IS 'When its send job was enqueued: in the transaction of the change for a message due at once, by the dispatch sweep for a later one (a reminder).';
CREATE INDEX notification_due_idx ON notification (due_at) WHERE status = 'queued' AND enqueued_at IS NULL;
CREATE INDEX notification_location_created_idx ON notification (location_id, created_at DESC);
CREATE INDEX notification_reservation_idx ON notification (reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX notification_waitlist_entry_idx ON notification (waitlist_entry_id) WHERE waitlist_entry_id IS NOT NULL;
CREATE TRIGGER notification_set_updated_at BEFORE UPDATE ON notification
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE notification ENABLE ROW LEVEL SECURITY;
CREATE POLICY notification_tenant_isolation ON notification
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON notification FROM guestit_app;

CREATE TABLE reservation_manage_token (
  token_hash bytea NOT NULL,
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reservation_manage_token_pkey PRIMARY KEY (token_hash),
  CONSTRAINT reservation_manage_token_reservation_fkey FOREIGN KEY (location_id, reservation_id)
    REFERENCES reservation (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT reservation_manage_token_hash_check CHECK (length(token_hash) = 32)
);
COMMENT ON TABLE reservation_manage_token IS 'A manage link sent in one message (DR-74 b): SHA-256 of the 128-bit token only, valid until the planned end of the visit. Scope: organisation_id + location_id.';
CREATE INDEX reservation_manage_token_reservation_idx ON reservation_manage_token (reservation_id);
ALTER TABLE reservation_manage_token ENABLE ROW LEVEL SECURITY;
CREATE POLICY reservation_manage_token_tenant_isolation ON reservation_manage_token
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON reservation_manage_token FROM guestit_app;

-- The dispatch sweep (platform job, no tenant context): claims the messages
-- that are due and not yet enqueued, across tenants, and returns ids only;
-- the caller enqueues one tenant-scoped send job per row in the same
-- transaction. SKIP LOCKED: two sweeps never claim the same row.
CREATE FUNCTION app_claim_due_notifications(p_now timestamptz, p_limit integer)
RETURNS TABLE (organisation_id uuid, location_id uuid, notification_id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  UPDATE public.notification n
  SET enqueued_at = p_now
  WHERE n.id IN (
    SELECT q.id FROM public.notification q
    WHERE q.status = 'queued' AND q.enqueued_at IS NULL AND q.due_at <= p_now
    ORDER BY q.due_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED)
  RETURNING n.organisation_id, n.location_id, n.id
$$;
COMMENT ON FUNCTION app_claim_due_notifications(timestamptz, integer) IS
  'Marks due, not yet enqueued notifications as enqueued and returns their scope and id (dispatch sweep, block B22b).';
REVOKE ALL ON FUNCTION app_claim_due_notifications(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_claim_due_notifications(timestamptz, integer) TO guestit_app;

-- The manage link of the booking page, or of any message (DR-74 b).
CREATE OR REPLACE FUNCTION app_resolve_manage_token(p_token_hash bytea)
RETURNS TABLE (organisation_id uuid, location_id uuid, reservation_id uuid, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT r.organisation_id, r.location_id, r.id, r.manage_token_expires_at
  FROM public.reservation r
  WHERE r.manage_token_hash = p_token_hash
  UNION ALL
  SELECT t.organisation_id, t.location_id, t.reservation_id, t.expires_at
  FROM public.reservation_manage_token t
  WHERE t.token_hash = p_token_hash
$$;

ALTER TABLE location ADD COLUMN sms_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN location.sms_enabled IS 'SMS to guests (decision B18; block B22b): off for every location until switched on; sending arrives in block B36.';

ALTER TABLE location_reservation_settings
  ADD COLUMN reminder_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN reminder_min_days integer NOT NULL DEFAULT 2,
  ADD COLUMN cancellation_email_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN waitlist_offer_email_enabled boolean NOT NULL DEFAULT true,
  ADD CONSTRAINT location_reservation_settings_reminder_days_check CHECK (reminder_min_days IN (1, 2, 3, 7));
COMMENT ON COLUMN location_reservation_settings.reminder_min_days IS 'A reminder goes 24 hours before arrival only for a booking made at least this many days ahead (DR-74 e).';

ALTER TABLE waitlist_entry
  ADD COLUMN email citext,
  ADD COLUMN language text NOT NULL DEFAULT 'nl',
  ADD CONSTRAINT waitlist_entry_email_check CHECK (email IS NULL OR length(email) BETWEEN 3 AND 254),
  ADD CONSTRAINT waitlist_entry_language_check CHECK (language IN ('nl', 'en'));
COMMENT ON COLUMN waitlist_entry.email IS 'For the "table free" e-mail (DR-74 i); personal data.';

-- migrate:down
ALTER TABLE waitlist_entry
  DROP CONSTRAINT IF EXISTS waitlist_entry_language_check,
  DROP CONSTRAINT IF EXISTS waitlist_entry_email_check,
  DROP COLUMN IF EXISTS language,
  DROP COLUMN IF EXISTS email;

ALTER TABLE location_reservation_settings
  DROP CONSTRAINT IF EXISTS location_reservation_settings_reminder_days_check,
  DROP COLUMN IF EXISTS waitlist_offer_email_enabled,
  DROP COLUMN IF EXISTS cancellation_email_enabled,
  DROP COLUMN IF EXISTS reminder_min_days,
  DROP COLUMN IF EXISTS reminder_enabled;

ALTER TABLE location DROP COLUMN IF EXISTS sms_enabled;

CREATE OR REPLACE FUNCTION app_resolve_manage_token(p_token_hash bytea)
RETURNS TABLE (organisation_id uuid, location_id uuid, reservation_id uuid, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT r.organisation_id, r.location_id, r.id, r.manage_token_expires_at
  FROM public.reservation r
  WHERE r.manage_token_hash = p_token_hash
$$;

DROP FUNCTION IF EXISTS app_claim_due_notifications(timestamptz, integer);
DROP TABLE IF EXISTS reservation_manage_token;
DROP TABLE IF EXISTS notification;
DROP TABLE IF EXISTS notification_template;
