-- migrate:no-transaction
-- Content items by persona (ADR 0035): the leads-per-persona read model and the foreign key to
-- insight.personas. Built concurrently so writes to content.items are never blocked.
--
-- A no-transaction migration must be a single statement (CONCURRENTLY cannot run in a
-- multi-statement block), so it cannot SET its own timeouts; the runner applies session
-- lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS items_persona_idx
  ON content.items (tenant_id, persona_id)
  WHERE persona_id IS NOT NULL;
