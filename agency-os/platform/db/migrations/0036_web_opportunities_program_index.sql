-- migrate:no-transaction
-- Brand research: one content opportunity per title per research program.
-- Built concurrently so writes are never blocked (ADR 0046). A no-transaction migration is one
-- statement, so the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS content_opportunities_program_title_key
  ON web.content_opportunities (tenant_id, program_id, title);
