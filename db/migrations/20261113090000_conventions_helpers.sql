-- Conventions helpers (block B04; listed for block B03 in
-- docs/implementation/PHASE-0-PLAN.md § B03 and added here, before the first
-- table needs them).
--
-- 1. Forward: app_uuid_v7() — UUID version 7 (48-bit Unix milliseconds, then
--    random bits; RFC 9562), the `id` default of every table
--    (docs/database/DATA-MODEL.md § Conventions). PostgreSQL 16 has no native
--    uuidv7(); the random part comes from gen_random_uuid() (core).
--    app_set_updated_at() — trigger function that stamps updated_at.
--    app_normalise_text() — lower case, trimmed, inner whitespace collapsed;
--    used for duplicate detection and its indexes.
-- 2. Backward compatibility: new functions only.
-- 3. Rollback: drops the three functions (nothing uses them before the next
--    migration).
-- 4. Data volume: none. 5. Locking: none. 6. Indexes: none.
-- 7. Constraints: none. 8. Deployment order: before the tenancy tables.
-- 9. Recoverability: one transaction (dbmate default).

-- migrate:up
CREATE FUNCTION app_uuid_v7() RETURNS uuid
LANGUAGE plpgsql VOLATILE PARALLEL SAFE AS $$
DECLARE
  unix_ms bigint := floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint;
  bytes bytea := uuid_send(gen_random_uuid());
BEGIN
  -- Bytes 0–5: the timestamp, big-endian.
  bytes := overlay(bytes PLACING substring(int8send(unix_ms) FROM 3) FROM 1 FOR 6);
  -- Byte 6, high nibble: version 7. Byte 8 keeps gen_random_uuid's variant (10xx).
  bytes := set_byte(bytes, 6, (get_byte(bytes, 6) & 15) | 112);
  RETURN encode(bytes, 'hex')::uuid;
END
$$;
COMMENT ON FUNCTION app_uuid_v7() IS 'UUID version 7 (time-ordered); default for every id column.';

CREATE FUNCTION app_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app_set_updated_at() IS 'BEFORE UPDATE trigger: stamps updated_at with the transaction time.';

CREATE FUNCTION app_normalise_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$
  SELECT lower(regexp_replace(btrim(value), '\s+', ' ', 'g'))
$$;
COMMENT ON FUNCTION app_normalise_text(text) IS 'Lower case, trimmed, single spaces: comparison key for duplicate detection.';

-- migrate:down
DROP FUNCTION IF EXISTS app_normalise_text(text);
DROP FUNCTION IF EXISTS app_set_updated_at();
DROP FUNCTION IF EXISTS app_uuid_v7();
