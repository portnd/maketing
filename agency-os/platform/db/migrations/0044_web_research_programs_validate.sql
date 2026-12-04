-- Brand research programs (ADR 0047), step 3: validates the program foreign keys and CHECKs added
-- NOT VALID in 0032 (VALIDATE takes only a SHARE UPDATE EXCLUSIVE lock, so reads and writes
-- continue), then adds the dossier foreign keys that need the unique index of 0042, NOT VALID
-- (validated in 0045).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

ALTER TABLE web.keywords VALIDATE CONSTRAINT keywords_program_fk;
ALTER TABLE web.competitors VALIDATE CONSTRAINT competitors_program_fk;
ALTER TABLE web.competitor_gaps VALIDATE CONSTRAINT competitor_gaps_program_fk;
ALTER TABLE web.content_opportunities VALIDATE CONSTRAINT content_opportunities_program_fk;
ALTER TABLE web.geo_questions VALIDATE CONSTRAINT geo_questions_program_fk;
ALTER TABLE web.geo_observations VALIDATE CONSTRAINT geo_observations_program_fk;
ALTER TABLE web.geo_baselines VALIDATE CONSTRAINT geo_baselines_program_fk;
ALTER TABLE web.performance_runs VALIDATE CONSTRAINT performance_runs_program_fk;
ALTER TABLE web.research_dossiers VALIDATE CONSTRAINT research_dossiers_program_fk;
ALTER TABLE web.launch_projects VALIDATE CONSTRAINT launch_projects_research_consumed_pair;
ALTER TABLE web.launch_projects VALIDATE CONSTRAINT launch_projects_research_consumed;

-- A program points at the dossier versions it submitted and approved; a launch at the one it
-- consumed.
ALTER TABLE web.research_programs
  ADD CONSTRAINT research_programs_submitted_dossier_fk
    FOREIGN KEY (tenant_id, id, submitted_dossier_version)
    REFERENCES web.research_dossiers (tenant_id, program_id, version) ON DELETE RESTRICT NOT VALID;
ALTER TABLE web.research_programs
  ADD CONSTRAINT research_programs_approved_dossier_fk
    FOREIGN KEY (tenant_id, id, approved_dossier_version)
    REFERENCES web.research_dossiers (tenant_id, program_id, version) ON DELETE RESTRICT NOT VALID;
ALTER TABLE web.launch_projects
  ADD CONSTRAINT launch_projects_research_dossier_fk
    FOREIGN KEY (tenant_id, research_program_id, research_dossier_version)
    REFERENCES web.research_dossiers (tenant_id, program_id, version) ON DELETE RESTRICT NOT VALID;
