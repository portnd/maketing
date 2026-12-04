-- Brand research programs (ADR 0046), step 4: validates the dossier foreign keys added NOT VALID
-- in 0044. VALIDATE takes only a SHARE UPDATE EXCLUSIVE lock, so reads and writes continue.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

ALTER TABLE web.research_programs VALIDATE CONSTRAINT research_programs_submitted_dossier_fk;
ALTER TABLE web.research_programs VALIDATE CONSTRAINT research_programs_approved_dossier_fk;
ALTER TABLE web.launch_projects VALIDATE CONSTRAINT launch_projects_research_dossier_fk;
