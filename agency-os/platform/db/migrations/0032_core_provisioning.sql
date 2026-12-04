-- Tenant, member and budget provisioning (ADR 0045).
--
-- Until now tenants, users, memberships and budgets were created only by hand-run SQL as the
-- schema owner. This migration adds the privileged path the API uses instead:
--
--   core.platform_operators  who may create and manage tenants (outside any tenant). Granted only
--                            by SQL (infra/internal/provision-founder.sql); no application path
--                            writes it. agency_app may read the caller's own row, nothing else.
--   core.invitations         one-time invite links. Only the SHA-256 of the token is stored; the
--                            token itself is shown once to the person who created the invitation.
--   agency_provisioner       a dedicated group role (NOLOGIN, NOBYPASSRLS), like
--                            agency_outbox_relay (0005): column-level grants and its own policies.
--                            ADR 0004 requires a dedicated role, never BYPASSRLS.
--
-- Every provisioner write is tied to the tenant the unit of work declares (app.tenant_id), and
-- the audit event lands in that tenant's own chain. Its only cross-tenant reads are the tenant
-- list and budgets (operators manage every tenant), users (global identities, matched by email
-- when an invite is accepted) and the one invitation whose token hash the caller presents.

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'agency_provisioner') THEN
    CREATE ROLE agency_provisioner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

-- The SHA-256 of the invite token presented in this transaction (lower-case hex), set only by
-- the invitation-accept path. Unset resolves to NULL, so the lookup policy below fails closed.
CREATE FUNCTION core.current_invitation_token_sha256() RETURNS bytea
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$
    SELECT CASE
      WHEN pg_catalog.current_setting('app.invitation_token_sha256', true) ~ '^[0-9a-f]{64}$'
      THEN pg_catalog.decode(pg_catalog.current_setting('app.invitation_token_sha256', true), 'hex')
    END
  $$;
REVOKE ALL ON FUNCTION core.current_invitation_token_sha256() FROM PUBLIC;

-- ---- Platform operators ----------------------------------------------------------------------

