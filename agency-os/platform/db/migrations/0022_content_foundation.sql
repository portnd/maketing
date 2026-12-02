-- Content Engine v1 (ADR 0037, ACTION_PLAN §8.5), owned by modules/content.
--   items          one piece of content per brand (format, channel, words, plan), moving through
--                  idea → draft → in_review → approved | changes_requested → scheduled →
--                  published → archived. A review is a `content.review` approval request
--                  (core.approval_requests) opened and decided in the same transaction.
--   item_metrics   results a person (or the chat) recorded for a published item.
-- Nothing is posted to a platform: publishing is marked by hand with the live URL.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE SCHEMA content;
COMMENT ON SCHEMA content IS 'Content Engine: content items, reviews and results (modules/content, ADR 0037).';
REVOKE ALL ON SCHEMA content FROM PUBLIC;
GRANT USAGE ON SCHEMA content TO agency_app;

-- At most `max_count` https URLs of at most 2,048 characters each, none blank.
CREATE FUNCTION content.https_urls_valid(urls text[], max_count integer) RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT cardinality(urls) <= max_count
       AND NOT EXISTS (
         SELECT 1 FROM unnest(urls) AS url
          WHERE url IS NULL OR url !~ '^https://[^[:space:]]+$' OR char_length(url) > 2048
       )
  $$;

