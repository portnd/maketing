-- AI profile extraction jobs (ADR 0025). A request is recorded here and handed to the worker
-- through the outbox; the extraction itself (a long model call) runs in a Temporal activity,
-- never inside an HTTP request. One pending job per brand makes requests idempotent.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE brand_brain.profile_extractions (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id          uuid        NOT NULL,
  status            text        NOT NULL DEFAULT 'pending',
  requested_by_type text        NOT NULL,
  requested_by_id   text        NOT NULL,
  profile_version   bigint,
  failure_reason    text,
  completed_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profile_extractions_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  -- The draft the job produced; profiles are never deleted, so the reference stays valid.
  CONSTRAINT profile_extractions_profile_fk FOREIGN KEY (tenant_id, brand_id, profile_version)
    REFERENCES brand_brain.profiles (tenant_id, brand_id, version) ON DELETE RESTRICT,
  CONSTRAINT profile_extractions_status_valid
    CHECK (status IN ('pending', 'succeeded', 'failed')),
  CONSTRAINT profile_extractions_requested_by_type_valid
    CHECK (requested_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT profile_extractions_requested_by_id_length
    CHECK (char_length(requested_by_id) BETWEEN 1 AND 200),
  CONSTRAINT profile_extractions_failure_reason_length
    CHECK (char_length(failure_reason) BETWEEN 1 AND 500),
  -- Succeeded exactly when a draft version is recorded, failed exactly when a reason is, and
  -- completed (either way) exactly when a completion time is.
  CONSTRAINT profile_extractions_outcome_consistent CHECK (
    (status = 'succeeded') = (profile_version IS NOT NULL)
    AND (status = 'failed') = (failure_reason IS NOT NULL)
    AND (status = 'pending') = (completed_at IS NULL)
  )
);

-- At most one job in flight per brand: a second request returns the pending one.
CREATE UNIQUE INDEX profile_extractions_one_pending_per_brand
  ON brand_brain.profile_extractions (tenant_id, brand_id) WHERE status = 'pending';
-- Listing a brand's jobs and the composite foreign key to brands.
CREATE INDEX profile_extractions_brand_idx
  ON brand_brain.profile_extractions (tenant_id, brand_id, id);

CREATE TRIGGER profile_extractions_set_updated_at BEFORE UPDATE ON brand_brain.profile_extractions
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE brand_brain.profile_extractions ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_brain.profile_extractions FORCE ROW LEVEL SECURITY;

CREATE POLICY profile_extractions_tenant_isolation ON brand_brain.profile_extractions
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE: jobs are an audit-relevant record of what the AI drafted and when.
GRANT SELECT, INSERT, UPDATE ON brand_brain.profile_extractions TO agency_app;
