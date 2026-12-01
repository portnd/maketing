-- Google Analytics 4 in the analytics warehouse (ADR 0028), plus the first cross-source view.
--   ga4_daily       sessions, users, engagement, key events and revenue by date, channel,
--                   source / medium / campaign, landing page and device (GA4 Data API runReport)
--   marketing_daily one row per brand and date with Search Console and GA4 totals side by side

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE analytics.ga4_daily (
  tenant_id        uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  connection_id    uuid        NOT NULL,
  date             date        NOT NULL,
  channel_group    text        NOT NULL,
  source           text        NOT NULL,
  medium           text        NOT NULL,
  campaign         text        NOT NULL,
  landing_page     text        NOT NULL,
  device           text        NOT NULL,
  sessions         bigint      NOT NULL,
  -- Distinct users within this row: never sum users across rows or days.
  total_users      bigint      NOT NULL,
  new_users        bigint      NOT NULL,
  engaged_sessions bigint      NOT NULL,
  key_events       bigint      NOT NULL,
  -- Revenue in the currency's minor unit (satang, cents), in the property's reporting currency.
  revenue_minor    bigint      NOT NULL,
  currency         text        NOT NULL,
  sync_run_id      uuid        NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  dimensions_digest bytea GENERATED ALWAYS AS (
    analytics.dimensions_digest(
      VARIADIC ARRAY[channel_group, source, medium, campaign, landing_page, device]
    )
  ) STORED,
  CONSTRAINT ga4_daily_pkey PRIMARY KEY (tenant_id, connection_id, date, dimensions_digest),
  CONSTRAINT ga4_daily_connection_fk FOREIGN KEY (tenant_id, connection_id)
    REFERENCES analytics.connections (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT ga4_daily_dimensions_length CHECK (
    char_length(channel_group) BETWEEN 1 AND 200
    AND char_length(source) BETWEEN 1 AND 500
    AND char_length(medium) BETWEEN 1 AND 200
    AND char_length(campaign) BETWEEN 1 AND 500
    AND char_length(landing_page) BETWEEN 1 AND 2048
    AND char_length(device) BETWEEN 1 AND 50
  ),
  CONSTRAINT ga4_daily_counts_non_negative CHECK (
    sessions >= 0 AND total_users >= 0 AND new_users >= 0 AND engaged_sessions >= 0
    AND key_events >= 0
  ),
  CONSTRAINT ga4_daily_engaged_within_sessions CHECK (engaged_sessions <= sessions),
  -- Refunds can make a day's revenue negative; the currency is always known.
  CONSTRAINT ga4_daily_currency_format CHECK (currency ~ '^[A-Z]{3}$')
);

COMMENT ON TABLE analytics.ga4_daily IS
  'GA4 sessions, engagement, key events and revenue by date, channel, source/medium/campaign, landing page and device (no personal data).';

CREATE INDEX ga4_daily_landing_page_idx
  ON analytics.ga4_daily (tenant_id, connection_id, landing_page, date);

CREATE TRIGGER ga4_daily_set_updated_at BEFORE UPDATE ON analytics.ga4_daily
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE analytics.ga4_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.ga4_daily FORCE ROW LEVEL SECURITY;

CREATE POLICY ga4_daily_tenant_isolation ON analytics.ga4_daily
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY ga4_daily_agent_read ON analytics.ga4_daily
  FOR SELECT TO agency_agent_reader
  USING (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.ga4_daily TO agency_app;
GRANT SELECT ON analytics.ga4_daily TO agency_agent_reader;

CREATE VIEW analytics_read.ga4_daily WITH (security_invoker = true) AS
SELECT c.brand_id,
       f.connection_id,
       c.external_account AS property,
       f.date,
       f.channel_group,
       f.source,
       f.medium,
       f.campaign,
       f.landing_page,
       f.device,
       f.sessions,
       f.total_users,
       f.new_users,
       f.engaged_sessions,
       f.key_events,
       f.revenue_minor,
       f.currency
  FROM analytics.ga4_daily f
  JOIN analytics.connections c ON c.tenant_id = f.tenant_id AND c.id = f.connection_id;

COMMENT ON VIEW analytics_read.ga4_daily IS
  'GA4 rows with their brand. total_users counts distinct users within a row: do not sum it. revenue_minor is in the minor unit of currency.';

-- One row per brand and date: what Google search brought in, and what happened on the site.
CREATE VIEW analytics_read.marketing_daily WITH (security_invoker = true) AS
WITH search AS (
  SELECT c.tenant_id, c.brand_id, f.date,
         sum(f.clicks) AS search_clicks,
         sum(f.impressions) AS search_impressions
    FROM analytics.search_console_daily f
    JOIN analytics.connections c ON c.tenant_id = f.tenant_id AND c.id = f.connection_id
   GROUP BY c.tenant_id, c.brand_id, f.date
), site AS (
  SELECT c.tenant_id, c.brand_id, f.date,
         sum(f.sessions) AS sessions,
         sum(f.engaged_sessions) AS engaged_sessions,
         sum(f.key_events) AS key_events,
         sum(f.revenue_minor) AS revenue_minor,
         min(f.currency) AS currency
    FROM analytics.ga4_daily f
    JOIN analytics.connections c ON c.tenant_id = f.tenant_id AND c.id = f.connection_id
   GROUP BY c.tenant_id, c.brand_id, f.date
)
SELECT COALESCE(s.brand_id, w.brand_id) AS brand_id,
       COALESCE(s.date, w.date) AS date,
       COALESCE(s.search_clicks, 0) AS search_clicks,
       COALESCE(s.search_impressions, 0) AS search_impressions,
       COALESCE(w.sessions, 0) AS sessions,
       COALESCE(w.engaged_sessions, 0) AS engaged_sessions,
       COALESCE(w.key_events, 0) AS key_events,
       COALESCE(w.revenue_minor, 0) AS revenue_minor,
       w.currency
  FROM search s
  FULL JOIN site w ON w.tenant_id = s.tenant_id AND w.brand_id = s.brand_id AND w.date = s.date;

COMMENT ON VIEW analytics_read.marketing_daily IS
  'Per brand and date: Search Console clicks/impressions and GA4 sessions, key events and revenue (minor units). Zero means no data that day.';

GRANT SELECT ON analytics_read.ga4_daily, analytics_read.marketing_daily
  TO agency_agent_reader, agency_app;