-- At most 30 hashtags of 1–100 characters, stored without '#' and without whitespace.
CREATE FUNCTION content.hashtags_valid(tags text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT cardinality(tags) <= 30
       AND NOT EXISTS (
         SELECT 1 FROM unnest(tags) AS tag
          WHERE tag IS NULL OR tag !~ '^[^[:space:]#]{1,100}$'
       )
  $$;

REVOKE ALL ON FUNCTION content.https_urls_valid(text[], integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION content.hashtags_valid(text[]) FROM PUBLIC;
-- CHECK constraints run the functions as the writer.
GRANT EXECUTE ON FUNCTION content.https_urls_valid(text[], integer) TO agency_app;
GRANT EXECUTE ON FUNCTION content.hashtags_valid(text[]) TO agency_app;

CREATE TABLE content.items (
  id                 uuid        PRIMARY KEY,
  tenant_id          uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id           uuid        NOT NULL,
  format             text        NOT NULL,
  channel            text        NOT NULL,
  audience           text        NOT NULL,
  language           text        NOT NULL,
  title              text        NOT NULL,
  body               text        NOT NULL DEFAULT '',
  hashtags           text[]      NOT NULL DEFAULT '{}',
  media_notes        text,
  media_links        text[]      NOT NULL DEFAULT '{}',
  status             text        NOT NULL,
  planned_at         timestamptz,
  live_url           text,
  published_at       timestamptz,
  guardrail_check    jsonb,
  review_approval_id uuid        REFERENCES core.approval_requests (id) ON DELETE RESTRICT,
  submitted_at       timestamptz,
  submitted_by_type  text,
  submitted_by_id    text,
  decision           text,
  decided_by         uuid        REFERENCES core.users (id) ON DELETE RESTRICT,
  decided_at         timestamptz,
  decision_comment   text,
  created_by_type    text        NOT NULL,
  created_by_id      text        NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  -- Target of the metrics foreign key.
  CONSTRAINT items_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT items_brand_fk FOREIGN KEY (tenant_id, brand_id)
    REFERENCES brand_brain.brands (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT items_format_valid CHECK (
    format IN ('carousel', 'reel_script', 'caption', 'story', 'blog_post', 'linkedin_post', 'gbp_post')
  ),
  CONSTRAINT items_channel_valid CHECK (
    channel IN ('instagram', 'facebook', 'tiktok', 'linkedin', 'google_business', 'website', 'line')
  ),
  -- The formats each channel publishes (modules/content FORMAT_CHANNELS).
  CONSTRAINT items_format_fits_channel CHECK (
    (format, channel) IN (
      ('carousel', 'instagram'), ('carousel', 'facebook'), ('carousel', 'tiktok'),
      ('carousel', 'linkedin'),
      ('reel_script', 'instagram'), ('reel_script', 'facebook'), ('reel_script', 'tiktok'),
      ('caption', 'instagram'), ('caption', 'facebook'), ('caption', 'tiktok'),
      ('caption', 'linkedin'), ('caption', 'line'),
      ('story', 'instagram'), ('story', 'facebook'), ('story', 'line'),
      ('blog_post', 'website'),
      ('linkedin_post', 'linkedin'),
      ('gbp_post', 'google_business')
    )
  ),
  CONSTRAINT items_audience_valid CHECK (audience IN ('b2c', 'b2b')),
  CONSTRAINT items_language_valid CHECK (language IN ('th', 'en')),
  CONSTRAINT items_title_length CHECK (char_length(title) BETWEEN 1 AND 200),
  -- Platform limits per format (modules/content BODY_LIMITS).
  CONSTRAINT items_body_length CHECK (
    char_length(body) <= CASE format
      WHEN 'carousel' THEN 5000
      WHEN 'reel_script' THEN 5000
      WHEN 'caption' THEN 2200
      WHEN 'story' THEN 1000
      WHEN 'blog_post' THEN 50000
      WHEN 'linkedin_post' THEN 3000
      WHEN 'gbp_post' THEN 1500
    END
  ),
  CONSTRAINT items_hashtags_valid CHECK (content.hashtags_valid(hashtags)),
  CONSTRAINT items_media_notes_length CHECK (char_length(media_notes) BETWEEN 1 AND 2000),
  CONSTRAINT items_media_links_valid CHECK (content.https_urls_valid(media_links, 10)),
  CONSTRAINT items_status_valid CHECK (
    status IN ('idea', 'draft', 'in_review', 'approved', 'changes_requested', 'scheduled',
               'published', 'archived')
  ),
  CONSTRAINT items_live_url_https
    CHECK (live_url ~ '^https://[^[:space:]]+$' AND char_length(live_url) <= 2048),
  -- Published once means a live URL and a time, kept when the item is archived.
  CONSTRAINT items_publication_pair CHECK ((live_url IS NULL) = (published_at IS NULL)),
  CONSTRAINT items_published_has_url CHECK (status <> 'published' OR live_url IS NOT NULL),
  CONSTRAINT items_scheduled_has_time CHECK (status <> 'scheduled' OR planned_at IS NOT NULL),
  CONSTRAINT items_guardrail_check_object
    CHECK (guardrail_check IS NULL OR jsonb_typeof(guardrail_check) = 'object'),
  CONSTRAINT items_submission_complete CHECK (
    (submitted_at IS NULL) = (submitted_by_type IS NULL)
    AND (submitted_at IS NULL) = (submitted_by_id IS NULL)
    AND (submitted_at IS NULL) = (review_approval_id IS NULL)
  ),
  CONSTRAINT items_submitted_by_type_valid
    CHECK (submitted_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT items_submitted_by_id_length CHECK (char_length(submitted_by_id) BETWEEN 1 AND 200),
  -- In review means an open approval request and the guardrail findings the reviewer reads.
  CONSTRAINT items_review_complete CHECK (
    status <> 'in_review'
    OR (review_approval_id IS NOT NULL AND guardrail_check IS NOT NULL AND decision IS NULL)
  ),
  CONSTRAINT items_decision_valid CHECK (decision IN ('approved', 'changes_requested')),
  CONSTRAINT items_decision_complete CHECK (
    (decision IS NULL) = (decided_by IS NULL) AND (decision IS NULL) = (decided_at IS NULL)
  ),
  CONSTRAINT items_decision_comment_length
    CHECK (char_length(decision_comment) BETWEEN 1 AND 2000),
  CONSTRAINT items_comment_needs_decision CHECK (decision_comment IS NULL OR decision IS NOT NULL),
  -- Approved words are what goes out: a person approved them (autonomy L1, ACTION_PLAN §4.4).
  CONSTRAINT items_approved_by_a_person CHECK (
    status NOT IN ('approved', 'scheduled', 'published')
    OR (decision = 'approved' AND review_approval_id IS NOT NULL)
  ),
  CONSTRAINT items_changes_explained CHECK (
    status <> 'changes_requested'
    OR (decision = 'changes_requested' AND decision_comment IS NOT NULL)
  ),
  CONSTRAINT items_created_by_type_valid CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT items_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE content.items IS
  'Content per brand with its review state; words may quote customers, never copied into audit.';
COMMENT ON COLUMN content.items.guardrail_check IS
  'Last deterministic check against the approved profile: findings (term, field, offsets), missing disclaimers.';
COMMENT ON COLUMN content.items.decision_comment IS
  'Free text from the reviewer (may name people); never copied into audit metadata.';

-- The board (newest first, optionally per status), the calendar and the foreign keys.
CREATE INDEX items_brand_idx ON content.items (tenant_id, brand_id, id);
CREATE INDEX items_brand_status_idx ON content.items (tenant_id, brand_id, status, id);
CREATE INDEX items_brand_planned_idx ON content.items (tenant_id, brand_id, planned_at)
  WHERE planned_at IS NOT NULL;
CREATE INDEX items_brand_published_idx ON content.items (tenant_id, brand_id, published_at)
  WHERE published_at IS NOT NULL;
CREATE INDEX items_review_approval_idx ON content.items (review_approval_id)
  WHERE review_approval_id IS NOT NULL;
CREATE INDEX items_decided_by_idx ON content.items (decided_by) WHERE decided_by IS NOT NULL;

CREATE TRIGGER items_set_updated_at BEFORE UPDATE ON content.items
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE content.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.items FORCE ROW LEVEL SECURITY;

CREATE POLICY items_tenant_isolation ON content.items
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

-- No DELETE: items are archived, so the review history stays with the audit log.
GRANT SELECT, INSERT, UPDATE ON content.items TO agency_app;

CREATE TABLE content.item_metrics (
  tenant_id         uuid        NOT NULL,
  item_id           uuid        NOT NULL,
  reach             bigint      NOT NULL,
  engagements       bigint      NOT NULL,
  link_clicks       bigint      NOT NULL,
  bookings          bigint      NOT NULL,
  recorded_by_type  text        NOT NULL,
  recorded_by_id    text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  -- One set of results per item; the primary key also serves the item foreign key.
  CONSTRAINT item_metrics_pkey PRIMARY KEY (tenant_id, item_id),
  CONSTRAINT item_metrics_item_fk FOREIGN KEY (tenant_id, item_id)
    REFERENCES content.items (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT item_metrics_values_valid CHECK (
    reach BETWEEN 0 AND 1000000000 AND engagements BETWEEN 0 AND 1000000000
    AND link_clicks BETWEEN 0 AND 1000000000 AND bookings BETWEEN 0 AND 1000000000
  ),
  CONSTRAINT item_metrics_recorded_by_type_valid
    CHECK (recorded_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT item_metrics_recorded_by_id_length
    CHECK (char_length(recorded_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE content.item_metrics IS
  'Results recorded by hand for a published content item (reach, engagements, link clicks, bookings).';

CREATE TRIGGER item_metrics_set_updated_at BEFORE UPDATE ON content.item_metrics
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE content.item_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.item_metrics FORCE ROW LEVEL SECURITY;

CREATE POLICY item_metrics_tenant_isolation ON content.item_metrics
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT, UPDATE ON content.item_metrics TO agency_app;
