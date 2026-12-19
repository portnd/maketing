-- migrate:no-transaction
-- 0066: a client may open a file of an earlier round they decided on, so reading one file asks
-- which rounds held it. Built concurrently so submissions are never blocked.
--
-- A no-transaction migration must be a single statement (CONCURRENTLY cannot run in a
-- multi-statement block), so it cannot SET its own timeouts; the runner applies session
-- lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS item_reviews_media_ids_idx
  ON content.item_reviews USING gin (media_ids)
  WHERE decision_side = 'client';
