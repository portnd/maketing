-- Keyword Planner volumes from a person's own export (ADR 0045).
-- In schema insight (owned by modules/insight):
--   planner_exports       one export of one brand: label, export day, the period Planner averaged
--                         over, its targeting and a status a person decides through an
--                         insight.planner_export approval; approval links the evidence it records
--   planner_export_rows   one row per query: the text Planner showed, stored exactly, and the
--                         range parsed from it (append-only)
-- insight.evidence: Keyword Planner may now be `manual` as well as `api` (only an approved export
-- writes it; the API refuses it otherwise). The CHECK is replaced NOT VALID here and validated in
-- the next migration; it only widens what is allowed.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ---- evidence: keyword_planner allows manual ------------------------------------------------
-- The CHECK is dropped and re-added in this one transaction: no client ever sees the table
-- without it, and the new one is a strict superset (Keyword Planner also `manual`).
-- squawk-ignore ban-drop-constraint
ALTER TABLE insight.evidence DROP CONSTRAINT evidence_source_method_valid;
ALTER TABLE insight.evidence
  ADD CONSTRAINT evidence_source_method_valid CHECK (
    (source_type IN ('search_console', 'ga4', 'meta_ads', 'booking', 'b2b_icp',
                     'brand_conversations') AND method = 'first_party')
    OR (source_type = 'client_interview' AND method = 'manual')
    OR (source_type = 'brand_reviews' AND method IN ('first_party', 'chat_web'))
    OR (source_type = 'keyword_planner' AND method IN ('api', 'manual'))
    OR (source_type = 'pagespeed' AND method = 'api')
    OR (source_type IN ('google_trends', 'google_places', 'youtube', 'instagram_public',
                        'ai_search') AND method IN ('api', 'chat_web'))
    OR (source_type IN ('serp', 'competitor_site', 'tiktok_creative_center', 'facebook_public',
                        'meta_ad_library', 'pantip', 'public_community') AND method = 'chat_web')
  ) NOT VALID;

-- ---- planner_exports ------------------------------------------------------------------------
CREATE TABLE insight.planner_exports (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id          uuid        NOT NULL,
  label             text        NOT NULL,
  exported_on       date        NOT NULL,
  period_from       date        NOT NULL,
  period_to         date        NOT NULL,
  locations         text        NOT NULL,
  language          text        NOT NULL,
  row_count         bigint      NOT NULL,
  status            text        NOT NULL,
  open_approval_id  uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  evidence_id       uuid,
  requested_by_type text        NOT NULL,
  requested_by_id   text        NOT NULL,
  decided_by        uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  decided_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT planner_exports_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT planner_exports_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT planner_exports_evidence_fk FOREIGN KEY (tenant_id, evidence_id)
    REFERENCES insight.evidence (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT planner_exports_evidence_key UNIQUE (tenant_id, evidence_id),
  CONSTRAINT planner_exports_label_length CHECK (char_length(label) BETWEEN 1 AND 120),
  CONSTRAINT planner_exports_locations_length CHECK (char_length(locations) BETWEEN 1 AND 120),
  CONSTRAINT planner_exports_language_length CHECK (char_length(language) BETWEEN 1 AND 120),
  -- Planner averages over a period that ends on or before the day it was exported (≤ 4 years).
  CONSTRAINT planner_exports_period_order CHECK (
    period_from <= period_to AND period_to <= exported_on AND period_to - period_from <= 1464
  ),
  CONSTRAINT planner_exports_row_count_valid CHECK (row_count BETWEEN 1 AND 2000),
  CONSTRAINT planner_exports_status_valid CHECK (
    status IN ('pending_approval', 'approved', 'rejected')
  ),
  CONSTRAINT planner_exports_pending_has_approval
    CHECK ((status = 'pending_approval') = (open_approval_id IS NOT NULL)),
  -- Only an approved export is evidence; it links the row its approval recorded.
  CONSTRAINT planner_exports_approved_has_evidence
    CHECK ((status = 'approved') = (evidence_id IS NOT NULL)),
  -- Decided means a person decided it.
  CONSTRAINT planner_exports_decided_by_person CHECK (
    (status = 'pending_approval') = (decided_by IS NULL AND decided_at IS NULL)
  ),
  CONSTRAINT planner_exports_requested_by_type_valid
    CHECK (requested_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT planner_exports_requested_by_id_length
    CHECK (char_length(requested_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE insight.planner_exports IS
  'Keyword Planner exports a person made in Google Ads and approved in the Console (ADR 0045).';

CREATE INDEX planner_exports_brand_idx
  ON insight.planner_exports (tenant_id, brand_id, created_at DESC, id DESC);
CREATE INDEX planner_exports_approved_idx
  ON insight.planner_exports (tenant_id, brand_id, exported_on DESC, id DESC)
  WHERE status = 'approved';
CREATE INDEX planner_exports_open_approval_idx ON insight.planner_exports (open_approval_id)
  WHERE open_approval_id IS NOT NULL;
CREATE INDEX planner_exports_decided_by_idx ON insight.planner_exports (decided_by)
  WHERE decided_by IS NOT NULL;

CREATE TRIGGER planner_exports_set_updated_at BEFORE UPDATE ON insight.planner_exports
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- ---- planner_export_rows --------------------------------------------------------------------
CREATE TABLE insight.planner_export_rows (
  tenant_id   uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  export_id   uuid        NOT NULL,
  query       text        NOT NULL,
  shown       text        NOT NULL,
  volume_min  bigint      NOT NULL,
  volume_max  bigint      NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT planner_export_rows_pkey PRIMARY KEY (tenant_id, export_id, query),
  CONSTRAINT planner_export_rows_export_fk FOREIGN KEY (tenant_id, export_id)
    REFERENCES insight.planner_exports (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT planner_export_rows_query_length CHECK (char_length(query) BETWEEN 1 AND 150),
  -- The key is lower-cased like the keyword universe's.
  CONSTRAINT planner_export_rows_query_key CHECK (query = lower(query)),
  CONSTRAINT planner_export_rows_shown_length CHECK (char_length(shown) BETWEEN 1 AND 40),
  CONSTRAINT planner_export_rows_volume_range CHECK (
    volume_min >= 0 AND volume_min <= volume_max AND volume_max <= 10000000000
  )
);

COMMENT ON TABLE insight.planner_export_rows IS
  'One query per row of a Keyword Planner export: the text Planner showed and its parsed range.';

-- The keyword universe reads the newest approved row of each query (one query for all).
CREATE INDEX planner_export_rows_query_idx ON insight.planner_export_rows (tenant_id, query);

CREATE TRIGGER planner_export_rows_append_only BEFORE UPDATE ON insight.planner_export_rows
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

-- ---- Row-level security and grants ----------------------------------------------------------
ALTER TABLE insight.planner_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE insight.planner_exports FORCE ROW LEVEL SECURITY;
ALTER TABLE insight.planner_export_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE insight.planner_export_rows FORCE ROW LEVEL SECURITY;

CREATE POLICY planner_exports_tenant_isolation ON insight.planner_exports
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY planner_export_rows_tenant_isolation ON insight.planner_export_rows
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE: an export changes only its status (a person's decision); its rows never change.
GRANT SELECT, INSERT, UPDATE ON insight.planner_exports TO agency_app;
GRANT SELECT, INSERT ON insight.planner_export_rows TO agency_app;
