-- Taste and finish review of a post's files (ADR 0054), owned by modules/content.
--   media_assets.has_sound   whether the video carries a sound track, read from its bytes.
--   media_reviews            one look at the exact files of an item. Rows are never changed: a new
--                            look is a new row, and the newest one counts.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Null on an image, and on a video stored before this column, which is treated as having sound.
ALTER TABLE content.media_assets ADD COLUMN has_sound boolean;

COMMENT ON COLUMN content.media_assets.has_sound IS
  'Read from the file. Null: an image, or a video stored before 0060 (treated as having sound).';

CREATE TABLE content.media_reviews (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL REFERENCES core.tenants (id) ON DELETE RESTRICT,
  brand_id        uuid        NOT NULL,
  item_id         uuid        NOT NULL,
  -- The files looked at, in order. Other files, or another order, need a new review.
  asset_ids       uuid[]      NOT NULL,
  reviewer        text        NOT NULL,
  scores          jsonb,
  sound           text        NOT NULL,
  passed          boolean     NOT NULL,
  fixes           text[]      NOT NULL,
  note            text,
  created_by_type text        NOT NULL,
  created_by_id   text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT media_reviews_item_fk FOREIGN KEY (tenant_id, brand_id, item_id)
    REFERENCES content.items (tenant_id, brand_id, id) ON DELETE RESTRICT,
  CONSTRAINT media_reviews_asset_count CHECK (cardinality(asset_ids) BETWEEN 1 AND 10),
  CONSTRAINT media_reviews_reviewer_valid CHECK (reviewer IN ('agent', 'person')),
  -- The agent scores every criterion; a person just decides.
  CONSTRAINT media_reviews_scores_fit_reviewer CHECK (
    (reviewer = 'agent' AND scores IS NOT NULL AND jsonb_typeof(scores) = 'object')
    OR (reviewer = 'person' AND scores IS NULL)
  ),
  CONSTRAINT media_reviews_sound_valid CHECK (sound IN ('none', 'good', 'bad', 'not_heard')),
  CONSTRAINT media_reviews_passed_is_clean CHECK (
    NOT passed OR (sound IN ('none', 'good') AND cardinality(fixes) = 0)
  ),
  CONSTRAINT media_reviews_fix_count CHECK (cardinality(fixes) <= 10),
  CONSTRAINT media_reviews_note_length CHECK (char_length(note) BETWEEN 1 AND 2000),
  CONSTRAINT media_reviews_created_by_type_valid
    CHECK (created_by_type IN ('user', 'agent', 'system')),
  CONSTRAINT media_reviews_created_by_id_length CHECK (char_length(created_by_id) BETWEEN 1 AND 200)
);

COMMENT ON TABLE content.media_reviews IS
  'Taste and finish reviews of an item''s files; the newest one for the same files decides (ADR 0054).';

CREATE INDEX media_reviews_item_idx
  ON content.media_reviews (tenant_id, brand_id, item_id, id DESC);

ALTER TABLE content.media_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE content.media_reviews FORCE ROW LEVEL SECURITY;

CREATE POLICY media_reviews_tenant_isolation ON content.media_reviews
  FOR ALL TO agency_app
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

GRANT SELECT, INSERT ON content.media_reviews TO agency_app;
