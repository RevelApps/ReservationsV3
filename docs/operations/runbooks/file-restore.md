# File restore

**Use when** attachments are lost or damaged in object storage. Drilled before
launch (block B26 acceptance 3; `scripts/drills/file-restore-drill.mjs`).

Attachments live in two private buckets (`OBJECT_STORAGE_BUCKET_QUARANTINE`,
`OBJECT_STORAGE_BUCKET_CLEAN`; ADR 0018), with versioning on and a separate
backup copy (`DEPLOYMENT-AND-OPERATIONS.md` § Backups and recovery). The
database row (`reservation_attachment.storage_key`, `sha256`) says what should
exist.

## Steps
1. List what is missing: attachments with `scan_status = 'clean'`,
   `deleted_at IS NULL` and `purged_at IS NULL` whose `storage_key` is not in
   the clean bucket.
2. Restore each from the bucket's previous version, or else from the backup
   copy, to the **same key in the same bucket**.
3. Check every restored object against its row: the SHA-256 must equal
   `sha256`. A mismatch is not restored — mark it for the restaurant.
4. Never restore an object whose row is deleted, purged or `infected`.

## Check
The attachment opens in the reservation panel; the count of missing objects
is zero.

## Record
Date, how many objects, from which source, mismatches, duration.
