-- FEAT-017, FEAT-014 item 7: Messages — guest conversations and staff replies
-- (handover-003; register DR-145, DR-155).
--
-- guest_message holds one message of a conversation with a guest at a
-- location: an inbound text message the guest sent (stored by the messaging
-- webhook; an opt-out word stays a consent event only) or a reply staff wrote.
-- A reply is sent by the one notification sender: its notification row has the
-- template 'staff_reply' and links here; the text is stored once, here, and is
-- personal data — it is deleted with the guest profile. The guest's own number
-- is stored to answer on it; screens and logs show it masked.
-- A guest merge moves the merged guest's messages to the survivor and records
-- them (guest_merge.moved_message_ids), so its undo moves exactly these back;
-- guest retention deletes the messages of an anonymised guest.
-- Reversible: down drops the table, the column and the 'staff_reply'
-- notifications.

-- migrate:up
CREATE TABLE guest_message (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  guest_id uuid NOT NULL,
  reservation_id uuid,
  direction text NOT NULL,
  channel text NOT NULL,
  body text NOT NULL,
  address text NOT NULL,
  provider text,
  provider_event_id text,
  notification_id uuid,
  sent_by uuid,
  occurred_at timestamptz NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT guest_message_pkey PRIMARY KEY (id),
  CONSTRAINT guest_message_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT guest_message_guest_fkey FOREIGN KEY (guest_id) REFERENCES guest (id) ON DELETE CASCADE,
  CONSTRAINT guest_message_reservation_fkey FOREIGN KEY (location_id, reservation_id)
    REFERENCES reservation (location_id, id) ON DELETE SET NULL (reservation_id),
  CONSTRAINT guest_message_notification_fkey FOREIGN KEY (location_id, notification_id)
    REFERENCES notification (location_id, id) ON DELETE SET NULL (notification_id),
  CONSTRAINT guest_message_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT guest_message_direction_check CHECK (direction IN ('in', 'out')),
  CONSTRAINT guest_message_channel_check CHECK (channel IN ('sms', 'email')),
  CONSTRAINT guest_message_body_check CHECK (length(body) BETWEEN 1 AND 2000),
  -- An inbound message comes from a provider event; a reply has its notification and its writer.
  CONSTRAINT guest_message_in_check CHECK (direction <> 'in' OR (provider IS NOT NULL AND provider_event_id IS NOT NULL)),
  CONSTRAINT guest_message_out_check CHECK (direction <> 'out' OR read_at IS NULL),
  CONSTRAINT guest_message_event_key UNIQUE (organisation_id, provider, provider_event_id)
);
COMMENT ON TABLE guest_message IS
  'FEAT-017 / FEAT-014 item 7: one message of a guest conversation — inbound text or staff reply (DR-145, DR-155). Personal data; deleted with the guest. Scope: organisation_id, location_id.';
CREATE INDEX guest_message_conversation_idx ON guest_message (location_id, guest_id, occurred_at DESC);
CREATE INDEX guest_message_unread_idx ON guest_message (location_id) WHERE direction = 'in' AND read_at IS NULL;
CREATE INDEX guest_message_guest_idx ON guest_message (guest_id);
CREATE INDEX guest_message_reservation_idx ON guest_message (reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX guest_message_notification_idx ON guest_message (notification_id) WHERE notification_id IS NOT NULL;
CREATE INDEX guest_message_sent_by_idx ON guest_message (sent_by) WHERE sent_by IS NOT NULL;
ALTER TABLE guest_message ENABLE ROW LEVEL SECURITY;
CREATE POLICY guest_message_tenant_isolation ON guest_message
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

ALTER TABLE guest_merge
  ADD COLUMN moved_message_ids uuid[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN guest_merge.moved_message_ids IS 'Guest messages re-pointed to the target by this merge; the undo moves exactly these back (FEAT-017, DR-155).';

-- A staff reply is a notification of its own kind, outside the editable templates.
ALTER TABLE notification DROP CONSTRAINT notification_template_check;
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request', 'staff_reply')) NOT VALID;
ALTER TABLE notification VALIDATE CONSTRAINT notification_template_check;

-- migrate:down
ALTER TABLE guest_merge DROP COLUMN moved_message_ids;
DROP TABLE guest_message;
ALTER TABLE notification DROP CONSTRAINT notification_template_check;
DELETE FROM notification WHERE template = 'staff_reply';
ALTER TABLE notification ADD CONSTRAINT notification_template_check CHECK (template IN (
  'confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer',
  'change', 'review_request'));
