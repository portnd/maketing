-- migrate:no-transaction
-- B2B pipeline: a brand's deals by creation time, for the progress report's new-deal counts (ADR 0052).
-- Built concurrently so writes are never blocked. A no-transaction migration is one statement, so
-- the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS deals_brand_created_idx
  ON pipeline.deals (tenant_id, brand_id, created_at);
