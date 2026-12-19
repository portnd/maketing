-- The style a piece is ordered in (cutout-poster, …), owned by modules/content. The list of
-- styles lives in the domain (PRODUCTION_STYLES), so a new style needs no migration; the database
-- checks only the shape of the name, and that an order for ideas has none.
-- The CHECK is added NOT VALID, so no row is scanned under the lock; 0071 validates it.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE content.production_jobs ADD COLUMN style text;

COMMENT ON COLUMN content.production_jobs.style IS
  'How the piece is arranged and paced (modules/content PRODUCTION_STYLES). Null on an order for ideas.';

ALTER TABLE content.production_jobs
  ADD CONSTRAINT production_jobs_style_valid CHECK (
    style IS NULL OR (style ~ '^[a-z][a-z0-9-]{1,39}$' AND kind <> 'ideas')
  ) NOT VALID;

-- Every piece ordered so far was made in the only style there was.
UPDATE content.production_jobs SET style = 'cutout-poster' WHERE kind <> 'ideas' AND style IS NULL;
