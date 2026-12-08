-- Search Console site totals (ADR 0028 amendment 2026-12-08).
--
-- analytics.search_console_daily holds rows grouped by date, page, query, country and device.
-- Google leaves anonymised queries (rare searches it withholds for privacy) out of any row grouped
-- by query, so summing those rows undercounts the site: on 2026-12-08 je.co.th showed 443
-- impressions and 3 clicks in Search Console over 10 Nov – 7 Dec, while its query rows summed to
-- 85 impressions and 0 clicks. Site-level KPIs (the research baseline, marketing_daily, the weekly
-- summary and anomaly detection) need the property's own daily totals, which the API returns when
-- the request is grouped by date alone.
--
--   search_console_site_daily  one row per connection and day: clicks, impressions, position
--
-- marketing_daily now reads the totals, falling back to the query rows' sum on a day the totals
-- have not been synced for yet. Every Search Console connection restarts its backfill, so the next
-- runs fill the totals for its whole history (the sync is idempotent: windows are replaced).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE analytics.search_console_site_daily (
  tenant_id     uuid             NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  connection_id uuid             NOT NULL,
  date          date             NOT NULL,
  clicks        bigint           NOT NULL,
  impressions   bigint           NOT NULL,
  -- Google's average position over the day's impressions (the property's, not a mean of rows).
  position      double precision NOT NULL,
  sync_run_id   uuid             NOT NULL,
  updated_at    timestamptz      NOT NULL DEFAULT now(),
  CONSTRAINT search_console_site_daily_pkey PRIMARY KEY (tenant_id, connection_id, date),
  CONSTRAINT search_console_site_daily_connection_fk FOREIGN KEY (tenant_id, connection_id)
    REFERENCES analytics.connections (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT search_console_site_daily_counts_non_negative CHECK (clicks >= 0 AND impressions >= 0),
  CONSTRAINT search_console_site_daily_clicks_within_impressions CHECK (clicks <= impressions),
  CONSTRAINT search_console_site_daily_position_positive CHECK (position >= 1)
);

COMMENT ON TABLE analytics.search_console_site_daily IS
  'Google Search Console totals per property and day, anonymised queries included (no personal data).';

CREATE TRIGGER search_console_site_daily_set_updated_at
  BEFORE UPDATE ON analytics.search_console_site_daily
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE analytics.search_console_site_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.search_console_site_daily FORCE ROW LEVEL SECURITY;

CREATE POLICY search_console_site_daily_tenant_isolation ON analytics.search_console_site_daily
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
-- The agents' reader is sealed to the tenant its transaction entered (migration 0024).
CREATE POLICY search_console_site_daily_agent_read ON analytics.search_console_site_daily
  FOR SELECT TO agency_agent_reader
  USING (tenant_id = (SELECT analytics.agent_tenant_id()));

GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.search_console_site_daily TO agency_app;
GRANT SELECT ON analytics.search_console_site_daily TO agency_agent_reader;

-- Same columns and types as before (CREATE OR REPLACE cannot change them): only the search side
-- changes, to the site totals.
CREATE OR REPLACE VIEW analytics_read.marketing_daily WITH (security_invoker = true) AS
WITH search_by_connection AS (
  -- The site total where synced; the query rows' sum (a floor) on a day it is not yet. UNION ALL
  -- with an anti-join (not a FULL JOIN on COALESCE) keeps date and tenant filters pushed down to
  -- both tables' primary keys.
  SELECT t.tenant_id, t.connection_id, t.date,
         t.clicks::numeric AS clicks,
         t.impressions::numeric AS impressions
    FROM analytics.search_console_site_daily t
  UNION ALL
  SELECT f.tenant_id, f.connection_id, f.date,
         sum(f.clicks) AS clicks,
         sum(f.impressions) AS impressions
    FROM analytics.search_console_daily f
   WHERE NOT EXISTS (
           SELECT FROM analytics.search_console_site_daily t
            WHERE t.tenant_id = f.tenant_id
              AND t.connection_id = f.connection_id
              AND t.date = f.date)
   GROUP BY f.tenant_id, f.connection_id, f.date
), search AS (
  SELECT c.tenant_id, c.brand_id, s.date,
         sum(s.clicks) AS search_clicks,
         sum(s.impressions) AS search_impressions
    FROM search_by_connection s
    JOIN analytics.connections c ON c.tenant_id = s.tenant_id AND c.id = s.connection_id
   GROUP BY c.tenant_id, c.brand_id, s.date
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
  'Per brand and date: Search Console site totals (anonymised queries included) and GA4 sessions, key events and revenue (minor units). Zero means no data that day.';

-- Refill every Search Console connection from its history start so the totals cover the past too.
UPDATE analytics.connections
   SET synced_through = NULL
 WHERE provider = 'search_console' AND synced_through IS NOT NULL;
