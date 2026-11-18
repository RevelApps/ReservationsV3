-- migrate:up
-- Block B28a — self-registration and the trial record (FEAT-002; ONB-001 to
-- ONB-007, ONB-008 data; decisions B1, B4, B5; register DR-81, DR-11).
--
-- Expand only; existing rows keep their meaning.
--   registration — a public sign-up before anything else exists: the
--     restaurant, the registrant, their chosen password (Argon2id hash) and
--     the state of the email link. No organisation, location, user or
--     membership exists until the address is verified (FEAT-002 § 7). The link
--     token is minted by the worker when the email is sent; only its SHA-256
--     hash rests here (like one_time_token, DR-40). Each sign-up is its own row
--     with its own password, so a second sign-up for the same address cannot
--     change the password of the first. Not deleted by the application:
--     expired rows are cleaned up by block B28b, switched off until approved.
--   trial_state — one row per organisation (DATA-MODEL § TrialState): a
--     self-registered organisation starts `trial` at verification with its
--     30 + 7 + 90 day boundaries; every other organisation is `active`
--     (DR-81 d). The states move with block B28b's lifecycle job; block B28a
--     only converts (`trial`, `grace`, `read_only` → `active`).
--   email_outbox — an email can now go to a registration instead of a user
--     (the verification link), and three templates are added.
--   public_request — two kinds for the sign-up routes' limits.
--   app_admin_organisations — also returns the trial and a self-registered
--     duplicate's reason; app_user_trials, app_registration_matches,
--     app_free_slug — narrow SECURITY DEFINER reads for /me, the duplicate
--     choice and the slugs of a new organisation.
-- Backward compatibility: the previous application version never reads the
-- new objects; email_outbox.user_id stays set for every existing row.
-- Locking: email_outbox and public_request take a brief ACCESS EXCLUSIVE lock
-- for their constraint changes (small tables). Reversible: down drops the new
-- objects; it removes emails addressed to a registration (rows the previous
-- version cannot send).

