-- DR-198 (FEAT-038): a soft online minimum per location. When no table or
-- combination that takes the party by its own minimum is free for the stay,
-- an online party may get a table whose minimum it is below, if that leaves at
-- most soft_minimum_extra_seats empty seats. NULL = off (the minimum stays
-- hard online, DR-58). Expand-only: one nullable column, no backfill.

-- migrate:up
ALTER TABLE location_capacity_settings ADD COLUMN soft_minimum_extra_seats integer;
ALTER TABLE location_capacity_settings ADD CONSTRAINT location_capacity_settings_soft_minimum_check
  CHECK (soft_minimum_extra_seats IS NULL OR soft_minimum_extra_seats BETWEEN 1 AND 4);
COMMENT ON COLUMN location_capacity_settings.soft_minimum_extra_seats IS 'DR-198: online, below a minimum only when no table that takes the party by its minimum is free, with at most this many empty seats; NULL = off.';

-- migrate:down
ALTER TABLE location_capacity_settings DROP CONSTRAINT location_capacity_settings_soft_minimum_check;
ALTER TABLE location_capacity_settings DROP COLUMN soft_minimum_extra_seats;
