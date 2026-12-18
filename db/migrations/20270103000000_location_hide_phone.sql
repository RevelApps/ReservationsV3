-- migrate:up
-- DR-191 (1): a location can hide its phone number from guests. While the
-- switch is on, the public booking page (and the gift card shop, which reads
-- the same answer) and the guest's own reservation page leave the number out;
-- staff screens still show it. Guest e-mails and text messages never carried
-- the location's number. Expand only: a new column with a default, so every
-- existing location keeps showing its number exactly as before.
-- A constant default is a catalogue-only change (no table rewrite, a brief
-- lock); the previous application version ignores the column, so the
-- migration may run before the code. Down drops the column: every location
-- shows its number again, as before this migration.
ALTER TABLE location ADD COLUMN hide_phone_in_guest_messages boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN location.hide_phone_in_guest_messages IS
  'DR-191 (1): true = guests never see the location phone (public booking page, gift card shop, manage page).';

-- migrate:down
ALTER TABLE location DROP COLUMN hide_phone_in_guest_messages;
