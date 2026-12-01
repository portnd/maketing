-- Credential vault (ADR 0028 decision 4), owned by platform/vault. Per-tenant secrets such as a
-- client's Meta System User token, stored with envelope encryption:
--   ciphertext  AES-256-GCM of the secret under a fresh 256-bit data key
--   wrapped_key the data key, wrapped with the vault's RSA-OAEP-256 public key `key_id`
-- The database never sees plaintext or the private key; only the worker can unwrap. The GCM
-- additional data binds a ciphertext to its tenant, id, provider and purpose, so a row copied
-- elsewhere does not decrypt.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE SCHEMA vault;
COMMENT ON SCHEMA vault IS 'Envelope-encrypted per-tenant credentials (platform/vault, ADR 0028).';
REVOKE ALL ON SCHEMA vault FROM PUBLIC;
GRANT USAGE ON SCHEMA vault TO agency_app;

CREATE TABLE vault.credentials (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  provider        text        NOT NULL,
  purpose         text        NOT NULL,
  label           text        NOT NULL,
  key_id          text        NOT NULL,
  wrapped_key     bytea       NOT NULL,
  iv              bytea       NOT NULL,
  ciphertext      bytea       NOT NULL,
  auth_tag        bytea       NOT NULL,
  rotate_after    timestamptz NOT NULL,
  revoked_at      timestamptz,
  revoked_reason  text,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- Target of composite foreign keys that must stay within one tenant.
  CONSTRAINT credentials_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT credentials_provider_format CHECK (provider ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT credentials_purpose_valid CHECK (purpose IN ('read', 'write')),
  CONSTRAINT credentials_label_length CHECK (char_length(label) BETWEEN 1 AND 200),
  CONSTRAINT credentials_key_id_format CHECK (key_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  -- RSA-3072 OAEP output is 384 bytes; allow 2048–4096-bit keys for rotation.
  CONSTRAINT credentials_wrapped_key_length CHECK (octet_length(wrapped_key) BETWEEN 256 AND 512),
  CONSTRAINT credentials_iv_length CHECK (octet_length(iv) = 12),
  CONSTRAINT credentials_ciphertext_length CHECK (octet_length(ciphertext) BETWEEN 1 AND 65536),
  CONSTRAINT credentials_auth_tag_length CHECK (octet_length(auth_tag) = 16),
  CONSTRAINT credentials_revoked_reason_length CHECK (char_length(revoked_reason) BETWEEN 1 AND 500),
  -- A revocation always says why, and a reason only exists on a revoked credential.
  CONSTRAINT credentials_revocation_consistent
    CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
  CONSTRAINT credentials_created_by_type_valid
    CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT credentials_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE vault.credentials IS
  'Per-tenant provider credentials, envelope-encrypted. Never holds plaintext (ADR 0028).';

-- Re-wrapping after a vault key rotation finds the rows still on an old key.
CREATE INDEX credentials_key_id_idx ON vault.credentials (key_id);
-- Sentinel lists credentials due for rotation.
CREATE INDEX credentials_rotate_after_idx ON vault.credentials (tenant_id, rotate_after)
  WHERE revoked_at IS NULL;

CREATE TRIGGER credentials_set_updated_at BEFORE UPDATE ON vault.credentials
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE vault.credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault.credentials FORCE ROW LEVEL SECURITY;

CREATE POLICY credentials_tenant_isolation ON vault.credentials
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- UPDATE for revocation and re-wrapping; DELETE only for offboarding a tenant.
GRANT SELECT, INSERT, UPDATE, DELETE ON vault.credentials TO agency_app;
