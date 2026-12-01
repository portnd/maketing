-- Analytics warehouse (ADR 0028), owned by modules/analytics. Scheduled workers copy marketing
-- data in; agents read it through `analytics_read` and never call provider APIs to read.
--   connections           one per tenant + provider + external account (property, ad account)
--   sync_runs             one row per synced date window: what was fetched and how it went
--   search_console_daily  Google Search Console performance, daily grain
-- Facts are upserted on their natural key, so any window can be synced again safely.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE SCHEMA analytics;
COMMENT ON SCHEMA analytics IS 'Marketing data synced from providers (modules/analytics, ADR 0028).';
REVOKE ALL ON SCHEMA analytics FROM PUBLIC;
GRANT USAGE ON SCHEMA analytics TO agency_app;

-- SHA-256 of the UTF-8 bytes of the values, joined by the unit separator (U+001F, which cannot
-- occur in URLs or search terms). IMMUTABLE is true: the encoding is named, not the server's.
CREATE FUNCTION analytics.dimensions_digest(VARIADIC parts text[]) RETURNS bytea
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT sha256(convert_to(array_to_string(parts, chr(31)), 'UTF8')) $$;

REVOKE ALL ON FUNCTION analytics.dimensions_digest(text[]) FROM PUBLIC;
-- Computing the generated column on insert or update runs the function as the writer.
GRANT EXECUTE ON FUNCTION analytics.dimensions_digest(text[]) TO agency_app;

CREATE TABLE analytics.connections (
  id               uuid        PRIMARY KEY,
  tenant_id        uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id         uuid        NOT NULL,
  provider         text        NOT NULL,
  external_account text        NOT NULL,
  credential_id    uuid,
  status           text        NOT NULL DEFAULT 'active',
  history_start    date        NOT NULL,
  synced_through   date,
  last_synced_at   timestamptz,
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT connections_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT connections_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT connections_credential_fk FOREIGN KEY (tenant_id, credential_id)
    REFERENCES vault.credentials (tenant_id, id) ON DELETE RESTRICT,
  -- One connection per account: two would sync the same data twice.
  CONSTRAINT connections_account_key UNIQUE (tenant_id, provider, external_account),
  CONSTRAINT connections_provider_valid CHECK (provider IN ('search_console', 'ga4', 'meta_ads')),
  CONSTRAINT connections_external_account_length
    CHECK (char_length(external_account) BETWEEN 1 AND 500),
  -- Google sources use the agency's service account (ADR 0028 decision 3); Meta needs the
  -- client's token from the vault.
  CONSTRAINT connections_credential_matches_provider
    CHECK ((provider = 'meta_ads') = (credential_id IS NOT NULL)),
  CONSTRAINT connections_status_valid
    CHECK (status IN ('active', 'paused', 'needs_attention', 'revoked')),
  CONSTRAINT connections_last_error_length CHECK (char_length(last_error) BETWEEN 1 AND 500),
  -- A connection waiting for a person always says what went wrong.
  CONSTRAINT connections_attention_has_error
    CHECK (status <> 'needs_attention' OR last_error IS NOT NULL),
  -- Progress never claims a day before the history starts (the day before means "none yet").
  CONSTRAINT connections_synced_within_history
    CHECK (synced_through IS NULL OR synced_through >= history_start - 1)
);

-- Composite foreign keys to brands and credentials, and the scheduler's "due" scan.
CREATE INDEX connections_brand_idx ON analytics.connections (tenant_id, brand_id);
CREATE INDEX connections_credential_idx ON analytics.connections (tenant_id, credential_id)
  WHERE credential_id IS NOT NULL;
CREATE INDEX connections_active_idx ON analytics.connections (last_synced_at NULLS FIRST)
  WHERE status = 'active';

