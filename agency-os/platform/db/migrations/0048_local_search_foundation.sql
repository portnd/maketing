-- Local Search engine v1 (ADR 0050, ACTION_PLAN §8.6), owned by modules/local-search.
--   locations         a brand's Google Business Profile listings (manual/CSV until GBP API access, C5)
--   rating_snapshots  the listing's rating and review count on a day (no review text, ADR 0035 row 8)
--   reviews           the brand's OWN listing reviews imported from CSV: text de-identified on
--                     import, reviewer name never stored, ≤3★ escalated at once
--   review_replies    reply drafts: approved by a person (local_search.review_reply), posted by a
--                     person on Google, then marked posted
--   review_requests   asks for a review after a completed booking or a won deal (by the brand's
--                     playbook) or by hand; a pseudonymous contact reference only, a per-contact
--                     frequency cap, approved (local_search.review_request) and sent by a person
--   area_pages        service-area page ideas sent to the Content Engine, one per area
--   geo_fact_checks   an AI assistant's answer compared with the approved Brand Profile, with the
--                     proposed fix at the source
-- Nothing here is ever posted or sent by the system. New tables, so their indexes are built here
-- in the creating transaction (nothing to lock yet), as in 0021 and 0031.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE SCHEMA local_search;
COMMENT ON SCHEMA local_search IS 'Local Search: Google Business Profile listings, ratings, own reviews, replies, review requests, area pages and GEO fact checks (modules/local-search, ADR 0050).';
REVOKE ALL ON SCHEMA local_search FROM PUBLIC;
GRANT USAGE ON SCHEMA local_search TO agency_app;

