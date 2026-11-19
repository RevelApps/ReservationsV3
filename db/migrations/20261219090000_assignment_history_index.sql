-- migrate:up
-- Block B26 — index review (PRODUCTION-READINESS.md § Database).
--
-- A reservation's seat history — every assignment it had, also the ended
-- ones — is read by the restore of a cancelled or no-show reservation
-- (`lastSeat`, newest first). The only reservation index on table_assignment
-- is partial (WHERE active), so that read scanned all assignments of the
-- location, which grow with every service. This index serves it directly.
-- Plain CREATE INDEX: no production data exists before launch (DR-106).

CREATE INDEX table_assignment_reservation_history_idx
  ON table_assignment (reservation_id, created_at DESC);

-- migrate:down
DROP INDEX table_assignment_reservation_history_idx;
