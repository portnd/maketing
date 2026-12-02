-- Growth Content Loop (ADR 0040, ACTION_PLAN §8.5.1).
-- In schema content (owned by modules/content):
--   items           + the creator brief: lead goal, hook and hook type, the trend signals used,
--                   and the A/B variant group and label
--   item_reviews    one row per review round (submission and decision), for quality signals
-- In schema growth (owned by modules/growth):
--   settings             per brand: landing URLs for tracking links, decay half-life, stale rule
--   trend_signals        what is trending for a brand (public business information, never
--                        personal data), with its momentum and lifecycle state
--   trend_observations   each time a signal was seen (the collector daily, the chat on re-record)
--   trend_state_changes  the lifecycle history (append-only)
--   lessons              the brand playbook: evidence-backed lessons approved by a person,
--                        re-checked weekly and marked stale when the effect no longer holds

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ---- content.items: the creator brief ------------------------------------------------------
-- New nullable columns with inline CHECKs: no table rewrite, nothing to validate for old rows.
ALTER TABLE content.items
  ADD COLUMN goal text
    CONSTRAINT items_goal_valid
    CHECK (goal IN ('line_add', 'booking_request', 'b2b_quote', 'awareness'));
ALTER TABLE content.items
  ADD COLUMN hook text CONSTRAINT items_hook_length CHECK (char_length(hook) BETWEEN 1 AND 300);
ALTER TABLE content.items
  ADD COLUMN hook_type text
    CONSTRAINT items_hook_type_valid
    CHECK (hook_type IN ('question', 'number', 'story', 'myth', 'how_to', 'trend', 'offer',
                         'social_proof', 'other'));
ALTER TABLE content.items
  ADD COLUMN trend_signal_ids uuid[] NOT NULL DEFAULT '{}'
    CONSTRAINT items_trend_signal_ids_valid
    CHECK (cardinality(trend_signal_ids) <= 5 AND array_position(trend_signal_ids, NULL) IS NULL);
ALTER TABLE content.items
  ADD COLUMN variant_group text
    CONSTRAINT items_variant_group_format CHECK (variant_group ~ '^[a-z0-9][a-z0-9-]{0,59}$');
-- The column constraint also keeps the pair together: a label only inside a group.
ALTER TABLE content.items
  ADD COLUMN variant_label text
    CONSTRAINT items_variant_label_valid CHECK (
      variant_label IS NULL OR (variant_label ~ '^[a-z0-9]{1,20}$' AND variant_group IS NOT NULL)
    );

COMMENT ON COLUMN content.items.trend_signal_ids IS
  'growth.trend_signals ids the item builds on (no foreign key across the array; checked by the API).';

