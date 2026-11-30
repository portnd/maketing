-- Workflow support tables shared by every engine:
--   approval_requests  human-in-the-loop gates for agent actions (autonomy levels L1/L2)
--   cost_entries       per-tenant ledger of AI / generation / platform-API spend
--   outbox_events      transactional outbox for reliable domain-event publication

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE core.approval_requests (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  kind              text        NOT NULL,
  subject_type      text        NOT NULL,
  subject_id        text        NOT NULL,
  status            text        NOT NULL DEFAULT 'pending',
  requested_by_type text        NOT NULL,
  requested_by_id   text        NOT NULL,
  payload           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  expires_at        timestamptz,
  decided_by        uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  decided_at        timestamptz,
  decision_note     text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT approval_requests_kind_format CHECK (kind ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  CONSTRAINT approval_requests_subject_type_length CHECK (char_length(subject_type) BETWEEN 1 AND 100),
  CONSTRAINT approval_requests_subject_id_length CHECK (char_length(subject_id) BETWEEN 1 AND 200),
  CONSTRAINT approval_requests_status_valid CHECK (
    status IN ('pending', 'approved', 'rejected', 'expired', 'cancelled')
  ),
  CONSTRAINT approval_requests_requested_by_type_valid CHECK (
    requested_by_type IN ('user', 'agent', 'system')
  ),
  CONSTRAINT approval_requests_requested_by_id_length CHECK (char_length(requested_by_id) BETWEEN 1 AND 200),
  CONSTRAINT approval_requests_payload_object CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT approval_requests_decision_note_length CHECK (char_length(decision_note) <= 2000),
  -- A decision is recorded exactly when a human approved or rejected.
  CONSTRAINT approval_requests_decision_consistent CHECK (
    (status IN ('approved', 'rejected')) = (decided_by IS NOT NULL AND decided_at IS NOT NULL)
    AND (decided_by IS NULL) = (decided_at IS NULL)
  ),
  CONSTRAINT approval_requests_expiry_after_creation CHECK (expires_at IS NULL OR expires_at > created_at)
);
-- Approval queue: pending items per tenant, oldest first.
CREATE INDEX approval_requests_tenant_status_created_idx
  ON core.approval_requests (tenant_id, status, created_at);
CREATE INDEX approval_requests_decided_by_idx ON core.approval_requests (decided_by)
  WHERE decided_by IS NOT NULL;

CREATE TABLE core.cost_entries (
  id             uuid           PRIMARY KEY,
  tenant_id      uuid           NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  occurred_at    timestamptz    NOT NULL,
  category       text           NOT NULL,
  provider       text           NOT NULL,
  model          text,
  quantity       numeric(20, 6) NOT NULL,
  unit           text           NOT NULL,
  -- Money as integer micro-units of `currency` (LLM costs are sub-cent).
  amount_micros  bigint         NOT NULL,
  currency       text           NOT NULL,
  reference_type text,
  reference_id   text,
  created_at     timestamptz    NOT NULL DEFAULT now(),
  updated_at     timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT cost_entries_category_valid CHECK (
    category IN ('llm', 'generation', 'platform_api', 'infrastructure')
  ),
  CONSTRAINT cost_entries_provider_length CHECK (char_length(provider) BETWEEN 1 AND 100),
  CONSTRAINT cost_entries_model_length CHECK (char_length(model) BETWEEN 1 AND 200),
  CONSTRAINT cost_entries_quantity_non_negative CHECK (quantity >= 0),
  CONSTRAINT cost_entries_unit_length CHECK (char_length(unit) BETWEEN 1 AND 50),
  CONSTRAINT cost_entries_amount_non_negative CHECK (amount_micros >= 0),
  CONSTRAINT cost_entries_currency_iso4217 CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT cost_entries_reference_pair CHECK ((reference_type IS NULL) = (reference_id IS NULL))
);
-- Spend reporting per tenant over time.
CREATE INDEX cost_entries_tenant_occurred_idx ON core.cost_entries (tenant_id, occurred_at);

CREATE TABLE core.outbox_events (
  id             uuid        PRIMARY KEY,
  tenant_id      uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  aggregate_type text        NOT NULL,
  aggregate_id   text        NOT NULL,
  event_type     text        NOT NULL,
  payload        jsonb       NOT NULL,
  occurred_at    timestamptz NOT NULL,
  published_at   timestamptz,
  attempts       bigint      NOT NULL DEFAULT 0,
  last_error     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT outbox_events_aggregate_type_length CHECK (char_length(aggregate_type) BETWEEN 1 AND 100),
  CONSTRAINT outbox_events_aggregate_id_length CHECK (char_length(aggregate_id) BETWEEN 1 AND 200),
  CONSTRAINT outbox_events_event_type_format CHECK (event_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  CONSTRAINT outbox_events_payload_object CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT outbox_events_attempts_non_negative CHECK (attempts >= 0),
  CONSTRAINT outbox_events_last_error_length CHECK (char_length(last_error) <= 4000)
);
-- The relay only ever scans unpublished events, so the index stays small.
CREATE INDEX outbox_events_unpublished_idx ON core.outbox_events (tenant_id, occurred_at)
  WHERE published_at IS NULL;

CREATE TRIGGER approval_requests_set_updated_at BEFORE UPDATE ON core.approval_requests
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER cost_entries_set_updated_at BEFORE UPDATE ON core.cost_entries
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER outbox_events_set_updated_at BEFORE UPDATE ON core.outbox_events
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE core.approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.approval_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE core.cost_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.cost_entries FORCE ROW LEVEL SECURITY;
ALTER TABLE core.outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.outbox_events FORCE ROW LEVEL SECURITY;

CREATE POLICY approval_requests_tenant_isolation ON core.approval_requests
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

CREATE POLICY cost_entries_tenant_isolation ON core.cost_entries
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

CREATE POLICY outbox_events_tenant_isolation ON core.outbox_events
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, UPDATE ON core.approval_requests TO agency_app;
GRANT SELECT, INSERT ON core.cost_entries TO agency_app;
GRANT SELECT, INSERT, UPDATE ON core.outbox_events TO agency_app;
