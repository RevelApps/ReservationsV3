-- FEAT-024 P10 (prototype v48 `SCR.reviews`; register DR-161 af): the
-- reviews guests leave after their visit, collected by Guestit itself.
--
-- The review request e-mail (FEAT-019 item 7) carries a "Rate your visit"
-- button that opens the guest's own review page through the reservation's
-- manage token. One review per reservation: a score 1–5, what was good and
-- what could be better (four fixed topics), an optional text. Staff can
-- write a reply. The text and the reply are personal data: guest retention
-- and staff "Delete" clear them (redacted_at), the score stays for the
-- figures. Nothing is ever sent to Google or another portal (integrations
-- are inbound only).
--
-- Reversible: down drops the table.

-- migrate:up
CREATE TABLE guest_review (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  guest_id uuid,
  score smallint NOT NULL,
  liked text[] NOT NULL DEFAULT '{}',
  disliked text[] NOT NULL DEFAULT '{}',
  body text,
  reply text,
  replied_at timestamptz,
  replied_by uuid,
  redacted_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT guest_review_pkey PRIMARY KEY (id),
  CONSTRAINT guest_review_reservation_key UNIQUE (reservation_id),
  CONSTRAINT guest_review_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT guest_review_reservation_fkey FOREIGN KEY (reservation_id) REFERENCES reservation (id) ON DELETE RESTRICT,
  CONSTRAINT guest_review_guest_fkey FOREIGN KEY (guest_id) REFERENCES guest (id) ON DELETE RESTRICT,
  CONSTRAINT guest_review_replied_by_fkey FOREIGN KEY (replied_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT guest_review_score_check CHECK (score BETWEEN 1 AND 5),
  CONSTRAINT guest_review_liked_check CHECK (liked <@ ARRAY['service', 'food', 'waiting', 'atmosphere']::text[]),
  CONSTRAINT guest_review_disliked_check CHECK (disliked <@ ARRAY['service', 'food', 'waiting', 'atmosphere']::text[]),
  CONSTRAINT guest_review_topics_check CHECK (NOT (liked && disliked)),
  CONSTRAINT guest_review_body_check CHECK (body IS NULL OR char_length(body) BETWEEN 1 AND 2000),
  CONSTRAINT guest_review_reply_check CHECK (reply IS NULL OR char_length(reply) BETWEEN 1 AND 2000),
  CONSTRAINT guest_review_replied_check CHECK ((reply IS NULL) = (replied_at IS NULL) OR redacted_at IS NOT NULL),
  CONSTRAINT guest_review_version_check CHECK (version >= 1)
);
COMMENT ON TABLE guest_review IS
  'FEAT-024 P10: a guest''s review of a visit, collected through the review request (DR-161 af). Scope: organisation_id, location_id.';
CREATE INDEX guest_review_location_idx ON guest_review (location_id, created_at DESC);
CREATE INDEX guest_review_organisation_idx ON guest_review (organisation_id);
CREATE INDEX guest_review_guest_idx ON guest_review (guest_id) WHERE guest_id IS NOT NULL;
CREATE INDEX guest_review_replied_by_idx ON guest_review (replied_by) WHERE replied_by IS NOT NULL;
ALTER TABLE guest_review ENABLE ROW LEVEL SECURITY;
CREATE POLICY guest_review_tenant_isolation ON guest_review
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON guest_review FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS guest_review;
