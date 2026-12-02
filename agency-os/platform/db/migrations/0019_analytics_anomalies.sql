-- Reporting Engine v1 (ADR 0032): anomalies found on a brand's settled daily metrics.
--   anomalies  one row per brand, metric and day that broke from its same-weekday baseline;
--              people acknowledge them in the Ops Console
-- Rows are derived from the analytics facts (aggregates, no personal data). The daily scan
-- inserts idempotently on (tenant_id, brand_id, metric, date), so re-running it records nothing
-- twice and emits no second event.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE analytics.anomalies (
  id              uuid             PRIMARY KEY,
  tenant_id       uuid             NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid             NOT NULL,
  metric          text             NOT NULL,
  date            date             NOT NULL,
  -- The day's total and the baseline median, in the metric's unit (minor units for money).
  value           bigint           NOT NULL,
  expected        bigint           NOT NULL,
  -- Percent change from expected; NULL when expected is 0 (no relative change exists).
  deviation_pct   double precision,
  -- Robust z-score (median / MAD); NULL when the baseline had no spread at all.
  z_score         double precision,
  baseline_size   bigint           NOT NULL,
  direction       text             NOT NULL,
  severity        text             NOT NULL,
  -- For money metrics only.
  currency        text,
  status          text             NOT NULL DEFAULT 'open',
  acknowledged_by uuid             REFERENCES core.users (id) ON DELETE RESTRICT,
  acknowledged_at timestamptz,
  -- The workflow run that found it.
  detected_by     text             NOT NULL,
  created_at      timestamptz      NOT NULL DEFAULT now(),
  updated_at      timestamptz      NOT NULL DEFAULT now(),
  CONSTRAINT anomalies_tenant_id_key UNIQUE (tenant_id, id),
  -- Derived from the brand's facts and meaningless without the brand.
  CONSTRAINT anomalies_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT anomalies_brand_metric_date_key UNIQUE (tenant_id, brand_id, metric, date),
  CONSTRAINT anomalies_metric_valid CHECK (metric IN (
    'search_clicks', 'search_impressions', 'sessions', 'key_events', 'revenue',
    'meta_spend', 'meta_leads', 'meta_purchases'
  )),
  CONSTRAINT anomalies_currency_for_money CHECK (
    (metric IN ('revenue', 'meta_spend')) = (currency IS NOT NULL)
  ),
  CONSTRAINT anomalies_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT anomalies_direction_valid CHECK (
    (direction = 'up' AND value > expected) OR (direction = 'down' AND value < expected)
  ),
  CONSTRAINT anomalies_severity_valid CHECK (severity IN ('info', 'warning', 'critical')),
  -- BETWEEN also rejects NaN and ±Infinity.
  CONSTRAINT anomalies_deviation_finite CHECK (deviation_pct BETWEEN -1e15 AND 1e15),
  CONSTRAINT anomalies_deviation_iff_expected CHECK ((expected = 0) = (deviation_pct IS NULL)),
  CONSTRAINT anomalies_z_score_finite CHECK (z_score BETWEEN -1e15 AND 1e15),
  CONSTRAINT anomalies_baseline_size_range CHECK (baseline_size BETWEEN 1 AND 52),
  CONSTRAINT anomalies_status_valid CHECK (status IN ('open', 'acknowledged')),
  CONSTRAINT anomalies_acknowledgement_complete CHECK (
    (status = 'acknowledged') = (acknowledged_by IS NOT NULL)
    AND (acknowledged_by IS NULL) = (acknowledged_at IS NULL)
  ),
  CONSTRAINT anomalies_detected_by_length CHECK (char_length(detected_by) BETWEEN 1 AND 200)
);

COMMENT ON TABLE analytics.anomalies IS
  'Days on which a brand metric broke from its same-weekday baseline (median + MAD), with their acknowledgement (no personal data).';

-- The Ops Console list: a brand's open (or all) anomalies, newest first, paged by id.
CREATE INDEX anomalies_brand_status_idx ON analytics.anomalies (tenant_id, brand_id, status, id);
CREATE INDEX anomalies_brand_idx ON analytics.anomalies (tenant_id, brand_id, id);
CREATE INDEX anomalies_acknowledged_by_idx ON analytics.anomalies (acknowledged_by)
  WHERE acknowledged_by IS NOT NULL;

CREATE TRIGGER anomalies_set_updated_at BEFORE UPDATE ON analytics.anomalies
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE analytics.anomalies ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.anomalies FORCE ROW LEVEL SECURITY;

CREATE POLICY anomalies_tenant_isolation ON analytics.anomalies
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- Found by the scan, acknowledged by people; never deleted except with their brand.
GRANT SELECT, INSERT, UPDATE ON analytics.anomalies TO agency_app;
