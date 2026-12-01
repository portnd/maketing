-- Meta Ads insights in the analytics warehouse (ADR 0028, Sprint 7 item 2).
--   meta_ads_daily  impressions, clicks, spend, leads and purchases per ad account, campaign and day
--                   (Marketing API insights, level=campaign, time_increment=1)
-- The connection's System User token lives in vault.credentials (decision 4); this table holds
-- only aggregated numbers, no personal data.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE analytics.meta_ads_daily (
  tenant_id            uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  connection_id        uuid        NOT NULL,
  date                 date        NOT NULL,
  campaign_id          text        NOT NULL,
  campaign_name        text        NOT NULL,
  impressions          bigint      NOT NULL,
  clicks               bigint      NOT NULL,
  -- Spend in the ad account currency's minor unit (satang, cents).
  spend_minor          bigint      NOT NULL,
  currency             text        NOT NULL,
  leads                bigint      NOT NULL,
  purchases            bigint      NOT NULL,
  purchase_value_minor bigint      NOT NULL,
  sync_run_id          uuid        NOT NULL,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meta_ads_daily_pkey PRIMARY KEY (tenant_id, connection_id, date, campaign_id),
  CONSTRAINT meta_ads_daily_connection_fk FOREIGN KEY (tenant_id, connection_id)
    REFERENCES analytics.connections (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT meta_ads_daily_campaign_id_format CHECK (campaign_id ~ '^[0-9]{1,30}$'),
  CONSTRAINT meta_ads_daily_campaign_name_length CHECK (char_length(campaign_name) BETWEEN 1 AND 400),
  CONSTRAINT meta_ads_daily_counts_non_negative CHECK (
    impressions >= 0 AND clicks >= 0 AND spend_minor >= 0 AND leads >= 0 AND purchases >= 0
    AND purchase_value_minor >= 0
  ),
  CONSTRAINT meta_ads_daily_currency_format CHECK (currency ~ '^[A-Z]{3}$')
);

COMMENT ON TABLE analytics.meta_ads_daily IS
  'Meta Ads insights per ad account, campaign and day: impressions, clicks, spend, leads, purchases (no personal data).';

CREATE TRIGGER meta_ads_daily_set_updated_at BEFORE UPDATE ON analytics.meta_ads_daily
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE analytics.meta_ads_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.meta_ads_daily FORCE ROW LEVEL SECURITY;

CREATE POLICY meta_ads_daily_tenant_isolation ON analytics.meta_ads_daily
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY meta_ads_daily_agent_read ON analytics.meta_ads_daily
  FOR SELECT TO agency_agent_reader
  USING (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.meta_ads_daily TO agency_app;
GRANT SELECT ON analytics.meta_ads_daily TO agency_agent_reader;

CREATE VIEW analytics_read.meta_ads_daily WITH (security_invoker = true) AS
SELECT c.brand_id,
       f.connection_id,
       c.external_account AS ad_account,
       f.date,
       f.campaign_id,
       f.campaign_name,
       f.impressions,
       f.clicks,
       f.spend_minor,
       f.currency,
       f.leads,
       f.purchases,
       f.purchase_value_minor
  FROM analytics.meta_ads_daily f
  JOIN analytics.connections c ON c.tenant_id = f.tenant_id AND c.id = f.connection_id;

COMMENT ON VIEW analytics_read.meta_ads_daily IS
  'Meta Ads campaigns per day with their brand. Money is in the minor unit of currency (divide by 100 for THB and USD).';

GRANT SELECT ON analytics_read.meta_ads_daily TO agency_agent_reader, agency_app;