-- Every entry 1..max_chars characters, at most max_items entries. IMMUTABLE: pure on its input.
CREATE FUNCTION local_search.valid_labels(labels text[], max_items bigint, max_chars bigint)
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
REVOKE ALL ON FUNCTION local_search.valid_labels(text[], bigint, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION local_search.valid_labels(text[], bigint, bigint) TO agency_app;

-- ---- locations --------------------------------------------------------------------------------
CREATE TABLE local_search.locations (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  place_id        text,
  maps_url        text,
  review_url      text,
  name            text        NOT NULL,
  address         text,
  categories      text[]      NOT NULL DEFAULT '{}',
  -- [{ day, opens, closes }], validated by the module.
  hours           jsonb       NOT NULL DEFAULT '[]',
  verified        boolean     NOT NULL DEFAULT false,
  manager_access  boolean     NOT NULL DEFAULT false,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT locations_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  -- Target of the composite foreign keys below; also serves the brand FK and keyset listing.
  CONSTRAINT locations_tenant_brand_id_key UNIQUE (tenant_id, brand_id, id),
  -- A listing is identified on Google by its place id, its Maps link, or both.
  CONSTRAINT locations_identified CHECK (place_id IS NOT NULL OR maps_url IS NOT NULL),
  CONSTRAINT locations_place_id_format CHECK (place_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  CONSTRAINT locations_maps_url_https
    CHECK (maps_url ~ '^https://[^[:space:]]+$' AND char_length(maps_url) <= 2048),
  CONSTRAINT locations_review_url_https
    CHECK (review_url ~ '^https://[^[:space:]]+$' AND char_length(review_url) <= 2048),
  CONSTRAINT locations_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT locations_address_length CHECK (char_length(address) BETWEEN 1 AND 500),
  CONSTRAINT locations_categories_valid CHECK (local_search.valid_labels(categories, 10, 100)),
  CONSTRAINT locations_hours_shape
    CHECK (jsonb_typeof(hours) = 'array' AND jsonb_array_length(hours) <= 14),
  CONSTRAINT locations_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT locations_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE local_search.locations IS
  'A brand''s Google Business Profile listings: public business information, recorded by hand until GBP API access (C5).';
COMMENT ON COLUMN local_search.locations.manager_access IS
  'The agency is a manager of the listing (onboarding requirement local_search.google_business_profile_manager).';
-- One row per Google place and brand, so a chat cannot record the same listing twice.
CREATE UNIQUE INDEX locations_brand_place_key ON local_search.locations (tenant_id, brand_id, place_id)
  WHERE place_id IS NOT NULL;

-- ---- rating snapshots -------------------------------------------------------------------------
CREATE TABLE local_search.rating_snapshots (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  location_id     uuid        NOT NULL,
  captured_on     date        NOT NULL,
  -- The average rating × 100 (4.7★ = 470): an integer, never a float.
  rating_x100     bigint      NOT NULL,
  review_count    bigint      NOT NULL,
  source          text        NOT NULL,
  recorded_by_type text       NOT NULL,
  recorded_by_id  text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rating_snapshots_location_fk FOREIGN KEY (tenant_id, brand_id, location_id)
    REFERENCES local_search.locations (tenant_id, brand_id, id) ON DELETE RESTRICT,
  -- One snapshot per listing and day; the unique index also serves the location FK.
  CONSTRAINT rating_snapshots_one_per_day UNIQUE (tenant_id, brand_id, location_id, captured_on),
  CONSTRAINT rating_snapshots_rating_range CHECK (rating_x100 BETWEEN 100 AND 500),
  CONSTRAINT rating_snapshots_review_count_range CHECK (review_count BETWEEN 1 AND 10000000),
  CONSTRAINT rating_snapshots_source_valid CHECK (source IN ('manual', 'csv', 'gbp_api')),
  CONSTRAINT rating_snapshots_recorded_by_type_valid CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT rating_snapshots_recorded_by_id_length CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE local_search.rating_snapshots IS
  'A listing''s rating and review count on a day: aggregates only, never review text (ADR 0035 row 8).';

-- ---- reviews ----------------------------------------------------------------------------------
CREATE TABLE local_search.reviews (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  location_id     uuid        NOT NULL,
  external_hash   text        NOT NULL,
  rating          bigint      NOT NULL,
  reviewed_on     date        NOT NULL,
  body            text,
  redacted_items  bigint      NOT NULL DEFAULT 0,
  owner_replied   boolean     NOT NULL DEFAULT false,
  escalation      text        NOT NULL,
  escalated_at    timestamptz,
  resolved_by     uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  resolved_at     timestamptz,
  resolution_note text,
  imported_by_type text       NOT NULL,
  imported_by_id  text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reviews_location_fk FOREIGN KEY (tenant_id, brand_id, location_id)
    REFERENCES local_search.locations (tenant_id, brand_id, id) ON DELETE RESTRICT,
  -- Target of the replies' foreign key; also serves keyset listing per brand.
  CONSTRAINT reviews_tenant_brand_id_key UNIQUE (tenant_id, brand_id, id),
  -- The same Google review imported twice is the same row (the import's dedupe key); the
  -- index also serves the location FK.
  CONSTRAINT reviews_location_hash_key UNIQUE (tenant_id, brand_id, location_id, external_hash),
  CONSTRAINT reviews_external_hash_format CHECK (external_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT reviews_rating_range CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT reviews_body_length CHECK (char_length(body) BETWEEN 1 AND 4000),
  CONSTRAINT reviews_redacted_items_range CHECK (redacted_items BETWEEN 0 AND 10000),
  -- 1–3 stars are escalated the moment they arrive (ACTION_PLAN §8.6); 4–5 never are.
  CONSTRAINT reviews_escalation_valid CHECK (escalation IN ('none', 'open', 'resolved')),
  CONSTRAINT reviews_negative_escalated CHECK ((rating <= 3) = (escalation <> 'none')),
  CONSTRAINT reviews_escalated_dated CHECK ((escalation <> 'none') = (escalated_at IS NOT NULL)),
  CONSTRAINT reviews_resolution_consistent CHECK (
    (escalation = 'resolved') = (resolved_by IS NOT NULL AND resolved_at IS NOT NULL)
    AND (resolved_by IS NULL) = (resolved_at IS NULL)
  ),
  CONSTRAINT reviews_resolution_note_valid CHECK (
    resolution_note IS NULL OR (escalation = 'resolved' AND char_length(resolution_note) BETWEEN 1 AND 1000)
  ),
  CONSTRAINT reviews_imported_by_type_valid CHECK (imported_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT reviews_imported_by_id_length CHECK (char_length(imported_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE local_search.reviews IS
  'The brand''s own Google reviews: text de-identified on import, reviewer name never stored (PDPA, docs/data-catalog.md).';
COMMENT ON COLUMN local_search.reviews.external_hash IS
  'SHA-256 dedupe key of the Google review (its review id, or the row as exported); one-way, never shown.';
CREATE INDEX reviews_brand_escalation_idx ON local_search.reviews (tenant_id, brand_id, escalation, id);
CREATE INDEX reviews_resolved_by_idx ON local_search.reviews (resolved_by) WHERE resolved_by IS NOT NULL;

-- ---- review replies ---------------------------------------------------------------------------
CREATE TABLE local_search.review_replies (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  review_id       uuid        NOT NULL,
  body            text        NOT NULL,
  status          text        NOT NULL DEFAULT 'draft',
  approval_id     uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  decided_by      uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  decided_at      timestamptz,
  decision_note   text,
  posted_by       uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  posted_at       timestamptz,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT review_replies_review_fk FOREIGN KEY (tenant_id, brand_id, review_id)
    REFERENCES local_search.reviews (tenant_id, brand_id, id) ON DELETE RESTRICT,
  -- Google's own cap on an owner reply.
  CONSTRAINT review_replies_body_length CHECK (char_length(body) BETWEEN 1 AND 4096),
  CONSTRAINT review_replies_status_valid
    CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'posted')),
  CONSTRAINT review_replies_submitted_has_approval CHECK ((status = 'draft') = (approval_id IS NULL)),
  CONSTRAINT review_replies_decision_consistent CHECK (
    (status IN ('approved', 'rejected', 'posted')) = (decided_by IS NOT NULL AND decided_at IS NOT NULL)
    AND (decided_by IS NULL) = (decided_at IS NULL)
  ),
  CONSTRAINT review_replies_decision_note_valid
    CHECK (decision_note IS NULL OR (decided_at IS NOT NULL AND char_length(decision_note) BETWEEN 1 AND 2000)),
  CONSTRAINT review_replies_posted_consistent CHECK (
    (status = 'posted') = (posted_by IS NOT NULL AND posted_at IS NOT NULL)
    AND (posted_by IS NULL) = (posted_at IS NULL)
  ),
  CONSTRAINT review_replies_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT review_replies_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE local_search.review_replies IS
  'Owner replies to a review: a person approves, a person posts on Google. Never posted by the system.';
-- One live reply per review: a rejected one makes room for the next draft. Also serves the FK.
CREATE UNIQUE INDEX review_replies_one_live_per_review
  ON local_search.review_replies (tenant_id, brand_id, review_id) WHERE status <> 'rejected';
CREATE INDEX review_replies_review_idx ON local_search.review_replies (tenant_id, brand_id, review_id);
CREATE INDEX review_replies_brand_status_idx ON local_search.review_replies (tenant_id, brand_id, status, id);
CREATE INDEX review_replies_approval_idx ON local_search.review_replies (approval_id)
  WHERE approval_id IS NOT NULL;
CREATE INDEX review_replies_decided_by_idx ON local_search.review_replies (decided_by)
  WHERE decided_by IS NOT NULL;
CREATE INDEX review_replies_posted_by_idx ON local_search.review_replies (posted_by)
  WHERE posted_by IS NOT NULL;

-- ---- review requests --------------------------------------------------------------------------
CREATE TABLE local_search.review_requests (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  location_id     uuid,
  contact_kind    text        NOT NULL,
  contact_ref     text        NOT NULL,
  trigger_kind    text        NOT NULL,
  trigger_ref     uuid,
  channel         text        NOT NULL,
  message         text,
  status          text        NOT NULL DEFAULT 'draft',
  skip_reason     text,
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
  CONSTRAINT review_requests_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT review_requests_location_fk FOREIGN KEY (tenant_id, brand_id, location_id)
    REFERENCES local_search.locations (tenant_id, brand_id, id) ON DELETE RESTRICT,
  -- Who, as a reference into the module that holds the person (never a name or a number).
  CONSTRAINT review_requests_contact_kind_valid
    CHECK (contact_kind IN ('booking_customer', 'pipeline_account', 'pipeline_contact', 'external')),
  CONSTRAINT review_requests_contact_ref_format CHECK (
    CASE contact_kind
      WHEN 'external' THEN contact_ref ~ '^[A-Za-z0-9_-]{1,64}$'
      ELSE contact_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    END
  ),
  CONSTRAINT review_requests_trigger_valid CHECK (trigger_kind IN ('booking_completed', 'deal_won', 'manual')),
  -- An automatic request names the booking or deal that triggered it; a manual one names none.
  CONSTRAINT review_requests_trigger_ref_valid CHECK ((trigger_kind = 'manual') = (trigger_ref IS NULL)),
  CONSTRAINT review_requests_channel_valid
    CHECK (channel IN ('line', 'sms', 'email', 'in_person', 'other')),
  CONSTRAINT review_requests_message_length CHECK (char_length(message) BETWEEN 1 AND 1000),
  CONSTRAINT review_requests_status_valid
    CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'sent', 'skipped')),
  CONSTRAINT review_requests_skip_reason_valid CHECK (
    (status = 'skipped') = (skip_reason IS NOT NULL)
    AND (skip_reason IS NULL OR skip_reason IN ('frequency_cap'))
  ),
  CONSTRAINT review_requests_submitted_has_message
    CHECK (status IN ('draft', 'skipped') OR message IS NOT NULL),
  CONSTRAINT review_requests_submitted_has_approval
    CHECK ((status IN ('draft', 'skipped')) = (approval_id IS NULL)),
  CONSTRAINT review_requests_decision_consistent CHECK (
    (status IN ('approved', 'rejected', 'sent')) = (decided_by IS NOT NULL AND decided_at IS NOT NULL)
    AND (decided_by IS NULL) = (decided_at IS NULL)
  ),
  CONSTRAINT review_requests_decision_note_valid
    CHECK (decision_note IS NULL OR (decided_at IS NOT NULL AND char_length(decision_note) BETWEEN 1 AND 2000)),
  CONSTRAINT review_requests_sent_consistent CHECK (
    (status = 'sent') = (sent_by IS NOT NULL AND sent_at IS NOT NULL)
    AND (sent_by IS NULL) = (sent_at IS NULL)
  ),
  CONSTRAINT review_requests_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT review_requests_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE local_search.review_requests IS
  'Asks for a review: a pseudonymous contact reference, its trigger and a frequency cap. Approved and sent by a person.';
COMMENT ON COLUMN local_search.review_requests.contact_ref IS
  'Id of the booking customer, pipeline account or contact, or an opaque external reference: never a name, phone or email.';
-- At-least-once events: one request per triggering booking or deal.
CREATE UNIQUE INDEX review_requests_trigger_key
  ON local_search.review_requests (tenant_id, brand_id, trigger_kind, trigger_ref) WHERE trigger_ref IS NOT NULL;
-- The frequency cap reads a contact's latest requests; also serves the brand FK.
CREATE INDEX review_requests_contact_idx
  ON local_search.review_requests (tenant_id, brand_id, contact_kind, contact_ref, created_at);
CREATE INDEX review_requests_location_idx ON local_search.review_requests (tenant_id, brand_id, location_id)
  WHERE location_id IS NOT NULL;
CREATE INDEX review_requests_brand_status_idx ON local_search.review_requests (tenant_id, brand_id, status, id);
CREATE INDEX review_requests_approval_idx ON local_search.review_requests (approval_id)
  WHERE approval_id IS NOT NULL;
CREATE INDEX review_requests_decided_by_idx ON local_search.review_requests (decided_by)
  WHERE decided_by IS NOT NULL;
CREATE INDEX review_requests_sent_by_idx ON local_search.review_requests (sent_by) WHERE sent_by IS NOT NULL;

-- ---- area pages -------------------------------------------------------------------------------
CREATE TABLE local_search.area_pages (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  area            text        NOT NULL,
  area_key        text        NOT NULL,
  keywords        text[]      NOT NULL,
  content_item_id uuid        NOT NULL,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT area_pages_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT area_pages_item_fk FOREIGN KEY (tenant_id, content_item_id)
    REFERENCES content.items (tenant_id, id) ON DELETE RESTRICT,
  -- One page idea per area and brand; the index also serves the brand FK.
  CONSTRAINT area_pages_one_per_area UNIQUE (tenant_id, brand_id, area_key),
  CONSTRAINT area_pages_area_length CHECK (char_length(area) BETWEEN 1 AND 200),
  CONSTRAINT area_pages_area_key_length CHECK (char_length(area_key) BETWEEN 1 AND 200),
  CONSTRAINT area_pages_keywords_valid
    CHECK (cardinality(keywords) >= 1 AND local_search.valid_labels(keywords, 20, 200)),
  CONSTRAINT area_pages_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT area_pages_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE local_search.area_pages IS
  'Service-area page ideas sent to the Content Engine (website), one per area, with the research keywords behind them.';
CREATE INDEX area_pages_item_idx ON local_search.area_pages (tenant_id, content_item_id);

-- ---- GEO fact checks --------------------------------------------------------------------------
CREATE TABLE local_search.geo_fact_checks (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  -- The brand research observation it checks (web.geo_observations), when there is one; checked
  -- through the web module's service, not by a foreign key across modules.
  observation_id  uuid,
  assistant       text        NOT NULL,
  observed_on     date        NOT NULL,
  question        text        NOT NULL,
  answer_excerpt  text        NOT NULL,
  topic           text        NOT NULL,
  profile_fact    text        NOT NULL,
  verdict         text        NOT NULL,
  proposed_fix    text,
  fix_target      text,
  status          text        NOT NULL,
  resolved_by     uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  resolved_at     timestamptz,
  resolution_note text,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT geo_fact_checks_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT geo_fact_checks_assistant_valid CHECK (
    assistant IN ('chatgpt', 'gemini', 'perplexity', 'google_ai_overviews', 'copilot', 'claude')
  ),
  CONSTRAINT geo_fact_checks_question_length CHECK (char_length(question) BETWEEN 1 AND 300),
  CONSTRAINT geo_fact_checks_answer_length CHECK (char_length(answer_excerpt) BETWEEN 1 AND 1000),
  CONSTRAINT geo_fact_checks_topic_valid
    CHECK (topic IN ('price', 'service', 'area', 'hours', 'contact', 'claim', 'other')),
  CONSTRAINT geo_fact_checks_profile_fact_length CHECK (char_length(profile_fact) BETWEEN 1 AND 500),
  CONSTRAINT geo_fact_checks_verdict_valid
    CHECK (verdict IN ('accurate', 'inaccurate', 'outdated', 'unsupported_claim')),
  -- A wrong answer comes with the fix at its source; an accurate one needs none.
  CONSTRAINT geo_fact_checks_fix_valid CHECK (
    (verdict = 'accurate') = (proposed_fix IS NULL AND fix_target IS NULL)
    AND (proposed_fix IS NULL) = (fix_target IS NULL)
  ),
  CONSTRAINT geo_fact_checks_proposed_fix_length CHECK (char_length(proposed_fix) BETWEEN 1 AND 1000),
  CONSTRAINT geo_fact_checks_fix_target_valid CHECK (
    fix_target IN ('website', 'google_business_profile', 'brand_profile', 'social_profile',
                   'third_party_listing', 'other')
  ),
  CONSTRAINT geo_fact_checks_status_valid CHECK (status IN ('open', 'fixed', 'no_action')),
  CONSTRAINT geo_fact_checks_status_fits_verdict CHECK ((verdict = 'accurate') = (status = 'no_action')),
  CONSTRAINT geo_fact_checks_resolution_consistent CHECK (
    (status = 'fixed') = (resolved_by IS NOT NULL AND resolved_at IS NOT NULL)
    AND (resolved_by IS NULL) = (resolved_at IS NULL)
  ),
  CONSTRAINT geo_fact_checks_resolution_note_valid CHECK (
    resolution_note IS NULL OR (status = 'fixed' AND char_length(resolution_note) BETWEEN 1 AND 1000)
  ),
  CONSTRAINT geo_fact_checks_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT geo_fact_checks_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);
COMMENT ON TABLE local_search.geo_fact_checks IS
  'An AI assistant''s answer about the brand checked against the approved Brand Profile, with the fix proposed at its source.';
-- Listing per brand and status; also serves the brand FK.
CREATE INDEX geo_fact_checks_brand_status_idx ON local_search.geo_fact_checks (tenant_id, brand_id, status, id);
CREATE INDEX geo_fact_checks_resolved_by_idx ON local_search.geo_fact_checks (resolved_by)
  WHERE resolved_by IS NOT NULL;

-- ---- triggers, RLS, grants --------------------------------------------------------------------
CREATE TRIGGER locations_set_updated_at BEFORE UPDATE ON local_search.locations
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER rating_snapshots_append_only BEFORE UPDATE ON local_search.rating_snapshots
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();
CREATE TRIGGER reviews_set_updated_at BEFORE UPDATE ON local_search.reviews
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER review_replies_set_updated_at BEFORE UPDATE ON local_search.review_replies
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER review_requests_set_updated_at BEFORE UPDATE ON local_search.review_requests
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER area_pages_append_only BEFORE UPDATE ON local_search.area_pages
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();
CREATE TRIGGER geo_fact_checks_set_updated_at BEFORE UPDATE ON local_search.geo_fact_checks
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE local_search.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_search.locations FORCE ROW LEVEL SECURITY;
ALTER TABLE local_search.rating_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_search.rating_snapshots FORCE ROW LEVEL SECURITY;
ALTER TABLE local_search.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_search.reviews FORCE ROW LEVEL SECURITY;
ALTER TABLE local_search.review_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_search.review_replies FORCE ROW LEVEL SECURITY;
ALTER TABLE local_search.review_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_search.review_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE local_search.area_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_search.area_pages FORCE ROW LEVEL SECURITY;
ALTER TABLE local_search.geo_fact_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_search.geo_fact_checks FORCE ROW LEVEL SECURITY;

CREATE POLICY locations_tenant_isolation ON local_search.locations FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY rating_snapshots_tenant_isolation ON local_search.rating_snapshots FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY reviews_tenant_isolation ON local_search.reviews FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY review_replies_tenant_isolation ON local_search.review_replies FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY review_requests_tenant_isolation ON local_search.review_requests FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY area_pages_tenant_isolation ON local_search.area_pages FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY geo_fact_checks_tenant_isolation ON local_search.geo_fact_checks FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id()) WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE anywhere: records are history; erasing review text or contact references is the
-- paused PDPA retention work. A review's imported content never changes: only its escalation
-- columns are updatable. Snapshots and area pages are written once.
GRANT SELECT, INSERT, UPDATE ON local_search.locations, local_search.review_replies,
  local_search.review_requests, local_search.geo_fact_checks TO agency_app;
GRANT SELECT, INSERT ON local_search.rating_snapshots, local_search.area_pages,
  local_search.reviews TO agency_app;
GRANT UPDATE (escalation, resolved_by, resolved_at, resolution_note) ON local_search.reviews TO agency_app;
