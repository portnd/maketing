-- migrate:no-transaction
-- Brand research: each GEO question once per research program.
-- Built concurrently so writes are never blocked (ADR 0046). A no-transaction migration is one
-- statement, so the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS geo_questions_program_key
  ON web.geo_questions (tenant_id, program_id, question_key);
