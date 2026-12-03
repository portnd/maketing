-- Web Engine, Web 0: launch projects and research artefacts (ADR 0044, ACTION_PLAN §8.15).
-- In schema web (owned by modules/web):
--   launch_projects        one per brand: the stage (§8.15.2), the open gate and its approval,
--                          the approved brief and dossier versions, the performance waiver
--   launch_stage_changes   every stage move and gate step, with its reason (append-only)
--   launch_briefs          intake brief versions (D14) with the analytics baseline captured then
--   keywords               the keyword universe: intent, cluster, source and volume ranges
--   competitors            competitors with their public site
--   competitor_gaps        topics a competitor's public page covers, cited to insight evidence
--   content_opportunities  topics to write, linked to keywords, personas and evidence; excluded
--                          topics (health conditions, forbidden claims) with a safe angle
--   opportunity_*          the links (keywords, insight personas, insight evidence)
--   geo_questions          the questions people ask AI assistants, per launch
--   geo_observations       what an assistant answered on a day, recorded by the chat
--   geo_baselines          share-of-voice summaries kept for the 30/90-day comparison
--   performance_runs       PageSpeed Insights / CrUX measurements of the current site
--   research_dossiers      the assembled dossier submitted for research approval (append-only)

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE SCHEMA web;
COMMENT ON SCHEMA web IS 'Web Engine: launch projects and their research artefacts (modules/web, ADR 0044).';
REVOKE ALL ON SCHEMA web FROM PUBLIC;
GRANT USAGE ON SCHEMA web TO agency_app;

CREATE FUNCTION web.https_url_valid(url text) RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT url ~ '^https://[^[:space:]]+$' AND char_length(url) <= 2048 $$;

CREATE FUNCTION web.https_urls_valid(urls text[], max_items integer) RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT cardinality(urls) <= max_items
       AND NOT EXISTS (
         SELECT 1 FROM unnest(urls) AS url
          WHERE url IS NULL OR url !~ '^https://[^[:space:]]+$' OR char_length(url) > 2048
       )
  $$;

-- Short labels (names, goals, constraints): 1–max characters each, at most max_items.
CREATE FUNCTION web.labels_valid(labels text[], max_items integer, max_chars integer)
  RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT cardinality(labels) <= max_items
       AND NOT EXISTS (
         SELECT 1 FROM unnest(labels) AS label
          WHERE label IS NULL OR char_length(label) NOT BETWEEN 1 AND max_chars
       )
  $$;

