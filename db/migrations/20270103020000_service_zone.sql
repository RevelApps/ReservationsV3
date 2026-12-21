-- migrate:up
-- DR-191 (A): the zones a service may seat guests in. No rows for a service =
-- every zone, so every existing location keeps behaving exactly as before.
--
-- When a service has rows, the one constraint engine offers only those zones
-- for an arrival that belongs to that service: online availability, holds,
-- the server's table choice, the optimizer and its recommendations, the
-- waiting list and staff moves. Staff may still seat a booking in another
-- zone as an override (`service-zone`, with `reservation.overbook` and a
-- reason, audited), as for the reservation type's zone rule (DR-139).
--
-- Editing the links never touches a reservation (PRODUCT-DECISIONS § 6): the
-- rule is read when a reservation is created, or when a change moves its
-- seat, zone or arrival. A zone is archived, never deleted, so a link naming
-- it stays (the RESTRICT is the second lock): archiving a zone never empties
-- a service's set, which would silently widen it to every zone; an archived
-- zone is refused by the engine anyway, and the zone-removal undo finds its
-- links intact. A service is archived, never deleted (CASCADE for safety).
--
-- Expand only: a new table. Backward compatibility: the previous application
-- version never reads it. Locking: new table only. Deployment order:
-- migration first. Down drops the table and the links with it.
CREATE TABLE service_zone (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  service_id uuid NOT NULL,
  zone_id uuid NOT NULL,
  CONSTRAINT service_zone_pkey PRIMARY KEY (service_id, zone_id),
  CONSTRAINT service_zone_service_fkey FOREIGN KEY (service_id) REFERENCES service (id) ON DELETE CASCADE,
  CONSTRAINT service_zone_zone_fkey FOREIGN KEY (location_id, zone_id)
    REFERENCES zone (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT service_zone_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT
);
COMMENT ON TABLE service_zone IS 'DR-191 (A): the zones a service may seat guests in; no rows = every zone. Scope: organisation_id + location_id.';
CREATE INDEX service_zone_zone_idx ON service_zone (location_id, zone_id);
CREATE INDEX service_zone_organisation_idx ON service_zone (organisation_id);
ALTER TABLE service_zone ENABLE ROW LEVEL SECURITY;
CREATE POLICY service_zone_tenant_isolation ON service_zone
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

-- migrate:down
DROP TABLE service_zone;
