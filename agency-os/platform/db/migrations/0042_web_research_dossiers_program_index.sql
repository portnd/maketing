-- migrate:no-transaction
-- Brand research: dossier versions per research program (referenced by the program and the launch).
-- Built concurrently so writes are never blocked (ADR 0047). A no-transaction migration is one
-- statement, so the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS research_dossiers_program_version_key
  ON web.research_dossiers (tenant_id, program_id, version);
