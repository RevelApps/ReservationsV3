-- migrate:up
-- ZC item 2 (Zenchef "option"): a reservation, typically a group, held under option until a moment.
-- Capacity and the table stay held as for any live reservation; an option that runs out is shown as
-- expired and is never cancelled by itself. Null = no option.
ALTER TABLE reservation ADD COLUMN option_until timestamptz;
COMMENT ON COLUMN reservation.option_until IS
  'Under option until this moment (ZC item 2), or null. Set and lifted by staff (reservation.modify); never cancels by itself.';

-- migrate:down
ALTER TABLE reservation DROP COLUMN IF EXISTS option_until;
