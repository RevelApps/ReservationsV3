-- migrate:up
-- FEAT-024 P8 part 2 (register DR-161 s): closing days as in the prototype v48
-- (`closureEditor`): a closure has a description, may close only part of the
-- day (closed from–to on each day of the period, outside it the normal
-- opening hours apply), may show a notice with its own text on the booking
-- widget, and has a note for the team. All optional; existing exceptions keep
-- their meaning (whole day, no notice). Expand only: new nullable columns and
-- a defaulted flag, no data moved.

ALTER TABLE service_exception
  ADD COLUMN name text,
  ADD COLUMN closed_from time,
  ADD COLUMN closed_to time,
  ADD COLUMN widget_notice boolean NOT NULL DEFAULT false,
  ADD COLUMN guest_text text,
  ADD COLUMN note text,
  ADD CONSTRAINT service_exception_name_check CHECK (name IS NULL OR length(name) BETWEEN 1 AND 100),
  ADD CONSTRAINT service_exception_part_day_check CHECK (
    (closed_from IS NULL AND closed_to IS NULL)
    OR (kind = 'close' AND closed_from IS NOT NULL AND closed_to IS NOT NULL AND closed_to > closed_from)
  ),
  ADD CONSTRAINT service_exception_guest_text_check CHECK (guest_text IS NULL OR length(guest_text) <= 500),
  ADD CONSTRAINT service_exception_note_check CHECK (note IS NULL OR length(note) <= 1000);

-- migrate:down
ALTER TABLE service_exception
  DROP CONSTRAINT service_exception_note_check,
  DROP CONSTRAINT service_exception_guest_text_check,
  DROP CONSTRAINT service_exception_part_day_check,
  DROP CONSTRAINT service_exception_name_check,
  DROP COLUMN note,
  DROP COLUMN guest_text,
  DROP COLUMN widget_notice,
  DROP COLUMN closed_to,
  DROP COLUMN closed_from,
  DROP COLUMN name;
