-- Minimal audit and the email outbox (block B05; register DR-31, DR-32, DR-40).
--
-- 1. Forward:
--    - audit_event: tenant audit events (organisation_id NOT NULL, row-level
--      security), the fields of docs/database/DATA-MODEL.md § AuditEvent.
--      Block B07 adds partitioning, search, immutability tests and retention
--      without changing the write interface (DR-31).
--    - platform_audit_event: events without an organisation — a sign-in, a
--      failed sign-in for an unknown address, a password reset (DR-32).
--      Global; readable only by platform roles once they exist (B06/B27),
--      so the application role may only INSERT.
--    - email_outbox: emails queued in the same transaction as the change
--      that causes them (account locked, password reset). Delivery arrives
--      with the worker in block B07 and the provider in block B22 (DR-40).
--      A row names a template, a locale and a user — never a token or a
--      text: the reset token is minted when the email is sent, so it is
--      never stored in clear.
--    Both audit tables are append-only for the application role (INSERT;
--    SELECT on audit_event only).
-- 2. Backward compatibility: new tables only.
-- 3. Rollback: drops the three tables. Only safe before production data
--    exists; afterwards a roll-forward.
-- 4. Data volume: empty tables. 5. Locking: none on existing objects.
-- 6. Indexes: audit by organisation and time; platform audit by time;
--    outbox by pending state.
-- 7. Constraints: actor types and templates enumerated; JSON objects.
-- 8. Deployment order: migration before the code that uses it.
-- 9. Recoverability: one transaction (dbmate default).

-- migrate:up
CREATE TABLE audit_event (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid,
  actor_type text NOT NULL,
  actor_id uuid,
  occurred_at timestamptz NOT NULL,
  action text NOT NULL,
  entity_type text,
  entity_id uuid,
  before_json jsonb,
  after_json jsonb,
  reason text,
  correlation_id text,
  request_id text,
  CONSTRAINT audit_event_pkey PRIMARY KEY (id),
  CONSTRAINT audit_event_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT audit_event_location_id_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT audit_event_actor_type_check CHECK (actor_type IN ('staff', 'guest', 'system', 'import')),
  CONSTRAINT audit_event_action_check CHECK (action ~ '^[a-z]+(\.[a-z_]+)+$'),
  CONSTRAINT audit_event_json_check CHECK ((before_json IS NULL OR jsonb_typeof(before_json) = 'object')
                                           AND (after_json IS NULL OR jsonb_typeof(after_json) = 'object'))
);
COMMENT ON TABLE audit_event IS 'Append-only tenant audit (minimal in B05, DR-31; partitioning and retention in B07). Scope: organisation_id.';
CREATE INDEX audit_event_organisation_id_occurred_at_idx ON audit_event (organisation_id, occurred_at);

ALTER TABLE audit_event ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_event_tenant_isolation ON audit_event
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
              AND (app_current_location_id() IS NULL OR location_id IS NULL OR location_id = app_current_location_id()));

CREATE TABLE platform_audit_event (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  actor_type text NOT NULL,
  actor_id uuid,
  occurred_at timestamptz NOT NULL,
  action text NOT NULL,
  entity_type text,
  entity_id uuid,
  after_json jsonb,
  reason text,
  ip inet,
  correlation_id text,
  request_id text,
  CONSTRAINT platform_audit_event_pkey PRIMARY KEY (id),
  CONSTRAINT platform_audit_event_actor_type_check CHECK (actor_type IN ('staff', 'system', 'anonymous')),
  CONSTRAINT platform_audit_event_action_check CHECK (action ~ '^[a-z]+(\.[a-z_]+)+$'),
  CONSTRAINT platform_audit_event_after_json_check CHECK (after_json IS NULL OR jsonb_typeof(after_json) = 'object')
);
COMMENT ON TABLE platform_audit_event IS 'Append-only audit of events without an organisation (DR-32). Global; insert-only for the application role.';
CREATE INDEX platform_audit_event_occurred_at_idx ON platform_audit_event (occurred_at);

CREATE TABLE email_outbox (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  user_id uuid NOT NULL,
  template text NOT NULL,
  locale text NOT NULL,
  created_at timestamptz NOT NULL,
  sent_at timestamptz,
  correlation_id text,
  CONSTRAINT email_outbox_pkey PRIMARY KEY (id),
  CONSTRAINT email_outbox_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT email_outbox_template_check CHECK (template IN ('account_locked', 'password_reset')),
  CONSTRAINT email_outbox_locale_check CHECK (locale IN ('nl', 'en'))
);
COMMENT ON TABLE email_outbox IS 'Emails queued with the change that causes them; delivered from block B07 (DR-40). No tokens, no texts.';
CREATE INDEX email_outbox_pending_idx ON email_outbox (created_at) WHERE sent_at IS NULL;

-- Append-only audit; the outbox is written here and delivered by the worker (B07).
REVOKE UPDATE, DELETE ON audit_event FROM guestit_app;
REVOKE SELECT, UPDATE, DELETE ON platform_audit_event FROM guestit_app;
REVOKE SELECT, UPDATE, DELETE ON email_outbox FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS email_outbox;
DROP TABLE IF EXISTS platform_audit_event;
DROP TABLE IF EXISTS audit_event;
