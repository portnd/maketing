-- migrate:no-transaction
-- The foreign key 0061 added (ADR 0055): deleting a user must not scan every content item. Built
-- concurrently so writes to content.items are never blocked.
--
-- A no-transaction migration must be a single statement (CONCURRENTLY cannot run in a
-- multi-statement block), so it cannot SET its own timeouts; the runner applies session
-- lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS items_team_passed_by_idx
  ON content.items (team_passed_by)
  WHERE team_passed_by IS NOT NULL;
