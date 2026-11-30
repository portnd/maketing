-- Tamper-evident, append-only audit log (ENGINEERING_STANDARDS §5).
-- Each tenant has its own hash chain: hash = sha256(prev_hash || canonical(event)).
-- audit_chain_heads holds the tip of each chain and is locked (SELECT … FOR UPDATE)
-- while appending, which serialises writers per tenant and keeps `seq` gapless.

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE core.audit_chain_heads (
  tenant_id  uuid        PRIMARY KEY REFERENCES core.tenants (id) ON DELETE RESTRICT,
  last_seq   bigint      NOT NULL,
  last_hash  bytea       NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_chain_heads_last_seq_non_negative CHECK (last_seq >= 0),
  CONSTRAINT audit_chain_heads_last_hash_length CHECK (octet_length(last_hash) = 32)
);

CREATE TABLE core.audit_events (
  id          uuid        PRIMARY KEY,
  tenant_id   uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  seq         bigint      NOT NULL,
  occurred_at timestamptz NOT NULL,
  actor_type  text        NOT NULL,
  actor_id    text        NOT NULL,
  action      text        NOT NULL,
  target_type text,
  target_id   text,
  metadata    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  prev_hash   bytea       NOT NULL,
  hash        bytea       NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_events_tenant_seq_key UNIQUE (tenant_id, seq),
  CONSTRAINT audit_events_hash_key UNIQUE (hash),
  CONSTRAINT audit_events_seq_positive CHECK (seq >= 1),
  CONSTRAINT audit_events_actor_type_valid CHECK (actor_type IN ('user', 'agent', 'system')),
  CONSTRAINT audit_events_actor_id_length CHECK (char_length(actor_id) BETWEEN 1 AND 200),
  CONSTRAINT audit_events_action_format CHECK (action ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  CONSTRAINT audit_events_target_pair CHECK ((target_type IS NULL) = (target_id IS NULL)),
  CONSTRAINT audit_events_target_type_length CHECK (char_length(target_type) BETWEEN 1 AND 100),
  CONSTRAINT audit_events_target_id_length CHECK (char_length(target_id) BETWEEN 1 AND 200),
  CONSTRAINT audit_events_metadata_object CHECK (jsonb_typeof(metadata) = 'object'),
  CONSTRAINT audit_events_prev_hash_length CHECK (octet_length(prev_hash) = 32),
  CONSTRAINT audit_events_hash_length CHECK (octet_length(hash) = 32)
);
COMMENT ON TABLE core.audit_events IS 'Append-only. No updated_at by design: rows are immutable.';

CREATE TRIGGER audit_chain_heads_set_updated_at BEFORE UPDATE ON core.audit_chain_heads
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- Immutability is enforced for every role, not only by missing grants.
CREATE TRIGGER audit_events_forbid_update_delete BEFORE UPDATE OR DELETE ON core.audit_events
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();
CREATE TRIGGER audit_events_forbid_truncate BEFORE TRUNCATE ON core.audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION core.forbid_mutation();

ALTER TABLE core.audit_chain_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.audit_chain_heads FORCE ROW LEVEL SECURITY;
ALTER TABLE core.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.audit_events FORCE ROW LEVEL SECURITY;

CREATE POLICY audit_chain_heads_tenant_isolation ON core.audit_chain_heads
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

CREATE POLICY audit_events_tenant_isolation ON core.audit_events
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, UPDATE ON core.audit_chain_heads TO agency_app;
GRANT SELECT, INSERT ON core.audit_events TO agency_app;
