-- Tenancy and identity: tenants (agency clients), users (global identities from
-- the IdP) and memberships (a user's role inside a tenant).

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE core.tenants (
  id         uuid        PRIMARY KEY,
  slug       text        NOT NULL,
  name       text        NOT NULL,
  status     text        NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tenants_slug_key UNIQUE (slug),
  CONSTRAINT tenants_slug_format CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  CONSTRAINT tenants_name_length CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT tenants_status_valid CHECK (status IN ('active', 'suspended', 'offboarded'))
);
COMMENT ON TABLE core.tenants IS 'Agency clients. Never hard-deleted: offboarding sets status.';

CREATE TABLE core.users (
  id           uuid        PRIMARY KEY,
  idp_subject  text        NOT NULL,
  email        text        NOT NULL,
  display_name text        NOT NULL,
  status       text        NOT NULL DEFAULT 'active',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_idp_subject_key UNIQUE (idp_subject),
  CONSTRAINT users_email_key UNIQUE (email),
  CONSTRAINT users_idp_subject_length CHECK (char_length(idp_subject) BETWEEN 1 AND 255),
  CONSTRAINT users_email_format CHECK (
    email = lower(email) AND char_length(email) <= 320 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  CONSTRAINT users_display_name_length CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 200),
  CONSTRAINT users_status_valid CHECK (status IN ('active', 'disabled'))
);
COMMENT ON TABLE core.users IS 'Global identities (PII: email, display_name). Visible only to themselves and to tenants they belong to.';

CREATE TABLE core.memberships (
  id         uuid        PRIMARY KEY,
  tenant_id  uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  user_id    uuid        NOT NULL REFERENCES core.users (id) ON DELETE RESTRICT,
  role       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT memberships_tenant_user_key UNIQUE (tenant_id, user_id),
  CONSTRAINT memberships_role_valid CHECK (role IN (
    'agency_owner', 'strategist', 'creative', 'engineer', 'performance', 'ops',
    'client_admin', 'client_approver', 'client_viewer'
  ))
);
-- tenant_id is covered by memberships_tenant_user_key; user_id needs its own index.
CREATE INDEX memberships_user_id_idx ON core.memberships (user_id);

CREATE TRIGGER tenants_set_updated_at BEFORE UPDATE ON core.tenants
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON core.users
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER memberships_set_updated_at BEFORE UPDATE ON core.memberships
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- Row-Level Security: enabled and forced on every table (owners included).
ALTER TABLE core.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenants FORCE ROW LEVEL SECURITY;
ALTER TABLE core.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.users FORCE ROW LEVEL SECURITY;
ALTER TABLE core.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.memberships FORCE ROW LEVEL SECURITY;

-- A membership is visible within its tenant, and to the user it belongs to.
CREATE POLICY memberships_visibility ON core.memberships
  FOR SELECT TO agency_app
  USING (tenant_id = core.current_tenant_id() OR user_id = core.current_user_id());

-- A tenant is visible when it is the current tenant or the user is a member of it.
CREATE POLICY tenants_visibility ON core.tenants
  FOR SELECT TO agency_app
  USING (
    id = core.current_tenant_id()
    OR id IN (SELECT m.tenant_id FROM core.memberships AS m WHERE m.user_id = core.current_user_id())
  );

-- A user is visible to themselves (by IdP subject during sign-in, then by id) and
-- to the tenants they are a member of.
CREATE POLICY users_visibility ON core.users
  FOR SELECT TO agency_app
  USING (
    idp_subject = core.current_idp_subject()
    OR id = core.current_user_id()
    OR id IN (SELECT m.user_id FROM core.memberships AS m WHERE m.tenant_id = core.current_tenant_id())
  );

-- Provisioning (creating tenants, users, memberships) happens through a separate
-- privileged path; the application role can only read.
GRANT SELECT ON core.tenants, core.users, core.memberships TO agency_app;
