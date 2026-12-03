-- Insight: research evidence, findings and personas (ADR 0035, ACTION_PLAN §8.5.3, §8.15.4).
-- In schema insight (owned by modules/insight):
--   evidence           one de-identified observation per row: closed source type and method, an
--                      https URL or a first-party dataset label, our own excerpt (redacted, at most
--                      500 characters), an optional aggregate metric and the day it was observed
--   findings           one statement (pain point, desire, objection, language, channel, trigger)
--   finding_evidence   which evidence backs which finding (strength is computed when read)
--   personas           evidence-backed segments a person confirms (insight.persona approvals),
--                      re-checked weekly and marked stale when their evidence ages
--   persona_findings   which findings a persona is built from
-- In schema content (owned by modules/content):
--   items.persona_id   the confirmed persona an item is written for (foreign key added NOT VALID
--                      here and validated in a later migration; its index is built concurrently)

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE SCHEMA insight;
COMMENT ON SCHEMA insight IS 'Research evidence, findings and personas (modules/insight, ADR 0035).';
REVOKE ALL ON SCHEMA insight FROM PUBLIC;
GRANT USAGE ON SCHEMA insight TO agency_app;

CREATE FUNCTION insight.https_url_valid(url text) RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT url ~ '^https://[^[:space:]]+$' AND char_length(url) <= 2048 $$;
REVOKE ALL ON FUNCTION insight.https_url_valid(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insight.https_url_valid(text) TO agency_app;

-- ---- evidence -------------------------------------------------------------------------------
CREATE TABLE insight.evidence (
  id               uuid             PRIMARY KEY,
  tenant_id        uuid             NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id         uuid             NOT NULL,
  source_type      text             NOT NULL,
  method           text             NOT NULL,
  source_url       text,
  dataset          text,
  excerpt          text             NOT NULL,
  -- How many identifiers redaction removed from the excerpt (a count, never the items).
  redacted_items   bigint           NOT NULL DEFAULT 0,
  metric_label     text,
  metric_value     double precision,
  observed_on      date             NOT NULL,
  recorded_by_type text             NOT NULL,
  recorded_by_id   text             NOT NULL,
  created_at       timestamptz      NOT NULL DEFAULT now(),
  updated_at       timestamptz      NOT NULL DEFAULT now(),
  CONSTRAINT evidence_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT evidence_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  -- The closed list of D13 / ADR 0035 §1 and the methods each source allows.
  CONSTRAINT evidence_source_method_valid CHECK (
    (source_type IN ('search_console', 'ga4', 'meta_ads', 'booking', 'b2b_icp',
                     'brand_conversations') AND method = 'first_party')
    OR (source_type = 'client_interview' AND method = 'manual')
    OR (source_type = 'brand_reviews' AND method IN ('first_party', 'chat_web'))
    OR (source_type IN ('keyword_planner', 'pagespeed') AND method = 'api')
    OR (source_type IN ('google_trends', 'google_places', 'youtube', 'instagram_public',
                        'ai_search') AND method IN ('api', 'chat_web'))
    OR (source_type IN ('serp', 'competitor_site', 'tiktok_creative_center', 'facebook_public',
                        'meta_ad_library', 'pantip', 'public_community') AND method = 'chat_web')
  ),
  CONSTRAINT evidence_source_url_https CHECK (insight.https_url_valid(source_url)),
  CONSTRAINT evidence_dataset_length CHECK (char_length(dataset) BETWEEN 1 AND 200),
  -- Public sources cite a page; first-party sources name their dataset.
  CONSTRAINT evidence_cited CHECK (
    CASE WHEN method IN ('first_party', 'manual') THEN dataset IS NOT NULL
         ELSE source_url IS NOT NULL END
  ),
  CONSTRAINT evidence_excerpt_length CHECK (char_length(excerpt) BETWEEN 1 AND 500),
  CONSTRAINT evidence_redacted_items_valid CHECK (redacted_items >= 0),
  CONSTRAINT evidence_metric_label_length CHECK (char_length(metric_label) BETWEEN 1 AND 100),
  CONSTRAINT evidence_metric_pair CHECK ((metric_label IS NULL) = (metric_value IS NULL)),
  CONSTRAINT evidence_metric_finite CHECK (
    metric_value IS NULL OR metric_value BETWEEN -1e15 AND 1e15
  ),
  CONSTRAINT evidence_recorded_by_type_valid CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT evidence_recorded_by_id_length CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE insight.evidence IS
  'Research evidence per brand: de-identified excerpts in our own words with a cited source; no personal data.';

CREATE INDEX evidence_brand_observed_idx
  ON insight.evidence (tenant_id, brand_id, observed_on DESC, id DESC);

-- Evidence is never edited: a correction is a new row.
CREATE TRIGGER evidence_append_only BEFORE UPDATE ON insight.evidence
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

-- ---- findings -------------------------------------------------------------------------------
CREATE TABLE insight.findings (
  id               uuid        PRIMARY KEY,
  tenant_id        uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id         uuid        NOT NULL,
  kind             text        NOT NULL,
  audience         text,
  statement        text        NOT NULL,
  created_by_type  text        NOT NULL,
  created_by_id    text        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT findings_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT findings_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT findings_kind_valid CHECK (
    kind IN ('pain_point', 'desire', 'objection', 'language', 'channel', 'trigger')
  ),
  CONSTRAINT findings_audience_valid CHECK (audience IN ('b2c', 'b2b')),
  CONSTRAINT findings_statement_length CHECK (char_length(statement) BETWEEN 1 AND 300),
  CONSTRAINT findings_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT findings_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE insight.findings IS
  'Findings per brand: one statement in our words, backed by evidence (never by health condition).';

CREATE INDEX findings_brand_idx ON insight.findings (tenant_id, brand_id, id DESC);

-- A finding's statement never changes once proposed.
CREATE TRIGGER findings_append_only BEFORE UPDATE ON insight.findings
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

CREATE TABLE insight.finding_evidence (
  tenant_id    uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  finding_id   uuid        NOT NULL,
  evidence_id  uuid        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT finding_evidence_pkey PRIMARY KEY (tenant_id, finding_id, evidence_id),
  CONSTRAINT finding_evidence_finding_fk FOREIGN KEY (tenant_id, finding_id)
    REFERENCES insight.findings (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT finding_evidence_evidence_fk FOREIGN KEY (tenant_id, evidence_id)
    REFERENCES insight.evidence (tenant_id, id) ON DELETE RESTRICT
);

COMMENT ON TABLE insight.finding_evidence IS 'Evidence behind each finding (append-only links).';

CREATE INDEX finding_evidence_evidence_idx ON insight.finding_evidence (tenant_id, evidence_id);

CREATE TRIGGER finding_evidence_append_only BEFORE UPDATE ON insight.finding_evidence
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

-- ---- personas -------------------------------------------------------------------------------
CREATE TABLE insight.personas (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id          uuid        NOT NULL,
  name              text        NOT NULL,
  audience          text        NOT NULL,
  description       text        NOT NULL,
  lead_goal         text        NOT NULL,
  cta               text        NOT NULL,
  status            text        NOT NULL,
  open_approval_id  uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  last_confirmed_at timestamptz,
  decided_by        uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  decided_at        timestamptz,
  stale_since       timestamptz,
  retired_at        timestamptz,
  created_by_type   text        NOT NULL,
  created_by_id     text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT personas_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT personas_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT personas_name_length CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT personas_description_length CHECK (char_length(description) BETWEEN 1 AND 1000),
  CONSTRAINT personas_cta_length CHECK (char_length(cta) BETWEEN 1 AND 200),
  CONSTRAINT personas_audience_valid CHECK (audience IN ('b2c', 'b2b')),
  -- D14: B2C converts by adding the LINE OA or requesting a booking, B2B by requesting a quote.
  CONSTRAINT personas_goal_fits_audience CHECK (
    (audience = 'b2c' AND lead_goal IN ('line_add', 'booking_request'))
    OR (audience = 'b2b' AND lead_goal = 'b2b_quote')
  ),
  CONSTRAINT personas_status_valid CHECK (
    status IN ('draft', 'pending_confirmation', 'confirmed', 'rejected', 'stale', 'retired')
  ),
  CONSTRAINT personas_pending_has_approval
    CHECK ((status = 'pending_confirmation') = (open_approval_id IS NOT NULL)),
  -- Confirmed (or stale after being confirmed) means a person confirmed it.
  CONSTRAINT personas_confirmed_by_person CHECK (
    status NOT IN ('confirmed', 'stale') OR (last_confirmed_at IS NOT NULL AND decided_by IS NOT NULL)
  ),
  CONSTRAINT personas_stale_since CHECK ((status = 'stale') = (stale_since IS NOT NULL)),
  CONSTRAINT personas_retired_at CHECK ((status = 'retired') = (retired_at IS NOT NULL)),
  CONSTRAINT personas_decision_pair CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CONSTRAINT personas_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT personas_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE insight.personas IS
  'Personas per brand: built from aggregated or de-identified evidence, confirmed by a person, never segmented by health condition.';

CREATE INDEX personas_brand_status_idx ON insight.personas (tenant_id, brand_id, status, id);
CREATE INDEX personas_open_approval_idx ON insight.personas (open_approval_id)
  WHERE open_approval_id IS NOT NULL;
CREATE INDEX personas_decided_by_idx ON insight.personas (decided_by) WHERE decided_by IS NOT NULL;

CREATE TRIGGER personas_set_updated_at BEFORE UPDATE ON insight.personas
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TABLE insight.persona_findings (
  tenant_id   uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  persona_id  uuid        NOT NULL,
  finding_id  uuid        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT persona_findings_pkey PRIMARY KEY (tenant_id, persona_id, finding_id),
  CONSTRAINT persona_findings_persona_fk FOREIGN KEY (tenant_id, persona_id)
    REFERENCES insight.personas (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT persona_findings_finding_fk FOREIGN KEY (tenant_id, finding_id)
    REFERENCES insight.findings (tenant_id, id) ON DELETE RESTRICT
);

COMMENT ON TABLE insight.persona_findings IS 'Findings each persona is built from.';

CREATE INDEX persona_findings_finding_idx ON insight.persona_findings (tenant_id, finding_id);

CREATE TRIGGER persona_findings_append_only BEFORE UPDATE ON insight.persona_findings
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

-- ---- content.items.persona_id ---------------------------------------------------------------
-- A new nullable column: no rewrite. The foreign key is added NOT VALID (every existing row is
-- NULL, and new writes are checked at once) and validated in its own migration; the index on it
-- is built concurrently in its own migration as well.
ALTER TABLE content.items ADD COLUMN persona_id uuid;
ALTER TABLE content.items
  ADD CONSTRAINT items_persona_fk FOREIGN KEY (tenant_id, persona_id)
    REFERENCES insight.personas (tenant_id, id) ON DELETE RESTRICT NOT VALID;

COMMENT ON COLUMN content.items.persona_id IS
  'The confirmed insight.personas row the item is written for (ADR 0035); checked by the API.';

-- ---- Row-level security and grants ----------------------------------------------------------
ALTER TABLE insight.evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE insight.evidence FORCE ROW LEVEL SECURITY;
ALTER TABLE insight.findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE insight.findings FORCE ROW LEVEL SECURITY;
ALTER TABLE insight.finding_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE insight.finding_evidence FORCE ROW LEVEL SECURITY;
ALTER TABLE insight.personas ENABLE ROW LEVEL SECURITY;
ALTER TABLE insight.personas FORCE ROW LEVEL SECURITY;
ALTER TABLE insight.persona_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE insight.persona_findings FORCE ROW LEVEL SECURITY;

CREATE POLICY evidence_tenant_isolation ON insight.evidence
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY findings_tenant_isolation ON insight.findings
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY finding_evidence_tenant_isolation ON insight.finding_evidence
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY personas_tenant_isolation ON insight.personas
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY persona_findings_tenant_isolation ON insight.persona_findings
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE anywhere, and only personas change (their status): evidence, findings and links are
-- written once. A persona's content never changes either; a new persona replaces it.
GRANT SELECT, INSERT ON insight.evidence, insight.findings, insight.finding_evidence,
  insight.persona_findings TO agency_app;
GRANT SELECT, INSERT, UPDATE ON insight.personas TO agency_app;

-- The worker's system role finds which tenants have confirmed personas (the weekly freshness
-- re-check), like the growth scans: two columns, matching rows only. The work itself runs in each
-- tenant's own scope as agency_app.
GRANT USAGE ON SCHEMA insight TO agency_outbox_relay;
GRANT SELECT (tenant_id, status) ON insight.personas TO agency_outbox_relay;
CREATE POLICY personas_scheduler_read ON insight.personas
  FOR SELECT TO agency_outbox_relay
  USING (status = 'confirmed');
