-- Media sets and the team's look before the client's (ADR 0055), owned by modules/content.
--   items          a `media_set` is one produced piece: clips, feed images, stories and a caption.
--                  `client_review` sits between the team's review and the approval; who let the
--                  item through and which side decided are kept.
--   item_media, media_reviews   up to 30 files, because a set holds every size of the piece.
-- The wider CHECKs are added NOT VALID, so no row is scanned under the lock; 0062 validates them.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE content.items
  ADD COLUMN team_passed_by uuid,
  ADD COLUMN team_passed_at timestamptz,
  ADD COLUMN decision_side text;

COMMENT ON COLUMN content.items.team_passed_by IS
  'The person of the team who let the client see the item (ADR 0055); null when the team decided alone.';
COMMENT ON COLUMN content.items.decision_side IS
  'team or client: whose decision it was. Null on decisions taken before 0061.';

ALTER TABLE content.items
  ADD CONSTRAINT items_team_passed_by_fk FOREIGN KEY (team_passed_by)
    REFERENCES core.users (id) ON DELETE RESTRICT NOT VALID,
  ADD CONSTRAINT items_team_pass_complete
    CHECK ((team_passed_by IS NULL) = (team_passed_at IS NULL)) NOT VALID,
  ADD CONSTRAINT items_decision_side_valid
    CHECK (decision_side IS NULL OR (decision_side IN ('team', 'client') AND decision IS NOT NULL))
    NOT VALID,
  -- Nothing the team has not passed is the client's to decide.
  ADD CONSTRAINT items_client_decides_after_team
    CHECK (decision_side IS DISTINCT FROM 'client' OR team_passed_by IS NOT NULL) NOT VALID;

-- Each CHECK is dropped and re-added in this one transaction: no client ever sees the tables
-- without it, and every new one accepts each row the old one did (squawk ban-drop-constraint).
-- squawk-ignore ban-drop-constraint
ALTER TABLE content.items DROP CONSTRAINT items_format_valid;
-- squawk-ignore ban-drop-constraint
ALTER TABLE content.items DROP CONSTRAINT items_channel_valid;
-- squawk-ignore ban-drop-constraint
ALTER TABLE content.items DROP CONSTRAINT items_format_fits_channel;
-- squawk-ignore ban-drop-constraint
ALTER TABLE content.items DROP CONSTRAINT items_body_length;
-- squawk-ignore ban-drop-constraint
ALTER TABLE content.items DROP CONSTRAINT items_status_valid;
-- squawk-ignore ban-drop-constraint
ALTER TABLE content.items DROP CONSTRAINT items_review_complete;

ALTER TABLE content.items
  ADD CONSTRAINT items_format_valid CHECK (
    format IN ('carousel', 'reel_script', 'caption', 'story', 'blog_post', 'linkedin_post',
               'gbp_post', 'media_set')
  ) NOT VALID,
  ADD CONSTRAINT items_channel_valid CHECK (
    channel IN ('instagram', 'facebook', 'tiktok', 'linkedin', 'google_business', 'website',
                'line', 'multi')
  ) NOT VALID,
  ADD CONSTRAINT items_format_fits_channel CHECK (
    (format, channel) IN (
      ('carousel', 'instagram'), ('carousel', 'facebook'), ('carousel', 'tiktok'),
      ('carousel', 'linkedin'),
      ('reel_script', 'instagram'), ('reel_script', 'facebook'), ('reel_script', 'tiktok'),
      ('caption', 'instagram'), ('caption', 'facebook'), ('caption', 'tiktok'),
      ('caption', 'linkedin'), ('caption', 'line'),
      ('story', 'instagram'), ('story', 'facebook'), ('story', 'line'),
      ('blog_post', 'website'),
      ('linkedin_post', 'linkedin'),
      ('gbp_post', 'google_business'),
      ('media_set', 'multi')
    )
  ) NOT VALID,
  ADD CONSTRAINT items_body_length CHECK (
    char_length(body) <= CASE format
      WHEN 'carousel' THEN 5000
      WHEN 'reel_script' THEN 5000
      WHEN 'caption' THEN 2200
      WHEN 'story' THEN 1000
      WHEN 'blog_post' THEN 50000
      WHEN 'linkedin_post' THEN 3000
      WHEN 'gbp_post' THEN 1500
      WHEN 'media_set' THEN 2200
    END
  ) NOT VALID,
  ADD CONSTRAINT items_status_valid CHECK (
    status IN ('idea', 'draft', 'in_review', 'client_review', 'approved', 'changes_requested',
               'scheduled', 'published', 'archived')
  ) NOT VALID,
  -- A review means an open approval request and the guardrail findings the reviewer reads; the
  -- client's review also means that a person of the team let it through.
  ADD CONSTRAINT items_review_complete CHECK (
    status NOT IN ('in_review', 'client_review')
    OR (review_approval_id IS NOT NULL AND guardrail_check IS NOT NULL AND decision IS NULL
        AND (status = 'client_review') = (team_passed_by IS NOT NULL))
  ) NOT VALID;

-- squawk-ignore ban-drop-constraint
ALTER TABLE content.item_media DROP CONSTRAINT item_media_position_valid;
ALTER TABLE content.item_media
  ADD CONSTRAINT item_media_position_valid CHECK (position BETWEEN 1 AND 30) NOT VALID;

-- squawk-ignore ban-drop-constraint
ALTER TABLE content.media_reviews DROP CONSTRAINT media_reviews_asset_count;
ALTER TABLE content.media_reviews
  ADD CONSTRAINT media_reviews_asset_count
    CHECK (cardinality(asset_ids) BETWEEN 1 AND 30) NOT VALID;
