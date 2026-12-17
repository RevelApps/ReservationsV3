-- migrate:up
-- FEAT-026 (O4, frequency cap): count a guest's campaign messages by the moment the sender queued them
-- (notification.created_at, the job's clock, ADR 0016) instead of marketing_recipient.updated_at, which the
-- app_set_updated_at trigger fills from the database clock. The cap window is computed from the job's clock,
-- so the two clocks must be the same one. Found by the concurrency suite (two campaigns at once both passed
-- a cap of one).
CREATE OR REPLACE FUNCTION app_marketing_sent_since(p_organisation_id uuid, p_since timestamptz)
RETURNS TABLE (guest_id uuid, sent bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT r.guest_id, count(*)
  FROM public.marketing_recipient r
  JOIN public.notification n
    ON n.marketing_recipient_id = r.id AND n.organisation_id = r.organisation_id
  WHERE r.organisation_id = p_organisation_id
    AND p_organisation_id = public.app_current_organisation_id()
    AND r.guest_id IS NOT NULL
    AND r.status = 'queued'
    AND n.created_at >= p_since
  GROUP BY r.guest_id
$$;
COMMENT ON FUNCTION app_marketing_sent_since(uuid, timestamptz) IS
  'FEAT-026: campaign messages queued per guest since a moment (by the sender''s clock), across the organisation in context (frequency cap); guest ids and counts only.';

-- migrate:down
CREATE OR REPLACE FUNCTION app_marketing_sent_since(p_organisation_id uuid, p_since timestamptz)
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