CREATE TABLE core.platform_operators (
  user_id    uuid        PRIMARY KEY REFERENCES core.users (id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  -- NULL when bootstrapped by SQL before any operator existed (the founder).
  granted_by uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_operators_not_self_granted CHECK (granted_by IS DISTINCT FROM user_id)
);
COMMENT ON TABLE core.platform_operators IS
  'Agency staff who may create and manage tenants (ADR 0045). Granted by SQL only; revoke by deleting the row.';
CREATE INDEX platform_operators_granted_by_idx ON core.platform_operators (granted_by)
  WHERE granted_by IS NOT NULL;

CREATE TRIGGER platform_operators_set_updated_at BEFORE UPDATE ON core.platform_operators
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE core.platform_operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.platform_operators FORCE ROW LEVEL SECURITY;

-- A user can learn whether they themselves are an operator; nobody can list operators.
CREATE POLICY platform_operators_own_row ON core.platform_operators
  FOR SELECT TO agency_app
  USING (user_id = core.current_user_id());

GRANT SELECT (user_id) ON core.platform_operators TO agency_app;

-- ---- Invitations -----------------------------------------------------------------------------

CREATE TABLE core.invitations (
  id           uuid        PRIMARY KEY,
  tenant_id    uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  email        text        NOT NULL,
  role         text        NOT NULL,
  token_sha256 bytea       NOT NULL,
  expires_at   timestamptz NOT NULL,
  accepted_at  timestamptz,
  accepted_by  uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  revoked_at   timestamptz,
  created_by   uuid        NOT NULL REFERENCES core.users (id) ON DELETE RESTRICT,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- A random 256-bit token's hash is unique across every tenant: the accept path finds the
  -- invitation by it before it knows the tenant (the same reasoning as audit_events_hash_key).
  CONSTRAINT invitations_token_sha256_key UNIQUE (token_sha256),
  CONSTRAINT invitations_token_sha256_length CHECK (octet_length(token_sha256) = 32),
  CONSTRAINT invitations_email_format CHECK (
    email = lower(email) AND char_length(email) <= 320 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  -- Mirrors memberships_role_valid.
  CONSTRAINT invitations_role_valid CHECK (role IN (
    'agency_owner', 'strategist', 'creative', 'engineer', 'performance', 'ops',
    'client_admin', 'client_approver', 'client_viewer'
  )),
  CONSTRAINT invitations_expiry_window CHECK (
    expires_at > created_at AND expires_at <= created_at + interval '7 days'
  ),
  CONSTRAINT invitations_accepted_pair CHECK ((accepted_at IS NULL) = (accepted_by IS NULL)),
  CONSTRAINT invitations_single_outcome CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);
COMMENT ON TABLE core.invitations IS
  'One-time invite links (ADR 0045). PII: email. The token is never stored, only its SHA-256.';

-- At most one open invitation per person and tenant: a new invite revokes the previous one.
CREATE UNIQUE INDEX invitations_open_email_key ON core.invitations (tenant_id, email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
-- The members page lists a tenant's invitations newest first.
CREATE INDEX invitations_tenant_created_idx ON core.invitations (tenant_id, created_at DESC, id DESC);
CREATE INDEX invitations_created_by_idx ON core.invitations (tenant_id, created_by);
CREATE INDEX invitations_accepted_by_idx ON core.invitations (tenant_id, accepted_by)
  WHERE accepted_by IS NOT NULL;

CREATE TRIGGER invitations_set_updated_at BEFORE UPDATE ON core.invitations
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE core.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.invitations FORCE ROW LEVEL SECURITY;

-- ---- The provisioner role --------------------------------------------------------------------

GRANT USAGE ON SCHEMA core TO agency_provisioner;
GRANT EXECUTE ON FUNCTION core.current_tenant_id(), core.current_user_id(),
  core.current_invitation_token_sha256() TO agency_provisioner;

-- Tenants: operators list every tenant; a tenant is created or changed only in its own scope.
GRANT SELECT (id, slug, name, status, created_at) ON core.tenants TO agency_provisioner;
GRANT INSERT (id, slug, name) ON core.tenants TO agency_provisioner;
GRANT UPDATE (status) ON core.tenants TO agency_provisioner;
CREATE POLICY tenants_provisioner_read ON core.tenants
  FOR SELECT TO agency_provisioner
  USING (true);
CREATE POLICY tenants_provisioner_write ON core.tenants
  FOR ALL TO agency_provisioner
  USING (id = core.current_tenant_id())
  WITH CHECK (id = core.current_tenant_id());

-- Users: global identities. Read to match an invitee by email or IdP subject; created once, on
-- the first accepted invitation. Never updated or deleted on this path.
GRANT SELECT (id, idp_subject, email, display_name, status) ON core.users TO agency_provisioner;
GRANT INSERT (id, idp_subject, email, display_name) ON core.users TO agency_provisioner;
CREATE POLICY users_provisioner_read ON core.users
  FOR SELECT TO agency_provisioner
  USING (true);
CREATE POLICY users_provisioner_insert ON core.users
  FOR INSERT TO agency_provisioner
  WITH CHECK (true);

-- Memberships: only within the tenant the unit of work acts for.
GRANT SELECT (id, tenant_id, user_id, role, created_at) ON core.memberships TO agency_provisioner;
GRANT INSERT (id, tenant_id, user_id, role) ON core.memberships TO agency_provisioner;
GRANT UPDATE (role) ON core.memberships TO agency_provisioner;
GRANT DELETE ON core.memberships TO agency_provisioner;
CREATE POLICY memberships_provisioner ON core.memberships
  FOR ALL TO agency_provisioner
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- Budgets: operators see every cap in the tenant list; a cap is set only in its tenant's scope.
-- The currency is fixed when the budget is created (the cost ledger compares like with like).
GRANT SELECT (tenant_id, monthly_cap_micros, currency, warning_ratio)
  ON core.tenant_budgets TO agency_provisioner;
GRANT INSERT (tenant_id, monthly_cap_micros, currency, warning_ratio)
  ON core.tenant_budgets TO agency_provisioner;
GRANT UPDATE (monthly_cap_micros, warning_ratio) ON core.tenant_budgets TO agency_provisioner;
CREATE POLICY tenant_budgets_provisioner_read ON core.tenant_budgets
  FOR SELECT TO agency_provisioner
  USING (true);
CREATE POLICY tenant_budgets_provisioner_write ON core.tenant_budgets
  FOR ALL TO agency_provisioner
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- Invitations: managed within their tenant; the accept path may read exactly the one row whose
-- token hash it presents (and then works in that invitation's tenant scope).
GRANT SELECT (id, tenant_id, email, role, expires_at, accepted_at, accepted_by, revoked_at,
  created_by, created_at) ON core.invitations TO agency_provisioner;
GRANT INSERT (id, tenant_id, email, role, token_sha256, expires_at, created_by)
  ON core.invitations TO agency_provisioner;
GRANT UPDATE (accepted_at, accepted_by, revoked_at) ON core.invitations TO agency_provisioner;
CREATE POLICY invitations_provisioner ON core.invitations
  FOR ALL TO agency_provisioner
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY invitations_provisioner_token_lookup ON core.invitations
  FOR SELECT TO agency_provisioner
  USING (token_sha256 = core.current_invitation_token_sha256());

-- Audit: every provisioning action is recorded in the affected tenant's own chain
-- (appendAuditEvent), under the same tenant scope as agency_app's policies.
GRANT SELECT, INSERT, UPDATE ON core.audit_chain_heads TO agency_provisioner;
GRANT INSERT ON core.audit_events TO agency_provisioner;
CREATE POLICY audit_chain_heads_provisioner ON core.audit_chain_heads
  FOR ALL TO agency_provisioner
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY audit_events_provisioner ON core.audit_events
  FOR ALL TO agency_provisioner
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
