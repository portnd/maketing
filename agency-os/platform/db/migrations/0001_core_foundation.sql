-- Core foundation: the application group role, the `core` schema and the helper
-- functions that Row-Level Security policies use to read the access scope.
--
-- Access scope is carried in transaction-local settings set by the application
-- (see src/access-scope.ts):
--   app.tenant_id    the tenant the current unit of work acts for
--   app.user_id      the authenticated user (internal id)
--   app.idp_subject  the identity-provider subject, used only to resolve app.user_id
-- An unset scope resolves to NULL, so every policy fails closed.

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'agency_app') THEN
    -- Group role only. Login roles are provisioned by infrastructure and granted
    -- this role; none of them may own tables or bypass RLS.
    CREATE ROLE agency_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

CREATE SCHEMA core;
COMMENT ON SCHEMA core IS 'Cross-cutting platform tables: tenancy, identity, audit, approvals, cost ledger, outbox.';
REVOKE ALL ON SCHEMA core FROM PUBLIC;
GRANT USAGE ON SCHEMA core TO agency_app;

CREATE FUNCTION core.current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(pg_catalog.current_setting('app.tenant_id', true), '')::uuid $$;

CREATE FUNCTION core.current_user_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(pg_catalog.current_setting('app.user_id', true), '')::uuid $$;

CREATE FUNCTION core.current_idp_subject() RETURNS text
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(pg_catalog.current_setting('app.idp_subject', true), '') $$;

CREATE FUNCTION core.set_updated_at() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END
$$;

CREATE FUNCTION core.forbid_mutation() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  RAISE EXCEPTION 'table %.% is append-only (% is not allowed)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA core FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.current_tenant_id(), core.current_user_id(), core.current_idp_subject()
  TO agency_app;
