-- B2B Pipeline v1 (ADR 0036, ACTION_PLAN §6 W10–W11 and §8.7), owned by modules/pipeline.
--   brand_settings   a brand's Ideal Customer Profile and the win probability of each open stage
--   accounts         organisations a brand sells to, with where each record came from
--   contacts         people at an account (personal data: name, role, business email, phone),
--                    with their source and a one-way opt-out
--   deals            opportunities with an account, moving through a fixed stage machine
--   outreach_drafts  messages drafted for one contact, approved by a person, sent by a person
--   proposals        quotes for a deal, totals in integer minor units with VAT stated
--   proposal_lines   the priced lines of a proposal
-- Nothing here is ever sent by the system. No DELETE grants: records are history, and erasure
-- of personal data is a PDPA workflow the founder has paused (offboarding handles brands).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE SCHEMA pipeline;
COMMENT ON SCHEMA pipeline IS 'B2B pipeline: ICP, accounts, contacts, deals, outreach and proposals (modules/pipeline, ADR 0036).';
REVOKE ALL ON SCHEMA pipeline FROM PUBLIC;
GRANT USAGE ON SCHEMA pipeline TO agency_app;

-- Every entry 1..max_chars characters, at most max_items entries. IMMUTABLE: pure on its input.
CREATE FUNCTION pipeline.valid_labels(labels text[], max_items bigint, max_chars bigint)
  RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT cardinality(labels) <= max_items
       AND NOT EXISTS (
         SELECT 1 FROM unnest(labels) AS label
          WHERE label IS NULL OR char_length(label) NOT BETWEEN 1 AND max_chars
       )
  $$;
