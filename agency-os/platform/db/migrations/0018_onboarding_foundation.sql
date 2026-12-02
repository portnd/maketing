-- Client onboarding and data readiness, phase 1 (ADR 0031, ACTION_PLAN §8.13), owned by
-- modules/onboarding.
--   requirement_statuses  what a person recorded about one manual data requirement of a brand
--                         (asked for, provided, verified, not applicable), who owns it and the
--                         evidence. The requirements themselves are a registry in code; ones the
--                         system derives (documents, profile, data connections) are never stored.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE SCHEMA onboarding;
COMMENT ON SCHEMA onboarding IS 'Client onboarding and data readiness (modules/onboarding, ADR 0031).';
REVOKE ALL ON SCHEMA onboarding FROM PUBLIC;
GRANT USAGE ON SCHEMA onboarding TO agency_app;

CREATE TABLE onboarding.requirement_statuses (
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  requirement_key text        NOT NULL,
  status          text        NOT NULL,
  owner           text        NOT NULL,
  note            text,
  evidence_url    text,
  updated_by_type text        NOT NULL,
  updated_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- One status per requirement and brand; the primary key also serves the brand foreign key.
  CONSTRAINT requirement_statuses_pkey PRIMARY KEY (tenant_id, brand_id, requirement_key),
  CONSTRAINT requirement_statuses_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  -- `engine.name`, as the registry names them (e.g. media.approved_budget).
  CONSTRAINT requirement_statuses_key_format
    CHECK (requirement_key ~ '^[a-z][a-z_]{1,30}\.[a-z][a-z0-9_]{1,60}$'),
  CONSTRAINT requirement_statuses_status_valid
    CHECK (status IN ('missing', 'requested', 'provided', 'verified', 'not_applicable')),
  CONSTRAINT requirement_statuses_owner_valid CHECK (owner IN ('agency', 'client')),
  CONSTRAINT requirement_statuses_note_length CHECK (char_length(note) BETWEEN 1 AND 1000),
  CONSTRAINT requirement_statuses_evidence_url_https
    CHECK (evidence_url ~ '^https://[^[:space:]]+$' AND char_length(evidence_url) <= 2048),
  -- "Verified" always says how: a note, a link, or both.
  CONSTRAINT requirement_statuses_verified_has_evidence
    CHECK (status <> 'verified' OR note IS NOT NULL OR evidence_url IS NOT NULL),
  CONSTRAINT requirement_statuses_updated_by_type_valid
    CHECK (updated_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT requirement_statuses_updated_by_id_length
    CHECK (char_length(updated_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE onboarding.requirement_statuses IS
  'Recorded status, owner and evidence of manual onboarding data requirements per brand.';
COMMENT ON COLUMN onboarding.requirement_statuses.note IS
  'Free text from the team (may name people); never copied into audit metadata.';

CREATE TRIGGER requirement_statuses_set_updated_at BEFORE UPDATE ON onboarding.requirement_statuses
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE onboarding.requirement_statuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding.requirement_statuses FORCE ROW LEVEL SECURITY;

CREATE POLICY requirement_statuses_tenant_isolation ON onboarding.requirement_statuses
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE: "not applicable" or "missing" is recorded as a status, so the history of what
-- was asked stays in the audit log and the row.
GRANT SELECT, INSERT, UPDATE ON onboarding.requirement_statuses TO agency_app;
