-- migrate:no-transaction
-- The relay scans pending events across all tenants, oldest first. Built
-- concurrently so writes to the outbox are never blocked.
--
-- A no-transaction migration must be a single statement (CONCURRENTLY cannot
-- run in a multi-statement block), so it cannot SET its own timeouts; the
-- runner applies session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS outbox_events_relay_queue_idx
  ON core.outbox_events (occurred_at)
  WHERE published_at IS NULL AND dead_lettered_at IS NULL;
