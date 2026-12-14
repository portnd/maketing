-- Progress reporting (ADR 0052), owned by modules/reporting.
--   baselines            a brand's numbers over the days before marketing started, frozen when
--                        captured; at most one current per brand, replaced only with a reason
--   baseline_metrics     the frozen figures of a baseline (append-only)
--   metric_observations  counts people record where no connector reaches: followers and LINE
--                        friends read on a day, inquiries counted over a range, each with its source
-- Weekly and monthly progress reports are computed on request from these and the other engines'
-- public reads; nothing here is sent anywhere. New tables, so their indexes are built here in the
-- creating transaction (nothing to lock yet), as in 0048.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE SCHEMA reporting;
COMMENT ON SCHEMA reporting IS 'Progress reporting: baselines and manually recorded metric counts (modules/reporting, ADR 0052).';
REVOKE ALL ON SCHEMA reporting FROM PUBLIC;
GRANT USAGE ON SCHEMA reporting TO agency_app;

-- ---- baselines --------------------------------------------------------------------------------
CREATE TABLE reporting.baselines (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id          uuid        NOT NULL,
  marketing_start   date        NOT NULL,
  window_days       bigint      NOT NULL,
  window_start      date        NOT NULL,
  window_end        date        NOT NULL,
  status            text        NOT NULL DEFAULT 'current',
  note              text,
  captured_by_type  text        NOT NULL,
  captured_by_id    text        NOT NULL,
  captured_at       timestamptz NOT NULL DEFAULT now(),
  superseded_at     timestamptz,
  superseded_reason text,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT baselines_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  -- Target of the metrics' foreign key; also serves the brand FK and history listing.
  CONSTRAINT baselines_tenant_brand_id_key UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT baselines_window_days_valid CHECK (window_days IN (28, 56, 90)),
  -- The window is the `window_days` days just before the marketing start.
  CONSTRAINT baselines_window_matches
    CHECK (window_end = marketing_start - 1 AND window_start = marketing_start - window_days::integer),
  CONSTRAINT baselines_status_valid CHECK (status IN ('current', 'superseded')),
  -- A superseded baseline says when and why; a current one has neither.
  CONSTRAINT baselines_superseded_complete CHECK (
    (status = 'current' AND superseded_at IS NULL AND superseded_reason IS NULL)
    OR (status = 'superseded' AND superseded_at IS NOT NULL AND superseded_reason IS NOT NULL)
  ),
  CONSTRAINT baselines_note_length CHECK (char_length(note) BETWEEN 1 AND 1000),
  CONSTRAINT baselines_superseded_reason_length CHECK (char_length(superseded_reason) BETWEEN 1 AND 500),
  CONSTRAINT baselines_captured_by_type_valid CHECK (captured_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT baselines_captured_by_id_length CHECK (char_length(captured_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE reporting.baselines IS
  'A brand''s numbers over the days before marketing started, frozen when captured (ADR 0052).';
-- One current baseline per brand: two concurrent captures cannot both win.
CREATE UNIQUE INDEX baselines_one_current ON reporting.baselines (tenant_id, brand_id)
  WHERE status = 'current';

-- ---- baseline metrics -------------------------------------------------------------------------
CREATE TABLE reporting.baseline_metrics (
  tenant_id    uuid    NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id     uuid    NOT NULL,
  baseline_id  uuid    NOT NULL,
  metric       text    NOT NULL,
  -- ISO 4217 for money flows; NULL for counts, levels and a money flow that was zero.
  currency     text,
  status       text    NOT NULL,
  value        bigint,
  -- Flows: the days of the window the source covered. Levels: the day the value was read.
  covered_days bigint,
  observed_on  date,
  CONSTRAINT baseline_metrics_baseline_fk FOREIGN KEY (tenant_id, brand_id, baseline_id)
    REFERENCES reporting.baselines (tenant_id, brand_id, id) ON DELETE RESTRICT,
  -- One figure per metric and currency; the unique index also serves the baseline FK.
  CONSTRAINT baseline_metrics_one_per_metric
    UNIQUE NULLS NOT DISTINCT (tenant_id, brand_id, baseline_id, metric, currency),
  CONSTRAINT baseline_metrics_metric_format CHECK (metric ~ '^[a-z][a-z0-9_]{1,59}$'),
  CONSTRAINT baseline_metrics_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT baseline_metrics_status_valid CHECK (status IN ('measured', 'partial', 'not_tracked')),
  CONSTRAINT baseline_metrics_value_range CHECK (value BETWEEN 0 AND 1000000000000000),
  CONSTRAINT baseline_metrics_covered_days_range CHECK (covered_days BETWEEN 1 AND 90),
  -- Unknown carries nothing; a known figure is a flow (covered days) or a level (read on a day),
  -- and only a flow can cover part of the window.
  CONSTRAINT baseline_metrics_shape CHECK (
    (status = 'not_tracked' AND value IS NULL AND covered_days IS NULL AND observed_on IS NULL)
    OR (status <> 'not_tracked' AND value IS NOT NULL
        AND num_nonnulls(covered_days, observed_on) = 1
        AND (status = 'measured' OR covered_days IS NOT NULL))
  ),
  CONSTRAINT baseline_metrics_currency_on_flows CHECK (currency IS NULL OR covered_days IS NOT NULL)
);
COMMENT ON TABLE reporting.baseline_metrics IS
  'The frozen figures of a baseline: one row per metric (and currency for money). Append-only.';

-- ---- metric observations ----------------------------------------------------------------------
CREATE TABLE reporting.metric_observations (
  id               uuid        PRIMARY KEY,
  tenant_id        uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id         uuid        NOT NULL,
  metric           text        NOT NULL,
  period_start     date        NOT NULL,
  period_end       date        NOT NULL,
  value            bigint      NOT NULL,
  source           text        NOT NULL,
  source_url       text,
  note             text,
  recorded_by_type text        NOT NULL,
  recorded_by_id   text        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT metric_observations_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT metric_observations_metric_valid CHECK (metric IN (
    'inquiries', 'line_friends', 'facebook_followers', 'instagram_followers',
    'tiktok_followers', 'youtube_subscribers'
  )),
  -- Followers and friends are read on one day; inquiries are counted over 1–92 days.
  CONSTRAINT metric_observations_period_valid CHECK (
    period_end >= period_start AND period_end - period_start < 92
    AND (metric = 'inquiries' OR period_end = period_start)
  ),
  CONSTRAINT metric_observations_value_range CHECK (value BETWEEN 0 AND 1000000000000),
  CONSTRAINT metric_observations_source_valid
    CHECK (source IN ('public_page', 'platform_insights', 'client', 'team')),
  CONSTRAINT metric_observations_source_url_https
    CHECK (source_url ~ '^https://[^[:space:]]+$' AND char_length(source_url) <= 2048),
  -- A count read off a public page is only checkable with the page's address.
  CONSTRAINT metric_observations_public_page_url CHECK (source <> 'public_page' OR source_url IS NOT NULL),
  CONSTRAINT metric_observations_note_length CHECK (char_length(note) BETWEEN 1 AND 500),
  CONSTRAINT metric_observations_recorded_by_type_valid
    CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT metric_observations_recorded_by_id_length
    CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200),
  -- One count per metric and day: overlapping ranges would count the same days twice. The
  -- exclusion's GiST index also serves the brand FK and the range reads.
  CONSTRAINT metric_observations_no_overlap EXCLUDE USING gist (
    tenant_id WITH =,
    brand_id WITH =,
    metric WITH =,
    daterange(period_start, period_end, '[]') WITH &&
  )
);
COMMENT ON TABLE reporting.metric_observations IS
  'Counts recorded by people where no connector reaches (ADR 0052): followers, LINE friends, inquiries, with their source.';
-- Listing per brand, newest first (keyset by id).
CREATE INDEX metric_observations_brand_id_idx ON reporting.metric_observations (tenant_id, brand_id, id);

-- ---- triggers, RLS, grants --------------------------------------------------------------------
CREATE TRIGGER baselines_set_updated_at BEFORE UPDATE ON reporting.baselines
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER baseline_metrics_append_only BEFORE UPDATE ON reporting.baseline_metrics
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();
CREATE TRIGGER metric_observations_set_updated_at BEFORE UPDATE ON reporting.metric_observations
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE reporting.baselines ENABLE ROW LEVEL SECURITY;
ALTER TABLE reporting.baselines FORCE ROW LEVEL SECURITY;
ALTER TABLE reporting.baseline_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE reporting.baseline_metrics FORCE ROW LEVEL SECURITY;
ALTER TABLE reporting.metric_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE reporting.metric_observations FORCE ROW LEVEL SECURITY;

CREATE POLICY baselines_tenant_isolation ON reporting.baselines FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY baseline_metrics_tenant_isolation ON reporting.baseline_metrics FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY metric_observations_tenant_isolation ON reporting.metric_observations FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE: baselines and counts are the evidence results are measured against. A baseline's
-- figures never change; only its supersession is written. A count can be corrected in place.
GRANT SELECT, INSERT ON reporting.baselines, reporting.baseline_metrics,
  reporting.metric_observations TO agency_app;
GRANT UPDATE (status, superseded_at, superseded_reason) ON reporting.baselines TO agency_app;
GRANT UPDATE (value, source, source_url, note, recorded_by_type, recorded_by_id)
  ON reporting.metric_observations TO agency_app;
