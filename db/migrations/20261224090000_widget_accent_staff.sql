-- migrate:up
-- The booking widget's default accent follows the staff app's action colour
-- (owner 2026-11-24, register DR-121). Only the column default changes: stored
-- colours, chosen by a restaurant, are left as they are.
ALTER TABLE organisation_settings ALTER COLUMN widget_accent SET DEFAULT '#242222';

-- migrate:down
ALTER TABLE organisation_settings ALTER COLUMN widget_accent SET DEFAULT '#7D7B57';
