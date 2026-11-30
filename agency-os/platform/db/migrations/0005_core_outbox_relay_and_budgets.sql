-- Outbox relay support and per-tenant AI spend budgets.
--
-- The relay publishes outbox events for every tenant, so it runs as its own
-- group role, agency_outbox_relay. That role can read outbox_events across
-- tenants and update only the delivery-bookkeeping columns. It has no access to
-- any other table, and the application role's tenant isolation is unchanged.
--
-- Publishing uses a lease (locked_until) rather than holding a row lock while
-- calling the broker, because network calls are never made inside a transaction.

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE core.outbox_events
  ADD COLUMN next_attempt_at  timestamptz,
  ADD COLUMN locked_until     timestamptz,
  ADD COLUMN dead_lettered_at timestamptz;

-- An event ends either published or dead-lettered, never both.
-- Validated separately (0007) so the check never blocks writes during deploy.
ALTER TABLE core.outbox_events
  ADD CONSTRAINT outbox_events_single_terminal_state
  CHECK (published_at IS NULL OR dead_lettered_at IS NULL) NOT VALID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'agency_outbox_relay') THEN
    CREATE ROLE agency_outbox_relay NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA core TO agency_outbox_relay;
GRANT SELECT ON core.outbox_events TO agency_outbox_relay;
-- Column-level: the relay can never rewrite an event's payload, type or tenant.
GRANT UPDATE (published_at, attempts, last_error, next_attempt_at, locked_until, dead_lettered_at)
  ON core.outbox_events TO agency_outbox_relay;

-- Cross-tenant by design, and limited to this role and this table.
CREATE POLICY outbox_events_relay_read ON core.outbox_events
  FOR SELECT TO agency_outbox_relay
  USING (true);
CREATE POLICY outbox_events_relay_update ON core.outbox_events
  FOR UPDATE TO agency_outbox_relay
  USING (true)
  WITH CHECK (true);

CREATE TABLE core.tenant_budgets (
  tenant_id          uuid          PRIMARY KEY REFERENCES core.tenants (id) ON DELETE RESTRICT,
  -- Integer micro-units of `currency` per calendar month (Asia/Bangkok).
  monthly_cap_micros bigint        NOT NULL,
  currency           text          NOT NULL,
  warning_ratio      numeric(3, 2) NOT NULL DEFAULT 0.80,
  created_at         timestamptz   NOT NULL DEFAULT now(),
  updated_at         timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT tenant_budgets_cap_positive CHECK (monthly_cap_micros > 0),
  CONSTRAINT tenant_budgets_currency_iso4217 CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT tenant_budgets_warning_ratio_range CHECK (warning_ratio > 0 AND warning_ratio < 1)
);
COMMENT ON TABLE core.tenant_budgets IS 'Monthly AI/generation/API spend cap per tenant. No row means no paid work is allowed.';

CREATE TRIGGER tenant_budgets_set_updated_at BEFORE UPDATE ON core.tenant_budgets
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE core.tenant_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenant_budgets FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_budgets_tenant_isolation ON core.tenant_budgets
  FOR SELECT TO agency_app
  USING (tenant_id = core.current_tenant_id());

-- Budgets are set through the provisioning path; services only read them.
GRANT SELECT ON core.tenant_budgets TO agency_app;
