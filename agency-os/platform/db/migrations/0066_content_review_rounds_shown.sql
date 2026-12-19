-- What each review round showed and what its decider said (owned by modules/content, ADR 0060),
-- so the client's piece page can say "this round fixes what you asked" and compare with the last
-- round.
--   item_reviews   + decision_side, comment: who decided the round and the words they gave
--                  + body, hashtags, media_ids: the caption and files as submitted for the round
-- New nullable columns with inline CHECKs: no table rewrite, and every old row (all null) passes.
-- Rounds before 0066 keep nulls: they show no comparison.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE content.item_reviews
  ADD COLUMN decision_side text
    CONSTRAINT item_reviews_decision_side_valid
    CHECK (decision_side IN ('team', 'client')),
  ADD COLUMN comment text
    CONSTRAINT item_reviews_comment_length CHECK (char_length(comment) BETWEEN 1 AND 2000),
  ADD COLUMN body text
    CONSTRAINT item_reviews_body_length CHECK (char_length(body) <= 50000),
  ADD COLUMN hashtags text[]
    CONSTRAINT item_reviews_hashtags_valid CHECK (content.hashtags_valid(hashtags)),
  ADD COLUMN media_ids uuid[]
    CONSTRAINT item_reviews_media_ids_valid
    CHECK (cardinality(media_ids) <= 30 AND array_position(media_ids, NULL) IS NULL);

COMMENT ON COLUMN content.item_reviews.decision_side IS
  'team or client: whose decision closed the round. Null while open and on rounds before 0066.';
COMMENT ON COLUMN content.item_reviews.comment IS
  'What the decider wrote (required when changes were requested). Shown to the client only for rounds the client decided.';
COMMENT ON COLUMN content.item_reviews.body IS
  'The caption as submitted for this round.';
COMMENT ON COLUMN content.item_reviews.media_ids IS
  'content.media_assets ids of the files as submitted, in order (no foreign key across the array; written by the content service from the item''s own files).';
