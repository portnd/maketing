-- Validates the constraint 0067 added NOT VALID. VALIDATE takes only a SHARE UPDATE EXCLUSIVE
-- lock, so reads and writes continue meanwhile.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

ALTER TABLE content.production_jobs VALIDATE CONSTRAINT production_jobs_style_valid;