-- ---- content.item_reviews: review rounds ---------------------------------------------------
CREATE TABLE content.item_reviews (
  -- The round's approval request (content.review): one round per request.
  id                  uuid        PRIMARY KEY REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  tenant_id           uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id            uuid        NOT NULL,
  item_id             uuid        NOT NULL,
  round               bigint      NOT NULL,
  submitted_at        timestamptz NOT NULL,
  findings            bigint      NOT NULL,
  missing_disclaimers bigint      NOT NULL,
  outcome             text,
  decided_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT item_reviews_item_round_key UNIQUE (tenant_id, item_id, round),
  CONSTRAINT item_reviews_item_fk FOREIGN KEY (tenant_id, item_id)
    REFERENCES content.items (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT item_reviews_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT item_reviews_round_positive CHECK (round >= 1),
  CONSTRAINT item_reviews_counts_valid CHECK (findings >= 0 AND missing_disclaimers >= 0),
  CONSTRAINT item_reviews_outcome_valid CHECK (outcome IN ('approved', 'changes_requested')),
  CONSTRAINT item_reviews_decision_pair CHECK ((outcome IS NULL) = (decided_at IS NULL)),
  CONSTRAINT item_reviews_decided_after_submitted CHECK (decided_at >= submitted_at)
);

COMMENT ON TABLE content.item_reviews IS
  'Review rounds of content items: when submitted, how many guardrail findings, the decision (ids and counts only).';

CREATE INDEX item_reviews_brand_submitted_idx
  ON content.item_reviews (tenant_id, brand_id, submitted_at);

CREATE TRIGGER item_reviews_set_updated_at BEFORE UPDATE ON content.item_reviews
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE content.item_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.item_reviews FORCE ROW LEVEL SECURITY;

CREATE POLICY item_reviews_tenant_isolation ON content.item_reviews
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, UPDATE ON content.item_reviews TO agency_app;

-- The current review of every item reviewed before this migration becomes its first round.
INSERT INTO content.item_reviews
  (id, tenant_id, brand_id, item_id, round, submitted_at, findings, missing_disclaimers,
   outcome, decided_at)
SELECT i.review_approval_id, i.tenant_id, i.brand_id, i.id, 1, i.submitted_at,
       COALESCE(jsonb_array_length(i.guardrail_check -> 'findings'), 0),
       COALESCE(jsonb_array_length(i.guardrail_check -> 'missingDisclaimers'), 0),
       i.decision, i.decided_at
  FROM content.items i
 WHERE i.review_approval_id IS NOT NULL;

-- ---- schema growth -------------------------------------------------------------------------
CREATE SCHEMA growth;
COMMENT ON SCHEMA growth IS 'Growth Content Loop: trend radar, lead scorecard settings and the brand playbook (modules/growth, ADR 0040).';
REVOKE ALL ON SCHEMA growth FROM PUBLIC;
GRANT USAGE ON SCHEMA growth TO agency_app;

CREATE FUNCTION growth.https_url_valid(url text) RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT url ~ '^https://[^[:space:]]+$' AND char_length(url) <= 2048 $$;
REVOKE ALL ON FUNCTION growth.https_url_valid(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION growth.https_url_valid(text) TO agency_app;

CREATE TABLE growth.settings (
  tenant_id              uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id               uuid        NOT NULL,
  default_landing_url    text,
  line_add_landing_url   text,
  booking_landing_url    text,
  b2b_quote_landing_url  text,
  half_life_weeks        bigint      NOT NULL DEFAULT 6,
  stale_after_weeks      bigint      NOT NULL DEFAULT 8,
  updated_by_type        text        NOT NULL,
  updated_by_id          text        NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settings_pkey PRIMARY KEY (tenant_id, brand_id),
  CONSTRAINT settings_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT settings_landing_urls_https CHECK (
    growth.https_url_valid(default_landing_url) AND growth.https_url_valid(line_add_landing_url)
    AND growth.https_url_valid(booking_landing_url) AND growth.https_url_valid(b2b_quote_landing_url)
  ),
  CONSTRAINT settings_half_life_range CHECK (half_life_weeks BETWEEN 1 AND 52),
  CONSTRAINT settings_stale_after_range CHECK (stale_after_weeks BETWEEN 2 AND 52),
  CONSTRAINT settings_updated_by_type_valid CHECK (updated_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT settings_updated_by_id_length CHECK (char_length(updated_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE growth.settings IS
  'Per brand: landing pages for UTM tracking links, the recency half-life and the stale-lesson rule.';

CREATE TRIGGER settings_set_updated_at BEFORE UPDATE ON growth.settings
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TABLE growth.trend_signals (
  id                 uuid        PRIMARY KEY,
  tenant_id          uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id           uuid        NOT NULL,
  source_type        text        NOT NULL,
  topic              text        NOT NULL,
  -- The topic normalised for de-duplication: one signal per brand, source type and topic.
  topic_key          text        NOT NULL,
  summary            text        NOT NULL,
  source_url         text,
  related_offer      text,
  related_audience   text,
  status             text        NOT NULL DEFAULT 'new',
  state              text        NOT NULL,
  momentum           bigint      NOT NULL,
  peak_momentum      bigint      NOT NULL,
  state_changed_at   timestamptz NOT NULL,
  first_observed_on  date        NOT NULL,
  last_observed_on   date        NOT NULL,
  observation_count  bigint      NOT NULL DEFAULT 1,
  created_by_type    text        NOT NULL,
  created_by_id      text        NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trend_signals_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT trend_signals_topic_key UNIQUE (tenant_id, brand_id, source_type, topic_key),
  CONSTRAINT trend_signals_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT trend_signals_source_type_valid CHECK (
    source_type IN ('search_console_rising', 'youtube', 'tiktok_public_page', 'meta_ad_library',
                    'news', 'pantip', 'google_trends_page', 'competitor_site', 'other')
  ),
  CONSTRAINT trend_signals_topic_length CHECK (char_length(topic) BETWEEN 1 AND 200),
  CONSTRAINT trend_signals_topic_key_length CHECK (char_length(topic_key) BETWEEN 1 AND 200),
  CONSTRAINT trend_signals_summary_length CHECK (char_length(summary) BETWEEN 1 AND 1000),
  CONSTRAINT trend_signals_source_url_https CHECK (growth.https_url_valid(source_url)),
  -- Public pages are cited; only the owned Search Console data has no page to cite.
  CONSTRAINT trend_signals_source_cited
    CHECK (source_url IS NOT NULL OR source_type = 'search_console_rising'),
  CONSTRAINT trend_signals_related_offer_length CHECK (char_length(related_offer) BETWEEN 1 AND 200),
  CONSTRAINT trend_signals_related_audience_length
    CHECK (char_length(related_audience) BETWEEN 1 AND 200),
  CONSTRAINT trend_signals_status_valid CHECK (status IN ('new', 'used', 'dismissed')),
  CONSTRAINT trend_signals_state_valid CHECK (state IN ('rising', 'peak', 'declining', 'faded')),
  CONSTRAINT trend_signals_momentum_range CHECK (
    momentum BETWEEN 0 AND 100 AND peak_momentum BETWEEN 0 AND 100 AND momentum <= peak_momentum
  ),
  CONSTRAINT trend_signals_observed_order CHECK (last_observed_on >= first_observed_on),
  CONSTRAINT trend_signals_observation_count_positive CHECK (observation_count >= 1),
  CONSTRAINT trend_signals_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT trend_signals_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE growth.trend_signals IS
  'Trend signals per brand: public business information with a cited source; no personal data is collected.';

-- The board: a brand's signals by momentum.
CREATE INDEX trend_signals_board_idx
  ON growth.trend_signals (tenant_id, brand_id, momentum DESC, id);

CREATE TRIGGER trend_signals_set_updated_at BEFORE UPDATE ON growth.trend_signals
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TABLE growth.trend_observations (
  id                    uuid        PRIMARY KEY,
  tenant_id             uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  signal_id             uuid        NOT NULL,
  observed_on           date        NOT NULL,
  metric_text           text        NOT NULL,
  -- Search Console: impressions in the last 7 days and in the 28 days before them.
  recent_impressions    bigint,
  baseline_impressions  bigint,
  growth_pct            bigint,
  source_url            text,
  recorded_by_type      text        NOT NULL,
  recorded_by_id        text        NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  -- One observation per signal and day: a re-run on the same day replaces it (idempotent).
  CONSTRAINT trend_observations_day_key UNIQUE (tenant_id, signal_id, observed_on),
  CONSTRAINT trend_observations_signal_fk FOREIGN KEY (tenant_id, signal_id)
    REFERENCES growth.trend_signals (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT trend_observations_metric_text_length CHECK (char_length(metric_text) BETWEEN 1 AND 200),
  CONSTRAINT trend_observations_impressions_pair
    CHECK ((recent_impressions IS NULL) = (baseline_impressions IS NULL)),
  CONSTRAINT trend_observations_impressions_valid
    CHECK (recent_impressions >= 0 AND baseline_impressions >= 0),
  CONSTRAINT trend_observations_growth_pct_range CHECK (growth_pct BETWEEN -100 AND 100000),
  CONSTRAINT trend_observations_source_url_https CHECK (growth.https_url_valid(source_url)),
  CONSTRAINT trend_observations_recorded_by_type_valid
    CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT trend_observations_recorded_by_id_length
    CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE growth.trend_observations IS
  'Each sighting of a trend signal (aggregate numbers and our own short metric text; no personal data).';

CREATE TRIGGER trend_observations_set_updated_at BEFORE UPDATE ON growth.trend_observations
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TABLE growth.trend_state_changes (
  id          uuid        PRIMARY KEY,
  tenant_id   uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  signal_id   uuid        NOT NULL,
  from_state  text,
  to_state    text        NOT NULL,
  momentum    bigint      NOT NULL,
  changed_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trend_state_changes_signal_fk FOREIGN KEY (tenant_id, signal_id)
    REFERENCES growth.trend_signals (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT trend_state_changes_states_valid CHECK (
    from_state IN ('rising', 'peak', 'declining', 'faded')
    AND to_state IN ('rising', 'peak', 'declining', 'faded')
    AND from_state IS DISTINCT FROM to_state
  ),
  CONSTRAINT trend_state_changes_momentum_range CHECK (momentum BETWEEN 0 AND 100)
);

COMMENT ON TABLE growth.trend_state_changes IS 'Lifecycle history of trend signals (append-only).';

CREATE INDEX trend_state_changes_signal_idx
  ON growth.trend_state_changes (tenant_id, signal_id, changed_at);

-- History is written once, never changed.
CREATE TRIGGER trend_state_changes_append_only BEFORE UPDATE ON growth.trend_state_changes
  FOR EACH ROW EXECUTE FUNCTION core.forbid_mutation();

CREATE TABLE growth.lessons (
  id                uuid        PRIMARY KEY,
  tenant_id         uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id          uuid        NOT NULL,
  statement         text        NOT NULL,
  area              text        NOT NULL,
  metric            text        NOT NULL,
  direction         text        NOT NULL,
  scope_format      text,
  scope_channel     text,
  scope_hook_type   text,
  scope_audience    text,
  scope_goal        text,
  evidence          jsonb       NOT NULL,
  evidence_from     date        NOT NULL,
  evidence_to       date        NOT NULL,
  evaluation        jsonb       NOT NULL,
  status            text        NOT NULL,
  pending_action    text,
  open_approval_id  uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  last_confirmed_at timestamptz,
  last_checked_at   timestamptz,
  last_check        jsonb,
  stale_reason      text,
  stale_since       timestamptz,
  decided_by        uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  decided_at        timestamptz,
  created_by_type   text        NOT NULL,
  created_by_id     text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lessons_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT lessons_statement_length CHECK (char_length(statement) BETWEEN 1 AND 500),
  -- Content tactics only: brand identity (voice, positioning, prohibited claims) is never a
  -- lesson; it changes through a new Brand Profile version a person approves.
  CONSTRAINT lessons_area_valid CHECK (
    area IN ('hook', 'format', 'channel', 'timing', 'cta', 'topic', 'structure', 'visual')
  ),
  CONSTRAINT lessons_metric_valid CHECK (metric IN ('leads_per_item', 'first_pass_rate')),
  CONSTRAINT lessons_direction_valid CHECK (direction IN ('higher', 'lower')),
  CONSTRAINT lessons_scope_format_valid CHECK (
    scope_format IN ('carousel', 'reel_script', 'caption', 'story', 'blog_post', 'linkedin_post',
                     'gbp_post')
  ),
  CONSTRAINT lessons_scope_channel_valid CHECK (
    scope_channel IN ('instagram', 'facebook', 'tiktok', 'linkedin', 'google_business', 'website',
                      'line')
  ),
  CONSTRAINT lessons_scope_hook_type_valid CHECK (
    scope_hook_type IN ('question', 'number', 'story', 'myth', 'how_to', 'trend', 'offer',
                        'social_proof', 'other')
  ),
  CONSTRAINT lessons_scope_audience_valid CHECK (scope_audience IN ('b2c', 'b2b')),
  CONSTRAINT lessons_scope_goal_valid
    CHECK (scope_goal IN ('line_add', 'booking_request', 'b2b_quote', 'awareness')),
  CONSTRAINT lessons_scope_present CHECK (
    num_nonnulls(scope_format, scope_channel, scope_hook_type, scope_audience, scope_goal) >= 1
  ),
  CONSTRAINT lessons_evidence_object CHECK (jsonb_typeof(evidence) = 'object'),
  CONSTRAINT lessons_evaluation_object CHECK (jsonb_typeof(evaluation) = 'object'),
  CONSTRAINT lessons_last_check_object CHECK (last_check IS NULL OR jsonb_typeof(last_check) = 'object'),
  CONSTRAINT lessons_evidence_window CHECK (evidence_to >= evidence_from),
  CONSTRAINT lessons_status_valid
    CHECK (status IN ('proposed', 'approved', 'rejected', 'stale', 'retired')),
  CONSTRAINT lessons_pending_action_valid CHECK (pending_action IN ('adopt', 'retire')),
  CONSTRAINT lessons_pending_pair CHECK ((pending_action IS NULL) = (open_approval_id IS NULL)),
  CONSTRAINT lessons_proposed_pending
    CHECK ((status = 'proposed') = (pending_action IS NOT DISTINCT FROM 'adopt')),
  CONSTRAINT lessons_retire_pending
    CHECK (pending_action IS DISTINCT FROM 'retire' OR status IN ('approved', 'stale')),
  -- Adopted means a person confirmed it, and it has been confirmed since.
  CONSTRAINT lessons_adopted_confirmed CHECK (
    status NOT IN ('approved', 'stale', 'retired')
    OR (last_confirmed_at IS NOT NULL AND decided_by IS NOT NULL)
  ),
  CONSTRAINT lessons_stale_explained CHECK (
    (status = 'stale') = (stale_reason IS NOT NULL) AND (stale_reason IS NULL) = (stale_since IS NULL)
  ),
  CONSTRAINT lessons_stale_reason_valid CHECK (stale_reason IN ('effect_gone', 'no_recent_evidence')),
  CONSTRAINT lessons_decision_pair CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CONSTRAINT lessons_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT lessons_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE growth.lessons IS
  'Brand playbook: evidence-backed content lessons (ids, metric deltas and counts as evidence; no personal data).';

CREATE INDEX lessons_brand_status_idx ON growth.lessons (tenant_id, brand_id, status, id);
CREATE INDEX lessons_open_approval_idx ON growth.lessons (open_approval_id)
  WHERE open_approval_id IS NOT NULL;
CREATE INDEX lessons_decided_by_idx ON growth.lessons (decided_by) WHERE decided_by IS NOT NULL;

CREATE TRIGGER lessons_set_updated_at BEFORE UPDATE ON growth.lessons
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- ---- Row-level security and grants ----------------------------------------------------------
ALTER TABLE growth.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth.settings FORCE ROW LEVEL SECURITY;
ALTER TABLE growth.trend_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth.trend_signals FORCE ROW LEVEL SECURITY;
ALTER TABLE growth.trend_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth.trend_observations FORCE ROW LEVEL SECURITY;
ALTER TABLE growth.trend_state_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth.trend_state_changes FORCE ROW LEVEL SECURITY;
ALTER TABLE growth.lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth.lessons FORCE ROW LEVEL SECURITY;

CREATE POLICY settings_tenant_isolation ON growth.settings
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY trend_signals_tenant_isolation ON growth.trend_signals
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY trend_observations_tenant_isolation ON growth.trend_observations
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY trend_state_changes_tenant_isolation ON growth.trend_state_changes
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());
CREATE POLICY lessons_tenant_isolation ON growth.lessons
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE anywhere: signals are dismissed, lessons retired, history kept.
GRANT SELECT, INSERT, UPDATE ON growth.settings, growth.trend_signals, growth.trend_observations,
  growth.lessons TO agency_app;
GRANT SELECT, INSERT ON growth.trend_state_changes TO agency_app;

-- The worker's system role finds which tenants have live trends (daily lifecycle) and approved
-- lessons (weekly re-check) across tenants, like it finds due analytics connections: two columns,
-- matching rows only. The work itself runs in each tenant's own scope as agency_app.
GRANT USAGE ON SCHEMA growth TO agency_outbox_relay;
GRANT SELECT (tenant_id, state) ON growth.trend_signals TO agency_outbox_relay;
CREATE POLICY trend_signals_scheduler_read ON growth.trend_signals
  FOR SELECT TO agency_outbox_relay
  USING (state <> 'faded');
GRANT SELECT (tenant_id, status) ON growth.lessons TO agency_outbox_relay;
CREATE POLICY lessons_scheduler_read ON growth.lessons
  FOR SELECT TO agency_outbox_relay
  USING (status = 'approved');
