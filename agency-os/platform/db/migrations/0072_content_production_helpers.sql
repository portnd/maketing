-- The computers that start Claude when an order arrives, owned by modules/content (ADR 0066).
--   production_helpers   one small program on the agency's computer, with its own narrow key. It
--                        asks the API whether an order waits and says how the computer is doing
--                        (free disk, how many runs it has going); the console shows whether one is
--                        on. The key only waits for orders: Claude takes them under a person's
--                        own login, as before.
--
-- Only the SHA-256 of the key is stored; the key itself is shown once to whoever connected the
-- computer (as core.invitations, 0049). The waiting route is public and learns the tenant from
-- the key, so a transaction may read exactly the one row whose hash it presents, nothing else.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- The SHA-256 of the helper key presented in this transaction (lower-case hex), set only by the
-- waiting route. Unset resolves to NULL, so the lookup policy below fails closed.
CREATE FUNCTION content.current_production_helper_token_sha256() RETURNS bytea
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$
    SELECT CASE
      WHEN pg_catalog.current_setting('app.production_helper_token_sha256', true) ~ '^[0-9a-f]{64}$'
      THEN pg_catalog.decode(
        pg_catalog.current_setting('app.production_helper_token_sha256', true), 'hex'
      )
    END
  $$;
REVOKE ALL ON FUNCTION content.current_production_helper_token_sha256() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION content.current_production_helper_token_sha256() TO agency_app;

CREATE TABLE content.production_helpers (
  id           uuid         PRIMARY KEY,
  tenant_id    uuid         NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  name         text         NOT NULL,
  token_sha256 bytea        NOT NULL,
  created_by   uuid         NOT NULL REFERENCES core.users (id) ON DELETE RESTRICT,
  created_at   timestamptz  NOT NULL,
  -- What the computer said the last time it asked; all three are set together. `running` is a
  -- bigint (Squawk prefers it to smallint, as attempts in 0068); the CHECK keeps it to 0..8.
  last_seen_at timestamptz,
  disk_free_gb numeric(6,1),
  running      bigint,
  revoked_at   timestamptz,
  updated_at   timestamptz  NOT NULL,
  -- Keys are looked up before the tenant is known, so a hash is unique across tenants.
  CONSTRAINT production_helpers_token_unique UNIQUE (token_sha256),
  CONSTRAINT production_helpers_token_length CHECK (octet_length(token_sha256) = 32),
  CONSTRAINT production_helpers_name_valid
    CHECK (char_length(name) BETWEEN 1 AND 80 AND name = btrim(name)),
  CONSTRAINT production_helpers_disk_valid CHECK (disk_free_gb >= 0),
  CONSTRAINT production_helpers_running_valid CHECK (running BETWEEN 0 AND 8),
  CONSTRAINT production_helpers_seen_complete CHECK (
    (last_seen_at IS NULL) = (disk_free_gb IS NULL)
    AND (last_seen_at IS NULL) = (running IS NULL)
  ),
  CONSTRAINT production_helpers_revoked_after_created
    CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

COMMENT ON TABLE content.production_helpers IS
  'Computers that start Claude when a production order waits (ADR 0066). Only the key''s SHA-256 is stored.';

-- The workspace's computers, and the person who connected each (FK).
CREATE INDEX production_helpers_created_by_idx
  ON content.production_helpers (tenant_id, created_by);

ALTER TABLE content.production_helpers ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.production_helpers FORCE ROW LEVEL SECURITY;

CREATE POLICY production_helpers_tenant_isolation ON content.production_helpers
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
-- The waiting route reads the one helper whose key it was given, and then works in its tenant.
CREATE POLICY production_helpers_token_lookup ON content.production_helpers
  FOR SELECT TO agency_app
  USING (token_sha256 = content.current_production_helper_token_sha256());

-- A key is revoked, never deleted or changed; only what the computer reports moves.
GRANT SELECT ON content.production_helpers TO agency_app;
GRANT INSERT (id, tenant_id, name, token_sha256, created_by, created_at, updated_at)
  ON content.production_helpers TO agency_app;
GRANT UPDATE (last_seen_at, disk_free_gb, running, revoked_at, updated_at)
  ON content.production_helpers TO agency_app;