REVOKE ALL ON FUNCTION pipeline.valid_labels(text[], bigint, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pipeline.valid_labels(text[], bigint, bigint) TO agency_app;

CREATE TABLE pipeline.brand_settings (
  tenant_id                 uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id                  uuid        NOT NULL,
  industries                text[]      NOT NULL DEFAULT '{}',
  size_bands                text[]      NOT NULL DEFAULT '{}',
  regions                   text[]      NOT NULL DEFAULT '{}',
  roles                     text[]      NOT NULL DEFAULT '{}',
  notes                     text,
  probability_lead          bigint      NOT NULL DEFAULT 10,
  probability_contacted     bigint      NOT NULL DEFAULT 20,
  probability_proposal_sent bigint      NOT NULL DEFAULT 50,
  probability_negotiating   bigint      NOT NULL DEFAULT 70,
  updated_by_type           text        NOT NULL,
  updated_by_id             text        NOT NULL,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT brand_settings_pkey PRIMARY KEY (tenant_id, brand_id),
  CONSTRAINT brand_settings_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT brand_settings_industries_valid CHECK (pipeline.valid_labels(industries, 20, 100)),
  CONSTRAINT brand_settings_regions_valid CHECK (pipeline.valid_labels(regions, 20, 100)),
  CONSTRAINT brand_settings_roles_valid CHECK (pipeline.valid_labels(roles, 20, 100)),
  CONSTRAINT brand_settings_size_bands_valid CHECK (
    size_bands <@ ARRAY['1_10', '11_50', '51_200', '201_500', '501_1000', '1001_5000', '5001_plus']::text[]
  ),
  CONSTRAINT brand_settings_notes_length CHECK (char_length(notes) BETWEEN 1 AND 2000),
  -- Whole percents that never fall as a deal moves forward.
  CONSTRAINT brand_settings_probabilities_valid CHECK (
    0 <= probability_lead
    AND probability_lead <= probability_contacted
    AND probability_contacted <= probability_proposal_sent
    AND probability_proposal_sent <= probability_negotiating
    AND probability_negotiating <= 100
  ),
  CONSTRAINT brand_settings_updated_by_type_valid CHECK (updated_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT brand_settings_updated_by_id_length CHECK (char_length(updated_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE pipeline.brand_settings IS
  'A brand''s Ideal Customer Profile and the win probability of each open deal stage.';

CREATE TABLE pipeline.accounts (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  name            text        NOT NULL,
  website         text,
  industry        text,
  size_band       text,
  region          text,
  fit_score       bigint,
  fit_reason      text,
  status          text        NOT NULL DEFAULT 'prospect',
  source          text        NOT NULL,
  source_note     text,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounts_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  -- Targets of the composite foreign keys below; the first also serves the brand FK and
  -- keyset pagination by id (UUIDv7, so creation order).
  CONSTRAINT accounts_tenant_brand_id_key UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT accounts_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT accounts_website_https
    CHECK (website ~ '^https://[^[:space:]]+$' AND char_length(website) <= 2048),
  CONSTRAINT accounts_industry_length CHECK (char_length(industry) BETWEEN 1 AND 100),
  CONSTRAINT accounts_size_band_valid CHECK (
    size_band IN ('1_10', '11_50', '51_200', '201_500', '501_1000', '1001_5000', '5001_plus')
  ),
  CONSTRAINT accounts_region_length CHECK (char_length(region) BETWEEN 1 AND 100),
  -- A score always comes with the reason for it.
  CONSTRAINT accounts_fit_valid CHECK (
    (fit_score IS NULL AND fit_reason IS NULL)
    OR (fit_score IS NOT NULL AND fit_reason IS NOT NULL
        AND fit_score BETWEEN 0 AND 100 AND char_length(fit_reason) BETWEEN 1 AND 1000)
  ),
  CONSTRAINT accounts_status_valid
    CHECK (status IN ('prospect', 'researching', 'engaged', 'customer', 'disqualified')),
  CONSTRAINT accounts_source_valid CHECK (
    source IN ('referral', 'inbound', 'event', 'public_website', 'linkedin_manual', 'other')
  ),
  CONSTRAINT accounts_source_note_length CHECK (char_length(source_note) BETWEEN 1 AND 500),
  CONSTRAINT accounts_other_source_noted CHECK (source <> 'other' OR source_note IS NOT NULL),
  CONSTRAINT accounts_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT accounts_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE pipeline.accounts IS
  'Organisations a brand sells to, with the source of each record (never a scraped platform).';
-- One account per name and brand, so a chat cannot create the same organisation twice.
CREATE UNIQUE INDEX accounts_brand_name_key ON pipeline.accounts (tenant_id, brand_id, lower(name));

CREATE TABLE pipeline.contacts (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  account_id      uuid        NOT NULL,
  full_name       text        NOT NULL,
  role            text,
  email           text,
  phone           text,
  source          text        NOT NULL,
  source_note     text,
  opted_out       boolean     NOT NULL DEFAULT false,
  opted_out_at    timestamptz,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT contacts_account_fk FOREIGN KEY (tenant_id, brand_id, account_id)
    REFERENCES pipeline.accounts (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT contacts_tenant_brand_account_id_key UNIQUE (tenant_id, brand_id, account_id, id),
  CONSTRAINT contacts_full_name_length CHECK (char_length(full_name) BETWEEN 1 AND 200),
  CONSTRAINT contacts_role_length CHECK (char_length(role) BETWEEN 1 AND 200),
  CONSTRAINT contacts_email_format CHECK (
    email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    AND char_length(email) <= 254
    AND email = lower(email)
  ),
  CONSTRAINT contacts_phone_format CHECK (phone ~ '^\+?[0-9][0-9 ().-]*[0-9]$' AND char_length(phone) <= 32),
  CONSTRAINT contacts_source_valid CHECK (
    source IN ('referral', 'inbound', 'event', 'public_website', 'linkedin_manual', 'other')
  ),
  CONSTRAINT contacts_source_note_length CHECK (char_length(source_note) BETWEEN 1 AND 500),
  CONSTRAINT contacts_other_source_noted CHECK (source <> 'other' OR source_note IS NOT NULL),
  CONSTRAINT contacts_opt_out_dated CHECK (opted_out = (opted_out_at IS NOT NULL)),
  CONSTRAINT contacts_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT contacts_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE pipeline.contacts IS
  'People at an account. Personal data (PDPA): never logged, never in audit metadata or events.';
COMMENT ON COLUMN pipeline.contacts.opted_out IS
  'One-way: an opted-out contact never gets another outreach draft (trigger-enforced).';
-- The same address twice at one account is the same person.
CREATE UNIQUE INDEX contacts_account_email_key ON pipeline.contacts (tenant_id, brand_id, account_id, email)
  WHERE email IS NOT NULL;

CREATE TABLE pipeline.deals (
  id                  uuid        PRIMARY KEY,
  tenant_id           uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id            uuid        NOT NULL,
  account_id          uuid        NOT NULL,
  title               text        NOT NULL,
  offer_text          text,
  offer_name          text,
  value_minor         bigint      NOT NULL,
  currency            text        NOT NULL,
  stage               text        NOT NULL DEFAULT 'lead',
  expected_close_date date,
  lost_reason         text,
  lost_note           text,
  stage_changed_at    timestamptz NOT NULL,
  created_by_type     text        NOT NULL,
  created_by_id       text        NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT deals_account_fk FOREIGN KEY (tenant_id, brand_id, account_id)
    REFERENCES pipeline.accounts (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT deals_tenant_brand_account_id_key UNIQUE (tenant_id, brand_id, account_id, id),
  -- Proposals reference a deal by brand; the stage is the board's grouping.
  CONSTRAINT deals_tenant_brand_id_key UNIQUE (tenant_id, brand_id, id),
  CONSTRAINT deals_title_length CHECK (char_length(title) BETWEEN 1 AND 200),
  CONSTRAINT deals_offer_text_length CHECK (char_length(offer_text) BETWEEN 1 AND 2000),
  CONSTRAINT deals_offer_name_length CHECK (char_length(offer_name) BETWEEN 1 AND 200),
  CONSTRAINT deals_value_range CHECK (value_minor BETWEEN 0 AND 1000000000000),
  CONSTRAINT deals_currency_iso4217 CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT deals_stage_valid
    CHECK (stage IN ('lead', 'contacted', 'proposal_sent', 'negotiating', 'won', 'lost')),
  -- A lost deal says why, and only a lost deal has a lost reason.
  CONSTRAINT deals_lost_reason_valid CHECK (
    (stage = 'lost') = (lost_reason IS NOT NULL)
    AND (lost_reason IS NULL
         OR lost_reason IN ('no_budget', 'timing', 'no_response', 'chose_competitor', 'not_a_fit', 'other'))
  ),
  CONSTRAINT deals_lost_note_valid
    CHECK (lost_note IS NULL OR (stage = 'lost' AND char_length(lost_note) BETWEEN 1 AND 1000)),
  CONSTRAINT deals_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT deals_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE pipeline.deals IS 'B2B opportunities, value in integer minor units of currency.';
CREATE INDEX deals_brand_stage_idx ON pipeline.deals (tenant_id, brand_id, stage, id);

-- The stage machine of modules/pipeline (deal.ts STAGE_TRANSITIONS), enforced again here so no
-- write path can skip it: forward one step, out to lost, negotiating → proposal_sent and
-- contacted → lead; won and lost are terminal and their rows no longer change.
CREATE FUNCTION pipeline.enforce_deal_stage() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF OLD.stage IN ('won', 'lost') THEN
    RAISE EXCEPTION 'deal % is % and can no longer change', OLD.id, OLD.stage
      USING ERRCODE = 'check_violation', CONSTRAINT = 'deals_closed_immutable';
  END IF;
  IF NEW.stage IS DISTINCT FROM OLD.stage AND NOT (
       (OLD.stage = 'lead' AND NEW.stage IN ('contacted', 'lost'))
    OR (OLD.stage = 'contacted' AND NEW.stage IN ('proposal_sent', 'lead', 'lost'))
    OR (OLD.stage = 'proposal_sent' AND NEW.stage IN ('negotiating', 'won', 'lost'))
    OR (OLD.stage = 'negotiating' AND NEW.stage IN ('proposal_sent', 'won', 'lost'))
  ) THEN
    RAISE EXCEPTION 'a deal cannot move from % to %', OLD.stage, NEW.stage
      USING ERRCODE = 'check_violation', CONSTRAINT = 'deals_stage_transition';
  END IF;
  IF NEW.currency IS DISTINCT FROM OLD.currency OR NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    RAISE EXCEPTION 'a deal keeps its account and currency'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'deals_identity_fixed';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION pipeline.enforce_deal_stage() FROM PUBLIC;

CREATE TABLE pipeline.outreach_drafts (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  account_id      uuid        NOT NULL,
  contact_id      uuid        NOT NULL,
  deal_id         uuid,
  channel         text        NOT NULL,
  subject         text,
  body            text        NOT NULL,
  status          text        NOT NULL DEFAULT 'draft',
  approval_id     uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  decided_by      uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  decided_at      timestamptz,
  decision_note   text,
  sent_by         uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  sent_at         timestamptz,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- The contact (and the deal, when given) belong to the same account and brand.
  CONSTRAINT outreach_drafts_contact_fk FOREIGN KEY (tenant_id, brand_id, account_id, contact_id)
    REFERENCES pipeline.contacts (tenant_id, brand_id, account_id, id) ON DELETE RESTRICT,
  CONSTRAINT outreach_drafts_deal_fk FOREIGN KEY (tenant_id, brand_id, account_id, deal_id)
    REFERENCES pipeline.deals (tenant_id, brand_id, account_id, id) ON DELETE RESTRICT,
  CONSTRAINT outreach_drafts_channel_valid CHECK (channel IN ('email', 'linkedin', 'phone_script')),
  CONSTRAINT outreach_drafts_subject_valid CHECK (
    (subject IS NULL OR char_length(subject) BETWEEN 1 AND 200)
    AND (channel <> 'email' OR subject IS NOT NULL)
  ),
  CONSTRAINT outreach_drafts_body_length CHECK (
    char_length(body) BETWEEN 1 AND CASE channel WHEN 'linkedin' THEN 1900 ELSE 5000 END
  ),
  CONSTRAINT outreach_drafts_status_valid
    CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'sent')),
  -- Each status carries exactly the facts that got it there.
  CONSTRAINT outreach_drafts_submitted_has_approval CHECK ((status = 'draft') = (approval_id IS NULL)),
  CONSTRAINT outreach_drafts_decision_consistent CHECK (
    (status IN ('approved', 'rejected', 'sent')) = (decided_by IS NOT NULL AND decided_at IS NOT NULL)
    AND (decided_by IS NULL) = (decided_at IS NULL)
  ),
  CONSTRAINT outreach_drafts_decision_note_valid
    CHECK (decision_note IS NULL OR (decided_at IS NOT NULL AND char_length(decision_note) BETWEEN 1 AND 2000)),
  CONSTRAINT outreach_drafts_sent_consistent CHECK (
    (status = 'sent') = (sent_by IS NOT NULL AND sent_at IS NOT NULL)
    AND (sent_by IS NULL) = (sent_at IS NULL)
  ),
  CONSTRAINT outreach_drafts_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT outreach_drafts_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE pipeline.outreach_drafts IS
  'Outreach drafted for one contact; a person approves it and a person sends it. Never sent by the system.';
CREATE INDEX outreach_drafts_contact_idx
  ON pipeline.outreach_drafts (tenant_id, brand_id, account_id, contact_id);
CREATE INDEX outreach_drafts_deal_idx ON pipeline.outreach_drafts (tenant_id, brand_id, account_id, deal_id)
  WHERE deal_id IS NOT NULL;
CREATE INDEX outreach_drafts_brand_status_idx ON pipeline.outreach_drafts (tenant_id, brand_id, status, id);
CREATE INDEX outreach_drafts_approval_idx ON pipeline.outreach_drafts (approval_id)
  WHERE approval_id IS NOT NULL;
CREATE INDEX outreach_drafts_decided_by_idx ON pipeline.outreach_drafts (decided_by)
  WHERE decided_by IS NOT NULL;
CREATE INDEX outreach_drafts_sent_by_idx ON pipeline.outreach_drafts (sent_by) WHERE sent_by IS NOT NULL;

-- An opted-out contact never gets a new draft, and no draft towards one is submitted, approved
-- or sent. FOR SHARE locks the contact row, so an opt-out committing at the same moment waits
-- for this statement (and the other way round): neither can slip past the other.
CREATE FUNCTION pipeline.refuse_opted_out_contact() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.status = OLD.status OR NEW.status = 'rejected') THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM pipeline.contacts AS c
    WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.contact_id AND c.opted_out
    FOR SHARE;
  IF FOUND THEN
    RAISE EXCEPTION 'contact % opted out of being contacted', NEW.contact_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'outreach_drafts_contact_not_opted_out';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION pipeline.refuse_opted_out_contact() FROM PUBLIC;

-- An opt-out is one-way (re-consent is part of the paused PDPA consent work).
CREATE FUNCTION pipeline.keep_opt_out() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF OLD.opted_out AND (NOT NEW.opted_out OR NEW.opted_out_at IS DISTINCT FROM OLD.opted_out_at) THEN
    RAISE EXCEPTION 'contact % opted out; that cannot be undone', OLD.id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contacts_opt_out_one_way';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION pipeline.keep_opt_out() FROM PUBLIC;

CREATE TABLE pipeline.proposals (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  deal_id         uuid        NOT NULL,
  title           text        NOT NULL,
  currency        text        NOT NULL,
  subtotal_minor  bigint      NOT NULL,
  discount_minor  bigint      NOT NULL,
  vat_rate_bp     bigint      NOT NULL,
  vat_minor       bigint      NOT NULL,
  total_minor     bigint      NOT NULL,
  valid_until     date        NOT NULL,
  body_markdown   text        NOT NULL,
  status          text        NOT NULL DEFAULT 'draft',
  approval_id     uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  decided_by      uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  decided_at      timestamptz,
  decision_note   text,
  sent_by         uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  sent_at         timestamptz,
  outcome_at      timestamptz,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT proposals_deal_fk FOREIGN KEY (tenant_id, brand_id, deal_id)
    REFERENCES pipeline.deals (tenant_id, brand_id, id) ON DELETE RESTRICT,
  -- Target of the lines' foreign key.
  CONSTRAINT proposals_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT proposals_title_length CHECK (char_length(title) BETWEEN 1 AND 200),
  CONSTRAINT proposals_currency_iso4217 CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT proposals_amounts_valid CHECK (
    subtotal_minor BETWEEN 0 AND 1000000000000
    AND discount_minor BETWEEN 0 AND subtotal_minor
    AND vat_minor >= 0
    AND total_minor = subtotal_minor - discount_minor + vat_minor
  ),
  CONSTRAINT proposals_vat_rate_valid CHECK (vat_rate_bp BETWEEN 0 AND 3000),
  CONSTRAINT proposals_body_length CHECK (char_length(body_markdown) BETWEEN 1 AND 20000),
  CONSTRAINT proposals_status_valid CHECK (
    status IN ('draft', 'pending_approval', 'approved', 'rejected', 'sent', 'accepted', 'declined')
  ),
  CONSTRAINT proposals_submitted_has_approval CHECK ((status = 'draft') = (approval_id IS NULL)),
  CONSTRAINT proposals_decision_consistent CHECK (
    (status IN ('approved', 'rejected', 'sent', 'accepted', 'declined'))
      = (decided_by IS NOT NULL AND decided_at IS NOT NULL)
    AND (decided_by IS NULL) = (decided_at IS NULL)
  ),
  CONSTRAINT proposals_decision_note_valid
    CHECK (decision_note IS NULL OR (decided_at IS NOT NULL AND char_length(decision_note) BETWEEN 1 AND 2000)),
  CONSTRAINT proposals_sent_consistent CHECK (
    (status IN ('sent', 'accepted', 'declined')) = (sent_by IS NOT NULL AND sent_at IS NOT NULL)
    AND (sent_by IS NULL) = (sent_at IS NULL)
  ),
  CONSTRAINT proposals_outcome_consistent CHECK ((status IN ('accepted', 'declined')) = (outcome_at IS NOT NULL)),
  CONSTRAINT proposals_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT proposals_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE pipeline.proposals IS
  'Quotes for a deal. Totals computed by modules/pipeline in integer minor units; VAT rate in basis points.';
CREATE INDEX proposals_deal_idx ON pipeline.proposals (tenant_id, brand_id, deal_id);
CREATE INDEX proposals_brand_status_idx ON pipeline.proposals (tenant_id, brand_id, status, id);
CREATE INDEX proposals_approval_idx ON pipeline.proposals (approval_id) WHERE approval_id IS NOT NULL;
CREATE INDEX proposals_decided_by_idx ON pipeline.proposals (decided_by) WHERE decided_by IS NOT NULL;
CREATE INDEX proposals_sent_by_idx ON pipeline.proposals (sent_by) WHERE sent_by IS NOT NULL;

CREATE TABLE pipeline.proposal_lines (
  tenant_id        uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  proposal_id      uuid        NOT NULL,
  position         bigint      NOT NULL,
  description      text        NOT NULL,
  quantity         bigint      NOT NULL,
  unit_price_minor bigint      NOT NULL,
  line_total_minor bigint      NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT proposal_lines_pkey PRIMARY KEY (tenant_id, proposal_id, position),
  CONSTRAINT proposal_lines_proposal_fk FOREIGN KEY (tenant_id, proposal_id)
    REFERENCES pipeline.proposals (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT proposal_lines_position_range CHECK (position BETWEEN 0 AND 49),
  CONSTRAINT proposal_lines_description_length CHECK (char_length(description) BETWEEN 1 AND 500),
  CONSTRAINT proposal_lines_quantity_range CHECK (quantity BETWEEN 1 AND 10000),
  CONSTRAINT proposal_lines_unit_price_range CHECK (unit_price_minor BETWEEN 0 AND 1000000000000),
  CONSTRAINT proposal_lines_total_valid CHECK (line_total_minor = quantity * unit_price_minor)
);
COMMENT ON TABLE pipeline.proposal_lines IS 'Priced lines of a proposal; written once with it.';

CREATE TRIGGER brand_settings_set_updated_at BEFORE UPDATE ON pipeline.brand_settings
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER accounts_set_updated_at BEFORE UPDATE ON pipeline.accounts
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER contacts_keep_opt_out BEFORE UPDATE ON pipeline.contacts
  FOR EACH ROW EXECUTE FUNCTION pipeline.keep_opt_out();
CREATE TRIGGER contacts_set_updated_at BEFORE UPDATE ON pipeline.contacts
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER deals_enforce_stage BEFORE UPDATE ON pipeline.deals
  FOR EACH ROW EXECUTE FUNCTION pipeline.enforce_deal_stage();
CREATE TRIGGER deals_set_updated_at BEFORE UPDATE ON pipeline.deals
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER outreach_drafts_refuse_opted_out BEFORE INSERT OR UPDATE ON pipeline.outreach_drafts
  FOR EACH ROW EXECUTE FUNCTION pipeline.refuse_opted_out_contact();
CREATE TRIGGER outreach_drafts_set_updated_at BEFORE UPDATE ON pipeline.outreach_drafts
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER proposals_set_updated_at BEFORE UPDATE ON pipeline.proposals
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER proposal_lines_append_only BEFORE UPDATE ON pipeline.proposal_lines
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

ALTER TABLE pipeline.brand_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pipeline.brand_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE pipeline.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE pipeline.accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE pipeline.contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE pipeline.contacts FORCE ROW LEVEL SECURITY;
ALTER TABLE pipeline.deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE pipeline.deals FORCE ROW LEVEL SECURITY;
ALTER TABLE pipeline.outreach_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE pipeline.outreach_drafts FORCE ROW LEVEL SECURITY;
ALTER TABLE pipeline.proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE pipeline.proposals FORCE ROW LEVEL SECURITY;
ALTER TABLE pipeline.proposal_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE pipeline.proposal_lines FORCE ROW LEVEL SECURITY;

CREATE POLICY brand_settings_tenant_isolation ON pipeline.brand_settings FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY accounts_tenant_isolation ON pipeline.accounts FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY contacts_tenant_isolation ON pipeline.contacts FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY deals_tenant_isolation ON pipeline.deals FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY outreach_drafts_tenant_isolation ON pipeline.outreach_drafts FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY proposals_tenant_isolation ON pipeline.proposals FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY proposal_lines_tenant_isolation ON pipeline.proposal_lines FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, UPDATE ON pipeline.brand_settings, pipeline.accounts, pipeline.contacts,
  pipeline.deals, pipeline.outreach_drafts, pipeline.proposals TO agency_app;
GRANT SELECT, INSERT ON pipeline.proposal_lines TO agency_app;
