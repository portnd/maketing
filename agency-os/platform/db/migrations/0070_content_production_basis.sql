-- What a piece is ordered to start from, owned by modules/content (PRODUCTION_BASES):
--   template  one of the brand's founder-approved templates in the ordered style; the worker
--             makes the piece new when none fits the order's message
--   new       made new in the ordered style, without a template
-- Null on an order for ideas, and on every piece ordered before this column: the code reads such
-- a piece as `template`, which is how pieces were made then, so no row is backfilled.
-- The CHECK is added NOT VALID, so no row is scanned under the lock; 0071 validates it.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE content.production_jobs ADD COLUMN basis text;

COMMENT ON COLUMN content.production_jobs.basis IS
  'What the piece starts from: template or new (modules/content PRODUCTION_BASES). Null on an order for ideas; null on a piece read as template.';

ALTER TABLE content.production_jobs
  ADD CONSTRAINT production_jobs_basis_valid CHECK (
    basis IS NULL OR (basis IN ('template', 'new') AND kind <> 'ideas')
  ) NOT VALID;
