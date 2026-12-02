-- Seal the tenant scope of agent-written SQL (ADR 0028 §5, amendment 2026-12-02).
--
-- The gap: agency_agent_reader's policies compared tenant_id with core.current_tenant_id(), which
-- reads the transaction setting `app.tenant_id`. Any role may call pg_catalog.set_config(), so a
-- single SELECT written by an agent (for example one steered by a planted search term) could run
-- `set_config('app.tenant_id', '<another tenant>', true)` and then read that tenant's facts, even
-- inside the runner's READ ONLY transaction. Revoking set_config is not possible on managed
-- PostgreSQL (it needs a superuser) and would break every other role.
--
-- The fix: the reader's tenant comes from a row the reader cannot write, keyed by the current
-- transaction id.
--   analytics.enter_agent_scope(tenant)  SECURITY DEFINER: records the tenant for this transaction.
--                                        It refuses a second call in the same transaction, and it
--                                        writes, so it also fails once the transaction is READ ONLY.
--   analytics.agent_tenant_id()          SECURITY DEFINER: the tenant recorded for this transaction,
--                                        or NULL.
-- The query runner enters the scope, then makes the transaction READ ONLY, then runs the agent's
-- SQL. set_config can still change `app.tenant_id`, but the reader's policies no longer read it.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE analytics.agent_scopes (
  -- The top-level transaction that entered the scope; a new transaction never matches an old row.
  xact_id    xid8        PRIMARY KEY,
  tenant_id  uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE analytics.agent_scopes IS
  'The tenant each agent-query transaction is sealed to (ADR 0028 §5). Written and read only through SECURITY DEFINER functions; rows expire after an hour.';

-- The foreign key to tenants, and the hourly expiry.
CREATE INDEX agent_scopes_tenant_idx ON analytics.agent_scopes (tenant_id);
CREATE INDEX agent_scopes_created_at_idx ON analytics.agent_scopes (created_at);

-- No role holds a privilege on the table; only the two functions below (running as its owner)
-- touch it. FORCE keeps the owner to these policies too: its own transaction's row only, plus
-- expired rows so that they can be deleted (a DELETE must also see the rows it removes).
ALTER TABLE analytics.agent_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.agent_scopes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON analytics.agent_scopes FROM PUBLIC;

CREATE POLICY agent_scopes_own_transaction_read ON analytics.agent_scopes
  FOR SELECT
  USING (
    xact_id = pg_catalog.pg_current_xact_id_if_assigned()
    OR created_at < pg_catalog.now() - interval '1 hour'
  );
CREATE POLICY agent_scopes_own_transaction_insert ON analytics.agent_scopes
  FOR INSERT
  WITH CHECK (xact_id = pg_catalog.pg_current_xact_id());
CREATE POLICY agent_scopes_expired_delete ON analytics.agent_scopes
  FOR DELETE
  USING (created_at < pg_catalog.now() - interval '1 hour');

CREATE FUNCTION analytics.enter_agent_scope(p_tenant_id uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'an agent scope needs a tenant' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (
    SELECT FROM analytics.agent_scopes WHERE xact_id = pg_catalog.pg_current_xact_id_if_assigned()
  ) THEN
    RAISE EXCEPTION 'the agent scope of this transaction is already set'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM analytics.agent_scopes WHERE created_at < pg_catalog.now() - interval '1 hour';
  INSERT INTO analytics.agent_scopes (xact_id, tenant_id)
    VALUES (pg_catalog.pg_current_xact_id(), p_tenant_id);
END
$$;

CREATE FUNCTION analytics.agent_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.tenant_id FROM analytics.agent_scopes s
     WHERE s.xact_id = pg_catalog.pg_current_xact_id_if_assigned()
  $$;

REVOKE ALL ON FUNCTION analytics.enter_agent_scope(uuid), analytics.agent_tenant_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.enter_agent_scope(uuid), analytics.agent_tenant_id()
  TO agency_agent_reader;

-- The reader's policies read the sealed tenant. The sub-select runs the function once per query,
-- not once per row.
ALTER POLICY connections_agent_read ON analytics.connections
  USING (tenant_id = (SELECT analytics.agent_tenant_id()));
ALTER POLICY search_console_daily_agent_read ON analytics.search_console_daily
  USING (tenant_id = (SELECT analytics.agent_tenant_id()));
ALTER POLICY ga4_daily_agent_read ON analytics.ga4_daily
  USING (tenant_id = (SELECT analytics.agent_tenant_id()));
ALTER POLICY meta_ads_daily_agent_read ON analytics.meta_ads_daily
  USING (tenant_id = (SELECT analytics.agent_tenant_id()));

-- The reader no longer needs the request scope at all.
REVOKE EXECUTE ON FUNCTION core.current_tenant_id() FROM agency_agent_reader;
REVOKE USAGE ON SCHEMA core FROM agency_agent_reader;
