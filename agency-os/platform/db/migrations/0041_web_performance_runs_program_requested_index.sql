-- migrate:no-transaction
-- Brand research: one measurement in flight per research program at a time.
-- Built concurrently so writes are never blocked (ADR 0047). A no-transaction migration is one
-- statement, so the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS performance_runs_program_one_requested
  ON web.performance_runs (tenant_id, program_id)
  WHERE status = 'requested';
