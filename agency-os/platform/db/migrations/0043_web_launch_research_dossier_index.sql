-- migrate:no-transaction
-- A launch's consumed research dossier (the foreign key added in 0044).
-- Built concurrently so writes are never blocked (ADR 0047). A no-transaction migration is one
-- statement, so the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS launch_projects_research_dossier_idx
  ON web.launch_projects (tenant_id, research_program_id, research_dossier_version)
  WHERE research_program_id IS NOT NULL;
