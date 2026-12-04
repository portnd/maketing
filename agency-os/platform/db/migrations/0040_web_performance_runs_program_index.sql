-- migrate:no-transaction
-- Brand research: a program's measurements, newest first (and the program foreign key).
-- Built concurrently so writes are never blocked (ADR 0047). A no-transaction migration is one
-- statement, so the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS performance_runs_program_idx
  ON web.performance_runs (tenant_id, program_id, requested_at DESC, id DESC);
