-- migrate:no-transaction
-- Local Search: a brand's reviews by review date, for the progress report's new-review counts (ADR 0052).
-- Built concurrently so writes are never blocked. A no-transaction migration is one statement, so
-- the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS reviews_brand_reviewed_on_idx
  ON local_search.reviews (tenant_id, brand_id, reviewed_on);
