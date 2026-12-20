-- DR-194: customer since. A guest export's own creation date of the guest
-- (Zenchef "Created at" in a guest file): when the guest became a customer in
-- the source system, shown on the profile. Never the profile's created_at,
-- which stays the moment the row was made here. Set by an import for a new
-- profile only. Expand-only: one nullable column, no default.

-- migrate:up
ALTER TABLE guest ADD COLUMN customer_since timestamptz;
COMMENT ON COLUMN guest.customer_since IS 'Customer since, from an imported guest export (DR-194); null: not known.';

-- migrate:down
-- Reason (MIGRATION-STANDARD): the column did not exist before; its imported dates go with it.
ALTER TABLE guest DROP COLUMN customer_since;
