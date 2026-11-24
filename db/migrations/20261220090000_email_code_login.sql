-- migrate:up
-- Owner-requested passwordless Book login (2026-11-23). Expand: legacy
-- password sessions keep their lifetime. Email sessions have a hard 7-day
-- maximum, or 12 hours without remember. No raw code is stored or queued.
-- Brief locks on session/email_outbox/auth_attempt for additive columns/checks.
ALTER TABLE session ADD COLUMN persistent boolean NOT NULL DEFAULT true;
ALTER TABLE registration ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE session DROP CONSTRAINT session_auth_method_check,
  ADD CONSTRAINT session_auth_method_check CHECK (auth_method IN ('password', 'pin', 'email'));
ALTER TABLE session ADD CONSTRAINT session_email_lifetime_check CHECK
  (auth_method <> 'email' OR absolute_expires_at <= created_at +
    CASE WHEN persistent THEN interval '7 days' ELSE interval '12 hours' END);

CREATE TABLE email_code_challenge (
  id uuid PRIMARY KEY DEFAULT app_uuid_v7(),
  user_id uuid REFERENCES user_ (id) ON DELETE RESTRICT,
  session_id uuid REFERENCES session (id) ON DELETE RESTRICT,
  email_hash bytea NOT NULL CHECK (length(email_hash) = 32),
  browser_hash bytea NOT NULL CHECK (length(browser_hash) = 32),
  -- SHA-256 of the requesting IP: the resend limit is per address and network,
  -- so a stranger elsewhere cannot use up another person's codes (review 2026-11-24).
  ip_hash bytea NOT NULL CHECK (length(ip_hash) = 32),
  purpose text NOT NULL CHECK (purpose IN ('login', 'step_up')),
  code_hash text,
  persistent boolean NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT email_code_expiry_check CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes'),
  CONSTRAINT email_code_session_check CHECK ((purpose = 'step_up') = (session_id IS NOT NULL))
);
COMMENT ON TABLE email_code_challenge IS 'Global identity proof before tenant selection; browser-bound, single-use email code. Argon2id hash minted by the mail worker, never raw code. Null user rows give unknown addresses the same public response.';
CREATE INDEX email_code_address_idx ON email_code_challenge (email_hash, created_at);
CREATE INDEX email_code_user_idx ON email_code_challenge (user_id, created_at) WHERE user_id IS NOT NULL;
CREATE INDEX email_code_expiry_idx ON email_code_challenge (expires_at);
REVOKE DELETE ON email_code_challenge FROM guestit_app;

ALTER TABLE auth_attempt DROP CONSTRAINT auth_attempt_kind_check,
  ADD CONSTRAINT auth_attempt_kind_check CHECK (kind IN ('login', 'password_forgot', 'password_reset', 'step_up', 'pin_switch', 'invitation_accept', 'email_code_request', 'email_code_verify'));
ALTER TABLE email_outbox ADD COLUMN challenge_id uuid REFERENCES email_code_challenge (id) ON DELETE RESTRICT;
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_template_check,
  ADD CONSTRAINT email_outbox_template_check CHECK (template IN ('account_locked', 'password_reset', 'invitation', 'registration_verify', 'registration_exists', 'registration_access_request', 'trial_ending', 'trial_grace', 'trial_read_only', 'trial_deletion_notice', 'login_code'));

-- migrate:down
-- Roll back before enabling email login. Existing email sessions are evidence:
-- old binaries cannot use them; NOT VALID preserves rows for inspection.
-- Passwordless registrations cannot be represented by the old application;
-- intentionally refuse rollback with such data instead of inventing passwords.
ALTER TABLE registration ALTER COLUMN password_hash SET NOT NULL;
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_template_check,
  ADD CONSTRAINT email_outbox_template_check CHECK (template IN ('account_locked', 'password_reset', 'invitation', 'registration_verify', 'registration_exists', 'registration_access_request', 'trial_ending', 'trial_grace', 'trial_read_only', 'trial_deletion_notice')) NOT VALID;
ALTER TABLE email_outbox DROP COLUMN challenge_id;
DROP TABLE email_code_challenge;
ALTER TABLE auth_attempt DROP CONSTRAINT auth_attempt_kind_check,
  ADD CONSTRAINT auth_attempt_kind_check CHECK (kind IN ('login', 'password_forgot', 'password_reset', 'step_up', 'pin_switch', 'invitation_accept')) NOT VALID;
ALTER TABLE session DROP CONSTRAINT session_email_lifetime_check;
ALTER TABLE session DROP CONSTRAINT session_auth_method_check,
  ADD CONSTRAINT session_auth_method_check CHECK (auth_method IN ('password', 'pin')) NOT VALID;
ALTER TABLE session DROP COLUMN persistent;
