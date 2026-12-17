-- FEAT-026 P3 (registers DR-165, DR-177): automations.
--
-- 1. marketing_automation: one row per location and kind (`win_back`,
--    `thank_you`), saved by the Automatisch tab. Off by default; switched on
--    with marketing.send (or submitted for approval while the organisation's
--    approval step is on). Its message is composed like a campaign: the e-mail
--    per language in the fixed layout, the SMS per language, one image, one
--    button. `channel` is email, sms or email_or_sms (e-mail first, SMS for a
--    guest who cannot be e-mailed: one message per guest per occurrence).
--    `days` is the condition (win-back: no visit for N days; thank-you: N days
--    after the first visit); the send window is a local time range.
--    `last_run_date` is the local date of the last evaluation (one per day).
-- 2. marketing_campaign gains automation_id and automation_run_date: each day
--    an automation has guests to message it creates one run per channel — a
--    campaign row that is never listed as a campaign — and the existing send
--    pipeline (dispatch, batch, consent re-check, frequency cap, quiet hours,
--    SMS budget, the one notification path, unsubscribe and click links,
--    attribution) sends it. One run per automation, date and channel.
-- 3. marketing_recipient gains automation_id and occurrence: one row per
--    guest per automation per occurrence (win-back: the date of the last
--    visit; thank-you: `first`), so a guest is never messaged twice for the
--    same reason, whatever the run.
-- 4. A SECURITY DEFINER function lists the locations with an automation on
--    (ids and zone only) for the hourly platform sweep.
--
-- Personal data: none new. Reversible: down drops the runs (their messages,
-- reports, link tokens and recipients) and the table; see the reasons there.

