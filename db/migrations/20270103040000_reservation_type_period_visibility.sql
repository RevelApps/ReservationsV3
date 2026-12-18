-- migrate:up
-- DR-191 (K): a date period and a visibility per reservation type.
--
-- valid_from / valid_until: the dates the type is offered, both inclusive, on
-- the location's calendar (the arrival's local date); null = no limit on that
-- side. Online, availability and the booking page offer the type only inside
-- the period; staff may book outside it as an override (`type-period`, with a
-- reason, audited). Bookings that already carry the type stay valid.
--
-- visibility: `public` (default, as before) or `staff` — never offered on the
-- public booking page or in public availability, always in the staff form; a
-- staff type does not count for the widget's type question.
--
-- Expand only: nullable columns and a column with a constant default, so every
-- existing type keeps today's behaviour. Backward compatibility: the previous
-- application version never reads them. Locking: metadata-only ADD COLUMN.
-- Deployment order: migration first. Down drops the columns (periods and
-- staff-only marks are lost; every type is public and unlimited again).
ALTER TABLE reservation_type ADD COLUMN valid_from date;
ALTER TABLE reservation_type ADD COLUMN valid_until date;
ALTER TABLE reservation_type ADD COLUMN visibility text NOT NULL DEFAULT 'public';
ALTER TABLE reservation_type ADD CONSTRAINT reservation_type_period_check
  CHECK (valid_from IS NULL OR valid_until IS NULL OR valid_from <= valid_until);
ALTER TABLE reservation_type ADD CONSTRAINT reservation_type_visibility_check
  CHECK (visibility IN ('public', 'staff'));
COMMENT ON COLUMN reservation_type.valid_from IS 'DR-191 (K): first local date the type is offered (inclusive); null = no limit.';
COMMENT ON COLUMN reservation_type.valid_until IS 'DR-191 (K): last local date the type is offered (inclusive); null = no limit.';
COMMENT ON COLUMN reservation_type.visibility IS 'DR-191 (K): public = guests and staff; staff = staff form only, never public.';

-- migrate:down
ALTER TABLE reservation_type DROP CONSTRAINT reservation_type_visibility_check;
ALTER TABLE reservation_type DROP CONSTRAINT reservation_type_period_check;
ALTER TABLE reservation_type DROP COLUMN visibility;
ALTER TABLE reservation_type DROP COLUMN valid_until;
ALTER TABLE reservation_type DROP COLUMN valid_from;
