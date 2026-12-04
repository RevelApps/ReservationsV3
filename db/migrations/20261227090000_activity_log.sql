-- migrate:up
-- FEAT-016 (handover-003; register DR-141, DR-150): the activity log in Reports.
--
-- 1. The permission "view activity log" (audit.activity_read), held by default
--    by the owner (organisation admin) and the managers (location manager,
--    reservation manager), and by the Guestit roles that already read the
--    audit (support, platform admin).
-- 2. Two indexes for the log of one location (AC-6: fast at 100,000 entries):
--    newest first with keyset paging on (occurred_at, id), and the same per
--    action for the kind filter. An index on the partitioned audit_event is
--    created on every monthly partition and on every partition made later.
--    Plain CREATE INDEX: no production data exists before launch (DR-106).
-- The audit stays append-only (REVOKE UPDATE, DELETE, TRUNCATE; block B07).

INSERT INTO permission (key, description) VALUES
  ('audit.activity_read', 'View the activity log: every change to a reservation, with who and when');

INSERT INTO role_permission (role_id, permission_key, with_reason)
SELECT r.id, 'audit.activity_read', false
FROM role r
WHERE r.organisation_id IS NULL
  AND r.key IN ('reservation_manager', 'location_manager', 'organisation_admin', 'support', 'platform_admin');

CREATE INDEX audit_event_location_log_idx
  ON audit_event (organisation_id, location_id, occurred_at DESC, id DESC)
  WHERE location_id IS NOT NULL;

CREATE INDEX audit_event_location_action_idx
  ON audit_event (organisation_id, location_id, action, occurred_at DESC)
  WHERE location_id IS NOT NULL;

-- migrate:down
DROP INDEX audit_event_location_action_idx;
DROP INDEX audit_event_location_log_idx;
DELETE FROM role_permission WHERE permission_key = 'audit.activity_read';
DELETE FROM permission WHERE key = 'audit.activity_read';
