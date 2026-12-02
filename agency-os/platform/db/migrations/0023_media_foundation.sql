-- Media Engine L1 (ADR 0042, ACTION_PLAN §8.8), owned by modules/media. Proposals only: nothing
-- here writes to an ad platform (D7: start at L1, recommend only).
--   guardrails               per brand: the maximum change per proposal, how long a proposal stays
--                            valid, the campaigns allowed for automation and the kill switch.
--   spend_caps               per brand and currency: daily and monthly caps in minor units.
--   budget_proposals         budget-change proposals with the performance snapshot they cite,
--                            moving draft → pending_approval → approved | rejected →
--                            applied_manually | expired. Approval is a `media.budget_proposal`
--                            request (core.approval_requests) opened and decided in the same
--                            transaction as the proposal.
--   budget_proposal_changes  one row per campaign a proposal changes.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE SCHEMA media;
COMMENT ON SCHEMA media IS 'Media Engine: guardrails, kill switch and budget proposals (modules/media, ADR 0042).';
REVOKE ALL ON SCHEMA media FROM PUBLIC;
GRANT USAGE ON SCHEMA media TO agency_app;

-- At most 200 distinct Meta campaign ids (decimal strings of 1–30 digits).
CREATE FUNCTION media.campaign_ids_valid(ids text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT cardinality(ids) <= 200
       AND cardinality(ids) = (SELECT count(DISTINCT id) FROM unnest(ids) AS id)
       AND NOT EXISTS (
         SELECT 1 FROM unnest(ids) AS id WHERE id IS NULL OR id !~ '^[0-9]{1,30}$'
       )
  $$;

REVOKE ALL ON FUNCTION media.campaign_ids_valid(text[]) FROM PUBLIC;
-- CHECK constraints run the function as the writer.
GRANT EXECUTE ON FUNCTION media.campaign_ids_valid(text[]) TO agency_app;

CREATE TABLE media.guardrails (
  tenant_id               uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id                uuid        NOT NULL,
  max_change_bp           bigint      NOT NULL,
  proposal_validity_days  bigint      NOT NULL,
  allowed_campaign_ids    text[]      NOT NULL DEFAULT '{}',
  -- Null until a person saves settings (the kill switch alone may create the row).
  settings_updated_by     uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  settings_updated_at     timestamptz,
  kill_switch_state       text        NOT NULL DEFAULT 'active',
  kill_switch_reason      text,
  kill_switch_changed_by  uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  kill_switch_changed_at  timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  -- One row per brand; the primary key also serves the brand and spend-cap foreign keys.
  CONSTRAINT guardrails_pkey PRIMARY KEY (tenant_id, brand_id),
  CONSTRAINT guardrails_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT guardrails_max_change_range CHECK (max_change_bp BETWEEN 1 AND 10000),
  CONSTRAINT guardrails_validity_range CHECK (proposal_validity_days BETWEEN 1 AND 30),
  CONSTRAINT guardrails_campaign_ids_valid CHECK (media.campaign_ids_valid(allowed_campaign_ids)),
  CONSTRAINT guardrails_settings_pair
    CHECK ((settings_updated_by IS NULL) = (settings_updated_at IS NULL)),
  CONSTRAINT guardrails_kill_switch_state_valid CHECK (kill_switch_state IN ('active', 'stopped')),
  -- The reason is a closed list (modules/media STOP_REASONS, RESUME_REASONS) and fits the state.
  CONSTRAINT guardrails_kill_switch_reason_fits CHECK (
    (kill_switch_state = 'stopped' AND coalesce(kill_switch_reason, '') IN (
      'overspend', 'performance_drop', 'tracking_broken', 'brand_safety', 'policy_or_compliance',
      'billing_issue', 'client_request', 'other'))
    OR (kill_switch_state = 'active' AND (kill_switch_reason IS NULL
      OR kill_switch_reason IN ('issue_resolved', 'client_request', 'other')))
  ),
  -- Who, when and why come together: never a stop without a person and a time.
  CONSTRAINT guardrails_kill_switch_change_complete CHECK (
    (kill_switch_reason IS NULL) = (kill_switch_changed_by IS NULL)
    AND (kill_switch_reason IS NULL) = (kill_switch_changed_at IS NULL)
  )
);

COMMENT ON TABLE media.guardrails IS
  'Per-brand guardrails for budget proposals and the kill switch (a recorded instruction to stop; v1 does not write to ad platforms).';

CREATE INDEX guardrails_settings_updated_by_idx ON media.guardrails (settings_updated_by)
  WHERE settings_updated_by IS NOT NULL;
CREATE INDEX guardrails_kill_switch_changed_by_idx ON media.guardrails (kill_switch_changed_by)
  WHERE kill_switch_changed_by IS NOT NULL;

CREATE TRIGGER guardrails_set_updated_at BEFORE UPDATE ON media.guardrails
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE media.guardrails ENABLE ROW LEVEL SECURITY;
ALTER TABLE media.guardrails FORCE ROW LEVEL SECURITY;

CREATE POLICY guardrails_tenant_isolation ON media.guardrails
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE: the kill switch and its history (audit) stay with the brand.
GRANT SELECT, INSERT, UPDATE ON media.guardrails TO agency_app;

CREATE TABLE media.spend_caps (
  tenant_id          uuid        NOT NULL,
  brand_id           uuid        NOT NULL,
  currency           text        NOT NULL,
  daily_cap_minor    bigint      NOT NULL,
  monthly_cap_minor  bigint      NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  -- One cap per currency; the primary key also serves the guardrails foreign key.
  CONSTRAINT spend_caps_pkey PRIMARY KEY (tenant_id, brand_id, currency),
  CONSTRAINT spend_caps_guardrails_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES media.guardrails (tenant_id, brand_id) ON DELETE RESTRICT,
  CONSTRAINT spend_caps_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
  -- Minor units up to 1e12 (modules/media MAX_MONEY_MINOR); a month holds at least one day.
  CONSTRAINT spend_caps_daily_range CHECK (daily_cap_minor BETWEEN 1 AND 1000000000000),
  CONSTRAINT spend_caps_monthly_range
    CHECK (monthly_cap_minor BETWEEN daily_cap_minor AND 1000000000000)
);

COMMENT ON TABLE media.spend_caps IS
  'Daily and monthly spend caps per brand and currency, in the minor unit (satang, cents).';

CREATE TRIGGER spend_caps_set_updated_at BEFORE UPDATE ON media.spend_caps
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE media.spend_caps ENABLE ROW LEVEL SECURITY;
ALTER TABLE media.spend_caps FORCE ROW LEVEL SECURITY;

CREATE POLICY spend_caps_tenant_isolation ON media.spend_caps
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- DELETE: removing a currency's cap is a settings change (audited by the module).
GRANT SELECT, INSERT, UPDATE, DELETE ON media.spend_caps TO agency_app;

CREATE TABLE media.budget_proposals (
  id                    uuid        PRIMARY KEY,
  tenant_id             uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id              uuid        NOT NULL,
  status                text        NOT NULL,
  window_days           bigint      NOT NULL,
  window_from           date        NOT NULL,
  window_to             date        NOT NULL,
  performance_snapshot  jsonb       NOT NULL,
  projections           jsonb       NOT NULL,
  rationale             text        NOT NULL,
  approval_id           uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  submitted_at          timestamptz,
  submitted_by_type     text,
  submitted_by_id       text,
  expires_at            timestamptz,
  decision              text,
  decided_by            uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  decided_at            timestamptz,
  decision_note         text,
  applied_by            uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  applied_at            timestamptz,
  applied_note          text,
  expired_at            timestamptz,
  created_by_type       text        NOT NULL,
  created_by_id         text        NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  -- Target of the changes foreign key.
  CONSTRAINT budget_proposals_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT budget_proposals_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT budget_proposals_status_valid CHECK (
    status IN ('draft', 'pending_approval', 'approved', 'rejected', 'applied_manually', 'expired')
  ),
  CONSTRAINT budget_proposals_window_valid CHECK (
    window_days IN (7, 28) AND window_to - window_from = window_days - 1
  ),
  CONSTRAINT budget_proposals_snapshot_object
    CHECK (jsonb_typeof(performance_snapshot) = 'object'),
  CONSTRAINT budget_proposals_projections_array CHECK (jsonb_typeof(projections) = 'array'),
  CONSTRAINT budget_proposals_rationale_length CHECK (char_length(rationale) BETWEEN 1 AND 4000),
  CONSTRAINT budget_proposals_submission_complete CHECK (
    (submitted_at IS NULL) = (submitted_by_type IS NULL)
    AND (submitted_at IS NULL) = (submitted_by_id IS NULL)
    AND (submitted_at IS NULL) = (approval_id IS NULL)
    AND (submitted_at IS NULL) = (expires_at IS NULL)
  ),
  CONSTRAINT budget_proposals_expiry_after_submission CHECK (expires_at > submitted_at),
  CONSTRAINT budget_proposals_submitted_by_type_valid
    CHECK (submitted_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT budget_proposals_submitted_by_id_length
    CHECK (char_length(submitted_by_id) BETWEEN 1 AND 200),
  -- A draft has not been submitted; everything after it has an approval request.
  CONSTRAINT budget_proposals_submitted_unless_draft
    CHECK ((status = 'draft') = (submitted_at IS NULL)),
  CONSTRAINT budget_proposals_decision_valid CHECK (decision IN ('approved', 'rejected')),
  CONSTRAINT budget_proposals_decision_complete CHECK (
    (decision IS NULL) = (decided_by IS NULL) AND (decision IS NULL) = (decided_at IS NULL)
  ),
  CONSTRAINT budget_proposals_decision_note_length
    CHECK (char_length(decision_note) BETWEEN 1 AND 2000),
  CONSTRAINT budget_proposals_note_needs_decision
    CHECK (decision_note IS NULL OR decision IS NOT NULL),
  CONSTRAINT budget_proposals_undecided_before_decision
    CHECK (status NOT IN ('draft', 'pending_approval') OR decision IS NULL),
  -- Approved money was approved by a person (autonomy L1, ACTION_PLAN §4.4).
  CONSTRAINT budget_proposals_approved_by_a_person
    CHECK (status NOT IN ('approved', 'applied_manually') OR coalesce(decision, '') = 'approved'),
  CONSTRAINT budget_proposals_rejected_decision
    CHECK (status <> 'rejected' OR coalesce(decision, '') = 'rejected'),
  CONSTRAINT budget_proposals_application_complete CHECK (
    (applied_at IS NULL) = (applied_by IS NULL) AND (applied_at IS NULL) = (applied_note IS NULL)
  ),
  CONSTRAINT budget_proposals_applied_status
    CHECK ((status = 'applied_manually') = (applied_at IS NOT NULL)),
  CONSTRAINT budget_proposals_applied_note_length
    CHECK (char_length(applied_note) BETWEEN 1 AND 2000),
  CONSTRAINT budget_proposals_expired_status CHECK ((status = 'expired') = (expired_at IS NOT NULL)),
  CONSTRAINT budget_proposals_created_by_type_valid
    CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT budget_proposals_created_by_id_length
    CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE media.budget_proposals IS
  'Budget-change proposals (L1, approved by a person, applied by hand in Ads Manager) with the performance numbers they cite.';
COMMENT ON COLUMN media.budget_proposals.performance_snapshot IS
  'The deterministic performance view as of drafting (campaign names, spend, leads, purchases, CPL, ROAS, trends); no personal data.';
COMMENT ON COLUMN media.budget_proposals.rationale IS
  'Free text from a person or a chat; never copied into audit metadata or outbox events.';
COMMENT ON COLUMN media.budget_proposals.applied_note IS
  'Free text from the person who changed the budgets in Ads Manager; never copied into audit metadata.';

-- The list (newest first, optionally per status) and the foreign keys.
CREATE INDEX budget_proposals_brand_idx ON media.budget_proposals (tenant_id, brand_id, id);
CREATE INDEX budget_proposals_brand_status_idx
  ON media.budget_proposals (tenant_id, brand_id, status, id);
CREATE INDEX budget_proposals_approval_idx ON media.budget_proposals (approval_id)
  WHERE approval_id IS NOT NULL;
CREATE INDEX budget_proposals_decided_by_idx ON media.budget_proposals (decided_by)
  WHERE decided_by IS NOT NULL;
CREATE INDEX budget_proposals_applied_by_idx ON media.budget_proposals (applied_by)
  WHERE applied_by IS NOT NULL;

CREATE TRIGGER budget_proposals_set_updated_at BEFORE UPDATE ON media.budget_proposals
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE media.budget_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE media.budget_proposals FORCE ROW LEVEL SECURITY;

CREATE POLICY budget_proposals_tenant_isolation ON media.budget_proposals
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
-- Restrictive: on top of the tenant policy, only drafts can be deleted. Everything submitted
-- stays as the record of what was proposed, decided and applied.
CREATE POLICY budget_proposals_delete_drafts_only ON media.budget_proposals
  AS RESTRICTIVE FOR DELETE TO agency_app
  USING (tenant_id = core.current_tenant_id() AND status = 'draft');

GRANT SELECT, INSERT, UPDATE, DELETE ON media.budget_proposals TO agency_app;

CREATE TABLE media.budget_proposal_changes (
  tenant_id                    uuid        NOT NULL,
  proposal_id                  uuid        NOT NULL,
  position                     bigint     NOT NULL,
  campaign_id                  text        NOT NULL,
  campaign_name                text        NOT NULL,
  currency                     text        NOT NULL,
  current_daily_budget_minor   bigint      NOT NULL,
  proposed_daily_budget_minor  bigint      NOT NULL,
  delta_minor                  bigint      NOT NULL,
  change_bp                    bigint      NOT NULL,
  created_at                   timestamptz NOT NULL DEFAULT now(),
  updated_at                   timestamptz NOT NULL DEFAULT now(),
  -- One change per campaign; the primary key also serves the proposal foreign key.
  CONSTRAINT budget_proposal_changes_pkey PRIMARY KEY (tenant_id, proposal_id, campaign_id),
  CONSTRAINT budget_proposal_changes_position_key UNIQUE (tenant_id, proposal_id, position),
  CONSTRAINT budget_proposal_changes_proposal_fk FOREIGN KEY (tenant_id, proposal_id)
    REFERENCES media.budget_proposals (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT budget_proposal_changes_position_range CHECK (position BETWEEN 0 AND 49),
  CONSTRAINT budget_proposal_changes_campaign_id_format CHECK (campaign_id ~ '^[0-9]{1,30}$'),
  CONSTRAINT budget_proposal_changes_campaign_name_length
    CHECK (char_length(campaign_name) BETWEEN 1 AND 400),
  CONSTRAINT budget_proposal_changes_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT budget_proposal_changes_budgets_range CHECK (
    current_daily_budget_minor BETWEEN 1 AND 1000000000000
    AND proposed_daily_budget_minor BETWEEN 1 AND 1000000000000
  ),
  CONSTRAINT budget_proposal_changes_delta_consistent CHECK (
    delta_minor = proposed_daily_budget_minor - current_daily_budget_minor AND delta_minor <> 0
  ),
  -- The guardrails cap a change at 10,000 bp (100%) of the current budget.
  CONSTRAINT budget_proposal_changes_change_range CHECK (change_bp BETWEEN -10000 AND 10000)
);

COMMENT ON TABLE media.budget_proposal_changes IS
  'Per campaign: the daily budget a person read in Ads Manager, the proposed budget and the difference.';

CREATE TRIGGER budget_proposal_changes_set_updated_at BEFORE UPDATE ON media.budget_proposal_changes
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- A submitted proposal's changes are the record a person approved: only a draft's change.
CREATE FUNCTION media.budget_proposal_changes_frozen() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
    DECLARE
      changed media.budget_proposal_changes;
    BEGIN
      IF TG_OP = 'DELETE' THEN
        changed := OLD;
      ELSE
        changed := NEW;
      END IF;
      -- A cascade from a deleted draft finds no parent row: nothing to protect.
      IF EXISTS (
        SELECT 1 FROM media.budget_proposals p
         WHERE p.tenant_id = changed.tenant_id AND p.id = changed.proposal_id
           AND p.status <> 'draft'
      ) THEN
        RAISE EXCEPTION 'budget proposal % is not a draft: its changes are fixed', changed.proposal_id
          USING ERRCODE = 'check_violation';
      END IF;
      IF TG_OP = 'DELETE' THEN
        RETURN OLD;
      END IF;
      RETURN NEW;
    END
  $$;

REVOKE ALL ON FUNCTION media.budget_proposal_changes_frozen() FROM PUBLIC;

CREATE TRIGGER budget_proposal_changes_frozen
  BEFORE INSERT OR UPDATE OR DELETE ON media.budget_proposal_changes
  FOR EACH ROW EXECUTE FUNCTION media.budget_proposal_changes_frozen();

ALTER TABLE media.budget_proposal_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE media.budget_proposal_changes FORCE ROW LEVEL SECURITY;

CREATE POLICY budget_proposal_changes_tenant_isolation ON media.budget_proposal_changes
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No UPDATE: a draft's changes are replaced as a set (DELETE + INSERT).
GRANT SELECT, INSERT, DELETE ON media.budget_proposal_changes TO agency_app;
