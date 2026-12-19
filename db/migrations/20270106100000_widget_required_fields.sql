-- ZC item 11: the restaurant decides which guest fields are required online.
-- Name and e-mail are always required and a phone that is asked is required
-- (unchanged, block B22a; SET-003). These two switches make the occasion and
-- the note required as well; they only apply while the field is asked
-- (ask_occasion / ask_note) and are enforced by the public booking API
-- (422 with the field). Off by default, so nothing changes for guests.
-- Reversible: down drops the two columns.

-- migrate:up
ALTER TABLE location_widget_settings
  ADD COLUMN require_occasion boolean NOT NULL DEFAULT false,
  ADD COLUMN require_note boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN location_widget_settings.require_occasion IS 'ZC item 11: an online booking must name the occasion while ask_occasion is on (422 occasion required).';
COMMENT ON COLUMN location_widget_settings.require_note IS 'ZC item 11: an online booking must carry a note while ask_note is on (422 note required).';

-- migrate:down
ALTER TABLE location_widget_settings
  DROP COLUMN IF EXISTS require_note,
  DROP COLUMN IF EXISTS require_occasion;
