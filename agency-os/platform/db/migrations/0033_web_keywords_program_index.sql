-- migrate:no-transaction
-- Brand research: one row per query per research program (the upsert's conflict target).
-- Built concurrently so writes are never blocked (ADR 0047). A no-transaction migration is one
-- statement, so the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS keywords_program_query_key
  ON web.keywords (tenant_id, program_id, query);
