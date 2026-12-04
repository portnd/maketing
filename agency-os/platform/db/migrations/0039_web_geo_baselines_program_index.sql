-- migrate:no-transaction
-- Brand research: a program's newest GEO baseline (and the program foreign key).
-- Built concurrently so writes are never blocked (ADR 0046). A no-transaction migration is one
-- statement, so the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS geo_baselines_program_idx
  ON web.geo_baselines (tenant_id, program_id, captured_on DESC, id DESC);
