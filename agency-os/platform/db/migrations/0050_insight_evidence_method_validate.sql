-- Validates the evidence source/method CHECK replaced NOT VALID in the previous migration
-- (ADR 0045: Keyword Planner may also be `manual`). The new CHECK only widens what is allowed, so
-- every existing row passes. VALIDATE takes only a SHARE UPDATE EXCLUSIVE lock, so reads and
-- writes continue meanwhile.

-- Fail fast instead of queueing behind long-held locks or running away.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

ALTER TABLE insight.evidence VALIDATE CONSTRAINT evidence_source_method_valid;
