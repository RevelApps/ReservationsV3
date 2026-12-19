-- migrate:up
-- DR-191 (BG): whether a guest counts as blocked follows the merge chain both
-- ways: up to the canonical profile (by primary key) and down to every profile
-- merged into it. The way down reads `guest` by `merged_into_id`, which had no
-- index (the foreign key does not create one). It runs for every online
-- booking and for every reservation the staff lists read (up to 1,000 at
-- once), so it gets a partial index on the merged profiles only.
--
-- Expand only: an index, no data change. Few rows are merged, so the index is
-- small and quick to build; the build blocks writes to `guest` only for that
-- short time. The previous application version is not affected. Deployment
-- order: migration first. Down drops the index (reads become slower, nothing
-- else changes).
CREATE INDEX guest_merged_into_idx ON guest (organisation_id, merged_into_id) WHERE merged_into_id IS NOT NULL;

-- migrate:down
DROP INDEX guest_merged_into_idx;
