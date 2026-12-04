-- migrate:no-transaction
-- Brand research: one competitor per host per research program.
-- Built concurrently so writes are never blocked (ADR 0046). A no-transaction migration is one
-- statement, so the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS competitors_program_host_key
  ON web.competitors (tenant_id, program_id, host);
