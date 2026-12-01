-- When a connection first returned data (ADR 0028 §2, "empty history").
-- Google shows a newly verified Search Console property as empty for about a day, then fills in
-- its whole history at once. Until a connection has returned at least one row, the sync checks
-- whether the days it already recorded as empty now have data, and starts the backfill again if
-- they do. NULL means no row yet.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE analytics.connections ADD COLUMN data_seen_at timestamptz;

COMMENT ON COLUMN analytics.connections.data_seen_at IS
  'When a sync first wrote rows for this connection; NULL while every window so far was empty.';

-- Connections that already have data (none outside development yet).
UPDATE analytics.connections c
   SET data_seen_at = r.first_rows_at
  FROM (
    SELECT tenant_id, connection_id, min(finished_at) AS first_rows_at
      FROM analytics.sync_runs
     WHERE rows_written > 0
     GROUP BY tenant_id, connection_id
  ) r
 WHERE r.tenant_id = c.tenant_id
   AND r.connection_id = c.id;