CREATE TABLE registration (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  email citext NOT NULL,
  name text NOT NULL,
  locale text NOT NULL,
  password_hash text NOT NULL,
  restaurant_name text NOT NULL,
  town text NOT NULL,
  country text NOT NULL,
  timezone text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  token_hash bytea,
  expires_at timestamptz NOT NULL,
  verified_at timestamptz,
  matches uuid[] NOT NULL DEFAULT '{}',
  duplicate_reason text,
  access_requested_for uuid,
  organisation_id uuid,
  user_id uuid,
  provisioned_at timestamptz,
  ip inet,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT registration_pkey PRIMARY KEY (id),
  CONSTRAINT registration_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE SET NULL,
  CONSTRAINT registration_user_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT registration_access_requested_for_fkey FOREIGN KEY (access_requested_for)
    REFERENCES organisation (id) ON DELETE SET NULL,
  CONSTRAINT registration_status_check CHECK (status IN ('pending', 'verified', 'provisioned', 'access_requested')),
  CONSTRAINT registration_locale_check CHECK (locale IN ('nl', 'en')),
  CONSTRAINT registration_email_check CHECK (length(email::text) BETWEEN 3 AND 254),
  CONSTRAINT registration_name_check CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT registration_restaurant_name_check CHECK (length(btrim(restaurant_name)) BETWEEN 1 AND 200),
  CONSTRAINT registration_town_check CHECK (length(btrim(town)) BETWEEN 1 AND 100),
  CONSTRAINT registration_country_check CHECK (country ~ '^[A-Z]{2}$'),
  CONSTRAINT registration_timezone_check CHECK (timezone = 'UTC' OR timezone ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+)+$'),
  CONSTRAINT registration_verified_check CHECK ((status = 'pending') = (verified_at IS NULL)),
  CONSTRAINT registration_provisioned_check CHECK ((status = 'provisioned') = (provisioned_at IS NOT NULL)),
  CONSTRAINT registration_duplicate_reason_check
    CHECK (duplicate_reason IS NULL OR char_length(btrim(duplicate_reason)) BETWEEN 5 AND 500)
);
COMMENT ON TABLE registration IS 'A public sign-up (FEAT-002; block B28a): the restaurant, the registrant and their password hash, before any tenant exists. Global (no tenant scope): the organisation is created only after the address is verified. The link token is stored as its SHA-256 hash, minted when the email is sent.';
COMMENT ON COLUMN registration.matches IS 'Organisations the duplicate check found at verification (name and town); the registrant may ask one of them for access (DR-81 c).';
COMMENT ON COLUMN registration.ip IS 'The sign-up''s IP address, for the provisioning cap per IP (ONB-007). Cleaned up with the row (block B28b).';
CREATE UNIQUE INDEX registration_token_hash_key ON registration (token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX registration_email_created_at_idx ON registration (email, created_at);
CREATE INDEX registration_ip_provisioned_at_idx ON registration (ip, provisioned_at) WHERE provisioned_at IS NOT NULL;
CREATE INDEX registration_organisation_id_idx ON registration (organisation_id) WHERE organisation_id IS NOT NULL;
CREATE TRIGGER registration_set_updated_at BEFORE UPDATE ON registration
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
REVOKE DELETE ON registration FROM guestit_app;

CREATE TABLE trial_state (
  organisation_id uuid NOT NULL,
  state text NOT NULL,
  verified_at timestamptz,
  trial_ends_at timestamptz,
  grace_ends_at timestamptz,
  deletion_due_at timestamptz,
  notices jsonb NOT NULL DEFAULT '{}'::jsonb,
  converted_at timestamptz,
  converted_by uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trial_state_pkey PRIMARY KEY (organisation_id),
  CONSTRAINT trial_state_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE CASCADE,
  CONSTRAINT trial_state_converted_by_fkey FOREIGN KEY (converted_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT trial_state_state_check
    CHECK (state IN ('trial', 'grace', 'read_only', 'active', 'deletion_scheduled', 'deleted')),
  CONSTRAINT trial_state_boundaries_check
    CHECK ((verified_at IS NULL) = (trial_ends_at IS NULL)
           AND (trial_ends_at IS NULL) = (grace_ends_at IS NULL)
           AND (grace_ends_at IS NULL) = (deletion_due_at IS NULL)
           AND (trial_ends_at IS NULL OR (verified_at < trial_ends_at AND trial_ends_at < grace_ends_at
                                          AND grace_ends_at < deletion_due_at))),
  CONSTRAINT trial_state_trial_has_boundaries_check CHECK (state = 'active' OR trial_ends_at IS NOT NULL),
  CONSTRAINT trial_state_converted_check
    CHECK ((converted_at IS NULL) = (converted_by IS NULL) AND (converted_at IS NULL OR state = 'active')),
  CONSTRAINT trial_state_notices_check CHECK (jsonb_typeof(notices) = 'object'),
  CONSTRAINT trial_state_version_check CHECK (version >= 1)
);
COMMENT ON TABLE trial_state IS 'The trial of an organisation (decisions B5, B9; DATA-MODEL § TrialState; block B28a): a self-registered organisation starts trial at verification (30 days, then 7 days of grace, then read-only; deletion due 90 days after the grace period); every other organisation is active. A platform_admin converts. Scope: organisation_id.';
CREATE TRIGGER trial_state_set_updated_at BEFORE UPDATE ON trial_state
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE trial_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY trial_state_tenant_isolation ON trial_state
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());
REVOKE DELETE ON trial_state FROM guestit_app;

-- Every organisation that exists today is a customer (DR-81 d).
INSERT INTO trial_state (organisation_id, state) SELECT id, 'active' FROM organisation;

-- Emails to a registration (the verification link) and the three new templates.
ALTER TABLE email_outbox
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN registration_id uuid,
  ADD CONSTRAINT email_outbox_registration_fkey FOREIGN KEY (registration_id) REFERENCES registration (id),
  ADD CONSTRAINT email_outbox_recipient_check CHECK (user_id IS NOT NULL OR registration_id IS NOT NULL),
  DROP CONSTRAINT email_outbox_template_check,
  ADD CONSTRAINT email_outbox_template_check CHECK (template IN (
    'account_locked', 'password_reset', 'invitation',
    'registration_verify', 'registration_exists', 'registration_access_request')),
  DROP CONSTRAINT email_outbox_discard_reason_check,
  ADD CONSTRAINT email_outbox_discard_reason_check
    CHECK (discard_reason IS NULL OR discard_reason IN ('user_inactive', 'invitation_not_pending', 'registration_closed'));
CREATE INDEX email_outbox_registration_id_idx ON email_outbox (registration_id) WHERE registration_id IS NOT NULL;

ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel', 'signup', 'signup_verify'));

-- The console's organisation list, now with the trial (block B28a).
DROP FUNCTION app_admin_organisations();
CREATE FUNCTION app_admin_organisations()
RETURNS TABLE (id uuid, name text, slug text, country text, onboarding_channel text, created_at timestamptz,
               archived_at timestamptz, location_count integer, first_location_id uuid, town text,
               owner_email text, owner_status text, trial_state text, trial_ends_at timestamptz,
               grace_ends_at timestamptz, deletion_due_at timestamptz, converted_at timestamptz,
               trial_version integer, duplicate_reason text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT o.id, o.name, o.slug::text, o.country, o.onboarding_channel, o.created_at, o.archived_at,
    (SELECT count(*)::int FROM public.location l WHERE l.organisation_id = o.id AND l.archived_at IS NULL),
    first.id, first.town,
    owner.email::text, owner.status,
    t.state, t.trial_ends_at, t.grace_ends_at, t.deletion_due_at, t.converted_at, t.version,
    (SELECT r.duplicate_reason FROM public.registration r WHERE r.organisation_id = o.id LIMIT 1)
  FROM public.organisation o
  LEFT JOIN public.trial_state t ON t.organisation_id = o.id
  LEFT JOIN LATERAL (
    SELECT l.id, l.town FROM public.location l WHERE l.organisation_id = o.id ORDER BY l.created_at, l.id LIMIT 1
  ) first ON true
  LEFT JOIN LATERAL (
    SELECT u.email, m.status FROM public.membership m
    JOIN public.user_ u ON u.id = m.user_id
    JOIN public.role r ON r.id = m.role_id AND r.key = 'organisation_admin'
    WHERE m.organisation_id = o.id AND m.status <> 'revoked'
    ORDER BY m.created_at, m.id LIMIT 1
  ) owner ON true
  ORDER BY o.created_at DESC, o.id
$$;
COMMENT ON FUNCTION app_admin_organisations() IS
  'Every organisation with its first location, owner and trial, for the Guestit Admin console (organisation.read).';
REVOKE ALL ON FUNCTION app_admin_organisations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_organisations() TO guestit_app;

-- The trials a user's organisations are in, for the staff app's banner (GET /me); active ones are left out.
CREATE FUNCTION app_user_trials(p_user_id uuid)
RETURNS TABLE (organisation_id uuid, state text, trial_ends_at timestamptz, grace_ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT t.organisation_id, t.state, t.trial_ends_at, t.grace_ends_at
  FROM public.trial_state t
  JOIN public.membership m ON m.organisation_id = t.organisation_id AND m.user_id = p_user_id AND m.status = 'active'
  WHERE t.state <> 'active'
  ORDER BY t.organisation_id
$$;
COMMENT ON FUNCTION app_user_trials(uuid) IS 'The non-active trials of the organisations a user is an active member of (block B28a; GET /me).';
REVOKE ALL ON FUNCTION app_user_trials(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_user_trials(uuid) TO guestit_app;

-- Name and town of the organisations a verified registrant's restaurant resembles (DR-81 c): public business data only.
CREATE FUNCTION app_registration_matches(p_ids uuid[])
RETURNS TABLE (id uuid, name text, town text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT o.id, o.name, first.town
  FROM public.organisation o
  LEFT JOIN LATERAL (
    SELECT l.town FROM public.location l WHERE l.organisation_id = o.id ORDER BY l.created_at, l.id LIMIT 1
  ) first ON true
  WHERE o.id = ANY (p_ids) AND o.archived_at IS NULL
  ORDER BY o.name, o.id
$$;
COMMENT ON FUNCTION app_registration_matches(uuid[]) IS 'Name and first town of the given organisations, for the duplicate choice of a verified registration (block B28a; DR-81 c).';
REVOKE ALL ON FUNCTION app_registration_matches(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_registration_matches(uuid[]) TO guestit_app;

-- A free organisation slug or public booking slug for a self-registered restaurant: the base, else base-2, base-3, …
CREATE FUNCTION app_free_slug(p_kind text, p_base text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  candidate text := p_base;
  n integer := 1;
BEGIN
  IF p_kind NOT IN ('organisation', 'public') THEN
    RAISE EXCEPTION 'app_free_slug: unknown kind %', p_kind;
  END IF;
  LOOP
    IF p_kind = 'organisation' THEN
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.organisation o WHERE o.slug = candidate);
    ELSE
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.location l WHERE l.public_slug = candidate);
    END IF;
    n := n + 1;
    candidate := left(p_base, 63 - length(n::text) - 1) || '-' || n::text;
  END LOOP;
  RETURN candidate;
END
$$;
COMMENT ON FUNCTION app_free_slug(text, text) IS 'The first free organisation or public slug from a base (block B28a); answers a slug, never whose it is.';
REVOKE ALL ON FUNCTION app_free_slug(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_free_slug(text, text) TO guestit_app;

-- migrate:down
DROP FUNCTION app_free_slug(text, text);
DROP FUNCTION app_registration_matches(uuid[]);
DROP FUNCTION app_user_trials(uuid);
DROP FUNCTION app_admin_organisations();
CREATE FUNCTION app_admin_organisations()
RETURNS TABLE (id uuid, name text, slug text, country text, onboarding_channel text, created_at timestamptz,
               archived_at timestamptz, location_count integer, first_location_id uuid, town text,
               owner_email text, owner_status text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT o.id, o.name, o.slug::text, o.country, o.onboarding_channel, o.created_at, o.archived_at,
    (SELECT count(*)::int FROM public.location l WHERE l.organisation_id = o.id AND l.archived_at IS NULL),
    first.id, first.town,
    owner.email::text, owner.status
  FROM public.organisation o
  LEFT JOIN LATERAL (
    SELECT l.id, l.town FROM public.location l WHERE l.organisation_id = o.id ORDER BY l.created_at, l.id LIMIT 1
  ) first ON true
  LEFT JOIN LATERAL (
    SELECT u.email, m.status FROM public.membership m
    JOIN public.user_ u ON u.id = m.user_id
    JOIN public.role r ON r.id = m.role_id AND r.key = 'organisation_admin'
    WHERE m.organisation_id = o.id AND m.status <> 'revoked'
    ORDER BY m.created_at, m.id LIMIT 1
  ) owner ON true
  ORDER BY o.created_at DESC, o.id
$$;
COMMENT ON FUNCTION app_admin_organisations() IS
  'Every organisation with its first location and owner, for the Guestit Admin console (organisation.read).';
REVOKE ALL ON FUNCTION app_admin_organisations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_admin_organisations() TO guestit_app;

DELETE FROM public_request WHERE kind IN ('signup', 'signup_verify');
ALTER TABLE public_request
  DROP CONSTRAINT public_request_kind_check,
  ADD CONSTRAINT public_request_kind_check
    CHECK (kind IN ('availability', 'hold', 'reservation', 'manage_view', 'manage_cancel'));

-- Emails to a registration cannot be sent by the previous version (no user to address).
DELETE FROM email_outbox WHERE user_id IS NULL;
ALTER TABLE email_outbox
  DROP CONSTRAINT email_outbox_discard_reason_check,
  ADD CONSTRAINT email_outbox_discard_reason_check
    CHECK (discard_reason IS NULL OR discard_reason IN ('user_inactive', 'invitation_not_pending')) NOT VALID,
  DROP CONSTRAINT email_outbox_template_check,
  ADD CONSTRAINT email_outbox_template_check
    CHECK (template IN ('account_locked', 'password_reset', 'invitation')) NOT VALID,
  DROP CONSTRAINT email_outbox_recipient_check,
  DROP CONSTRAINT email_outbox_registration_fkey,
  DROP COLUMN registration_id,
  ALTER COLUMN user_id SET NOT NULL;

DROP TABLE trial_state;
DROP TABLE registration;
