-- Brand research programs (ADR 0047): brand market research becomes a brand-level stage every
-- brand goes through, shared by the content, ads, B2B and web engines, instead of living inside a
-- website launch. In schema web (owned by modules/web):
--   research_programs  one per brand: collecting → submitted → approved through one gate
--                      (research_approved), the scope version, the submitted and approved dossier
--                      versions and the performance waiver
--   research_scopes    the research scope (goals, audiences with their conversion, current site,
--                      constraints, analytics baseline) as append-only versions
--
-- Expand step (expand → migrate → contract, ENGINEERING_STANDARDS §4.1):
--   * every research table gains program_id (backfilled from project_id, foreign key NOT VALID,
--     validated in 0044); project_id becomes nullable because new rows carry program_id only;
--   * one program per existing launch project, with the launch's id, so every existing research
--     row maps 1:1; its scopes are copied from the launch briefs;
--   * a launch records the research dossier version it consumed (research_program_id,
--     research_dossier_version); the launch-level dossier foreign keys are dropped and the
--     "past research means an approved dossier" CHECK accepts either column;
--   * launch-level gates still pending are cancelled: research is resubmitted on the program.
-- Nothing old is dropped here (project_id columns, launch gate columns): a later contract
-- migration does that once no deployed code reads them.
--
-- Runbook: no research writes between this migration and the app deploy that ships ADR 0047
-- (rows the previous app writes would carry project_id only).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ---- research programs ----------------------------------------------------------------------
CREATE TABLE web.research_programs (
  id                        uuid        PRIMARY KEY,
  tenant_id                 uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id                  uuid        NOT NULL,
  stage                     text        NOT NULL,
  open_gate                 text,
  open_approval_id          uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  scope_version             bigint      NOT NULL DEFAULT 0,
  submitted_dossier_version bigint,
  approved_dossier_version  bigint,
  performance_waiver        text,
  created_by_type           text        NOT NULL,
  created_by_id             text        NOT NULL,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT research_programs_tenant_id_id_key UNIQUE (tenant_id, id),
  -- One research program per brand.
  CONSTRAINT research_programs_one_per_brand UNIQUE (tenant_id, brand_id),
  CONSTRAINT research_programs_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT research_programs_stage_valid CHECK (stage IN ('collecting', 'submitted', 'approved')),
  CONSTRAINT research_programs_open_gate_valid CHECK (open_gate IN ('research_approved')),
  CONSTRAINT research_programs_gate_has_approval
    CHECK ((open_gate IS NULL) = (open_approval_id IS NULL)),
  -- The gate is open exactly while the research waits for approval.
  CONSTRAINT research_programs_gate_when_submitted
    CHECK ((stage = 'submitted') = (open_gate IS NOT NULL)),
  CONSTRAINT research_programs_scope_version_valid CHECK (scope_version >= 0),
  -- Research is submitted (and approved) only with a scope and a dossier.
  CONSTRAINT research_programs_scope_before_submit CHECK (stage = 'collecting' OR scope_version >= 1),
  CONSTRAINT research_programs_submitted_has_dossier
    CHECK (stage <> 'submitted' OR submitted_dossier_version IS NOT NULL),
  CONSTRAINT research_programs_approved_has_dossier
    CHECK ((stage = 'approved') = (approved_dossier_version IS NOT NULL)),
  CONSTRAINT research_programs_dossier_versions CHECK (
    (submitted_dossier_version IS NULL OR submitted_dossier_version >= 1)
    AND (approved_dossier_version IS NULL OR approved_dossier_version >= 1)
  ),
  CONSTRAINT research_programs_waiver_length CHECK (char_length(performance_waiver) BETWEEN 10 AND 500),
  CONSTRAINT research_programs_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT research_programs_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.research_programs IS
  'One brand research program per brand (ADR 0047): stage, open gate, scope and dossier versions.';

CREATE INDEX research_programs_open_approval_idx ON web.research_programs (open_approval_id)
  WHERE open_approval_id IS NOT NULL;

CREATE TRIGGER research_programs_set_updated_at BEFORE UPDATE ON web.research_programs
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- ---- research scopes ------------------------------------------------------------------------
CREATE TABLE web.research_scopes (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  program_id        uuid        NOT NULL,
  version           bigint      NOT NULL,
  goals             text[]      NOT NULL,
  -- [{ audience, primaryConversion, description }], validated by the module (D14).
  audiences         jsonb       NOT NULL,
  current_site_url  text,
  constraints       text[]      NOT NULL DEFAULT '{}',
  -- The deterministic 28/90-day analytics snapshot captured when the scope was saved.
  baseline          jsonb       NOT NULL,
  created_by_type   text        NOT NULL,
  created_by_id     text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT research_scopes_version_key UNIQUE (tenant_id, program_id, version),
  CONSTRAINT research_scopes_program_fk FOREIGN KEY (tenant_id, program_id)
    REFERENCES web.research_programs (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT research_scopes_version_positive CHECK (version >= 1),
  CONSTRAINT research_scopes_goals_valid CHECK (
    cardinality(goals) >= 1 AND web.labels_valid(goals, 3, 200)
  ),
  CONSTRAINT research_scopes_audiences_valid CHECK (
    jsonb_typeof(audiences) = 'array' AND jsonb_array_length(audiences) BETWEEN 1 AND 2
  ),
  CONSTRAINT research_scopes_site_https CHECK (web.https_url_valid(current_site_url)),
  CONSTRAINT research_scopes_constraints_valid CHECK (web.labels_valid(constraints, 10, 300)),
  CONSTRAINT research_scopes_baseline_object CHECK (jsonb_typeof(baseline) = 'object'),
  CONSTRAINT research_scopes_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT research_scopes_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.research_scopes IS
  'Research scope versions: goals, audiences with their primary conversion, site, constraints and baseline.';

CREATE TRIGGER research_scopes_append_only BEFORE UPDATE ON web.research_scopes
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

ALTER TABLE web.research_programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.research_programs FORCE ROW LEVEL SECURITY;
ALTER TABLE web.research_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.research_scopes FORCE ROW LEVEL SECURITY;

CREATE POLICY research_programs_tenant_isolation ON web.research_programs
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY research_scopes_tenant_isolation ON web.research_scopes
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE. A program changes (stage, gate, versions, waiver); a scope never does.
GRANT SELECT, INSERT, UPDATE ON web.research_programs TO agency_app;
GRANT SELECT, INSERT ON web.research_scopes TO agency_app;

-- ---- backfill: one program per launch project -----------------------------------------------
-- Same id as the launch, so research rows map 1:1. Research approved on the launch (it moved past
-- research) is approved on the program with the same dossier version. A pending launch gate is
-- not carried over: the program starts collecting and the request is cancelled below.
INSERT INTO web.research_programs
  (id, tenant_id, brand_id, stage, open_gate, open_approval_id, scope_version,
   submitted_dossier_version, approved_dossier_version, performance_waiver, created_by_type,
   created_by_id, created_at, updated_at)
SELECT p.id, p.tenant_id, p.brand_id,
       CASE WHEN p.stage IN ('research', 'intake') THEN 'collecting' ELSE 'approved' END,
       NULL, NULL, p.brief_version, p.submitted_dossier_version,
       CASE WHEN p.stage IN ('research', 'intake') THEN NULL ELSE p.approved_dossier_version END,
       p.performance_waiver, p.created_by_type, p.created_by_id, p.created_at, p.updated_at
  FROM web.launch_projects p;

INSERT INTO web.research_scopes
  (id, tenant_id, program_id, version, goals, audiences, current_site_url, constraints, baseline,
   created_by_type, created_by_id, created_at, updated_at)
SELECT b.id, b.tenant_id, b.project_id, b.version, b.goals, b.audiences, b.current_site_url,
       b.constraints, b.baseline, b.created_by_type, b.created_by_id, b.created_at, b.updated_at
  FROM web.launch_briefs b;

-- ---- research tables: program_id next to project_id -----------------------------------------
-- Backfilled with the triggers that would refuse or restamp the update switched off, so append-only
-- rows keep their content and every row keeps its updated_at. project_id loses NOT NULL on purpose
-- (squawk ban-drop-not-null): new rows carry program_id only, and the previous app still writes
-- project_id, so neither writer breaks; the contract migration drops the column.
ALTER TABLE web.keywords ADD COLUMN program_id uuid;
ALTER TABLE web.keywords DISABLE TRIGGER keywords_set_updated_at;
UPDATE web.keywords SET program_id = project_id;
ALTER TABLE web.keywords ENABLE TRIGGER keywords_set_updated_at;
-- squawk-ignore ban-drop-not-null
ALTER TABLE web.keywords ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE web.keywords ADD CONSTRAINT keywords_program_fk FOREIGN KEY (tenant_id, program_id)
  REFERENCES web.research_programs (tenant_id, id) ON DELETE RESTRICT NOT VALID;

ALTER TABLE web.competitors ADD COLUMN program_id uuid;
ALTER TABLE web.competitors DISABLE TRIGGER competitors_append_only;
UPDATE web.competitors SET program_id = project_id;
ALTER TABLE web.competitors ENABLE TRIGGER competitors_append_only;
-- squawk-ignore ban-drop-not-null
ALTER TABLE web.competitors ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE web.competitors ADD CONSTRAINT competitors_program_fk FOREIGN KEY (tenant_id, program_id)
  REFERENCES web.research_programs (tenant_id, id) ON DELETE RESTRICT NOT VALID;

ALTER TABLE web.competitor_gaps ADD COLUMN program_id uuid;
ALTER TABLE web.competitor_gaps DISABLE TRIGGER competitor_gaps_append_only;
UPDATE web.competitor_gaps SET program_id = project_id;
ALTER TABLE web.competitor_gaps ENABLE TRIGGER competitor_gaps_append_only;
-- squawk-ignore ban-drop-not-null
ALTER TABLE web.competitor_gaps ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE web.competitor_gaps ADD CONSTRAINT competitor_gaps_program_fk
  FOREIGN KEY (tenant_id, program_id)
  REFERENCES web.research_programs (tenant_id, id) ON DELETE RESTRICT NOT VALID;

ALTER TABLE web.content_opportunities ADD COLUMN program_id uuid;
ALTER TABLE web.content_opportunities DISABLE TRIGGER content_opportunities_set_updated_at;
UPDATE web.content_opportunities SET program_id = project_id;
ALTER TABLE web.content_opportunities ENABLE TRIGGER content_opportunities_set_updated_at;
-- squawk-ignore ban-drop-not-null
ALTER TABLE web.content_opportunities ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE web.content_opportunities ADD CONSTRAINT content_opportunities_program_fk
  FOREIGN KEY (tenant_id, program_id)
  REFERENCES web.research_programs (tenant_id, id) ON DELETE RESTRICT NOT VALID;

ALTER TABLE web.geo_questions ADD COLUMN program_id uuid;
ALTER TABLE web.geo_questions DISABLE TRIGGER geo_questions_append_only;
UPDATE web.geo_questions SET program_id = project_id;
ALTER TABLE web.geo_questions ENABLE TRIGGER geo_questions_append_only;
-- squawk-ignore ban-drop-not-null
ALTER TABLE web.geo_questions ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE web.geo_questions ADD CONSTRAINT geo_questions_program_fk
  FOREIGN KEY (tenant_id, program_id)
  REFERENCES web.research_programs (tenant_id, id) ON DELETE RESTRICT NOT VALID;

ALTER TABLE web.geo_observations ADD COLUMN program_id uuid;
ALTER TABLE web.geo_observations DISABLE TRIGGER geo_observations_append_only;
UPDATE web.geo_observations SET program_id = project_id;
ALTER TABLE web.geo_observations ENABLE TRIGGER geo_observations_append_only;
-- squawk-ignore ban-drop-not-null
ALTER TABLE web.geo_observations ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE web.geo_observations ADD CONSTRAINT geo_observations_program_fk
  FOREIGN KEY (tenant_id, program_id)
  REFERENCES web.research_programs (tenant_id, id) ON DELETE RESTRICT NOT VALID;

ALTER TABLE web.geo_baselines ADD COLUMN program_id uuid;
ALTER TABLE web.geo_baselines DISABLE TRIGGER geo_baselines_append_only;
UPDATE web.geo_baselines SET program_id = project_id;
ALTER TABLE web.geo_baselines ENABLE TRIGGER geo_baselines_append_only;
-- squawk-ignore ban-drop-not-null
ALTER TABLE web.geo_baselines ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE web.geo_baselines ADD CONSTRAINT geo_baselines_program_fk
  FOREIGN KEY (tenant_id, program_id)
  REFERENCES web.research_programs (tenant_id, id) ON DELETE RESTRICT NOT VALID;

ALTER TABLE web.performance_runs ADD COLUMN program_id uuid;
ALTER TABLE web.performance_runs DISABLE TRIGGER performance_runs_set_updated_at;
UPDATE web.performance_runs SET program_id = project_id;
ALTER TABLE web.performance_runs ENABLE TRIGGER performance_runs_set_updated_at;
-- squawk-ignore ban-drop-not-null
ALTER TABLE web.performance_runs ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE web.performance_runs ADD CONSTRAINT performance_runs_program_fk
  FOREIGN KEY (tenant_id, program_id)
  REFERENCES web.research_programs (tenant_id, id) ON DELETE RESTRICT NOT VALID;

ALTER TABLE web.research_dossiers ADD COLUMN program_id uuid;
ALTER TABLE web.research_dossiers DISABLE TRIGGER research_dossiers_append_only;
UPDATE web.research_dossiers SET program_id = project_id;
ALTER TABLE web.research_dossiers ENABLE TRIGGER research_dossiers_append_only;
-- squawk-ignore ban-drop-not-null
ALTER TABLE web.research_dossiers ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE web.research_dossiers ADD CONSTRAINT research_dossiers_program_fk
  FOREIGN KEY (tenant_id, program_id)
  REFERENCES web.research_programs (tenant_id, id) ON DELETE RESTRICT NOT VALID;

COMMENT ON COLUMN web.keywords.program_id IS 'The brand research program (ADR 0047); project_id is legacy.';
COMMENT ON COLUMN web.competitors.program_id IS 'The brand research program (ADR 0047); project_id is legacy.';
COMMENT ON COLUMN web.competitor_gaps.program_id IS 'The brand research program (ADR 0047); project_id is legacy.';
COMMENT ON COLUMN web.content_opportunities.program_id IS 'The brand research program (ADR 0047); project_id is legacy.';
COMMENT ON COLUMN web.geo_questions.program_id IS 'The brand research program (ADR 0047); project_id is legacy.';
COMMENT ON COLUMN web.geo_observations.program_id IS 'The brand research program (ADR 0047); project_id is legacy.';
COMMENT ON COLUMN web.geo_baselines.program_id IS 'The brand research program (ADR 0047); project_id is legacy.';
COMMENT ON COLUMN web.performance_runs.program_id IS 'The brand research program (ADR 0047); project_id is legacy.';
COMMENT ON COLUMN web.research_dossiers.program_id IS 'The brand research program (ADR 0047); project_id is legacy.';

-- ---- launches consume an approved research dossier ------------------------------------------
ALTER TABLE web.launch_projects ADD COLUMN research_program_id uuid;
ALTER TABLE web.launch_projects ADD COLUMN research_dossier_version bigint;
COMMENT ON COLUMN web.launch_projects.research_program_id IS
  'The research program whose approved dossier the launch consumed when strategy started (ADR 0047).';
COMMENT ON COLUMN web.launch_projects.research_dossier_version IS
  'The approved research dossier version the launch is built on (ADR 0047).';

-- The launch-level dossier pointers are legacy: the dossier now belongs to the program. Dropping
-- them (squawk ban-drop-constraint) only relaxes what the previous app writes; the consumed dossier
-- is guarded by launch_projects_research_dossier_fk (0044) instead.
-- squawk-ignore ban-drop-constraint
ALTER TABLE web.launch_projects DROP CONSTRAINT launch_projects_submitted_dossier_fk;
-- squawk-ignore ban-drop-constraint
ALTER TABLE web.launch_projects DROP CONSTRAINT launch_projects_approved_dossier_fk;

-- Pending launch-level gates are cancelled: research is approved once, on the brand's program,
-- and personas are confirmed one by one in insight. Then the launch's gate columns are cleared.
UPDATE core.approval_requests a
   SET status = 'cancelled'
  FROM web.launch_projects p
 WHERE a.tenant_id = p.tenant_id
   AND a.id = p.open_approval_id
   AND a.status = 'pending';

ALTER TABLE web.launch_projects DISABLE TRIGGER launch_projects_set_updated_at;
UPDATE web.launch_projects
   SET open_gate = NULL,
       open_approval_id = NULL,
       research_program_id = CASE WHEN stage IN ('intake', 'research') THEN NULL ELSE id END,
       research_dossier_version =
         CASE WHEN stage IN ('intake', 'research') THEN NULL ELSE approved_dossier_version END;
ALTER TABLE web.launch_projects ENABLE TRIGGER launch_projects_set_updated_at;

ALTER TABLE web.launch_projects ADD CONSTRAINT launch_projects_research_consumed_pair CHECK (
  (research_program_id IS NULL) = (research_dossier_version IS NULL)
  AND (research_dossier_version IS NULL OR research_dossier_version >= 1)
) NOT VALID;
-- Past research means an approved dossier: the consumed program dossier (new code) or the legacy
-- launch dossier (the previous app, until the contract migration drops it).
ALTER TABLE web.launch_projects ADD CONSTRAINT launch_projects_research_consumed CHECK (
  stage IN ('intake', 'research')
  OR research_dossier_version IS NOT NULL
  OR approved_dossier_version IS NOT NULL
) NOT VALID;
-- Replaced by launch_projects_research_consumed above (squawk ban-drop-constraint: it accepts
-- every row the old CHECK accepted).
-- squawk-ignore ban-drop-constraint
ALTER TABLE web.launch_projects DROP CONSTRAINT launch_projects_dossier_approved;