REVOKE ALL ON FUNCTION web.https_url_valid(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION web.https_urls_valid(text[], integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION web.labels_valid(text[], integer, integer) FROM PUBLIC;
-- CHECK constraints run the functions as the writer.
GRANT EXECUTE ON FUNCTION web.https_url_valid(text) TO agency_app;
GRANT EXECUTE ON FUNCTION web.https_urls_valid(text[], integer) TO agency_app;
GRANT EXECUTE ON FUNCTION web.labels_valid(text[], integer, integer) TO agency_app;

-- ---- launch projects ------------------------------------------------------------------------
CREATE TABLE web.launch_projects (
  id                        uuid        PRIMARY KEY,
  tenant_id                 uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id                  uuid        NOT NULL,
  stage                     text        NOT NULL,
  open_gate                 text,
  open_approval_id          uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  brief_version             bigint      NOT NULL DEFAULT 0,
  approved_brief_version    bigint,
  submitted_dossier_version bigint,
  approved_dossier_version  bigint,
  performance_waiver        text,
  created_by_type           text        NOT NULL,
  created_by_id             text        NOT NULL,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT launch_projects_tenant_id_id_key UNIQUE (tenant_id, id),
  -- One launch project per brand (§8.15.2).
  CONSTRAINT launch_projects_one_per_brand UNIQUE (tenant_id, brand_id),
  CONSTRAINT launch_projects_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT launch_projects_stage_valid CHECK (
    stage IN ('intake', 'research', 'research_approved', 'personas_confirmed', 'strategy',
              'design', 'content', 'build_qa', 'launch', 'hypercare', 'live')
  ),
  -- Stages after strategy are declared but locked until Web 1 drops this constraint.
  CONSTRAINT launch_projects_stage_unlocked CHECK (
    stage IN ('intake', 'research', 'research_approved', 'personas_confirmed', 'strategy')
  ),
  CONSTRAINT launch_projects_open_gate_valid CHECK (
    open_gate IN ('research_approved', 'personas_confirmed')
  ),
  CONSTRAINT launch_projects_gate_has_approval
    CHECK ((open_gate IS NULL) = (open_approval_id IS NULL)),
  -- A gate opens only from the stage before it.
  CONSTRAINT launch_projects_gate_from_stage CHECK (
    open_gate IS NULL
    OR (open_gate = 'research_approved' AND stage = 'research')
    OR (open_gate = 'personas_confirmed' AND stage = 'research_approved')
  ),
  CONSTRAINT launch_projects_brief_versions CHECK (
    brief_version >= 0
    AND (approved_brief_version IS NULL OR approved_brief_version BETWEEN 1 AND brief_version)
  ),
  -- Past intake means an approved brief; past research means an approved dossier.
  CONSTRAINT launch_projects_brief_approved CHECK (
    stage = 'intake' OR approved_brief_version IS NOT NULL
  ),
  CONSTRAINT launch_projects_dossier_approved CHECK (
    stage IN ('intake', 'research') OR approved_dossier_version IS NOT NULL
  ),
  CONSTRAINT launch_projects_research_gate_has_dossier CHECK (
    open_gate IS DISTINCT FROM 'research_approved' OR submitted_dossier_version IS NOT NULL
  ),
  CONSTRAINT launch_projects_dossier_versions CHECK (
    (submitted_dossier_version IS NULL OR submitted_dossier_version >= 1)
    AND (approved_dossier_version IS NULL OR approved_dossier_version >= 1)
  ),
  CONSTRAINT launch_projects_waiver_length CHECK (char_length(performance_waiver) BETWEEN 10 AND 500),
  CONSTRAINT launch_projects_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT launch_projects_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.launch_projects IS
  'One website launch per brand: its stage, open gate and the approved brief and dossier versions.';

CREATE INDEX launch_projects_open_approval_idx ON web.launch_projects (open_approval_id)
  WHERE open_approval_id IS NOT NULL;

CREATE TRIGGER launch_projects_set_updated_at BEFORE UPDATE ON web.launch_projects
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TABLE web.launch_stage_changes (
  id            uuid        PRIMARY KEY,
  tenant_id     uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id    uuid        NOT NULL,
  from_stage    text,
  to_stage      text        NOT NULL,
  action        text        NOT NULL,
  gate          text,
  approval_id   uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  reason        text,
  note          text,
  actor_type    text        NOT NULL,
  actor_id      text        NOT NULL,
  occurred_at   timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT launch_stage_changes_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT launch_stage_changes_stages_valid CHECK (
    (from_stage IS NULL OR from_stage IN ('intake', 'research', 'research_approved',
                                          'personas_confirmed', 'strategy'))
    AND to_stage IN ('intake', 'research', 'research_approved', 'personas_confirmed', 'strategy')
  ),
  CONSTRAINT launch_stage_changes_action_valid CHECK (
    action IN ('created', 'intake_approved', 'gate_submitted', 'gate_approved', 'gate_rejected',
               'strategy_started', 'reopened')
  ),
  CONSTRAINT launch_stage_changes_gate_valid CHECK (gate IN ('research_approved', 'personas_confirmed')),
  CONSTRAINT launch_stage_changes_gate_actions CHECK (
    (action IN ('gate_submitted', 'gate_approved', 'gate_rejected'))
      = (gate IS NOT NULL AND approval_id IS NOT NULL)
  ),
  -- Going back names a reason from the closed list (§8.15.2).
  CONSTRAINT launch_stage_changes_reason_valid CHECK (
    reason IN ('brief_changed', 'new_evidence', 'quality_issue', 'persona_changed',
               'client_request')
  ),
  CONSTRAINT launch_stage_changes_reopen_reason CHECK ((action = 'reopened') = (reason IS NOT NULL)),
  CONSTRAINT launch_stage_changes_note_length CHECK (char_length(note) BETWEEN 1 AND 500),
  CONSTRAINT launch_stage_changes_actor_type_valid CHECK (actor_type IN ('user', 'agent', 'system')),
  CONSTRAINT launch_stage_changes_actor_id_length CHECK (char_length(actor_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.launch_stage_changes IS 'Every stage move and gate step of a launch, with its reason.';

CREATE INDEX launch_stage_changes_project_idx
  ON web.launch_stage_changes (tenant_id, project_id, occurred_at, id);
CREATE INDEX launch_stage_changes_approval_idx ON web.launch_stage_changes (approval_id)
  WHERE approval_id IS NOT NULL;

CREATE TRIGGER launch_stage_changes_append_only BEFORE UPDATE ON web.launch_stage_changes
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

-- ---- intake briefs --------------------------------------------------------------------------
CREATE TABLE web.launch_briefs (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id        uuid        NOT NULL,
  version           bigint      NOT NULL,
  goals             text[]      NOT NULL,
  -- [{ audience, primaryConversion, description }], validated by the module (D14).
  audiences         jsonb       NOT NULL,
  current_site_url  text,
  constraints       text[]      NOT NULL DEFAULT '{}',
  -- The deterministic 28/90-day analytics snapshot captured when the brief was saved.
  baseline          jsonb       NOT NULL,
  created_by_type   text        NOT NULL,
  created_by_id     text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT launch_briefs_version_key UNIQUE (tenant_id, project_id, version),
  CONSTRAINT launch_briefs_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT launch_briefs_version_positive CHECK (version >= 1),
  CONSTRAINT launch_briefs_goals_valid CHECK (
    cardinality(goals) >= 1 AND web.labels_valid(goals, 3, 200)
  ),
  CONSTRAINT launch_briefs_audiences_valid CHECK (
    jsonb_typeof(audiences) = 'array' AND jsonb_array_length(audiences) BETWEEN 1 AND 2
  ),
  CONSTRAINT launch_briefs_site_https CHECK (web.https_url_valid(current_site_url)),
  CONSTRAINT launch_briefs_constraints_valid CHECK (web.labels_valid(constraints, 10, 300)),
  CONSTRAINT launch_briefs_baseline_object CHECK (jsonb_typeof(baseline) = 'object'),
  CONSTRAINT launch_briefs_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT launch_briefs_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.launch_briefs IS
  'Launch brief versions: goals, audiences with their primary conversion, site, constraints and baseline.';

CREATE TRIGGER launch_briefs_append_only BEFORE UPDATE ON web.launch_briefs
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

-- ---- keyword universe -----------------------------------------------------------------------
CREATE TABLE web.keywords (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id        uuid        NOT NULL,
  query             text        NOT NULL,
  language          text        NOT NULL,
  intent            text        NOT NULL,
  cluster           text        NOT NULL,
  source            text        NOT NULL,
  volume_min        bigint,
  volume_max        bigint,
  volume_source     text,
  evidence_id       uuid,
  mentions_health   boolean     NOT NULL DEFAULT false,
  recorded_by_type  text        NOT NULL,
  recorded_by_id    text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT keywords_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT keywords_query_key UNIQUE (tenant_id, project_id, query),
  CONSTRAINT keywords_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT keywords_evidence_fk FOREIGN KEY (tenant_id, evidence_id)
    REFERENCES insight.evidence (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT keywords_query_length CHECK (char_length(query) BETWEEN 1 AND 150),
  CONSTRAINT keywords_language_valid CHECK (language IN ('th', 'en')),
  CONSTRAINT keywords_intent_valid CHECK (
    intent IN ('informational', 'commercial', 'transactional', 'navigational', 'local')
  ),
  CONSTRAINT keywords_cluster_length CHECK (char_length(cluster) BETWEEN 1 AND 80),
  CONSTRAINT keywords_source_valid CHECK (
    source IN ('search_console', 'keyword_planner', 'chat_recorded')
  ),
  -- A volume is a range with its source, or nothing at all.
  CONSTRAINT keywords_volume_complete CHECK (
    (volume_min IS NULL) = (volume_max IS NULL) AND (volume_min IS NULL) = (volume_source IS NULL)
  ),
  CONSTRAINT keywords_volume_range CHECK (
    volume_min IS NULL OR (volume_min >= 0 AND volume_min <= volume_max AND volume_max <= 10000000000)
  ),
  CONSTRAINT keywords_volume_source_valid CHECK (volume_source IN ('keyword_planner', 'chat_recorded')),
  -- What the chat saw elsewhere is cited to the evidence it recorded.
  CONSTRAINT keywords_chat_cited CHECK (
    (source <> 'chat_recorded' AND volume_source IS DISTINCT FROM 'chat_recorded')
    OR evidence_id IS NOT NULL
  ),
  CONSTRAINT keywords_recorded_by_type_valid CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT keywords_recorded_by_id_length CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.keywords IS
  'Keyword universe per launch: queries with intent, cluster, source and volume ranges (public demand data).';

CREATE INDEX keywords_cluster_idx ON web.keywords (tenant_id, project_id, cluster, query);
CREATE INDEX keywords_evidence_idx ON web.keywords (tenant_id, evidence_id)
  WHERE evidence_id IS NOT NULL;

CREATE TRIGGER keywords_set_updated_at BEFORE UPDATE ON web.keywords
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- ---- competitors and gaps -------------------------------------------------------------------
CREATE TABLE web.competitors (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id        uuid        NOT NULL,
  name              text        NOT NULL,
  site_url          text        NOT NULL,
  host              text        NOT NULL,
  evidence_id       uuid,
  recorded_by_type  text        NOT NULL,
  recorded_by_id    text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT competitors_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT competitors_host_key UNIQUE (tenant_id, project_id, host),
  CONSTRAINT competitors_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT competitors_evidence_fk FOREIGN KEY (tenant_id, evidence_id)
    REFERENCES insight.evidence (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT competitors_name_length CHECK (char_length(name) BETWEEN 1 AND 120),
  CONSTRAINT competitors_site_https CHECK (web.https_url_valid(site_url)),
  CONSTRAINT competitors_host_valid CHECK (host ~ '^[a-z0-9.-]{1,253}$'),
  CONSTRAINT competitors_recorded_by_type_valid CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT competitors_recorded_by_id_length CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.competitors IS 'Competitors per launch: business name and public site (public business information).';

CREATE INDEX competitors_evidence_idx ON web.competitors (tenant_id, evidence_id)
  WHERE evidence_id IS NOT NULL;

CREATE TRIGGER competitors_append_only BEFORE UPDATE ON web.competitors
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

CREATE TABLE web.competitor_gaps (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id        uuid        NOT NULL,
  competitor_id     uuid        NOT NULL,
  topic             text        NOT NULL,
  cluster           text,
  page_url          text        NOT NULL,
  evidence_id       uuid        NOT NULL,
  note              text,
  recorded_by_type  text        NOT NULL,
  recorded_by_id    text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT competitor_gaps_topic_key UNIQUE (tenant_id, competitor_id, topic),
  CONSTRAINT competitor_gaps_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT competitor_gaps_competitor_fk FOREIGN KEY (tenant_id, competitor_id)
    REFERENCES web.competitors (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT competitor_gaps_evidence_fk FOREIGN KEY (tenant_id, evidence_id)
    REFERENCES insight.evidence (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT competitor_gaps_topic_length CHECK (char_length(topic) BETWEEN 1 AND 200),
  CONSTRAINT competitor_gaps_cluster_length CHECK (char_length(cluster) BETWEEN 1 AND 80),
  CONSTRAINT competitor_gaps_page_https CHECK (web.https_url_valid(page_url)),
  CONSTRAINT competitor_gaps_note_length CHECK (char_length(note) BETWEEN 1 AND 300),
  CONSTRAINT competitor_gaps_recorded_by_type_valid CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT competitor_gaps_recorded_by_id_length CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.competitor_gaps IS
  'Topics a competitor covers on a public page, recorded by the chat one page at a time (D13).';

CREATE INDEX competitor_gaps_project_idx ON web.competitor_gaps (tenant_id, project_id, id);
CREATE INDEX competitor_gaps_evidence_idx ON web.competitor_gaps (tenant_id, evidence_id);

CREATE TRIGGER competitor_gaps_append_only BEFORE UPDATE ON web.competitor_gaps
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

-- ---- content opportunities ------------------------------------------------------------------
CREATE TABLE web.content_opportunities (
  id                 uuid        PRIMARY KEY,
  tenant_id          uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id         uuid        NOT NULL,
  title              text        NOT NULL,
  cluster            text        NOT NULL,
  intent             text        NOT NULL,
  audience           text        NOT NULL,
  format             text,
  angle              text,
  status             text        NOT NULL,
  exclusion_reason   text,
  alternative_angle  text,
  content_item_id    uuid,
  sent_at            timestamptz,
  recorded_by_type   text        NOT NULL,
  recorded_by_id     text        NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_opportunities_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT content_opportunities_title_key UNIQUE (tenant_id, project_id, title),
  CONSTRAINT content_opportunities_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT content_opportunities_item_fk FOREIGN KEY (tenant_id, content_item_id)
    REFERENCES content.items (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT content_opportunities_title_length CHECK (char_length(title) BETWEEN 1 AND 200),
  CONSTRAINT content_opportunities_cluster_length CHECK (char_length(cluster) BETWEEN 1 AND 80),
  CONSTRAINT content_opportunities_intent_valid CHECK (
    intent IN ('informational', 'commercial', 'transactional', 'navigational', 'local')
  ),
  CONSTRAINT content_opportunities_audience_valid CHECK (audience IN ('b2c', 'b2b')),
  CONSTRAINT content_opportunities_format_valid CHECK (
    format IN ('article', 'service_page', 'faq', 'landing_page', 'video', 'social_post')
  ),
  CONSTRAINT content_opportunities_angle_length CHECK (char_length(angle) BETWEEN 1 AND 300),
  CONSTRAINT content_opportunities_status_valid CHECK (status IN ('active', 'excluded')),
  CONSTRAINT content_opportunities_exclusion_reason_valid CHECK (
    exclusion_reason IN ('health_condition', 'forbidden_claim', 'off_brand')
  ),
  CONSTRAINT content_opportunities_excluded_has_reason
    CHECK ((status = 'excluded') = (exclusion_reason IS NOT NULL)),
  CONSTRAINT content_opportunities_alternative_length
    CHECK (char_length(alternative_angle) BETWEEN 1 AND 300),
  -- Only an active topic is sent to the Content Engine, once.
  CONSTRAINT content_opportunities_sent_pair CHECK ((content_item_id IS NULL) = (sent_at IS NULL)),
  CONSTRAINT content_opportunities_sent_active CHECK (content_item_id IS NULL OR status = 'active'),
  CONSTRAINT content_opportunities_recorded_by_type_valid CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT content_opportunities_recorded_by_id_length CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.content_opportunities IS
  'Content opportunities per launch (ranked when read); excluded topics keep a safe alternative angle.';

CREATE INDEX content_opportunities_project_idx ON web.content_opportunities (tenant_id, project_id, id);
CREATE INDEX content_opportunities_item_idx ON web.content_opportunities (tenant_id, content_item_id)
  WHERE content_item_id IS NOT NULL;

CREATE TRIGGER content_opportunities_set_updated_at BEFORE UPDATE ON web.content_opportunities
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TABLE web.opportunity_keywords (
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  opportunity_id  uuid        NOT NULL,
  keyword_id      uuid        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opportunity_keywords_pkey PRIMARY KEY (tenant_id, opportunity_id, keyword_id),
  CONSTRAINT opportunity_keywords_opportunity_fk FOREIGN KEY (tenant_id, opportunity_id)
    REFERENCES web.content_opportunities (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT opportunity_keywords_keyword_fk FOREIGN KEY (tenant_id, keyword_id)
    REFERENCES web.keywords (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX opportunity_keywords_keyword_idx ON web.opportunity_keywords (tenant_id, keyword_id);

CREATE TRIGGER opportunity_keywords_append_only BEFORE UPDATE ON web.opportunity_keywords
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

CREATE TABLE web.opportunity_personas (
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  opportunity_id  uuid        NOT NULL,
  persona_id      uuid        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opportunity_personas_pkey PRIMARY KEY (tenant_id, opportunity_id, persona_id),
  CONSTRAINT opportunity_personas_opportunity_fk FOREIGN KEY (tenant_id, opportunity_id)
    REFERENCES web.content_opportunities (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT opportunity_personas_persona_fk FOREIGN KEY (tenant_id, persona_id)
    REFERENCES insight.personas (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX opportunity_personas_persona_idx ON web.opportunity_personas (tenant_id, persona_id);

CREATE TRIGGER opportunity_personas_append_only BEFORE UPDATE ON web.opportunity_personas
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

CREATE TABLE web.opportunity_evidence (
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  opportunity_id  uuid        NOT NULL,
  evidence_id     uuid        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opportunity_evidence_pkey PRIMARY KEY (tenant_id, opportunity_id, evidence_id),
  CONSTRAINT opportunity_evidence_opportunity_fk FOREIGN KEY (tenant_id, opportunity_id)
    REFERENCES web.content_opportunities (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT opportunity_evidence_evidence_fk FOREIGN KEY (tenant_id, evidence_id)
    REFERENCES insight.evidence (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX opportunity_evidence_evidence_idx ON web.opportunity_evidence (tenant_id, evidence_id);

CREATE TRIGGER opportunity_evidence_append_only BEFORE UPDATE ON web.opportunity_evidence
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

-- ---- GEO baseline ---------------------------------------------------------------------------
CREATE TABLE web.geo_questions (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id        uuid        NOT NULL,
  question          text        NOT NULL,
  -- Lower-cased, whitespace collapsed: the same question is asked once per launch.
  question_key      text        NOT NULL,
  language          text        NOT NULL,
  recorded_by_type  text        NOT NULL,
  recorded_by_id    text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT geo_questions_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT geo_questions_key UNIQUE (tenant_id, project_id, question_key),
  CONSTRAINT geo_questions_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT geo_questions_question_length CHECK (char_length(question) BETWEEN 1 AND 300),
  CONSTRAINT geo_questions_key_length CHECK (char_length(question_key) BETWEEN 1 AND 300),
  CONSTRAINT geo_questions_language_valid CHECK (language IN ('th', 'en')),
  CONSTRAINT geo_questions_recorded_by_type_valid CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT geo_questions_recorded_by_id_length CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.geo_questions IS 'The questions people ask AI assistants, per launch (GEO baseline).';

CREATE TRIGGER geo_questions_append_only BEFORE UPDATE ON web.geo_questions
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

CREATE TABLE web.geo_observations (
  id                     uuid        PRIMARY KEY,
  tenant_id              uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id             uuid        NOT NULL,
  question_id            uuid        NOT NULL,
  assistant              text        NOT NULL,
  observed_on            date        NOT NULL,
  brand_mentioned        boolean     NOT NULL,
  position               bigint,
  cited_urls             text[]      NOT NULL DEFAULT '{}',
  competitors_mentioned  text[]      NOT NULL DEFAULT '{}',
  summary                text,
  recorded_by_type       text        NOT NULL,
  recorded_by_id         text        NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT geo_observations_one_per_day UNIQUE (tenant_id, question_id, assistant, observed_on),
  CONSTRAINT geo_observations_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT geo_observations_question_fk FOREIGN KEY (tenant_id, question_id)
    REFERENCES web.geo_questions (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT geo_observations_assistant_valid CHECK (
    assistant IN ('chatgpt', 'gemini', 'perplexity', 'google_ai_overviews', 'copilot', 'claude')
  ),
  -- A position is where the brand appears in the answer, so only when it is mentioned.
  CONSTRAINT geo_observations_position CHECK (
    (brand_mentioned = (position IS NOT NULL)) AND (position IS NULL OR position BETWEEN 1 AND 50)
  ),
  CONSTRAINT geo_observations_cited_urls_valid CHECK (web.https_urls_valid(cited_urls, 10)),
  CONSTRAINT geo_observations_competitors_valid CHECK (web.labels_valid(competitors_mentioned, 20, 120)),
  CONSTRAINT geo_observations_summary_length CHECK (char_length(summary) BETWEEN 1 AND 300),
  CONSTRAINT geo_observations_recorded_by_type_valid CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT geo_observations_recorded_by_id_length CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.geo_observations IS
  'What an AI assistant answered publicly on a day: mention, position, cited pages, competitors named.';

CREATE INDEX geo_observations_project_idx
  ON web.geo_observations (tenant_id, project_id, question_id, assistant, observed_on DESC);

CREATE TRIGGER geo_observations_append_only BEFORE UPDATE ON web.geo_observations
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

CREATE TABLE web.geo_baselines (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id        uuid        NOT NULL,
  captured_on       date        NOT NULL,
  summary           jsonb       NOT NULL,
  recorded_by_type  text        NOT NULL,
  recorded_by_id    text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT geo_baselines_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT geo_baselines_summary_object CHECK (jsonb_typeof(summary) = 'object'),
  CONSTRAINT geo_baselines_recorded_by_type_valid CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT geo_baselines_recorded_by_id_length CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.geo_baselines IS 'Share-of-voice summaries kept as the baseline for the 30/90-day GEO comparison.';

CREATE INDEX geo_baselines_project_idx ON web.geo_baselines (tenant_id, project_id, captured_on DESC, id DESC);

CREATE TRIGGER geo_baselines_append_only BEFORE UPDATE ON web.geo_baselines
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

-- ---- site performance -----------------------------------------------------------------------
CREATE TABLE web.performance_runs (
  id                     uuid        PRIMARY KEY,
  tenant_id              uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id             uuid        NOT NULL,
  url                    text        NOT NULL,
  strategy               text        NOT NULL,
  status                 text        NOT NULL,
  requested_by_type      text        NOT NULL,
  requested_by_id        text        NOT NULL,
  requested_at           timestamptz NOT NULL,
  completed_at           timestamptz,
  key_mode               text,
  performance_score      bigint  ,
  accessibility_score    bigint  ,
  best_practices_score   bigint  ,
  seo_score              bigint  ,
  lab_lcp_ms             bigint,
  lab_cls                numeric(8, 4),
  lab_tbt_ms             bigint,
  lab_fcp_ms             bigint,
  field_source           text,
  field_lcp_p75_ms       bigint,
  field_inp_p75_ms       bigint,
  field_cls_p75          numeric(8, 4),
  analysed_at            timestamptz,
  failure_code           text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT performance_runs_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT performance_runs_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT performance_runs_url_https CHECK (web.https_url_valid(url)),
  CONSTRAINT performance_runs_strategy_valid CHECK (strategy IN ('mobile', 'desktop')),
  CONSTRAINT performance_runs_status_valid CHECK (status IN ('requested', 'succeeded', 'failed')),
  CONSTRAINT performance_runs_completed CHECK ((status = 'requested') = (completed_at IS NULL)),
  -- A measured run has its scores and when PageSpeed analysed the page.
  CONSTRAINT performance_runs_succeeded_has_scores CHECK (
    status <> 'succeeded' OR (performance_score IS NOT NULL AND analysed_at IS NOT NULL
                              AND key_mode IS NOT NULL)
  ),
  CONSTRAINT performance_runs_failed_has_code CHECK ((status = 'failed') = (failure_code IS NOT NULL)),
  CONSTRAINT performance_runs_key_mode_valid CHECK (key_mode IN ('keyed', 'keyless')),
  CONSTRAINT performance_runs_scores_range CHECK (
    (performance_score IS NULL OR performance_score BETWEEN 0 AND 100)
    AND (accessibility_score IS NULL OR accessibility_score BETWEEN 0 AND 100)
    AND (best_practices_score IS NULL OR best_practices_score BETWEEN 0 AND 100)
    AND (seo_score IS NULL OR seo_score BETWEEN 0 AND 100)
  ),
  CONSTRAINT performance_runs_metrics_range CHECK (
    (lab_lcp_ms IS NULL OR lab_lcp_ms >= 0) AND (lab_tbt_ms IS NULL OR lab_tbt_ms >= 0)
    AND (lab_fcp_ms IS NULL OR lab_fcp_ms >= 0) AND (lab_cls IS NULL OR lab_cls >= 0)
    AND (field_lcp_p75_ms IS NULL OR field_lcp_p75_ms >= 0)
    AND (field_inp_p75_ms IS NULL OR field_inp_p75_ms >= 0)
    AND (field_cls_p75 IS NULL OR field_cls_p75 >= 0)
  ),
  CONSTRAINT performance_runs_field_source_valid CHECK (
    field_source IN ('crux_api', 'psi_page', 'psi_origin')
  ),
  CONSTRAINT performance_runs_field_has_source CHECK (
    field_source IS NOT NULL
    OR (field_lcp_p75_ms IS NULL AND field_inp_p75_ms IS NULL AND field_cls_p75 IS NULL)
  ),
  CONSTRAINT performance_runs_failure_code_valid CHECK (failure_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  CONSTRAINT performance_runs_requested_by_type_valid CHECK (requested_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT performance_runs_requested_by_id_length CHECK (char_length(requested_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.performance_runs IS
  'PageSpeed Insights / CrUX measurements of the brand''s current public site (no personal data).';

CREATE INDEX performance_runs_project_idx ON web.performance_runs (tenant_id, project_id, requested_at DESC, id DESC);
-- One measurement in flight per launch at a time.
CREATE UNIQUE INDEX performance_runs_one_requested ON web.performance_runs (tenant_id, project_id)
  WHERE status = 'requested';

CREATE TRIGGER performance_runs_set_updated_at BEFORE UPDATE ON web.performance_runs
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- ---- research dossiers ----------------------------------------------------------------------
CREATE TABLE web.research_dossiers (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  project_id        uuid        NOT NULL,
  version           bigint      NOT NULL,
  content           jsonb       NOT NULL,
  sha256            text        NOT NULL,
  created_by_type   text        NOT NULL,
  created_by_id     text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT research_dossiers_version_key UNIQUE (tenant_id, project_id, version),
  CONSTRAINT research_dossiers_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES web.launch_projects (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT research_dossiers_version_positive CHECK (version >= 1),
  CONSTRAINT research_dossiers_content_object CHECK (jsonb_typeof(content) = 'object'),
  CONSTRAINT research_dossiers_sha256_valid CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT research_dossiers_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT research_dossiers_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE web.research_dossiers IS
  'Each Research Dossier submitted for approval, exactly as submitted (with its checks and hash).';

CREATE TRIGGER research_dossiers_append_only BEFORE UPDATE ON web.research_dossiers
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

-- The project points at the dossier versions it submitted and approved. Both tables are new and
-- empty, so the constraints are added directly.
ALTER TABLE web.launch_projects
  ADD CONSTRAINT launch_projects_submitted_dossier_fk
    FOREIGN KEY (tenant_id, id, submitted_dossier_version)
    REFERENCES web.research_dossiers (tenant_id, project_id, version) ON DELETE RESTRICT;
ALTER TABLE web.launch_projects
  ADD CONSTRAINT launch_projects_approved_dossier_fk
    FOREIGN KEY (tenant_id, id, approved_dossier_version)
    REFERENCES web.research_dossiers (tenant_id, project_id, version) ON DELETE RESTRICT;

-- ---- Row-level security and grants ----------------------------------------------------------
ALTER TABLE web.launch_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.launch_projects FORCE ROW LEVEL SECURITY;
ALTER TABLE web.launch_stage_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.launch_stage_changes FORCE ROW LEVEL SECURITY;
ALTER TABLE web.launch_briefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.launch_briefs FORCE ROW LEVEL SECURITY;
ALTER TABLE web.keywords ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.keywords FORCE ROW LEVEL SECURITY;
ALTER TABLE web.competitors ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.competitors FORCE ROW LEVEL SECURITY;
ALTER TABLE web.competitor_gaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.competitor_gaps FORCE ROW LEVEL SECURITY;
ALTER TABLE web.content_opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.content_opportunities FORCE ROW LEVEL SECURITY;
ALTER TABLE web.opportunity_keywords ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.opportunity_keywords FORCE ROW LEVEL SECURITY;
ALTER TABLE web.opportunity_personas ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.opportunity_personas FORCE ROW LEVEL SECURITY;
ALTER TABLE web.opportunity_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.opportunity_evidence FORCE ROW LEVEL SECURITY;
ALTER TABLE web.geo_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.geo_questions FORCE ROW LEVEL SECURITY;
ALTER TABLE web.geo_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.geo_observations FORCE ROW LEVEL SECURITY;
ALTER TABLE web.geo_baselines ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.geo_baselines FORCE ROW LEVEL SECURITY;
ALTER TABLE web.performance_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.performance_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE web.research_dossiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE web.research_dossiers FORCE ROW LEVEL SECURITY;

CREATE POLICY launch_projects_tenant_isolation ON web.launch_projects
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY launch_stage_changes_tenant_isolation ON web.launch_stage_changes
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY launch_briefs_tenant_isolation ON web.launch_briefs
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY keywords_tenant_isolation ON web.keywords
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY competitors_tenant_isolation ON web.competitors
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY competitor_gaps_tenant_isolation ON web.competitor_gaps
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY content_opportunities_tenant_isolation ON web.content_opportunities
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY opportunity_keywords_tenant_isolation ON web.opportunity_keywords
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY opportunity_personas_tenant_isolation ON web.opportunity_personas
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY opportunity_evidence_tenant_isolation ON web.opportunity_evidence
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY geo_questions_tenant_isolation ON web.geo_questions
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY geo_observations_tenant_isolation ON web.geo_observations
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY geo_baselines_tenant_isolation ON web.geo_baselines
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY performance_runs_tenant_isolation ON web.performance_runs
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY research_dossiers_tenant_isolation ON web.research_dossiers
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE anywhere. Only these change: a project (stage, gate, versions, waiver), a keyword
-- (re-recorded), an opportunity (sent to Content once) and a performance run (its result).
GRANT SELECT, INSERT ON web.launch_stage_changes, web.launch_briefs, web.competitors,
  web.competitor_gaps, web.opportunity_keywords, web.opportunity_personas,
  web.opportunity_evidence, web.geo_questions, web.geo_observations, web.geo_baselines,
  web.research_dossiers TO agency_app;
GRANT SELECT, INSERT, UPDATE ON web.launch_projects, web.keywords, web.content_opportunities,
  web.performance_runs TO agency_app;