-- migrate:up
CREATE TABLE marketing_automation (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'off',
  channel text NOT NULL DEFAULT 'email',
  days smallint NOT NULL,
  window_start time NOT NULL DEFAULT '10:00',
  window_end time NOT NULL DEFAULT '18:00',
  default_language text NOT NULL,
  content jsonb NOT NULL DEFAULT '{}',
  sms_sender text,
  sms_content jsonb,
  image_asset_id uuid,
  cta jsonb NOT NULL DEFAULT '{"kind":"booking"}',
  enabled_at timestamptz,
  enabled_by uuid,
  submitted_at timestamptz,
  submitted_by uuid,
  last_run_date date,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT marketing_automation_pkey PRIMARY KEY (id),
  CONSTRAINT marketing_automation_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT marketing_automation_location_kind_key UNIQUE (location_id, kind),
  CONSTRAINT marketing_automation_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT marketing_automation_image_fkey FOREIGN KEY (image_asset_id) REFERENCES widget_asset (id) ON DELETE RESTRICT,
  CONSTRAINT marketing_automation_enabled_by_fkey FOREIGN KEY (enabled_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT marketing_automation_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT marketing_automation_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT marketing_automation_kind_check CHECK (kind IN ('win_back', 'thank_you')),
  CONSTRAINT marketing_automation_status_check CHECK (status IN ('off', 'awaiting_approval', 'on')),
  CONSTRAINT marketing_automation_channel_check CHECK (channel IN ('email', 'sms', 'email_or_sms')),
  CONSTRAINT marketing_automation_days_check CHECK (
    (kind = 'win_back' AND days BETWEEN 14 AND 730) OR (kind = 'thank_you' AND days BETWEEN 1 AND 14)),
  CONSTRAINT marketing_automation_window_check CHECK (window_start < window_end),
  CONSTRAINT marketing_automation_language_check CHECK (default_language IN ('nl', 'en', 'de', 'fr')),
  CONSTRAINT marketing_automation_content_check CHECK (jsonb_typeof(content) = 'object'),
  CONSTRAINT marketing_automation_sms_check CHECK (
    (channel = 'email') = (sms_content IS NULL)
    AND (sms_content IS NULL OR jsonb_typeof(sms_content) = 'object')
    AND (channel <> 'email' OR sms_sender IS NULL)
    AND (channel <> 'sms' OR image_asset_id IS NULL)),
  CONSTRAINT marketing_automation_sms_sender_check CHECK (
    sms_sender IS NULL OR (sms_sender ~ '^[A-Za-z0-9 ]{1,11}$' AND sms_sender ~ '[A-Za-z]')),
  CONSTRAINT marketing_automation_cta_check CHECK (jsonb_typeof(cta) = 'object' AND cta ? 'kind'),
  CONSTRAINT marketing_automation_enabled_check CHECK ((status = 'on') = (enabled_at IS NOT NULL)),
  CONSTRAINT marketing_automation_submitted_check CHECK ((status = 'awaiting_approval') = (submitted_at IS NOT NULL)),
  CONSTRAINT marketing_automation_version_check CHECK (version >= 1)
);
COMMENT ON TABLE marketing_automation IS
  'FEAT-026 P3: an automated marketing message of a location (win-back, thank-you after the first visit): off by default, its message composed like a campaign, its condition in days and its local send window. Each day with guests to message it creates a run (a marketing_campaign with automation_id). Scope: organisation_id, location_id.';
COMMENT ON COLUMN marketing_automation.channel IS
  'FEAT-026 P3: email, sms, or email_or_sms (e-mail to a guest who may be e-mailed, else SMS): one message per guest per occurrence.';
COMMENT ON COLUMN marketing_automation.last_run_date IS
  'FEAT-026 P3: the local date (location zone) of the last evaluation; an automation is evaluated once per local date, inside its send window.';
CREATE INDEX marketing_automation_organisation_idx ON marketing_automation (organisation_id);
CREATE INDEX marketing_automation_on_idx ON marketing_automation (location_id) WHERE status = 'on';
CREATE INDEX marketing_automation_image_idx ON marketing_automation (image_asset_id) WHERE image_asset_id IS NOT NULL;
CREATE INDEX marketing_automation_enabled_by_idx ON marketing_automation (enabled_by) WHERE enabled_by IS NOT NULL;
CREATE INDEX marketing_automation_submitted_by_idx ON marketing_automation (submitted_by) WHERE submitted_by IS NOT NULL;
CREATE INDEX marketing_automation_updated_by_idx ON marketing_automation (updated_by) WHERE updated_by IS NOT NULL;
ALTER TABLE marketing_automation ENABLE ROW LEVEL SECURITY;
CREATE POLICY marketing_automation_tenant_isolation ON marketing_automation
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE, TRUNCATE ON marketing_automation FROM guestit_app;

-- The runs: a campaign row per automation, local date and channel, sent by the existing pipeline.
ALTER TABLE marketing_campaign ADD COLUMN automation_id uuid;
ALTER TABLE marketing_campaign ADD COLUMN automation_run_date date;
ALTER TABLE marketing_campaign
  ADD CONSTRAINT marketing_campaign_automation_fkey FOREIGN KEY (location_id, automation_id)
    REFERENCES marketing_automation (location_id, id) ON DELETE RESTRICT;
ALTER TABLE marketing_campaign ADD CONSTRAINT marketing_campaign_automation_check CHECK (
  (automation_id IS NULL) = (automation_run_date IS NULL)
  AND (automation_id IS NULL OR (audience_id IS NULL AND status IN ('sending', 'sent', 'cancelled'))));
CREATE UNIQUE INDEX marketing_campaign_automation_run_key ON marketing_campaign (automation_id, automation_run_date, channel)
  WHERE automation_id IS NOT NULL;
COMMENT ON COLUMN marketing_campaign.automation_id IS
  'FEAT-026 P3: set on the run of an automation (never listed as a campaign); null for a campaign.';
COMMENT ON COLUMN marketing_campaign.automation_run_date IS
  'FEAT-026 P3: the local date of the automation run.';

-- One message per guest per automation per occurrence.
ALTER TABLE marketing_recipient ADD COLUMN automation_id uuid;
ALTER TABLE marketing_recipient ADD COLUMN occurrence text;
ALTER TABLE marketing_recipient
  ADD CONSTRAINT marketing_recipient_automation_fkey FOREIGN KEY (location_id, automation_id)
    REFERENCES marketing_automation (location_id, id) ON DELETE RESTRICT;
ALTER TABLE marketing_recipient ADD CONSTRAINT marketing_recipient_automation_check CHECK (
  (automation_id IS NULL) = (occurrence IS NULL)
  AND (automation_id IS NULL OR (guest_id IS NOT NULL AND char_length(occurrence) BETWEEN 1 AND 40)));
CREATE UNIQUE INDEX marketing_recipient_automation_key ON marketing_recipient (automation_id, guest_id, occurrence)
  WHERE automation_id IS NOT NULL;
COMMENT ON COLUMN marketing_recipient.occurrence IS
  'FEAT-026 P3: why an automation messaged the guest (win-back: the date of the last visit; thank-you: first); unique per automation and guest.';

-- The hourly sweep (platform job, no tenant context): the locations with an automation on; ids and zone only.
CREATE FUNCTION app_marketing_automation_locations()
RETURNS TABLE (organisation_id uuid, location_id uuid, timezone text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT a.organisation_id, a.location_id, l.timezone
  FROM public.marketing_automation a
  JOIN public.location l ON l.id = a.location_id
  WHERE a.status = 'on'
  ORDER BY a.organisation_id, a.location_id
$$;
COMMENT ON FUNCTION app_marketing_automation_locations() IS
  'FEAT-026 P3: the locations with a marketing automation switched on, for the hourly sweep; ids and zone only.';
REVOKE ALL ON FUNCTION app_marketing_automation_locations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_marketing_automation_locations() TO guestit_app;

-- migrate:down
DROP FUNCTION app_marketing_automation_locations();
-- Reason (MIGRATION-STANDARD): the runs of automations cannot exist without the table; their messages,
-- provider reports, link tokens and recipients are removed with them (the consent history stays untouched).
DELETE FROM delivery_event WHERE notification_id IN (
  SELECT n.id FROM notification n JOIN marketing_recipient r ON r.id = n.marketing_recipient_id
  JOIN marketing_campaign c ON c.id = r.campaign_id WHERE c.automation_id IS NOT NULL);
DELETE FROM notification WHERE marketing_recipient_id IN (
  SELECT r.id FROM marketing_recipient r JOIN marketing_campaign c ON c.id = r.campaign_id
  WHERE c.automation_id IS NOT NULL);
DELETE FROM marketing_unsubscribe_token WHERE recipient_id IN (
  SELECT r.id FROM marketing_recipient r JOIN marketing_campaign c ON c.id = r.campaign_id
  WHERE c.automation_id IS NOT NULL);
DELETE FROM marketing_recipient WHERE campaign_id IN (SELECT id FROM marketing_campaign WHERE automation_id IS NOT NULL);
DELETE FROM marketing_campaign WHERE automation_id IS NOT NULL;
DROP INDEX marketing_recipient_automation_key;
ALTER TABLE marketing_recipient DROP CONSTRAINT marketing_recipient_automation_check;
ALTER TABLE marketing_recipient DROP CONSTRAINT marketing_recipient_automation_fkey;
ALTER TABLE marketing_recipient DROP COLUMN occurrence;
ALTER TABLE marketing_recipient DROP COLUMN automation_id;
DROP INDEX marketing_campaign_automation_run_key;
ALTER TABLE marketing_campaign DROP CONSTRAINT marketing_campaign_automation_check;
ALTER TABLE marketing_campaign DROP CONSTRAINT marketing_campaign_automation_fkey;
ALTER TABLE marketing_campaign DROP COLUMN automation_run_date;
ALTER TABLE marketing_campaign DROP COLUMN automation_id;
-- Reason (MIGRATION-STANDARD): the automations' settings and texts are not kept without the feature.
DROP TABLE marketing_automation;