CREATE TRIGGER connections_set_updated_at BEFORE UPDATE ON analytics.connections
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TABLE analytics.sync_runs (
  id            uuid        PRIMARY KEY,
  tenant_id     uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  connection_id uuid        NOT NULL,
  window_start  date        NOT NULL,
  window_end    date        NOT NULL,
  status        text        NOT NULL,
  rows_written  bigint      NOT NULL DEFAULT 0,
  error         text,
  workflow_id   text        NOT NULL,
  started_at    timestamptz NOT NULL,
  finished_at   timestamptz NOT NULL,
  CONSTRAINT sync_runs_connection_fk FOREIGN KEY (tenant_id, connection_id)
    REFERENCES analytics.connections (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT sync_runs_window_ordered CHECK (window_end >= window_start),
  CONSTRAINT sync_runs_status_valid CHECK (status IN ('succeeded', 'failed')),
  CONSTRAINT sync_runs_rows_non_negative CHECK (rows_written >= 0),
  CONSTRAINT sync_runs_error_length CHECK (char_length(error) BETWEEN 1 AND 500),
  CONSTRAINT sync_runs_outcome_consistent CHECK ((status = 'failed') = (error IS NOT NULL)),
  CONSTRAINT sync_runs_workflow_id_length CHECK (char_length(workflow_id) BETWEEN 1 AND 200),
  CONSTRAINT sync_runs_finished_after_start CHECK (finished_at >= started_at)
);

CREATE INDEX sync_runs_connection_idx
  ON analytics.sync_runs (tenant_id, connection_id, finished_at DESC);

-- A run is a record of what happened: written once, never changed.
CREATE TRIGGER sync_runs_append_only BEFORE UPDATE ON analytics.sync_runs
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

CREATE TABLE analytics.search_console_daily (
  tenant_id     uuid             NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  connection_id uuid             NOT NULL,
  date          date             NOT NULL,
  page          text             NOT NULL,
  query         text             NOT NULL,
  country       text             NOT NULL,
  device        text             NOT NULL,
  clicks        bigint           NOT NULL,
  impressions   bigint           NOT NULL,
  -- Average position over these impressions; views weight it by impressions when aggregating.
  position      double precision NOT NULL,
  sync_run_id   uuid             NOT NULL,
  updated_at    timestamptz      NOT NULL DEFAULT now(),
  -- The natural key is too long for a B-tree (pages and Thai queries), so rows are keyed by a
  -- digest of their dimensions.
  dimensions_digest bytea GENERATED ALWAYS AS (
    analytics.dimensions_digest(VARIADIC ARRAY[page, query, country, device])
  ) STORED,
  CONSTRAINT search_console_daily_pkey
    PRIMARY KEY (tenant_id, connection_id, date, dimensions_digest),
  CONSTRAINT search_console_daily_connection_fk FOREIGN KEY (tenant_id, connection_id)
    REFERENCES analytics.connections (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT search_console_daily_page_length CHECK (char_length(page) BETWEEN 1 AND 2048),
  CONSTRAINT search_console_daily_query_length CHECK (char_length(query) BETWEEN 1 AND 2048),
  CONSTRAINT search_console_daily_country_format CHECK (country ~ '^[a-z]{3}$'),
  CONSTRAINT search_console_daily_device_valid CHECK (device IN ('DESKTOP', 'MOBILE', 'TABLET')),
  CONSTRAINT search_console_daily_counts_non_negative CHECK (clicks >= 0 AND impressions >= 0),
  CONSTRAINT search_console_daily_clicks_within_impressions CHECK (clicks <= impressions),
  CONSTRAINT search_console_daily_position_positive CHECK (position >= 1)
);

COMMENT ON TABLE analytics.search_console_daily IS
  'Google Search Console performance by date, page, query, country and device (no personal data).';

-- "Which pages lost clicks": scans by connection and date range.
CREATE INDEX search_console_daily_page_idx
  ON analytics.search_console_daily (tenant_id, connection_id, page, date);

CREATE TRIGGER search_console_daily_set_updated_at BEFORE UPDATE ON analytics.search_console_daily
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE analytics.connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.connections FORCE ROW LEVEL SECURITY;
ALTER TABLE analytics.sync_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.sync_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE analytics.search_console_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.search_console_daily FORCE ROW LEVEL SECURITY;

CREATE POLICY connections_tenant_isolation ON analytics.connections
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY sync_runs_tenant_isolation ON analytics.sync_runs
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY search_console_daily_tenant_isolation ON analytics.search_console_daily
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.connections TO agency_app;
GRANT SELECT, INSERT ON analytics.sync_runs TO agency_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.search_console_daily TO agency_app;

-- The worker's system role (the outbox relay's) finds the connections that are due for a sync
-- across tenants, like it finds outbox events. Only these four columns, only active connections;
-- the sync itself then runs inside the tenant's own scope as agency_app.
GRANT USAGE ON SCHEMA analytics TO agency_outbox_relay;
GRANT SELECT (tenant_id, id, status, last_synced_at) ON analytics.connections
  TO agency_outbox_relay;
CREATE POLICY connections_scheduler_read ON analytics.connections
  FOR SELECT TO agency_outbox_relay
  USING (status = 'active');

-- ---- The agents' read path (ADR 0028 decision 5) ------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'agency_agent_reader') THEN
    -- Group role for SQL that agents write. Read-only, tenant-scoped by RLS, nothing else.
    CREATE ROLE agency_agent_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

-- Role settings (ALTER ROLE … SET) are not inherited by member login roles, so the statement
-- timeout and the read-only transaction are enforced by the query runner (modules/analytics,
-- runAgentQuery) on every query; privileges below are the boundary that holds regardless.

GRANT USAGE ON SCHEMA core TO agency_agent_reader;
GRANT EXECUTE ON FUNCTION core.current_tenant_id() TO agency_agent_reader;
GRANT USAGE ON SCHEMA analytics TO agency_agent_reader;
-- Only the columns the views need; never the credential reference or error text.
GRANT SELECT (id, tenant_id, brand_id, provider, external_account, status, synced_through)
  ON analytics.connections TO agency_agent_reader;
GRANT SELECT ON analytics.search_console_daily TO agency_agent_reader;

CREATE POLICY connections_agent_read ON analytics.connections
  FOR SELECT TO agency_agent_reader
  USING (tenant_id = core.current_tenant_id());
CREATE POLICY search_console_daily_agent_read ON analytics.search_console_daily
  FOR SELECT TO agency_agent_reader
  USING (tenant_id = core.current_tenant_id());

CREATE SCHEMA analytics_read;
COMMENT ON SCHEMA analytics_read IS
  'Views agents query (ADR 0028). security_invoker: the reader''s own privileges and RLS apply.';
REVOKE ALL ON SCHEMA analytics_read FROM PUBLIC;
GRANT USAGE ON SCHEMA analytics_read TO agency_agent_reader, agency_app;

CREATE VIEW analytics_read.search_console_daily WITH (security_invoker = true) AS
SELECT c.brand_id,
       f.connection_id,
       c.external_account AS property,
       f.date,
       f.page,
       f.query,
       f.country,
       f.device,
       f.clicks,
       f.impressions,
       CASE WHEN f.impressions > 0 THEN f.clicks::double precision / f.impressions END AS ctr,
       f.position
  FROM analytics.search_console_daily f
  JOIN analytics.connections c ON c.tenant_id = f.tenant_id AND c.id = f.connection_id;

COMMENT ON VIEW analytics_read.search_console_daily IS
  'Search Console rows with their brand. Aggregate position as sum(position * impressions) / sum(impressions).';

GRANT SELECT ON analytics_read.search_console_daily TO agency_agent_reader, agency_app;
