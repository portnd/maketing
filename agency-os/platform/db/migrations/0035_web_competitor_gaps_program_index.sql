-- migrate:no-transaction
-- Brand research: a program's gap rows in id order (and the program foreign key).
-- Built concurrently so writes are never blocked (ADR 0047). A no-transaction migration is one
-- statement, so the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS competitor_gaps_program_idx
  ON web.competitor_gaps (tenant_id, program_id, id);
